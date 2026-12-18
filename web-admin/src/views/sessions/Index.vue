<template>
  <div ref="screen" class="monitor" :class="{ immersive, 'without-sidebar':collapsed, frozen:!motion }">
    <header class="monitor-head">
      <div class="brand">
        <button class="icon fold-control" :title="collapsed?'展开会话列表':'收起会话列表'" :aria-label="collapsed?'展开会话列表':'收起会话列表'"
          :aria-expanded="!collapsed" aria-controls="session-list" @click="collapsed=!collapsed">
          <el-icon><Expand v-if="collapsed"/><Fold v-else/></el-icon>
        </button>
        <h1>会话监控</h1>
        <span v-if="snapshot?.desktop?.provider" class="wordmark" :class="{warn:snapshot.desktop.provider!=='codex-router'}" title="从本机配置读取，已有会话沿用原提供商">新会话默认 <b>{{ providerName(snapshot.desktop.provider) }}</b></span>
      </div>
      <nav class="controls" aria-label="大屏控制">
        <span class="sync" :class="{ bad: failed || unavailable, paused:paused || !snapshot }" role="status">
          <i></i>{{ failed?'已断开':paused?'已暂停':!snapshot?'连接中':unavailable?'数据受限':'实时同步' }}
        </span>
        <time class="ticker">{{ clock(at) }}</time>
        <i class="divider"></i>
        <button class="icon" :title="hidden?'显示会话名称和节点备注':'隐藏会话名称和节点备注'" :aria-label="hidden?'显示会话名称和节点备注':'隐藏会话名称和节点备注'"
          :aria-pressed="hidden" @click="togglePrivacy"><el-icon><Hide v-if="hidden"/><View v-else/></el-icon></button>
        <button class="icon" :title="paused?'继续刷新':'暂停刷新'" :aria-label="paused?'继续刷新':'暂停刷新'" @click="toggle">
          <el-icon><VideoPlay v-if="paused"/><VideoPause v-else/></el-icon>
        </button>
        <button class="icon" title="立即刷新" aria-label="立即刷新" :disabled="busy" @click="load">
          <el-icon><RefreshRight /></el-icon>
        </button>
        <button class="icon" title="监控与选模说明" aria-label="监控与选模说明" @click="guide=true"><el-icon><QuestionFilled/></el-icon></button>
        <button class="icon" :title="immersive?'退出全屏':'全屏'" :aria-label="immersive?'退出全屏':'全屏'" @click="toggleFull">
          <el-icon><Close v-if="immersive"/><FullScreen v-else/></el-icon>
        </button>
      </nav>
    </header>
    <div v-if="failed || unavailable" role="alert" class="warning">
      <el-icon><Warning/></el-icon>
      {{ failed ? (snapshot?'连接中断 · 上次同步 '+clock(snapshot.at):'无法连接路由服务') : '会话索引暂不可用 · 仅展示已获取的数据' }}
      <button @click="load">重试</button>
    </div>
    <section v-if="snapshot" class="model-routing-hint" :class="{ enabled: routingEnabled }" aria-live="polite">
      <span class="hint-badge">{{ routingEnabled ? '路由选模' : '当前为直连' }}</span>
      <div class="hint-copy">
        <strong>{{ routingEnabled ? '点击模型名称，或拖动模型到右侧厂商节点' : '先把 Codex 新会话切到「路由」' }}</strong>
        <p v-if="routingEnabled">仅「路由」会话支持按会话切换厂商模型。拓扑图中的模型名称可点击选择，也可以拖到 DeepSeek、MiMo 等厂商节点预选。</p>
        <p v-else>当前是 {{ providerName(snapshot.desktop?.provider) }}，直连会话没有厂商模型切换入口。请先到系统与路由配置接入「路由」。</p>
      </div>
      <router-link v-if="!routingEnabled" class="hint-action" to="/settings">去配置路由</router-link>
    </section>

    <div class="workspace">
      <aside id="session-list" :inert="collapsed" :aria-hidden="collapsed" aria-label="会话列表">
        <div class="drawer">
          <div class="rail-head">
            <h2>会话列表</h2>
            <button v-if="pin" class="icon locate" title="跟随最新" aria-label="跟随最新" @click="follow">
              <el-icon><Aim/></el-icon>
            </button>
            <button class="icon" aria-label="隐藏侧栏" title="隐藏侧栏" @click="collapsed=true"><el-icon><ArrowLeft/></el-icon></button>
          </div>
          <div class="finder">
            <el-input v-model="filter" clearable :prefix-icon="Search" placeholder="搜索会话、模型或节点" aria-label="搜索会话、模型或节点" />
          </div>
          <div class="filters">
            <button :class="{ active:!onlyLive }" :aria-pressed="!onlyLive" @click="onlyLive=false">全部<span>{{ rows.length }}</span></button>
            <button :class="{ active:onlyLive }" :aria-pressed="onlyLive" @click="onlyLive=true">进行中<span>{{ total ?? '—' }}</span></button>
          </div>
          <div class="session-list" ref="scrollList">
            <div v-for="r in rail" :key="r.id" class="rail-row" :data-depth="r.depth">
              <BranchIndent :node="r" :limit="3"/>
              <button :data-row="r.id" class="session"
                :class="[route(r).type, {selected:r.id===focus?.id, live:running(r)}]"
                :aria-pressed="r.id===focus?.id" :title="label(r)" @click="pick(r.id)">
                <span class="status-dot" :class="r.status" :aria-label="status(r)" :title="status(r)"></span>
                <span class="name ellipsis">{{ label(r) }}</span>
                <span class="subline">
                  <span v-if="r.branchLabel" class="rail-kind">{{ r.branchLabel }}</span>
                  <span v-else class="ellipsis">{{ pretty(chosen(r)) }}</span>
                  <span v-if="running(r)" class="live-clock">{{ timeFor(r) }}</span>
                  <time v-else>{{ stamp(r.updated) }}</time>
                </span>
              </button>
              <BranchToggle v-if="r.descendants && !filter.trim()" :node="{...r,name:label(r)}" @toggle="toggleBranch"/>
            </div>
            <p v-if="!list.length" class="empty">{{ filter?'没有匹配的会话':onlyLive?'暂无进行中的会话':snapshot?'暂无会话':'正在同步' }}</p>
          </div>
        </div>
      </aside>

      <main ref="viewport" tabindex="0" aria-label="实时路由与会话详情" :class="{ populated:cards.length }"
        :style="{ '--deck-room': (70 + Math.min(3,cards.length)*86)+'px' }">
        <RouteMap :routes="routes" :roster="roster" :recent="requests" :desktop="snapshot?.desktop" :total="total" :motion="motion" :focus-id="focus?.id"
          :branch-count="tree.count" :branches="branches" @branches="setBranches" @toggle-branch="toggleBranch"
          @select="pick($event,true)" @inspect="inspectRunning" @log="openLog" @choose-model="openModelPicker"/>
        <section v-if="cards.length" class="session-deck" aria-label="会话详情">
          <header class="deck-head">
            <h2><el-icon><DataLine/></el-icon>进行中的会话 <span>{{ active.length }}</span></h2>
            <div class="deck-actions">
              <button v-if="pin" class="text-button follow" @click="follow"><el-icon><Aim/></el-icon>跟随最新</button>
              <button type="button" class="text-button all" @click="toggleAll">
                <el-icon><ArrowUp v-if="allOpen"/><ArrowDown v-else/></el-icon>{{ allOpen?'全部收起':'全部展开' }}
              </button>
              <button class="text-button top" aria-label="回到顶部" title="回到顶部" @click="toTop"><el-icon><Top/></el-icon></button>
            </div>
          </header>
          <template v-for="row in cards" :key="row.id">
            <div v-if="!running(row)" class="history-head">
              <el-icon><Clock/></el-icon>已选历史会话
              <button class="text-button" aria-label="关闭历史会话" title="关闭历史会话" @click="follow"><el-icon><Close/></el-icon></button>
            </div>
            <SessionCard :row="row" :selected="focus?.id===row.id" :open="expanded.has(row.id)" :name="label(row)" :elapsed="timeFor(row)"
              :color="colorFor(row)" :info="route(row)" :detail="detailsFor(row)"
              :branch-label="tree.index.get(row.id)?.branchLabel" :origin="originLabel(row)" @origin="pick(row.parentId,true)"
              :nodes="nodes" :hidden="hidden" :offline="failed || paused" :can-choose="canChoose(row)"
              @toggle="toggleCard" @pin="select" @refresh="load" @log="openSessionLog" @choose-model="openModelPicker"/>
          </template>
        </section>
      </main>
    </div>

    <SessionModelChooser
      v-model="modelPickerOpen"
      :row="modelPickerRow"
      :models="snapshot?.routeModels || []"
      :preferred="modelPickerPreferred"
      :offline="failed || paused"
      @saved="load"
    />

    <el-dialog v-model="log" class="monitor-dialog" title="路由记录" width="min(920px, 90vw)" :lock-scroll="false">
      <div class="log-tools">
        <el-input v-model="requestFilter" clearable :prefix-icon="Search" placeholder="搜索请求、节点或模型" aria-label="搜索路由记录"/>
        <button v-if="focus" class="text-button" :aria-pressed="localOnly" @click="localOnly=!localOnly">
          <el-icon><CircleCheckFilled v-if="localOnly"/><CircleCheck v-else/></el-icon>当前会话
        </button>
      </div>
      <div class="log-row log-caption"><span>会话 / 时间</span><span>请求模型</span><span>转发模型</span><span>节点</span><span>状态</span></div>
      <div class="log-body">
        <div v-for="q in filteredRequests" :key="q.id" class="log-row">
          <span>{{ q.session?'#'+q.session.slice(-6).toUpperCase():'未关联' }}<small>{{ clock(q.started) }}</small></span>
          <span>{{ q.model || '—' }}</span><span>{{ q.sent || '未转发' }}</span>
          <span>{{ q.nodeInfo.channel }}<small v-if="q.prior">{{ q.prior }} → {{ q.nodeInfo.label || '待分配' }}</small><small v-else>{{ q.nodeInfo.label }}</small></span>
          <span :class="{ error:q.status==='error' }">{{ result(q) }}<small v-if="didSwitch(q)" class="switched">已自动换号</small><small v-else-if="q.attempts>1">尝试 {{ q.attempts }} 次</small></span>
        </div>
        <p class="empty" v-if="!filteredRequests.length">暂无匹配记录</p>
      </div>
      <p class="hint">仅保留本次启动后两小时内最近 100 条请求。OpenAI 直连不经过 Router。</p>
    </el-dialog>

    <el-dialog v-model="guide" class="monitor-dialog" title="监控与选模" width="520px" :lock-scroll="false">
      <ul class="how">
        <li><b>合并菜单</b>在桌面端选择 Codex Router 后新建会话。点击「合并模型」查看当前可选模型。旧会话沿用原提供商。</li>
        <li><b>聊天分支</b>实时视图保留进行中会话的整棵分支树，灰色卡片不计入进行中。点「聊天分支」回看其他分支。箭头旁的数字是下级分支总数。仅显示本机可核实的聊天分支，子代理不计入。</li>
        <li><b>选择账号</b>选中 Router 的 GPT 会话，点击详情里的「账号 · 自动」指定首选。下次请求生效，当前回复不中断。选号只影响本会话，首选不可用时会自动换号。路由记录显示实际转发的账号。</li>
        <li><b>切换模型</b>只有「路由」会话支持按会话选厂商模型。拓扑图中点击模型名称打开选择器，或把模型名称拖到右侧厂商节点预选，保存后下一轮请求生效。</li>
        <li><b>节点</b>GPT 走已授权的 ChatGPT 订阅，额度用尽时优先切换到同模型账号。OpenAI 直连只用桌面端登录账号。DeepSeek 走 API，MiMo 走 Token Plan。涉及敏感内容请分开建会话。</li>
        <li><b>进行中</b>图下方按会话分别展示，点卡片可同时展开多条。点小球筛选活跃会话。中间是会话，右侧是本轮当前或最近一次调用的节点及其他已配置账号。虚线连接同模型备用账号。金色表示发送，绿色表示收到回复。直连仅能根据本机请求和回复记录判断。</li>
        <li><b>额度</b>点账号查看模型和最近一次额度记录。可用数量来自本地状态，横线表示暂时缺少数据。</li>
        <li><b>执行任务</b>按 Codex 记录的工具调用计数。柱形图显示最近 24 轮的调用次数，色条表示分类占比。累计 Token 来自本机会话统计，暂缺时显示横线。</li>
        <li><b>隐私</b>眼睛按钮可隐藏会话标题和节点备注。监控不展示对话正文。</li>
      </ul>
      <template #footer><el-button type="primary" @click="guide=false">知道了</el-button></template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, ref, nextTick, onMounted, onBeforeUnmount, watch } from 'vue';
