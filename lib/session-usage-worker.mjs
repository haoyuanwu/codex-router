import { parentPort, workerData } from 'node:worker_threads';
import { sessionUsage } from './usage-stats.mjs';
import { createEventReader } from './session-events.mjs';

const readEvents = createEventReader(workerData.home);
parentPort.on('message', ({ job, scope, days, ids }) => {
  try {
    const data = scope === 'sessions' ? sessionUsage(workerData.home, days) : readEvents({ days, ids });
    parentPort.postMessage({ job, data });
  } catch {
    parentPort.postMessage({ job, data:null });
  }
});
