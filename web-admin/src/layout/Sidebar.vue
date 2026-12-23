<template>
  <el-aside class="sidebar-root" :class="{mini:collapsed}" :width="collapsed ? '68px' : '220px'">
    <router-link class="brand-button" to="/sessions" aria-label="Codex Monitor 会话监控">
      <span class="orb-brand" aria-hidden="true"><i></i><i></i></span>
      <span v-if="!collapsed" class="brand-text">
        <strong>Codex Monitor</strong><small>本机控制台</small>
      </span>
    </router-link>
    <nav class="nav-scroll" id="router-navigation" aria-label="主导航">
      <el-menu :default-active="$route.path" router class="custom-menu" @select="emitNavigate">
        <template v-for="group in menuGroups" :key="group.title">
          <div class="nav-section" role="presentation">
            <span v-if="!collapsed">{{ group.title }}</span><i v-else></i>
          </div>
          <el-tooltip v-for="item in group.items" :key="item.index" :content="item.label"
            placement="right" :disabled="!collapsed" :show-after="180" :hide-after="40">
            <el-menu-item :index="item.index" class="menu-item-custom" :aria-label="item.label"
              :aria-current="$route.path === item.index ? 'page' : null">
              <el-icon><component :is="item.icon" /></el-icon>
              <span v-if="!collapsed">{{ item.label }}</span>
            </el-menu-item>
          </el-tooltip>
        </template>
      </el-menu>
    </nav>
    <footer>
      <button v-if="canToggle" type="button" class="nav-toggle" aria-controls="router-navigation"
        :aria-expanded="!collapsed" :aria-label="collapsed ? '展开主导航' : '收起主导航'"
        :title="collapsed ? '展开主导航' : '收起主导航'" @click="emit('toggle')">
        <el-icon><Expand v-if="collapsed"/><Fold v-else/></el-icon>
        <span v-if="!collapsed">收起导航</span>
      </button>
      <el-tooltip :content="statusLabel" placement="right" :disabled="!collapsed">
        <div role="status" class="gateway" :aria-label="statusLabel" :class="{online:serviceOnline,offline:appStore.offline}">
          <i></i><span v-if="!collapsed">{{ statusLabel }}</span>
        </div>
      </el-tooltip>
    </footer>
  </el-aside>
</template>

<script setup>
import { computed } from 'vue';
import { Monitor, DataAnalysis, User, FolderOpened } from '@element-plus/icons-vue';
import { useAppStore } from '../stores/app.js';

defineProps({canToggle:Boolean,collapsed:Boolean});
const emit = defineEmits(['toggle', 'navigate']);
const appStore = useAppStore();
const serviceOnline = computed(() => appStore.online);
const statusLabel = computed(() => appStore.offline ? '监控连接中断'
  : serviceOnline.value ? '本机监控 · 15730' : '正在连接');
const menuGroups = [
  { title:'运行概览', items:[
    { index:'/sessions', label:'会话监控', icon:Monitor },
    { index:'/dashboard', label:'使用统计', icon:DataAnalysis },
    { index:'/subscriptions', label:'ChatGPT 额度', icon:User },
  ]},
  { title:'直连配置', items:[{ index:'/models', label:'模型管理', icon:FolderOpened }] },
];
function emitNavigate() { emit('navigate'); }
</script>

<style scoped>
.sidebar-root {
  --gap:12px;
  flex:none; position:relative; display:flex; flex-direction:column; overflow:hidden;
  background:linear-gradient(180deg,#0b1919,#0c1e1d 56%,#0b1919);
  color:var(--text-regular); border-right:1px solid var(--border-muted);
}
.brand-button,.nav-toggle,.gateway,.nav-section,.custom-menu :deep(.el-menu-item) {
  display:flex; align-items:center; flex:none; width:100%; gap:12px; white-space:nowrap;
}
.brand-button {
  text-decoration:none; height:var(--console-bar-height,68px); padding-inline:20px 12px; text-align:left;
  border-bottom:1px solid var(--border-muted); position:relative;
}
.brand-button:hover .orb-brand { scale:1.07; }
.brand-text { display:flex; flex-direction:column; align-items:start; gap:3px; line-height:1.3; }
.brand-text strong { font-size:16px; color:var(--text-primary); font-weight:650; }
.brand-text small { font:11px/1.35 "SF Mono",Menlo,monospace; color:var(--text-secondary); }
.update-dot { position:absolute; top:14px; right:12px; border-radius:50%; width:7px; height:7px; background:var(--warning); }
.nav-scroll { overflow:auto; min-height:0; flex:1; }
.nav-scroll::-webkit-scrollbar { width:0; }
.custom-menu { padding:8px var(--gap) 12px; --el-menu-bg-color:transparent; border:none; }
.nav-section { height:40px; padding:4px 12px 0; color:var(--text-secondary); font-size:12px; font-weight:500; letter-spacing:.045em; }
.nav-section i { height:1px; width:18px; background:var(--border-default); }
.custom-menu :deep(.el-menu-item),.nav-toggle {
  font-size:14px; height:44px; margin:2px 0; border-radius:8px; padding:0 12px !important;
  color:var(--text-regular); transition:background-color .17s,color .17s;
}
.custom-menu :deep(.el-menu-item .el-icon),.nav-toggle .el-icon {
  width:20px; height:20px; margin:0; font-size:19px; color:var(--text-secondary);
}
.custom-menu :deep(.el-menu-item:hover),.nav-toggle:hover,.brand-button:hover {
  background-color:#192f2d; color:var(--text-primary);
}
.custom-menu :deep(.el-menu-item.is-active) {
  box-shadow:inset 3px 0 var(--accent-primary);
  background:linear-gradient(100deg,#1d453d,#173530);
  color:var(--info-text); font-weight:600;
}
.custom-menu :deep(.el-menu-item.is-active .el-icon),.nav-toggle:hover .el-icon { color:inherit; }
.sidebar-root :is(button,.menu-item-custom):focus-visible { outline:2px solid var(--accent-primary); outline-offset:-2px; }
footer { flex:none; padding:8px var(--gap) 0; border-top:1px solid var(--border-muted); }
.nav-toggle { color:var(--text-secondary); font-size:13px; }
.gateway { height:48px; padding-inline:18px 0; color:var(--text-secondary); font-size:12px; gap:16px; }
.gateway i { width:8px; height:8px; border-radius:50%; background:currentColor; }
.gateway.online i { color:var(--success-text); box-shadow:0 0 8px #68e3b87a; }
.gateway.offline { color:var(--danger-text); }
.mini .brand-button,.mini .nav-section,.mini .nav-toggle,.mini .gateway,.mini .custom-menu :deep(.el-menu-item) {
  justify-content:center; gap:0; padding:0!important;
}
.mini .nav-section { height:27px; }
.mini .nav-section:first-child { height:10px; }
.mini .nav-section:first-child i { display:none; }
@media(max-height:730px) {
  .nav-section { height:31px; }
  .gateway { height:40px; }
}
@media(prefers-reduced-motion:reduce) {
  .custom-menu :deep(.el-menu-item), .nav-toggle { transition:none; }
}
</style>
