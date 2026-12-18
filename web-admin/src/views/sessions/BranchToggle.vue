<template>
  <button type="button" class="fork-toggle" :class="{closed:node.closed}"
    :title="action" :aria-label="action" :aria-expanded="!node.closed" @click.stop="$emit('toggle',node.id)">
    <el-icon><ArrowDown/></el-icon>{{ node.descendants }}
  </button>
</template>

<script setup>
import { computed } from 'vue';
const props = defineProps({node:{type:Object,required:true}});
defineEmits(['toggle']);
const action = computed(() => (props.node.closed?'展开':'收起')+' '+props.node.descendants+' 条聊天分支 · '+props.node.name);
</script>

<style scoped>
.fork-toggle {
  display:inline-flex; align-items:center; justify-content:center; flex:none;
  height:26px; min-width:36px; padding:0 6px; gap:4px; color:#a6ded4;
  font:600 12px var(--mono); border:1px solid #a1eed431; background:#122d2b; border-radius:7px;
  transition:background .16s,color .16s;
}
.fork-toggle.closed { background:#234b43; color:#96f6df; border-color:#65dfbf7a; }
.fork-toggle:hover,.fork-toggle:focus-visible { color:white; background:#346358; }
.fork-toggle .el-icon { font-size:12px; transition:transform .18s; }
.fork-toggle.closed .el-icon { transform:rotate(-90deg); }
</style>
