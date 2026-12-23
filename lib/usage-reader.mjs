import { Worker } from 'node:worker_threads';
import { dirname, basename } from 'node:path';
import { openCodexIndex } from './live-sessions.mjs';
import { localDate, routerUsage, usageRange } from './usage-stats.mjs';

function legacyUsage(path, days) {
  let db;
  try {
    db = openCodexIndex(dirname(path), basename(path));
    return routerUsage(db, days);
  } catch (e) {
    if (e.code === 'ENOENT') return { ...usageRange(days), scope:'router', estimates:0, rows:[] };
    throw e;
  } finally { db?.close(); }
}

export function createUsageReader(paths) {
  let worker, counter = 0;
  const jobs = new Map(), inflight = new Map(), cache = new Map();
  function spawn() {
    const proc = new Worker(new URL('./session-usage-worker.mjs', import.meta.url), {
      workerData: { home:paths.home }, execArgv:[],
    });
    proc.on('message', ({ job, data }) => {
      if (proc !== worker) return;
      const pending = jobs.get(job);
      if (pending) pending.complete(data);
    });
    function fail() {
      if (worker !== proc) return;
      worker = null;
      for (const pending of jobs.values()) pending.complete(null);
    }
    proc.on('error', fail);
    proc.on('exit', fail);
    return proc;
  }
  return {
    read(scope, days, ids) {
      const key = scope + '/' + (ids ? ids.join(',') : days);
      if (scope === 'router') return Promise.resolve(paths.legacyMac ? legacyUsage(paths.db, days)
        : { ...usageRange(days), scope:'router', estimates:0, rows:[] });
      const saved = cache.get(key);
      if (saved && Date.now() - saved.at < 3500 && localDate(new Date(saved.at)) === localDate(new Date())) return Promise.resolve(saved);
      if (inflight.has(key)) return inflight.get(key);
      if (jobs.size >= 12) return Promise.reject(new Error('Busy'));
      const job = ++counter;
      const promise = new Promise((resolve, reject) => {
        worker ??= spawn();
        const timer = setTimeout(() => { void worker?.terminate(); }, 12000);
        jobs.set(job, {
          complete(data) {
            clearTimeout(timer);
            jobs.delete(job);
            if (!data) { reject(new Error('Usage unavailable')); return; }
            if (!ids) cache.set(key, data);
            resolve(data);
          },
        });
        worker.postMessage({ job, scope, days, ids });
      }).finally(() => inflight.delete(key));
      inflight.set(key, promise);
      return promise;
    },
    close() { return worker?.terminate(); },
  };
}
