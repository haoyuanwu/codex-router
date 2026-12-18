import test from "node:test";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import assert from "node:assert/strict";
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync,readFileSync,rmSync,writeFileSync } from "node:fs";
import { createSessionMonitor, requestIdentity, combineSessions } from "../lib/live-sessions.mjs";
import { createRequestLogStore } from "../lib/request-log.mjs";
import { desktopDeepSeekCatalog, desktopDeepSeekTargets } from '../lib/desktop-deepseek.mjs';
import { prepareRouterConfig } from '../lib/router-config.mjs';
import { inspectModelCatalog } from '../lib/model-routing-plan.mjs';
import {createRouterHandler} from '../lib/router-handler.mjs';
import {once} from 'node:events';
import {Readable,Writable} from 'node:stream';
const thread='00000000-0000-0000-0000-014567891234',turn='10000000-0000-0000-0000-014567891235';
const other='20000000-0000-0000-0000-014567891236';
const meta={'thread-id':thread,'x-codex-turn-metadata':JSON.stringify({thread_id:thread,turn_id:turn})};
test('Only UUID identifiers are used',()=>{
 assert.deepEqual(requestIdentity(meta),{thread,turn});
 assert.deepEqual(requestIdentity({'session-id':'secret','x-codex-turn-metadata':'{'},{prompt_cache_key:'secret'}),{thread:'',turn:''});
});
test('Exact thread + turn required, old turns and parallel chats never misattributed',()=>{
 const log=createRequestLogStore();
 const id=log.begin({identity:{thread,turn},model:"local",body:'secret',path:'/v1/responses?secret'});
 log.attempt(id,'first');log.dispatch(id,'first-model');
 log.attempt(id,'second');log.dispatch(id,'upstream');
 log.appendResponse(id,'secret');
 log.begin({identity:{thread:other,turn},model:'different'});
 log.begin({identity:{thread,turn:other},model:'different'});
 const rows=[{thread,turn},{thread:other,turn:other}];
 const out=combineSessions(rows,log.routes());
 assert.equal(out.rows[0].request.sent,'upstream');assert.equal(out.rows[0].request.attempts,2);
 assert.equal(out.rows[0].pending,1);assert.equal(out.rows[1].request,null);
 log.finish(id,{status:'error',upstreamStatus:429,error:'secret'});
 const done=combineSessions(rows,log.routes());
 assert.equal(done.rows[0].pending,0);assert.equal(done.rows[0].request.status,'error');
 assert.ok(!JSON.stringify(done).includes('secret'));assert.ok(!JSON.stringify(done).includes(thread));
});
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
   st.prepare('insert into threads values(?,?,?,?,?,?,?)').run(i,'会话','openai','old',now-age,0,i===turn?'guardian_review':'user');
   h.prepare('insert into thread_turns values(?,?,?,?,?,?)').run(i,turn,'inProgress',Math.floor((now-age)/1000),null,2);
 }
 l.prepare('insert into logs values(?,?,?,?,?,?)').run(thread,Math.floor(now/1000),0,1,'turn_id='+turn+' responses_api{model=gpt-real wire_api=responses} secret','codex_http_client::request');
 [st,h,l].forEach(x=>x.close());
 const v=createSessionMonitor(dir)();
 assert.equal(v.rows.length,2);assert.equal(v.rows[0].observed,'gpt-real');assert.equal(v.rows[1].status,'stale');assert.ok(!JSON.stringify(v).includes('secret'));
 assert.equal(createSessionMonitor(dir+'/none')().source,'unavailable');
});
const d=fileURLToPath(new URL('../',import.meta.url));
const config=JSON.parse(readFileSync(d+'/config.json'));
const catalog={models:['gpt-6.3-astra','deepseek-flash','deepseek-v4-pro'].map(slug=>({slug,display_name:slug,visibility:'list'}))};
const {targets}=prepareRouterConfig(config,{env:{},defaultCodexHome:d+'/.runtime/.codex',baseDir:d,configPath:d+'/config.json'});
test('Isolated provider does not include or send GPT, verified channel only',()=>{
 assert.equal(inspectModelCatalog(catalog).errors.length,0);
 const menu=desktopDeepSeekCatalog(catalog,targets);
 assert.deepEqual(menu.models.map(x=>x.slug),['deepseek-flash','deepseek-v4-pro']);
 for(const slug of menu.models.map(x=>x.slug))assert.deepEqual(desktopDeepSeekTargets(targets,slug).map(x=>x.name),['deepseek-chat']);
 assert.deepEqual(desktopDeepSeekTargets(targets,'gpt-6.3-astra'),[]);
});
test('Handler uses the scoped catalog, including current app version query',async()=>{
 const handler=createRouterHandler({targets,catalog});
 let body;
 await handler({url:'/deepseek/v1/models?client_version=0.178.0',method:'GET',headers:{}},{writeHead(code){assert.equal(code,200)},end(data){body=JSON.parse(data)}});
 assert.equal(body.models.length,2);assert.equal(body.models[0].display_name,'DeepSeek Flash');
});
import {ProviderPool} from '../lib/provider-pool.mjs';
import {GoalCheckpointStore} from '../lib/goal-checkpoint.mjs';
import {ResponseToolHistoryStore} from '../lib/response-history.mjs';
import {RequestBudget} from '../lib/request-budget.mjs';
import {createChatRequestBuilder} from '../lib/chat-request.mjs';
import {createResponsePipeline} from '../lib/response-pipeline.mjs';
test('Desktop Responses through the live handler incl concurrent tool conversions, telemetry and GPT guard',async()=>{
 const goalCheckpoints=new GoalCheckpointStore();
 const log=createRequestLogStore(), seen=[];
 const ready=Promise.withResolvers(), release=Promise.withResolvers();
 const handler=createRouterHandler({
  targets,catalog,config,goalCheckpoints,providerPool:new ProviderPool(targets),responseHistory:new ResponseToolHistoryStore(),
  requestLog:log,requestBudget:new RequestBudget(),maxRequestBytes:1000000,
  ...createChatRequestBuilder({config,goalCheckpoints,flog:()=>{}}),
  ...createResponsePipeline({heartbeatMs:15000}),
  getKey:()=> 'local-test',relayNonTextParts:async ()=>0,
  openStream:async ({body,host,path})=>{
   const request=JSON.parse(body);seen.push([request.model,host,path]);
   const event=JSON.stringify({id:'mock',model:request.model,choices:[{index:0,delta:{role:'assistant',content:'acknowledged'},finish_reason:'stop'}]});
   if(seen.length===2)ready.resolve();
   await release.promise;
   return {status:200,stream:Readable.from([Buffer.from('data: '+event+'\n\ndata: [DONE]\n\n')]),headers:{'content-type':'text/event-stream'}};
  }
 });
 async function call(model,tid){
   const raw=JSON.stringify({model,stream:true,input:[{role:'user',type:'message',content:[{type:'input_text',text:'test'}]}]});
   const req=Readable.from([Buffer.from(raw)]);
   Object.assign(req,{url:'/deepseek/v1/responses',method:'POST',headers:{...meta,'thread-id':tid,'x-codex-turn-metadata':JSON.stringify({thread_id:tid,turn_id:turn})}});
   let output='';
   const res=new Writable({write(chunk,enc,done){output+=String(chunk);done()}});
   res.writeHead=(s)=>{res.statusCode=s;res.headersSent=true;return res};res.flushHeaders=()=>{};
   const pending=once(res,'finish');
   await handler(req,res);await pending;
   return [res.statusCode,output];
 }
 const a=call('deepseek-flash',thread),b=call('deepseek-v4-pro',other);
 await ready.promise;
 const matched=combineSessions([{thread,turn},{thread:other,turn}],log.routes());
 release.resolve();
 const results=await Promise.all([a,b]);
 assert.deepEqual(results.map(r=>r[0]),[200,200],results.map(r=>r[1].slice(0,150)).join(' '));
 assert.ok(results.every(r=>r[1].includes('acknowledged')));
 assert.deepEqual(matched.rows.map(r=>r.request.sent),['deepseek-flash','deepseek-v4-pro']);
 assert.ok(matched.rows.every(r=>r.pending===1 && r.request.target==='deepseek-chat'));
 assert.ok(log.routes().every(r=>r.status==='ok'));
 assert.equal((await call('gpt-6.3-astra',thread))[0],400);
 assert.equal(seen.length,2);assert.ok(seen.every(x=>x[1]==='api.deepseek.com' && x[2].endsWith('/chat/completions')));
});

