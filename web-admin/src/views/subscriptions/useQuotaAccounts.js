import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import { desktop, runDesktop } from '../../api/desktop.js';

export function useQuotaAccounts() {
  const available = !!desktop?.listQuotaAccounts;
  const accounts = shallowRef([]);
  const loading = ref(available), loadError = ref(''), notice = ref('');
  const pending = ref(''), pendingId = ref(''), canceling = ref(false);
  const busy = computed(() => loading.value || !!pending.value);
  let disposed = false, timer;

  async function read() {
    clearTimeout(timer);
    try {
      const data = await runDesktop(api => api.listQuotaAccounts());
      accounts.value = data.accounts;
      loadError.value = '';
      pending.value = data.pending;
      pendingId.value = data.pendingId;
      // 授权时切换页面或重新加载后，接回主进程中尚未结束的操作。
      if (!disposed && data.pending) timer = setTimeout(resume, 1000);
    } catch (err) {
      loadError.value = err.message;
      pending.value = '';
    } finally { loading.value = false; }
  }

  async function resume() {
    await read();
    if (disposed || busy.value || loadError.value) return;
    // 冷启动时查询一次，已显示的额度只在用户要求时刷新。
    await refresh(accounts.value.filter(row => !row.snapshot && !row.error));
  }

  function load() {
    loading.value = true;
    return resume();
  }

  async function refresh(rows = accounts.value) {
    if (busy.value || !rows.length) return;
    notice.value = '';
    for (const row of rows) {
      pending.value = 'refresh';
      pendingId.value = row.id;
      let failure;
      try { await runDesktop(api => api.refreshQuota(row.id)); }
      catch (err) { failure = err.message; }
      await read();
      // 单个账号的失败原因跟随列表返回，其他账号仍可刷新。
      if (failure && !accounts.value.find(item => item.id === row.id)?.error) notice.value = failure;
      if (disposed || pending.value || loadError.value) break;
    }
  }

  async function change(action, id = '') {
    if (busy.value) return;
    notice.value = '';
    pending.value = action;
    pendingId.value = id;
    try {
      const result = await runDesktop(api => action === 'login'
        ? api.authorizeChatGPT(id) : api.removeQuotaAccount(id));
      if (result.warning) notice.value = result.warning;
    } catch (err) { notice.value = err.message; }
    await read();
    if (accounts.value.some(row => row.error === notice.value)) notice.value = '';
  }

  async function cancel() {
    canceling.value = true;
    try { await runDesktop(api => api.cancelChatGPT()); }
    catch (err) { notice.value = err.message; }
    finally { canceling.value = false; }
  }

  onMounted(() => { if (available) void load(); });
  onUnmounted(() => { disposed = true; clearTimeout(timer); });
  return { available, accounts, busy, loading, loadError, notice, pending, pendingId, canceling,
    load, change, refresh, cancel };
}
