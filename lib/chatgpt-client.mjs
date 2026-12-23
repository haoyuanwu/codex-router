// 仅在 Electron 主进程使用。授权回调、凭据存储和令牌续期均交给官方 Codex CLI。
import { spawn } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join, relative } from 'node:path';
import { createInterface } from 'node:readline';
import { check, PanelError } from './profile.mjs';

export function findCodex() {
  const windows = process.platform === 'win32';
  const name = windows ? 'codex.exe' : 'codex';
  const dirs = (process.env.PATH || '').split(delimiter).filter(dir => isAbsolute(dir));
  const candidates = [];
  if (windows) {
    const { LOCALAPPDATA, APPDATA, ProgramFiles } = process.env;
    if (LOCALAPPDATA) dirs.push(join(LOCALAPPDATA,'Microsoft','WindowsApps'), join(LOCALAPPDATA,'Programs','Codex','resources'));
    if (ProgramFiles) dirs.push(join(ProgramFiles,'Codex','resources'));
    if (APPDATA) dirs.push(join(APPDATA,'npm'));
    // npm 的 Windows 启动器是 .cmd。直接找原生二进制，始终不经过 shell。
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64';
    const triple = (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-pc-windows-msvc';
    for (const dir of dirs) {
      const npm = join(dir,'node_modules','@openai','codex');
      const native = 'codex-win32-' + arch;
      for (const root of [join(npm,'node_modules','@openai',native), join(dir,'node_modules','@openai',native), npm]) {
        for (const folder of ['bin','codex']) candidates.push(join(root,'vendor',triple,folder,name));
      }
    }
  } else if (process.platform === 'darwin') {
    for (const apps of ['/Applications', join(homedir(), 'Applications')]) {
      for (const bundle of ['ChatGPT.app','Codex.app']) {
        const resources = join(apps, bundle, 'Contents','Resources');
        candidates.push(join(resources,'codex-cli','CodexCLI.app','Contents','MacOS','codex'), join(resources,'codex'));
      }
    }
    dirs.push('/opt/homebrew/bin', '/usr/local/bin');
  }
  dirs.push(join(homedir(),'.local','bin'),join(homedir(),'.codex','bin'));
  for (const file of [...candidates, ...dirs.map(dir => join(dir,name))]) {
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) return file;
    } catch { /* 下一个安装位置 */ }
  }
  throw new PanelError('未找到 Codex CLI。请安装官方 Codex CLI 并重新打开应用。');
}

export function loginURL(value) {
  try {
    const url = new URL(value);
    const callback = new URL(url.searchParams.get('redirect_uri'));
    if (url.origin === 'https://auth.openai.com' && url.pathname === '/oauth/authorize'
        && !url.username && !url.password && !url.hash && url.searchParams.getAll('redirect_uri').length === 1
        && callback.protocol === 'http:'
        && ['127.0.0.1','localhost','[::1]'].includes(callback.hostname) && !callback.username && !callback.password
        && callback.port && callback.pathname === '/auth/callback') return url.href;
  } catch { /* 不回显登录链接 */ }
  throw new PanelError('授权地址不符合预期，已停止登录。请更新 Codex CLI。');
}

function childEnvironment(home) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(path|systemroot|windir|comspec|pathext|temp|tmp|tmpdir|systemdrive|home|userprofile|lang|lc_all|appdata|localappdata|programfiles|programdata|username|user)$/i.test(key)) env[key] = value;
  }
  // Finder 启动时的 PATH 通常没有 npm 启动脚本需要的 node。
  if (process.platform === 'darwin') env.PATH = [env.PATH,'/opt/homebrew/bin','/usr/local/bin'].filter(Boolean).join(delimiter);
  return { ...env, CODEX_HOME:home };
}

const unavailable = '无法连接 Codex CLI，请检查安装版本后重试。';
const expired = '授权已失效，请重新授权此账号。';
const timeout = '等待授权超时，请重试。';

