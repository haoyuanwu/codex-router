// Group the chart, period totals and drill-down rows from the same source.
export const toolLabels = {command:'命令',mcp:'MCP',files:'文件修改',search:'联网搜索',media:'图像',other:'其他工具'};
export const turnLabels = {completed:'已完成',interrupted:'已中断',failed:'失败',other:'其他状态'};
export const totals = (items,key) => items.some(i=>i[key]===null) ? null : items.reduce((n,i)=>n+(i[key] || 0),0);
const sumColumns = (items,columns) => Object.fromEntries(columns.map(k=>[k,totals(items,k)]));
const modelFields = ['tokens','input','output','cached','reasoning','calls'];
const sessionFields = ['tools','turns','completed','failed','interrupted','timed','duration'];

export function compactNumber(value) {
  if(!Number.isFinite(value)) return '—';
  for(const [scale,unit] of [[1e9,'B'],[1e6,'M'],[1e3,'k']]){
    if(value>=scale) return Number((value/scale).toFixed(value/scale>=10?1:2))+unit;
  }
  return String(value);
}
export function ratio(value, total) {
  if (!Number.isFinite(value) || !total) return '—';
  const pct=value*100/total;
  if (pct>0 && pct<.1) return '<0.1%';
  if (value<total && pct>99.9) return '>99.9%';
  return Number(pct.toFixed(1))+'%';
}
export function elapsed(ms){
  if(!Number.isFinite(ms))return '—';
  const hours=Math.floor(ms/3600000), minutes=Math.floor(ms/60000)%60;
  const seconds=Math.floor(ms/1000)%60;
  if(hours>0) return hours+' 时 '+minutes+' 分';
  if(minutes>0) return minutes+' 分 '+seconds+' 秒';
  return ms>0 && ms<1000 ? '<1 秒' : seconds+' 秒';
}
export const shortBucket=key=>key.length>10?key.slice(11)+':00':key.slice(5).replace('-','/');
export const longBucket=key=>key.length>10?key+':00 – '+key.slice(11)+':59':key;
export const modelTarget=target=>({'chatgpt-subscription':'ChatGPT 订阅','deepseek-chat':'DeepSeek API',
  'xiaomi_mimo':'MiMo Token Plan','xiaomi-mimo-token-plan':'MiMo Token Plan','xiaomi-mimo':'MiMo 按量付费',
  'openai-api':'OpenAI API','chatgpt-web':'ChatGPT 网页'})[target] || target || '—';

function sections(parts) {
  let offset=0;
  const sum=totals(parts,'value');
  return parts.filter(x=>x.value>0).map(x=>{
    const width=x.value*100/sum, result={...x,offset,width,share:ratio(x.value,sum)};
    offset+=width;
    return result;
  });
}
function chartSeries(keys, buckets, rows, valueAt){
  const byTime=new Map(buckets.map(key=>[key,[]]));
  for(const r of rows) byTime.get(r.bucket)?.push(r);
  return keys.map(({key,color})=>({
    key,color,values:buckets.map(b=>byTime.get(b).reduce((v,r)=>v+valueAt(r,key),0)),
  })).filter(x=>x.values.some(v=>v>0));
}
function groupModels(rows) {
  const byModel=new Map();
  for(const row of rows) {
    if(!byModel.has(row.model)) byModel.set(row.model,[]);
    byModel.get(row.model).push(row);
  }
  return [...byModel].map(([model,parts])=>({
    model,...sumColumns(parts,modelFields),
    targets:[...new Set(parts.map(p=>p.target))], last:Math.max(...parts.map(p=>p.last)),
  })).sort((a,b)=>b.tokens-a.tokens || b.calls-a.calls || a.model.localeCompare(b.model));
}
function modelReport(data,filter,bucket,metric){
  const {rows,buckets}=data;
  const models=groupModels(rows);
  const colors=new Map(models.map(({model},i)=>[model,i%6]));
  const relevant=filter?rows.filter(x=>x.model===filter):rows;
  const selected=bucket?relevant.filter(x=>x.bucket===bucket):relevant;
  const chartKeys=models.map(({model:key})=>({key,color:colors.get(key)}));
  const series=chartSeries(chartKeys,buckets,relevant,(r,key)=>r.model===key?r[metric]:0);
  const table=groupModels(selected).map(r=>({...r,color:colors.get(r.model)}));
  const parts=sections([...table].sort((a,b)=>b[metric]-a[metric]).map(r=>({key:r.model,value:r[metric],color:r.color})));
  return { options:models.map(m=>m.model), series, parts, table, ...sumColumns(selected,modelFields),
    activeDays:new Set(selected.map(r=>r.bucket.slice(0,10))).size,
    distinct:table.length };
}
function sessionReport(data,filter,bucket,metric){
  const {rows,buckets}=data;
  const relevant=filter?rows.filter(r=>r.provider===filter):rows;
  const table=bucket?relevant.flatMap(r=>{
    const slot=r.slots.find(x=>x.bucket===bucket);
    return slot?[{...r,...slot}]:[];
  }):relevant;
  const byTool=metric==='tools',labels=byTool?toolLabels:turnLabels;
  const keys=Object.keys(labels).map((key,i)=>({key,color:byTool?i:({completed:0,failed:4,interrupted:2,other:3})[key]}));
  function valueOf(r,key){
    if(byTool) return r.byKind[key]||0;
    return key==='other'?r.turns-r.completed-r.interrupted-r.failed:r[key];
  }
  const slots=relevant.flatMap(r=>r.slots);
  const series=chartSeries(keys,buckets,slots,valueOf);
  const parts=sections(keys.map(k=>({...k,value:table.reduce((sum,r)=>sum+valueOf(r,k.key),0)})).sort((a,b)=>b.value-a.value));
  const options=[...new Set(rows.map(r=>r.provider).filter(Boolean))];
  return {options,series,parts,table,...sumColumns(table,sessionFields),distinct:table.length,
    activeDays:new Set(slots.filter(s=>!bucket||s.bucket===bucket).map(s=>s.bucket.slice(0,10))).size };
}
export function summarize(data,filter='',bucket='',metric=''){
  if(!data) return null;
  return data.scope==='sessions' ? sessionReport(data,filter,bucket,metric||'tools') : modelReport(data,filter,bucket,metric||'tokens');
}

export function csv(rows){
  return '\ufeff'+rows.map(row=>row.map(value=>{
    const raw=String(value??'');
    // Treat every name as text even when a spreadsheet sees a formula prefix.
    const safe=/^[\s\u0000-\u001f]*[=+@-]/.test(raw) ? "'"+raw : raw;
    return '"'+safe.replaceAll('"','""')+'"';
  }).join(',')).join('\r\n');
}
