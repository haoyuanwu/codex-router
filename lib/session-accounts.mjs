// 本机合并入口专用。会话偏好和全局账号优先级分开，运行中请求持有自己的选择快照。
// 只在用户明确选择时写入 Router 隔离目录。文件不含 UUID、邮箱、账号 ID、标题或凭据。
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readRevisionedJson, prepareJsonWrite } from './json-file-store.mjs';
import { monitorNodes, nodeReference } from './monitor-nodes.mjs';

const digest = /^[a-f0-9]{64}$/;
const maxBytes = 2 * 1024 * 1024;
const problem = (status, code, message) => ({ status, body: { error: { code, message } } });
const conflict = () => problem(409, 'session_preference_changed', '会话或账号状态已变更，请刷新后重选。');

export function createSessionAccounts(directory, authManager) {
  if (!directory || !authManager?.listAccounts) return null;
  const file = join(directory, 'session-accounts.json');
  let salt = randomBytes(32).toString('hex');
  let choices = new Map();
  let revision = null;
  function read() {
    try {
      const stored = readRevisionedJson(file, { maxBytes });
      const value = stored.value;
      if (value?.version !== 1 || !digest.test(value.salt) || !Array.isArray(value.choices)
        || value.choices.some(pair => !Array.isArray(pair) || pair.length !== 2
          || !pair.every(s => typeof s === 'string' && digest.test(s)))) throw Error('Invalid preferences');
      salt = value.salt;
      choices = new Map(value.choices);
      revision = stored.revision;
      return true;
    } catch (err) { return err.code === 'ENOENT' && revision === null; }
  }
  let ready = read();
  const hash = (kind, id) => createHmac('sha256', Buffer.from(salt, 'hex')).update(kind + '\0' + id).digest('hex');
  function accounts() {
    return authManager.listAccounts({ provider: 'openai', sanitized: true })
      .filter(a => a.provider === 'openai' && a.id)
      .map(a => ({ id: a.id, ref: hash('account', a.id), code: nodeReference('account', a.id) }));
  }
  // A missing account never invalidates other accounts or changes the desktop login.
  function resolve(thread, roster) {
    if (!thread || !ready || !choices.size) return null;
    const ref = choices.get(hash('thread', thread));
    if (!ref) return null;
    const account = (roster || accounts()).find(a => a.ref === ref);
    return account ? { id: account.id, code: account.code } : { id: '', code: 'removed' };
  }
  return {
    get ready() { return ready; },
    resolve,
    // Resolve once per monitor refresh, even when many threads have preferences.
    publicChoices(threads) {
      const roster = ready && choices.size ? accounts() : [];
      return new Map(threads.filter(t => t.provider === 'codex-router')
        .map(t => [t.thread, resolve(t.thread, roster)?.code || '']));
    },
    change(thread, { node, expected, model }, slugs) {
      if (!ready) return problem(503, 'session_store_unavailable', '无法读取会话偏好，当前使用自动分配。');
      if (!thread || typeof node !== 'string' || (node !== '' && !/^[a-f0-9]{12}$/.test(node))
          || typeof expected !== 'string' || !/^(?:[a-f0-9]{12}|removed|)$/.test(expected)
          || typeof model !== 'string' || !model.startsWith('gpt-') || !slugs.includes(model)) {
        return problem(400, 'invalid_session_preference', '请选择当前会话的 GPT 模型和订阅账号。');
      }
      const roster = accounts();
      if ((resolve(thread, roster)?.code || '') !== expected) return conflict();
      const pending = new Map(choices);
      const tag = hash('thread', thread);
      if (node) {
        const matches = roster.filter(a => a.code === node);
        const item = monitorNodes({ authManager }, Date.now(), [model]).find(n => n.code === node);
        if (matches.length !== 1 || item?.status !== 'ready' || !item.models.includes(model)) {
          return problem(409, 'session_account_unavailable', '该账号目前不可用或不支持这个模型，请选择其他账号。');
        }
        pending.set(tag, matches[0].ref);
      } else pending.delete(tag);
      if (pending.size > 10000) return problem(409, 'session_store_full', '已保存的会话偏好过多，请先将部分会话恢复为自动。');
      let staged;
      try {
        // Ensure an outside change or malformed/symlinked file is never silently overwritten.
        let current = null;
        try { current = readRevisionedJson(file, { maxBytes }).revision; }
        catch (err) { if (err.code !== 'ENOENT') throw err; }
        if (current !== revision) { ready = read(); return conflict(); }
        staged = prepareJsonWrite(file, { version: 1, salt, choices: [...pending] });
        revision = staged.replace();
        choices = pending;
        return { status: 200, body: { ok: true, node } };
      } catch {
        ready = read();
        return problem(500, 'session_store_failed', '未能保存会话偏好，请刷新检查。');
      } finally { staged?.cleanup?.(); }
    },
  };
}
