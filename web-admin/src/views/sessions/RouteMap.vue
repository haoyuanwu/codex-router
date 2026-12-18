<template>
  <section class="scope" :class="{ stopped:!motion }" aria-label="实时路由">
    <header class="map-head">
      <div class="overview">
        <button class="metric catalog" title="查看合并模型目录" @click="openNode('catalog')">
          <el-icon><Grid/></el-icon><span>合并模型</span><b>{{ catalog.length || '—' }}</b>
          <span class="ticks" aria-hidden="true"><i v-for="m of catalog" :key="m" :class="modelKind(m)"></i></span>
        </button>
        <button v-for="pool of pools" :key="pool.kind" :class="['metric',pool.kind]" :title="pool.title" @click="openNode(pool.kind)">
          <el-icon><User v-if="pool.kind==='chatgpt'"/><Key v-else/></el-icon>
          <span>{{ pool.title }}</span><b>{{ pool.ready }}<small> / {{ pool.members.length }}</small></b>
          <span class="ticks"><i v-for="n in pool.members" :key="n.code" :class="n.status" :title="n.name+' · '+stateName[n.status]"></i></span>
        </button>
        <button class="metric recent" title="打开本次启动后两小时内最近 100 条路由记录" @click="$emit('log')">
          <el-icon><TrendCharts/></el-icon><span>近期转发</span><b>{{ recent.length }}</b>
          <span class="ticks"><i v-for="q in recent.slice(0,28).reverse()" :key="q.id" :class="q.status"></i></span>
        </button>
      </div>
      <div class="modes">
        <button :class="{ lit:!compact }" aria-label="拓扑视图" title="拓扑视图" :aria-pressed="!compact" @click="compact=false"><el-icon><Share/></el-icon><span>拓扑</span></button>
        <button :class="{ lit:compact }" aria-label="列表视图" title="列表视图" :aria-pressed="compact" @click="compact=true"><el-icon><List/></el-icon><span>列表</span></button>
      </div>
    </header>
    <div class="family-tools" v-if="branchCount">
      <div class="family-tabs" role="group" aria-label="会话范围">
        <button :aria-pressed="!branches" @click="$emit('branches',false)">
          <i></i>实时 <b>{{ total ?? '—' }}</b>
        </button>
        <button :aria-pressed="branches" @click="$emit('branches',true)" title="查看当前索引内的聊天分支，包含已结束的会话">
          <el-icon><Share/></el-icon>聊天分支 <b>{{ branchCount }}</b>
        </button>
      </div>
      <button v-if="parents.length" class="toggle-tree" @click="toggleTree">
        <el-icon><ArrowDown v-if="anyFolded"/><ArrowUp v-else/></el-icon>{{ anyFolded?'展开分支':'收起分支' }}
      </button>
    </div>

    <div v-show="!compact" ref="plane" class="plane" :class="{family:hasTree}" @scroll="scrollTop=$event.target.scrollTop" @pointermove="look" @pointerleave="gaze={x:4,y:0}">
      <div class="canvas" :style="{height:canvasHeight+'px'}">
      <template v-if="width && height">
        <svg class="wires" aria-hidden="true" width="100%" height="100%">
          <g v-for="l in lines" :key="l.key" :data-link="l.key" :style="{'--beam':l.color}" :class="['wire',{selected:l.picked,standby:l.standby,fork:l.fork,root:l.root}]">
            <path v-if="l.picked && !l.unknown" class="aura" :d="l.path" />
            <path :d="l.path" class="trace"/>
            <path v-for="p in active.filter(v=>v.wire===l.key)" :key="p.id" :d="l.path" pathLength="100"
              :class="['pulse',{back:p.back}]" :style="{animationDelay:p.delay+'ms'}" @animationend="end(p.id)"/>
          </g>
        </svg>
        <div v-for="l in interchanges" :key="l.key" class="relay" :style="{left:l.proxy.x+'px',top:l.proxy.y+'px','--beam':l.color}" title="本次转发经过代理">
          <el-icon><Switch/></el-icon><small>代理</small>
        </div>
        <div class="hub" :style="rect(source.x,source.y,2*source.radius,2*source.radius)">
          <SessionCore :count="total" :motion="motion" :gaze="gaze" @inspect="$emit('inspect')"/>
        </div>
        <div v-for="r in cards" :key="r.id" :class="['endpoint',r.type,{chosen:focused===r.id,small:r.h<65,relativeRow:!r.live,child:r.isBranch,ancestor:lineage.has(r.id)}]"
          :data-route="r.id" :data-depth="r.depth" :data-parent="r.parentId"
          :style="{...rect(r.x,r.y,r.w,r.h),'--beam':r.color}"
          @mouseenter="hover=r.id" @mouseleave="hover=''">
          <button type="button" class="open-session" :aria-pressed="focusId===r.id" :title="routeTitle(r)"
            @focus="hover=r.id" @blur="hover=''" @click="$emit('select',r.id)">
            <span class="endpoint-top"><el-icon><Share v-if="r.isBranch"/><ChatLineSquare v-else/></el-icon><strong>{{ r.name }}</strong>
              <time v-if="!r.descendants && r.live">{{ r.elapsed }}</time>
              <span v-if="!r.live" class="ended">{{ r.state }}</span>
            </span>
            <span class="model">
              <span v-if="r.branchLabel" class="branch-label">{{ r.branchLabel }}</span>
              <i v-if="r.live"></i>
              <span
                v-if="r.provider==='codex-router'"
                class="model-name model-link"
                role="button"
                tabindex="0"
                draggable="true"
                title="点击选择厂商模型；也可拖到右侧节点"
                @click.stop="$emit('choose-model',{id:r.id})"
                @keydown.enter.stop="$emit('choose-model',{id:r.id})"
                @keydown.space.prevent.stop="$emit('choose-model',{id:r.id})"
                @dragstart="beginModelDrag(r.id,$event)"
              >{{ r.model }}</span>
              <span v-else class="model-name">{{ r.model }}</span>
              <small v-if="r.closed && r.liveCount>Number(r.live)">{{ r.liveCount-Number(r.live) }} 进行中</small>
              <small v-else-if="r.parallel">+{{ r.parallel }}</small>
              <small v-else-if="r.live && !r.verified">待确认</small>
              <small v-else-if="r.attempts>1">尝试 ×{{ r.attempts }}</small>
            </span>
            <span v-if="r.live && r.verified && r.links.some(l=>l.code)" class="port" aria-hidden="true"></span>
          </button>
          <BranchToggle v-if="r.descendants" :node="r" @toggle="$emit('toggle-branch',r.id)"/>
        </div>
        <button v-for="n in leaves" :key="n.code" :class="['leaf',n.kind,n.status,{linked:n.active.length,lit:n.lit,small:n.h<59}]"
          :style="{...rect(n.x,n.y,n.w,n.h),'--beam':n.color}" :title="[n.name,...n.used.map(pretty),stateName[n.status]].filter(Boolean).join(' · ')"
          @mouseenter="hover=n.active[0]?.session||''" @mouseleave="hover=''" @dragover.prevent @drop.prevent="dropModel(n,$event)" @click="openNode(n.code)">
          <i class="jack"></i>
          <span class="node-top"><el-icon><Connection v-if="n.kind==='direct'"/><Key v-else-if="n.kind==='deepseek' || n.kind==='mimo'"/><User v-else/></el-icon>
            <strong>{{ n.name }}</strong>
            <small v-if="n.kind==='direct'">不换号</small>
            <small v-else-if="n.status!=='ready'">{{ stateName[n.status] }}</small>
            <small v-else-if="n.kind==='chatgpt' && n.quota?.short!=null" title="最近记录的 5 小时剩余额度">余 {{ percent(n.quota.short) }}</small>
            <el-icon class="chevron"><ArrowRight/></el-icon>
          </span>
          <span class="node-foot"><span>{{ n.display }}</span>
            <small v-if="n.until && !n.active.length">{{ reset(n.until) }} 恢复</small>
            <small v-else-if="!n.used.length && n.models?.length">{{ n.models.length }} 个模型</small>
            <small v-else-if="n.active.length>1">{{ n.active.length }} 条线路</small>
          </span>
        </button>
      </template>
      </div>
    </div>
    <div v-if="compact" class="registry">
      <div class="registry-body" ref="registry">
        <div class="grid-head grid-row"><span>会话</span><span>状态</span><span>模型 / 节点</span><span>工具调用</span><span>累计 Token</span><span>最近一轮</span></div>
        <div class="grid-row record" v-for="r in visibleRoutes" :key="r.id" @click="$emit('select',r.id)"
          :data-route="r.id" :data-depth="r.depth" :data-parent="r.parentId"
          :class="[r.type,{chosen:focusId===r.id,relativeRow:!r.live,child:r.isBranch}]" :style="{'--beam':r.color}">
          <div class="tree-column">
            <BranchIndent :node="r"/>
            <button class="row-title" type="button" :title="routeTitle(r)" :aria-pressed="focusId===r.id" @click.stop="$emit('select',r.id)">
              <el-icon><Share v-if="r.isBranch"/><ChatLineSquare v-else/></el-icon>
              <span><strong>{{ r.name }}</strong>
                <small><b v-if="r.branchLabel">{{ r.branchLabel }}</b>#{{ r.id.slice(-6).toUpperCase() }}</small>
              </span>
            </button>
            <BranchToggle v-if="r.descendants" :node="r" @toggle="$emit('toggle-branch',r.id)"/>
          </div>
          <span class="state" :class="{live:r.live}"><i></i>{{ r.state }}</span>
          <span class="route-column" :title="routeTitle(r)">
            <strong v-if="r.provider==='codex-router'" class="model-link" role="button" tabindex="0" @click.stop="$emit('choose-model',{id:r.id})" @keydown.enter.stop="$emit('choose-model',{id:r.id})" @keydown.space.prevent.stop="$emit('choose-model',{id:r.id})">{{ r.model }}</strong>
            <strong v-else>{{ r.model }}</strong>
            <small>{{ r.identity || r.channel }}</small>
          </span>
          <span class="number">{{ formatted(r.tools) }}</span><span class="number">{{ formatted(r.tokens) }}</span>
          <time :title="r.live?'本轮耗时':'末轮耗时'">{{ r.elapsed }}</time>
        </div>
      </div>
    </div>

    <footer class="map-foot">
      <div class="legend" v-if="!compact"><span><i></i>发送</span><span class="feedback"><i></i>回复</span>
        <span v-if="hasTree" class="fork-key"><i></i>聊天分支</span>
        <span v-if="lines.some(l=>l.standby)" class="standby-key"><i></i>同模型备用</span>
      </div>
      <span v-else>进行中 {{ total ?? '—' }} · 已展示 {{ visibleRoutes.length }} 个会话</span>
      <div v-if="!compact && pages>1" class="pager">
        <button @click="page=(page+pages-1)%pages" aria-label="上一组"><el-icon><ArrowLeft/></el-icon></button>
        {{ page+1 }} / {{ pages }}
        <button @click="page=(page+1)%pages" aria-label="下一组"><el-icon><ArrowRight/></el-icon></button>
      </div>
      <button v-if="!compact && ordered.length>leaves.length" class="more" @click="openNode('all')">查看全部 {{ ordered.length }} 个节点 <el-icon><ArrowRight/></el-icon></button>
      <span v-else class="node-count"><el-icon><Connection/></el-icon>{{ ordered.length }} 个节点</span>
    </footer>

    <el-dialog v-model="showDialog" class="monitor-dialog" :title="dialogTitle" width="min(540px,90vw)" :lock-scroll="false">
      <div v-if="panel==='catalog'" class="catalog-grid">
        <span v-for="m of catalog" :key="m" :class="modelKind(m)"><i></i>{{ pretty(m) }}</span>
        <p v-if="!catalog.length">暂无目录数据</p>
      </div>
      <div class="node-sheet" v-for="n in selection" :key="n.code" :class="n.kind">
        <div class="sheet-head"><strong>{{ n.name }}</strong><span :class="n.status">{{ n.kind==='direct'?'不自动换号':stateName[n.status] }}</span></div>
        <p v-if="n.kind==='direct'">使用 Codex 当前登录的 OpenAI 账号。要使用订阅账号池，请在 Codex Router 下新建会话。</p>
        <template v-else>
          <div class="quota" v-if="n.quota">
            <span v-for="[key,name] of [['short','5 小时剩余'],['week','周额度剩余']]" :key="key">
              {{ name }} <b>{{ percent(n.quota[key]) }}</b>
              <i v-if="n.quota[key]!=null"><em :style="{width:percent(n.quota[key])}"></em></i>
            </span>
          </div>
          <p v-if="n.until" class="resets">预计 {{ reset(n.until) }} 恢复</p>
          <p v-if="n.quota?.updated">额度记录于 {{ reset(n.quota.updated) }}</p>
        </template>
        <div v-if="n.used.length" class="using"><b>本轮已用</b>{{ n.used.map(pretty).join(' · ') }}</div>
        <details v-if="n.models?.length" :open="panel===n.code">
          <summary>{{ n.models.length }} 个模型</summary>
          <div class="catalog-grid"><span v-for="m of n.models" :key="m"><i></i>{{ pretty(m) }}</span></div>
        </details>
      </div>
    </el-dialog>
  </section>
