import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { createSessionMonitor } from '../lib/live-sessions.mjs';
import { flattenTree, sessionTree, withAncestors } from '../web-admin/src/views/sessions/sessionTree.js';

const uuid=n=>'019b2000-0000-7000-a000-'+String(n).padStart(12,'0');
const short=n=>uuid(n).slice(-10);
const live=row=>row.status==='inProgress'||row.pending>0;
function setup(t) {
  const home=realpathSync(mkdtempSync(join(tmpdir(),'router-forks-')));
  const dir=join(home,'sessions','2026','12','17');
  mkdirSync(dir,{recursive:true});
  const db=new DatabaseSync(join(home,'state_5.sqlite'));
  const history=new DatabaseSync(join(home,'thread_history_1.sqlite'));
  t.after(()=>{db.close();history.close();rmSync(home,{recursive:true,force:true});});
  db.exec('CREATE TABLE threads(id,name,model_provider,model,created_at_ms,updated_at_ms,archived,thread_source,tokens_used,rollout_path,attached_thread_parent_id)');
  history.exec('CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal);CREATE TABLE thread_items(thread_id,turn_id,item_type,rollout_ordinal,item_json)');
  const now=Date.now();
  const filename=n=>join(dir,'rollout-'+uuid(n)+'.jsonl');
  function add(n,parent=0,{active=false,source='user',archived=0,attached=null,meta={},skip=false,updated=now-n,model='gpt-a'}={}) {
    const id=uuid(n), turn=uuid(n+5000), path=filename(n);
    db.prepare('INSERT INTO threads VALUES(?,?,?,?,?,?,?,?,?,?,?)')
      .run(id,'same name','codex-router',model,now-100000+n,updated,archived,source,n*100,path,attached);
    history.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?,?)')
      .run(id,turn,active?'inProgress':'completed',Math.floor(now/1000)-10,active?null:Math.floor(now/1000),n+10);
    for(let i=1;i<=n%5;i++)history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?)').run(id,turn,'fileChange',i,'private-body');
    if (!skip) writeFileSync(path,JSON.stringify({type:'session_meta',payload:{id,thread_source:source,
      forked_from_id:parent?uuid(parent):undefined,base_instructions:'private-header',...meta}})+'\n'+
      JSON.stringify({type:'event_msg',payload:{forked_from_id:uuid(1),text:'private-body'}})+'\n');
  }
  return {home,db,add,filename,monitor:createSessionMonitor(home)};
}

test('Only verified user forks form a tree, one live child does not activate relatives',t=>{
  const {add,monitor}=setup(t);
  add(1);add(2,1);add(3,2,{active:true});add(4,1);add(5,0,{attached:uuid(1),meta:{parent_thread_id:uuid(1)}});
  add(6,1,{source:'subagent'});add(7,1,{source:'guardian_review'});add(8,1,{archived:1});
  const snap=monitor('',true);
  assert.equal(snap.source,'ready');
  assert.equal(snap.rows.length,5);
  assert.deepEqual(Object.keys(snap.details),[short(3)]);
  const tree=sessionTree(snap.rows,live);
  assert.equal(tree.count,3);
  assert.equal(tree.roots.length,2);
  assert.equal(tree.roots[0].liveCount,1);
  assert.deepEqual(flattenTree(tree.roots).map(r=>[r.id,r.depth,r.branchNumber]),[
    [short(1),0,''],[short(2),1,'1'],[short(3),2,'1.1'],[short(4),1,'2'],[short(5),0,''],
  ]);
  for(let i=1;i<=4;i++) {
    assert.equal(tree.index.get(short(i)).tools,i);
    assert.equal(tree.index.get(short(i)).tokens,i*100);
  }
  assert.equal(tree.index.get(short(5)).isBranch,false);
  assert.equal(monitor(short(1),true).detail.tools,1);
  assert.doesNotMatch(JSON.stringify(snap),/private-|rollout|\.jsonl|019b2000-|forked_from_id|base_instructions/);
  const folds=new Set([short(2)]);
  assert.deepEqual(flattenTree(tree.roots,folds).map(r=>r.id),[1,2,4,5].map(short));
  const match=withAncestors(tree.index,[short(3)]);
  assert.deepEqual(flattenTree(tree.roots,folds,match).map(r=>r.id),[1,2,3].map(short));
  assert(folds.has(short(2)));
});

test('Missing, archived, invalid and cyclic origins never expose a fabricated ancestor',t=>{
  const {add,monitor,filename,home}=setup(t);
  add(1,0,{archived:1});add(2,1);add(3,3);add(4,5);add(5,4);add(6,2,{meta:{id:uuid(7)}});
  add(7,2,{meta:{thread_source:'subagent'}});add(8,2,{skip:true});add(9,2,{skip:true});
  const outside=join(home,'outside.jsonl');
  writeFileSync(outside,JSON.stringify({type:'session_meta',payload:{id:uuid(9),forked_from_id:uuid(2)}}));
  symlinkSync(outside,filename(9));
  add(10,0,{skip:true});writeFileSync(filename(10),'{bad\n');
  add(11,0,{skip:true});writeFileSync(filename(11),JSON.stringify({type:'event_msg',payload:{id:uuid(11),forked_from_id:uuid(2)}}));
  const snap=monitor('',true);
  assert.equal(snap.rows.length,10);
  assert(snap.rows.every(r=>r.parentId===null));
  assert.deepEqual(snap.rows.filter(r=>r.isBranch).map(r=>r.id),[short(2)]);
  assert.doesNotMatch(JSON.stringify(snap),/outside|\.jsonl|private-/);
  assert.deepEqual(snap.details,{});
});

test('An old parent and grandparent remain visible past the 80-row cutoff',t=>{
  const {add,monitor}=setup(t);
  add(1,0,{updated:1000,model:null});add(2,1,{updated:2000});add(3,2,{active:true});
  for(let i=4;i<94;i++)add(i);
  const snap=monitor('',true);
  const tree=sessionTree(snap.rows,live);
  assert.deepEqual(tree.index.get(short(3)).ancestors,[short(1),short(2)]);
  assert.equal(tree.index.get(short(1)).liveCount,1);
  assert.equal(tree.index.get(short(1)).tools,1);
});
