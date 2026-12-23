<template>
  <div class="models console-page">
    <AsyncContainer :loading="loading && !data" :error="failed" error-text="无法读取本地模型目录"
      error-detail="请检查原有配置和文件权限。原文件不会被替换。" @retry="load">
      <template v-if="data">
        <section class="current-model">
          <div class="current-mark"><el-icon><Connection/></el-icon></div>
          <div class="summary">
            <span>新会话默认</span>
            <h2 :title="currentModel">{{ currentModel }}</h2>
            <p>{{ currentProvider }}<template v-if="currentURL"> · {{ currentURL }}</template></p>
          </div>
          <el-button :disabled="!desktop || working || isOfficial || data.desktop.unavailable" @click="activate()">
            <el-icon><RefreshLeft/></el-icon>恢复官方直连
          </el-button>
        </section>
        <el-alert v-if="!desktop" :closable="false" show-icon type="info" title="浏览器仅供查看。请使用桌面应用添加模型或修改默认设置。"/>
        <el-alert v-if="data.desktop.unavailable" :closable="false" show-icon type="warning" title="无法安全读取 Codex 配置。已暂停写入，原配置保持不变。"/>
        <el-alert v-else-if="data.desktop.provider==='codex-router'" :closable="false" show-icon type="warning"
          title="当前默认仍指向旧版入口。请恢复官方直连或选择下方支持 Responses 的模型，再重启 Codex 并新建会话。"/>
        <el-alert v-else-if="data.desktop.override || data.desktop.profile" :closable="false" show-icon type="warning"
          title="检测到自定义地址或 Profile，实际连接可能受这些设置影响。"/>
        <el-alert v-if="saved" type="success" show-icon :title="saved" @close="saved=''"/>
        <section class="catalog">
          <header class="catalog-head">
            <h2>第三方模型 <span>{{ custom.length }}</span></h2>
            <div class="tools">
              <el-input v-model="search" clearable class="filter" :prefix-icon="Search" placeholder="搜索厂商或模型" aria-label="搜索厂商或模型"/>
              <el-button text circle title="重新加载" aria-label="重新加载" :disabled="working || loading" @click="load">
                <el-icon :class="{'is-loading': loading}"><RefreshRight/></el-icon>
              </el-button>
              <el-button type="primary" :disabled="!desktop || working" @click="edit()"><el-icon><Plus/></el-icon>添加模型</el-button>
            </div>
          </header>
          <p class="note">Codex 直连厂商。仅支持 Chat Completions 的配置可以保留，无法设为默认。</p>
          <div class="model-row caption" aria-hidden="true">
            <span>厂商与模型</span><span>接入协议</span><span>API Key</span><span>操作</span>
          </div>
          <article class="model-row" v-for="item of filtered" :key="item.id">
            <div class="identity">
              <strong :title="item.slug">{{ item.slug }}</strong>
              <small :title="item.baseURL">{{ item.vendor }}<template v-if="item.baseURL"> · {{ host(item.baseURL) }}</template></small>
            </div>
            <span class="protocol" :class="item.protocol"><i></i>{{ protocols[item.protocol] }}</span>
            <span class="key-state" :class="{missing:!item.hasKey}"><el-icon><Key/></el-icon>{{ item.hasKey?'已配置':'未设置' }}</span>
            <div class="row-actions">
              <el-button text :disabled="!desktop || working" @click="edit(item)">编辑</el-button>
              <el-button v-if="item.provider && item.provider===data.desktop.provider && item.slug===data.desktop.model" type="success" plain disabled>当前默认</el-button>
              <el-tooltip v-else :content="reason(item)" :disabled="!reason(item)" placement="top">
                <span><el-button type="primary" plain :disabled="!!reason(item) || working" @click="activate(item)">设为新会话默认</el-button></span>
              </el-tooltip>
            </div>
          </article>
          <el-empty v-if="!filtered.length" :image-size="72" :description="search?'没有匹配的模型':'尚未配置第三方模型'"/>
        </section>

        <details class="official" v-if="official.length">
          <summary>OpenAI 官方模型 <span>{{ official.length }}</span></summary>
          <p class="note">保留原目录中的模型记录。官方模型请在 Codex 内选择，实际可用范围取决于当前账号。</p>
          <div class="official-list"><el-tag v-for="item of official" :key="item.id" type="info" effect="plain">{{ item.slug }}</el-tag></div>
        </details>
        <p class="note foot"><el-icon><Lock/></el-icon>保存模型仅更新本机目录。切换默认设置需要再次确认，原有会话与历史用量会保留。</p>
      </template>
    </AsyncContainer>
    <el-dialog v-model="editing" :title="draft.id?'编辑模型':'添加模型'" width="min(536px,92vw)" destroy-on-close
      :close-on-click-modal="false" :close-on-press-escape="!working" :show-close="!working" @closed="clearDraft">
      <el-form label-position="top" class="model-form" @submit.prevent="save">
        <el-form-item label="厂商预设" v-if="!draft.id">
          <el-select v-model="preset" filterable placeholder="自定义或选择厂商" clearable @change="pickPreset">
            <el-option v-for="(p,i) in data?.presets" :key="i" :value="String(i)" :label="p.vendor"/>
          </el-select>
        </el-form-item>
        <el-form-item label="厂商名称" required><el-input v-model.trim="draft.vendor" maxlength="96" placeholder="例如 MiMo Token Plan"/></el-form-item>
        <el-form-item label="模型 ID" required>
          <el-select v-if="selectedPreset" v-model="draft.slug" filterable allow-create default-first-option @change="chooseSlug">
            <el-option v-for="m in selectedPreset.models" :key="m.slug" :value="m.slug" :label="m.slug"/>
          </el-select>
          <el-input v-else v-model.trim="draft.slug" :disabled="!!draft.id" maxlength="160" placeholder="请输入厂商使用的完整模型 ID"/>
        </el-form-item>
        <el-form-item label="厂商基础地址" required>
          <el-input v-model.trim="draft.baseURL" placeholder="https://api.example.com/v1" maxlength="320" @input="draft.protocol='unknown'"/>
          <small>填写厂商的 HTTPS 基础地址，不包含 /responses 或 API Key。</small>
        </el-form-item>
        <el-form-item label="厂商支持的协议" required>
          <el-select v-model="draft.protocol">
            <el-option label="已确认支持 Responses" value="responses"/>
            <el-option label="仅支持 Chat Completions" value="chat"/>
            <el-option label="尚未确认" value="unknown"/>
          </el-select>
        </el-form-item>
        <el-form-item label="API Key">
          <el-input v-model.trim="draft.key" type="password" autocomplete="new-password" maxlength="4096" :placeholder="keyHint"/>
          <small>密钥保存在当前用户的应用数据目录，供 Codex 独立读取。更改地址需重新填写。</small>
        </el-form-item>
        <el-alert v-if="error" :title="error" type="error" :closable="false" show-icon/>
      </el-form>
      <template #footer>
        <el-button :disabled="working" @click="editing=false">取消</el-button>
        <el-button type="primary" :loading="working" @click="save">保存配置</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, shallowRef } from 'vue';