test('Merged menu requires its local key and isolates official subscription from paid API and DeepSeek', async()=>{
 const key='b'.repeat(64), desktopMenu={key,models:[
  {slug:'gpt-6.3-astra',display_name:'GPT-6.3-Astra',visibility:'list'},
  {slug:'gpt-reserve',visibility:'hide'}
 ]};
 const seen=[], log=createRequestLogStore(), goalCheckpoints=new GoalCheckpointStore();
 let account={id:'fake-user',metadata:{chatgptAccountId:'own-account'}};
 let desktopReads=0;
 const handler=createRouterHandler({targets,catalog,config,goalCheckpoints,desktopMenu,
  providerPool:new ProviderPool(targets),responseHistory:new ResponseToolHistoryStore(),
  requestLog:log,requestBudget:new RequestBudget(),maxRequestBytes:1000000,
  ...createChatRequestBuilder({config,goalCheckpoints,flog:()=>{}}),...createResponsePipeline({heartbeatMs:15000}),
  authManager:{acquireAccount:()=>account,getValidCredentials:async()=>({accessToken:'subscription-demo'})},
  getOpenAiAuth:()=>{desktopReads++;throw Error('Never use desktop login');},
  getKey:()=> 'vendor-demo',relayNonTextParts:async()=>0,
  openStream:async ({headers,host,path,body})=>{
   const {model}=JSON.parse(body);
   seen.push([model,host,path,headers.authorization,headers['chatgpt-account-id']]);
   const event=host==='chatgpt.com'
    ? 'event: response.completed\ndata: {"type":"response.completed","response":{"id":"example","status":"completed","output":[]}}\n\n'
    : 'data: {"id":"example","choices":[{"index":0,"delta":{"role":"assistant","content":"okay"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
   return {status:200,headers:{'content-type':'text/event-stream'},stream:Readable.from([Buffer.from(event)])};
  }});
 async function call(model,credential=key){
  const req=Readable.from([Buffer.from(JSON.stringify({model,input:[{type:'message',role:'user',content:'test'}],stream:true}))]);
  Object.assign(req,{url:'/combined/v1/'+(model?'responses':'models'),method:model?'POST':'GET',
    headers:{...meta,authorization:'Bearer '+credential,'chatgpt-account-id':'do-not-forward'}});
  let text='';
  const res=new Writable({write(b,e,d){text+=String(b);d()}});
  res.writeHead=n=>{res.headersSent=true;res.statusCode=n;return res};res.flushHeaders=()=>{};
  const done=once(res,'finish');
  await handler(req,res);await done;return {code:res.statusCode,text};
 }
 assert.equal((await call(null,'incorrect')).code,401);
 assert.equal((await call('gpt-6.3-astra','incorrect')).code,401);
 const slugs=JSON.parse((await call(null)).text).models.map(m=>m.slug);
 assert.deepEqual(slugs,['gpt-6.3-astra','deepseek-flash','deepseek-v4-pro']);
 for(const model of slugs){
  const r=await call(model); assert.equal(r.code,200,r.text.slice(0,120));
 }
 assert.deepEqual(seen[0],['gpt-6.3-astra','chatgpt.com','/backend-api/codex/responses','Bearer subscription-demo','own-account']);
 assert.ok(seen.slice(1).every(r=>r[1]==='api.deepseek.com'&&r[3]==='Bearer vendor-demo'&&!r[4]));
 assert.equal((await call('gpt-not-in-menu')).code,400);
 account=null;
 const unavailable=await call('gpt-6.3-astra');assert.ok(unavailable.code>=400);
 assert.equal(seen.length,3);assert.equal(desktopReads,0);
 assert.ok(log.list().every(r=>!r.requestBodyBytes&&!r.responseChars));
});