import { Search } from '@element-plus/icons-vue';
import { useSessionMonitor, providerName, chosen, pretty, clock, result, running, status, didSwitch } from './useSessionMonitor.js';
import { transfers, palette } from './useRouteGraph.js';
import { sessionTree, flattenTree, withAncestors } from './sessionTree.js';
import BranchToggle from './BranchToggle.vue';
import BranchIndent from './BranchIndent.vue';
import RouteMap from './RouteMap.vue';
import SessionCard from './SessionCard.vue';
import SessionModelChooser from './SessionModelChooser.vue';

const { snapshot, busy, failed, paused, hidden, pin, filter, onlyLive, rows, active, nodes, requests,
    focus, detail, motion, total, at, timeFor, label, stamp, hubLabel, route, list, load, toggle, select } = useSessionMonitor();
const collapsed=ref(true);
const guide=ref(false),log=ref(false),requestFilter=ref(''),localOnly=ref(false);
const modelPickerOpen=ref(false),modelPickerRow=ref(null),modelPickerPreferred=ref('');
const screen=ref(null), immersive=ref(false),scrollList=ref(null),viewport=ref(null);
const unavailable=computed(()=>snapshot.value && snapshot.value.source!=='ready');
const routingEnabled=computed(()=>snapshot.value?.desktop?.provider==='codex-router');
const sortedActive=computed(()=>[...active.value].sort((a,b)=>a.started-b.started || a.id.localeCompare(b.id)));
const tree=computed(()=>sessionTree(rows.value,running));
const branches=ref(false), folded=ref(new Set());
const rail=computed(()=>{
  const matching=onlyLive.value || filter.value.trim()
    ? withAncestors(tree.value.index,list.value.map(r=>r.id)) : null;
  const selected=matching ? tree.value.roots.filter(root=>matching.has(root.id)) : tree.value.roots;
  if (matching && !filter.value.trim()) {
    return flattenTree(selected,folded.value).filter(r=>matching.has(r.id));
  }
  return flattenTree(selected,folded.value,matching);
});
const originLabel=row=>row.parentId && tree.value.index.has(row.parentId) ? label(tree.value.index.get(row.parentId)) : '';
const colors=computed(()=>new Map(sortedActive.value.map((r,i)=>[r.id,palette[i%palette.length]])));
const colorFor=r=>colors.value.get(r.id) || '#99b6b3';
function toggleBranch(id) {
  if(folded.value.has(id)) folded.value.delete(id);
  else folded.value.add(id);
}
function unfoldPath(id) {
  for (const parent of tree.value.index.get(id)?.ancestors || []) folded.value.delete(parent);
}
function setBranches(enabled){
  branches.value=enabled;
  if (!enabled && pin.value && !running(focus.value)) follow();
}
watch(tree,value=>{
  if(!value.count) branches.value=false;
  for(const id of folded.value) if(!value.index.has(id)) folded.value.delete(id);
});
const history=computed(()=>pin.value && focus.value?.id===pin.value && !running(focus.value) ? focus.value : null);
const cards=computed(()=>history.value ? [...sortedActive.value,history.value] : sortedActive.value);
const expanded=ref(new Set());
const allOpen=computed(()=>cards.value.every(r=>expanded.value.has(r.id)));
const detailsFor=row=>{
  const data=snapshot.value?.details?.[row.id];
  return data?.id===row.id ? data : detail.value?.id===row.id ? detail.value : null;
};
const canChoose=row=>!!(snapshot.value?.accountRouting && row.provider==='codex-router'
  && chosen(row)?.startsWith('gpt-') && snapshot.value.desktop?.models?.includes(chosen(row)));
