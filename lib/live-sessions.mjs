// 只读 Codex 本机索引。不得请求厂商、投递模型请求或将会话内容放入监控响应。
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { lstatSync } from 'node:fs';
import { createForkReader, linkForks } from './session-forks.mjs';
import { modelName } from './profile.mjs';

const id = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  ? value.toLowerCase() : '';
export { id as threadId, modelName };

export function openCodexIndex(home, file) {
  const path = join(home, file);
  if (!lstatSync(path).isFile()) throw new Error('unavailable');
  const db = new DatabaseSync(path, { readOnly: true, timeout: 60 });
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;');
  return db;
}

// New clients label user threads explicitly. The previous schema exposed
// the client source instead. Never mix background tasks with user sessions.
export function userThreadFilter(fields) {
  if (fields.has('thread_source')) return "AND thread_source='user'";
  if (fields.has('source')) return "AND source IN ('cli','vscode','exec','appServer')";
  throw new Error('Unsupported thread index');
}

function readThreads(home, now, forkReader, limit) {
  if (!home) return { threads: [], source: 'disabled' };
  let state, history, logs;
  try {
    state = openCodexIndex(home, 'state_5.sqlite');
    const fields = new Set(state.prepare('PRAGMA table_info(threads)').all().map(x => x.name));
    // Session names only. Never substitute title, preview or first_user_message.
    const source = userThreadFilter(fields);
    const updatedField = fields.has('updated_at_ms') ? 'updated_at_ms' : 'updated_at * 1000';
    const rows = state.prepare(`SELECT id, ${fields.has('name') ? 'substr(name,1,120)' : 'NULL'} AS name, model_provider AS provider,
      ${fields.has('rollout_path') ? 'rollout_path' : 'NULL'} AS rollout,
      ${fields.has('created_at_ms') ? 'created_at_ms' : 'NULL'} AS created,
      model, ${updatedField} AS updated, ${fields.has('tokens_used') ? 'tokens_used' : 'NULL'} AS tokens
      FROM threads WHERE archived=0 ${source}
      ORDER BY updated DESC`).all();
    let latest, httpModel, directFeedback;
    try {
      history = openCodexIndex(home, 'thread_history_1.sqlite');
      latest = history.prepare(`SELECT turn_id AS turn, status, started_at * 1000 AS started,
        completed_at * 1000 AS ended FROM thread_turns WHERE thread_id=?
        ORDER BY rollout_ordinal DESC LIMIT 1`);
    } catch { /* older versions may have no turn index */ }
    // For every provider, only use a new assistant/reasoning
    // record as evidence of a return, never a user entry or a timer.
    try {
      directFeedback = history?.prepare(`SELECT created_at_ms AS atTime FROM thread_items
        WHERE thread_id=? AND turn_id=? AND item_type IN ('agentMessage','reasoning')
        AND created_at_ms IS NOT NULL ORDER BY rollout_ordinal DESC LIMIT 1`);
    } catch { /* optional on older clients */ }
    try {
      logs = openCodexIndex(home, 'logs_2.sqlite');
      // Only project the model field of this turn's request span. Never select
      // user messages, tool calls or raw log records into JS.
      httpModel = logs.prepare(`SELECT substr(feedback_log_body,
        instr(feedback_log_body,'{model=')+7,
        instr(feedback_log_body,' wire_api=')-instr(feedback_log_body,'{model=')-7) AS model,
        ts*1000 + CAST(ts_nanos/1000000 AS INTEGER) AS atTime FROM logs WHERE thread_id=? AND ts>=?
        AND target IN ('codex_http_client::request','codex_api::endpoint::responses_websocket')
        AND instr(feedback_log_body,?)>0 AND instr(feedback_log_body,'{model=')>0
        AND instr(feedback_log_body,' wire_api=')-instr(feedback_log_body,'{model=') BETWEEN 8 AND 167
        ORDER BY ts DESC, ts_nanos DESC, id DESC LIMIT 1`);
    } catch { /* bounded fallback to thread model */ }
    const threads = [];
    // An older active task must not disappear behind newer finished sessions.
    const ongoing = new Set();
    if (latest && rows.length > limit) {
      for (const r of history.prepare("SELECT DISTINCT thread_id FROM thread_turns WHERE status='inProgress' AND completed_at IS NULL").all()) {
        ongoing.add(r.thread_id);
      }
    }
    const parentOf = forkReader(rows, now);
    const byId = new Map(rows.map(row => [row.id, row]));
    const parents = new Map(), origins = new Set();
    function append(row, origin = false) {
      if (!row || !id(row.id) || parents.has(row.id)) return;
      if (!origin && threads.length >= limit && !ongoing.has(row.id)) return;
      const last = latest?.get(row.id);
      const running = last?.status === 'inProgress' && !last.ended;
      if (!origin && !running && threads.length >= limit) return;
      const parent = parentOf(row);
      parents.set(row.id, parent);
      if (parent && byId.has(parent)) origins.add(parent);
      let observed;
      if (httpModel && id(last?.turn) && last.started > now - 86400000) {
        try { observed = httpModel.get(row.id, last.started / 1000 - 1, 'turn_id=' + last.turn); }
        catch { /* log rotation must not hide the independent session index */ }
      }
      const direct = running && modelName(observed?.model);
      let reply;
      if (direct) {
        try { reply = directFeedback?.get(row.id, last.turn)?.atTime; }
        catch { /* optional feedback index */ }
      }
      const updated = Math.max(reply || 0, row.updated || 0, last?.started || 0, last?.ended || 0, observed?.atTime || 0);
      const status = running && now - updated > 30*60000 ? 'stale'
        : ['completed','inProgress','failed','interrupted'].includes(last?.status) ? last.status : 'unknown';
      threads.push({
        thread: id(row.id), turn: id(last?.turn), name: (row.name || '').trim(), created:row.created || null,
        provider: modelName(row.provider), selected: modelName(row.model), observed: modelName(observed?.model),
        observedAt: direct ? observed.atTime : null,
        feedbackAt: direct && reply >= observed.atTime ? reply : null,
        tokens: Number.isSafeInteger(row.tokens) && row.tokens > 0 ? row.tokens : null,
        updated, status, started: last?.started || null, ended: last?.ended || null,
      });
    }
    for (const row of rows) append(row);
    // Keep the true ancestry of a visible child even if it is older than
    // the normal history window. Set iteration includes newly found ancestors.
    for (const key of origins) append(byId.get(key), true);
    linkForks(threads, parents);
    return { source: latest ? 'ready' : 'limited', threads, more:rows.length > threads.length && rows.length > limit };
  } catch {
    return { source: 'unavailable', threads: [] };
  } finally {
    logs?.close(); history?.close(); state?.close();
  }
}

