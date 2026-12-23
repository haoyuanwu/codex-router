const { BrowserWindow, Menu, Tray, nativeImage, shell, dialog, session } = require('electron');
const path = require('node:path');

const icon = path.join(__dirname, 'assets', 'icon.png');
const mac = process.platform === 'darwin';

function createDesktopUI({ origin, profile, quit, canConnect }) {
  // 不给渲染进程 Node 权限。端口还未被本次启动的子进程接管时禁止发送面板请求。
  const panel = session.defaultSession;
  panel.setPermissionRequestHandler((_contents, _permission, respond) => respond(_permission === 'fullscreen' && _contents === win?.webContents && canConnect()));
  panel.setPermissionCheckHandler((contents, permission) =>
    permission === 'fullscreen' && contents === win?.webContents && canConnect());
  panel.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (details, respond) => {
    const url = new URL(details.url);
    const allowed = url.origin === origin && (details.resourceType !== 'mainFrame' || url.pathname === '/admin');
    respond({ cancel: !allowed || !canConnect() });
  });

  let win;
  function show() {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function load() {
    if (win && !win.isDestroyed()) {
      win.webContents.reloadIgnoringCache();
      return;
    }
    win = new BrowserWindow({
      title: 'Codex Monitor', width: 1360, height: 880, minWidth: 880, minHeight: 600,
      show: false, autoHideMenuBar: true, icon,
      webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false },
    });
    win.on('close', event => { event.preventDefault(); quit(); });
    win.once('ready-to-show', show);
    win.webContents.setWindowOpenHandler(() => ({ action:'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.on('will-redirect', event => event.preventDefault());
    win.webContents.on('will-attach-webview', event => event.preventDefault());
    win.webContents.on('did-fail-load', (_event, code, _desc, _url, mainFrame) => {
      if (!mainFrame || code === -3 || !canConnect()) return;
      show();
      dialog.showMessageBox(win, {
        type: 'error', message: '监控面板加载失败', detail: '请检查本地服务后重试。',
        buttons: ['重新加载', '退出'], cancelId: 1,
      }).then(({ response }) => response === 0 ? load() : quit());
    });
    win.loadURL(origin + '/admin#/sessions').catch(() => { /* 由 did-fail-load 统一处理 */ });
  }

  function hide() { win?.hide(); }
  const openData = () => shell.openPath(profile).then(error => {
    if (error) dialog.showErrorBox('无法打开数据目录', profile);
  });
  const actions = [
    { label: '显示控制台', click: show },
    { label: '隐藏到后台', click: hide },
    { label: '打开数据目录', click: openData },
    { type: 'separator' },
    { label: '退出 Codex Monitor', accelerator: 'CmdOrCtrl+Q', click: quit },
  ];
  const image = nativeImage.createFromPath(icon);
  const tray = new Tray(image.resize({ width: mac ? 18 : 24, height: mac ? 18 : 24, quality: 'best' }));
  tray.setToolTip('Codex Monitor · ' + origin);
  tray.setContextMenu(Menu.buildFromTemplate(actions));
  if (!mac) tray.on('click', show);
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Codex Monitor', submenu: actions },
    { role: 'editMenu', label: '编辑' },
    { label: '视图', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' },
      { role: 'zoomOut' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu', label: '窗口' },
  ]));
  function closeWindow() {
    win?.destroy();
    win = null;
  }
  return {
    show, load, closeWindow,
    destroy() { tray.destroy(); closeWindow(); },
    trusted(event) {
      if (!win || win.isDestroyed() || event.sender !== win.webContents ||
          !event.senderFrame || event.senderFrame !== win.webContents.mainFrame) return false;
      const current = new URL(event.senderFrame.url);
      return current.origin === origin && current.pathname === '/admin';
    },
    async confirm({ title, detail, confirmLabel = '确认并写入' }) {
      show();
      const { response } = await dialog.showMessageBox(win, {
        type:'question', title:'Codex Monitor', message:title, detail,
        buttons:['取消',confirmLabel], defaultId:0, cancelId:0, noLink:true,
      });
      return response === 1;
    },
  };
}

module.exports = { createDesktopUI };
