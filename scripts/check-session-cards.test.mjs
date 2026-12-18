import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionMonitor } from '../lib/live-sessions.mjs';
import { createRequestLogStore } from '../lib/request-log.mjs';

function setup(t) {
  const dir=mkdtempSync(join(tmpdir(),'router-session-deck-'));
  const state=new DatabaseSync(join(dir,'state_5.sqlite'));
  const history=new DatabaseSync(join(dir,'thread_history_1.sqlite'));
  t.after(()=>{history.close(); state.close(); rmSync(dir,{recursive:true,force:true});});
  state.exec('CREATE TABLE threads(id,name,model_provider,model,updated_at_ms,archived,thread_source,tokens_used)');
  history.exec('CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal); CREATE TABLE thread_items(thread_id,turn_id,item_type,rollout_ordinal,item_json)');
  const uuid=i=>'01234567-1234-1234-1234-'+String(i).padStart(12,'0');
  const log=createRequestLogStore(), monitor=createSessionMonitor(dir,log);
  const now=Date.now();
  function add(i,count,active=true){
    const thread=uuid(i), turn=uuid(i+5000);
    state.prepare('INSERT INTO threads VALUES(?,?,?,?,?,0,?,?)').run(thread,'','codex-router','gpt-a',now-i,'user',100*i);
    history.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?,?)').run(thread,turn,active?'inProgress':'completed',Math.floor(now/1000)-120,active?null:Math.floor(now/1000),1);
    for(let j=1;j<=count;j++) history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(thread,turn,j%2?'commandExecution':'mcpToolCall',j,'not-visible');
    history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(thread,turn,'agentMessage',count+1,'not-visible');
    return {thread,turn,id:thread.slice(-10)};
  }
  return {history,state,monitor,add,log};
}

test('Card snapshots keep all active totals separate and include at most the selected history row',t=>{
  const {add,monitor,history}=setup(t);
  const a=add(1,2), b=add(2,6), c=add(3,3,false);add(4,4,false);
  const snap=monitor('',true);
  assert.deepEqual(Object.keys(snap.details).sort(),[a.id,b.id]);
  assert.equal(snap.detail.id,a.id);
  assert.equal(snap.details[a.id].tools,2);
  assert.deepEqual(snap.details[b.id].byKind,{command:3,mcp:3});
  assert.deepEqual(snap.details[b.id].series,[6]);
  assert.equal(snap.rows.find(x=>x.id===b.id).tokens,200);
  assert.doesNotMatch(JSON.stringify(snap),/not-visible|01234567-1234/);
  const selected=monitor(c.id,true);
  assert.equal(selected.detail.id,c.id);
  assert.equal(selected.details[c.id].tools,3);
  assert.deepEqual(Object.keys(selected.details).sort(),[a.id,b.id,c.id]);
  assert.equal(monitor(b.id).details,undefined);
  assert.equal(monitor(b.id).detail.tools,6);
  assert.equal(monitor('0123400000',true).detail,null);
  history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(b.thread,b.turn,'fileChange',8,'not-visible');
  const next=monitor('',true);
  assert.equal(next.details[b.id].tools,7);
  assert.equal(next.details[a.id].tools,2);
  assert.equal(next.details[b.id].byKind.files,1);
});

test('Completion, pending requests, empty list and explicit history selection use the right rows',t=>{
  const {add,monitor,history,log}=setup(t);
  const a=add(1,0),b=add(2,5,false);
  assert.equal(monitor('',true).details[a.id].tools,0);
  const req=log.begin({identity:{thread:b.thread,turn:b.turn},model:'gpt-a',path:'/v1/responses'});
  monitor.invalidate();
  assert.equal(monitor('',true).details[b.id].tools,5);
  history.exec("UPDATE thread_turns SET status='completed',completed_at=1");
  log.finish(req,{status:'ok'});
  monitor.invalidate();
  const empty=monitor('',true);
  assert.deepEqual(empty.details,{});
  assert.equal(empty.detail,null);
  assert.equal(monitor(a.id,true).detail.completed,1);
  assert.equal(monitor(b.id,true).detail.tools,5);
  assert.equal(monitor().detail.id,a.id);
  history.exec('DROP TABLE thread_items');
  assert.equal(monitor(a.id,true).detail.tools,null);
});

test('A large history never displaces running cards past the initial page',t=>{
  const {add,monitor}=setup(t);
  for(let i=1;i<=84;i++)add(i,0,false);
  const a=add(85,1),b=add(86,3);
  const data=monitor('',true);
  assert.equal(data.details[a.id].tools,1);
  assert.equal(data.details[b.id].tools,3);
  assert.equal(Object.keys(data.details).length,2);
});
