import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adminSecurityHeaders, inspectAdminRequest } from './admin-request-policy.mjs';
import { createSessionMonitor } from './live-sessions.mjs';
import { desktopDefaults } from './direct-config.mjs';
import { modelList } from './direct-models.mjs';
import { ORIGIN, PORT, ROOT } from './profile.mjs';
import { createUsageReader } from './usage-reader.mjs';
import { usageRanges } from './usage-stats.mjs';

const types = { js:'text/javascript', css:'text/css', png:'image/png', svg:'image/svg+xml', woff2:'font/woff2' };
const web = join(ROOT, 'web');

function staticFiles() {
  // Only this build's assets are public, even if the directory also contains old chunks.
  const files = new Map([['/admin', ['index.html', 'text/html; charset=utf-8']]]);
  const manifest = JSON.parse(readFileSync(join(web, 'panel-manifest.json'), 'utf8'));
  for (const item of Object.values(manifest)) {
    for (const path of [item.file, ...(item.css || []), ...(item.assets || [])]) {
      const match = /^assets\/[a-z0-9._-]+\.(js|css|svg|png|woff2)$/i.exec(path);
      if (match) files.set('/' + path, [path, types[match[1]]]);
    }
  }
  return files;
}

export function createAdminHandler(paths) {
  const files = staticFiles();
  const monitor = createSessionMonitor(paths.home);
  const usage = createUsageReader(paths);
  async function handle(req, res) {
    const headers = { ...adminSecurityHeaders(), 'cache-control':'no-store', 'cross-origin-resource-policy':'same-origin' };
    function send(status, payload) {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { ...headers, 'content-type':'application/json; charset=utf-8' });
      res.end(JSON.stringify(payload));
    }
    const error = (status, message) => send(status, { error:{ message } });
    try {
      const access = inspectAdminRequest({ host:req.headers.host, origin:req.headers.origin,
        secFetchSite:req.headers['sec-fetch-site'], localPort:PORT });
      if (!access.allowed) return error(403, '仅允许本机同源访问。');
      if (req.method !== 'GET') return error(405, '本地监控仅提供只读查询，不接收模型请求。');
      if (!req.url?.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) return error(400, '请求地址错误。');
      const { pathname, searchParams } = new URL(req.url, ORIGIN);
      if (pathname === '/' || pathname === '/admin/') {
        res.writeHead(302, { ...headers, location:'/admin' });
        res.end();
        return;
      }
      const file = files.get(pathname);
      if (file) {
        const bytes = readFileSync(join(web, file[0]));
        res.writeHead(200, { ...headers, 'content-type':file[1] });
        res.end(bytes);
        return;
      }
      if (pathname === '/status') return send(200, { port:PORT, role:'monitor', ready:true });
      if (!pathname.startsWith('/_admin/api/')) return error(404, '此端口仅用于管理和监控，请在 Codex 中直接使用厂商地址。');
      if (req.headers['x-router-monitor'] !== '1') return error(403, '缺少本机监控请求头。');
      switch (pathname) {
        case '/_admin/api/models':
          return send(200, { ...modelList(paths), desktop:desktopDefaults(paths) });
        case '/_admin/api/live-sessions': {
          const focus = searchParams.get('focus') || '';
          if (focus && !/^[a-f\d]{10}$/.test(focus)) return error(400, '会话标识无效。');
          const limit = Number(searchParams.get('limit') || 80);
          if (!Number.isInteger(limit) || limit < 1 || limit > 2000) return error(400, '会话范围无效。');
          const snapshot = monitor(focus, true, limit);
          const ids = Object.keys(snapshot.details);
          if (ids.length) {
            try {
              const data = await usage.read('details', null, ids);
              for (const id of ids) if (data[id]) Object.assign(snapshot.details[id], data[id]);
            } catch { /* Codex 的不同版本可能没有可归属的逐轮记录。 */ }
          }
          return send(200, { ...snapshot, desktop:desktopDefaults(paths) });
        }
        case '/_admin/api/usage': {
          const days = Number(searchParams.get('days'));
          const scope = searchParams.get('scope');
          if (!usageRanges.includes(days) || !['models','sessions','router'].includes(scope)) return error(400, '统计范围无效。');
          return send(200, await usage.read(scope, days));
        }
        default: return error(404, '没有此监控接口。');
      }
    } catch {
      error(503, '无法读取本机数据，请检查文件和目录权限。原始数据保持不变。');
    }
  }
  return { handle, close:usage.close };
}
