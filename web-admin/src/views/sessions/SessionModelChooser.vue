<template>
  <el-dialog
    :model-value="modelValue"
    class="monitor-dialog session-model-picker"
    title="选择本会话的路由模型"
    width="min(620px, 92vw)"
    :lock-scroll="false"
    :close-on-click-modal="false"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="scope-line">
      <strong>#{{ row?.id?.slice(-6).toUpperCase() }}</strong>
      <span>{{ row?.name || '当前会话' }}</span>
      <span>仅此会话 · 下次请求生效</span>
    </div>
    <div v-if="!models.length" class="empty-models">模型目录暂无可用厂商模型，请先在模型管理中添加。</div>
    <div v-else class="model-groups" role="radiogroup" aria-label="厂商模型">
      <section v-for="group in grouped" :key="group.key" class="model-group">
        <h4>{{ group.label }}</h4>
        <button
          v-for="model in group.models"
          :key="model.slug"
          type="button"
          class="model-option"
          :aria-pressed="selected === model.slug"
          :disabled="offline || saving"
          @click="selected = model.slug"
        >
          <span class="model-mark"><i></i></span>
          <span class="model-copy">
            <b>{{ model.displayName || model.slug }}</b>
            <small>{{ model.slug }}</small>
          </span>
          <el-icon class="check"><CircleCheckFilled v-if="selected === model.slug"/><CircleCheck v-else/></el-icon>
        </button>
      </section>
    </div>
    <p class="explain">当前回复不中断。选择后，下一轮发送会按这里的厂商模型路由，模型新增或修改不需要重启 Codex。</p>
    <p v-if="error" class="warn" role="alert">{{ error }}</p>
    <template #footer>
      <el-button text :disabled="!selected || saving" @click="openModelManagement">打开模型管理</el-button>
      <el-button :disabled="saving" @click="emit('update:modelValue', false)">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!canSave" @click="save">保存模型</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { CircleCheck, CircleCheckFilled } from '@element-plus/icons-vue';
import request from '../../api/request.js';

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  row: { type: Object, default: null },
  models: { type: Array, default: () => [] },
  preferred: { type: String, default: '' },
  offline: Boolean,
});
const emit = defineEmits(['update:modelValue', 'saved']);
const router = useRouter();
const selected = ref('');
const expected = ref('');
const saving = ref(false);
const error = ref('');

const models = computed(() => (props.models || []).filter(item => item?.slug && item.slug !== 'router'));
const vendorOf = model => {
  const value = String(model?.vendor || model?.channel || model?.slug || '').toLowerCase();
  if (value.includes('deepseek')) return 'DeepSeek';
  if (value.includes('mimo') || value.includes('xiaomi')) return 'MiMo';
  if (value.includes('qwen') || value.includes('bailian') || value.includes('dashscope')) return '通义千问';
  if (value.includes('glm') || value.includes('zhipu')) return '智谱';
  if (value.includes('claude') || value.includes('anthropic')) return 'Claude';
  if (value.includes('gemini') || value.includes('google')) return 'Gemini';
  return model?.vendor || model?.channel || '其他厂商';
};
const grouped = computed(() => {
  const map = new Map();
  for (const model of models.value) {
    const label = vendorOf(model);
    if (!map.has(label)) map.set(label, []);
    map.get(label).push(model);
  }
  return [...map.entries()].map(([label, group]) => ({ key: label, label, models: group }));
});
const canSave = computed(() => !props.offline && !saving.value && !!selected.value && selected.value !== expected.value);
function openModelManagement() {
  if (!selected.value) return;
  emit('update:modelValue', false);
  router.push({ path: '/models', query: { model: selected.value } });
}

watch(() => [props.modelValue, props.row?.id, props.row?.routeModel, props.preferred, props.models], () => {
  if (!props.modelValue) return;
  expected.value = props.row?.routeModel || '';
  selected.value = models.value.some(model => model.slug === props.preferred)
    ? props.preferred
    : models.value.some(model => model.slug === expected.value)
      ? expected.value
    : models.value[0]?.slug || '';
  error.value = '';
}, { deep: true, immediate: true });

async function save() {
  if (!canSave.value) return;
  saving.value = true;
  error.value = '';
  try {
    const response = await request.post('/session-model', {
      session: props.row.id,
      model: selected.value,
      expected: expected.value,
    }, { headers: { 'X-Router-Monitor': '1' }, skipGlobalError: true, timeout: 5000 });
    if (!response?.ok || response.model !== selected.value) throw Error('not-saved');
    emit('saved', selected.value);
    emit('update:modelValue', false);
  } catch (err) {
    error.value = err.response?.data?.error?.message || '未确认保存结果，请刷新检查。';
  } finally {
    saving.value = false;
  }
}
</script>

<style scoped>
.scope-line { display:flex; align-items:center; gap:12px; color:var(--sub); font-size:13px; margin:0 0 16px; }
.scope-line strong { font:13px var(--mono); color:var(--ink); }
.scope-line span:last-child { margin-left:auto; color:var(--ice); }
.model-groups { display:grid; gap:16px; max-height:48vh; overflow:auto; padding:2px; }
.model-group { display:grid; gap:7px; }
.model-group h4 { color:var(--ice); font-size:13px; font-weight:600; margin:0; }
.model-option { width:100%; display:flex; align-items:center; gap:11px; min-height:56px; padding:9px 12px; text-align:left; color:var(--sub); background:#102826; border:1px solid #294641; border-radius:9px; transition:background .15s,border-color .15s; }
.model-option:hover:not(:disabled) { border-color:#578b80; background:#163631; }
.model-option[aria-pressed="true"] { border-color:#5fceaf; background:#153e36; color:var(--ice); }
.model-option:disabled { opacity:.6; cursor:default; }
.model-mark { display:flex; align-items:center; justify-content:center; width:28px; height:28px; border-radius:8px; background:#8be5d00f; flex:none; }
.model-mark i { width:8px; height:8px; border-radius:50%; background:currentColor; box-shadow:0 0 9px currentColor; }
.model-copy { display:flex; flex-direction:column; gap:3px; min-width:0; flex:1; }
.model-copy b { color:var(--ink); font-size:13px; font-weight:550; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.model-copy small { color:var(--sub); font:11px var(--mono); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.check { flex:none; font-size:18px; }
.explain,.warn,.empty-models { margin-top:14px; font-size:13px; line-height:1.6; color:var(--sub); }
.warn { color:var(--warning-text); }
</style>
