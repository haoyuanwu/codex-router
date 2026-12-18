<template>
  <button type="button" class="picker" :class="{ preferred:!!row.preferredNode }"
    :disabled="offline" :title="buttonTitle" aria-label="选择本会话的 GPT 账号" aria-haspopup="dialog" @click="open">
    <el-icon><User/></el-icon>
    <span>{{ row.preferredNode ? '首选 '+shortCode(row.preferredNode) : '账号 · 自动' }}</span>
    <el-icon class="caret"><ArrowDown/></el-icon>
  </button>
  <el-dialog v-model="visible" class="monitor-dialog session-picker" title="选择 GPT 订阅账号"
    width="min(510px,90vw)" :lock-scroll="false" :close-on-click-modal="false"
    :close-on-press-escape="!saving" :show-close="!saving" @closed="error=''">
    <div class="scope-line">
      <strong>#{{ session.slice(-6).toUpperCase() }}</strong><span>{{ pretty(model) }}</span>
      <span>仅此会话</span>
    </div>
    <div class="choices" role="group" aria-label="本会话首选账号">
      <button type="button" class="option" :aria-pressed="choice===''" :disabled="saving"
        @click="choose('')">
        <el-icon class="symbol"><Switch/></el-icon>
        <span><b>自动分配</b><small>按账号优先级和可用额度选择</small></span>
        <el-icon class="check"><CircleCheckFilled v-if="choice===''"/><CircleCheck v-else/></el-icon>
      </button>
      <button v-for="n in accounts" :key="n.code" type="button" class="option"
        :aria-pressed="choice===n.code" :disabled="saving || !!n.unavailable" @click="choose(n.code)">
        <el-icon class="symbol"><User/></el-icon>
        <span>
          <b><span class="identity" :title="labelFor(n)">{{ labelFor(n) }}</span><em v-if="!hidden">{{ shortCode(n.code) }}</em></b>
          <small v-if="n.unavailable" class="warn">{{ n.unavailable }}</small>
          <small v-else>5 小时余 {{ percent(n.quota?.short) }}　周余 {{ percent(n.quota?.week) }}</small>
        </span>
        <span v-if="actual===n.code" class="actual">{{ row.request?.status==='running'?'正在使用':'最近使用' }}</span>
        <el-icon class="check"><CircleCheckFilled v-if="choice===n.code"/><CircleCheck v-else/></el-icon>
      </button>
      <span v-if="expected==='removed'" class="warn">原首选账号已移除，当前由订阅池自动分配。</span>
      <span v-else-if="!accounts.length" class="warn">暂无已授权的 ChatGPT 账号。</span>
    </div>
    <p class="explain">下次 GPT 请求生效。首选账号不可用时，自动换到支持同一模型的账号。额度恢复后优先使用首选账号。</p>
    <p v-if="warning" class="warn" role="alert">{{ warning }}</p>
    <template #footer>
      <el-button :disabled="saving" @click="visible=false">取消</el-button>
      <el-button type="primary" :loading="saving" :disabled="!canSave" @click="save">{{ choice ? '设为首选' : '恢复自动分配' }}</el-button>
    </template>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue';
import { ElMessage } from 'element-plus';
import request from '../../api/request.js';
import { chosen, pretty } from './useSessionMonitor.js';
import { percent, stateName } from './useRouteGraph.js';

const props=defineProps({
  row:{type:Object,required:true}, nodes:{type:Array,required:true}, hidden:Boolean, offline:Boolean,
});
const emit=defineEmits(['pin','refresh']);
const visible=ref(false), saving=ref(false), error=ref('');
const choice=ref(''), expected=ref(''), session=ref(''), model=ref('');
const shortCode=code=>code==='removed'?'已移除':'#'+code.slice(-4).toUpperCase();
const labelFor=n=>props.hidden ? '节点 '+shortCode(n.code) : n.label;
const actual=computed(()=>props.row.request?.sent ? props.row.request.node : '');
const accounts=computed(()=>props.nodes.filter(n=>n.kind==='chatgpt').map(n=>({
  ...n, unavailable:n.status!=='ready' ? stateName[n.status] || '暂不可用'
    : !n.models?.includes(model.value) ? '不支持此模型' : '',
})));
const buttonTitle=computed(()=>props.offline?'请先恢复实时同步':'仅更改此会话后续 GPT 请求的首选账号');
const stale=computed(()=>props.row.id!==session.value || chosen(props.row)!==model.value
  || (props.row.preferredNode || '')!==expected.value);
