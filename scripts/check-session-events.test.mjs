import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync, mkdirSync, mkdtempSync, rmSync, appendFileSync } from 'node:fs';
import { createEventReader } from '../lib/session-events.mjs';

test('同会话换模、重复快照、末行未完成与历史计数间断', t => {
  const home = realpathSync(mkdtempSync(join(tmpdir(),'monitor-events-')));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  mkdirSync(join(home,'sessions'));
  const id=randomUUID(), a=randomUUID(), b=randomUUID();
  const file=join(home,'sessions','rollout-'+id+'.jsonl');
  const state=new DatabaseSync(join(home,'state_5.sqlite'));
  state.exec('CREATE TABLE threads(id, rollout_path, model_provider, archived, thread_source)');
  state.prepare("INSERT INTO threads VALUES(?,?, 'vendor',0,'user')").run(id,file);
  state.close();
  const history=new DatabaseSync(join(home,'thread_history_1.sqlite'));
  history.exec('CREATE TABLE thread_turns(thread_id,turn_id)');
  for(const turn of [a,b]) history.prepare('INSERT INTO thread_turns VALUES(?,?)').run(id,turn);
  history.close();
  let ordinal=0;
  const line=(type,payload,ending='\n')=>appendFileSync(file,JSON.stringify({
    timestamp:new Date().toISOString(),ordinal:ordinal++,type,payload,
  })+ending);
  const count=(total,last,ending)=>line('event_msg',{type:'token_count',info:{
    total_token_usage:{total_tokens:total},last_token_usage:{total_tokens:last,input_tokens:last-2,output_tokens:2},
  }},ending);
  line('session_meta',{id,thread_source:'user'});
  line('turn_context',{turn_id:a,model:'model-a'});
  line('response_item',{type:'message',text:'PRIVATE-CONTENT'});
  count(15,15);
  count(15,15);
  line('turn_context',{turn_id:b,model:'model-b'});
  count(26,11,'');
  const read=createEventReader(home);
  assert.deepEqual(read({days:7}).rows.map(r=>[r.model,r.tokens]),[['model-a',15]]);
  appendFileSync(file,'\n');
  count(26,11);
  count(55,10);
  const key=id.slice(-10);
  const data=read({ids:[key]});
  assert.equal(data[key].partial,true);
  assert.deepEqual(data[key].usage.map(r=>[r.model,r.tokens,r.calls]),[['model-a',15,1],['model-b',11,1]]);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE-CONTENT|rollout-|\.jsonl/);
  assert.equal(read({days:7}).rows.reduce((n,r)=>n+r.tokens,0),26);
});
