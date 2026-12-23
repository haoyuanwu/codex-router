import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { localPaths, PanelError } from '../lib/profile.mjs';
import { createQuotaManager, quotaSnapshot } from '../lib/chatgpt-quotas.mjs';
import { loginURL, withAccountClient } from '../lib/chatgpt-client.mjs';

const grantURL = 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback';
const personal = { email:'alice@example.test', workspaceName:'Personal', planType:'plus' };
const team = { email:'bob@example.test', workspaceName:'Dev', planType:'team' };
function limits(accountId, usedPercent = 23) {
  return { accountId, rateLimits:{
    limitId:'codex',
    primary:{ usedPercent, windowDurationMins:300, resetsAt:1900000000 },
    secondary:{ usedPercent:100, windowDurationMins:10080, resetsAt:null },
  } };
}

function fixture(t, platform = 'darwin') {
  const base = mkdtempSync(join(tmpdir(), 'chatgpt-quota-'));
  t.after(() => rmSync(base, { recursive:true,force:true }));
  const paths = localPaths(base,join(base,'Codex Home'),platform);
  mkdirSync(paths.home);
  const official = join(paths.home, 'auth.json');
  writeFileSync(official, 'preserve existing login');
  const index = join(paths.quota,'accounts.json');
  const sessions = new Map();
  const browser = [];
  const state = { account:personal, usage:limits('personal-id') };
  const connect = async (home, signal, fn) => {
    assert.equal(dirname(home),paths.quota);
    assert.notEqual(home,paths.home);
    const client = {
      async login(open) {
        await open(grantURL);
        if (state.wait) await new Promise((_,reject) => {
          signal.throwIfAborted();
          signal.addEventListener('abort',() => reject(signal.reason),{once:true});
        });
        sessions.set(home,{...state});
        writeFileSync(join(home,'auth.json'),'local login fixture');
      },
      async account() {
        const data = sessions.get(home);
        if (data.expired) throw new PanelError('授权已失效，请重新授权此账号。');
        return data.account;
      },
      async limits() {
        const data = sessions.get(home);
        if (data.error) throw data.error;
        return data.usage;
      },
    };
    return fn(client);
  };
  const manager = () => createQuotaManager(paths, url => browser.push(url), connect);
  const files = () => readdirSync(paths.quota).filter(name => name !== 'accounts.json');
  const directory = id => join(paths.quota,JSON.parse(readFileSync(index)).rows.find(row=>row.id===id).folder);
  return { paths,official,index,state,sessions,browser,manager,files,directory };
}

test('多账号授权互相隔离，重启后可逐个查询和移除，不改变 Codex 当前登录', async t => {
  const { state,manager,sessions,browser,index,directory,files,official } = fixture(t);
  const client = manager();
  const a = await client.update('login','');
  state.account = team;
  state.usage = limits('company', 42);
  const b = await client.update('login','');
  assert.notEqual(directory(a.id),directory(b.id));
  assert.equal(files().length,2);
  assert.equal(client.list().accounts[1].snapshot.groups[0].windows[0].used,42);
  for (const representation of [readFileSync(index,'utf8'),JSON.stringify(client.list())]) {
    assert.doesNotMatch(representation,/alice@|bob@|personal-id|company|local login fixture|authorize\?/);
  }
  client.close();
  const restarted = manager();
  assert.deepEqual(restarted.list().accounts.map(a=>a.address),['a***@example.test','b***@example.test']);
  assert(!restarted.list().accounts[0].snapshot);
  sessions.get(directory(a.id)).usage = limits('personal-id',80);
  await restarted.update('refresh',a.id);
  assert.equal(restarted.list().accounts[0].snapshot.groups[0].windows[0].used,80);
  assert(!restarted.list().accounts[1].snapshot);
  const old = directory(a.id);
  await restarted.update('remove',a.id);
  assert(!existsSync(old));
  assert(existsSync(directory(b.id)));
  await restarted.update('refresh',b.id);
  assert.equal(restarted.list().accounts[0].snapshot.groups[0].windows[0].used,42);
  assert.deepEqual(browser,[grantURL,grantURL]);
  assert.equal(readFileSync(official,'utf8'),'preserve existing login');
});