function openModelPicker(payload) {
  const id=typeof payload==='string' ? payload : payload?.id;
  const row=rows.value.find(item=>item.id===id);
  if (!row || row.provider!=='codex-router') return;
  modelPickerRow.value=row;
  modelPickerPreferred.value=typeof payload==='object' ? (payload.preferredModel || '') : '';
  modelPickerOpen.value=true;
}
watch(cards,next=>{
  const ids=new Set(next.map(r=>r.id));
  for(const id of expanded.value) if(!ids.has(id)) expanded.value.delete(id);
});
function toggleAll(){
  expanded.value=allOpen.value ? new Set() : new Set(cards.value.map(row=>row.id));
}
function toggleCard(id){
  if(expanded.value.has(id)) expanded.value.delete(id);
  else pick(id,true);
}
function toTop(){viewport.value?.scrollTo({top:0,behavior:motion.value?'smooth':'instant'});}
function openSessionLog(id){select(id);openLog(true);}
function routeHistory(q){
  const prior=[...(q.priorNodes || [])];
  if(q.preferredNode && q.preferredNode!==q.node && !prior.includes(q.preferredNode)){
    prior.unshift(q.preferredNode);
  }
  return prior.map(code=>{
    if(code==='removed') return '已移除账号';
    const n=nodes.value.find(n=>n.code===code);
    return n ? hubLabel(n) : '节点 '+code.slice(-4).toUpperCase();
  }).join(' → ');
}
const families=computed(()=>{
  const {index,roots}=tree.value;
  if(branches.value) return roots.filter(r=>r.isBranch || r.descendants);
  const visible=new Set(sortedActive.value.map(r=>index.get(r.id)?.root));
  const pinned=index.get(pin.value);
  if(pinned && (pinned.isBranch || pinned.descendants)) visible.add(pinned.root);
  return [...visible].map(id=>index.get(id)).filter(Boolean);
});
const routes=computed(()=>flattenTree(families.value).map(r=>{
  const info=route(r);
  // 收起后的父会话仍保留在拓扑画布上，运行中的子会话则被隐藏。
  // 将这些子会话当前的转发挂到父卡片上，继续展示每条运行中的线路。
  const collapsedLinks=[];
  if (folded.value.has(r.id)) {
    const collect=(node)=>{
      if (node.live) {
        transfers(node,route).forEach((link,index)=>collapsedLinks.push({
          ...link, session:node.id, collapsedFrom:r.id,
          wire:r.id+'-'+node.id+'-'+(link.code || 'unknown')+'-'+index,
        }));
      }
      node.children?.forEach(collect);
    };
    r.children?.forEach(collect);
  }
  return {id:r.id, type:info.type, provider:r.provider, modelSlug:chosen(r), name:label(r), elapsed:timeFor(r), model:pretty(chosen(r)), channel:info.channel,
    parentId:r.parentId, isBranch:r.isBranch, branchLabel:r.branchLabel, depth:r.depth, guides:r.guides, ancestors:r.ancestors,
    descendants:r.descendants, closed:folded.value.has(r.id), concealed:r.ancestors.some(id=>folded.value.has(id)),
    live:r.live, liveCount:r.liveCount, state:status(r), color:colorFor(r), origin:originLabel(r),
    tools:detailsFor(r)?.tools ?? r.tools, tokens:r.tokens,
    identity:info.label, links:r.live ? transfers(r,route) : [], collapsedLinks, verified:info.confirmed,
    parallel:r.parallel?.length, attempts:r.request?.attempts || 0};
}));
const roster=computed(()=>nodes.value.map(n=>({...n,name:hubLabel(n)})));
const filteredRequests=computed(()=>{
  const term=requestFilter.value.trim().toLowerCase();
  return requests.value.filter(q=>!localOnly.value || q.session===focus.value?.id)
    .map(q=>({...q,nodeInfo:route({request:q}),prior:routeHistory(q)}))
    .filter(q=>[q.id,q.session,q.prior,q.nodeInfo.channel,q.nodeInfo.label,q.target,q.model,q.sent].join(' ').toLowerCase().includes(term));
});
function togglePrivacy(){ hidden.value=!hidden.value; filter.value='';requestFilter.value=''; }
async function pick(id,locate=false) {
  unfoldPath(id);
  const chosenNode=tree.value.index.get(id);
  if(branches.value && !chosenNode?.branchLabel) branches.value=false;
  if(locate && !chosenNode?.live) onlyLive.value=false;
  expanded.value.add(id);
  select(id);
  if (locate && !list.value.some(r=>r.id===id)) filter.value='';
  await nextTick();
  if (locate && !collapsed.value) {
    scrollList.value?.querySelector('[data-row="'+id+'"]')?.scrollIntoView({block:'nearest',behavior:motion.value?'smooth':'instant'});
  }
  const view=viewport.value;
  const card=view?.querySelector('[data-session-id="'+id+'"]');
  if (!card) return;
  // The scroll limit still reflects the collapsed row until the grid finishes opening.
  const transitions=card.querySelector('.reveal')?.getAnimations() || [];
  await Promise.allSettled(transitions.map(a=>a.finished));
  if(!card.isConnected || pin.value!==id || !expanded.value.has(id)) return;
  const bounds=view.getBoundingClientRect(), rect=card.getBoundingClientRect();
  const above=rect.top-bounds.top-14, below=rect.bottom-bounds.bottom+14;
  const delta=above<0 || rect.height>view.clientHeight-28 ? above : Math.max(0,below);
  if(delta) view.scrollBy({top:delta,behavior:motion.value && Math.abs(delta)<view.clientHeight?'smooth':'instant'});
}
function follow() { branches.value=false;select();filter.value='';onlyLive.value=false;unfoldPath(focus.value?.id);if(scrollList.value)scrollList.value.scrollTop=0; }
function inspectRunning(){
  branches.value=false;collapsed.value=false;filter.value='';onlyLive.value=true;select();
  for(const row of sortedActive.value)unfoldPath(row.id);
  if (scrollList.value) scrollList.value.scrollTop=0;
}
function openLog(selected=false){requestFilter.value='';localOnly.value=selected===true;log.value=true;}
async function toggleFull(){
  if (immersive.value){
    if(document.fullscreenElement===screen.value) await document.exitFullscreen().catch(()=>{});
    immersive.value=false;
    return;
  }
  immersive.value=true;
  try { await screen.value.requestFullscreen(); } catch { /* embedded browsers: focus mode */ }
}
function fullscreenChanged(){immersive.value=document.fullscreenElement===screen.value;}
function keyboard(e){
  if(e.key==='Escape' && !guide.value && !log.value && immersive.value && !document.fullscreenElement) immersive.value=false;
}
onMounted(()=>{document.addEventListener('fullscreenchange',fullscreenChanged);document.addEventListener('keydown',keyboard);});
onBeforeUnmount(()=>{document.removeEventListener('fullscreenchange',fullscreenChanged);document.removeEventListener('keydown',keyboard);});
</script>