</template>

<script setup>
import { computed, ref, onBeforeUnmount, onMounted, watch, nextTick } from 'vue';
import SessionCore from './SessionCore.vue';
import BranchToggle from './BranchToggle.vue';
import BranchIndent from './BranchIndent.vue';
import { pretty, modelKind, clock, formatted } from './useSessionMonitor.js';
import { clamp, graphNodes, kindName, percent, rect, stateName, treeCards, useTransfers, wires } from './useRouteGraph.js';

const props=defineProps({routes:Array,roster:Array,desktop:Object,recent:Array,focusId:String,motion:Boolean,total:Number,branchCount:Number,branches:Boolean});
const emit=defineEmits(['inspect','select','log','toggle-branch','branches','choose-model']);
const plane=ref(),width=ref(0),height=ref(0),compact=ref(false),page=ref(0),hover=ref(''),gaze=ref({x:4,y:0});
const registry=ref(),scrollTop=ref(0);
const visibleRoutes=computed(()=>props.routes.filter(r=>!r.concealed));
const parents=computed(()=>props.routes.filter(r=>r.descendants));
const anyFolded=computed(()=>parents.value.some(r=>r.closed));
const hasTree=computed(()=>props.routes.some(r=>r.branchLabel));
const canvasHeight=computed(()=>hasTree.value ? Math.max(height.value,visibleRoutes.value.length*72+12) : height.value);
const centerY=computed(()=>height.value/2+Math.min(scrollTop.value,canvasHeight.value-height.value));
const focused=computed(()=>{
  const id=hover.value||props.focusId;
  const node=props.routes.find(r=>r.id===id);
  return node?.concealed ? node.ancestors.find(key=>props.routes.some(r=>r.id===key && r.closed)) : id;
});
const lineage=computed(()=>new Set(props.routes.find(r=>r.id===focused.value)?.ancestors || []));
function toggleTree(){
  const expand=anyFolded.value;
  parents.value.filter(r=>r.closed===expand).forEach(r=>emit('toggle-branch',r.id));
}
function routeTitle(r){
  return [r.name,r.branchLabel,r.origin?'父会话 · '+r.origin:r.isBranch?'父会话不在当前索引中':'',
    r.state,r.model,r.channel,r.identity].filter(Boolean).join(' · ');
}
watch([compact,()=>props.branches],()=>{
  hover.value='';page.value=0;scrollTop.value=0;
  if(plane.value)plane.value.scrollTop=0;
  if(registry.value)registry.value.scrollTop=0;
});
watch(()=>props.focusId,async id=>{
  await nextTick();
  const box=compact.value?registry.value:plane.value;
  const row=box?.querySelector('[data-route="'+id+'"]');
  if(!row || !box)return;
  const bounds=box.getBoundingClientRect(),item=row.getBoundingClientRect();
  const top=bounds.top+(compact.value?40:0);
  if (item.top<top) box.scrollTop+=item.top-top;
  else if(item.bottom>bounds.bottom)box.scrollTop+=item.bottom-bounds.bottom;
});
const {active,end}=useTransfers(props);
const catalog=computed(()=>props.desktop?.models || [...new Set(props.roster.flatMap(n=>n.models||[]))]);
const poolTitles = {chatgpt:'订阅可用',deepseek:'DeepSeek 可用',mimo:'MiMo 可用'};
const pools=computed(()=>Object.entries(poolTitles).map(([kind,title])=>{
  const members=props.roster.filter(n=>n.kind===kind);
  return {kind,members,title,ready:members.filter(n=>n.status==='ready').length};
}).filter(pool => pool.members.length));
const panel=ref(''),showDialog=ref(false);
const nodes=computed(()=>graphNodes(props.routes,props.roster));
const selection=computed(()=>nodes.value.filter(n=>[n.code,n.kind,'all'].includes(panel.value)));
const dialogTitle=computed(()=>({catalog:'合并模型目录',chatgpt:'ChatGPT 订阅账号',deepseek:'DeepSeek API 节点',mimo:'MiMo Token Plan 节点',all:'全部节点'})[panel.value] || kindName[selection.value[0]?.kind] || '节点详情');
function openNode(key){panel.value=key;showDialog.value=true;}
function beginModelDrag(id,event){
  event.dataTransfer?.setData('application/x-router-session',id);
  if(event.dataTransfer) event.dataTransfer.effectAllowed='move';
}
function dropModel(node,event){
  const id=event.dataTransfer?.getData('application/x-router-session');
  if(id) emit('choose-model',{id,preferredModel:node.models?.[0] || ''});
}
function reset(time){
  const d=new Date(time);
  return (new Date().toDateString()===d.toDateString()?'':d.toLocaleDateString('zh-CN',{month:'numeric',day:'numeric'})+' ')+clock(time).slice(0,5);
}
function look(e){
  if(!props.motion) return;
  const b=plane.value.getBoundingClientRect();
  gaze.value={x:clamp(-16,(e.clientX-b.left-source.value.x)/b.width*50,17),y:clamp(-24,(e.clientY-b.top-b.height/2)/b.height*65,24)};
}
const source=computed(()=>({x:width.value*(hasTree.value ? .117 : .153),y:centerY.value,
  radius:clamp(28,Math.min(width.value*.041,height.value*.139),62)}));
