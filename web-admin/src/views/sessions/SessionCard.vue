<template>
  <article class="details" :class="[info.type, { expanded:open, selected }]" :data-session-id="row.id"
    :style="{ '--beam': color }" :aria-label="name">
    <h3>
      <button type="button" class="summary" :aria-expanded="open" :aria-controls="'session-details-'+row.id"
        :aria-label="(open?'收起详情 · ':'展开详情 · ')+name" @click="emit('toggle', row.id)">
        <span class="summary-name">
          <span class="session-glyph"><el-icon><Share v-if="row.isBranch"/><ChatLineSquare v-else/></el-icon></span>
          <span class="cell">
            <strong :title="name">{{ name }}</strong>
            <small><i class="state-light" :class="{live:running(row)}"></i>{{ status(row) }}<span v-if="branchLabel" class="branch-id">{{ branchLabel }}</span><span class="sid">#{{ row.id.slice(-6).toUpperCase() }}</span></small>
          </span>
        </span>
        <span class="cell">
          <span v-if="row.provider==='codex-router'"
            class="model-link"
            role="button"
            tabindex="0"
            :title="'点击选择厂商模型 · '+chosen(row)"
            @click.stop="emit('choose-model', row.id)"
            @keydown.enter.stop="emit('choose-model', row.id)"
            @keydown.space.prevent.stop="emit('choose-model', row.id)"
          ><strong>{{ pretty(chosen(row)) }}</strong></span>
          <strong v-else :title="chosen(row)">{{ pretty(chosen(row)) }}</strong>
          <small class="channel" :title="info.channel">{{ info.channel }}</small>
        </span>
        <span class="cell actual-node">
          <strong :title="nodeName">{{ nodeName }}</strong>
          <small v-if="didSwitch(row.request)" class="switched"><el-icon><Switch/></el-icon>已自动换号</small>
          <small v-else-if="info.type==='direct'">{{ info.confirmed?'官方直连':'仅选模记录' }}</small>
          <small v-else-if="row.request?.sent">{{ row.request?.proxy ? '经网络代理' : '已转发' }}<span v-if="nodeCode && !hidden" class="sid">#{{ nodeCode }}</span></small>
          <small v-else>{{ row.request?.status==='error' ? '未转发' : '等待转发记录' }}</small>
        </span>
        <span class="cell timer">
          <time>{{ elapsed }}</time>
          <small>{{ running(row)?'本轮耗时':'末轮耗时' }}</small>
        </span>
        <span class="fold-icon" aria-hidden="true"><el-icon><ArrowDown/></el-icon></span>
      </button>
    </h3>
    <div class="reveal" :id="'session-details-'+row.id" :inert="!open" :aria-hidden="!open">
      <div class="reveal-content">
        <div class="detail-body" v-if="open || rendered">
          <button v-if="origin" type="button" class="origin" :title="'查看父会话 · '+origin" @click="emit('origin')">
            <el-icon><Back/></el-icon>父会话 <b>{{ origin }}</b>
          </button>
          <small v-else-if="row.isBranch" class="origin">父会话不在当前索引中</small>
          <div class="detail-head">
            <div class="routing">
            <AccountChooser v-if="canChoose" :row="row" :nodes="nodes" :hidden="hidden" :offline="offline"
              @pin="emit('pin', row.id)" @refresh="emit('refresh')"/>
              <small v-if="info.type==='direct'" title="如需使用订阅池，请在 Codex Router 下新建会话。">桌面登录账号 · 不自动换号</small>
              <small v-else-if="info.type==='chatgpt'" :class="{switched:didSwitch(row.request)}">{{ switchNote }}</small>
              <small v-else-if="info.type==='deepseek'">DeepSeek API</small>
              <small v-else-if="info.type==='mimo'">MiMo Token Plan · {{ row.request.target }}</small>
              <small v-if="row.parallel?.length">并行 {{ row.pending }} 条请求</small>
            </div>
            <button v-if="row.provider==='codex-router' || row.request" type="button" class="request-link" @click="emit('log',row.id)">
              <el-icon><List/></el-icon>路由记录<span v-if="row.calls"> · 本轮 {{ row.calls }} 次</span><el-icon><ArrowRight/></el-icon>
            </button>
          </div>
          <div class="facts">
            <div class="fact" title="本会话中记录的工具调用次数">
              <span><el-icon><Operation/></el-icon>执行任务</span>
              <div class="reading">
                <strong>{{ formatted(detail?.tools) }}</strong>
                <div v-if="detail?.series?.length>1 && detail?.tools" class="mini" aria-label="最近各轮工具调用次数">
                  <i v-for="(count,i) in detail.series" :key="i" :title="'第 '+(detail.turns-detail.series.length+i+1)+' 轮 · '+count+' 次'"
                    :style="{height:Math.max(5, count/Math.max(1,...detail.series)*100)+'%'}"></i>
                </div>
              </div>
            </div>
            <div class="fact" title="Codex 记录的本会话累计 Token，以本地统计为准">
              <span><el-icon><Coin/></el-icon>累计 Token</span>
              <strong>{{ formatted(row.tokens) }}</strong>
            </div>
            <div class="fact" :title="'已完成 '+formatted(detail?.completed)+' 轮'">
              <span><el-icon><ChatDotSquare/></el-icon>会话轮次</span>
              <strong>{{ formatted(detail?.turns) }}</strong>
            </div>
            <div class="fact">
              <span><el-icon><Timer/></el-icon>{{ running(row)?'本轮耗时':'末轮耗时' }}</span>
              <strong>{{ elapsed }}</strong>
            </div>
          </div>
          <div class="distribution" v-if="parts.length" aria-label="工具调用分布">
            <div class="segments">
              <i v-for="p in parts" :key="p.key" :style="{flex:p.count,background:p.color}" :title="p.title"
                :class="{dim: highlight && highlight!==p.key}" @mouseenter="highlight=p.key" @mouseleave="highlight=''"></i>
            </div>
            <div class="kinds">
              <span v-for="p in parts" :key="p.key" :title="p.title" :class="{dim:highlight && highlight!==p.key}"
                @mouseenter="highlight=p.key" @mouseleave="highlight=''">
                <i :style="{background:p.color}"></i>{{ p.name }}<b>{{ formatted(p.count) }}</b>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </article>
