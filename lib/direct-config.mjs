import { randomUUID } from 'node:crypto';
import { renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ensureDesktopModelDefaults, validateTomlSyntax } from './codex-desktop-config.mjs';
import { activationRecord, isNativeMimo, nativeVendor, provisionCredential } from './direct-models.mjs';
import { check, modelName, officialModel, optionalJson, privateDirectory, smallFile, writePrivateJson } from './profile.mjs';

// Only these top-level scalar keys are managed. Project scopes, credentials,
// plugin tables, comments, other providers and the login state stay intact.
const settings = new Set(['model', 'model_provider', 'model_catalog_json', 'model_reasoning_effort',
  'model_context_window', 'model_auto_compact_token_limit', 'model_supports_reasoning_summaries',
  'model_reasoning_summary', 'service_tier', 'web_search']);
const overrides = new Set(['openai_base_url', 'chatgpt_base_url']);
const q = JSON.stringify;
const conflict = '确认期间配置发生了变化，请刷新后重试。';
const invalid = '无法安全解析 Codex 的 config.toml，原文件已保留。';

function readConfig(paths) {
  try { return smallFile(join(paths.home, 'config.toml')); }
  catch (err) { if (err.code === 'ENOENT') return null; throw err; }
}

// Accept only unambiguous, single-line scalar values for managed keys.
function scalar(value) {
  const match = value.match(/^("(?:[^"\\]|\\.)*"|'[^']*'|true|false|[0-9][0-9_]*)(\s*(?:#.*)?)$/);
  check(match, invalid);
  const raw = match[1];
  const parsed = raw.startsWith("'") ? raw.slice(1, -1) : JSON.parse(raw.startsWith('"') ? raw : raw.replaceAll('_', ''));
  check(typeof parsed === 'string' || typeof parsed === 'boolean' || Number.isSafeInteger(parsed), invalid);
  return { value: parsed, comment: match[2].trim() };
}

export function parseDefaults(content) {
  const values = {}, positions = new Map(), headers = [];
  const text = (content || '').replace(/^\uFEFF/, '');
  const result = validateTomlSyntax(text, {
    top(path, raw, index) {
      const [key] = path;
      if (!settings.has(key) && !overrides.has(key) && key !== 'profile') return;
      check(path.length === 1, invalid);
      const item = scalar(raw);
      values[key] = item.value;
      positions.set(index, { key, comment: item.comment });
    },
    header(path, index) { headers.push({ path, index }); },
  });
  check(result.ok, invalid);
  return { values, positions, headers, text, bom: content?.startsWith('\uFEFF') ? '\uFEFF' : '',
    newline: text.includes('\r\n') ? '\r\n' : '\n' };
}

export function desktopDefaults(paths) {
  try {
    const { values } = parseDefaults(readConfig(paths));
    return { provider: modelName(values.model_provider ?? 'openai'), model: modelName(values.model),
      override: [...overrides].some(key => key in values), profile: !!values.profile };
  } catch { return { provider:'', model:'', unavailable:true }; }
}

function catalogFor(row) {
  const entry = { slug:row.slug, display_name:row.slug, description:row.vendor,
    visibility:'list', experimental_supported_tools:[], input_modalities:['text'], support_verbosity:false };
  const vendor = nativeVendor(row.baseURL, row.slug);
  if (vendor === 'mimo') Object.assign(entry, {
    use_responses_lite:true, apply_patch_tool_type:'freeform', tool_mode:'code_mode_only',
    input_modalities:['text','image'], supports_parallel_tool_calls:false,
    context_window:1048576, max_context_window:1048576, supports_reasoning_summaries:true,
    default_reasoning_summary:'none', default_reasoning_level:'high',
    supported_reasoning_levels:['none','low','medium','high'].map(effort => ({ effort, description:effort })),
  });
  if (vendor === 'bailian') Object.assign(entry, {
    default_reasoning_level:'xhigh', supports_parallel_tool_calls:false, supports_reasoning_summaries:false,
    supported_reasoning_levels:['low','medium','xhigh'].map(effort => ({ effort, description:effort })),
    context_window:983616, effective_context_window_percent:95, input_modalities:['text','image'],
    truncation_policy:{ mode:'bytes', limit:10000 }, shell_type:'default',
  });
  if (vendor === 'deepseek') Object.assign(entry, {
    input_modalities:row.slug === 'deepseek-v4-pro' ? ['text'] : ['text','image'],
    use_responses_lite:false, context_window:1048576, max_context_window:1048576, effective_context_window_percent:95,
    default_reasoning_level:'high',
    supported_reasoning_levels:['low','high','max'].map(effort => ({ effort, description:effort })),
  });
  return { models:[ensureDesktopModelDefaults(entry)] };
}

function authCommand(filename) {
  if (process.platform !== 'win32') return { command:'/bin/cat', args:[filename] };
  const command = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // A literal PowerShell single-quoted path. No user command or key is in argv.
  const literal = "'" + filename.replaceAll("'", "''") + "'";
  return { command, args:['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
    '[Console]::Out.Write([IO.File]::ReadAllText(' + literal + '))'] };
}

function providerBlock(model, credential, nl) {
  const { command, args } = authCommand(credential.filename);
  const name = 'model_providers.' + credential.provider;
  return ['[' + name + ']', 'name = ' + q(model.slug), 'base_url = ' + q(model.baseURL),
    'wire_api = "responses"', '', '[' + name + '.auth]', 'command = ' + q(command),
    'args = ' + q(args), 'refresh_interval_ms = 0'].join(nl);
}