const capacity=computed(()=>clamp(1,Math.floor(height.value/68),6));
const pages=computed(()=>hasTree.value?1:Math.max(1,Math.ceil(visibleRoutes.value.length/capacity.value)));
watch(pages,n=>{page.value=Math.min(page.value,n-1);});
watch([()=>props.focusId,capacity],([id])=>{
  if(hasTree.value)return;
  const i=visibleRoutes.value.findIndex(r=>r.id===id);
  if(i>=0) page.value=Math.floor(i/capacity.value);
});
const cards=computed(()=>{
  const w=width.value,h=height.value, size=capacity.value, start=page.value*size;
  if(hasTree.value) return treeCards(visibleRoutes.value,w,canvasHeight.value);
  const batch=visibleRoutes.value.slice(start,start+size);
  const space=Math.min(h/Math.max(1,batch.length),112);
  return batch.map((r,i)=>({...r,x:w*.438,y:h/2+(i-(batch.length-1)/2)*space,
    w:clamp(164,w*.218,315),h:Math.min(84,space-10)}));
});
const ordered=computed(()=>{
  const shown=new Set(cards.value.map(r=>r.id));
  const weight=n=>n.active.some(a=>shown.has(a.session))?2:n.active.length?1:0;
  const all=[...nodes.value];
  // The direct endpoint stays outside the account pools.
  if(all.length*56>height.value) all.sort((a,b)=>weight(b)-weight(a));
  return all;
});
const leaves=computed(()=>{
  const w=width.value,h=height.value, capacity=Math.max(1,Math.floor(h/56));
  const list=ordered.value.slice(0,capacity);
  const step=Math.min(105,h/list.length), nodeWidth=clamp(180,w*.218,310);
  return list.map((n,i)=>{
    const dist=i-(list.length-1)/2, bend=2*dist/Math.max(1,list.length-1);
    const card=cards.value.find(r=>r.id===focused.value && n.active.some(a=>a.session===r.id))
      || cards.value.find(r=>n.active.some(a=>a.session===r.id));
    const margin=hasTree.value ? .028+.028*bend*bend : .036+.056*bend*bend;
    return {...n,x:w-nodeWidth/2-w*margin,y:centerY.value+step*dist,w:nodeWidth,h:Math.min(73,step-5),
      lit:!!card && card.id===focused.value,color:card?.color||'var(--tone)'};
  });
});
const lines=computed(()=>wires(cards.value,leaves.value,source.value,focused.value)
  .sort((a,b)=>Number(a.picked)-Number(b.picked)));
