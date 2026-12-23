import { basename, join, resolve, sep } from 'node:path';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';

// Windows indexes may use an extended-length drive path or a different
// drive letter case. Never allow device/UNC paths or follow a redirection.
function comparable(filename) {
  if (process.platform !== 'win32') return filename;
  return filename.replace(/^\\\\\?\\(?=[a-z]:\\)/i, '').toLowerCase();
}

// A chat fork is recorded in the session header. attached_thread_parent_id,
// parent_thread_id and thread_spawn_edges describe other relationships.
// Never interpret chat items, paths, titles or timestamps as evidence of a fork.
export function openRollout(root, filename, thread) {
  if (!root || !filename || typeof filename !== 'string') return null;
  const path = resolve(filename);
  const normal = comparable(path);
  if (process.platform === 'win32' && !/^[a-z]:\\/.test(normal)) return null;
  if (!normal.startsWith(comparable(root) + sep) || !basename(normal).endsWith(thread + '.jsonl')
    || comparable(realpathSync(path)) !== normal) return null;
  return openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
}

function readHeader(root, filename, thread) {
  const fd = openRollout(root, filename, thread);
  if (fd === null) return '';
  try {
    if (!fstatSync(fd).isFile()) return '';
    const blocks = [];
    // The header contains instructions on some clients. Parse the first
    // record only and retain exactly one field, never that instruction text.
    for (let offset = 0; offset < 256 * 1024;) {
      const block = Buffer.allocUnsafe(4096);
      const n = readSync(fd, block, 0, block.length, offset);
      if (!n) break;
      const bytes = block.subarray(0, n);
      const end = bytes.indexOf(10);
      blocks.push(end < 0 ? bytes : bytes.subarray(0, end));
      offset += n;
      if (end >= 0) break;
    }
    const header = JSON.parse(Buffer.concat(blocks).toString('utf8'));
    const meta = header?.payload;
    if (header?.type !== 'session_meta' || meta?.id !== thread ||
        (meta.thread_source && meta.thread_source !== 'user')) return '';
    return meta.forked_from_id;
  } finally {
    closeSync(fd);
  }
}

// The first line is immutable for a given thread, even during streaming.
// Retry incomplete/missing files later without reopening every file per tick.
export function createForkReader(home, validateId) {
  const cache = new Map();
  const sessions = home && resolve(join(home, 'sessions'));
  return (rows, now) => {
    const byId = new Map(rows.map(r => [r.id, r]));
    for (const key of cache.keys()) if (!byId.has(key)) cache.delete(key);
    return row => {
      if (!row.rollout || !validateId(row.id)) return '';
      const saved = cache.get(row.id);
      if (saved?.path === row.rollout && now < saved.until) return saved.parent;
      let parent = '', until = Infinity;
      try {
        parent = validateId(readHeader(sessions, row.rollout, row.id));
        if (parent === row.id) parent = '';
      } catch {
        // The index can be updated before Codex finishes writing the header.
        until = now + (now - row.updated < 60_000 ? 2000 : 60_000);
      }
      cache.set(row.id, { path:row.rollout, parent, until });
      return parent;
    };
  };
}

// Resolve relationships by full ID before shortening them for the interface.
// An archived or unavailable origin is never fetched or named.
export function linkForks(threads, parents) {
  const present = new Set(threads.map(t => t.thread));
  const suffixes = new Set(), ambiguous = new Set();
  for (const key of present) {
    const short = key.slice(-10);
    if (suffixes.has(short)) ambiguous.add(short);
    suffixes.add(short);
  }
  for (const row of threads) {
    const parent = parents.get(row.thread);
    row.parentId = null;
    row.isBranch = !!parent;
    if (!parent || !present.has(parent) || ambiguous.has(parent.slice(-10))
        || ambiguous.has(row.thread.slice(-10))) continue;
    const seen = new Set([row.thread]);
    let ancestor = parent;
    while (ancestor && !seen.has(ancestor)) {
      seen.add(ancestor);
      ancestor = parents.get(ancestor);
    }
    if (!ancestor) row.parentId = parent.slice(-10);
    else row.isBranch = false;
  }
}
