import { closeSync, fstatSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { openRollout } from './session-forks.mjs';
import { modelName, threadId, openCodexIndex, userThreadFilter } from './live-sessions.mjs';
import { localDate, usageRange } from './usage-stats.mjs';

const maxLine = 256 * 1024;
const integer = value => Number.isSafeInteger(value) && value >= 0;
const header = /^\s*\{\s*(?:"timestamp"\s*:\s*"[^"]{1,48}"\s*,\s*)?(?:"ordinal"\s*:\s*\d+\s*,\s*)?"type"\s*:\s*"(turn_context|session_meta|event_msg)"\s*,\s*"payload"\s*:\s*\{/;
const event = /^\s*"type"\s*:\s*"(token_count|task_started|task_complete|turn_aborted)"/;
const counts = ['tokens', 'calls', 'input', 'cached', 'output', 'reasoning'];

function processRecord(state, bytes, thread, turns, parentTurns) {
  // Fast rejection of messages, tool arguments and outputs, before JSON decoding.
  // Only typed metadata fields are retained, never strings from other records.
  const prefix = bytes.subarray(0, 256).toString('utf8');
  const match = header.exec(prefix);
  if (!match || (match[1] === 'event_msg' && !event.test(prefix.slice(match[0].length)))) return;
  let row;
  try { row = JSON.parse(bytes.toString('utf8')); }
  catch { state.model = ''; state.partial = true; return; }
  const p = row.payload;
  if (row.type === 'session_meta') {
    if (!state.verified) {
      if (p?.id !== thread || (p.thread_source && p.thread_source !== 'user')) throw new Error('Invalid header');
      state.parent = threadId(p.forked_from_id);
      state.verified = true;
    }
    return;
  }
  if (!state.verified || !p) return;
  if (row.type === 'turn_context') {
    const turn = threadId(p.turn_id);
    if (turn && !turns.has(turn)) state.waiting = turn;
    const owned = turn && turns.has(turn) && (!state.parent || !parentTurns(state.parent).has(turn));
    state.model = owned ? modelName(p.model) : '';
    return;
  }
  if (p.type !== 'token_count') {
    state.model = '';
    return;
  }
  const last = p.info?.last_token_usage;
  const total = p.info?.total_token_usage?.total_tokens;
  if (!integer(total) || total === state.total) return;
  const delta = total - state.total;
  state.total = total;
  // Repeated quota-only snapshots, rollbacks, inherited fork history and
  // inconsistent counters must not be attributed to the latest model.
  if (!state.model || delta <= 0 || delta !== last?.total_tokens) {
    if (state.model) state.partial = true;
    return;
  }
  const at = Date.parse(row.timestamp);
  if (!Number.isFinite(at)) { state.partial = true; return; }
  const entry = { model:state.model, tokens:delta, calls:1, last:at };
  for (const [key, field] of [['input','input_tokens'], ['output','output_tokens'],
    ['cached','cached_input_tokens'], ['reasoning','reasoning_output_tokens']]) {
    entry[key] = integer(last[field]) ? last[field] : null;
  }
  state.events.push(entry);
}

function scan(cache, root, row, turnQuery) {
  const fd = openRollout(root, row.rollout, row.id);
  if (fd === null) return null;
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return null;
    const file = [stat.dev, stat.ino, stat.birthtimeMs, row.rollout].join(':');
    let state = cache.get(row.id);
    const readTurns = key => new Set(turnQuery.all(key).map(r => r.turn_id));
    // A context can hit disk just before its turn is indexed. Retry it on
    // the first refresh where the index can identify it.
    const recovered = state?.waiting && readTurns(row.id).has(state.waiting);
    if (!state || recovered || state.file !== file || stat.size < state.size ||
        (stat.size === state.size && stat.mtimeMs !== state.mtime)) {
      state = { file, offset:0, total:0, model:'', events:[], verified:false, partial:false };
    }
    if (state.size === stat.size && stat.mtimeMs === state.mtime) return state;
    const turns = readTurns(row.id);
    let parent;
    const parentTurns = id => parent ??= readTurns(id);
    const chunk = Buffer.allocUnsafe(128 * 1024);
    const line = Buffer.allocUnsafe(maxLine);
    let used = 0;
    // A partially written last line is retried from its beginning after append.
    for (let pos = state.offset; pos < stat.size;) {
      const length = readSync(fd, chunk, 0, Math.min(chunk.length, stat.size - pos), pos);
      if (!length) break;
      const block = chunk.subarray(0, length);
      let start = 0;
      while (start < length) {
        const newline = block.indexOf(10, start);
        const end = newline < 0 ? length : newline;
        if (used < maxLine) block.copy(line, used, start, end);
        used += end - start;
        if (newline < 0) break;
        if (used <= maxLine) {
          processRecord(state, line.subarray(0, used), row.id, turns, parentTurns);
        } else if (header.exec(line.subarray(0, 256).toString())?.[1] === 'turn_context') {
          state.model = '';
          state.partial = true;
        }
        used = 0;
        start = end + 1;
        state.offset = pos + start;
      }
      pos += length;
    }
    if (!state.verified) return null;
    state.size = stat.size;
    state.mtime = stat.mtimeMs;
    cache.set(row.id, state);
    return state;
  } catch (error) {
    cache.delete(row.id);
    throw error;
  } finally { closeSync(fd); }
}

function add(groups, key, value, extra = {}) {
  const item = groups.get(key);
  if (!item) groups.set(key, { ...value, ...extra });
  else {
    for (const field of counts) item[field] = item[field] == null || value[field] == null ? null : item[field] + value[field];
    item.last = Math.max(item.last, value.last);
  }
}

// This cache lives in a dedicated worker and contains only numeric usage,
// sanitized model IDs, file offsets and identities. It is never persisted.
export function createEventReader(home) {
  const cache = new Map();
  const root = join(home, 'sessions');
  return function read({ days, ids }) {
    const range = ids ? null : usageRange(days);
    const requested = ids && new Set(ids);
    const groups = new Map(), details = {};
    let index, history, missing = 0, partial = 0;
    try {
      index = openCodexIndex(home, 'state_5.sqlite');
      history = openCodexIndex(home, 'thread_history_1.sqlite');
      const fields = new Set(index.prepare('PRAGMA table_info(threads)').all().map(r => r.name));
      const source = userThreadFilter(fields);
      const rows = index.prepare(`SELECT id, rollout_path AS rollout, model_provider AS provider
        FROM threads WHERE archived=0 ${source}`).all();
      const turnQuery = history.prepare('SELECT turn_id FROM thread_turns WHERE thread_id=?');
      const keep = new Set();
      for (const row of rows) {
        if (!threadId(row.id) || row.provider === 'codex-router') continue;
        keep.add(row.id);
        const short = row.id.slice(-10);
        if (requested && !requested.has(short)) continue;
        let data;
        try { data = scan(cache, root, row, turnQuery); }
        catch { /* Missing/locked session is unavailable; never synthesize usage. */ }
        if (!data?.verified) { missing++; continue; }
        if (data.partial) partial++;
        const byModel = new Map();
        const target = modelName(row.provider);
        for (const entry of data.events) {
          if (requested) {
            add(byModel, entry.model, entry);
          } else if (entry.last >= range.start && entry.last <= range.at) {
            const d = new Date(entry.last);
            const bucket = localDate(d) + (days === 1 ? ' ' + String(d.getHours()).padStart(2, '0') : '');
            add(groups, [bucket, target, entry.model].join('|'), entry, { bucket, target });
          }
        }
        if (requested) details[short] = { usage:[...byModel.values()], partial:data.partial };
      }
      for (const id of cache.keys()) if (!keep.has(id)) cache.delete(id);
      return requested ? details : { ...range, scope:'models', rows:[...groups.values()], missing, partial };
    } finally { history?.close(); index?.close(); }
  };
}
