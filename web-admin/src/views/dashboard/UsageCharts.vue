<template>
  <div class="charts">
    <section class="stat-panel trend-panel">
      <header class="panel-head">
        <div class="panel-title">
          <h3>{{ local?'会话趋势':'用量趋势' }}</h3>
          <small>{{ data.days===1?'按小时':'按天' }}</small>
        </div>
        <div class="segmented small" aria-label="趋势指标">
          <button v-for="choice in choices" :key="choice.key" :aria-pressed="metric===choice.key" @click="emit('metric',choice.key)">{{ choice.label }}</button>
        </div>
      </header>
      <div ref="chartEl" class="chart" role="img" :aria-label="chartLabel"></div>
      <div class="chart-note">
        <span v-if="peak"><el-icon><TrendCharts/></el-icon>峰值 {{ shortBucket(peak.key) }} <b>{{ formatted(peak.value) }}</b></span>
        <span v-else>所选时段暂无记录</span>
        <el-select class="bucket-select" :model-value="bucket" :placeholder="data.days===1?'全部时段':'全部日期'" clearable
          @change="v=>emit('bucket',v||'')" aria-label="筛选图表时段">
          <el-option v-for="v in choicesByTime" :key="v.key" :value="v.key" :label="shortBucket(v.key)">
            <span>{{ shortBucket(v.key) }}</span><span class="ml-4 float-right">{{ formatted(v.value) }}</span>
          </el-option>
        </el-select>
      </div>
    </section>
    <section class="stat-panel share-panel">
      <header class="panel-head">
        <div class="panel-title"><h3>{{ local ? (metric==='turns'?'轮次状态':'任务分布') : '模型占比' }}</h3>
          <small>{{ metricName }}</small>
        </div>
        <button v-if="!local && filter" class="reset-filter" @click="emit('model','')">全部模型 <el-icon><Close/></el-icon></button>
      </header>
      <div v-if="parts.length" class="share-body" @mouseleave="hot=''">
        <div class="donut">
          <svg viewBox="0 0 152 152" aria-hidden="true">
            <circle class="ring-base" cx="76" cy="76" r="64" pathLength="100"/>
            <circle v-for="item in parts" :key="item.key" class="arc" cx="76" cy="76" r="64" pathLength="100"
              :class="{lit:item.key===hot}" :stroke="color(item.color)"
              :stroke-dasharray="arc(item.width)" :stroke-dashoffset="-item.offset"
              @mouseenter="hot=item.key" @mouseleave="hot=''" @click="isolate(item.key)"/>
          </svg>
          <div class="ring-center">
            <strong>{{ hovered?hovered.share:compactNumber(sum) }}</strong>
            <span>{{ hovered?label(hovered.key):metricName }}</span>
          </div>
        </div>
        <ul class="parts" aria-label="分项占比">
          <li v-for="item in parts" :key="item.key" @mouseenter="hot=item.key" @mouseleave="hot=''" :class="{current:hot===item.key}">
            <component :is="local?'div':'button'" class="part" :title="label(item.key)+' · '+formatted(item.value)+(local?'':' · 点击筛选')"
              :tabindex="0" @focus="hot=item.key" @blur="hot=''" @click="isolate(item.key)">
              <i :style="{background:color(item.color)}"></i>
              <span class="part-name">{{ label(item.key) }}</span>
              <span class="part-ratio">{{ item.share }}</span>
              <b>{{ formatted(item.value) }}</b>
            </component>
          </li>
        </ul>
      </div>
      <div v-else class="chart-empty"><el-icon><PieChart/></el-icon>该时段暂无{{ metricName }}数据</div>
    </section>
  </div>
</template>

<script setup>
import { computed, ref, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useECharts } from '../../composables/useECharts.js';
import { pretty, formatted } from '../sessions/useSessionMonitor.js';
import { compactNumber, shortBucket, longBucket, toolLabels, turnLabels, totals } from './usage.js';

const props=defineProps({ data:Object, report:Object, filter:String, bucket:String, metric:String });
const emit=defineEmits(['metric','bucket','model']);
const local=computed(()=>props.data.scope==='sessions');
const choices=computed(()=>local.value?[{key:'tools',label:'工具调用'},{key:'turns',label:'会话轮次'}]
  :[{key:'tokens',label:'Token'},{key:'calls',label:'调用次数'}]);
