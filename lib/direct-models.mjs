import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { check, modelName, officialModel, optionalJson, privateDirectory, ROOT, smallFile, writePrivateJson } from './profile.mjs';
import { isMimoHost, isMimoPlanHost, mimoPlanModel, vendorKeyIssue, VENDOR_PRESETS } from './vendor-presets.mjs';

const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const validId = id => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id);
const kind = value => ['responses', 'chat', 'unknown'].includes(value) ? value : 'unknown';
const label = value => typeof value === 'string' && value.length <= 96 && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value) && !/^(?:sk|t{1,2}p)-/i.test(value) ? value.trim() : '';

export function endpoint(raw) {
  if (typeof raw !== 'string' || raw.length > 320 || /[?#\\\s]/.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/^[a-z\d.-]+\.[a-z]{2,}$/i.test(url.hostname) ||
      /(?:^|\.)(?:local|localhost|internal|invalid|test)$/i.test(url.hostname) ||
      !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname) ||
      /\/(?:chat\/completions|responses|completions|messages)\/?$/i.test(url.pathname)) return '';
    return url.href.replace(/\/+$/, '');
  } catch { return ''; }
}

export function isNativeMimo(url, slug) {
  if (!url || !mimoPlanModel(slug)) return false;
  const parsed = new URL(url);
  return isMimoHost(parsed.host) && parsed.pathname === '/v1';
}

