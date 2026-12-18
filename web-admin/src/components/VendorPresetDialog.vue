<template>
  <el-dialog
    :model-value="modelValue"
    title="一键接入模型厂商"
    :width="isMobile ? '94%' : '820px'"
    class="custom-dialog-pro"
    :close-on-click-modal="false"
    @update:model-value="(v) => emit('update:modelValue', v)"
    @open="onOpen"
    @closed="resetState"
  >
    <div v-if="!selectedPreset" class="space-y-5">
      <el-input v-model="search" clearable :prefix-icon="Search" placeholder="搜索厂商、套餐或模型" aria-label="搜索模型厂商" />
      <el-alert v-if="listError" type="error" :closable="false" show-icon>
        <template #title>厂商列表加载失败 <el-button text @click="onOpen">重试</el-button></template>
      </el-alert>
      <el-skeleton v-else-if="loading" :rows="4" animated />
      <div v-else-if="!groupedPresets.length" class="text-center text-sm text-secondary">
        暂无匹配的厂商 <el-button v-if="search" text @click="search = ''">清空搜索</el-button>
      </div>
      <div v-for="group in groupedPresets" :key="group.category">
        <div class="text-xs font-semibold text-secondary uppercase tracking-wide mb-2">
          {{ group.label }}（{{ group.items.length }}）
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <button
            v-for="preset in group.items"
            :key="preset.id"
            type="button"
            class="vendor-card text-left"
            @click="selectPreset(preset)"
          >
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="font-semibold text-primary text-sm">{{ preset.name }}</span>
              <el-tag
                v-if="preset.existingTarget"
                :title="preset.existingTarget"
                type="success"
                size="small"
                effect="plain"
              >
                已接入 {{ preset.regions ? preset.regions.find(r => r.id === preset.region)?.label : preset.existingTarget }}
              </el-tag>
            </div>
            <div class="text-xs text-secondary font-mono mt-1 break-all">
              {{ preset.host }}{{ preset.prefix || '' }}
            </div>
            <div class="text-xs mt-1">
              <span class="text-secondary">{{ preset.planLabel }}</span>
              <span class="text-secondary mx-1">·</span>
              <span class="text-secondary">{{ preset.modelCount }} 个默认模型</span>
            </div>
          </button>
        </div>
      </div>
      <div class="text-xs text-secondary leading-relaxed">
        选择厂商后填写对应密钥。Claude 和 Gemini 的订阅账号请在「订阅账号」页授权。
      </div>
    </div>

    <!-- 选中厂商：详情 + 填 key -->
    <template v-else>
      <el-page-header :content="selectedPreset.name" class="mb-3" @back="resetState">
        <template #title>
          <span class="text-xs text-secondary">返回厂商列表</span>
        </template>
      </el-page-header>

      <div v-if="isPlan" class="region-row">
        <span class="text-sm font-semibold text-primary">服务区域</span>
        <el-radio-group :model-value="selectedPreset.region" :disabled="activating" aria-label="服务区域" @change="selectRegion">
          <el-radio-button v-for="region in selectedPreset.regions" :key="region.id" :value="region.id">
            {{ region.label }}{{ region.existingTarget ? ' · 已接入' : '' }}
          </el-radio-button>
        </el-radio-group>
        <span class="text-xs text-secondary">按小米套餐管理页显示的区域选择</span>
      </div>
      <el-descriptions :column="isMobile ? 1 : 2" size="small" border class="mb-3">
        <el-descriptions-item label="接入地址">
          <span class="font-mono text-xs">{{ selectedPreset.protocol }}://{{ selectedPreset.host }}{{ selectedPreset.prefix || '' }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="套餐 / 额度">
          {{ selectedPreset.planLabel }}
        </el-descriptions-item>
        <el-descriptions-item label="额度重置周期">
          <el-tag size="small" :type="quotaWindowTagType(selectedPreset.quotaWindow)" effect="plain">
            {{ quotaWindowLabel(selectedPreset.quotaWindow) }}
          </el-tag>
        </el-descriptions-item>
        <el-descriptions-item label="接口格式">
          <el-tag size="small" effect="plain">{{ selectedPreset.wireApi === 'chat' ? 'chat（OpenAI 通用格式）' : 'responses' }}</el-tag>
        </el-descriptions-item>
        <el-descriptions-item v-if="!isPlan" label="默认匹配正则">
          <span class="font-mono text-xs">{{ selectedPreset.defaultMatch }}</span>
        </el-descriptions-item>
        <el-descriptions-item label="默认模型" :span="isMobile ? 1 : 2">
          <span v-for="m in selectedPreset.models.slice(0, 6)" :key="m.slug" class="inline-block mr-2 mb-1">
            <el-tag size="small" type="info" effect="plain" class="font-mono">{{ m.slug }}</el-tag>
          </span>
          <span v-if="selectedPreset.models.length > 6" class="text-xs text-secondary">
            +{{ selectedPreset.models.length - 6 }} 个
          </span>
        </el-descriptions-item>
        <el-descriptions-item label="官方页面" :span="isMobile ? 1 : 2">
          <div class="flex items-center gap-2 flex-wrap">
            <el-link
              v-if="selectedPreset.billingUrl"
              type="primary"
              :href="selectedPreset.billingUrl"
              target="_blank"
              rel="noopener noreferrer"
            >{{ isPlan ? '套餐与续费' : '充值 / 续费' }}</el-link>
            <el-link
              v-if="selectedPreset.apiKeyUrl"
              type="primary"
              :href="selectedPreset.apiKeyUrl"
              target="_blank"
              rel="noopener noreferrer"
            >{{ isPlan ? '管理套餐密钥' : '获取 API Key' }}</el-link>
            <el-link
              v-if="selectedPreset.websiteUrl && selectedPreset.websiteUrl !== selectedPreset.billingUrl"
              :href="selectedPreset.websiteUrl"
              target="_blank"
              rel="noopener noreferrer"
            >官网</el-link>
          </div>
        </el-descriptions-item>
      </el-descriptions>

      <el-alert
        :type="selectedPreset.existingTarget ? 'success' : 'info'"
        :closable="false"
        class="mb-3"
      >
        <template #title>
          <template v-if="reusePlan">已接入 {{ selectedPreset.existingTarget }}，无需重复填写密钥。追加密钥会保留模型和代理设置。</template>
          <template v-else-if="isPlan">使用 Token Plan 订阅额度。按量付费的 sk- 密钥请在「小米 MiMo（按量付费）」中添加。</template>
          <template v-else-if="selectedPreset.existingTarget">沿用通道 {{ selectedPreset.existingTarget }}，追加新密钥。</template>
          <template v-else>将创建通道并按所选设置写入模型目录。</template>
        </template>
      </el-alert>

      <div v-if="reusePlan && !addingKeys" class="dialog-actions">
        <el-button @click="addingKeys = true"><el-icon class="mr-1"><Plus /></el-icon>追加密钥</el-button>
        <el-button type="primary" @click="emit('update:modelValue', false)">完成</el-button>
      </div>
      <template v-else>
        <div class="text-sm font-semibold text-primary mb-2">{{ reusePlan ? '追加密钥' : 'API 密钥' }}</div>
        <div v-for="(item, index) in keyRows" :key="index" class="key-row">
          <el-radio-group v-model="item.kind" size="small" class="shrink-0" @change="item.key = ''; activateError = null">
            <el-radio-button value="plaintext">Key</el-radio-button>
            <el-radio-button value="env_ref">环境变量</el-radio-button>
          </el-radio-group>
          <el-input
            v-model="item.key"
            :type="item.kind === 'plaintext' ? 'password' : 'text'"
            :show-password="item.kind === 'plaintext'"
            :placeholder="item.kind === 'plaintext' ? (selectedPreset.keyHint || '输入厂商 API Key') : '输入环境变量名'"
            autocomplete="off"
            class="flex-1 min-w-[13rem] font-mono"
          />
          <el-input v-model="item.label" placeholder="备注" class="w-28 max-w-full" maxlength="40" />
          <el-input-number v-model="item.priority" :min="0" :max="99" size="small" controls-position="right" class="w-24" />
          <el-button size="small" type="danger" plain :disabled="keyRows.length <= 1" @click="keyRows.splice(index, 1)">
            删除
          </el-button>
        </div>
        <el-button size="small" plain class="mt-2" @click="addKeyRow">
          <el-icon class="mr-1"><Plus /></el-icon>
          再加一把
        </el-button>

        <div v-if="!isPlan" class="mt-4">
          <div class="flex flex-col gap-1">
            <el-checkbox v-model="addCatalog" class="text-xs">按下方模型清单写入目录（可自由编辑）</el-checkbox>
            <el-checkbox v-model="fetchModels" :disabled="!addCatalog" class="text-xs">
              接入时从厂商拉取模型，失败时使用下方清单
            </el-checkbox>
          </div>
        </div>

        <div v-if="isPlan && !reusePlan" class="mt-3">
          <el-checkbox-group v-model="extraModels" aria-label="可选模型">
            <el-checkbox v-for="model in selectedPreset.optionalModels" :key="model.slug" :value="model.slug">
              同时添加 {{ model.displayName }}（仅限 {{ model.requires }} 套餐）
            </el-checkbox>
          </el-checkbox-group>
        </div>
        <div v-if="!reusePlan" class="mt-3">
          <div class="text-sm font-semibold text-primary mb-2">代理设置</div>
          <ProxyConfigEditor v-model="proxy" :allow-global="true" />
        </div>

        <!-- 模型清单：预填预设默认模型，可自由增删改（slug=上游码 做名字映射） -->
        <div v-if="!isPlan && addCatalog" class="mt-3">
          <div class="text-sm font-semibold text-primary mb-2">模型清单（每行一个，可自由增删改）</div>
          <el-input
            v-model="modelsText"
            type="textarea"
            :rows="6"
            class="font-mono"
            placeholder="每行一个模型标识；需要对外用别名时写 slug=厂商真实模型码"
          />
          <div class="text-xs text-secondary mt-1">
            勾选「按下方模型清单写入目录」时按这里的清单接入，不勾选则不动目录；
            写法 slug=真实模型码 表示对外用左边名字、对厂商用右边名字（自动映射）
          </div>
        </div>

        <!-- 接入失败就地显示具体原因（不只靠全局 toast），env_ref 场景附操作指引 -->
        <el-alert v-if="activateError" type="error" show-icon :closable="false" class="mt-3">
          <template #title>接入失败：{{ activateError.message || '请求未完成，请重试' }}</template>
          <template #default>
            <template v-if="activateError.code === 'env_ref_missing'">
              你选了「环境变量」模式：请先在系统里设置该环境变量（Windows 可用 setx 或系统设置；macOS 可用 launchctl setenv（注意：注销/重启 macOS 后会失效）或写入 ~/.zshrc），
              或者改用直接粘贴 Key 的方式接入，二者效果相同。
            </template>
            <template v-else-if="activateError.code === 'revision_conflict'">
              配置刚被其他页面修改过：关闭本窗口重新打开即可。
            </template>
          </template>
        </el-alert>
        <div class="dialog-actions">
          <el-button :disabled="activating" @click="reusePlan ? selectPreset(selectedPreset) : resetState()">返回</el-button>
          <el-button type="primary" :loading="activating" @click="handleActivate">
            {{ reusePlan ? '保存新密钥' : '一键接入' }}
          </el-button>
        </div>
      </template>
    </template>
  </el-dialog>
