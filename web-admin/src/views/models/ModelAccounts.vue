<template>
  <section class="account-catalog" aria-label="桌面端模型账号">
    <header>
      <div class="heading">
        <h2>桌面端合并菜单</h2>
        <span class="total">{{ menu.models.length }} 个模型</span>
        <span v-if="menu.provider" class="default">新会话默认 <b>{{ providerName(menu.provider) }}</b></span>
      </div>
      <div class="actions">
        <el-input v-model="filter" :prefix-icon="Search" clearable placeholder="搜索账号或模型" aria-label="搜索账号或模型"/>
        <button class="icon-btn" :aria-label="hidden?'显示账号名称':'隐藏账号名称'" :title="hidden?'显示账号名称':'隐藏账号名称'" :aria-pressed="hidden" @click="togglePrivacy">
          <el-icon><Hide v-if="hidden"/><View v-else/></el-icon>
        </button>
        <button class="icon-btn" title="刷新模型账号" aria-label="刷新模型账号" :disabled="loading" @click="$emit('refresh')">
          <el-icon :class="{'is-loading':loading}"><RefreshRight/></el-icon>
        </button>
        <button class="fold-all" :disabled="!visible.length" @click="toggleVisible">
          <el-icon><ArrowUp v-if="allVisible"/><ArrowDown v-else/></el-icon>{{ allVisible?'全部收起':'全部展开' }}
        </button>
      </div>
    </header>
    <div class="account-list">
      <article v-for="(g,i) in visible" :key="g.code" :class="['account',g.kind,{expanded:isOpen(g.code)}]">
        <button class="account-row" :aria-expanded="isOpen(g.code)" :aria-controls="'models-for-'+g.code" @click="toggleGroup(g.code)">
          <el-icon class="caret"><ArrowRight/></el-icon>
          <span class="vendor" :title="kindName[g.kind] || '合并菜单'">
            <span class="vendor-icon"><el-icon><User v-if="g.kind==='chatgpt'"/><Key v-else-if="g.kind==='deepseek' || g.kind==='mimo'"/><Grid v-else/></el-icon></span>
            <span>{{ kindName[g.kind] || '合并菜单' }}</span>
          </span>
          <strong class="alias" :title="g.name">{{ g.name }}</strong>
          <span v-if="g.quota?.short!=null" class="quota" :title="'额度记录于 '+clock(g.quota.updated)">
            <span>5 小时剩余</span><i><em :style="{width:percent(g.quota.short)}"></em></i><b>{{ percent(g.quota.short) }}</b>
          </span>
          <span v-else-if="g.quota?.week!=null" class="quota" :title="'额度记录于 '+clock(g.quota.updated)">
            <span>周额度剩余</span><i><em :style="{width:percent(g.quota.week)}"></em></i><b>{{ percent(g.quota.week) }}</b>
          </span>
          <span v-else class="spacer"></span>
          <span :class="['health',g.status]"><i></i>{{ stateName[g.status] || '未绑定' }}</span>
          <span class="count"><b>{{ g.matches.length }}</b>{{ g.matches.length!==g.models.length?' / '+g.models.length:'' }} 个模型</span>
        </button>
        <div v-show="isOpen(g.code)" class="account-body" :id="'models-for-'+g.code">
          <div v-if="g.matches.length" class="model-list">
            <div v-for="m in g.matches" :key="m" class="model-entry" :title="m">
              <i></i><span>{{ pretty(m) }}</span>
              <el-tooltip content="复制模型 ID" placement="top" :show-after="250">
                <button :aria-label="'复制模型 ID '+m" @click="copyModel(m)"><el-icon><Check v-if="copied===m"/><CopyDocument v-else/></el-icon></button>
              </el-tooltip>
            </div>
          </div>
          <p v-else>这个账号暂时没有匹配合并菜单的模型。</p>
          <p v-if="g.until">预计 {{ new Date(g.until).toLocaleString('zh-CN',{hour12:false}) }} 恢复</p>
        </div>
      </article>
      <div v-if="!visible.length" class="no-matches">找不到匹配的账号或模型 <button @click="filter=''">清除筛选</button></div>
    </div>
  </section>
</template>

