import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { readRevisionedJson, prepareJsonWrite } from './json-file-store.mjs';

export const PORT = 15730;
export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const ORIGIN = 'http://127.0.0.1:' + PORT;

export function localPaths(appData, home, platform = process.platform) {
  const base = appData || (platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support')
    : process.env.APPDATA || join(homedir(), '.local', 'share'));
  const profile = resolve(base, (platform === 'win32' ? 'CodexMonitor-' : 'CodexRouter-') + PORT);
  return {
    profile, legacyMac:platform === 'darwin', home: resolve(home || join(homedir(), '.codex')),
    direct: join(profile, 'direct'),
    quota: join(profile, 'chatgpt-quota'),
    catalog: join(profile, '.runtime', '.codex', 'models.json'),
    config: join(profile, 'config.json'), db: join(profile, 'data', 'router.db'),
    store: join(profile, 'direct', 'models.json'),
  };
}

export class PanelError extends Error {}
export function check(ok, message) {
  if (!ok) throw new PanelError(message);
}

export function privateDirectory(path) {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  check(lstatSync(path).isDirectory(), '目录不可用或是符号链接，已停止写入。');
  return path;
}

export function optionalJson(path, fallback) {
  try { return readRevisionedJson(path).value; }
  catch (error) {
    if (error.code === 'ENOENT' || error.cause?.code === 'ENOENT') return fallback;
    throw error;
  }
}

export function writePrivateJson(path, data) {
  prepareJsonWrite(path, data).replace();
}

export function smallFile(path, limit = 2 * 1024 * 1024) {
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= limit, '配置文件类型或大小异常，已停止操作。');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(path));
}

export const modelName = value => typeof value === 'string' &&
  /^[a-z0-9][a-z0-9._+/:@-]{0,159}$/i.test(value) && !/^(?:sk|t{1,2}p)-/i.test(value) ? value : '';
export const officialModel = slug => /^(?:gpt(?:[-.]|$)|codex(?:-|$)|o[1-9](?:-|$)|openai\/)/i.test(slug);