import { ElMessage } from 'element-plus';
import { Search } from '@element-plus/icons-vue';
import { getModels } from '../../api/models.js';
import { desktop, runDesktop } from '../../api/desktop.js';
import AsyncContainer from '../../components/AsyncContainer.vue';
import { providerName } from '../sessions/useSessionMonitor.js';

const protocols = { responses:'Responses', chat:'不支持 Responses', unknown:'待确认' };
const data = shallowRef(null), loading=ref(true), failed=ref(false), working=ref(false);
const search=ref(''), editing=ref(false), saved=ref(''), error=ref(''), preset=ref('');
const blank=()=>({ id:'', slug:'', vendor:'', baseURL:'', protocol:'unknown', key:'' });
const draft=ref(blank());
const custom=computed(()=>data.value?.rows.filter(r=>!r.official) || []);
const official=computed(()=>data.value?.rows.filter(r=>r.official) || []);
const filtered=computed(()=>custom.value.filter(r=>[r.vendor,r.slug,r.baseURL].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())));
const current=computed(()=>custom.value.find(r=>r.provider && r.provider===data.value.desktop.provider));
const currentProvider=computed(()=>current.value?.vendor || providerName(data.value?.desktop.provider));
const currentModel=computed(()=>data.value?.desktop.unavailable ? '配置暂不可用' : data.value?.desktop.model || '由 Codex 选择');
const currentURL=computed(()=>current.value?.baseURL || '');
const isOfficial=computed(()=>data.value?.desktop.provider==='openai' && !data.value.desktop.override);
const selectedPreset=computed(()=>preset.value ? data.value?.presets[Number(preset.value)] : null);
const keyHint=computed(()=>custom.value.some(r=>r.id===draft.value.id && r.hasKey && r.baseURL===draft.value.baseURL)
  ? '已配置，留空保留现有密钥' : '可稍后补充，设置为默认前需提供');
