import { computed, ref, onBeforeUnmount, watch } from 'vue';
import { pretty } from './useSessionMonitor.js';

// A selected model alone does not identify an account or a network event.
export function transfers(row, route) {
  if(row.request) return [row.request,...(row.parallel || [])].map(q=>{
    const info=route({request:q});
    return {
      id:q.id, code:q.sent ? q.node : '', type:info.type, name:info.label,
      slug:q.sent||q.model, proxy:q.proxy===true, sent:q.dispatchedAt,
      reply:q.lastReplyAt || q.replyAt, attempts:q.attempts, status:q.status,
    };
  });
  if(row.provider!=='openai' || !row.observed) return [];
  return [{id:row.id,code:'direct', type:'direct', name:'OpenAI 直连',
    slug:row.observed, sent:row.observedAt, reply:row.feedbackAt}];
}

export const kindName={chatgpt:'ChatGPT',deepseek:'DeepSeek API',mimo:'MiMo Token Plan',direct:'OpenAI 直连'};
export const stateName={ready:'可用',exhausted:'额度用尽',cooldown:'冷却中',disabled:'不可用',unknown:'未确认'};
export const percent=n=>Number.isFinite(n) ? Math.round(n)+'%' : '—';
export function graphNodes(cards, roster) {
  const nodes=new Map(roster.map(n=>[n.code,{...n, active:[]}]));
  for(const card of cards) {
    for(const link of card.links) {
      if(!link.code) continue;
      if(!nodes.has(link.code)) nodes.set(link.code,{
        code:link.code,kind:link.type,name:link.name,status:'unknown',models:[],active:[],
      });
      nodes.get(link.code).active.push({...link,session:card.id});
    }
  }
  return [...nodes.values()].map(n=>{
    const used=[...new Set(n.active.map(x=>x.slug).filter(Boolean))];
    return {...n, used, display:used.length ? pretty(used[0])+(used.length>1?' +'+(used.length-1):'') : kindName[n.kind]};
  });
}

export const palette=['#77e5db','#c2b0ff','#ffcc70','#73d6ff','#fc91b7','#adeda5'];
export const clamp=(min,n,max)=>Math.max(min,Math.min(n,max));
export const rect=(x,y,width,height)=>({left:(x-width/2)+'px',top:(y-height/2)+'px',width:width+'px',height:height+'px'});
const curve=(x,y,to,end,start='M'+x+','+y)=>start+' C'+(x+(to-x)*.46)+','+y+' '+(to-(to-x)*.46)+','+end+' '+to+','+end;

// Indent left edges to expose the vertical fork rails. Keep the right edge
// aligned so a parent's own request never crosses a descendant's card.
export function treeCards(rows, width, height) {
  const depth = Math.max(1, ...rows.map(r=>r.depth));
  const right = width*.596;
  const start = Math.max(width*.255, right-405);
  const offset = Math.max(0, Math.min(width*.047, 60, (right-start-174)/depth));
  const step = Math.min(108, height/Math.max(1,rows.length));
  return rows.map((r,i)=>{
    const left = start + r.depth*offset;
    return {...r, x:(left+right)/2, y:height/2+(i-(rows.length-1)/2)*step,
      w:right-left, h:Math.min(82,step-10), inset:Math.min(17,offset*.45)};
  });
}

