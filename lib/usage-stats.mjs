import { Worker } from 'node:worker_threads';
import { modelName, openCodexIndex, threadId, toolKinds } from './live-sessions.mjs';

export const usageRanges = [1,7,30,90];
const pad = value => String(value).padStart(2,'0');
function localDate(date) {
  return date.getFullYear() + '-' + pad(date.getMonth()+1) + '-' + pad(date.getDate());
}

export function usageRange(days, now = Date.now()) {
  if (!usageRanges.includes(days)) throw new RangeError('Unknown usage range');
  const first = new Date(now);
  first.setHours(0,0,0,0);
  first.setDate(first.getDate() - days + 1);
  const buckets = [];
  if (days === 1) {
    for (let h=0; h<=new Date(now).getHours(); h++) buckets.push(localDate(first)+' '+pad(h));
  } else {
    const d = new Date(first);
    for (let i=0; i<days; i++) {
      buckets.push(localDate(d));
      d.setDate(d.getDate()+1);
    }
  }
  return { days, start:first.getTime(), at:now, buckets };
}

// Use one time boundary for the cards, trend and rows. The persisted date_day
// column is UTC, so derive the local hour/day from the indexed epoch timestamp.
export function routerUsage(db, days, now = Date.now()) {
  const range = usageRange(days, now);
  const fmt = days === 1 ? '%Y-%m-%d %H' : '%Y-%m-%d';
  const rows = db.prepare(`
    SELECT strftime(?, timestamp/1000, 'unixepoch', 'localtime') AS bucket, model, target, estimated,
      COUNT(*) AS calls, SUM(total_tokens) AS tokens, SUM(input_tokens) AS input,
      SUM(output_tokens) AS output, SUM(reasoning_tokens) AS reasoning, SUM(cached_tokens) AS cached,
      MAX(timestamp) AS last
    FROM token_logs WHERE timestamp >= ? AND timestamp <= ?
    GROUP BY bucket, model, target, estimated ORDER BY bucket, model, target
  `).all(fmt, range.start, range.at);
  let estimates = 0;
  const usage = [];
  for (const row of rows) {
    if (row.estimated) { estimates+=row.calls; continue; }
    const { estimated, ...item } = row;
    usage.push({...item, model:modelName(row.model) || 'unknown', target:modelName(row.target) || ''});
  }
  return { ...range, scope:'router', estimates, rows:usage };
}

const zeroCounts = () => ({turns:0, completed:0, failed:0, interrupted:0, tools:0, duration:0, timed:0});
function countTurn(tally, turn, tasks, duration) {
  tally.turns++;
  if (['completed','failed','interrupted'].includes(turn.status)) tally[turn.status]++;
  tally.tools+=tasks;
  if (Number.isFinite(duration) && duration>=0) { tally.timed++; tally.duration+=duration; }
}

// The token counter belongs to the whole thread, not a period or model. Never
// group it by last activity. The only text projected here is the optional name.
export function sessionUsage(home, days, now = Date.now()) {
  const range = usageRange(days, now);
  let state, history;
  try {
    state = openCodexIndex(home,'state_5.sqlite');
    history = openCodexIndex(home,'thread_history_1.sqlite');
    const fields = new Set(state.prepare('PRAGMA table_info(threads)').all().map(row=>row.name));
    const turnFields = new Set(history.prepare('PRAGMA table_info(thread_turns)').all().map(row=>row.name));
    const threads = state.prepare(`SELECT id, ${fields.has('name') ? 'substr(name,1,120)' : 'NULL'} AS name,
      model_provider AS provider, model, ${fields.has('tokens_used') ? 'tokens_used' : 'NULL'} AS tokens
      FROM threads WHERE archived=0 AND thread_source='user'`).all();
    const turns = history.prepare(`SELECT turn_id, status, started_at, completed_at,
      ${turnFields.has('duration_ms') ? 'duration_ms' : 'NULL'} AS duration
      FROM thread_turns WHERE thread_id=? AND started_at>=? AND started_at<=? ORDER BY rollout_ordinal`);
    const types = history.prepare(`SELECT item_type AS kind, COUNT(*) AS n FROM thread_items
      WHERE thread_id=? AND turn_id=? GROUP BY item_type`);
    const rows = [];
    history.exec('BEGIN');
    for(const thread of threads) {
      if (!threadId(thread.id)) continue;
      const records = turns.all(thread.id, Math.ceil(range.start/1000), Math.floor(range.at/1000));
      if (!records.length) continue;
      const row = { id:thread.id.slice(-10), name:(thread.name || '').trim(), provider:modelName(thread.provider),
        model:modelName(thread.model), lifetimeTokens:Number.isSafeInteger(thread.tokens) && thread.tokens>0 ? thread.tokens : null,
        ...zeroCounts(), byKind:{}, last:0 };
      const slots = new Map();
      for (const turn of records) {
        const date = new Date(turn.started_at*1000);
        const bucket = localDate(date) + (days===1?' '+pad(date.getHours()):'');
        if (!slots.has(bucket)) slots.set(bucket,{bucket,byKind:{},...zeroCounts()});
        const slot=slots.get(bucket);
        let taskCount = 0;
        for (const item of types.all(thread.id,turn.turn_id)) {
          const kind = toolKinds.get(item.kind);
          if (!kind) continue;
          taskCount+=item.n;
          row.byKind[kind]=(row.byKind[kind] || 0)+item.n;
          slot.byKind[kind]=(slot.byKind[kind] || 0)+item.n;
        }
        const duration = turn.duration ?? (turn.completed_at == null ? null : (turn.completed_at-turn.started_at)*1000);
        countTurn(row,turn,taskCount,duration);
        countTurn(slot,turn,taskCount,duration);
        row.last = Math.max(row.last, date.getTime());
      }
      rows.push({...row,slots:[...slots.values()]});
    }
    history.exec('COMMIT');
    rows.sort((a,b)=>b.last-a.last);
    return { ...range,scope:'sessions', rows };
  } finally { history?.close(); state?.close(); }
}

// History can be much larger than the router DB. Keep its indexed reads off
// the forwarding event loop. Concurrent requests share the same read.
export function createSessionUsageReader(home) {
  const inFlight = new Map();
  const cache = new Map();
  return (days) => {
    if (!home || !usageRanges.includes(days)) throw new Error('No local profile or invalid range');
    const previous = cache.get(days);
    if (previous && Date.now()-previous.at<3500 && localDate(new Date(previous.at))===localDate(new Date())) {
      return Promise.resolve(previous);
    }
    if (inFlight.has(days)) return inFlight.get(days);
    const task = new Promise((resolve,reject)=>{
      const worker = new Worker(new URL('./session-usage-worker.mjs',import.meta.url),{
        workerData:{ home, days }, execArgv:[],
      });
      const timer = setTimeout(()=>{
        void worker.terminate();
        reject(new Error('Session index timeout'));
      },10000);
      worker.once('message',payload=>{
        if (payload?.scope === 'sessions') { cache.set(days,payload); resolve(payload); }
        else reject(new Error('Session index unavailable'));
      });
      worker.once('error',reject);
      worker.once('exit',()=>{
        clearTimeout(timer);
        reject(new Error('Session worker stopped before a result'));
      });
    }).finally(()=>inFlight.delete(days));
    inFlight.set(days,task);
    return task;
  };
}