</template>

<script setup>
import { ref, computed } from 'vue';
import { ElMessage } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import { getVendorPresets, activateVendorPreset } from '../api/channelKeys.js';
import ProxyConfigEditor from './ProxyConfigEditor.vue';
import { useBreakpoint } from '../composables/useBreakpoint.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue', 'activated']);

const { isMobile } = useBreakpoint();
const presets = ref([]);
const search = ref('');
const loading = ref(false);
const listError = ref(false);
const selectedPreset = ref(null);
const isPlan = computed(() => selectedPreset.value?.id === 'xiaomi-mimo-token-plan');
const reusePlan = computed(() => isPlan.value && !!selectedPreset.value.existingTarget);
const addingKeys = ref(false);
const extraModels = ref([]);
const keyRows = ref([]);
const addCatalog = ref(true);
const fetchModels = ref(false);
const activating = ref(false);
const activateError = ref(null);
const modelsText = ref('');
const proxy = ref({ mode: 'direct', url: '' });

// 选中厂商时预填预设默认模型清单（每行 slug；预设自带上游码的一并预填映射）
function fillModelsText(preset) {
  const lines = (preset?.models || []).map((m) => (m.upstream && m.upstream !== m.slug ? `${m.slug}=${m.upstream}` : m.slug));
  modelsText.value = lines.join('\n');
}

