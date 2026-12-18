import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createSessionAccounts } from '../lib/session-accounts.mjs';
import { nodeReference } from '../lib/monitor-nodes.mjs';
import { createAuthManager } from '../lib/auth/auth-manager.mjs';
import { resolveRouterThread, createSessionMonitor } from '../lib/live-sessions.mjs';
import { createRequestLogStore } from '../lib/request-log.mjs';
import { createChatRequestBuilder, detectTrailingLoop } from '../lib/chat-request.mjs';
import { createAdminHandler } from '../lib/admin-api.mjs';
import { createRouterHandler } from '../lib/router-handler.mjs';
import { prepareRouterConfig } from '../lib/router-config.mjs';
import { GoalCheckpointStore } from '../lib/goal-checkpoint.mjs';
import { ResponseToolHistoryStore } from '../lib/response-history.mjs';
import { ProviderPool } from '../lib/provider-pool.mjs';
import { RequestBudget } from '../lib/request-budget.mjs';
import { createResponsePipeline } from '../lib/response-pipeline.mjs';
import { fileURLToPath } from 'node:url';
import { once } from 'node:events';
import { Readable, Writable } from 'node:stream';

const first='11001100-0000-0000-0000-012345678901';
const second='22002200-0000-0000-0000-012345678902';
const direct='33003300-0000-0000-0000-012345678903';
const model='gpt-6.3-astra';
const slugs=[model,'gpt-6-luna','deepseek-flash'];
const manual=nodeReference('account','manual@example.invalid');
const automatic=nodeReference('account','default@example.invalid');
function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'router-account-choice-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const authManager=createAuthManager();
  for(const [id,priority] of [['default',1],['manual',95]]) {
    authManager.addAccount({provider:'openai',id:id+'@example.invalid',alias:id,credentials:{accessToken:'local-'+id},
      metadata:{priority,chatgptAccountId:'account-'+id,models:id==='default'?slugs.slice(0,2):[model]},expiresAt:Date.now()+3600000});
  }
  const log=createRequestLogStore();
  log.setDesktopSlugs(slugs);
  const store=createSessionAccounts(home,authManager);
  const select=(thread,slug=model)=>authManager.acquireAccount({provider:'openai',model:slug,subscriptionOnly:true,
    preferredId:store.resolve(thread)?.id})?.id;
  const save=(thread,node,expected='')=>store.change(thread,{model,node,expected},slugs);
  return {home,authManager,log,store,select,save};
}
function makeIndex(home) {
  const db=new DatabaseSync(join(home,'state_5.sqlite'));
  db.exec('create table threads(id,name,model_provider,model,updated_at_ms,archived,thread_source)');
  for (const thread of [first,second,direct]) {
    db.prepare('insert into threads values(?,?,?,?,?,0,?)').run(thread,'',thread===direct?'openai':'codex-router',model,Date.now(),'user');
  }
  db.close();
}
test('选择只对本会话有效，支持恢复自动和重启持久化',t=>{
  const {store,authManager,home,save,select}=fixture(t);
  assert.equal(select(first),'default@example.invalid');
  assert.equal(save(first,manual).status,200);
  assert.equal(select(first),'manual@example.invalid');
  assert.equal(select(second),'default@example.invalid');
  assert.equal(select(first,'gpt-6-luna'),'default@example.invalid');
  assert.equal(authManager.acquireAccount({provider:'openai',model,preferredId:store.resolve(first).id}).id,'default@example.invalid');
  assert.equal(createSessionAccounts(home,authManager).resolve(first).code,manual);
  const file=join(home,'session-accounts.json');
  assert.doesNotMatch(readFileSync(file,'utf8'),/example.invalid|local-|11001100-0000|gpt-6/);
  if(process.platform!=='win32')assert.equal(statSync(file).mode&0o077,0);
  assert.equal(save(first,automatic).status,409);
  assert.equal(save(first,'',manual).status,200);
  assert.equal(select(first),'default@example.invalid');
  assert.equal(createSessionAccounts(home,authManager).resolve(first),null);
});
test('首选账号额度耗尽、冷却、恢复和移除均遵从账号池资格',t=>{
  const {save,authManager,select,store}=fixture(t);
  assert.equal(save(first,manual).status,200);
  const account=authManager.getAccount('manual@example.invalid');
  for(const window of ['fiveHour','weekly']) {
    account.metadata.rateLimits={updatedAt:Date.now(),[window]:{usedPercent:100,resetsAt:Date.now()+60000}};
    assert.equal(select(first),'default@example.invalid');
    assert.equal(save(second,manual).status,409);
    account.metadata.rateLimits[window].resetsAt=Date.now()-1000;
    assert.equal(select(first),'manual@example.invalid');
  }
  authManager.markCooldown(account.id,{cooldownMs:60000});
  assert.equal(select(first),'default@example.invalid');
  authManager.markCooldown('default@example.invalid',{cooldownMs:60000});
  assert.equal(select(first),undefined);
  authManager.clearCooldown('default@example.invalid');
  authManager.removeAccount(account.id);
  assert.equal(store.resolve(first).code,'removed');
  assert.equal(select(first),'default@example.invalid');
  assert.equal(save(first,'','removed').status,200);
});
test('禁止对直连、归档、冲突或不明会话写入偏好',t=>{
  const {home}=fixture(t);makeIndex(home);
  assert.equal(resolveRouterThread(home,first.slice(-10)),first);
  assert.equal(resolveRouterThread(home,direct.slice(-10)),'');
  assert.equal(resolveRouterThread(home,'invalid'),'');
  const db=new DatabaseSync(join(home,'state_5.sqlite'));
  db.prepare('update threads set archived=1 where id=?').run(second);
  db.prepare('insert into threads values(?,?,?,?,?,0,?)').run(first.replace('11001100','44004400'),'','codex-router',model,0,'user');
  db.close();
  assert.equal(resolveRouterThread(home,first.slice(-10)),'');
  assert.equal(resolveRouterThread(home,second.slice(-10)),'');
});
test('同源写入需要真实会话和有效账号，禁止跨站、非本机、旧页面和模型不匹配的修改',async t=>{
  const {home,log,authManager,store}=fixture(t);makeIndex(home);
  const original=process.env.ROUTER_MONITOR_HOME;
  process.env.ROUTER_MONITOR_HOME=home;
  t.after(()=>{if(original===undefined)delete process.env.ROUTER_MONITOR_HOME;else process.env.ROUTER_MONITOR_HOME=original;});
  const handle=createAdminHandler({requestLog:log,sessionAccounts:store,authManager,configPath:join(home,'config.json'),
    catalogPath:join(home,'models.json'),env:{},runtime:{port:15730},targets:[]});
  const post=async (changes={},extra={},ip='127.0.0.1')=>{
    const payload={session:first.slice(-10),model,expected:'',node:manual,...changes};
    const req=Readable.from([Buffer.from(JSON.stringify(payload))]);
    Object.assign(req,{method:'POST',url:'/_admin/api/session-account',socket:{localPort:15730,remoteAddress:ip},
      headers:{host:'127.0.0.1:15730',origin:'http://127.0.0.1:15730','x-router-monitor':'1','content-type':'application/json',...extra}});
    let status,body;
    await handle(req,{writeHead(code){status=code;},end(data){body=JSON.parse(data);}});
    return {status,body};
  };
  assert.equal((await post({},{origin:'https://foreign.invalid'})).status,403);
  assert.equal((await post({},{'x-router-monitor':''})).status,403);
  assert.equal((await post({},{},'192.0.2.1')).status,403);
  assert.equal((await post({session:direct.slice(-10)})).status,409);
  assert.equal((await post({model:'deepseek-flash'})).status,409);
  assert.equal((await post({node:'unknown'})).status,400);
  assert.deepEqual(await post(),{status:200,body:{ok:true,node:manual}});
  assert.equal((await post()).status,409);
  assert.equal(store.resolve(first).code,manual);assert.equal(store.resolve(second),null);
  assert.equal((await post({node:'',expected:manual})).status,200);
});
test('损坏的偏好文件不能阻断自动分配或被静默覆盖',t=>{
  const {home,authManager}=fixture(t);
  const file=join(home,'session-accounts.json');writeFileSync(file,'corrupt');
  const store=createSessionAccounts(home,authManager);
  assert.equal(store.ready,false);assert.equal(store.resolve(first),null);
  assert.equal(store.change(first,{model,node:manual,expected:''},slugs).status,503);
  assert.equal(readFileSync(file,'utf8'),'corrupt');
});
test('合并入口忽略同名不同操作，仅识别同一轮内的完全重复',()=>{
  const many=Array.from({length:12},(_,i)=>({type:'custom_tool_call',name:'edit',input:'operation-'+i}));
  assert.equal(detectTrailingLoop(many).kind,'semantic');
  const options={exactOnly:true};
  assert.equal(detectTrailingLoop(many,options),null);
  const same=Array(3).fill(many[0]);
  assert.equal(detectTrailingLoop(same,options).kind,'exact');
  assert.equal(detectTrailingLoop([...same,{type:'message',role:'user'},many[0]],options),null);
});