<script setup>
import { computed, ref, onBeforeUnmount, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import { pretty, clock, providerName } from '../sessions/useSessionMonitor.js';
import { kindName, stateName, percent } from '../sessions/useRouteGraph.js';
import { useStoredFlag } from '../../composables/useStoredFlag.js';
import { useDisclosure } from '../../composables/useDisclosure.js';

const props=defineProps({menu:{type:Object,required:true},loading:Boolean});
defineEmits(['refresh']);
const filter=ref(''), hidden=useStoredFlag('monitor-hide'), collapsedMatches=ref(new Set());
const query=computed(()=>filter.value.trim().toLowerCase());
const groups=computed(()=>{
  const assigned=new Set();
  const items=(props.menu.nodes||[]).map(n=>{
    const models=n.models.filter(m=>props.menu.models.includes(m));
    for(const m of models) assigned.add(m);
    return {...n,models,name:hidden.value?'节点 '+n.code.slice(-4).toUpperCase():n.label};
  });
  const other=props.menu.models.filter(m=>!assigned.has(m));
  if(other.length) items.push({code:'unassigned',name:'未关联账号',kind:'unknown',status:'unassigned',models:other});
  return items;
});
const keys=computed(()=>groups.value.map(x=>x.code));
const {expanded,toggle,toggleAll,allOpen}=useDisclosure('router-account-folds',keys);
const visible=computed(()=>groups.value.flatMap(g=>{
  const term=query.value;
  const full=!term || [g.name,kindName[g.kind]].join(' ').toLowerCase().includes(term);
  const matches=full?g.models:g.models.filter(m=>(m+' '+pretty(m)).toLowerCase().includes(term));
  return full||matches.length ? [{...g,matches}]:[];
}));
const isOpen=code=>query.value ? !collapsedMatches.value.has(code) : expanded(code);
watch(query,()=>collapsedMatches.value.clear());
const allVisible=computed(()=>query.value ? visible.value.length>0 && visible.value.every(g=>isOpen(g.code)):allOpen.value);
function toggleVisible(){
  if(!query.value) return toggleAll();
  collapsedMatches.value=new Set(allVisible.value?visible.value.map(g=>g.code):[]);
}
function toggleGroup(code){
  if(!query.value) return toggle(code);
  if(isOpen(code)) collapsedMatches.value.add(code);
  else collapsedMatches.value.delete(code);
}
function togglePrivacy(){filter.value='';hidden.value=!hidden.value;}
const copied=ref('');
let copyTimer;
async function copyModel(model){
  try {
    await navigator.clipboard.writeText(model);
    copied.value=model;
    clearTimeout(copyTimer);
    copyTimer=setTimeout(()=>{copied.value='';},1400);
    ElMessage.success('模型 ID 已复制');
  } catch { ElMessage.error('无法写入剪贴板，模型 ID 为 '+model); }
}
onBeforeUnmount(()=>clearTimeout(copyTimer));
</script>

<style scoped>
.account-catalog { container-type:inline-size; }
header,.heading,.actions,.icon-btn,.fold-all,.vendor,.vendor-icon,.health,.quota,.model-entry,.model-entry button,.no-matches {
  display:flex; align-items:center; gap:10px;
}
header { justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:16px; }
.heading { flex-wrap:wrap; gap:12px; }
h2 { font-size:20px; font-weight:620; letter-spacing:.02em; }
.total,.default { font-size:13px; color:var(--text-secondary); }
.default { border-left:1px solid var(--border-default); padding-left:12px; }
.default b { color:var(--accent-primary); font-weight:550; margin-left:4px; }
.actions { gap:4px; }
.actions .el-input { width:clamp(180px,19cqw,260px); margin-right:6px; }
.actions :deep(.el-input__wrapper) { border-radius:8px; padding:5px 12px; }
.icon-btn,.fold-all,.model-entry button { justify-content:center; flex:none; min-height:42px; min-width:42px; border-radius:8px; color:var(--text-secondary); }
.icon-btn { font-size:18px; }
.fold-all { gap:7px; padding-inline:10px; font-size:13px; color:var(--info-text); }
.actions button:hover,.model-entry button:hover { color:var(--text-primary); background:var(--bg-surface-2); }
.account-list { border:1px solid var(--border-default); background:linear-gradient(109deg,#152f2d,#102321 76%); border-radius:13px; overflow:hidden; }
.account+.account { border-top:1px solid var(--border-muted); }
.account { --kind:var(--chart-1); }
.deepseek { --kind:var(--chart-2); }
.mimo { --kind:var(--chart-3); }
.unknown { --kind:var(--text-secondary); }
.account-row { display:grid; align-items:center; gap:16px; width:100%; min-height:68px; padding:12px 22px;
  grid-template-columns:18px minmax(145px,16%) minmax(160px,1fr) minmax(170px,24%) minmax(94px,12%) 92px;
  text-align:left; font-size:14px; transition:background-color .18s; }
.account-row:focus-visible { outline-offset:-3px; }
.account-row:hover,.expanded .account-row { background:#afffe806; }
.caret { color:var(--text-secondary); transition:transform .18s; }
.expanded .caret { transform:rotate(90deg); color:var(--kind); }
.alias { font-weight:560; font-size:15px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.vendor { color:var(--text-regular); white-space:nowrap; }
.vendor-icon { flex-shrink:0; }
.vendor-icon { width:33px; height:33px; justify-content:center; border-radius:9px; font-size:17px;
  color:var(--kind); background:color-mix(in srgb,var(--kind) 11%,transparent); }
.quota,.count,.health { color:var(--text-secondary); font-size:13px; white-space:nowrap; }
.quota { gap:8px; }
.quota i,.quota em { display:block; height:5px; background:var(--border-default); border-radius:4px; }
.quota i { flex:1; max-width:96px; }
.quota em { background:var(--kind); }
.quota b { color:var(--text-regular); font-weight:520; }
.health { justify-self:center; gap:7px; }
.health.ready { color:var(--success-text); }
.health.exhausted,.health.cooldown { color:var(--warning-text); }
.health i,.model-entry i { width:6px; height:6px; border-radius:50%; background:currentColor; }
.count { justify-self:end; }
.count b { color:var(--text-primary); font-size:15px; font-weight:550; }
.account-body { padding:2px 20px 18px 56px; background:#afffe806; }
.model-list { display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:8px; }
.model-entry { padding:0 0 0 12px; min-height:44px; border:1px solid var(--border-muted); border-radius:7px; background:#0c201e; font-size:13px; }
.model-entry span { flex:1; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.model-entry i { color:var(--kind); }
.model-entry button { font-size:15px; }
.no-matches { justify-content:center; min-height:100px; color:var(--text-secondary); }
.no-matches button { color:var(--accent-primary); padding:12px; }
.account-body p { color:var(--text-secondary); font-size:13px; margin-top:10px; }
@container (max-width:900px) {
  .account-row { grid-template-columns:16px 144px minmax(110px,1fr) 92px 90px; padding-inline:14px; gap:10px; }
  .quota,.spacer { display:none; }
  .account-body { padding-left:40px; }
}
@media(prefers-reduced-motion:reduce) { .account-row,.caret { transition:none; } }
</style>
