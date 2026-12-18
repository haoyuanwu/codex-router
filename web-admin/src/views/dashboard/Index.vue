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
      <span>{{ local?'按轮次开始时间统计未归档的用户会话':'仅统计经过 Router 且返回用量的请求' }}</span>
      <button v-if="bucket" class="bucket-tag" @click="bucket=''">{{ longBucket(bucket) }} <el-icon><Close/></el-icon></button>
      <span v-if="data" class="last-sync" :class="{stale:failed}" role="status">
        <i></i>{{ failed?'更新失败，上次同步':'更新于' }} {{ clock(data.at) }}
      </span>
    </div>
    <AsyncContainer :loading="!data && loading" :error="!data && failed" :empty="!!data && !data.rows.length"
      :error-text="local?'本机会话索引暂不可用':'Router 用量暂不可用'" :min-height="360"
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
    <template v-if="!local">
      <div class="snapshot-heading"><h2>当前运行情况</h2><span>独立于上方时间筛选</span></div>
      <div class="live-grid">
        <section class="stat-panel quotas">
          <header class="panel-head">
            <div class="panel-title"><h3>ChatGPT 订阅</h3>
              <small v-if="nodes">{{ nodes.filter(n=>n.status==='ready').length }} / {{ nodes.length }} 可用</small>
            </div>
            <router-link class="text-link" to="/models">查看模型 <el-icon><ArrowRight/></el-icon></router-link>
          </header>
          <article v-for="n in nodes" :key="n.code" class="quota-item">
            <div class="node-title"><el-icon><User/></el-icon>
              <b>{{ hidden?'节点 '+n.code.slice(-4).toUpperCase():n.label }}</b>
              <span :class="n.status">{{ stateName[n.status] || stateName.unknown }}</span>
            </div>
            <div v-for="[key,label] in quotaKeys" :key="key" class="quota-line">
              <span>{{ label }}</span>
              <div class="meter" aria-hidden="true"><i v-if="Number.isFinite(n.quota?.[key])" :style="{width:percent(n.quota[key])}" :class="{low:n.quota[key]<15}"></i></div>
              <b>{{ percent(n.quota?.[key]) }}</b>
            </div>
            <div class="node-time">
              <span v-if="n.until">预计 {{ displayTime(n.until) }} 恢复</span>
              <span v-else-if="n.quota?.updated">额度记录于 {{ displayTime(n.quota.updated) }}</span>
              <span v-else>暂无额度记录</span>
            </div>
          </article>
          <p v-if="!nodes?.length" class="no-snapshot">{{ nodes?'暂无已绑定的 ChatGPT 账号':'账号信息暂不可用' }}</p>
        </section>
        <LiveStatusCard ref="live"/>
      </div>
    </template>
    <el-dialog v-model="guide" title="统计口径" width="min(560px,90vw)" :lock-scroll="false">
      <dl class="explain">
        <dt>Router 用量</dt>
        <dd>按本机日期汇总 Router 收到的实际用量。调用次数只计算返回用量的请求。总 Token 已包含缓存和推理。OpenAI 直连和估算记录不计入。</dd>
        <dt>本机会话</dt>
        <dd>按轮次开始时间选择未归档的用户会话。一个会话在所选时段只计一次。工具调用包括命令、文件修改、MCP、联网搜索和图像等。累计耗时相加的是有耗时记录的轮次，并行执行的时间会分别计入。</dd>
        <dd>最近模型是会话当前记录的模型。会话累计 Token 包含该会话以前的用量，不能和 Router 的用量相加。导出沿用当前筛选与名称隐藏设置。</dd>
        <dt>订阅和转发</dt>
        <dd>账号额度为最近一次本机记录的剩余百分比。横线代表缺少有效快照。历史用量只记录模型与线路。近期转发及健康状态在路由服务重启后重新累计。</dd>
      </dl>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, shallowRef, onMounted, onBeforeUnmount } from 'vue';
import { getUsageStats } from '../../api/dashboard.js';
import { getDesktopAccounts } from '../../api/models.js';
import { useStoredFlag } from '../../composables/useStoredFlag.js';
import AsyncContainer from '../../components/AsyncContainer.vue';
import LiveStatusCard from '../../components/LiveStatusCard.vue';
import { clock, formatted, pretty, providerName, duration } from '../sessions/useSessionMonitor.js';
import { percent, stateName } from '../sessions/useRouteGraph.js';
import UsageCharts from './UsageCharts.vue';
import UsageTable from './UsageTable.vue';
import { elapsed, ratio, summarize, longBucket } from './usage.js';
import './dashboard.css';

const sources=[{key:'router',icon:'Connection',name:'Router 用量'},{key:'sessions',icon:'Monitor',name:'本机会话'}];
const periods=[1,7,30,90];
const quotaKeys=[['short','5 小时剩余'],['week','周额度剩余']];
const data=shallowRef(null),nodes=shallowRef(null),live=ref(null);
const scope=ref('router'),days=ref(1),metric=ref('tokens'),filter=ref(''),bucket=ref('');
const loading=ref(true),failed=ref(false),guide=ref(false),hidden=useStoredFlag('monitor-hide');
const local=computed(()=>scope.value==='sessions');
const privacyLabel=computed(()=>hidden.value?'显示会话名称和节点备注':'隐藏会话名称和节点备注');
const report=computed(()=>data.value?summarize(data.value,filter.value,bucket.value,metric.value):null);
const displayTime=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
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
    {icon:'Switch',label:'调用次数',value:formatted(r.calls),note:r.calls?'平均 '+formatted(Math.round(r.tokens/r.calls))+' Token / 次':'暂无用量记录'},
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
  if (!local.value) getDesktopAccounts().then(menu=>{
    if(seq===sequence) nodes.value=Array.isArray(menu.nodes)?menu.nodes.filter(n=>n.kind==='chatgpt'):null;
  }).catch(()=>{if(seq===sequence)nodes.value=null;});
  try {
    const snapshot=await getUsageStats(type,period,controller.signal);
    if(seq!==sequence)return;
    if(snapshot?.scope!==type || snapshot.days!==period || !Array.isArray(snapshot?.rows) || !Array.isArray(snapshot?.buckets)) throw Error('usage');
    const key=type==='router'?'model':'provider';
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
  filter.value='';bucket.value='';metric.value=local.value?'tools':'tokens';
  data.value=null;failed.value=false;
  load();
}
function changeDays(next) {
  if(days.value===next)return;
  days.value=next;bucket.value='';
  data.value=null;failed.value=false;load();
}
function reload(){load();live.value?.load();}
function poll(){if(!document.hidden && !loading.value)load();}
onMounted(()=>{load();timer=setInterval(poll,30000);document.addEventListener('visibilitychange',poll);});
onBeforeUnmount(()=>{sequence++;controller?.abort();clearInterval(timer);document.removeEventListener('visibilitychange',poll);});
</script>
