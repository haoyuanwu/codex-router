// Local Codex client only. This menu never uses the generic OpenAI API key target.
// Keep the provider-specific catalog and its per-install access secret out of web/.
import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { desktopDeepSeekCatalog, desktopDeepSeekTargets } from './desktop-deepseek.mjs';
import { desktopMimoCatalog } from './desktop-mimo.mjs';
import { ensureDesktopModelDefaults } from './codex-desktop-config.mjs';

const official = Object.freeze({
  name: 'chatgpt-subscription', platform: 'openai', protocol: 'https',
  host: 'chatgpt.com', prefix: '/backend-api/codex', wireApi: 'responses',
  viaProxy: true, vision: true, useOpenAiAuth: true, subscriptionOnly: true,
  forwardHeaders: ['session-id','thread-id','x-client-request-id','x-codex-window-id','version'],
});

export function localMenuFromDirectory(dir) {
  if (!dir) return null;
  try {
    const paths = ['desktop-menu.key','desktop-models.json'].map(file => path.join(dir,file));
    if (paths.some(file => {
      const stat = fs.lstatSync(file);
      return !stat.isFile() || stat.size > 4194304 || (stat.mode & 0o077) !== 0;
    })) return null;
    return {
      key: fs.readFileSync(paths[0],'utf8').trim(),
      models: JSON.parse(fs.readFileSync(paths[1],'utf8')).models,
    };
  } catch { return null; }
}

export function createDesktopMenu(options, catalog, targets) {
  if (!/^[a-f0-9]{64}$/.test(options?.key || '') || !Array.isArray(options.models)) return null;
  const expected = Buffer.from('Bearer ' + options.key);
  const visible = new Set();
  const gpt = options.models.filter(m => {
    if (!/^gpt-[a-z0-9.-]+$/.test(m?.slug) || m.visibility !== 'list' || visible.has(m.slug)) return false;
    visible.add(m.slug);
    return true;
  }).map(m => ({
    ...m, supported_in_api:true,
    // Use the standard streaming Responses protocol on this HTTP gateway.
    use_responses_lite:false,
  }));
  const deepseek = desktopDeepSeekCatalog(catalog,targets).models;
  const mimo = desktopMimoCatalog(catalog,targets);
  const other = [...deepseek, ...mimo.models].map(m => ensureDesktopModelDefaults(m));
  const models = [...gpt.slice(0,1), ...other, ...gpt.slice(1)]
    .map((m,i) => ({ ...m, priority: i+1 }));
  return {
    models,
    check(header) {
      const value = Buffer.from(typeof header==='string' ? header : '');
      return value.length===expected.length && timingSafeEqual(value,expected);
    },
    candidates(slug) {
      if (visible.has(slug)) return [official];
      if (deepseek.some(m=>m.slug===slug)) return desktopDeepSeekTargets(targets,slug);
      if (mimo.routes.has(slug)) return [...mimo.routes.get(slug)];
      return [];
    },
  };
}
