<template>
  <div class="app-shell bg-canvas" :class="{ 'monitor-shell': monitoring }">
    <!-- 桌面/平板：常驻侧栏（含折叠态） -->
    <Sidebar
      v-if="!isMobile"
      :collapsed="navCollapsed"
      can-toggle
      @toggle="navCollapsed = !navCollapsed"
    />

    <!-- 移动端：抽屉侧栏 -->
    <el-drawer
      v-else
      :model-value="drawerOpen"
      direction="ltr"
      :size="240"
      :with-header="false"
      :append-to-body="true"
      @update:model-value="drawerOpen = $event"
      @close="drawerOpen = false"
    >
      <Sidebar
        :collapsed="false"
        @navigate="drawerOpen = false"
      />
    </el-drawer>

    <el-container direction="vertical" class="flex-1 min-w-0 h-full">
      <Topbar v-if="!monitoring || isMobile" :is-mobile="isMobile" @open-drawer="drawerOpen = true" />
      <el-main class="main-area bg-canvas">
        <!-- 超宽屏限宽容器：内容居中，避免信息被拉散 -->
        <div class="content-wrap">
          <router-view v-slot="{ Component }">
            <transition name="page-fade" mode="out-in">
              <component :is="Component" />
            </transition>
          </router-view>
        </div>
      </el-main>
    </el-container>

  </div>
</template>

<script setup>
import { ref, computed } from 'vue';
import { useRoute } from 'vue-router';
import Sidebar from './Sidebar.vue';
import Topbar from './Topbar.vue';
import { useStoredFlag } from '../composables/useStoredFlag.js';
import { useBreakpoint } from '../composables/useBreakpoint.js';

const route = useRoute();
const monitoring = computed(() => route.name === 'Sessions');
const { isMobile, isCompact } = useBreakpoint();
const navCollapsed = useStoredFlag('router-nav-collapsed', isCompact);
const drawerOpen = ref(false);

</script>

<style scoped>
/* 100dvh：移动端浏览器地址栏收展时不产生底部白边；flex 布局让主区独立滚动 */
.app-shell {
  --console-bar-height: 68px;
  display: flex;
  width: 100vw;
  height: 100dvh;
  overflow: hidden;
}
.main-area {
  flex: 1;
  overflow-y: auto;
  padding: clamp(20px, 2vw, 32px);
}
.content-wrap {
  width: 100%;
  max-width: 1440px;
  margin: 0 auto;
}
@media (max-width: 767.98px) {
  .main-area {
    padding: 1rem;
  }
}
/* 页面切换：轻量淡入上移，避免生硬跳变 */
.page-fade-enter-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}
.page-fade-leave-active {
  transition: opacity 0.12s ease;
}
.page-fade-enter-from {
  opacity: 0;
  transform: translateY(6px);
}
.page-fade-leave-to {
  opacity: 0;
}
.monitor-shell .main-area { padding:0; display:flex; flex-direction:column; }
.monitor-shell .content-wrap { flex:1; min-height:0; max-width:none; }
@media (max-height:780px) {
  .app-shell { --console-bar-height:58px; }
}
@media (prefers-reduced-motion: reduce) {
  .page-fade-enter-active, .page-fade-leave-active, .app-shell :deep(.animate-pulse) { animation:none; transition:none; }
}
</style>