const interchanges=computed(()=>lines.value.filter(l=>l.proxy));
let observer;
onMounted(()=>{
  observer=new ResizeObserver(([entry])=>{
    const {width:w,height:h}=entry.contentRect;
    if(w&&h){width.value=w;height.value=h;}
  });
  observer.observe(plane.value);
});
onBeforeUnmount(()=>observer?.disconnect());
</script>

<style scoped>
.scope {
  display:flex; isolation:isolate; position:relative; flex-direction:column; overflow:hidden; min-width:0;
  --beam:#80e4d5; --out:#ffda90; --in:#70f8da; --edge:rgba(166,229,217,.16);
  --pad:clamp(16px,2cqw,36px);
  background:
    radial-gradient(ellipse 55% 96% at 65% 50%,#417f7975 0%,#23645d30 63%,transparent 89%),
    radial-gradient(ellipse 51% 68% at 34% 46%,#264f5447,transparent 93%),#081716;
}
.scope:before { content:''; z-index:-1; position:absolute; inset:0; pointer-events:none;
  background-image:radial-gradient(#a0dac81a .8px,transparent .95px);
  background-size:21px 21px; mask-image:linear-gradient(transparent,#000 27% 76%,transparent); }
.overview,.map-head,.metric,.modes,.modes button,.map-foot,.legend,.legend span,.pager,.pager button,.more,.node-count,
.endpoint-top,.node-top,.node-foot,.model,.sheet-head,.catalog-grid span,.relay { display:flex; align-items:center; }
.map-head { padding:16px var(--pad) 4px; gap:18px; position:relative; z-index:3; }
.overview { gap:0; flex:1; height:60px; background:linear-gradient(97deg,#23413f8c,#223f3b8f); border:1px solid var(--edge); border-radius:12px; }
.metric { position:relative; min-width:0; flex:1 1 0; gap:8px; padding:0 1.1cqw; height:100%;
  color:#b7cfcb; font-size:13px; white-space:nowrap; border-radius:10px; transition:background .2s,color .2s; }
.metric:first-child { --tone:#ccb4ff; }
.metric:last-child { --tone:#ffd494; }
.metric+.metric:before { position:absolute; content:''; left:0; width:1px; height:49%; background:var(--edge); }
.metric:hover { background:#b0fbe509; color:#f3fffe; }
.metric b { font:650 23px/1 'DIN Alternate', var(--display); color:white; white-space:nowrap; }
.metric b small { color:#a4bfb9; font:500 13px var(--display); }
.metric .el-icon { font-size:17px; color:var(--tone); }
.ticks { display:flex; align-items:center; gap:3px; margin-left:auto; height:15px; justify-content:flex-end; max-width:32%; flex:1; min-width:0; overflow:hidden; }
.ticks i { background:var(--tone); height:5px; min-width:1px; border-radius:3px; flex:1; max-width:19px; }
.ticks i.cooldown,.ticks i.exhausted { background:repeating-linear-gradient(120deg,#fac983 0 2px,#fbc68733 2px 4px); }
.ticks i.disabled,.ticks i.disconnected { background:#78968e; }
.ticks i.error { background:#f69297; }
.ticks i.running { background:#8dece5; }
.recent .ticks { gap:2px; }
.recent .ticks i { max-width:4px;height:10px; }
.modes { background:#162c2b; padding:3px; border-radius:9px; border:1px solid var(--edge); }
.modes button { width:74px; gap:6px; height:34px; font-size:17px; justify-content:center; color:#9db9b6; border-radius:6px; }
.modes button span { font-size:13px; }
.modes .lit { background:#30514a; color:#a2f7e7; box-shadow:0 0 0 1px #c7fff311 inset; }
.modes button:hover,.pager button:hover,.more:hover { color:white; background:#356058; }
.family-tools,.family-tabs,.family-tools button { display:flex; align-items:center; }
.family-tools { padding:6px var(--pad) 0; gap:16px; justify-content:space-between; }
.family-tabs { gap:16px; }
.family-tools button { justify-content:center; min-height:32px; color:var(--sub); gap:7px; font-size:13px; position:relative; }
.family-tabs button[aria-pressed=true] { color:var(--ice); font-weight:600; }
.family-tabs button[aria-pressed=true]::after { content:''; position:absolute; bottom:0; left:0; right:0; height:2px; border-radius:5px; background:var(--ice); }
.family-tabs b { font:600 12px var(--mono); }
.family-tabs i:not(.el-icon) { background:currentColor; width:6px; height:6px; border-radius:50%; box-shadow:0 0 8px currentColor; }
.family-tools button:hover { color:var(--ink); }
.family-tools .el-icon { font-size:15px; }
.plane { position:relative; flex:1; min-height:0; margin:12px 0 0; }
.family-tools+.plane { margin-top:4px; }
.plane.family { overflow-y:auto; overflow-x:hidden; }
.canvas { position:relative; width:100%; }
.wires { position:absolute; inset:0; overflow:visible; pointer-events:none; }
.wire { stroke:var(--beam); fill:none; stroke-linecap:round; stroke-linejoin:round; }
.trace { stroke-width:1.6; opacity:.55; transition:stroke-opacity .25s; }
.root .trace { stroke-dasharray:1 7; stroke-width:2.1; }
.fork .trace { stroke-width:1.7; opacity:.85; }
.aura { stroke-width:7; filter:blur(5px); opacity:.2; }
.selected .trace { opacity:1; stroke:color-mix(in srgb,var(--beam) 66%,white); }
.selected:not(.root) .trace { stroke-width:2; }
.standby .trace { stroke-dasharray:1 6; stroke-width:1.5; opacity:.42; }
.pulse { stroke:var(--out); stroke-width:3.3; stroke-dasharray:11 114; filter:drop-shadow(0 0 4px var(--out));
  animation:send .45s linear both; }
.pulse.back { stroke:var(--in); filter:drop-shadow(0 0 4px var(--in)); animation-direction:reverse; }
@keyframes send { 0%{stroke-dashoffset:11;opacity:0} 12%,81%{opacity:1} 100%{stroke-dashoffset:-100;opacity:0} }
.relay { position:absolute; transform:translate(-50%,-50%); width:26px; height:26px; border-radius:50%; font-size:15px;
  justify-content:center; background:#18332f; border:1px solid var(--beam); color:var(--beam); box-shadow:0 0 15px #83fff33b; }
.relay small { position:absolute; top:calc(100% + 4px); white-space:nowrap; font-size:11px; color:#ceedeb; }
.hub,.endpoint,.leaf { position:absolute; }
.hub { z-index:1; }
.endpoint,.leaf { --wash:color-mix(in srgb,var(--beam) 12%,#172d2b);
  display:flex; flex-direction:column; justify-content:center; gap:7px; text-align:left; border:1px solid transparent;
  border-radius:9px; padding:0 clamp(10px,1.15cqw,20px); font-size:14px; outline-offset:3px;
  transition:box-shadow .23s,background-color .22s,border-color .23s; }
.endpoint { box-shadow:inset 3px 0 var(--beam),0 6px 20px #040e1017; background:#152e2f; border-color:#b6f0e71c;
  flex-direction:row;align-items:center;padding:0;gap:0;animation:appear .21s ease-out; }
@keyframes appear { from { opacity:.35; transform:translateX(-5px); } }
.endpoint .open-session { display:flex;flex-direction:column;min-width:0;justify-content:center;text-align:left;
  border-radius:inherit;gap:7px;flex:1;height:100%;padding:0 clamp(10px,1.15cqw,20px); }
.endpoint .fork-toggle { margin-right:10px; }
.endpoint.relativeRow { background:#142726;box-shadow:inset 2px 0 #678781;border-color:#8aafa841;color:#bbcfcb; }
.endpoint.ancestor { border-color:#80bdae99; }
.endpoint.child .endpoint-top .el-icon { color:#bcb0f1; }
.endpoint .ended { margin-left:auto;font-size:11px;color:#a1b8b4; }
.endpoint .branch-label { color:#c6bdf5; overflow:hidden;white-space:nowrap;text-overflow:ellipsis;max-width:44%;
  font-size:11px;line-height:17px;padding-inline:5px;border-radius:4px;flex:none;background:#bfa6f318; }
.endpoint:not(.child) .branch-label { background:#95daca13;color:#acdbd2; }
.endpoint .model-name { overflow:hidden;white-space:nowrap;text-overflow:ellipsis; }
.model-link { cursor:pointer; border-radius:4px; }
.model-link:hover,.model-link:focus-visible { color:#fff; text-decoration:underline; text-underline-offset:3px; }
.model-link:focus-visible { outline:2px solid #7afcd7; outline-offset:2px; }
.endpoint .model small { flex:none; }
.endpoint.small .open-session { gap:4px; }
.endpoint.chosen,.leaf.lit {
  border:1px solid color-mix(in srgb,var(--beam) 80%,white);
  box-shadow:0 0 0 1px color-mix(in srgb,var(--beam) 12%,transparent),0 0 25px color-mix(in srgb,var(--beam) 17%,transparent),inset 0 0 17px #e6ffff06;
  background:linear-gradient(116deg,var(--wash),#142a2ce6);
}
.endpoint.chosen { border-left-width:3px; }
.endpoint-top,.node-top,.node-foot,.model { width:100%; min-width:0; position:relative; white-space:nowrap; gap:9px; }
.endpoint-top strong,.node-top strong,.node-foot span,.grid-row strong,.grid-row small,.model { text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.endpoint-top strong,.node-top strong { font-weight:570; font-size:clamp(14px,1.1cqw,17px); }
.endpoint-top .el-icon,.node-top .el-icon { flex:none; font-size:16px; color:var(--beam); }
.endpoint-top time { margin-left:auto; color:#b6d1ce; font:11px/1 var(--mono); letter-spacing:-.025em; }
.model { font-size:13px; color:var(--beam); gap:8px; }
.model i { display:block; width:6px; height:6px; border-radius:50%; flex:none; background:currentColor; box-shadow:0 0 10px currentColor; }
.model small { margin-left:auto; font-size:11px; color:#e8d6a0; }
.port { position:absolute; width:8px; height:8px; background:#eafffc; border:1px solid var(--beam); right:-4px; top:calc(50% - 4px);
  box-shadow:0 0 10px var(--beam); border-radius:50%; }
.leaf { background:#13292877; border-color:#caebe80f; padding-left:clamp(14px,1.2cqw,21px); gap:5px; }
.leaf.linked:not(.lit) { border-color:color-mix(in srgb,var(--beam) 45%,transparent); }
.leaf:hover,.endpoint:hover { background-color:var(--wash); border-color:var(--beam); }
.leaf .jack { position:absolute; left:-5px; top:calc(50% - 4px); width:8px; height:8px;
  border-radius:50%; box-shadow:0 0 0 4px #b0efdb12; background:#a9cebf; }
.leaf.linked .jack { background:white; box-shadow:0 0 0 4px #c7fff12b,0 0 14px var(--beam); }
.leaf.exhausted .jack,.leaf.cooldown .jack { background:#f3bd72; }
.leaf.disabled .jack { background:#8b9f9f; }
.node-top strong { font-size:clamp(13px,1cqw,16px); }
.node-top small,.node-foot small { font-size:11.5px; margin-left:auto; flex:none; color:#a5c5bf; }
.node-top strong+.chevron { margin-left:auto; }
.node-top .chevron { color:#8caea6; font-size:12px; }
.node-top small { color:var(--tone); }
.node-foot { color:#a1beb9; font-size:12.5px; }
.linked .node-foot { color:var(--beam); }
.leaf.exhausted small,.leaf.cooldown small,.sheet-head :is(.cooldown,.exhausted),.resets { color:#ffca7c; }
.leaf.disabled small,.sheet-head .disabled { color:#f0959a; }
.small { gap:3px; }
.small .node-foot,.small .model { font-size:12px; }
.map-foot { position:relative; z-index:2; padding:9px var(--pad) 13px; height:43px; font-size:12px; color:var(--sub); justify-content:space-between; }
.legend { gap:20px; }
.legend span,.node-count,.more { gap:8px; }
.node-count .el-icon,.more .el-icon { font-size:15px; }
.legend i { width:23px; height:3px; border-radius:5px; background:linear-gradient(90deg,transparent,var(--out)); }
.feedback i { background:linear-gradient(90deg,var(--in),transparent); }
.standby-key i { background:none; border-top:2px dotted var(--sub); }
.fork-key i { width:14px; height:9px; background:none; border-radius:0 0 0 6px; border:solid #83cabb; border-width:0 0 1.5px 1.5px; }
.pager { font:12px var(--mono); position:absolute; left:44%; transform:translateX(-50%); gap:4px; }
.pager button { width:31px; height:30px; border-radius:6px; justify-content:center; font-size:15px; }
.registry { display:flex; flex-direction:column; flex:1; min-height:0; padding:10px var(--pad) 0; }
.registry-body { overflow:auto; flex:1; container-type:size; border:1px solid var(--edge); border-radius:10px; background:#0c211fc2; }
.grid-row { display:grid; align-items:center; width:100%; min-width:745px;
  grid-template-columns:minmax(230px,1.65fr) 70px minmax(137px,1fr) minmax(72px,.4fr) minmax(94px,.58fr) 84px;
  gap:clamp(10px,1.65cqw,32px); text-align:left; font-size:14px; padding:0 16px; }
.grid-row>* { min-width:0; }
/* Fit four rows and the 40px header on a short desktop without clipping the last node. */
.record { min-height:clamp(52px,calc(25cqh - 10px),68px); cursor:pointer; border-bottom:1px solid #a6e5d915; }
.record:last-child { border-bottom:none; }
.record.relativeRow { color:#acc8c1; }
.record.chosen { background:linear-gradient(90deg,#67efce15,#8efbec09); box-shadow:inset 3px 0 var(--beam); }
.record:hover { background-color:#8efbec0d; }
.grid-head { position:sticky;top:0;z-index:1;height:40px;background:#1b3834;color:var(--sub);font-size:12px; }
.grid-head :nth-child(n+4),.number,.grid-row time { text-align:right; }
.number,.grid-row time { font:13px var(--mono); font-variant-numeric:tabular-nums; }
.grid-row time { color:#abc9c4; }
.tree-column,.row-title,.state { display:flex; align-items:center; }
.tree-column { align-self:stretch; gap:6px; --indent:clamp(16px,2cqw,28px); }
.row-title { flex:1; min-width:0; height:100%; text-align:left; gap:10px; }
.row-title>span { min-width:0; }
.row-title .el-icon { flex:none; color:var(--beam); font-size:17px; }
.child .row-title .el-icon,.child .row-title b { color:#c2b3f0; }
.row-title b { margin-right:9px; color:#b0d9d2; font-weight:500; }
.grid-row small,.grid-row strong { display:block; font-weight:500; }
.grid-row small { margin-top:4px; font-size:12px; color:var(--sub); }
.route-column strong { color:var(--tone); }
.relativeRow .route-column strong { color:#afc6c2; }
.state { color:var(--sub); gap:7px; white-space:nowrap; font-size:12px; }
.state i { width:6px; height:6px; border-radius:50%; border:1px solid currentColor; }
.state.live { color:#85ebc6; }
.state.live i { background:currentColor; box-shadow:0 0 8px currentColor; }
.node-sheet { border-top:1px solid var(--line); padding:16px 0; }
.node-sheet p,.using,.node-sheet summary { margin-top:10px; font-size:13px; line-height:1.6; }
.sheet-head { font-size:14px; color:var(--ink); justify-content:space-between; gap:12px; overflow-wrap:anywhere; }
.sheet-head span { font-size:12px; color:var(--tone); }
.using b { margin-right:10px; color:var(--tone); }
.node-sheet summary { cursor:pointer; color:var(--ink); }
.catalog-grid,.quota { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:9px; padding:10px 0 0; }
.catalog-grid span,.quota span { background:#193332; padding:13px; border-radius:7px; color:#b7cfcd; gap:9px; font-size:13px; }
.catalog-grid i { width:6px; height:6px; border-radius:50%; background:var(--tone); }
.quota b { float:right; color:var(--tone); }
.quota i,.quota em { display:block; background:#345653; height:4px; border-radius:4px; }
.quota i { margin-top:9px; }
.quota em { background:var(--tone); }
@container (width < 1390px) {
  .catalog .ticks,.recent .ticks { display:none; }
}
@container (width < 1160px) {
  .metric { gap:7px; font-size:12px; }
  .ticks { gap:2px; }
  .ticks,.node-top .chevron { display:none; }
  .metric { justify-content:center; padding:0 5px; }
  .node-top,.node-foot,.endpoint-top { gap:6px; }
  .leaf small,.endpoint time { font-size:10.5px; }
}
@container (width < 1040px) {
  .modes button { width:37px; }
  .modes button span { display:none; }
  .endpoint .open-session { padding-inline:9px; }
  .endpoint .fork-toggle { margin-right:6px; }
  .endpoint .ended { font-size:10px; }
  .endpoint .model { gap:5px; }
  .grid-row { padding-inline:10px; font-size:13px; }
  .grid-row .number,.grid-row time { font-size:12px; }
  .legend { gap:12px; }
  .ticks,.endpoint-top time,.node-top .el-icon,.metric .el-icon { display:none; }
  .node-foot,.model { font-size:12px; }
  .metric { justify-content:center; font-size:12px; padding:0 6px; }
  .metric b { font-size:19px; }
  .map-head { gap:8px; }
  .node-foot small { font-size:10px; }
  .model small { display:none; }
}
@container (width < 730px) {
  .recent,.node-foot small,.node-top small,.node-top .el-icon { display:none; }
}
@media(max-height:800px){
  .map-head { padding-top:10px; }
  .overview { height:47px; }
  .map-foot { height:36px; padding-block:6px 9px; }
  .plane { margin-top:6px; }
}
</style>