const warning=computed(()=>props.offline?'请先恢复实时同步。':stale.value?'会话、模型或偏好已变化，请关闭后重选。':error.value);
const canSave=computed(()=>!props.offline && !stale.value && choice.value!==expected.value
  && (!choice.value || accounts.value.some(n=>n.code===choice.value && !n.unavailable)));
function open(){
  session.value=props.row.id;
  model.value=chosen(props.row);
  expected.value=choice.value=props.row.preferredNode || '';
  error.value='';
  emit('pin',session.value);
  visible.value=true;
}
function choose(code){choice.value=code;error.value='';}
async function save(){
  if(!canSave.value || saving.value) return;
  saving.value=true;
  try {
    const response=await request.post('/session-account',{
      session:session.value, model:model.value, expected:expected.value, node:choice.value,
    },{headers:{'X-Router-Monitor':'1'},skipGlobalError:true,timeout:5000});
    if(!response?.ok || response.node!==choice.value) throw Error('not-saved');
    visible.value=false;
    ElMessage.success(choice.value?'首选账号已保存，下次 GPT 请求生效':'本会话已恢复自动分配');
  } catch (err) {
    error.value=err.response?.data?.error?.message || '未确认保存结果，请刷新检查。';
  } finally {
    saving.value=false;
    emit('refresh');
  }
}
</script>

<style scoped>
.picker,.option,.scope-line,.option b { display:flex; align-items:center; }
.picker { flex:none; gap:7px; min-height:33px; padding:0 11px; border-radius:7px; color:var(--ice);
  border:1px solid #345d54; background:#163a33; font-size:13px; font-weight:500; }
.picker.preferred { color:#d4c9ff; background:#2b293f; border-color:#564e77; }
.picker:hover:not(:disabled) { border-color:currentColor; }
.picker:disabled { opacity:.6; }
.picker .caret { font-size:12px; }
.scope-line { color:var(--sub); font-size:13px; gap:12px; margin:0 0 16px; }
.scope-line strong { font:13px var(--mono); color:var(--ink); }
.scope-line span:last-child { margin-left:auto; color:var(--ice); }
.choices { display:grid; gap:8px; overflow-y:auto; max-height:44vh; padding:1px; }
.option { width:100%; min-width:0; text-align:left; gap:12px; padding:13px 14px; border:1px solid #294641;
  border-radius:10px; background:#102826; color:var(--sub); transition:background .15s, border-color .15s; }
.option:hover:not(:disabled) { border-color:#578b80; background:#163631; }
.option[aria-pressed="true"] { border-color:#5fceaf; background:#153e36; color:var(--ice); }
.option:disabled { background:#0d1f1e; color:var(--sub); }
.option:disabled b { color:var(--sub); }
.option .symbol { flex:none; border-radius:50%; font-size:18px; width:34px; height:34px; background:#8be5d00f; }
.option > span:first-of-type { min-width:0; flex:1; }
.option b { color:var(--ink); font-size:14px; gap:9px; font-weight:550; line-height:1.5; }
.identity { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.option em { font:12px var(--mono); color:var(--sub); }
.option small { display:block; margin-top:3px; font-size:12px; line-height:1.45; color:#accdc6; }
.option .actual { flex:none; font-size:12px; color:var(--ice); }
.option .check { flex:none; font-size:18px; }
.explain,.warn { margin-top:14px; font-size:13px; line-height:1.65; color:var(--sub); }
.warn,.option .warn { color:var(--warning-text); }
</style>
