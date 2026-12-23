<template>
  <header class="topbar">
    <el-button v-if="isMobile" text circle aria-label="展开导航" @click="$emit('open-drawer')"><el-icon><Expand/></el-icon></el-button>
    <h1>{{ $route.meta.title }}</h1>
    <span><el-icon><Lock/></el-icon> {{ desktop ? '本机管理 · 厂商直连' : '浏览器只读模式' }}</span>
  </header>
</template>
<script setup>
defineProps({ isMobile:Boolean });
defineEmits(['open-drawer']);
const desktop = !!window.codexMonitor;
</script>
<style scoped>
.topbar { flex:none; display:flex; align-items:center; gap:12px; height:var(--console-bar-height,68px);
  padding:0 clamp(20px, 2vw, 32px); border-bottom:1px solid var(--border-muted); }
.topbar h1 { font-size:19px; font-weight:650; line-height:1.35; }
.topbar span { display:flex; align-items:center; gap:7px; margin-left:auto; font-size:13px; color:var(--text-secondary); }
</style>
