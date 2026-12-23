# Codex Monitor 开发约定

- 项目沿用 codex-router 仓库和 macOS 旧数据目录。当前产品为 Codex 厂商直连配置与本机监控，固定监听 127.0.0.1:15730。禁止恢复模型请求转发、代理设置、密钥轮换池和协议转换。
- Electron 和 electron-builder 是桌面开发与构建依赖。生产逻辑仅用 Electron API 及 Node.js 24 内置的 node:sqlite、node:http、node:worker_threads、node:fs 等模块。新增生产依赖先确认。桌面入口为 desktop/main.cjs，窗口和来源限制在 desktop/window.cjs，受限桥接在 desktop/preload.cjs。修改运行文件时同步 desktop/build.yml 的文件清单。
- lib/profile.mjs 集中管理路径与端口。Mac 原有目录、配置、历史库只读，Windows 使用独立目录。写 JSON 复用 lib/json-file-store.mjs。密钥、真实用户配置、日志和数据库不应进入仓库、HTTP 响应、安装程序或诊断输出。
- lib/vendor-presets.mjs 管理厂商模板与 MiMo 密钥类型。lib/direct-models.mjs 负责只读旧目录、协议判断与新模型配置。lib/direct-config.mjs 负责备份和切换，复用 lib/codex-desktop-config.mjs 的 TOML 语法检查和模型目录字段补全。只能由用户在桌面端二次确认后写 Codex 的 config.toml。禁止修改登录态和历史会话。
- codex-router.mjs 只启动监控服务。lib/admin-api.mjs 使用 lib/admin-request-policy.mjs 的来源校验，监控接口为 GET 且要求 X-Router-Monitor。lib/live-sessions.mjs 读取索引，lib/session-forks.mjs 校验分支路径和父会话。lib/session-events.mjs、lib/usage-reader.mjs、lib/session-usage-worker.mjs、lib/usage-stats.mjs 处理用量，禁止读取 thread_items.item_json 或公开对话内容。不得把会话累计值当作单一模型或周期用量。
- 前端在 web-admin/src，已集成 Vue 3、Vue Router、Pinia、Axios、Element Plus、@element-plus/icons-vue、ECharts、Tailwind 和 Vite。优先复用 layout、components/AsyncContainer.vue、api/request.js、composables 中的 useBreakpoint、useStoredFlag、useDisclosure、useECharts，以及 styles/tokens.css、main.css、console.css。修改 UI 时参考 UI 技能并保持视觉对齐。
- 会话页复用 views/sessions 下的 SessionCore、RouteMap、SessionCard、BranchIndent、BranchToggle、sessionTree、useRouteGraph 和 useSessionMonitor。用量页复用 views/dashboard 下的 UsageCharts、UsageTable 和 usage.js。api/models.js 读取模型目录，模型写入和额度操作共用 api/desktop.js 的受限桌面桥接。
- ChatGPT 额度页使用 views/subscriptions/useQuotaAccounts.js。lib/chatgpt-quotas.mjs 管理独立账号和内存中的额度，lib/chatgpt-client.mjs 通过本机官方 Codex CLI 的 app-server 标准输入输出执行授权和查询。授权保存在 profile 下的 chatgpt-quota 独立目录，由 CLI 管理凭据。保留用户 Codex 当前登录，禁止复用或迁移原登录文件，禁止通过 HTTP 公开账号或向渲染进程传递授权链接和令牌。scripts/check-chatgpt-quotas.test.mjs 使用临时目录和模拟 CLI，不需要真实登录。
- 用 npm --prefix web-admin run build 更新 web 和 panel-manifest.json。打包用 npm run desktop:mac 或 npm run desktop:win，会新建隔离的面板输出。测试脚本在 scripts，尊重用户指定的测试范围。不要运行真实厂商调用或以真实账号做回归。
