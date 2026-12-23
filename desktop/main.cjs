const { app, dialog, ipcMain, shell } = require('electron');
const { fork } = require('node:child_process');
const { mkdirSync } = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createDesktopUI } = require('./window.cjs');

const root = app.isPackaged ? path.join(process.resourcesPath, 'monitor') : path.resolve(__dirname, '..');
const appData = app.getPath('appData');
const home = path.join(app.getPath('home'), '.codex');
const profileName = process.platform === 'win32' ? 'CodexMonitor-15730' : 'CodexRouter-15730';
const userData = path.join(appData, profileName, 'desktop-ui');
const moduleFrom = name => import(pathToFileURL(path.join(root, 'lib', name + '.mjs')).href);
let ui, child, quotas, quotaTask, ready = false, quitting = false;

function serviceEnv() {
  // Do not pass API keys, Node flags or development server configuration to the child.
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|systemdrive|home|userprofile|lang|lc_all|appdata|localappdata|programfiles|programdata|username|user)$/i.test(key)) env[key] = value;
  }
  return { ...env, ELECTRON_RUN_AS_NODE:'1', MONITOR_APP_DATA:appData, ROUTER_MONITOR_HOME:home };
}

function finishQuit() {
  if (quitting && !child && !quotaTask) app.quit();
}

function quit() {
  if (quitting) return;
  quitting = true;
  ready = false;
  quotas?.close();
  ui?.destroy();
  if (child?.connected) {
    const proc = child;
    proc.send({ type:'stop' }, () => {});
    setTimeout(() => { if (proc === child) proc.kill(); }, 2500).unref();
  } else finishQuit();
}

function start(port) {
  let proc;
  try {
    proc = fork(path.join(root, 'codex-router.mjs'), [], {
      execPath:process.execPath, execArgv:[], env:serviceEnv(), cwd:userData,
      windowsHide:true, stdio:['ignore','ignore','ignore','ipc'],
    });
  } catch { void failure(); return; }
  child = proc;
  proc.once('error', () => { /* spawn failure is followed by close */ });
  proc.on('message', message => {
    if (quitting || proc !== child || message?.type !== 'ready' || message.port !== port) return;
    ready = true;
    ui.load();
  });
  proc.once('close', code => {
    if (proc !== child) return;
    ready = false;
    child = null;
    if (quitting) finishQuit();
    else void failure(code);
  });

  async function failure(code) {
    quotas?.cancel();
    ui?.closeWindow();
    const { response } = await dialog.showMessageBox({
      type:'error', title:'Codex Monitor', message:'本机监控无法启动或已停止',
      detail:code === 20 ? '15730 已被占用。请先退出旧版程序或释放端口后再试。应用不会改用其他端口。'
        : '请检查安装文件和本地数据目录的读取权限。直连会话不受影响。',
      buttons:['重试','退出'], cancelId:1,
    });
    if (quitting) return;
    if (response === 0) start(port);
    else quit();
  }
}

async function initialize() {
  const { localPaths, PanelError, PORT, ORIGIN } = await moduleFrom('profile');
  const { saveModel } = await moduleFrom('direct-models');
  const { prepareSwitch } = await moduleFrom('direct-config');
  const { createQuotaManager } = await moduleFrom('chatgpt-quotas');
  const paths = localPaths(appData, home);
  quotas = createQuotaManager(paths, url => shell.openExternal(url));
  ui = createDesktopUI({ origin:ORIGIN, profile:paths.profile, quit, canConnect:() => ready && !quitting });

  let writing = false;
  function register(channel, operation) {
    ipcMain.handle(channel, async (event, args) => {
      if (!ready || !ui.trusted(event) || writing) return { error:'操作不可用，请稍后再试。' };
      writing = true;
      try { return await operation(event, args); }
      catch (err) {
        return { error:err instanceof PanelError ? err.message : '无法完成写入，请检查配置文件与目录权限。' };
      } finally { writing = false; }
    });
  }
  register('monitor:save', (_event, input) => {
    saveModel(paths, input);
    return { ok:true };
  });
  register('monitor:switch', async (event, id) => {
    const plan = prepareSwitch(paths, id);
    const response = await ui.confirm(plan);
    if (!response || !ready || !ui.trusted(event)) return { canceled:true };
    return plan.commit();
  });
  // 额度查询只接受当前桌面窗口发起的固定操作。浏览器和 HTTP 服务均无法调用。
  ipcMain.handle('monitor:quota', async (event, action, id = '') => {
    const trusted = () => ready && ui.trusted(event);
    if (!trusted()) return { error:'请在桌面应用中操作。' };
    try {
      if (action === 'list') return quotas.list();
      if (action === 'cancel') {
        quotas.cancel();
        return { ok:true };
      }
      if (quotaTask || !['login','refresh','remove'].includes(action) || typeof id !== 'string') {
        return { error:'操作不可用，请稍后再试。' };
      }
      quotaTask = (async () => {
        if (action === 'remove') {
          const account = quotas.list().accounts.find(item => item.id === id);
          if (!account) throw new PanelError('该账号已移除，请刷新列表。');
          const label = [account.address, account.workspace, '#' + account.id.slice(0,6)].filter(Boolean).join(' · ');
          const confirmed = await ui.confirm({
            title:'移除 ' + label + ' 的额度授权？', confirmLabel:'移除账号',
            detail:'仅删除 Codex Monitor 在本机保存的此账号授权，不会退出 Codex 或清除会话记录。',
          });
          if (!confirmed || !trusted()) return { canceled:true };
        }
        return quotas.update(action, id);
      })().finally(() => { quotaTask = null; finishQuit(); });
      return await quotaTask;
    } catch (err) {
      return { error:err instanceof PanelError ? err.message : '无法访问本机授权数据，请检查目录权限。' };
    }
  });
  start(PORT);
}

app.setName('Codex Monitor');
try {
  mkdirSync(userData, { recursive:true, mode:0o700 });
  app.setPath('userData', userData);
  app.setPath('sessionData', userData);
} catch {
  dialog.showErrorBox('无法打开应用数据目录', userData);
  app.exit(1);
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => ui?.show());
  app.on('activate', () => ui?.show());
  app.on('window-all-closed', () => { /* retry dialogs and service shutdown own app lifetime */ });
  app.on('before-quit', event => {
    if (!quitting) { event.preventDefault(); quit(); }
  });
  app.whenReady().then(initialize).catch(() => {
    dialog.showErrorBox('桌面端初始化失败', '请检查 Codex Monitor 的安装文件是否完整。');
    quit();
  });
}
