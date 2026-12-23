<template>
  <div class="console-page subscriptions-page">
    <el-alert v-if="!available" type="info" show-icon :closable="false"
      title="请在 Codex Monitor 桌面应用的「ChatGPT 额度」中授权和查看账号。"/>
    <AsyncContainer v-else :loading="loading" :error="!!loadError" error-text="无法读取授权账号"
      :error-detail="loadError" @retry="load">
      <header class="toolbar">
        <div>
          <h2>已授权账号 <span>{{ accounts.length }}</span></h2>
          <p>各账号独立查询 Codex 额度，保留 Codex 当前登录。</p>
        </div>
        <div class="actions">
          <el-button v-if="accounts.length > 1" :disabled="busy" @click="refresh()">
            <el-icon><RefreshRight/></el-icon>全部刷新
          </el-button>
          <el-button v-if="accounts.length" :disabled="busy" type="primary" @click="change('login')">
            <el-icon><Plus/></el-icon>添加账号
          </el-button>
        </div>
      </header>

      <section v-if="pending === 'login'" class="authorizing" role="status">
        <el-icon class="is-loading"><Loading/></el-icon>
        <div>
          <strong>请在系统浏览器中完成 ChatGPT 授权</strong>
          <p>{{ pendingId ? '请选择原账号和工作区。' : '添加其他账号时，请在登录页选择相应账号和工作区。' }}</p>
        </div>
        <el-button :loading="canceling" @click="cancel">取消授权</el-button>
      </section>
      <el-alert v-if="notice" type="warning" show-icon :title="notice" @close="notice=''"/>
      <el-card v-if="!accounts.length && pending !== 'login'" shadow="never">
        <el-empty :image-size="84" description="授权后可查看各账号的剩余额度和重置时间">
          <el-button type="primary" :disabled="busy" @click="change('login')">
            <el-icon><Plus/></el-icon>授权 ChatGPT 账号
          </el-button>
        </el-empty>
      </el-card>

      <el-card v-for="account in accounts" :key="account.id" shadow="never">
        <template #header>
          <div class="account-head">
            <div class="identity">
              <h3>
                <el-icon class="section-icon"><User/></el-icon>
                {{ account.address }}
                <el-tag v-if="account.plan" size="small" effect="plain">{{ account.plan }}</el-tag>
                <span v-if="account.workspace">{{ account.workspace }}</span>
                <span v-if="duplicateLabel(account)">#{{ account.id.slice(0,6) }}</span>
              </h3>
              <p v-if="account.snapshot">{{ account.error ? '上次成功查询' : '更新于' }} {{ dateTime(account.snapshot.at) }}</p>
            </div>
            <div class="actions">
              <el-button size="small" plain :loading="pending === 'refresh' && account.id === pendingId"
                :disabled="busy" @click="refresh([account])"><el-icon><RefreshRight/></el-icon>刷新额度</el-button>
              <el-button size="small" text :disabled="busy" @click="change('login', account.id)">重新授权</el-button>
              <el-button size="small" type="danger" text :disabled="busy" @click="change('remove', account.id)">移除</el-button>
            </div>
          </div>
        </template>
        <div class="details">
          <el-alert v-if="account.error" :title="account.error" type="warning" show-icon :closable="false"/>
          <el-alert v-if="account.snapshot?.restricted" title="该账号当前无法使用套餐内额度。" type="warning" show-icon :closable="false"/>
          <section v-for="(group,i) in account.snapshot?.groups" :key="i" class="quota-group">
            <h4>{{ group.name }}
              <span v-if="group.blocked" class="warning">已触及使用限制</span>
              <span v-if="group.balance">积分余额 {{ group.balance }}</span>
            </h4>
            <div class="windows">
              <div v-for="(item,j) in group.windows" :key="j" class="quota-window">
                <div class="quota-label">
                  <span>{{ windowLabel(item.minutes,j) }}剩余</span>
                  <strong :class="{ warning:item.used >= 100 }">{{ remaining(item.used) }}%</strong>
                </div>
                <el-progress :aria-label="windowLabel(item.minutes,j)+'剩余额度'" :stroke-width="7"
                  :percentage="remaining(item.used)" :show-text="false"/>
                <p v-if="!item.reset">未提供重置时间</p>
                <p v-else-if="item.reset <= now" class="warning">已到重置时间，请刷新额度</p>
                <p v-else>{{ dateTime(item.reset) }} 重置</p>
              </div>
            </div>
          </section>
          <p v-if="!account.snapshot && !account.error" role="status">
            {{ pendingId === account.id ? '正在查询额度…' : '等待刷新额度' }}
          </p>
        </div>
      </el-card>
      <p class="foot"><el-icon><Lock/></el-icon>授权由本机 Codex CLI 管理。移除账号仅清除此应用保存的授权。</p>
    </AsyncContainer>
  </div>