test('重复授权和选错工作区保留原授权，同一工作区的不同成员独立展示', async t => {
  const { state,manager,files,directory,index } = fixture(t,'win32');
  const client = manager();
  state.account = team;
  state.usage = limits('company');
  const original = await client.update('login','');
  const previous = directory(original.id);
  const source = readFileSync(index,'utf8');
  await assert.rejects(client.update('login',''),/已授权/);
  state.usage = limits('different workspace');
  await assert.rejects(client.update('login',original.id),/不一致/);
  state.usage = limits('company');
  state.account = { ...team,email:personal.email };
  await assert.rejects(client.update('login',original.id),/不一致/);
  assert.equal(readFileSync(index,'utf8'),source);
  assert.equal(files().length,1);
  await client.update('login','');
  state.account = team;
  await client.update('login',original.id);
  assert.equal(files().length,2);
  assert(!existsSync(previous));
  assert.notEqual(directory(original.id),previous);
  state.usage = limits('another workspace');
  await client.update('login','');
  assert.equal(client.list().accounts.length,3);
});

test('单账号失效保留上次额度，初次查询失败也可重新刷新，错误内容不外泄', async t => {
  const { state,manager,sessions,directory } = fixture(t);
  const client = manager();
  const a = await client.update('login','');
  const first = client.list().accounts[0].snapshot;
  sessions.get(directory(a.id)).expired = true;
  await assert.rejects(client.update('refresh',a.id),/已失效/);
  state.account = team;
  state.usage = limits('company');
  state.error = Error('private detail');
  const b = await client.update('login','');
  assert.match(b.warning,/查询失败/);
  assert.doesNotMatch(JSON.stringify(client.list()),/private detail/);
  const second = sessions.get(directory(b.id));
  second.error = undefined;
  await client.update('refresh',b.id);
  const rows = client.list().accounts;
  assert.equal(rows[0].snapshot, first);
  assert.match(rows[0].error,/已失效/);
  assert(rows[1].snapshot);
  assert(!rows[1].error);
});

test('取消或退出会清除临时授权，等待期间拒绝其他修改', async t => {
  const { state,manager,files,official } = fixture(t);
  const client = manager();
  state.wait = true;
  for (const action of ['cancel','close']) {
    const result = client.update('login','');
    assert.equal(client.list().pending,'login');
    await assert.rejects(client.update('login',''),/正在处理/);
    client[action]();
    assert.deepEqual(await result,{canceled:true});
    assert.deepEqual(files(),[]);
    assert.equal(client.list().pending,'');
  }
  assert.equal(readFileSync(official,'utf8'),'preserve existing login');
});