function forwarding(t) {
  const f=fixture(t);
  const {log,store,authManager}=f;
  const baseDir=fileURLToPath(new URL('../',import.meta.url));
  const configPath=join(baseDir,'config.json');
  const config=JSON.parse(readFileSync(configPath));
  const {targets}=prepareRouterConfig(config,{env:{},defaultCodexHome:f.home,baseDir,configPath});
  const key='c'.repeat(64);
  const catalog={models:slugs.map(slug=>({slug,display_name:slug,visibility:'list'}))};
  const goalCheckpoints=new GoalCheckpointStore(), events=[], trace=[];
  let desktopReads=0;
  const mock={};
  const handler=createRouterHandler({targets,catalog,config,goalCheckpoints,desktopMenu:{key,models:catalog.models},authManager,
    sessionAccounts:store,providerPool:new ProviderPool(targets),responseHistory:new ResponseToolHistoryStore(),
    requestLog:log,requestBudget:new RequestBudget(),maxRequestBytes:1000000,flog:event=>events.push(event),
    ...createChatRequestBuilder({config,goalCheckpoints,flog:event=>events.push(event)}),...createResponsePipeline({heartbeatMs:15000}),
    getKey:()=> 'local-deepseek',getOpenAiAuth:async()=>{desktopReads++;throw Error('No desktop fallback');},relayNonTextParts:async()=>0,
    openStream:async ({headers,host,body})=>{
      const call={host,body:JSON.parse(body),auth:headers.authorization,account:headers['chatgpt-account-id']};
      trace.push(call);
      if(await mock.reject?.(call)) return {status:429,headers:{'x-codex-primary-used-percent':'100','x-codex-primary-window-minutes':'300','x-codex-primary-reset-after-seconds':'3600'},stream:Readable.from([])};
      const s=host==='chatgpt.com'
        ?'event: response.completed\ndata: {"type":"response.completed","response":{"id":"stub","status":"completed","output":[]}}\n\n'
        :'data: {"id":"mock","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
      return {status:200,headers:{'content-type':'text/event-stream'},stream:Readable.from([Buffer.from(s)])};
    }});
  async function call(thread,slug=model,extra=[]){
    const input=[{role:'user',type:'message',content:'fixture'},...extra];
    const req=Readable.from([Buffer.from(JSON.stringify({model:slug,input,stream:true}))]);
    Object.assign(req,{url:'/combined/v1/responses',method:'POST',headers:{authorization:'Bearer '+key,'thread-id':thread,
      'x-codex-turn-metadata':JSON.stringify({thread_id:thread,turn_id:direct})}});
    const res=new Writable({write(b,e,d){d()}});
    res.writeHead=n=>{res.headersSent=true;res.statusCode=n;return res};res.flushHeaders=()=>{};
    const done=once(res,'finish');
    await handler(req,res);await done;
    assert.equal(desktopReads,0);
    return res.statusCode;
  }
  return {...f,call,trace,events,mock,view:()=>createSessionMonitor(null,log,{authManager,sessionAccounts:store})()};
}

