import { parentPort, workerData } from 'node:worker_threads';
import { sessionUsage } from './usage-stats.mjs';

try {
  parentPort.postMessage(sessionUsage(workerData.home, workerData.days));
} catch {
  // Paths and SQLite internals must not leak into the API response.
  parentPort.postMessage(null);
}