function parseModelsText(text) {
  const models = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const eq = line.indexOf('=');
    if (eq > 0) {
      const slug = line.slice(0, eq).trim();
      const upstream = line.slice(eq + 1).trim();
      if (slug) models.push({ slug, upstream });
    } else {
      models.push({ slug: line, upstream: '' });
    }
  }
  return models;
}

const groupedPresets = computed(() => {
  const categories = ['cn_official', 'official', 'aggregator'];
  const labels = { cn_official: '国内官方', official: '国外官方', aggregator: '聚合网关' };
  const query = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = presets.value.filter(p => {
    const terms = [p.id, p.name, p.planLabel, p.host, p.existingTarget, ...p.models.map(m => m.slug)].join(' ').toLowerCase();
    return query.every(term => terms.includes(term));
  });
  return categories.map((category) => ({
    category,
    label: labels[category] || category,
    items: matches.filter((p) => p.category === category),
  })).filter((group) => group.items.length > 0);
});

// 额度重置周期标签（对齐需求 4 的额度可视化：5 小时窗口 / 周额度 / 月度额度 / 按量）
function quotaWindowLabel(window) {
  return { '5h': '5 小时窗口', weekly: '周额度', monthly: '月度额度', plan: '以订阅套餐为准', usage: '按量计费', paygo: '按量计费' }[window] || '无固定周期';
}
function quotaWindowTagType(window) {
  return window === '5h' || window === 'weekly' || window === 'monthly' ? 'warning' : 'info';
}