const host=url=>new URL(url).host;
function reason(item) {
  if (!desktop) return '请在桌面应用中设置';
  if (data.value.desktop.unavailable) return '无法安全读取 Codex 配置';
  if (item.protocol!=='responses') return item.protocol==='chat' ? '厂商仅支持 Chat Completions' : '请先确认厂商支持 Responses';
  if (!item.hasKey || !item.baseURL) return '请先补充地址和 API Key';
  return '';
}
async function load() {
  loading.value=true;
  try { data.value=await getModels(); failed.value=false; }
  catch { failed.value=true; }
  finally { loading.value=false; }
}
function clearDraft() { draft.value=blank(); preset.value=''; error.value=''; }
function edit(row) {
  clearDraft();
  if (row) {
    const { id, slug, vendor, protocol, baseURL }=row;
    draft.value={ id, slug, vendor, protocol, baseURL, key:'' };
  }
  editing.value=true;
}
function pickPreset() {
  const choice=selectedPreset.value;
  draft.value=blank();
  if (!choice) return;
  draft.value.vendor=choice.vendor;
  draft.value.baseURL=choice.baseURL;
  draft.value.slug=choice.models[0]?.slug || '';
  chooseSlug();
}
function chooseSlug() {
  draft.value.protocol=selectedPreset.value?.baseURL===draft.value.baseURL
    ? selectedPreset.value.models.find(m=>m.slug===draft.value.slug)?.protocol || 'unknown' : 'unknown';
}
async function save() {
  if (working.value) return;
  working.value=true;
  error.value='';
  try {
    await runDesktop(api=>api.saveModel({ ...draft.value }));
    draft.value.key='';
    editing.value=false;
    search.value='';
    saved.value='已保存本地模型配置。新会话默认设置保持不变。';
    await load();
  } catch (e) { error.value=e.message; }
  finally { working.value=false; }
}
async function activate(row) {
  if (working.value) return;
  working.value=true;
  try {
    const result=await runDesktop(api=>row ? api.setDefault(row.id) : api.restoreOfficial());
    if (result.canceled) return;
    saved.value=(result.backup?'已备份原配置并更新默认设置。':'已创建默认配置。')+'请重启 Codex 并新建会话。';
    await load();
  } catch(e) { ElMessage.error(e.message); }
  finally { working.value=false; }
}
onMounted(load);
</script>

<style scoped>
.models { container-type:inline-size; display:grid; gap:18px; font-size:14px; line-height:1.5; }
.current-model,.catalog,.official { background:var(--bg-surface); border:1px solid var(--border-default); border-radius:14px; }
.current-model,.catalog-head,.tools,.row-actions,.key-state,.protocol,.foot { display:flex; align-items:center; }
.current-model { gap:18px; padding:22px 24px; background:linear-gradient(115deg,#163b34,var(--bg-surface) 75%); }
.current-mark { flex:none; display:grid; place-items:center; width:50px; height:50px; background:#204f44;
  border:1px solid #367465; border-radius:14px; color:var(--accent-primary); font-size:24px; }
.summary { min-width:0; flex:1; }
.summary span,.note,small,.summary p,.key-state { color:var(--text-secondary); font-size:13px; }
.summary h2,.identity>* { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.summary h2 { font-size:22px; font-weight:650; margin:3px 0; }
.summary p { overflow-wrap:anywhere; }
.catalog { overflow:hidden; padding-top:20px; }
.catalog-head,.note,.model-row { padding-inline:24px; }
.catalog-head { justify-content:space-between; flex-wrap:wrap; gap:12px; }
.catalog-head h2,.official summary { font-size:16px; line-height:24px; font-weight:600; }
.catalog-head h2 span,.official summary span { color:var(--accent-primary); margin-left:6px; font-size:14px; }
.tools,.row-actions { gap:8px; }
.el-button+.el-button { margin-left:0; }
.el-button .el-icon { margin-right:6px; }
.el-button.is-circle .el-icon { margin:0; }
.filter { width:220px; }
.catalog>.note { margin-block:8px 16px; }
.model-row { display:grid; grid-template-columns:minmax(202px,1.7fr) minmax(134px,1fr) minmax(85px,.65fr) 216px;
  align-items:center; gap:14px; padding-block:18px; border-top:1px solid var(--border-muted); }
.caption { padding-block:11px; background:#10201f; color:var(--text-secondary); font-size:12px; }
.caption span:last-child { text-align:right; padding-right:14px; }
.identity { display:grid; min-width:0; gap:4px; }
.identity strong { font-size:15px; font-weight:600; }
.protocol,.key-state { gap:7px; width:max-content; font-size:13px; }
.key-state:not(.missing),.protocol.responses { color:var(--success-text); }
.protocol.chat,.protocol.unknown { color:var(--warning-text); }
.protocol i { background:currentColor; width:6px; height:6px; border-radius:50%; }
.row-actions { justify-content:flex-end; }
.row-actions .el-button.is-plain { min-width:145px; }
.official { padding:18px 24px; }
.official summary { cursor:pointer; }
.official .note { margin:12px 0; padding:0; }
.official-list { display:flex; flex-wrap:wrap; gap:8px; }
.foot { padding-inline:4px; gap:7px; }
.model-form small { display:block; line-height:1.6; padding-top:5px; }
.model-form .el-form-item { margin-bottom:14px; }
@container (width < 780px) {
  .model-row { grid-template-columns:minmax(0,1fr) auto; gap:10px; }
  .caption { display:none; }
  .row-actions { grid-area:2 / 2; }
  .catalog-head,.model-row,.note { padding-inline:16px; }
  .filter { width:180px; }
}
@container (width < 520px) {
  .current-model,.tools { flex-wrap:wrap; }
  .current-mark { display:none; }
  .summary { flex-basis:100%; }
  .model-row { grid-template-columns:1fr; }
  .row-actions { grid-area:auto; justify-content:flex-start; }
}
</style>