const metricName=computed(()=>choices.value.find(x=>x.key===props.metric)?.label || '');
const parts=computed(()=>props.report.parts);
const sum=computed(()=>totals(parts.value,'value'));
const hot=ref('');
const hovered=computed(()=>parts.value.find(v=>v.key===hot.value));
const color=index=>'var(--chart-'+(index+1)+')';
const label=key=>local.value?(props.metric==='tools'?toolLabels:turnLabels)[key]:pretty(key);
const arc=width=>{
  const size=parts.value.length===1?width:width-Math.min(.65,width*.15);
  return size+' '+(100-size);
};
function isolate(key){if(!local.value)emit('model',props.filter===key?'':key);}
const choicesByTime=computed(()=>props.data.buckets.map((key,i)=>({
  key,value:props.report.series.reduce((n,s)=>n+s.values[i],0),
})).filter(x=>x.value>0));
const peak=computed(()=>choicesByTime.value.reduce((best,x)=>!best||x.value>best.value?x:best,null));
const chartLabel=computed(()=>metricName.value+'趋势，'+choicesByTime.value.map(p=>shortBucket(p.key)+' '+p.value).join('，'));
const chartEl=ref(null);
const chart=useECharts(chartEl);
const motion=window.matchMedia('(prefers-reduced-motion: reduce)');

function pickPoint(event){
  const instance=chart.getInstance();
  const point=[event.offsetX,event.offsetY];
  if(!instance || !instance.containPixel('grid',point))return;
  const index=instance.convertFromPixel({xAxisIndex:0},point[0]);
  const key=props.data.buckets[index];
  if(!choicesByTime.value.some(v=>v.key===key)) return;
  emit('bucket',key===props.bucket?'':key);
}
function paint(){
  if(!chartEl.value)return;
  const style=getComputedStyle(document.documentElement);
  // ECharts 5 parses comma-separated RGB, not the space-separated token syntax.
  const palette=Array.from({length:6},(_,i)=>'rgb('+style.getPropertyValue('--chart-'+(i+1)+'-rgb').trim().split(/\s+/).join(',')+')');
  const {buckets}=props.data;
  const series=props.report.series.map((s,index)=>({
    type:'bar',stack:'usage', name:label(s.key), id:'usage-'+index,
    itemStyle:{color:palette[s.color]},barMaxWidth:38,barCategoryGap:'34%',
    emphasis:{disabled:true},blur:{itemStyle:{opacity:1}},
    data:s.values.map((value,i)=>({
      value,itemStyle:{
        opacity:props.bucket && props.bucket!==buckets[i]?.toString()?.trim() ? .36 : 1,
        borderRadius:value && !props.report.series.slice(index+1).some(x=>x.values[i])?[3,3,0,0]:0,
      },
    })),
  }));
  const main='#a6c1bb';
  chart.setOption({
    animation:!motion.matches,animationDuration:340,animationDurationUpdate:210,
    backgroundColor:'transparent', textStyle:{fontFamily:'"Avenir Next","PingFang SC",sans-serif'},
    grid:{top:14,bottom:8,left:0,right:8,containLabel:true},
    tooltip:{trigger:'axis',confine:true,renderMode:'richText',backgroundColor:'#102927',borderColor:'#46716a',
      borderWidth:1,textStyle:{color:'#ecfaf6',fontSize:13,lineHeight:22},padding:[9,13],
      axisPointer:{type:'shadow',shadowStyle:{color:'rgba(156,226,212,.07)'}},
      formatter:params=>{
        if(!params.length)return '';
        const lines=params.filter(p=>p.value>0).sort((a,b)=>b.value-a.value);
        const count=lines.reduce((n,p)=>n+p.value,0);
        return [longBucket(params[0].axisValue),metricName.value+'  '+formatted(count),
          ...lines.slice(0,8).map(p=>p.marker+' '+p.seriesName+'  '+formatted(p.value)),
          ...(lines.length>8?['另有 '+(lines.length-8)+' 项']:[])].join('\n');
      },
    },
    xAxis:{type:'category',data:buckets,axisTick:{show:false},axisLine:{lineStyle:{color:'#30504c'}},
      axisLabel:{color:main,fontSize:11,margin:12,hideOverlap:true,showMaxLabel:true,
        interval:Math.max(0,Math.ceil(buckets.length/Math.max(4,Math.floor(chartEl.value.clientWidth/56)))-1),
        formatter:shortBucket}},
    yAxis:{type:'value',minInterval:1,splitNumber:4,axisLabel:{color:main,fontSize:11,margin:10,formatter:compactNumber},
      splitLine:{lineStyle:{type:'dashed',color:'#294541'}}},
    series,
  },{notMerge:true});
}
onMounted(()=>{
  paint();
  chart.getInstance()?.getZr().on('click',pickPoint);
  motion.addEventListener('change',paint);
});
watch(()=>[props.report,props.metric],async()=>{hot.value='';await nextTick();paint();});
onBeforeUnmount(()=>{
  chart.getInstance()?.getZr().off('click',pickPoint);
  motion.removeEventListener('change',paint);
});
</script>