test('并行会话分别走首选和默认账号，修改首选不影响在途请求',async t=>{
  const {save,call,trace,mock,view}=forwarding(t);
  const hold=Promise.withResolvers(), seen=Promise.withResolvers();
  mock.reject=async q=>{if(q.account==='account-manual'){seen.resolve();await hold.promise;}return false;};
  assert.equal(save(first,manual).status,200);
  const active=call(first);
  await seen.promise;
  assert.equal(save(first,'',manual).status,200);
  assert.equal(await call(second),200);
  const q=view().recent.find(r=>r.session===first.slice(-10));
  assert.equal(q.preferredNode,manual);assert.equal(q.node,manual);
  hold.resolve();assert.equal(await active,200);
  assert.equal(await call(first),200);
  assert.deepEqual(trace.map(q=>q.auth),['Bearer local-manual','Bearer local-default','Bearer local-default']);
  assert.doesNotMatch(JSON.stringify(view()),/local-manual|account-manual|fixture|example.invalid/);
});
test('手选账号收到 429 时在同一请求内换号，后续请求预先跳过耗尽账号',async t=>{
  const {save,call,trace,mock,view}=forwarding(t);
  mock.reject=q=>q.account==='account-manual';
  assert.equal(save(first,manual).status,200);
  assert.equal(await call(first),200);
  assert.equal(await call(first),200);
  assert.deepEqual(trace.map(q=>q.account),['account-manual','account-default','account-default']);
  assert.ok(trace.every(q=>q.host==='chatgpt.com' && q.body.model===model));
  const [next,original]=view().recent;
  assert.deepEqual(original.priorNodes,[manual]);assert.equal(original.node,automatic);
  assert.equal(next.preferredNode,manual);assert.equal(next.node,automatic);assert.equal(next.attempts,1);
});
test('合并入口 GPT 与 DeepSeek 不会把工具调用当作用户指令追加到对话',async t=>{
  const {save,call,events,trace}=forwarding(t);
  assert.equal(save(first,manual).status,200);
  for(const slug of [model,'deepseek-flash']){
    for(const repeated of [false,true]){
      const extra=Array.from({length:10},(_,i)=>[
        {type:'function_call',name:'read',call_id:'call_'+i,arguments:JSON.stringify({n:repeated?0:i})},
        {type:'function_call_output',call_id:'call_'+i,output:'ok'},
      ]).flat();
      assert.equal(await call(first,slug,extra),200);
      assert.doesNotMatch(JSON.stringify(trace.at(-1).body),/系统熔断|无效循环/);
    }
  }
  assert.equal(events.filter(e=>e.event==='loop_breaker.observed').length,2);
  assert.equal(trace[2].host,'api.deepseek.com');assert.equal(trace[2].account,undefined);
  assert.equal(trace[2].auth,'Bearer local-deepseek');
});
