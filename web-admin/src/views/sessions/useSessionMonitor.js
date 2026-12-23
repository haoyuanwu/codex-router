import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import { useStoredFlag } from '../../composables/useStoredFlag.js';
import request from '../../api/request.js';

export function providerName(id) {
  if (id === 'openai') return 'OpenAI';
  if (id === 'codex-router') return '旧版会话';
  if (id?.startsWith('direct-bailian-')) return '通义百炼';
  if (id?.startsWith('direct-deepseek-')) return 'DeepSeek';
  if (id?.startsWith('direct-mimo-plan-')) return 'MiMo Token Plan';
  if (id?.startsWith('direct-mimo-')) return 'MiMo 按量付费';
  return id?.replace(/^direct-(.+)-[a-f0-9]{16}$/, '$1') || '未识别提供商';
}
export const running = r => r?.status === 'inProgress';
export const formatted = value => Number.isFinite(value) ? value.toLocaleString('en-US') : '—';
const modelLabels = new Map([
  ['deepseek-v4-pro', 'DeepSeek V4 Pro'], ['deepseek-flash', 'DeepSeek Flash'],
  ['mimo-v2.6-pro', 'MiMo V2.6 Pro'], ['mimo-v2.6-flash', 'MiMo V2.6 Flash'],
  ['mimo-v2.6-pro-ultraspeed', 'MiMo V2.6 Pro UltraSpeed'],
]);
export const pretty = name => modelLabels.get(name)
  || name?.replace(/^gpt-(\d+(?:\.\d+)?)-([a-z])/i, (_,n,c) => 'GPT-'+n+' '+c.toUpperCase()) || '未知模型';
export const chosen = r => r?.observed || r?.selected;
export const clock = ms => ms ? new Date(ms).toLocaleTimeString('zh-CN',{hour12:false}) : '—';
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '—';
  const n = Math.floor(ms/1000), pad = v => String(v).padStart(2,'0');
  return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(pad).join(':');
}
export function status(r) {
  return ({ inProgress:'进行中', completed:'已完成', failed:'失败',
    interrupted:'已中断', stale:'待确认' })[r?.status] || '未知';
}
export function useSessionMonitor() {
  const snapshot = shallowRef(null);
  const busy=ref(false), failed=ref(false), paused=ref(false), visible=ref(!document.hidden);
  const limit=ref(80);
  function moreHistory() { limit.value=Math.min(2000,limit.value*2); load(); }
  const hidden=useStoredFlag('monitor-hide'), pin=ref(''), filter=ref(''), onlyLive=ref(false);
  const reduced=window.matchMedia('(prefers-reduced-motion: reduce)');
  const still=ref(reduced.matches), now=ref(Date.now());
  const rows=computed(()=>snapshot.value?.rows || []);
  const active=computed(()=>rows.value.filter(running));
  const focus=computed(()=>rows.value.find(r=>r.id===pin.value) || active.value[0] || rows.value[0]);
  const detail=computed(()=>snapshot.value?.detail?.id === focus.value?.id ? snapshot.value?.detail : null);
  const current=computed(()=>!failed.value && !paused.value && !!snapshot.value);
  const motion=computed(()=>current.value && visible.value && !still.value);
  const total=computed(()=>snapshot.value?.source==='ready' ? active.value.length : null);
  const at=computed(()=>current.value ? now.value : snapshot.value?.at || now.value);
  const timeFor=r=> duration(!r?.started || (!r.ended && !running(r)) ? null : Math.max(0,(r.ended || at.value)-r.started));
  const label=r => hidden.value || !r?.name ? '会话 '+(r?.id.slice(-6).toUpperCase() || '—') : r.name;
  const stamp=ms=>!ms?'—':new Date(ms).toDateString()===new Date(at.value).toDateString()
    ?clock(ms).slice(0,5):new Date(ms).toLocaleDateString('zh-CN',{month:'2-digit',day:'2-digit'});
  function route(r) {
    return { type:r.provider==='codex-router'?'unknown':'direct', channel:providerName(r.provider),
      label:r.observed?'请求记录':r.selected?'会话选模':'暂无记录', confirmed:!!r.observed };
  }
  const list=computed(()=> {
    const q=filter.value.trim().toLowerCase();
    const base=onlyLive.value ? active.value : rows.value;
    return q ? base.filter(r=>[label(r),r.id,chosen(r),pretty(chosen(r)),route(r).channel,route(r).label].join(' ').toLowerCase().includes(q)) : base;
  });
  let timer,ticker,disposed=false, queued=false;
  async function load() {
    if(disposed) return;
    if(busy.value){queued=true; return;}
    busy.value=true;
    const selected=pin.value;
    try {
      const data=await request.get('/live-sessions?details=active&limit='+limit.value+(selected ? '&focus='+selected : ''), {
        headers:{ 'X-Router-Monitor':'1' }, timeout:14500, skipGlobalError:true,
      });
      if (!Array.isArray(data?.rows)) throw Error('monitor');
      if(disposed) return;
      snapshot.value=data;
      if (selected === pin.value && selected && !data.rows.some(r=>r.id===selected)) pin.value='';
      now.value=Date.now(); failed.value=false;
    } catch { if(!disposed) failed.value=true; }
    finally {
      busy.value=false;
      if (queued && !disposed) {queued=false;load();}
    }
  }
  function poll(){if(!paused.value && visible.value && !busy.value)load();}
  function toggle(){paused.value=!paused.value;poll();}
  function select(id='') {
    pin.value=id;
    if (!detail.value || snapshot.value?.detail?.id!==id) load();
  }
  function onVisibility() {visible.value=!document.hidden;poll();}
  function onMotion(){still.value=reduced.matches;}
  onMounted(()=>{
    load();timer=setInterval(poll,1000);
    ticker=setInterval(()=>{if(current.value && visible.value) now.value=Date.now();},1000);
    document.addEventListener('visibilitychange',onVisibility);reduced.addEventListener('change',onMotion);
  });
  onBeforeUnmount(()=>{
    disposed=true; clearInterval(timer);clearInterval(ticker);
    document.removeEventListener('visibilitychange',onVisibility);reduced.removeEventListener('change',onMotion);
  });
  return {snapshot, busy, failed, paused, hidden, pin, filter, onlyLive, rows, active,
    focus, detail, motion, total, at, timeFor, label, stamp, route, list, load, toggle, select, moreHistory};
}