export async function withAccountClient(home, signal, operation, executable = findCodex()) {
  signal.throwIfAborted();
  const proc = spawn(executable, ['app-server','--listen','stdio://',
    '-c','cli_auth_credentials_store="file"', '-c','analytics.enabled=false', '-c','check_for_update_on_startup=false'], {
    env:childEnvironment(home), cwd:home, windowsHide:true, stdio:['pipe','pipe','ignore'],
  });
  const closed = new Promise(resolve => proc.once('close', resolve));
  const lines = createInterface({ input:proc.stdout, crlfDelay:Infinity });
  let current, sequence = 0, stopped = false, loginId;
  function stop() {
    stopped = true;
    current?.reject(new PanelError(unavailable));
  }
  proc.once('error',stop);
  proc.stdin.on('error',stop);
  proc.stdout.on('error',stop);
  lines.on('error',stop);
  lines.once('close',stop);
  lines.on('line', line => {
    if (!current) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    if (msg?.method === 'account/login/completed' && loginId && msg.params?.loginId === loginId) {
      if (current.login) current.resolve(msg.params.success === true);
    } else if (msg?.id === current.id && !current.login && !msg.method) {
      if (msg.error) {
        const auth = /unauthorized|401|sign in|not (?:logged in|authenticated)|refresh.token|authentication required/i.test(msg.error.message);
        current.reject(new PanelError(auth ? expired : current.failure));
      } else current.resolve(msg.result);
    }
  });
  function write(message) {
    if (!stopped && proc.stdin.writable) proc.stdin.write(JSON.stringify(message) + '\n');
  }
  function wait({ method, params, failure, login = false, ms = 15000 }) {
    signal.throwIfAborted();
    check(!stopped, unavailable);
    const id = ++sequence;
    const { promise, resolve, reject } = Promise.withResolvers();
    const timer = setTimeout(() => reject(new PanelError(login ? timeout : failure)), ms);
    current = { id, resolve, reject, failure, login };
    if (!login) write({ id, method, params });
    return promise.finally(() => { current = null; clearTimeout(timer); });
  }
  signal.addEventListener('abort', stop, { once:true });
  try {
    const init = await wait({ method:'initialize', params:{
      clientInfo:{ name:'codex_monitor', title:'Codex Monitor', version:'1.0.0' }, capabilities:null,
    }, failure:unavailable });
    check(typeof init?.codexHome === 'string' && isAbsolute(init.codexHome)
      && relative(realpathSync(home), realpathSync(init.codexHome)) === '',
    '无法确认账号目录已隔离，已停止操作。请更新 Codex CLI。');
    write({ method:'initialized', params:{} });
    const read = async () => (await wait({ method:'account/read', params:{ refreshToken:false },
      failure:'读取账号失败，请重试或重新授权。' }))?.account;
    return await operation({
      async login(openBrowser) {
        check((await read()) === null, '新目录中已有登录信息，已取消授权。');
        const grant = await wait({ method:'account/login/start', params:{ type:'chatgpt' },
          failure:'无法开始授权，请关闭其他登录窗口并重试。' });
        check(grant?.type === 'chatgpt' && typeof grant.loginId === 'string' && grant.loginId, unavailable);
        loginId = grant.loginId;
        const url = loginURL(grant.authUrl);
        const completed = wait({ login:true, ms:300000 });
        const opened = Promise.resolve().then(() => {
          signal.throwIfAborted();
          return openBrowser(url);
        }).catch(() => {
          throw new PanelError('无法打开系统浏览器，请检查默认浏览器设置。');
        });
        const [success] = await Promise.all([completed, opened]);
        loginId = null;
        check(success, '未完成 ChatGPT 授权，请在浏览器中重新登录。');
      },
      async account() {
        const account = await read();
        check(account?.type === 'chatgpt', expired);
        return account;
      },
      limits:() => wait({ method:'account/rateLimits/read', ms:30000,
        failure:'额度暂时无法获取，请检查网络后重试。' }),
    });
  } finally {
    signal.removeEventListener('abort', stop);
    if (loginId && proc.stdin.writable) proc.stdin.write(JSON.stringify({
      id:++sequence, method:'account/login/cancel', params:{loginId},
    }) + '\n');
    stop();
    proc.stdin.end();
    // 只关闭本次创建的 stdio 子进程。等待它释放账号文件后再替换或清理目录。
    const fallback = setTimeout(() => proc.kill(), 3000);
    await closed;
    clearTimeout(fallback);
  }
}