function addKeyRow() {
  keyRows.value.push({ kind: 'plaintext', key: '', label: '', priority: 0 });
}

// 点进厂商详情：预填可编辑的模型清单
function selectPreset(preset) {
  resetState();
  selectedPreset.value = { ...preset };
  addCatalog.value = !reusePlan.value;
  fillModelsText(preset);
  // 国外官方厂商默认走全局代理（否则直连不可达）；国内厂商默认直连
  proxy.value = preset.category === 'official'
    ? { mode: 'global', url: '' }
    : { mode: 'direct', url: '' };
  activateError.value = null;
}

function selectRegion(id) {
  const region = selectedPreset.value.regions.find(item => item.id === id);
  if (!region) return;
  selectPreset({ ...selectedPreset.value, region: id, host: region.host, existingTarget: region.existingTarget });
}

async function onOpen() {
  resetState();
  presets.value = [];
  search.value = '';
  listError.value = false;
  loading.value = true;
  try {
    const res = await getVendorPresets({ skipGlobalError: true });
    presets.value = Array.isArray(res?.presets) ? res.presets : [];
  } catch {
    listError.value = true;
  } finally {
    loading.value = false;
  }
}

async function handleActivate() {
  const keys = keyRows.value
    .map((row) => ({
      kind: row.kind,
      key: row.key?.trim() || '',
      label: row.label?.trim() || '',
      priority: Number(row.priority) || 0,
    }))
    .filter((row) => row.key);
  if (keys.length === 0) {
    ElMessage.warning('至少填一把 key（明文或环境变量名）');
    return;
  }
  activating.value = true;
  activateError.value = null;
  try {
    const customModels = addCatalog.value ? parseModelsText(modelsText.value) : null;
    if (isPlan.value && customModels) {
      for (const slug of extraModels.value) customModels.push({ slug });
    }
    if (customModels && customModels.length === 0) {
      ElMessage.warning('模型清单为空：请至少填写一个模型，或取消「按下方模型清单写入目录」');
      return;
    }
    const res = await activateVendorPreset({
      vendorId: selectedPreset.value.id,
      ...(isPlan.value ? { region: selectedPreset.value.region, existingTarget: selectedPreset.value.existingTarget } : {}),
      keys,
      addCatalog: addCatalog.value,
      fetchModels: !isPlan.value && addCatalog.value && fetchModels.value,
      models: customModels || undefined,
      proxy: reusePlan.value ? undefined : {
        viaProxy: proxy.value.mode === 'global',
        proxyUrl: proxy.value.mode === 'custom' ? (proxy.value.url || null) : null,
      },
    });
    const summary = [
      res.changes?.join('；'),
      addCatalog.value && (res.fetchedModels !== undefined
        ? `拉取 ${res.fetchedModels} 个真实模型${res.fetchWarning ? `（${res.fetchWarning}，已回退预设）` : ''}`
        : (res.addedModels > 0 ? `新增 ${res.addedModels} 个模型` : '已保留现有模型')),
      `已添加 ${res.keyCount} 把密钥`,
      res.restartRequired ? '重启路由后生效' : '已生效',
    ].filter(Boolean).join('，');
    ElMessage.success(summary);
    emit('activated', res.target);
    emit('update:modelValue', false);
  } catch (err) {
    // 就地显示具体失败原因（后端 error payload），不再只弹全局 toast
    activateError.value = {
      code: err?.response?.data?.error?.code || '',
      message: err?.response?.data?.error?.message || err?.message || '',
    };
  } finally {
    activating.value = false;
  }
}

function resetState() {
  selectedPreset.value = null;
  addingKeys.value = false;
  extraModels.value = [];
  keyRows.value = [{ kind: 'plaintext', key: '', label: '', priority: 0 }];
  addCatalog.value = true;
  fetchModels.value = false;
  activateError.value = null;
  modelsText.value = '';
  proxy.value = { mode: 'direct', url: '' };
}
</script>

<style scoped>
.vendor-card {
  border: 1px solid var(--border-muted);
  border-radius: 10px;
  padding: 0.65rem 0.85rem;
  transition: border-color 0.15s, background-color 0.15s;
}
.vendor-card:hover, .vendor-card:focus-visible {
  border-color: var(--el-color-primary);
  background: var(--surface-2, rgba(127, 127, 127, 0.06));
}
.region-row, .dialog-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
.region-row { margin: 18px 0 14px; }
.dialog-actions { justify-content: flex-end; margin-top: 18px; }
.dialog-actions :deep(.el-button + .el-button) { margin-left: 0; }
.key-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
</style>
