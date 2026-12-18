<template>
  <button class="source" :class="{ still:!motion }" :aria-label="'进行中 '+(count ?? '—')+' 个会话，点击筛选'"
    title="查看进行中的会话" @click="$emit('inspect')">
    <canvas ref="dust" aria-hidden="true"></canvas>
    <span class="orb" aria-hidden="true">
      <span class="face" :style="{transform:'translate('+gaze.x+'%, '+gaze.y+'%)'}"><i></i><i></i></span>
    </span>
    <span class="caption"><strong>{{ count ?? '—' }}</strong>进行中</span>
  </button>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, watch } from 'vue';

const props=defineProps({count:Number, motion:Boolean, gaze:Object});
defineEmits(['inspect']);
const dust=ref();
let frame=0, last=0, t=0, observer;
let ctx;
const stars=[];
// Uniform seeded particles are decoration. Activity is only drawn on the wires.
let seed=395;
const random=()=>((seed=seed*16807%2147483647)/2147483647);
for(let i=0;i<940;i++){
  const shell=i%4;
  const radius=shell===0 ? .5+random()*.44 : .33+random()**1.65*.43;
  stars.push({radius,angle:random()*2*Math.PI,tilt:random()*2-1,
    size:.2+random()**3*1.15, light:.15+random()*.81, speed:random()*.16+.05, shell});
}
function paint(){
  if(!ctx) return;
  const half=ctx.canvas.width/2;
  ctx.setTransform(half/160,0,0,half/160,half,half);
  ctx.clearRect(-160,-160,320,320);
  const colors=['#a594fa','#e7e6ff','#acb2ff','#dcc0ff'];
  for(const star of stars) {
    const a=star.angle+star.speed*t, sin=Math.sin(a);
    const r=160*star.radius*(1+.055*Math.sin(4*a+t*.48+star.tilt));
    const x=r*Math.cos(a), y=r*(sin*(star.shell===0?.74:1)+star.tilt*.08);
    const intensity=star.light*(.63+.37*Math.sin(t*2+star.angle*11+star.tilt*17));
    ctx.fillStyle=colors[star.shell];
    ctx.globalAlpha=intensity*(star.shell===0?.48:1);
    ctx.beginPath();ctx.arc(x,y,star.size,0,2*Math.PI);ctx.fill();
  }
  ctx.globalAlpha=1;
}
function draw(time) {
  if(!props.motion) return;
  if (time-last>=40) {
    t+=Math.min(90,time-last)/1000;last=time;
    paint();
  }
  frame=requestAnimationFrame(draw);
}
function sync(){
  cancelAnimationFrame(frame);
  if(props.motion && ctx) frame=requestAnimationFrame(draw);
  else paint();
}
onMounted(()=>{
  ctx=dust.value.getContext('2d');
  observer=new ResizeObserver(([entry])=>{
    const width=Math.ceil(entry.contentRect.width*Math.min(2,window.devicePixelRatio));
    dust.value.width=dust.value.height=Math.max(1,width);
    paint();
  });
  observer.observe(dust.value);
  sync();
});
watch(()=>props.motion,sync);
onBeforeUnmount(()=>{observer?.disconnect();cancelAnimationFrame(frame);ctx=null;});
</script>

<style scoped>
.source { position:relative; display:grid; place-items:center; width:100%; aspect-ratio:1; outline-offset:10px; border-radius:50%; }
.source canvas,.source::before { pointer-events:none; position:absolute; width:318%; height:318%; top:-109%; left:-109%; }
.source::before { content:""; border-radius:50%;
  background:radial-gradient(circle,#fcf5ff 0 10%,#bca1ffc4 18%,#a37aff59 29%,#6853be30 45%,#7265be0a 61%,transparent 70%);
  transition:transform .5s; animation:halo 7s ease-in-out infinite; }
.orb { position:absolute; inset:0; border-radius:50%; display:grid; place-items:center;
  background:radial-gradient(circle at 40% 34%,#fff 9%,#fefcff 37%,#f4f1ff 62%,#e4def7 78%,#cfc3f3 100%);
  box-shadow:0 0 2px 1px #fff,0 0 16px #f7e9ffa3,0 0 41px #ac8bff7a,inset -3px -5px 11px #8460be3b;
  transition:scale .35s cubic-bezier(.16,1.5,.6,1);animation:float 5s ease-in-out infinite; }
.face { display:flex; justify-content:space-between; width:34%; height:21%; align-items:center; transition:transform .52s cubic-bezier(.2,.86,.22,1); }
.face i { display:block; width:18%; height:100%; border-radius:8px; background:#141020;
  box-shadow:inset 1px 2px 2px #423858; animation:blink 6.4s ease-in-out infinite; }
.source:hover .orb { scale:1.08; }
.source:is(:hover,:focus-visible) .face i { width:37%; height:50%; background:transparent; border-top:3px solid #161222; border-left:3px solid #161222; border-radius:4px 2px 0 2px; transform:translateY(24%) rotate(45deg); box-shadow:none; animation:none; }
.caption { position:absolute; top:calc(100% + clamp(26px,4.8vh,62px)); display:flex; align-items:baseline; justify-content:center; gap:9px;
  white-space:nowrap; font-weight:500; color:#c4ded7; font-size:13px; }
.caption strong { font:700 clamp(28px,3cqw,48px)/1 "DIN Alternate",var(--display); color:white; letter-spacing:.01em; }
.source:hover .caption { color:#fff; }
.still *,.still:before { animation-play-state:paused!important; transition:none; }
@keyframes blink { 0%,38%,42%,78%,82%,85%,89%,100%{transform:scaleY(1)} 40%,80%,87%{transform:scaleY(.08)} }
@keyframes float { 0%,100%{translate:0 -3%} 50%{translate:0 3%} }
@keyframes halo { 0%,100%{scale:.95;opacity:.83} 50%{scale:1.06;opacity:1} }
</style>