test('目录标识和符号链接不可用于访问或删除现有 Codex 目录', async t => {
  const { paths,manager,index,official,directory } = fixture(t);
  const client = manager();
  const {id} = await client.update('login','');
  await assert.rejects(client.update('remove','../'),/移除/);
  const folder = directory(id);
  rmSync(folder,{ recursive:true });
  symlinkSync(paths.home,folder,process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(client.update('refresh',id),/目录不可用/);
  assert.match((await client.update('remove',id)).warning,/清理失败/);
  writeFileSync(index,'{"version":1,"rows":[{"folder":"../"}]}');
  assert.throws(client.list,/目录异常/);
  assert.equal(readFileSync(official,'utf8'),'preserve existing login');
});

test('额度保留真实时间窗口、多组限额与余额，空返回不补造额度', () => {
  const data = limits('x',0);
  data.ordinaryUsageAllowed = false;
  data.rateLimitsByLimitId = {
    codex:data.rateLimits,
    other:{ limitName:'Additional', primary:{usedPercent:60.5}, credits:{balance:'0'}, spendControlReached:true },
  };
  const {groups,restricted} = quotaSnapshot(data);
  assert(restricted);
  assert.equal(groups.length,2);
  assert.deepEqual(groups[0].windows,[
    {used:0,minutes:300,reset:1900000000000}, {used:100,minutes:10080,reset:null},
  ]);
  assert.deepEqual(groups[1],{name:'Additional',windows:[{used:60.5,minutes:null,reset:null}],blocked:true,balance:'0'});
  assert.throws(()=>quotaSnapshot({rateLimits:{primary:{ usedPercent:null }}}),/未返回/);
  assert.equal(quotaSnapshot({rateLimits:{credits:{unlimited:true}}}).groups[0].balance,'不限');
});

test('只允许在系统浏览器打开官方授权页，回调必须是本机', () => {
  assert.equal(loginURL(grantURL),grantURL);
  for (const bad of [grantURL + '&redirect_uri=https://other.test',grantURL.replace('openai.com','openai.com.invalid'),grantURL.replace('https:','http:'),
    grantURL.replace('localhost','other.test'),grantURL.replace('authorize','logout'),grantURL.replace('auth.openai','bad@auth.openai')]) {
    assert.throws(()=>loginURL(bad),/授权地址/);
  }
});

test('CLI 启动失败时只返回受控错误', async t => {
  const {paths} = fixture(t);
  await assert.rejects(withAccountClient(paths.home,new AbortController().signal,
    () => assert.fail('未能启动时不得进入授权操作'),join(paths.home,'missing-executable')), /无法连接 Codex CLI/);
});

// 使用本机 Node 解释临时目录里的 app-server 文件，不调用用户的 CLI 或开浏览器。
function fakeServer(t, mode) {
  const home = mkdtempSync(join(tmpdir(), 'mock account cli-'));
  t.after(() => rmSync(home, {recursive:true,force:true}));
  writeFileSync(join(home,'app-server'), `
    const fs = require('node:fs');
    const mode = ${JSON.stringify(mode)};
    const send = msg => process.stdout.write(JSON.stringify(msg) + '\\n');
    let signedIn = false;
    require('node:readline').createInterface({input:process.stdin}).on('line', line => {
      const {method,params,id} = JSON.parse(line);
      fs.appendFileSync('calls',method + '\\n');
      if (method === 'initialize') {
        if (!process.argv.includes('cli_auth_credentials_store="file"') || process.env.OPENAI_API_KEY
            || process.env.CODEX_API_KEY || process.env.HTTPS_PROXY) process.exit(2);
        send({id,result:{codexHome:mode === 'wrong-directory' ? require('node:os').tmpdir() : process.env.CODEX_HOME}});
      } else if (method === 'account/read') {
        send({id,result:{account:signedIn ? {type:'chatgpt',email:'test@example.test',planType:'plus'} : null}});
      } else if (method === 'account/login/start' && params.type === 'chatgpt') {
        send({id,result:{type:'chatgpt',loginId:'grant',authUrl:${JSON.stringify(grantURL)}}});
        if (mode === 'cancel') return;
        setTimeout(() => {
          send({method:'account/login/completed',params:{loginId:'different-id',success:false}});
          signedIn = true;
          send({method:'account/login/completed',params:{loginId:'grant',success:true}});
        },20);
      } else if (method === 'account/rateLimits/read') {
        if (mode === 'expired') send({id,error:{message:'401 unauthorized private detail'}});
        else send({id,result:${JSON.stringify(limits('test-id',47))}});
      } else if (method === 'account/login/cancel') {
        fs.writeFileSync('canceled',params.loginId);
      }
    });
  `);
  return {
    run:(fn,signal = new AbortController().signal) => withAccountClient(home,signal,fn,process.execPath),
    log:name => readFileSync(join(home,name),'utf8').trim(),
  };
}

test('通过独立 stdio 子进程完成登录、查询和正常关闭，不发起模型请求', async t => {
  const {run,log} = fakeServer(t,'ok');
  const calls = [];
  const result = await run(async client => {
    await client.login(url => calls.push(url));
    assert.equal((await client.account()).type,'chatgpt');
    return client.limits();
  });
  assert.deepEqual(calls,[grantURL]);
  assert.equal(result.rateLimits.primary.usedPercent,47);
  assert.deepEqual(log('calls').split('\n'), [
    'initialize','initialized','account/read','account/login/start','account/read','account/rateLimits/read',
  ]);
});

test('未确认隔离目录时不读取账号，也不打开授权', async t => {
  const {run,log} = fakeServer(t,'wrong-directory');
  await assert.rejects(run(()=>assert.fail()),/隔离/);
  assert.equal(log('calls'),'initialize');
});

test('等待登录时取消会通知 CLI 关闭回调，服务端错误不向客户端暴露详情', async t => {
  const abort = new AbortController();
  const {run,log} = fakeServer(t,'cancel');
  await assert.rejects(run(client=>client.login(()=>abort.abort()),abort.signal));
  assert.equal(log('canceled'),'grant');
  const expired = fakeServer(t,'expired');
  await assert.rejects(expired.run(client=>client.limits()),{message:'授权已失效，请重新授权此账号。'});
});