</template>

<script setup>
import { computed, ref, watch } from 'vue';
import { chosen, pretty, running, status, formatted, didSwitch } from './useSessionMonitor.js';
import AccountChooser from './AccountChooser.vue';
const props = defineProps({
  row: { type:Object, required:true }, name:String, detail:Object, elapsed:String, info:Object, color:String,
  selected:Boolean, open:Boolean, nodes:Array, canChoose:Boolean, hidden:Boolean, offline:Boolean,
  branchLabel:String, origin:String,
});
const emit=defineEmits(['pin','toggle','log','refresh','origin','choose-model']);
const rendered=ref(false);
watch(()=>props.open,open=>{if(open) rendered.value=true;},{immediate:true});
const highlight=ref('');
const nodeCode=computed(()=>props.row.request?.node?.slice(-4).toUpperCase());
const nodeName=computed(()=>props.info.type==='direct' ? '桌面登录账号' : props.info.label || (nodeCode.value?'节点 '+nodeCode.value:'节点待确认'));
const switchNote=computed(()=>{
  const r=props.row,q=r?.request;
  if(didSwitch(q)) return '已自动换号';
  if(q && (q.preferredNode || '')!==(r.preferredNode || '')) return '新设置下次生效';
  if(!q?.node || !q.sent) return '订阅池';
  const ready=props.nodes.filter(n=>n.kind==='chatgpt' && n.status==='ready' && n.code!==q.node && n.models?.includes(q.sent)).length;
  return ready ? '可自动换号 · '+ready+' 个备用' : '暂无同模型备用';
});
const categories=[
  ['command','命令','#73ddcd'],['mcp','MCP','#a99afa'],['files','文件','#70c8f5'],
  ['search','搜索','#ec91b0'],['media','图像','#f4b870'],['other','其他','#abbfce'],
];
const parts=computed(()=>categories.flatMap(([key,name,color])=>{
  const count=props.detail?.byKind?.[key];
  return count ? [{key,name,color,count,title:name+' · '+count+' 次 · '+(count*100/props.detail.tools).toFixed(1)+'%'}] : [];
}));
</script>

