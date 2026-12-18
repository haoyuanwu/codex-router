// 本机合并入口专用。保存每个会话选择的路由模型，桌面端只需要发送统一的 router slug。
// 文件只保存不可逆的会话摘要和模型 slug，不写入会话标题、账号或凭据。
import { createHmac, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { readRevisionedJson, prepareJsonWrite } from './json-file-store.mjs';

const digest = /^[a-f0-9]{64}$/;
const threadId = /^[a-f0-9]{32,64}$/i;
const modelSlug = /^[a-z0-9._+/:@-]{1,160}$/i;
const maxBytes = 2 * 1024 * 1024;
const problem = (status, code, message) => ({ status, body: { error: { code, message } } });

export const ROUTER_MODEL_SLUG = 'router';

export function createSessionModels(directory, options = {}) {
  if (!directory) return null;
  const file = join(directory, 'session-models.json');
  let salt = randomBytes(32).toString('hex');
  let choices = new Map();
  let revision = null;
  let ready = false;

  function read() {
    try {
      const stored = readRevisionedJson(file, { maxBytes });
      const value = stored.value;
      if (value?.version !== 1 || !digest.test(value.salt) || !Array.isArray(value.choices)
        || value.choices.some(pair => !Array.isArray(pair) || pair.length !== 2
          || !pair.every(s => typeof s === 'string' && (digest.test(s) || modelSlug.test(s))))) {
        throw Error('Invalid model preferences');
      }
      salt = value.salt;
      choices = new Map(value.choices);
      revision = stored.revision;
      ready = true;
      return true;
    } catch (error) {
      if (error.code === 'ENOENT' && revision === null) {
        ready = true;
        return true;
      }
      ready = false;
      return false;
    }
  }
  read();

  const hash = (kind, id) => createHmac('sha256', Buffer.from(salt, 'hex')).update(kind + '\0' + id).digest('hex');
  const available = () => {
    const result = typeof options.models === 'function' ? options.models() : options.models;
    return Array.isArray(result) ? result.map(item => typeof item === 'string' ? item : item?.slug).filter(s => modelSlug.test(String(s || ''))) : [];
  };
  const defaultModel = () => {
    const value = typeof options.defaultModel === 'function' ? options.defaultModel() : options.defaultModel;
    if (modelSlug.test(String(value || '')) && value !== ROUTER_MODEL_SLUG && available().includes(value)) return value;
    return available().find(slug => slug !== ROUTER_MODEL_SLUG) || '';
  };

  function resolve(thread, fallback = true) {
    const ref = threadId.test(String(thread || '')) ? choices.get(hash('thread', thread)) : '';
    if (ref && available().includes(ref)) return ref;
    return fallback ? defaultModel() : '';
  }

  function publicChoices(threads) {
    return new Map((threads || []).map(thread => [thread.thread, resolve(thread.thread)]));
  }

  function change(thread, { model, expected } = {}) {
    if (!ready) return problem(503, 'session_model_store_unavailable', '无法读取会话模型偏好，当前使用默认路由模型。');
    if (!threadId.test(String(thread || '')) || !modelSlug.test(String(model || '')) || model === ROUTER_MODEL_SLUG) {
      return problem(400, 'invalid_session_model', '请选择有效的厂商模型。');
    }
    if (!available().includes(model)) return problem(409, 'session_model_unavailable', '该模型已从路由目录移除，请刷新后重选。');
    const current = resolve(thread);
    if (typeof expected !== 'string' || expected !== current) {
      return problem(409, 'session_model_changed', '会话模型已变化，请刷新后重新选择。');
    }
    const pending = new Map(choices);
    pending.set(hash('thread', thread), model);
    if (pending.size > 10000) return problem(409, 'session_model_store_full', '已保存的会话模型过多，请先清理旧会话。');
    let staged;
    try {
      let currentRevision = null;
      try { currentRevision = readRevisionedJson(file, { maxBytes }).revision; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (currentRevision !== revision) { read(); return problem(409, 'session_model_changed', '会话模型偏好已被其他操作修改，请刷新后重选。'); }
      staged = prepareJsonWrite(file, { version: 1, salt, choices: [...pending] });
      revision = staged.replace();
      choices = pending;
      return { status: 200, body: { ok: true, model } };
    } catch {
      read();
      return problem(500, 'session_model_store_failed', '未能保存会话模型，请刷新检查。');
    } finally { staged?.cleanup?.(); }
  }

  return {
    get ready() { return ready; },
    resolve,
    publicChoices,
    change,
    defaultModel,
  };
}
