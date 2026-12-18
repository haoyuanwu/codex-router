// 外部模型模拟器：类似 Ollama 的本地模型发现，按服务返回的模型名一键加入目录。
// 只读取公开模型名，不接触或保存外部服务凭据。
import http from 'node:http';
import https from 'node:https';

const MAX_MODELS = 256;
const MAX_NAME_LENGTH = 256;

function normalizeBaseUrl(value) {
  const raw = String(value || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(raw)) {
    throw new Error('外部模型服务地址必须以 http:// 或 https:// 开头');
  }
  const parsed = new URL(raw);
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('外部模型服务地址不能包含账号、密码、查询参数或片段');
  }
  if (parsed.pathname && parsed.pathname !== '/' && parsed.pathname !== '/v1') {
    throw new Error('外部模型服务地址只支持根地址或 /v1 路径');
  }
  return raw;
}

function requestJson(url, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const transport = parsed.protocol === 'https:' ? https : http;
    const req = transport.get(parsed, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) reject(new Error(`HTTP ${res.statusCode}`));
        else {
          try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

export async function discoverExternalModels(baseUrl = 'http://127.0.0.1:11434') {
  const base = normalizeBaseUrl(baseUrl);
  const parsedBase = new URL(base);
  const origin = `${parsedBase.protocol}//${parsedBase.host}`;
  const tagsBase = parsedBase.pathname === '/v1' ? origin : base;
  const openAiBase = parsedBase.pathname === '/v1' ? base : `${base}/v1`;
  let payload;
  try {
    payload = await requestJson(`${tagsBase}/api/tags`);
  } catch (error) {
    // OpenAI 兼容服务通常没有 Ollama 的 /api/tags，兼容同一开关下的 /v1/models。
    if (!/^HTTP 404$/.test(String(error?.message || ''))) throw error;
    payload = await requestJson(`${openAiBase.replace(/\/+$/, '')}/models`);
  }
  const list = Array.isArray(payload?.models) ? payload.models
    : Array.isArray(payload?.data) ? payload.data
      : Array.isArray(payload) ? payload : [];
  const seen = new Set();
  return list.map((item) => ({
    name: String(item?.name || item?.model || item?.id || (typeof item === 'string' ? item : '')).trim(),
    size: item?.size || null,
  })).filter((item) => {
    if (!item.name || item.name.length > MAX_NAME_LENGTH || seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  }).slice(0, MAX_MODELS);
}

export function parseExternalModelNames(text) {
  const seen = new Set();
  return String(text || '').split(/[\r\n,]+/).map((line) => line.trim()).filter((name) => {
    if (!name || name.length > MAX_NAME_LENGTH || seen.has(name)) return false;
    seen.add(name);
    return true;
  }).slice(0, MAX_MODELS);
}

export { normalizeBaseUrl };