<style scoped>
.details {
  border-radius:12px; border:1px solid #28443f; min-width:0;
  background:linear-gradient(110deg,#132c29,#102422 80%);
  scroll-margin-block:14px; transition:border-color .2s,background-color .2s;
}
.details:hover,.details.expanded { border-color:#3a635c; }
.details.selected { border-color:color-mix(in srgb,var(--beam) 47%,#28443f); }
.details h3 { margin:0; font:inherit; }
.summary,.summary-name,.session-glyph,.fold-icon,.cell small,.detail-head,.routing,.request-link,.fact span,.facts .reading,.kinds,.kinds span {
  display:flex; align-items:center;
}
.summary {
  display:grid; width:100%; grid-template-columns:minmax(0,1.6fr) minmax(0,1fr) minmax(0,1.1fr) 90px 30px;
  gap:clamp(12px,2cqw,36px); min-height:76px; padding:12px clamp(14px,1.65cqw,30px);
  text-align:left; border-radius:11px; color:var(--ink); font-weight:400; transition:background .2s;
}
.summary:hover { background:#a4ffef06; }
.summary-name { gap:14px; min-width:0; }
.session-glyph,.fold-icon { justify-content:center; flex:none; }
.session-glyph {
  width:38px; height:38px; border-radius:11px; font-size:19px; color:var(--beam);
  background:color-mix(in srgb,var(--beam) 10%,#122522);
  border:1px solid color-mix(in srgb,var(--beam) 16%,transparent);
}
.cell { min-width:0; display:flex; flex-direction:column; gap:6px; line-height:1.35; }
.cell strong { display:block; font-size:14px; color:#dfefec; font-weight:540; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.model-link { display:block; max-width:100%; border-radius:5px; cursor:pointer; }
.model-link:hover strong,.model-link:focus-visible strong { color:var(--ice); text-decoration:underline; text-underline-offset:3px; }
.model-link:focus-visible { outline:2px solid #7afcd7; outline-offset:2px; }
.summary-name strong { font-size:15px; color:var(--ink); font-weight:600; }
.cell small { white-space:nowrap; font-size:12px; gap:7px; line-height:16px; min-width:0; color:var(--sub); }
.cell .channel { display:block; color:var(--tone); overflow:hidden; text-overflow:ellipsis; }
.state-light { width:6px; height:6px; background:#8ca9a6; border-radius:50%; }
.state-light.live { background:#7cefc3; box-shadow:0 0 8px #56d8a880; }
.sid { font:11px var(--mono); color:#98b8b2; padding-left:4px; }
.branch-id { color:var(--beam); font-size:12px; overflow:hidden; text-overflow:ellipsis; }
.origin { display:flex; align-items:center; gap:8px; color:#a9c7c2; font-size:13px; margin-bottom:10px; max-width:100%; white-space:nowrap; }
.origin b { color:var(--ice); text-overflow:ellipsis; overflow:hidden; font-weight:500; }
button.origin:hover b { text-decoration:underline; }
.timer { align-items:flex-end; }
.timer time { font:500 14px/19px var(--mono); color:#d9edeb; }
.fold-icon { align-self:center; width:30px; height:30px; color:#a4c8c0; border-radius:8px; transition:transform .23s ease-out,background-color .2s; }
.summary:hover .fold-icon,.expanded .fold-icon { background:#ffffff0b; color:var(--ice); }
.expanded .fold-icon { transform:rotate(180deg); }
.reveal { display:grid; grid-template-rows:0fr; opacity:0; transition:grid-template-rows .25s ease,opacity .2s ease; }
.expanded .reveal { grid-template-rows:1fr; opacity:1; }
.reveal-content { overflow:hidden; min-height:0; }
.detail-body { margin-inline:clamp(14px,1.65cqw,30px); padding:12px 0 20px; border-top:1px solid #325049; }
.detail-head { justify-content:space-between; flex-wrap:wrap; gap:8px 16px; min-height:34px; }
.routing { min-width:0; flex-wrap:wrap; gap:8px 14px; }
.routing small,.request-link { font-size:12px; color:#a7c8c2; }
.request-link { margin-left:auto; padding:8px 0 8px 8px; gap:6px; border-radius:6px; }
.request-link:hover { color:var(--ice); }
.request-link .el-icon { font-size:15px; }
.details .switched { color:#ffd18d; }
.facts { display:grid; grid-template-columns:1.1fr 1.34fr .95fr 1fr; align-items:center; margin-top:clamp(14px,2.25vh,26px);
  animation:show-facts .25s ease-out; }
@keyframes show-facts { from{transform:translateY(4px);opacity:.65} }
.fact { padding-left:clamp(14px,3.3cqw,60px); min-width:0; border-left:1px solid #2d4643; }
.fact:first-child { border-left:none;padding-left:0; }
.fact > span { font-size:13px; color:var(--sub); gap:8px; margin-bottom:8px; }
.fact span .el-icon { font-size:16px; }
.fact strong { display:block; font:700 clamp(24px,3.25cqw,39px)/1 "DIN Alternate",var(--display);
  letter-spacing:.015em; color:#f2fffc; font-variant-numeric:tabular-nums; white-space:nowrap; }
.fact:first-child strong { color:var(--ice); }
.reading { gap:1.7cqw; }
.mini { height:clamp(23px,2.9cqw,36px); width:8cqw; display:flex; align-items:flex-end; gap:2px; padding-right:6px; }
.mini i { flex:1; max-width:6px; border-radius:1px; background:linear-gradient(#6df2d4,#259680); min-height:2px; opacity:.85; }
.mini i:hover { opacity:1; background:white; }
.distribution { margin-top:clamp(14px,2.25vh,26px); }
.segments { display:flex; gap:3px; height:4px; border-radius:2px; overflow:hidden; }
.segments i { min-width:2px; }
.segments i,.kinds span { transition:opacity .16s; }
.dim { opacity:.34; }
.kinds { margin-top:12px; gap:clamp(14px,2cqw,32px); }
.kinds span { color:var(--sub); gap:7px; font-size:12px; }
.kinds span i { width:7px; height:7px; border-radius:2px; }
.kinds b { font:500 12px var(--mono); color:#dffdf7; }



.kinds { flex-wrap:wrap; row-gap:9px; }
@container (width < 950px) {
  .summary { grid-template-columns:minmax(0,1.35fr) minmax(0,1fr) minmax(0,1fr) 76px 28px; gap:12px; }
  .session-glyph,.mini { display:none; }
  .fact strong { font-size:clamp(21px,3.4cqw,29px); }
  .fact > span { gap:6px; }
}
@container (width < 755px) {
  .summary { gap:8px; }
  .cell strong,.timer time { font-size:13px; }
  .cell .sid { display:none; }
}
@container (width < 610px) {
  .summary { grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,1fr) 28px; }
  .timer { display:none; }
  .facts { grid-template-columns:1fr 1fr; row-gap:16px; }
  .fact:nth-child(odd) { border:0; padding-left:0; }
}
@media(prefers-reduced-motion:reduce) {
  .summary,.details,.reveal,.fold-icon,.kinds span,.segments i { transition:none; }
  .facts { animation:none; }
}
</style>