// A task is a recorded tool invocation. A command group counts once. The
// type allowlist excludes messages, assistant reasoning and compaction.
export const toolKinds = new Map([
  ['commandExecution','command'], ['mcpToolCall','mcp'], ['fileChange','files'],
  ['webSearch','search'], ['imageView','media'], ['imageGeneration','media'],
  ['dynamicToolCall','other'], ['collabAgentToolCall','other'], ['toolCall','other'],
]);

function inspectTotals(db, thread, cache) {
  const totals = { id: thread.slice(-10), tools: null, byKind: {}, turns: null, completed: null, series: [] };
  try {
    const turns = db.prepare('SELECT turn_id,status FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal').all(thread);
    totals.turns = turns.length;
    totals.completed = turns.filter(r => r.status === 'completed').length;
    // Avoid full scans of long histories on each refresh. The index
    // covers both thread_id and rollout_ordinal. Recompute only on changes.
    const end = db.prepare('SELECT MAX(rollout_ordinal) AS last FROM thread_items WHERE thread_id=?').get(thread).last;
    const fingerprint = [thread,end,turns.length,totals.completed].join('/');
    if (cache.get(thread)?.fingerprint === fingerprint) return cache.get(thread).totals;
    const counts = db.prepare(`SELECT turn_id,item_type,COUNT(*) AS n FROM thread_items
      WHERE thread_id=? GROUP BY turn_id,item_type`).all(thread);
    totals.tools = 0;
    const perTurn = new Map();
    for (const r of counts) {
      const key = toolKinds.get(r.item_type);
      if (!key) continue;
      totals.tools += r.n;
      totals.byKind[key] = (totals.byKind[key] || 0) + r.n;
      perTurn.set(r.turn_id, (perTurn.get(r.turn_id) || 0) + r.n);
    }
    totals.series = turns.slice(-24).map(r => perTurn.get(r.turn_id) || 0);
    cache.set(thread, { fingerprint, totals });
  } catch { /* old or locked databases: unknown, never fabricate a zero */ }
  return totals;
}

