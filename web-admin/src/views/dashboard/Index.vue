<template>
  <div class="dashboard-page console-page">
    <header class="usage-toolbar">
      <div class="source-tabs" role="group" aria-label="统计来源">
        <button v-for="s of sources" :key="s.key" :aria-pressed="scope===s.key" @click="changeScope(s.key)">
          <el-icon><component :is="s.icon"/></el-icon>{{ s.name }}
        </button>
      </div>
      <div class="controls">
        <el-select v-model="filter" :disabled="!report?.options.length" class="report-filter" :aria-label="local?'按提供商筛选':'按模型筛选'"
          :placeholder="local?'全部提供商':'全部模型'" clearable filterable @change="bucket=''">
          <el-option :label="local?'全部提供商':'全部模型'" value=""/>
          <el-option v-for="key in report?.options||[]" :key="key" :value="key" :label="local?providerName(key):pretty(key)"/>
        </el-select>
        <div class="segmented" role="group" aria-label="统计周期">
          <button v-for="period of periods" :key="period" :aria-pressed="period===days" @click="changeDays(period)">
            {{ period===1?'今天':'近 '+period+' 天' }}
          </button>
        </div>
        <div class="quick">
          <button :title="privacyLabel" :aria-label="privacyLabel" :aria-pressed="hidden" @click="hidden=!hidden">
            <el-icon><Hide v-if="hidden"/><View v-else/></el-icon>
          </button>
          <button title="刷新统计数据" aria-label="刷新统计数据" :disabled="loading" @click="reload">
            <el-icon :class="{'is-loading':loading}"><RefreshRight/></el-icon>
          </button>
          <button title="统计口径" aria-label="统计口径" @click="guide=true"><el-icon><QuestionFilled/></el-icon></button>
        </div>
      </div>
    </header>

    <div class="data-stamp">
      <span>{{ local?'按轮次开始时间统计未归档的用户会话':scope==='models'?'按本机记录时间汇总能归属到模型的用量':'仅显示旧版数据库中的历史用量' }}</span>
      <button v-if="bucket" class="bucket-tag" @click="bucket=''">{{ longBucket(bucket) }} <el-icon><Close/></el-icon></button>
      <span v-if="data" class="last-sync" :class="{stale:failed}" role="status">
        <i></i>{{ failed?'更新失败，上次同步':'更新于' }} {{ clock(data.at) }}
      </span>
    </div>
    <AsyncContainer :loading="!data && loading" :error="!data && failed" :empty="!!data && !data.rows.length"
      :error-text="local?'本机会话索引暂不可用':'用量记录暂不可用'" :min-height="360"
      :empty-text="local?'所选时段没有会话轮次':'所选时段没有可核对的用量记录'" @retry="reload">
      <template #empty-action>
        <el-button v-if="days<90" text type="primary" @click="changeDays(90)">查看近 90 天</el-button>
      </template>
      <div v-if="data && report" class="report-stack">
        <section class="metric-strip" aria-label="用量汇总">
          <div v-for="(item,i) in metrics" :key="item.label" class="stat-card" :style="{'--highlight':'var(--chart-'+[1,2,4,3][i]+')'}">
            <div class="stat-head"><el-icon><component :is="item.icon"/></el-icon>{{ item.label }}</div>
            <strong :class="{long:item.value.length>9}" :title="item.title||item.value">{{ item.value }}</strong>
            <span>{{ item.note }}</span>
          </div>
        </section>
        <UsageCharts :data="data" :filter="filter" :bucket="bucket" :report="report" :metric="metric"
          @bucket="bucket=$event" @model="setModel" @metric="metric=$event"/>
        <UsageTable :key="scope" :data="data" :report="report" :filter="filter" :bucket="bucket" :hidden="hidden" @model="setModel"/>
      </div>
    </AsyncContainer>
    <p v-if="data?.estimates" class="exclusions">该周期另有 {{ formatted(data.estimates) }} 条估算记录，未计入以上用量。</p>
    <p v-if="scope==='models' && (data?.partial || data?.missing)" class="exclusions">
      部分会话记录缺失或计数不连续，仅汇总可核实的用量。实际计费以厂商账单为准。
    </p>
    <el-dialog v-model="guide" title="统计口径" width="min(560px,90vw)" :lock-scroll="false">
      <dl class="explain">
        <dt>模型用量</dt>
        <dd>根据 Codex 保存的模型和 Token 记录，统计未归档用户会话中的用量。重复快照、无法确认所属轮次的用量和旧版会话不计入。记录条数不代表厂商请求次数。</dd>
        <dt>本机会话</dt>
        <dd>按轮次开始时间选择未归档的用户会话。一个会话在所选时段只计一次。工具调用包括命令、文件修改、MCP、联网搜索和图像等。累计耗时相加的是有耗时记录的轮次，并行执行的时间会分别计入。</dd>
        <dd>最近模型来自会话索引。累计 Token 包含所选时段以外的历史用量，不能再与模型用量相加。导出沿用当前筛选和隐私设置。</dd>
        <dt>历史用量</dt>
        <dd>直接读取旧版用量库，排除估算记录。模型和历史两项统计各自独立，不合并计算。</dd>
      </dl>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, onMounted, onBeforeUnmount } from 'vue';