</template>

<script setup>
import { onMounted, onUnmounted, ref } from 'vue';
import AsyncContainer from '../../components/AsyncContainer.vue';
import { useQuotaAccounts } from './useQuotaAccounts.js';

const { available, accounts, busy, loading, loadError, notice, pending, pendingId, canceling,
  load, change, refresh, cancel } = useQuotaAccounts();

const now = ref(Date.now());
let timer;
onMounted(() => { timer = setInterval(() => { now.value = Date.now(); }, 30000); });
onUnmounted(() => clearInterval(timer));
const formatter = new Intl.DateTimeFormat('zh-CN',{ month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false });
const dateTime = time => formatter.format(time);
const remaining = used => Number((100 - used).toFixed(2));
const duplicateLabel = account => accounts.value.some(row => row.id !== account.id &&
  row.address === account.address && row.workspace === account.workspace);
function windowLabel(minutes,index) {
  if (!minutes) return '窗口 ' + (index + 1) + ' ';
  if (minutes === 10080) return '每周';
  if (minutes % 1440 === 0) return minutes / 1440 + ' 天';
  if (minutes % 60 === 0) return minutes / 60 + ' 小时';
  return minutes + ' 分钟';
}
</script>

<style scoped>
.subscriptions-page,.details { display:grid; grid-template-columns:minmax(0,1fr); gap:16px; }
.toolbar,.account-head,.actions,h2,h3,h4,.quota-label,.authorizing,.foot { display:flex; align-items:center; gap:8px; }
.toolbar,.account-head,.quota-label { justify-content:space-between; gap:16px; }
.toolbar,.account-head,h3,h4,.actions { flex-wrap:wrap; }
.toolbar { margin-bottom:4px; }
h2,h3,h4 { font-weight:600; color:var(--text-primary); line-height:1.5; overflow-wrap:anywhere; }
h2 { font-size:18px; }
h2 span { padding:0 8px; border-radius:8px; background:var(--bg-surface-2); color:var(--text-regular); }
h3 { font-size:16px; }
h3 span,h4 span,h2 span { font-size:13px; font-weight:500; color:var(--text-secondary); }
h4 { gap:16px; font-size:14px; }
p,.quota-label { font-size:13px; color:var(--text-secondary); line-height:1.6; }
.toolbar p,.identity p,.authorizing p { margin-top:4px; }
.authorizing { background:var(--bg-surface); border:1px solid var(--border-default); padding:16px 20px; border-radius:12px; gap:16px; }
.authorizing > .el-icon { color:var(--accent-primary); font-size:20px; }
.authorizing .el-button { margin-left:auto; }
.actions .el-button { margin:0; }
.el-button .el-icon { margin-right:6px; }
.quota-group + .quota-group { padding-top:16px; border-top:1px solid var(--border-muted); }
.windows { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,248px),1fr)); gap:16px 32px; }
.quota-window { margin-top:8px; display:grid; gap:8px; }
.quota-label { color:var(--text-regular); }
.quota-label strong { font-size:20px; font-weight:600; color:var(--accent-primary); }
.quota-window :deep(.el-progress-bar__outer) { background:var(--bg-surface-2); }
.quota-label .warning,.warning { color:var(--warning-text); }
.foot { font-size:12px; }
@media(prefers-reduced-motion:reduce) {
  .authorizing .is-loading { animation:none; }
  .quota-window :deep(.el-progress-bar__inner) { transition:none; }
}
</style>