export function createSessionMonitor(home) {
  let cached = null, identities = new Map();
  const forkReader = createForkReader(home, id);
  // Keep totals per thread. Expanded cards must never borrow the selected thread's data.
  const statsCache = new Map();
  const monitor = (focus = '', includeActive = false, limit = 80) => {
    const now = Date.now();
    if (!cached || limit !== cached.limit || now - cached.at >= 750) {
      const { threads, source, more } = readThreads(home, now, forkReader, limit);
      const rows = threads.map(({thread, turn, ...metadata}) => ({...metadata, id:thread.slice(-10)}));
      const active = r => r.status === 'inProgress';
      rows.sort((a,b) => Number(active(b)) - Number(active(a)) || b.updated - a.updated);
      identities = new Map(threads.map(t => [t.thread.slice(-10), t.thread]));
      cached = { at: now, source, rows, more, limit };
    }
    const selected = focus ? identities.get(focus) : identities.get(cached.rows[0]?.id);
    const details = {};
    const requested = new Set();
    const family = new Set();
    if (includeActive) {
      for (const row of cached.rows) {
        if (row.status === 'inProgress') requested.add(identities.get(row.id));
        if (row.isBranch) family.add(row.id);
        if (row.parentId) family.add(row.parentId);
      }
    }
    // No implicit history selection on the multi-card screen when the list is empty.
    if (selected && (focus || !includeActive)) requested.add(selected);
    const tools = new Map();
    if ((requested.size || family.size) && cached.source === 'ready') {
      let db;
      try {
        db = openCodexIndex(home, 'thread_history_1.sqlite');
        // A single read-only connection and snapshot for the entire visible list.
        db.exec('BEGIN');
        for (const thread of requested) {
          if (thread) details[thread.slice(-10)] = { ...inspectTotals(db, thread, statsCache) };
        }
        // Finished relatives get a count in the tree, never the active
        // session's totals or a full detail card unless selected.
        for (const key of family) {
          if (!details[key] && identities.has(key))
            tools.set(key, inspectTotals(db, identities.get(key), statsCache).tools);
        }
      } catch { /* A missing or locked history database is not a zero count. */ }
      finally { db?.close(); }
    }
    // Bound the per-session cache to current rows, including the selected history item.
    const retained = new Set(identities.values());
    for (const thread of statsCache.keys()) if (!retained.has(thread)) statsCache.delete(thread);
    const detail = selected ? details[selected.slice(-10)] || null : null;
    if (!includeActive) return { ...cached, detail };
    const rows = cached.rows.map(row => family.has(row.id)
      ? { ...row, tools:details[row.id]?.tools ?? tools.get(row.id) ?? null } : row);
    return { ...cached, rows, detail, details };
  };
  monitor.invalidate = () => { cached = null; };
  return monitor;
}