// Verify the address as well as the ID. A model name alone says nothing
// about another endpoint offering a similarly named model.
export function nativeVendor(url, slug) {
  if (isNativeMimo(url, slug)) return 'mimo';
  if (url === 'https://api.deepseek.com' && ['deepseek-flash','deepseek-v4-flash','deepseek-v4-pro'].includes(slug)) return 'deepseek';
  if (url === 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1' && ['qwen3.8-max','qwen3.8-flash'].includes(slug)) return 'bailian';
  return '';
}

function defaultProtocol(url, slug, wireApi) {
  if (nativeVendor(url, slug)) return 'responses';
  return kind(wireApi);
}

export function providerId(row) {
  const host = new URL(row.baseURL).hostname;
  const code = isMimoPlanHost(host) ? 'mimo-plan' : isMimoHost(host) ? 'mimo' :
    nativeVendor(row.baseURL, row.slug) || host.split('.').slice(-2, -1)[0].slice(0, 22);
  return 'direct-' + code + '-' + digest(JSON.stringify([row.id, row.slug, row.baseURL, row.secret || row.target]));
}

// 只有精确的同名旧通道才能复用密钥。不执行历史配置中的正则表达式或环境变量命令。
function legacyTarget(entry, targets) {
  const prefix = String(entry.display_name || '').split('/')[0];
  const matches = targets.filter(t => t?.protocol === 'https' && !t.port &&
    (t.name === prefix || (isMimoHost(t.host) && mimoPlanModel(entry.slug) &&
      typeof t.match === 'string' && t.match.includes(entry.slug.replaceAll('.', '\\.')))));
  const exact = matches.filter(t => t.name === prefix);
  return exact.length === 1 ? exact[0] : matches.length === 1 ? matches[0] : null;
}

function legacyKeys(paths, target, includeSecret = false) {
  if (!target || !paths.legacyMac) return [];
  let db;
  try {
    if (!lstatSync(paths.db).isFile()) return [];
    db = new DatabaseSync(paths.db, { readOnly: true, timeout: 150 });
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
    const projection = includeSecret ? 'key_value' : '1 AS present';
    return db.prepare(`SELECT ${projection} FROM channel_keys WHERE target=? AND kind='plaintext'
      AND revoked=0 AND length(key_value)>0 LIMIT 2`).all(target);
  } catch { return []; }
  finally { db?.close(); }
}

function savedModels(paths) {
  const file = optionalJson(paths.store, { version: 1, models: [] });
  check(file?.version === 1 && Array.isArray(file.models) && file.models.every(r => validId(r?.id)
    && modelName(r.slug) && !officialModel(r.slug) && endpoint(r.baseURL) === r.baseURL && r.baseURL
    && kind(r.protocol) === r.protocol && (!r.secret || /^[a-f0-9-]{36}$/.test(r.secret))),
  '本地模型文件格式异常，已保留原文件。');
  return file.models;
}

function secretFile(paths, secret) {
  check(/^[a-f0-9-]{36}$/.test(secret), '密钥文件标识无效。');
  return join(paths.direct, 'keys', secret + '.key');
}

function existingKey(paths, row) {
  if (row.secret) {
    try { return lstatSync(secretFile(paths, row.secret)).isFile(); }
    catch { return false; }
  }
  return legacyKeys(paths, row.target).length === 1;
}

function modelRecords(paths) {
  // 原模型目录与旧版 SQLite 永远只读。只有从未存过目录时才显示初始模板。
  const catalog = paths.legacyMac ? optionalJson(paths.catalog, null) : null;
  const originals = catalog ?? optionalJson(join(ROOT, 'models.template.json'), {});
  const targets = catalog ? optionalJson(paths.config, { targets: [] })?.targets : [];
  check(Array.isArray(originals.models) && Array.isArray(targets), '旧版模型目录或配置格式异常，未覆盖原文件。');
  const records = new Map();
  for (const entry of originals.models) {
    const slug = modelName(entry?.slug);
    if (!slug) continue;
    const official = officialModel(slug);
    const target = official ? null : legacyTarget(entry, targets);
    const preset = !catalog && VENDOR_PRESETS.find(p => p.models.includes(slug));
    const source = target || preset;
    const baseURL = source ? endpoint('https://' + source.host + (source.prefix || '')) : '';
    const id = digest('catalog/' + slug);
    const vendor = official ? 'OpenAI' : isNativeMimo(baseURL, slug)
      ? isMimoPlanHost(source.host) ? 'MiMo Token Plan' : 'MiMo 按量付费'
      : label(source?.name) || label(entry.display_name) || slug;
    records.set(id, { id, slug, vendor, official, baseURL, target: baseURL && target?.name || '',
      protocol: official ? 'official' : defaultProtocol(baseURL, slug, target?.wireApi),
      source: catalog ? 'legacy' : 'template' });
  }
  for (const row of savedModels(paths)) {
    const original = records.get(row.id);
    check(!original?.official, '官方模型不能改为第三方地址。');
    records.set(row.id, { id: row.id, vendor: label(row.vendor) || row.slug, slug: row.slug,
      baseURL: row.baseURL, protocol: row.protocol, secret: row.secret || '',
      target: original?.baseURL === row.baseURL && original.slug === row.slug ? original.target : '',
      source: 'local', official: false });
  }
  return [...records.values()];
}

export function modelList(paths) {
  const rows = modelRecords(paths).map(record => {
    const { id, vendor, slug, baseURL, protocol, source, official } = record;
    return { id, vendor, slug, baseURL, protocol, source, official,
      provider: official ? 'openai' : baseURL ? providerId(record) : '',
      hasKey: !official && existingKey(paths, record) };
  });
  const presets = VENDOR_PRESETS
    .flatMap(p => (p.regions || [{ host:p.host }]).map(region => {
      const baseURL = endpoint('https://' + region.host + p.prefix);
      return { vendor: p.name + (region.label ? ' · ' + region.label : ''), baseURL,
        models: p.models.map(slug => ({ slug, protocol:defaultProtocol(baseURL, slug, null) })) };
    }));
  return { rows, presets };
}

function validateKey(baseURL, key) {
  check(typeof key === 'string' && /^[\x21-\x7e]{1,4096}$/.test(key), 'API Key 为空、过长或包含空白字符。');
  const issue = vendorKeyIssue({ host:new URL(baseURL).host }, key);
  check(!issue, issue);
}

function storeKey(paths, key) {
  privateDirectory(paths.direct);
  privateDirectory(join(paths.direct, 'keys'));
  const secret = randomUUID();
  writeFileSync(secretFile(paths, secret), key, { flag: 'wx', mode: 0o600, flush: true });
  return secret;
}

// 仅由桌面主进程调用。保留历史记录，修改地址时绝不沿用原地址的密钥。
export function saveModel(paths, input) {
  const slug = modelName(input?.slug);
  const baseURL = endpoint(input?.baseURL);
  const vendor = label(input?.vendor);
  check(slug && !officialModel(slug), '请填写第三方模型 ID。GPT 请使用官方直连。');
  check(baseURL, '请输入厂商 HTTPS 基础地址，不要包含 /responses、认证信息、查询参数或本机地址。');
  check(vendor && kind(input.protocol) === input.protocol, '请填写厂商名称和协议。');
  const current = modelRecords(paths);
  const prior = input.id && current.find(m => m.id === input.id);
  check(!input.id || (prior && !prior.official && prior.slug === slug), '此模型已发生变化，请刷新。');
  check(!current.some(m => m.id !== input.id && m.slug === slug && m.baseURL === baseURL), '此厂商地址和模型已存在，请编辑原配置。');
  const id = prior?.id || digest(randomUUID());
  const models = savedModels(paths).filter(row => row.id !== id);
  let secret = prior?.baseURL === baseURL ? prior.secret : '';
  if (input.key) {
    validateKey(baseURL, input.key);
    secret = storeKey(paths, input.key);
  }
  privateDirectory(paths.direct);
  models.push({ id, slug, vendor, baseURL, protocol:input.protocol, secret:secret || '' });
  writePrivateJson(paths.store, { version:1, models });
}

export function activationRecord(paths, id) {
  const model = modelRecords(paths).find(r => r.id === id);
  check(model && !model.official && model.protocol === 'responses' && endpoint(model.baseURL),
    '只有已确认支持 Responses 的第三方模型可以设为默认。');
  check(existingKey(paths, model), '请在模型配置中补充或明确指定一个 API Key。');
  return { ...model, provider:providerId(model) };
}

// 只在用户二次确认后读取实际密钥。Codex 使用本机文件，桌面端退出后仍可凭据认证。
export function provisionCredential(paths, model) {
  let secret = model.secret;
  if (!secret) {
    const keys = legacyKeys(paths, model.target, true);
    check(keys.length === 1, '找不到唯一的有效旧密钥，请手动指定 API Key。');
    const key = keys[0].key_value;
    validateKey(model.baseURL, key);
    secret = storeKey(paths, key);
    const models = savedModels(paths).filter(m => m.id !== model.id);
    const { id, slug, vendor, baseURL, protocol } = model;
    models.push({ id, slug, vendor, baseURL, protocol, secret });
    writePrivateJson(paths.store, { version:1, models });
  }
  const filename = secretFile(paths, secret);
  validateKey(model.baseURL, smallFile(filename, 4096));
  return { filename, provider:providerId({ ...model, secret }) };
}