function originalSettings(values) {
  if (values.model_provider && values.model_provider !== 'openai') return {};
  const result = {};
  for (const key of settings) {
    if (key === 'model_provider') continue;
    const value = values[key];
    if (key === 'model' && !officialModel(modelName(value))) continue;
    if (typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)) result[key] = value;
  }
  return result;
}

function compose(parsed, desired, block, official) {
  const { newline:nl, positions, headers, text, bom } = parsed;
  const lines = text.split(/\r?\n/);
  const edits = new Map(Object.entries(desired));
  // Reject reuse of any externally edited provider. Never append a duplicate table
  // or accidentally activate user-supplied auth commands at a different address.
  if (block) {
    const existing = headers.filter(h => h.path[0] === 'model_providers' && h.path[1] === desired.model_provider);
    if (existing.length) {
      const first = existing[0].index;
      const after = headers.find(h => h.index > existing.at(-1).index)?.index ?? lines.length;
      check(existing.length === 2 && lines.slice(first, after).join(nl).trim() === block,
        '同名提供商已被外部修改，无法安全复用。请先检查 config.toml。');
      block = '';
    }
  }
  const kept = [];
  for (const [index, line] of lines.entries()) {
    const item = positions.get(index);
    if (!item || (!settings.has(item.key) && !(official && overrides.has(item.key)))) {
      kept.push(line);
      continue;
    }
    if (edits.has(item.key)) {
      kept.push(item.key + ' = ' + q(edits.get(item.key)) + (item.comment ? ' ' + item.comment : ''));
      edits.delete(item.key);
    } else if (item.comment) kept.push(item.comment);
  }
  const prefix = [...edits].map(([key, value]) => key + ' = ' + q(value));
  let next = [...prefix, ...kept].join(nl);
  if (block) next += (next.endsWith(nl) ? nl : nl + nl) + block + nl;
  if (!next.endsWith(nl)) next += nl;
  const verified = parseDefaults(next).values;
  for (const key of settings) check(verified[key] === desired[key], invalid);
  return bom + next;
}

function installConfig(paths, before, next) {
  const filename = join(paths.home, 'config.toml');
  const temp = filename + '.' + randomUUID() + '.tmp';
  privateDirectory(paths.home);
  check(readConfig(paths) === before, conflict);
  let created = false;
  try {
    writeFileSync(temp, next, { flag:'wx', mode:0o600, flush:true });
    created = true;
    check(smallFile(temp) === next && readConfig(paths) === before, conflict);
    renameSync(temp, filename);
    created = false;
  } finally {
    if (created) { try { unlinkSync(temp); } catch { /* leave failed staging file private */ } }
  }
}

export function prepareSwitch(paths, id) {
  const official = id === 'openai';
  const model = official ? null : activationRecord(paths, id);
  const before = readConfig(paths);
  const parsed = parseDefaults(before);
  const baseline = join(paths.direct, 'official-defaults.json');
  const saveOriginal = !parsed.values.model_provider || parsed.values.model_provider === 'openai';
  const original = saveOriginal ? originalSettings(parsed.values) : originalSettings(optionalJson(baseline, {}));
  const details = [
    official ? '使用 OpenAI 官方登录。默认模型为 ' + (original.model || 'Codex 官方默认') + '。'
      : '模型  ' + model.slug + '\n厂商地址  ' + model.baseURL + '\nCodex 将直接把新会话内容发送到这个地址，请确认你信任该厂商。',
    !official && isNativeMimo(model.baseURL, model.slug) ? '按小米接入要求使用 Responses Lite，并关闭该默认配置的 Web 搜索。' : '',
    official && [...overrides].some(key => key in parsed.values) ? '将移除自定义 OpenAI 和 ChatGPT 基础地址，以恢复官方直连。' : '',
    parsed.values.profile ? '当前使用自定义 Profile。Profile 中的设置可能优先生效。' : '',
    before === null ? '将创建 Codex 配置文件。' : '将先在应用数据目录 direct/backups 备份原文件，再更新默认设置。',
    join(paths.home, 'config.toml'),
    '请重启 Codex 并新建会话。已有会话不会被改写。',
  ];
  return {
    title: official ? '恢复官方直连？' : '设为新会话默认？',
    detail: details.filter(Boolean).join('\n\n'),
    commit() {
      check(readConfig(paths) === before, conflict);
      if (model) check(q(activationRecord(paths, id)) === q(model), conflict);
      privateDirectory(paths.direct);
      let backup = '';
      if (before !== null) {
        const dir = privateDirectory(join(paths.direct, 'backups'));
        backup = 'config-' + new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID().slice(0,8) + '.toml';
        const file = join(dir, backup);
        writeFileSync(file, before, { flag:'wx', mode:0o600, flush:true });
        check(smallFile(file) === before, '备份校验失败，已取消切换。');
      }
      let desired, block;
      if (official) {
        desired = { ...original, model_provider:'openai' };
      } else {
        const credential = provisionCredential(paths, model);
        const folder = privateDirectory(join(paths.direct, 'catalogs'));
        const catalog = join(folder, credential.provider + '.json');
        writePrivateJson(catalog, catalogFor(model));
        desired = { model:model.slug, model_provider:credential.provider, model_catalog_json:catalog };
        if (isNativeMimo(model.baseURL, model.slug)) Object.assign(desired, {
          model_context_window:1048576, model_reasoning_effort:'high', model_reasoning_summary:'none',
          model_supports_reasoning_summaries:true, web_search:'disabled',
        });
        else if ('web_search' in original) desired.web_search = original.web_search;
        block = providerBlock(model, credential, parsed.newline);
      }
      const next = compose(parsed, desired, block, official);
      if (!official && saveOriginal) writePrivateJson(baseline, original);
      installConfig(paths, before, next);
      return { ok:true, backup };
    },
  };
}