<style scoped>
.charts {display:grid;grid-template-columns:minmax(0,1.62fr) minmax(375px,1fr);gap:16px;}
.trend-panel,.share-panel {min-width:0;display:flex;flex-direction:column;min-height:332px;}
.chart {width:100%;min-height:208px;flex:1;margin:10px 0 0;cursor:pointer;}
.chart-note,.chart-note>span,.share-body,.part,.reset-filter,.chart-empty{display:flex;align-items:center;}
.chart-note {justify-content:space-between;min-height:34px;color:var(--text-secondary);font-size:12px;}
.chart-note>span,.reset-filter {gap:7px;}
.chart-note .el-icon {color:var(--accent-primary);font-size:16px;}
.chart-note b {color:var(--text-regular);font-weight:550;}
.bucket-select {width:115px;}
.bucket-select :deep(.el-select__wrapper) {background:transparent;box-shadow:none;font-size:12px;}
.bucket-select :deep(.el-select__placeholder){color:var(--text-regular);}
.reset-filter {color:var(--accent-primary);font-size:13px;line-height:36px;}
.share-body {flex:1;justify-content:space-between;gap:18px;container-type:inline-size;}
.donut {width:44%;max-width:178px;position:relative;flex:none;}
.donut svg {display:block;width:100%;transform:rotate(-90deg);overflow:visible;}
.donut circle {fill:none;stroke-width:14;transition:stroke-width .16s;}
.ring-base {stroke:#233e3a;}
.arc.lit {stroke-width:18;}
.arc {cursor:default;}
button.part {cursor:pointer;}
.ring-center {position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:5px;pointer-events:none;}
.ring-center strong {font:650 clamp(22px,7.6cqw,33px)/1.12 'DIN Alternate','Avenir Next',sans-serif;}
.ring-center span {color:var(--text-secondary);font-size:12px;white-space:nowrap;max-width:65%;overflow:hidden;text-overflow:ellipsis;}
.parts {flex:1;display:flex;flex-direction:column;gap:3px;min-width:0;max-height:242px;overflow:auto;scrollbar-width:thin;}
.part {text-align:left;width:100%;display:grid;grid-template-columns:7px minmax(0,1fr) max-content;gap:2px 8px;font-size:13px;min-height:47px;padding:5px 6px;border-radius:7px;}
.part-name {font-weight:520;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
.current .part,.part:focus-visible {background:#21403a;}
.part-ratio {color:var(--text-secondary);font-size:12px;}
.part i {width:7px;height:7px;border-radius:50%;grid-row:1;align-self:center;}
.part b {grid-column:2/4;font-weight:500;color:var(--text-secondary);font-size:12px;}
.chart-empty {flex:1;gap:10px;justify-content:center;color:var(--text-secondary);font-size:14px;}
@container (max-width:375px) {
  .donut {width:39%;}
  .part {gap:2px 6px;font-size:12.5px;}
}
@container dashboard (max-width:930px) {
  .charts {grid-template-columns:minmax(0,1.3fr) minmax(340px,1fr);}
  .share-body {gap:10px;}
}
@container dashboard (max-width:780px) {
  .charts {grid-template-columns:1fr;}
  .share-body {justify-content:center;}
  .parts {max-width:320px;}
}
@media(prefers-reduced-motion:reduce){.donut circle{transition:none;}}
</style>
