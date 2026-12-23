import test from 'node:test';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,rmSync } from 'node:fs';
import { createSessionMonitor } from '../lib/live-sessions.mjs';

const thread='00000000-0000-0000-0000-014567891234',turn='10000000-0000-0000-0000-014567891235';
const other='20000000-0000-0000-0000-014567891236';
test('Local SQLite user-only, active vs stale, projection of actual request',t=>{
 const dir=mkdtempSync(tmpdir()+'/router-monitor-');
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const open=name=>new DatabaseSync(dir+'/'+name+'.sqlite');
 const st=open('state_5'),h=open('thread_history_1'),l=open('logs_2');
 st.exec('create table threads(id,name,model_provider,model,updated_at_ms,archived,thread_source)');
 h.exec('create table thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal)');
 l.exec('create table logs(thread_id,ts,ts_nanos,id,feedback_log_body,target)');
 const now=Date.now();
 for(const [i,age] of [[thread,0],[other,86400000], [turn,0]]){
   st.prepare('insert into threads values(?,?,?,?,?,?,?)').run(i,'会话','vendor','old',now-age,0,i===turn?'guardian_review':'user');
   h.prepare('insert into thread_turns values(?,?,?,?,?,?)').run(i,turn,'inProgress',Math.floor((now-age)/1000),null,2);
 }
 l.prepare('insert into logs values(?,?,?,?,?,?)').run(thread,Math.floor(now/1000),0,1,'turn_id='+turn+' responses_api{model=gpt-real wire_api=responses} secret','codex_http_client::request');
 [st,h,l].forEach(x=>x.close());
 const v=createSessionMonitor(dir)();
 assert.equal(v.rows.length,2);assert.equal(v.rows[0].observed,'gpt-real');assert.equal(v.rows[1].status,'stale');assert.ok(!JSON.stringify(v).includes('secret'));
 assert.equal(createSessionMonitor(dir+'/none')().source,'unavailable');
});
test('Record-only session stats are bound to the selected thread, active sessions are never truncated',t=>{
  const dir=mkdtempSync(tmpdir()+'/hud-test-');
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const s=new DatabaseSync(dir+'/state_5.sqlite'), h=new DatabaseSync(dir+'/thread_history_1.sqlite');
  s.exec('CREATE TABLE threads(id,name,model_provider,model,updated_at_ms,tokens_used,archived,thread_source,first_user_message)');
  h.exec('CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal); CREATE TABLE thread_items(thread_id,turn_id,item_type,item_json,rollout_ordinal)');
  const now=Date.now();
  const row=s.prepare("INSERT INTO threads VALUES(?,?,?,?,?,?,0,'user','NEVER DISCLOSE')");
  for (let i=0; i<81; i++) row.run('12345678-0000-0000-0000-'+String(i).padStart(12,'0'),'','openai','gpt-one',now-i,0);
  row.run(thread,'A','vendor','gpt-one',now-4000,7123);
  row.run(other,'B','openai','gpt-two',now+1000,989);
  h.prepare("INSERT INTO thread_turns VALUES(?,?,'inProgress',?,NULL,1)").run(thread,turn,Math.floor(now/1000));
  h.prepare("INSERT INTO thread_turns VALUES(?,?,'completed',?,?,1)").run(other,other,Math.floor(now/1000)-10,Math.floor(now/1000));
  const item=h.prepare("INSERT INTO thread_items VALUES(?,?,?,'NEVER DISCLOSE',?)");
  ['userMessage','reasoning','agentMessage','commandExecution','mcpToolCall','fileChange','imageView','webSearch','contextCompaction'].forEach((kind,i)=>item.run(thread,turn,kind,i));
  item.run(other,other,'commandExecution',1);
  const load=createSessionMonitor(dir), a=load();
  assert.equal(a.rows[0].id,thread.slice(-10));assert.equal(a.rows[0].tokens,7123);
  assert.equal(a.detail.tools,5);assert.equal(a.detail.turns,1);assert.equal(a.detail.completed,0);assert.deepEqual(a.detail.series,[5]);
  assert.deepEqual(a.detail.byKind,{command:1,files:1,media:1,mcp:1,search:1});
  assert.equal(a.rows.length,81);assert.doesNotMatch(JSON.stringify(a),/NEVER DISCLOSE|first_user_message|item_json/);
  const b=load(other.slice(-10));assert.equal(b.detail.tools,1);assert.equal(b.detail.completed,1);assert.equal(b.detail.id,other.slice(-10));
  item.run(other,other,'webSearch',2);assert.equal(load(other.slice(-10)).detail.tools,2);
  s.close();h.close();
});
