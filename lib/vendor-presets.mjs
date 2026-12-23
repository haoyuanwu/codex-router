// 仅作本地表单预填和密钥类型校验，不向厂商发请求。
export const MIMO_PLAN = 'xiaomi-mimo-token-plan';
export const MIMO_REGIONS = [
  { id: 'cn', label: '中国', host: 'token-plan-cn.xiaomimimo.com' },
  { id: 'sgp', label: '新加坡', host: 'token-plan-sgp.xiaomimimo.com' },
  { id: 'ams', label: '欧洲', host: 'token-plan-ams.xiaomimimo.com' },
];

export const VENDOR_PRESETS = [
  { id:'deepseek', name:'DeepSeek', host:'api.deepseek.com', prefix:'',
    models:['deepseek-flash', 'deepseek-v4-pro', 'deepseek-v4-flash'] },
  { id:'zhipu-glm', name:'智谱 GLM（Coding Plan）', host:'open.bigmodel.cn', prefix:'/api/coding/paas/v4',
    models:['glm-5.3', 'glm-5.2', 'glm-5.1', 'glm-5.1-flash'] },
  { id:'zhipu-glm-api', name:'智谱 GLM（开放平台 API）', host:'open.bigmodel.cn', prefix:'/api/paas/v4',
    models:['glm-5.3', 'glm-5.2', 'glm-5.1', 'glm-5.1-flash'] },
  { id:'bailian', name:'通义百炼', host:'token-plan.cn-beijing.maas.aliyuncs.com', prefix:'/compatible-mode/v1',
    models:['qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-max', 'qwen3.7-plus', 'qwen3.6-plus', 'qwen3-coder-plus'] },
  { id:'kimi', name:'Kimi / Moonshot', host:'api.moonshot.cn', prefix:'/v1',
    models:['kimi-k2.7-code', 'kimi-k2.6', 'kimi-k3', 'kimi-for-coding'] },
  { id:'doubao', name:'豆包 / 火山方舟', host:'ark.cn-beijing.volces.com', prefix:'/api/v3',
    models:['doubao-seed-2-1-pro-260628', 'doubao-seed-2-1-plus-260628', 'doubao-seed-2-1-flash-260628'] },
  { id:'minimax', name:'MiniMax', host:'api.minimaxi.com', prefix:'/v1',
    models:['MiniMax-M3', 'MiniMax-M2.5', 'Ling-2.6-1T'] },
  { id:'hunyuan', name:'腾讯混元', host:'tokenhub.tencentmaas.com', prefix:'/v1',
    models:['hy3', 'hy3-preview'] },
  { id:'qianfan', name:'百度千帆', host:'qianfan.baidubce.com', prefix:'/v2/tokenplan/personal',
    models:['ernie-5.1', 'ernie-5.1-turbo'] },
  { id:'stepfun', name:'阶跃 StepFun', host:'api.stepfun.com', prefix:'/step_plan/v1',
    models:['step-3.7-flash', 'step-3.5-flash-2603'] },
  { id:'xiaomi-mimo', name:'小米 MiMo（按量付费）', host:'api.xiaomimimo.com', prefix:'/v1',
    models:['mimo-v2.6-pro', 'mimo-v2.6-flash'] },
  { id:MIMO_PLAN, name:'小米 MiMo（Token Plan）', host:MIMO_REGIONS[0].host, prefix:'/v1', regions:MIMO_REGIONS,
    models:['mimo-v2.6-pro', 'mimo-v2.6-flash'] },
  { id:'xai-grok', name:'xAI (Grok)', host:'api.x.ai', prefix:'/v1',
    models:['grok-4.5', 'grok-4.5-mini', 'grok-3.5'] },
  { id:'mistral', name:'Mistral', host:'api.mistral.ai', prefix:'/v1',
    models:['mistral-large-latest', 'codestral-latest', 'open-mistral-nemo'] },
  { id:'nvidia', name:'NVIDIA NIM', host:'integrate.api.nvidia.com', prefix:'/v1',
    models:['moonshotai/kimi-k2.7-code', 'deepseek-ai/deepseek-v4-pro', 'deepseek-ai/deepseek-v4-flash'] },
];

const mimoModels = new Set(VENDOR_PRESETS.find(p => p.id === MIMO_PLAN).models);
export const mimoPlanModel = slug => mimoModels.has(slug);
export const isMimoPlanHost = host => MIMO_REGIONS.some(region => region.host === host);
export const isMimoHost = host => isMimoPlanHost(host) || host === 'api.xiaomimimo.com';

export function vendorKeyIssue(target, key) {
  if (isMimoPlanHost(target?.host) && !/^t{1,2}p-\S+$/.test(key)) {
    return 'Token Plan 需要个人版 tp- 或团队版 ttp- 密钥。按量付费的 sk- 密钥请在「小米 MiMo（按量付费）」中添加。';
  }
  if (target?.host === 'api.xiaomimimo.com' && /^t{1,2}p-/.test(key)) {
    return '这是订阅密钥，请选择「小米 MiMo（Token Plan）」。';
  }
  return '';
}