function forkWire(parent, child) {
  const x = parent.x-parent.w/2+parent.inset;
  const y = parent.y+parent.h/2;
  const end = child.x-child.w/2;
  const radius = Math.max(0,Math.min(13,end-x));
  return 'M'+x+','+y+' V'+(child.y-radius)+' Q'+x+','+child.y+' '+(x+radius)+','+child.y+' H'+end;
}
export function wires(cards, leaves, source, focus) {
  const paths=[];
  const nodeMap=new Map(leaves.map(n=>[n.code,n]));
  const byId=new Map(cards.map(r=>[r.id,r]));
  const lineage=new Set(byId.get(focus)?.ancestors || []);
  for(const r of cards) {
    const picked=r.id===focus;
    const left=r.x-r.w/2, right=r.x+r.w/2;
    const parent=byId.get(r.parentId);
    const hot=picked || lineage.has(r.id);
    paths.push({key:r.id,session:r.id,root:!parent,fork:!!parent,picked:hot,
      color:hot ? byId.get(focus).color : parent ? '#83cabb' : r.color,
      path:parent ? forkWire(parent,r) : curve(source.x+source.radius+5,source.y,left,r.y)});
    const links=[...(r.links || []),...(r.collapsedLinks || [])];
    const attached=new Set();
    for(const [index,link] of links.entries()) {
      const node=nodeMap.get(link.code);
      if(!node) continue;
      // 普通会话对同一节点只保留一条可见线路。收起的父会话需要为每个
      // 运行中的子会话保留独立线路，即使多个子会话使用同一个节点。
      const childWire=!!link.collapsedFrom;
      if(!childWire && attached.has(node.code)) continue;
      attached.add(node.code);
      const end=node.x-node.w/2, via=link.proxy;
      const siblings=links.filter(item=>item.collapsedFrom===r.id).length;
      const childIndex=childWire ? links.slice(0,index).filter(item=>item.collapsedFrom===r.id).length : 0;
      const lane=childWire ? (childIndex-(siblings-1)/2)*7 : 0;
      const startY=r.y+lane;
      const branch=via?right+Math.min(48,(end-right)*.42):right;
      const path=curve(branch,startY,end,node.y,via ? 'M'+right+','+startY+' H'+branch : undefined);
      const key=link.wire || (childWire
        ? r.id+'-'+(link.session || 'child')+'-'+link.code+'-'+index
        : r.id+'-'+link.code);
      paths.push({key, session:r.id, transferSession:link.session || r.id, picked, color:link.collapsedFrom ? (byId.get(link.session)?.color || r.color) : r.color, path,
        proxy:via && !paths.some(p=>p.session===r.id && p.proxy) ? {x:branch,y:r.y} : null});
    }
    // Only show a standby path for the same, supported model in a ready pool.
    if(picked && r.live!==false && r.verified && r.type==='chatgpt') {
      for(const n of leaves) {
        if(!attached.has(n.code) && n.kind==='chatgpt' && n.status==='ready' && n.models.includes(r.links[0]?.slug)){
          paths.unshift({key:r.id+'-standby-'+n.code,session:r.id,standby:true,color:r.color,path:curve(right,r.y,n.x-n.w/2,n.y)});
        }
      }
    }
  }
  return paths;
}

// Keep transfers separate from layout watches. An elapsed clock tick, a resize
// or a delayed resume must never replay traffic. Use one pulse per new sample.
export function useTransfers(props) {
  const last=new Map(), active=ref([]);
  let serial=0;
  const events=computed(()=>props.routes.flatMap(r=>[
    ...(r.links || []).map(q=>({session:r.id,anchor:r.id,...q})),
    ...(r.collapsedLinks || []).map(q=>({session:q.session || r.id,anchor:r.id,...q})),
  ]));
  function end(id){active.value=active.value.filter(x=>x.id!==id);}
  function pulse(wire,back,delay) {
    active.value.push({id:++serial,wire,back,delay,until:Date.now()+delay+600});
  }
  watch([events,()=>props.motion],([links,enabled])=>{
    const now=Date.now(), live=new Set();
    if(!enabled) active.value=[];
    for(const q of links) {
      if(!q.code) continue;
      const key=q.session+'-'+q.id+'-'+q.code, branch=q.wire || q.session+'-'+q.code;
      live.add(key);
      const past=last.get(key) || {};
      const fresh=t=>t && now>=t-500 && now-t<2400;
      if(enabled && fresh(q.sent) && q.sent!==past.sent) {
        pulse(q.anchor || q.session,false,0);pulse(branch,false,400);
        past.sentUntil=now+785;
      }
      if(enabled && fresh(q.reply) && q.reply!==past.reply){
        const offset=Math.max(0,(past.sentUntil||0)-now);
        pulse(branch,true,offset);pulse(q.anchor || q.session,true,offset+400);
      }
      last.set(key,{...past,sent:q.sent,reply:q.reply});
    }
    for(const key of last.keys()) if(!live.has(key)) last.delete(key);
    const keys=new Set(links.filter(q=>q.code).flatMap(q=>[q.session,q.session+'-'+q.code]));
    active.value=active.value.filter(p=>keys.has(p.wire) && p.until>now).slice(-120);
  },{immediate:true});
  onBeforeUnmount(()=>last.clear());
  return {active,end};
}
