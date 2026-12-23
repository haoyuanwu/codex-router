#!/usr/bin/env node
import { createServer } from 'node:http';
import { createAdminHandler } from './lib/admin-api.mjs';
import { localPaths, PORT, ORIGIN } from './lib/profile.mjs';

const paths = localPaths(process.env.MONITOR_APP_DATA, process.env.ROUTER_MONITOR_HOME);
const panel = createAdminHandler(paths);
const server = createServer({ requestTimeout:15000, headersTimeout:10000 }, panel.handle);
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  server.close();
  server.closeAllConnections();
  await panel.close();
  if (process.connected) process.disconnect();
}
server.on('error', err => {
  const occupied = err.code === 'EADDRINUSE';
  console.error(occupied ? '15730 已被占用，请先退出旧版程序。' : '本地监控启动失败。');
  process.exit(occupied ? 20 : 21);
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
if (process.send) {
  process.on('message', data => { if (data?.type === 'stop') void stop(); });
  process.once('disconnect', stop);
}
server.listen(PORT, '127.0.0.1', () => {
  if (stopping) return;
  if (process.send) process.send({ type:'ready', port:PORT });
  else console.log('Codex Monitor  ' + ORIGIN + '/admin');
});