<style scoped>
.monitor {
  --ice:#82ead2; --ink:#ebf8f5; --sub:#9ab9b4; --line:#243c3b; --display:"Avenir Next","PingFang SC","Helvetica Neue",sans-serif;
  --mono:"SF Mono",Menlo,"Courier New",monospace; --rail:clamp(244px,21vw,332px); --tone:#9bbcb9;
  --el-text-color-regular:var(--ink); --el-text-color-primary:var(--ink); --el-text-color-placeholder:var(--sub);
  --el-border-color:var(--line); --el-bg-color:#0c1c1b; --el-fill-color-blank:#0e201f;
  position:relative; display:flex; flex-direction:column; width:100%; height:100%; min-height:0;
  font:14px/1.4 var(--display); color:var(--ink); background:#081716; font-variant-numeric:tabular-nums; isolation:isolate;
}
.monitor.immersive { position:fixed; inset:0; z-index:1080; width:100vw; height:100dvh; overflow:auto; }
.monitor :deep(.chatgpt) { --tone:#81e7d2; }
.monitor :deep(.deepseek) { --tone:#c0adff; }
.monitor :deep(.mimo) { --tone:var(--chart-3); }
.monitor :deep(.direct) { --tone:#8cdff2; }
.monitor :deep(.unknown) { --tone:#a2bdb8; }
.monitor :deep(button) { cursor:pointer; }
.monitor :deep(button:focus-visible) { outline:2px solid #7afcd7; outline-offset:-2px; }
.monitor :deep(button:disabled) { cursor:default; }
.monitor :deep(::selection) { color:white; background:#297869; }
.monitor :deep(::-webkit-scrollbar) { width:6px; height:6px; }
.monitor :deep(::-webkit-scrollbar-thumb) { border:0; background:#305953; }
.monitor-head,.brand,.controls,.sync,.icon,.rail-head,.subline,.filters,.filters button,
.warning,.log-tools,.no-data {
  display:flex; align-items:center;
}
.monitor-head { height:var(--console-bar-height,68px); flex:none; padding:0 22px 0 12px; justify-content:space-between;
  background:#0b1919; border-bottom:1px solid var(--line); }
.brand { gap:10px; min-width:0; }
h1 { font-size:19px; font-weight:620; letter-spacing:.045em; white-space:nowrap; }
.wordmark { font:500 12px/16px var(--display); white-space:nowrap; color:#88aba5; margin-left:6px; padding-left:18px; border-left:1px solid #2b4c46; }
.wordmark b { font-weight:600; margin-left:5px; color:var(--ice); }
.wordmark.warn b { color:#fac980; }
.divider { display:inline-block; width:1px; height:17px; margin:0 12px; background:#2a4540; flex:none; }
.icon { color:#a6c1bc; font-size:19px; width:42px; height:42px; justify-content:center; border-radius:8px; flex:none; }
.icon,.text-button,.filters button { transition:color .18s,background .18s; }
.icon:hover,.icon:focus-visible,.icon[aria-pressed="true"],.text-button:hover,.text-button[aria-pressed="true"] { color:var(--ice); background:#1a3936; }
.icon:active,.text-button:active { transform:translateY(1px); }
.fold-control { font-size:20px; }
.sync { color:#64e5ba; gap:9px; font-size:13px; margin-right:20px; }
.sync i,.status-dot { width:7px; height:7px; border-radius:50%; background:currentColor; }
.sync i { box-shadow:0 0 10px currentColor; }
.sync.paused { color:#f5bc71; }
.sync.bad,.error { color:#ff9199; }
.ticker { font:15px/1 var(--mono); color:#cce6e0; letter-spacing:.045em; }
.controls .divider { margin-right:10px; margin-left:20px; }
.warning { padding:8px 24px; color:#ffd08a; background:#382819; gap:9px; font-size:13px; }
.warning button { margin-left:auto; text-decoration:underline; }
.model-routing-hint { display:flex; align-items:center; gap:13px; margin:12px clamp(16px,2cqw,36px) 0; padding:11px 14px; color:#efd3a0; background:#2b2318; border:1px solid #76572f; border-radius:9px; }
.model-routing-hint.enabled { color:#c5ebe1; background:#102a27; border-color:#2e665a; }
.hint-badge { flex:none; padding:4px 8px; border-radius:5px; color:#ffd18d; background:#5d4527; font:600 11px var(--mono); }
.enabled .hint-badge { color:#9af0d8; background:#1e5247; }
.hint-copy { min-width:0; flex:1; }
.hint-copy strong { display:block; color:var(--ink); font-size:13px; font-weight:600; }
.hint-copy p { margin-top:3px; color:var(--sub); font-size:12px; line-height:1.45; }
.hint-action { flex:none; color:var(--ice); font-size:12px; text-decoration:underline; text-underline-offset:3px; }
.hint-action:hover,.hint-action:focus-visible { color:#fff; }

.workspace { flex:1; min-height:0; display:flex; overflow:hidden; }
aside { position:relative; width:var(--rail); flex:none; overflow:hidden; background:#0d1e1e; border-right:1px solid var(--line); }
.drawer { position:absolute; inset:0; min-width:0; display:flex; flex-direction:column; animation:reveal .26s ease-out; }
.without-sidebar aside { display:none; }
@keyframes reveal { from { opacity:0; transform:translateX(-18px); } }
.rail-head { padding:10px 10px 6px 22px; min-height:62px; }
.rail-head h2 { font-size:16px; font-weight:600; margin-right:auto; }
.rail-head .icon { font-size:16px; width:36px; }
.rail-head .locate { color:var(--ice); font-size:18px; }
.finder { padding:0 16px; }
.monitor :deep(.el-input__wrapper) { background-color:#0b1918; box-shadow:0 0 0 1px #284941 inset;
  padding:4px 12px; border-radius:7px; }
.monitor :deep(.el-input__wrapper.is-focus) { box-shadow:0 0 0 1px var(--ice) inset; }
.monitor :deep(.el-input__inner) { color:#e4f9f2; font-size:13px; }
.monitor :deep(.el-input__prefix-inner) { color:var(--sub); }
.filters { padding:8px 16px 0; gap:12px; border-bottom:1px solid var(--line); }
.filters button { height:45px; color:var(--sub); font-size:14px; gap:8px; padding:0 5px; position:relative; }
.filters span { font:12px/1 var(--mono); color:inherit; }
.filters button.active { color:var(--ice); font-weight:550; }
.filters button:hover { color:#fff; }
.filters button.active:after { content:'';position:absolute;height:2px;bottom:-1px;left:0;right:0;
  background:var(--ice); box-shadow:0 -2px 12px #41f6d482; }
.session-list { padding:10px; overflow:auto; scrollbar-gutter:stable; flex:1; }
.rail-row { display:flex; align-items:center; --indent:16px; gap:2px; }
.rail-row .session { min-width:0; flex:1; grid-template-columns:8px minmax(0,1fr); }
.rail-row .fork-toggle { padding-inline:4px; min-width:31px; }
.rail-row .rail-kind { color:#b8b5f9; white-space:nowrap; text-overflow:ellipsis; overflow:hidden; }
.rail-row[data-depth="0"] .rail-kind { color:#95d5c8; }
.session { width:100%; position:relative; display:grid; grid-template-columns:8px 1fr; align-items:center; gap:8px 10px;
  text-align:left; padding:14px 12px; min-height:72px; color:#c5e3dd; border-radius:7px; border:1px solid transparent;
  transition:background .18s, border-color .18s; }
.session:hover { background:#19302f; }
.session.selected { color:#e6fff9; border-color:#2e6359; background:linear-gradient(110deg,#143931, #142f2a); }
.session.selected:before { content:''; position:absolute; width:3px; left:-1px;top:13px;bottom:13px;background:var(--ice); border-radius:2px; }
.status-dot { color:#536c69; }
.session .completed { color:#719d95; background:transparent; border:1.5px solid currentColor; }
.failed { color:#ff959c; }
.interrupted,.stale { color:#eab478; }
.live .status-dot { color:var(--tone); box-shadow:0 0 10px currentColor; border:none; background:currentColor; }
.live .status-dot:after { content:''; display:block; width:100%; height:100%; border:1px solid currentColor; border-radius:50%;
  animation:ping 2.2s ease-out infinite; }
@keyframes ping { from{transform:scale(1);opacity:.75}to{transform:scale(2.25);opacity:0} }
.frozen .status-dot:after { animation-play-state:paused; }
.name { font-size:14px; font-weight:520; }
.ellipsis { min-width:0; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; }
.subline { grid-column:2; justify-content:space-between; gap:6px; color:var(--sub); font-size:12px; min-width:0; }
.live .subline { color:var(--tone); }
.live-clock,.subline time { font:11px/1.2 var(--mono); flex:none; }
.monitor :deep(.empty) { display:flex; align-items:center; justify-content:center; min-height:150px; color:var(--sub); font-size:14px; }
main {
  flex:1; min-width:0; min-height:0; display:flex; flex-direction:column; container-type:inline-size;
  overflow-y:auto; overflow-x:hidden; scrollbar-gutter:stable; overscroll-behavior:contain;
}
main > .scope { flex:1; min-height:425px; }
main.populated > .scope { flex:0 0 clamp(440px,calc(100% - var(--deck-room)),860px); }
.session-deck { flex:none; display:flex; flex-direction:column; gap:10px; margin:0 clamp(16px,2cqw,36px); padding-bottom:24px; }
.deck-head,.deck-actions,.deck-head h2,.history-head,.text-button { display:flex; align-items:center; }
.deck-head,.history-head { justify-content:space-between; gap:10px; min-height:40px; }
.deck-head h2 { font-size:16px; font-weight:600; gap:10px; }
.deck-head h2 .el-icon { color:var(--ice); font-size:19px; }
.deck-head h2 span { font:600 14px var(--mono); color:var(--ice); padding:2px 8px; border-radius:6px; background:#6cead318; }
.deck-actions { gap:6px; }
.text-button { flex-shrink:0; gap:7px; padding:8px 10px; font-size:13px; color:#a5c9c1; border-radius:6px; min-height:36px; }
.text-button i { font-size:16px; }
.history-head { color:var(--sub); justify-content:start; font-size:14px; }
.history-head button { margin-left:auto; }
.switched,.log-row .switched { color:#ffd18d; }
.monitor :deep(.el-overlay) { background:#030c0bd1; backdrop-filter:blur(8px); }
.monitor :deep(.monitor-dialog) {
  --el-dialog-bg-color:#0c201f; --el-dialog-padding-primary:24px; --el-dialog-border-radius:14px;
  --el-text-color-primary:var(--ink); --el-text-color-regular:var(--sub);
  box-shadow:0 18px 84px #0009; border:1px solid #28514c; margin-top:10vh;
}
.monitor :deep(.el-dialog__headerbtn .el-dialog__close) { color:var(--sub); }
.monitor :deep(.el-dialog__title) { font-size:18px; font-weight:600; }
.log-tools { justify-content:space-between; gap:16px; }
.log-tools .el-input { max-width:320px; }
.log-body { overflow-y:auto; max-height:48vh; }
.log-row { display:grid; grid-template-columns:.8fr 1.1fr 1.1fr 1.4fr .84fr; align-items:center; gap:14px; border-bottom:1px solid var(--line);
  padding:14px 6px; color:var(--ink); font-size:13px; overflow-wrap:anywhere; }
.log-row small { display:block; font-size:12px; color:var(--sub); margin-top:5px; }
.log-caption { color:var(--sub); margin-top:10px; }
.hint { margin-top:18px; font-size:13px; color:var(--sub); }
.how { display:grid; gap:16px; font-size:14px; line-height:1.6; color:#c1dcd6; }
.how b { color:var(--ice); margin-right:12px; }
@media (max-width:1120px) {
  .monitor { --rail:236px; }
  .wordmark { display:none; }
  .controls .divider { margin:0 8px; }
  .session { padding-inline:9px; gap:8px; }
  .session-list { padding-inline:8px; }
}
@container (width < 720px) {
  .model-routing-hint { align-items:flex-start; flex-wrap:wrap; }
  .hint-action { margin-left:41px; }
  .deck-actions { gap:0; }
  .deck-head h2 { font-size:14px; }
  .deck-actions .text-button { font-size:12px; padding-inline:7px; }
}
@media (prefers-reduced-motion: reduce) {
  .monitor :deep(*),.monitor :deep(*::after),.monitor :deep(*::before) { transition:none!important; animation:none!important; }
}
</style>
