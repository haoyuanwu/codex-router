// Only this provider-specific URL uses the existing, credentialed chat channel.
// The ordinary /v1 endpoint retains the administrator's complete target policy.
const models = new Map([
  ['deepseek-flash', 'DeepSeek Flash'],
  ['deepseek-v4-pro', 'DeepSeek V4 Pro'],
]);

export function desktopDeepSeekTargets(targets, slug) {
  if (!models.has(slug)) return [];
  return targets.filter(t => t.name === 'deepseek-chat' && t.host === 'api.deepseek.com'
    && (t.protocol || 'https') === 'https' && t.wireApi === 'chat' && !t.useOpenAiAuth
    && t.match instanceof RegExp && new RegExp(t.match.source).test(slug));
}

export function desktopDeepSeekCatalog(catalog, targets) {
  return { models: catalog.models
    .filter(m => desktopDeepSeekTargets(targets, m.slug).length && !['none','hidden','hide'].includes(m.visibility))
    .map(m => ({ ...m, display_name: models.get(m.slug), supported_in_api: true, visibility: 'list',
      priority: m.slug === 'deepseek-flash' ? 1 : 2, input_modalities: ['text'] })) };
}
