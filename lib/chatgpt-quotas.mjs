import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { check, privateDirectory, optionalJson, writePrivateJson, PanelError } from './profile.mjs';
import { withAccountClient } from './chatgpt-client.mjs';

const validId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const digest = value => createHash('sha256').update(value).digest('hex');
const label = value => typeof value === 'string' && /^[\p{L}\p{N}_. +:/()-]{1,72}$/u.test(value) ? value : '';
const safeError = err => err instanceof PanelError ? err.message : '查询失败，请检查网络和本机权限后重试。';

function identity(account, result) {
  const email = String(account.email || '').trim().toLowerCase();
  const workspace = label(account.workspaceName);
  const parts = /^([^@\s]+)@([a-z0-9.-]+)$/i.exec(email);
  const address = parts ? parts[1][0] + '***@' + parts[2] : 'ChatGPT';
  return {
    address, workspace, plan:label(account.planType) || label(result?.rateLimits?.planType),
    user:email ? digest(email) : '',
    account:result?.accountId ? digest(String(result.accountId)) : '',
  };
}

// 同一企业工作区可能有不同用户，同一邮箱也可能有多个工作区。
function sameAccount(a,b) {
  if (a.user && b.user && a.user !== b.user) return false;
  if (a.account && b.account) return a.account === b.account;
  return Boolean(a.user && a.user === b.user && a.workspace === b.workspace);
}

function verifyIdentity(prior, info, login) {
  if (login) {
    check((!prior.account || info.account) && (!prior.user || info.user),
      '暂时无法确认原账号和工作区，已保留原授权。请稍后重试。');
  } else {
    // 普通刷新沿用同一个独立目录。旧版 CLI 可以缺少邮箱、工作区或账号 ID。
    if (prior.user && info.user) check(prior.user === info.user, '授权账号已变化，请重新授权。');
    if (prior.account && info.account) check(prior.account === info.account, '工作区已变化，请重新授权。');
    return;
  }
  check(sameAccount(prior,info), '登录账号或工作区与原授权不一致，已保留原账号。请使用「添加账号」。');
}

export function quotaSnapshot(result) {
  const byId = result?.rateLimitsByLimitId;
  const groups = [];
  const add = (name, bucket) => {
    if (!bucket) return;
    const windows = [];
    for (const item of [bucket.primary,bucket.secondary]) {
      if (!Number.isFinite(item?.usedPercent) || item.usedPercent < 0) continue;
      windows.push({
        used:Math.min(100, item.usedPercent),
        minutes:Number.isSafeInteger(item.windowDurationMins) && item.windowDurationMins > 0 ? item.windowDurationMins : null,
        reset:Number.isSafeInteger(item.resetsAt) && item.resetsAt > 0 && item.resetsAt < 8640000000000
          ? item.resetsAt * 1000 : null,
      });
    }
    const credits = bucket.credits;
    const balance = credits?.unlimited === true ? '不限'
      : typeof credits?.balance === 'string' && /^-?\d{1,15}(?:\.\d{1,10})?$/.test(credits.balance) ? credits.balance : '';
    const blocked = bucket.spendControlReached === true || Boolean(bucket.rateLimitReachedType);
    if (windows.length || balance || blocked) groups.push({ name, windows, balance, blocked });
  };
  const primary = result?.rateLimits;
  const primaryId = primary?.limitId || 'codex';
  add(label(primary?.limitName) || (primaryId === 'codex' ? 'Codex' : label(primaryId)) || 'Codex', byId?.[primaryId] ?? primary);
  for (const [id, bucket] of Object.entries(byId || {})) {
    if (id !== primaryId) add(label(bucket?.limitName) || label(id) || '其他额度', bucket);
  }
  const restricted = result?.ordinaryUsageAllowed === false;
  check(groups.length || restricted, '当前账号未返回可显示的额度。');
  return { groups, restricted, at:Date.now() };
}

