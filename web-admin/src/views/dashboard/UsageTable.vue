<template>
  <section class="stat-panel details">
    <header class="panel-head">
      <div class="panel-title">
        <h3>{{ local?'会话明细':'模型明细' }}</h3>
        <small>{{ sorted.length }} {{ local?'个会话':'个模型' }}</small>
      </div>
      <div class="table-actions">
        <el-input v-if="local" v-model="search" size="small" clearable :prefix-icon="Search" placeholder="搜索会话或模型" aria-label="搜索会话或模型"/>
        <button class="download" :disabled="!sorted.length" title="导出当前筛选结果" @click="download">
          <el-icon><Download/></el-icon>导出 CSV
        </button>
      </div>
    </header>
    <div class="scroll">
      <table>
        <thead>
          <tr>
            <th v-for="c in columns" :key="c.key" :aria-sort="sortKey===c.key ? descending?'descending':'ascending':undefined" :class="c.key">
              <button v-if="c.sortable" @click="sortBy(c.key)" :class="{sorted:sortKey===c.key}">
                {{ c.name }}<el-icon><Sort v-if="sortKey!==c.key"/><SortDown v-else-if="descending"/><SortUp v-else/></el-icon>
              </button>
              <span v-else>{{ c.name }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <template v-for="row in pageRows" :key="row.key">
            <tr v-if="local" class="session-summary" :class="{opened:row.key===openKey}" @click="toggle(row.key)">
              <td>
                <button class="item-title" :aria-expanded="openKey===row.key" :title="row.title" @click.stop="toggle(row.key)">
                  <el-icon><ArrowDown v-if="openKey===row.key"/><ArrowRight v-else/></el-icon>
                  <span class="clip">{{ row.title }}</span>
                </button>
              </td>
              <td class="left"><span class="clip" :title="row.model">{{ pretty(row.model) }}</span>
                <small>{{ providerName(row.provider) }}</small></td>
              <td>{{ formatted(row.turns) }}</td>
              <td class="accent">{{ formatted(row.tools) }}</td>
              <td>{{ formatted(row.completed) }}</td>
              <td>{{ row.timed?duration(row.duration):'—' }}</td>
              <td :title="lifetimeNote">{{ formatted(row.lifetimeTokens) }}</td>
            </tr>
            <tr v-if="local && openKey===row.key" class="session-extra">
              <td :colspan="columns.length">
                <div class="extra-data">
                  <div class="extra-title">{{ row.title }}</div>
                  <div class="breakdown"><span>轮次状态</span>
                    <span v-for="[key,name] of Object.entries(turnLabels)" :key="key">
                      {{ name }} <b>{{ formatted(row[key]) }}</b>
                    </span>
                  </div>
                  <div class="breakdown"><span>执行任务</span>
                    <span v-for="[key,name] of Object.entries(toolLabels)" :key="key" v-show="row.byKind[key]">
                      {{ name }} <b>{{ formatted(row.byKind[key]) }}</b>
                    </span>
                    <span v-if="!row.tools">暂无工具调用</span>
                  </div>
                  <div class="breakdown"><span>会话信息</span>
                    <span>最近发起于 <b>{{ timeOf(row.last) }}</b></span>
                    <span>可统计耗时 <b>{{ row.timed }} 轮</b></span>
                  </div>
                </div>
              </td>
            </tr>
            <tr v-if="!local" class="model-summary">
              <td>
                <button class="item-title" :title="row.model+' · 点击筛选'" @click="emit('model',row.model)">
                  <i :style="{background:'var(--chart-'+(row.color+1)+')'}"></i>
                  <span class="clip">{{ row.title }}</span>
                </button>
                <small class="clip" :title="row.route">{{ row.route }}</small>
              </td>
              <td>{{ formatted(row.calls) }}</td><td>{{ formatted(row.input) }}</td>
              <td class="minor">{{ formatted(row.cached) }}</td><td>{{ formatted(row.output) }}</td>
              <td class="minor">{{ formatted(row.reasoning) }}</td>
              <td class="accent">{{ formatted(row.tokens) }}</td>
              <td>
                <div class="weight"><i><em :style="{width:row.fraction+'%',background:'var(--chart-'+(row.color+1)+')'}"></em></i>{{ ratio(row.tokens,report.tokens) }}</div>
              </td>
            </tr>
          </template>
          <tr v-if="!sorted.length"><td class="empty" :colspan="columns.length">没有匹配的记录</td></tr>
        </tbody>
      </table>
    </div>
    <footer>
      <span>{{ local?lifetimeNote:'缓存计入输入，推理计入输出。' }}</span>
      <el-pagination v-if="sorted.length>pageSize" small layout="prev,pager,next" :page-size="pageSize" :total="sorted.length" v-model:current-page="page"/>
    </footer>
  </section>
</template>

<script setup>
import { ref, computed, watch } from 'vue';
import { Search } from '@element-plus/icons-vue';
import { pretty, formatted, duration, providerName } from '../sessions/useSessionMonitor.js';
import { toolLabels, turnLabels, ratio, modelTarget, csv } from './usage.js';

const props=defineProps({report:Object,data:Object,hidden:Boolean,bucket:String,filter:String});
const emit=defineEmits(['model']);
const local=computed(()=>props.data.scope==='sessions');
const lifetimeNote='会话累计 Token 包含所选时段以外的历史用量。';
const columns=computed(()=>(local.value?
  [['title','会话'],['model','最近模型'],['turns','轮次'],['tools','工具调用'],['completed','完成轮次'],['duration','累计耗时'],['lifetimeTokens','会话累计 Token']]
  :[['title','模型 / 提供商'],['calls','用量记录'],['input','输入'],['cached','其中缓存'],['output','输出'],['reasoning','其中推理'],['tokens','总 Token'],['fraction','用量占比']])
  .map(([key,name])=>({key,name,sortable:key!=='title' && key!=='model' && key!=='fraction'})));
const pageSize=8;
const sortKey=ref(local.value?'tools':'tokens'),descending=ref(true),openKey=ref(''),search=ref(''),page=ref(1);
const timeOf=t=>new Date(t).toLocaleString('zh-CN',{hour12:false});
const sorted=computed(()=>{
  const term=search.value.trim().toLowerCase();
  return props.report.table.map(row=>local.value ? {
    ...row, key:row.id, other:row.turns-row.completed-row.interrupted-row.failed,
    title:props.hidden || !row.name?'会话 '+row.id.slice(-6).toUpperCase():row.name,
  } : {
    ...row, key:row.model, title:pretty(row.model), route:[...new Set(row.targets.map(props.data.scope==='models'?providerName:modelTarget))].join(' / '),
    fraction:props.report.tokens?row.tokens*100/props.report.tokens:0,
  }).filter(r=>!term||[r.title,r.model,r.route,pretty(r.model),providerName(r.provider)].join(' ').toLowerCase().includes(term))
    .sort((a,b)=>{
      const aVal=a[sortKey.value], bVal=b[sortKey.value];
      if (aVal==null || bVal==null) return Number(aVal==null)-Number(bVal==null);
      return (descending.value?bVal-aVal:aVal-bVal) || b.last-a.last;
    });
});
const pageRows=computed(()=>sorted.value.slice((page.value-1)*pageSize,page.value*pageSize));
watch([search,()=>props.bucket,()=>props.filter,()=>props.data.days,sortKey,descending],()=>{page.value=1;openKey.value='';});
watch(()=>props.hidden,()=>{search.value='';});
watch(()=>sorted.value.length,len=>{page.value=Math.max(1,Math.min(page.value,Math.ceil(len/pageSize)));});
function sortBy(key){
  descending.value=sortKey.value===key?!descending.value:true;
  sortKey.value=key;
}
function toggle(key){openKey.value=key===openKey.value?'':key;}
function download(){
  const table=local.value?[
    ['会话','提供商','最近模型','轮次','已完成','失败','已中断','其他状态','工具调用',...Object.values(toolLabels),'累计耗时(毫秒)','会话累计Token(全周期)','最近发起时间'],
    ...sorted.value.map(r=>[r.title,providerName(r.provider),r.model,r.turns,r.completed,r.failed,r.interrupted,r.other,r.tools,...Object.keys(toolLabels).map(k=>r.byKind[k]||0),
      r.timed?r.duration:'',r.lifetimeTokens,timeOf(r.last)]),
  ]:[
    ['模型','提供商','用量记录','输入Token','其中缓存','输出Token','其中推理','总Token','用量占比'],
    ...sorted.value.map(r=>[r.model,r.route,r.calls,r.input,r.cached,r.output,r.reasoning,r.tokens,ratio(r.tokens,props.report.tokens)]),
  ];
  const blob=new Blob([csv(table)],{type:'text/csv;charset=utf-8'});
  const link=document.createElement('a');
  const range=props.bucket||[props.data.buckets[0].slice(0,10),props.data.buckets.at(-1).slice(0,10)].join('_');
  link.download=(local.value?'本机会话':props.data.scope==='models'?'模型用量':'历史用量')+'-'+range+'.csv';
  link.href=URL.createObjectURL(blob);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),1500);
}
</script>

