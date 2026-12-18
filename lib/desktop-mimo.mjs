import { upstreamModel } from './chat-request.mjs';
import { resolveProvider } from './provider-adapters.mjs';
import { isMimoPlanHost, mimoPlanModel } from './vendor-presets.mjs';

// The desktop menu must never fall through to the pay-as-you-go endpoint,
// another provider, or a mapping that silently changes the selected model.
export function matchesMimoPlan(target, slug) {
  if (!mimoPlanModel(slug) || !target?.name || !isMimoPlanHost(target.host)
      || (target.protocol || 'https') !== 'https' || Number(target.port ?? 443) !== 443
      || target.prefix !== '/v1' || target.useOpenAiAuth || target.subscriptionOnly
      || !(target.match instanceof RegExp) || !new RegExp(target.match.source).test(slug)) return false;
  const provider = resolveProvider(target);
  return provider.wireApi === 'chat' && provider.chatPath === '/chat/completions'
    && !['chatgpt-web','google','copilot'].includes(provider.platform)
    && upstreamModel(target, slug) === slug;
}

export function desktopMimoCatalog(catalog, targets) {
  const routes = new Map();
  const models = [];
  for (const entry of catalog.models) {
    const model = mimoPlanModel(entry.slug);
    if (!model || routes.has(entry.slug) || entry.supported_in_api === false
        || (entry.visibility && entry.visibility !== 'list')) continue;
    const candidates = targets.filter(target => matchesMimoPlan(target, entry.slug));
    if (!candidates.length) continue;
    routes.set(entry.slug, candidates);
    models.push({
      ...entry, display_name: model.displayName, description: '小米 MiMo · Token Plan',
      visibility: 'list', supported_in_api: true, input_modalities: ['text'],
      context_window: entry.context_window ?? model.contextWindow,
      supports_parallel_tool_calls: false, support_verbosity: false, use_responses_lite: false,
    });
  }
  return { models, routes };
}