import { monitorNodes, nodeReference } from '../lib/monitor-nodes.mjs';

test('Account aliases take precedence, generated aliases are masked, pool keys never enter the monitor', () => {
  const accounts = [
    {id:'openai_confidential_example.com', provider:'openai', email:'confidential@example.com',
     alias:'ChatGPT (confidential@example.com)',status:'active',hasCredentials:true},
    {id:'secret-two',provider:'openai',email:'beta@example.com',alias:'开发专用',status:'active',hasCredentials:true},
    {id:'secret-three',provider:'openai',email:'canonical@example.com',alias:'secret-three',status:'active',hasCredentials:true},
    {id:'secret-four',provider:'openai',email:'',alias:'sk-do-not-share',status:'auth_expired',hasCredentials:true},
  ];
  const authManager={listAccounts:params=>{assert.equal(params.sanitized,true);return accounts;}};
  const keyPool={listWithCooldown:()=>[{id:'secret-pool',target:'deepseek-chat',label:'应用 A',maskedKey:'secret',refName:'secret'}]};
  const out=monitorNodes({authManager,keyPool});
  assert.equal(out.length,5);
  assert.equal(out[1].label,'开发专用');
  assert.equal(out[4].label,'应用 A');
  assert.equal(out[3].status,'disabled');
  assert.match(out[0].label,/^c•••l@example.com/);
  assert.notEqual(out[0].label,out[2].label);
  assert.equal(nodeReference('pool','secret-pool'),out[4].code);
  assert.equal(nodeReference('env','unused'),'');
  assert.doesNotMatch(JSON.stringify(out),/secret|canonical|confidential|beta@|sk-do-not-share|refName|maskedKey/);
});