<style scoped>
.details {min-width:0;}
.table-actions,.download,.item-title,.weight,footer,.breakdown,th button {display:flex;align-items:center;}
.table-actions {gap:14px;}
.table-actions .el-input {width:200px;}
.download {gap:6px;font-size:13px;color:var(--accent-primary);padding:0 4px;min-height:36px;white-space:nowrap;}
.download .el-icon {font-size:17px;}
.download:disabled {opacity:.5;}
.download:hover,.item-title:hover,th button:hover {color:var(--text-primary);}
.scroll {overflow:auto;margin-top:12px;}
table {table-layout:fixed;width:100%;min-width:826px;border-collapse:collapse;font-size:14px;line-height:1.45;}
td,th {padding:12px 10px;text-align:right;white-space:nowrap;color:var(--text-regular);border-bottom:1px solid var(--border-muted);}
th {padding:0 10px;font-size:12px;color:var(--text-secondary);font-weight:500;background:#1a3431;}
th button,th>span {height:42px;gap:4px;justify-content:flex-end;white-space:nowrap;margin-left:auto;}
th>span {display:flex;align-items:center;}
th button.sorted,.accent {color:var(--accent-primary);font-weight:600;}
th button .el-icon {font-size:13px;}
th:first-child,td:first-child,.left {text-align:left;padding-left:14px;}
th.title>span,th.model>span {justify-content:flex-start;}
th.title {width:21%;border-radius:7px 0 0 7px;}
th.model {width:17%;padding-left:14px;}
th.lifetimeTokens {width:15%;}
th.fraction {width:14%;}
th:last-child {border-radius:0 7px 7px 0;}
td.minor {color:var(--text-secondary);}
td small {display:block;font-size:12px;color:var(--text-secondary);margin-top:3px;}
.model-summary small {padding-left:16px;}
.item-title {text-align:left;gap:9px;max-width:100%;font-weight:550;}
.item-title i {flex:none;width:7px;height:7px;border-radius:50%;}
.item-title .el-icon {color:var(--text-secondary);flex:none;}
.clip {display:block;text-overflow:ellipsis;overflow:hidden;white-space:nowrap;min-width:0;}
.weight {gap:12px;justify-content:space-between;font-size:13px;}
.weight i {height:5px;border-radius:4px;background:#2b4641;flex:1;max-width:80px;}
.weight em {display:block;border-radius:4px;height:100%;}
footer {justify-content:space-between;gap:16px;color:var(--text-secondary);font-size:12px;padding-top:14px;}
.session-summary {cursor:pointer;}
.session-summary:hover td,.model-summary:hover td,.session-summary.opened td,.session-extra td {background:#b7ffe905;}
.extra-data {display:grid;gap:12px;font-size:13px;padding:4px 0;}
.extra-title {font-weight:600;white-space:normal;overflow-wrap:anywhere;}
.breakdown {gap:16px;flex-wrap:wrap;white-space:normal;}
.breakdown span {color:var(--text-secondary);}
.breakdown b {font-weight:550;color:var(--text-primary);margin-left:4px;}
td.empty {text-align:center;color:var(--text-secondary);padding:28px;}
@container dashboard (max-width:1100px) {
  table {font-size:13px;}
  td,th {padding-inline:6px;}
  .weight i {display:none;}
  .weight {justify-content:end;}
  th.fraction {width:9%;}
}
</style>
