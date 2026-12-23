import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { localPaths } from '../lib/profile.mjs';
import { modelList, saveModel, endpoint } from '../lib/direct-models.mjs';
import { desktopDefaults, prepareSwitch } from '../lib/direct-config.mjs';

function fixture(t, platform = 'darwin') {
  const dir = mkdtempSync(join(tmpdir(), 'monitor-config-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const paths = localPaths(dir, join(dir, 'Codex Home'), platform);
  const file = join(paths.home, 'config.toml');
  mkdirSync(paths.home);
  return { paths, file };
}

const original = 'model = "gpt-example" # default\r\nmodel_reasoning_effort = "xhigh"\r\n' +
  'notify = ["one",\r\n"two"]\r\n[projects."a.b"]\r\nmodel = "keep"\r\n';
const sample = { slug:'mimo-v2.6-flash', vendor:'MiMo', protocol:'responses',
  baseURL:'https://token-plan-cn.xiaomimimo.com/v1', key:'tp-fixture' };

test('保存和预览只影响本地目录，确认后写入直连并备份，恢复只改顶层设置', t => {
  const { paths, file } = fixture(t);
  writeFileSync(file, original);
  saveModel(paths, sample);
  const list = modelList(paths);
  assert.doesNotMatch(JSON.stringify(list), /tp-fixture/);
  const item = list.rows.find(r => r.slug === sample.slug);
  const plan = prepareSwitch(paths, item.id);
  assert.equal(readFileSync(file, 'utf8'), original);
  assert(!existsSync(join(paths.direct, 'backups')));
  const { backup } = plan.commit();
  assert.equal(readFileSync(join(paths.direct, 'backups', backup), 'utf8'), original);
  const selected = readFileSync(file, 'utf8');
  assert(!selected.includes('tp-fixture'));
  assert(!selected.includes('15730/combined'));
  assert(selected.includes(sample.baseURL));
  assert(selected.includes('wire_api = "responses"'));
  assert(selected.includes('[projects."a.b"]\r\nmodel = "keep"'));
  assert.equal(desktopDefaults(paths).model, sample.slug);
  const restore = prepareSwitch(paths, 'openai');
  restore.commit();
  assert.equal(desktopDefaults(paths).provider, 'openai');
  assert.equal(desktopDefaults(paths).model, 'gpt-example');
  const next = readFileSync(file, 'utf8');
  assert(next.includes('model_reasoning_effort = "xhigh"'));
  assert(!next.includes('model_catalog_json = '));
  prepareSwitch(paths, item.id).commit();
  assert.equal((readFileSync(file, 'utf8').match(/wire_api = "responses"/g) || []).length, 1);
});

test('更换地址不带走密钥，Chat 协议不能接入，确认期间发生编辑则停止', t => {
  const { paths, file } = fixture(t);
  saveModel(paths, sample);
  const row = modelList(paths).rows.find(m=>m.slug===sample.slug);
  const first = prepareSwitch(paths, row.id);
  writeFileSync(file, original);
  assert.throws(()=>first.commit(), /变化/);
  assert.equal(readFileSync(file,'utf8'), original);
  saveModel(paths,{ ...row, baseURL:'https://another.example/v1', key:'', protocol:'chat' });
  const edited=modelList(paths).rows.find(m=>m.id===row.id);
  assert.equal(edited.hasKey,false);
  assert.equal(edited.protocol,'chat');
  assert.throws(()=>prepareSwitch(paths,row.id), /Responses/);
  for (const uri of ['http://127.0.0.1:15730/v1', 'https://localhost/v1','https://127.0.0.1',
    'https://name:pwd@host.example/v1','https://host.example/v1?key=secret']) assert.equal(endpoint(uri),'');
  assert.throws(()=>saveModel(paths,{ ...sample,slug:'gpt-example' }), /GPT/);
});

test('Mac 旧版目录和数据库保持只读，Windows 初次只显示内置模板', t => {
  const { paths, file } = fixture(t);
  mkdirSync(dirname(paths.catalog),{recursive:true});
  mkdirSync(dirname(paths.db),{recursive:true});
  const catalog=JSON.stringify({ models:[
    {slug:'gpt-example'}, {slug:sample.slug,display_name:'xiaomi_mimo/'+sample.slug},
  ]});
  writeFileSync(paths.catalog, catalog);
  writeFileSync(paths.config,JSON.stringify({targets:[
    { name:'xiaomi_mimo', protocol:'https', host:'token-plan-cn.xiaomimimo.com', prefix:'/v1', wireApi:'chat' },
  ]}));
  const db=new DatabaseSync(paths.db);
  db.exec("CREATE TABLE channel_keys(target,kind,revoked,key_value); INSERT INTO channel_keys VALUES('xiaomi_mimo','plaintext',0,'tp-fixture')");
  db.close();
  const list=modelList(paths);
  assert.equal(list.rows.length,2);
  const item=list.rows.find(r=>r.slug===sample.slug);
  assert(item.hasKey);
  assert.equal(item.protocol,'responses');
  assert(!existsSync(file));
  prepareSwitch(paths,item.id).commit();
  assert.equal(readFileSync(paths.catalog,'utf8'), catalog);
  assert(!readFileSync(file,'utf8').includes('tp-fixture'));
  const win=fixture(t,'win32').paths;
  assert(modelList(win).rows.every(r=>r.source==='template' && !r.hasKey));
});
