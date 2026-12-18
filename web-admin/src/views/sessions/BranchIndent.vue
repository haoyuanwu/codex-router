<template>
  <span v-if="node.depth" class="fork-indent" aria-hidden="true">
    <i v-for="(continued,i) in guides" :key="i" :class="{continued,elbow:i===guides.length-1}"></i>
  </span>
</template>
<script setup>
import { computed } from 'vue';
const props=defineProps({node:Object,limit:{type:Number,default:5}});
const guides=computed(()=>props.node.guides.slice(-props.limit));
</script>
<style scoped>
.fork-indent { display:flex; align-self:stretch; flex:none; }
.fork-indent i { width:var(--indent,24px); position:relative; }
.continued::before,.elbow::after { content:''; position:absolute; top:-1px; left:38%; border-left:1.5px solid #5a9f92; }
.continued::before { bottom:-1px; }
.elbow::after { bottom:50%; right:0; border-bottom:1.5px solid #5a9f92; border-bottom-left-radius:8px; }
</style>