import { getUsageStats } from '../../api/dashboard.js';
import { useStoredFlag } from '../../composables/useStoredFlag.js';
import AsyncContainer from '../../components/AsyncContainer.vue';
import { clock, formatted, pretty, providerName, duration } from '../sessions/useSessionMonitor.js';
import UsageCharts from './UsageCharts.vue';
import UsageTable from './UsageTable.vue';
import { elapsed, ratio, summarize, longBucket } from './usage.js';
import './dashboard.css';

const sources=[
  {key:'models',icon:'DataAnalysis',name:'模型用量'},
  {key:'sessions',icon:'Monitor',name:'本机会话'},
  {key:'router',icon:'Clock',name:'历史用量'},
];
const periods=[1,7,30,90];
const data=shallowRef(null);
const scope=ref('models'),days=ref(1),metric=ref('tokens'),filter=ref(''),bucket=ref('');
const loading=ref(true),failed=ref(false),guide=ref(false),hidden=useStoredFlag('monitor-hide');
const local=computed(()=>scope.value==='sessions');
const privacyLabel=computed(()=>hidden.value?'显示会话名称':'隐藏会话名称');
const report=computed(()=>data.value?summarize(data.value,filter.value,bucket.value,metric.value):null);
const metrics=computed(()=>{
  const r=report.value;
  if(!r)return [];
  return local.value ? [
    {icon:'ChatDotSquare',label:'活跃会话',value:formatted(r.distinct),note:'活跃 '+r.activeDays+' 天'},
    {icon:'Operation',label:'工具调用',value:formatted(r.tools),note:r.turns?'平均每轮 '+(r.tools/r.turns).toFixed(1)+' 次':'暂无轮次'},
    {icon:'ChatLineRound',label:'会话轮次',value:formatted(r.turns),note:'完成 '+formatted(r.completed)+' · 失败 '+formatted(r.failed)+' · 中断 '+formatted(r.interrupted)},
    {icon:'Timer',label:'累计耗时',value:r.timed?elapsed(r.duration):'—',title:r.timed?duration(r.duration):'',
      note:r.timed?'平均每轮 '+elapsed(r.duration/r.timed):'暂无已结束的轮次'},
  ] : [
    {icon:'Coin',label:'总 Token',value:formatted(r.tokens),note:formatted(r.distinct)+' 个模型 · '+r.activeDays+' 个活跃日'},
    {icon:'Switch',label:'用量记录',value:formatted(r.calls),note:r.calls?'平均 '+formatted(Math.round(r.tokens/r.calls))+' Token / 条':'暂无用量记录'},
    {icon:'Download',label:'输入 Token',value:formatted(r.input),note:'其中缓存 '+formatted(r.cached)+' · '+ratio(r.cached,r.input)},
    {icon:'Upload',label:'输出 Token',value:formatted(r.output),note:'其中推理 '+formatted(r.reasoning)+' · '+ratio(r.reasoning,r.output)},
  ];
});

let controller,sequence=0,timer;
async function load(){
  const seq=++sequence;
  controller?.abort();
  controller=new AbortController();
  loading.value=true;
  const type=scope.value,period=days.value;
  try {
    const snapshot=await getUsageStats(type,period,controller.signal);
    if(seq!==sequence)return;
    if(snapshot?.scope!==type || snapshot.days!==period || !Array.isArray(snapshot?.rows) || !Array.isArray(snapshot?.buckets)) throw Error('usage');
    const key=type==='sessions'?'provider':'model';
    if(filter.value && !snapshot.rows.some(row=>row[key]===filter.value))filter.value='';
    if(bucket.value && !snapshot.buckets.includes(bucket.value))bucket.value='';
    data.value=snapshot;
    failed.value=false;
  } catch {
    if(seq===sequence)failed.value=true;
  } finally {if(seq===sequence)loading.value=false;}
}
function setModel(key){
  filter.value=filter.value===key?'':key;
  bucket.value='';
}
function changeScope(key) {
  if(scope.value===key)return;
  scope.value=key;
  days.value=key==='router'?90:1;
  filter.value='';bucket.value='';metric.value=local.value?'tools':'tokens';
  data.value=null;failed.value=false;
  load();
}
function changeDays(next) {
  if(days.value===next)return;
  days.value=next;bucket.value='';
  data.value=null;failed.value=false;load();
}
function reload(){load();}
function poll(){if(!document.hidden && !loading.value)load();}
onMounted(()=>{load();timer=setInterval(poll,30000);document.addEventListener('visibilitychange',poll);});
onBeforeUnmount(()=>{sequence++;controller?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',poll);});
</script>