export function createQuotaManager(paths, openBrowser, connect = withAccountClient) {
  const index = join(paths.quota, 'accounts.json');
  const status = new Map();
  let active, closed = false;

  function read() {
    privateDirectory(paths.profile);
    privateDirectory(paths.quota);
    const data = optionalJson(index, { version:1, rows:[] });
    check(data?.version === 1 && Array.isArray(data.rows) && data.rows.every(row =>
      validId(row?.id) && validId(row.folder) && typeof row.address === 'string'
      && typeof row.plan === 'string' && typeof row.workspace === 'string'
      && [row.user,row.account].every(v => typeof v === 'string' && /^(?:[a-f0-9]{64})?$/.test(v)))
      && new Set(data.rows.map(row=>row.folder)).size === data.rows.length
      && new Set(data.rows.map(row=>row.id)).size === data.rows.length,
    '授权目录异常，已保留原文件。');
    return data.rows;
  }
  function list() {
    const accounts = read().map(({ id,address,workspace,plan }) =>
      ({ id,address,workspace,plan, ...status.get(id) }));
    return { accounts, pending:active?.action || '', pendingId:active?.id || '' };
  }
  function directory(folder) {
    check(validId(folder), '授权标识无效。');
    const home = join(paths.quota,folder);
    check(lstatSync(paths.quota).isDirectory() && lstatSync(home).isDirectory()
      && (!existsSync(paths.home) || relative(realpathSync(paths.home),realpathSync(home)) !== ''),
    '独立授权目录不可用。');
    return home;
  }
  function removeFolder(folder) {
    rmSync(directory(folder), { recursive:true, force:true, maxRetries:2 });
  }
  function cancel() {
    if (active?.action === 'login') active.abort.abort();
  }
  async function update(action, id) {
    check(!closed && !active, '正在处理其他账号，请稍后再试。');
    const rows = read();
    const prior = rows.find(item => item.id === id);
    const login = action === 'login';
    check(prior || (login && id === ''), '该账号已移除，请刷新列表。');
    if (action === 'remove') {
      writePrivateJson(index,{ version:1, rows:rows.filter(item => item !== prior) });
      status.delete(id);
      try { removeFolder(prior.folder); }
      catch { return { warning:'账号已移除，独立授权目录清理失败，请检查应用数据目录。' }; }
      return { ok:true };
    }
    check(login || action === 'refresh','不支持的账号操作。');
    const abort = new AbortController();
    active = { action,id,abort };
    const folder = login ? randomUUID() : prior.folder;
    let staged = false;
    try {
      if (login) {
        mkdirSync(join(paths.quota,folder),{ mode:0o700 });
        staged = true;
      }
      const { info, snapshot, error } = await connect(directory(folder),abort.signal,async client => {
        if (login) await client.login(openBrowser);
        const account = await client.account();
        let result, snapshot, error;
        try {
          result = await client.limits();
          snapshot = quotaSnapshot(result);
        } catch (err) { error = safeError(err); }
        return { info:identity(account,result), snapshot, error };
      });
      abort.signal.throwIfAborted();
      if (prior) {
        verifyIdentity(prior, info, login);
      } else {
        check(!rows.some(row=>sameAccount(row,info)), '该账号已授权。请切换浏览器账号，或在已有账号上重新授权。');
      }
      const next = { id:prior?.id || randomUUID(), folder, ...info };
      if (prior) {
        if (!info.user) next.address = prior.address;
        next.workspace ||= prior.workspace;
        next.plan ||= prior.plan;
        next.user ||= prior.user;
        next.account ||= prior.account;
        rows[rows.indexOf(prior)] = next;
      } else rows.push(next);
      if (login || JSON.stringify(prior) !== JSON.stringify(next)) writePrivateJson(index, {version:1,rows});
      staged = false;
      const previous = status.get(next.id);
      status.set(next.id, { snapshot:snapshot || previous?.snapshot, error });
      let warning = error;
      if (login && prior) {
        try { removeFolder(prior.folder); }
        catch { warning = '授权已更新，旧授权目录清理失败，请检查应用数据目录。'; }
      }
      return { ok:true, id:next.id, warning };
    } catch (err) {
      if (abort.signal.aborted) return { canceled:true };
      if (!login) status.set(id, { ...status.get(id), error:safeError(err) });
      throw err;
    } finally {
      active = null;
      if (staged) removeFolder(folder);
    }
  }
  return { list, update, cancel, close() { closed = true; active?.abort.abort(); } };
}