test('A 429 retry clears the old node before dispatch, concurrent requests stay in a single row',()=>{
  const store=createRequestLogStore(), name='chatgpt-subscription';
  const first=store.begin({identity:{thread,turn},model:'gpt-6.3-astra'});
  const alpha=nodeReference('account','private-alpha'), beta=nodeReference('account','private-beta');
  store.attempt(first,name);store.dispatch(first,'gpt-6.3-astra',alpha);
  const current=()=>combineSessions([{thread,turn,status:'inProgress',started:Date.now()-5000}],store.routes()).rows[0];
  assert.equal(current().request.node,alpha);
  store.attempt(first,name);
  assert.equal(current().request.node,'');
  store.dispatch(first,'gpt-6.3-astra',beta);
  assert.equal(current().request.node,beta);
  assert.equal(current().request.attempts,2);
  assert.deepEqual(current().request.priorNodes,[alpha]);
  const second=store.begin({identity:{thread,turn},model:'gpt-6.1-sol'});
  store.attempt(second,name);store.dispatch(second,'gpt-6.1-sol',alpha);
  assert.equal(current().parallel.length,1);assert.equal(current().pending,2);
  assert.equal(current().parallel[0].node,beta);
  store.finish(second,{status:'ok'});
  assert.equal(current().request.node,beta);
  assert.doesNotMatch(JSON.stringify(current()),/private/);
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
  row.run(thread,'A','codex-router','gpt-one',now-4000,7123);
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

import { createAuthManager, quotaBlockedUntil } from '../lib/auth/auth-manager.mjs';
test('Exhausted hour and week windows cannot win on priority, reset and unsupported models are respected',()=>{
  let now=Number(new Date('2026-01-01T00:00:00Z'));
  const pool=createAuthManager({now:()=>now});
  const one=pool.addAccount({id:'one',provider:'openai',metadata:{priority:1,rateLimits:{
    updatedAt:now, fiveHour:{usedPercent:100,windowMinutes:300,resetsAt:now+60000},
    weekly:{usedPercent:3,windowMinutes:10080,resetsAt:now+36000000},
  }}});
  const two=pool.addAccount({id:'two',provider:'openai',metadata:{models:['gpt-test'],priority:90}});
  const select=model=>pool.acquireAccount({provider:'openai',model,subscriptionOnly:true});
  assert.equal(select('gpt-test').id,two.id);
  assert.equal(select('gpt-only-one'),null);
  assert.equal(quotaBlockedUntil(one.metadata.rateLimits,now),now+60000);
  now+=60001;
  assert.equal(select('gpt-test').id,one.id);
  one.metadata.rateLimits.weekly.usedPercent=100;
  assert.equal(select('gpt-test').id,two.id);
  two.metadata.rateLimits=one.metadata.rateLimits;
  assert.equal(select('gpt-test'),null);
  now+=36000000;
  assert.equal(select('gpt-test').id,one.id);
});
test('Only real dispatches and response activity set directional timestamps, new attempts reset both',()=>{
  let now=1000;
  const log=createRequestLogStore({now:()=>now});
  const request=log.begin({identity:{thread,turn},model:'model',metadataOnly:true});
  const read=()=>combineSessions([{thread,turn}],log.routes()).rows[0].request;
  log.attempt(request,'chatgpt-subscription');
  assert.equal(read().dispatchedAt,null);assert.equal(read().replyAt,null);
  log.dispatch(request,'model',nodeReference('account','one'),true);
  assert.equal(read().dispatchedAt,1000);assert.equal(read().proxy,true);
  now+=800;log.reply(request);assert.equal(read().replyAt,1800);
  now+=500;log.reply(request);assert.equal(read().lastReplyAt,2300);
  log.attempt(request,'deepseek-chat');
  assert.equal(read().dispatchedAt,null);assert.equal(read().replyAt,null);assert.equal(read().node,'');
  log.dispatch(request,'deepseek-flash',nodeReference('pool','two'),false);
  assert.equal(read().proxy,false);
  log.finish(request,{status:'error',upstreamStatus:429});
  log.reply(request);assert.equal(read().replyAt,null);
});

test('The actual menu and new-thread default are independent of active threads, accounts and credentials',()=>{
  const home=mkdtempSync(tmpdir()+'/desktop-menu-'), log=createRequestLogStore();
  try {
    log.setDesktopSlugs(['gpt-6.3-astra','deepseek-flash','sk-do-not-show','gpt-6.3-astra']);
    for(const [configured,expected] of [['codex-router','codex-router'],['openai','openai'],['unknown-string','other']]){
      writeFileSync(home+'/config.toml','model_provider = "'+configured+'"\n[profiles.other]\nmodel_provider = "private-value"');
      const summary=createSessionMonitor(home,log)();
      assert.deepEqual(summary.desktop,{provider:expected,models:['gpt-6.3-astra','deepseek-flash']});
      assert.ok(!JSON.stringify(summary).includes('private-value'));
    }
    writeFileSync(home+'/config.toml','[profiles.router]\nmodel_provider = "codex-router"');
    assert.equal(createSessionMonitor(home,log)().desktop.provider,null);
  } finally {rmSync(home,{recursive:true,force:true});}
});

test('End to end 429 switches to the next subscription with the exact model before forwarding the response',async()=>{
  const model='gpt-6.3-astra', catalog={models:[{slug:model,display_name:'demo',visibility:'list'}]};
  const key='a'.repeat(64);
  const authManager=createAuthManager({});
  for(const alias of ['主账号','备用账号']){
    const name=alias==='主账号'?'fictional_primary':'example_backup';
    authManager.addAccount({id:name,provider:'openai',alias,credentials:{accessToken:'demo-'+name},expiresAt:Date.now()+3000000,metadata:{priority:alias==='主账号'?5:10}});
  }
  const goalCheckpoints=new GoalCheckpointStore(), log=createRequestLogStore(), snapshots=[];
  const handler=createRouterHandler({targets,catalog,config,goalCheckpoints,desktopMenu:{key,models:catalog.models},authManager,
    providerPool:new ProviderPool(targets),responseHistory:new ResponseToolHistoryStore(),
    requestLog:log,requestBudget:new RequestBudget(),maxRequestBytes:1000000,
    ...createChatRequestBuilder({config,goalCheckpoints,flog:()=>{}}),...createResponsePipeline({heartbeatMs:15000}),
    getOpenAiAuth:async()=>{throw Error('No desktop fallback');},relayNonTextParts:async()=>0,
    openStream:async ({headers,host,path,body})=>{
      assert.equal(host,'chatgpt.com');assert.equal(JSON.parse(body).model,model);
      const items=createSessionMonitor(null,log,{authManager})();
      const r=combineSessions([{thread,turn}],log.routes()).rows[0];
      assert.equal(r.request.sent,model);
      assert.equal(r.pending,1);
      const match=items.nodes.find(n=>n.code===r.request.node);
      snapshots.push(match.label);
      assert.ok(!JSON.stringify(items).includes('fictional_primary'));
      if(snapshots.length===1){
        assert.equal(headers.authorization,'Bearer demo-fictional_primary');
        return {status:429,headers:{'x-codex-primary-used-percent':'100','x-codex-primary-window-minutes':'300','x-codex-primary-reset-after-seconds':'3600'},stream:Readable.from([])};
      }
      assert.equal(headers.authorization,'Bearer demo-example_backup');
      const s='event: response.completed\ndata: {"type":"response.completed","response":{"id":"stub","status":"completed","output":[]}}\n\n';
      return {status:200,headers:{'content-type':'text/event-stream'},stream:Readable.from([Buffer.from(s)])};
    }});
  const req=Readable.from([Buffer.from(JSON.stringify({model,input:[{type:'message',role:'user',content:'fixture'}],stream:true}))]);
  Object.assign(req,{url:'/combined/v1/responses',method:'POST',headers:{authorization:'Bearer '+key,'thread-id':thread,'x-codex-turn-metadata':JSON.stringify({thread_id:thread,turn_id:turn})}});
  let out='';
  const res=new Writable({write(b,e,d){out+=String(b);d()}});
  res.writeHead=n=>{res.headersSent=true;res.statusCode=n;return res};res.flushHeaders=()=>{};
  const done=once(res,'finish');
  await handler(req,res); await done;
  assert.equal(res.statusCode,200,out.slice(0,220));
  assert.deepEqual(snapshots,['主账号','备用账号']);
  const final=createSessionMonitor(null,log,{authManager})();
  assert.equal(final.recent.length,1);
  assert.equal(final.recent[0].attempts,2);
  assert.deepEqual(final.recent[0].priorNodes,[final.nodes[0].code]);
  assert.equal(final.nodes.find(n=>n.code===final.recent[0].node).label,'备用账号');
  assert.equal(final.nodes[0].status,'exhausted');
  assert.equal(final.recent[0].proxy,true);
  assert.ok(final.recent[0].lastReplyAt >= final.recent[0].replyAt && final.recent[0].replyAt >= final.recent[0].dispatchedAt);
  assert.ok(final.recent[0].dispatchedAt>0);
  assert.equal(JSON.parse(JSON.stringify(final.nodes))[0].models[0],model);
  assert.equal(final.nodes[1].status,'ready');
  assert.equal(final.recent[0].status,'ok');
});
