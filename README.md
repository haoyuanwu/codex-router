# Codex Monitor

macOS 和 Windows 桌面端。模型请求由 Codex 直接发送给 OpenAI 或第三方厂商。应用固定使用 `127.0.0.1:15730` 管理配置、展示本机监控，关闭应用不影响已配置的直连会话。

## 启动

开发机使用 Node.js 24 和 npm。首次从源码安装时在项目目录执行以下命令。

```sh
npm ci
npm --prefix web-admin ci
npm run desktop
```

首次安装完成后，macOS 可以双击项目目录里的 `Codex Monitor.command`，Windows 可以双击 `Codex Monitor.cmd`。两个入口都使用本项目的 Electron 启动桌面应用。请勿同时运行旧版「启动路由」。

`npm run desktop` 读取仓库中的 `web/`。修改面板源码后执行 `npm --prefix web-admin run build` 更新静态文件。仅需浏览器查看时可以单独运行 `npm start`，访问 [本机监控](http://127.0.0.1:15730/admin)。两种启动方式使用同一端口，不能同时运行。端口占用时会提示退出旧程序，不自动结束其他进程。

## 选择厂商与模型

1. 打开「模型管理」，选择已有模型或添加第三方模型。请核对厂商域名、完整模型 ID 和套餐类型。基础地址应为厂商的 HTTPS 地址，省略末尾的 `/responses`。
2. 确认该地址支持 Responses 后保存。选「仅支持 Chat Completions」或「尚未确认」的模型保留在列表中，禁止设为默认。应用不会发送测试请求。
3. 点击「设为新会话默认」，核对弹窗里的地址和模型。确认后会备份现有的 `~/.codex/config.toml`，再写入 Codex 自定义提供商、模型目录和默认设置。重启 Codex，新建会话。项目或 Profile 的特定设置可能影响最终选择。
4. 点击「恢复官方直连」并确认，恢复 OpenAI 提供商及切换前保存的官方模型偏好。官方登录在 Codex 中完成。应用不会修改登录文件、重写已存在的会话或删除旧模型。
5. 旧会话若仍指向原来的本机服务，原记录可以查看，继续使用请新建直连会话。不要将 15730 填作模型基础地址。

配置依据见 [Codex 自定义提供商](https://learn.chatgpt.com/docs/config-file/config-advanced)、[小米 MiMo](https://mimo.mi.com/docs/zh-CN/integration/codex-configuration)、[DeepSeek](https://api-docs.deepseek.com/zh-cn/quick_start/agent_integrations/codex/) 和 [阿里云百炼](https://help.aliyun.com/zh/model-studio/codex)。MiMo 的 Token Plan 与按量地址分开，使用支持自定义工具的 Responses Lite 配置。其他地址请按厂商文档确认。

## ChatGPT 额度

在桌面端打开「ChatGPT 额度」，点击「授权 ChatGPT 账号」并在系统浏览器完成登录。继续点击「添加账号」可选择其他账号或工作区。应用优先查找本机可用的 Codex CLI。若提示未找到或版本不兼容，请安装或更新官方 Codex CLI 后重新打开应用。

每个账号单独显示 Codex 套餐剩余比例、重置时间和官方返回的积分余额。可逐个刷新或全部刷新。授权失效时选择对应账号的「重新授权」。查询失败时会标明上次成功查询的时间。模型繁忙与额度是不同状态，有剩余额度时仍可能遇到容量提示。

旧版订阅账号需要在这里重新授权一次。授权只用于本机查询，保留 Codex 当前登录、默认模型和历史记录。浏览器只读面板不提供此功能。

## 监控与数据

- 「会话监控」读取当前用户的 Codex 索引。点击左上角可看历史会话。每次先载入最近 80 个用户会话以及进行中的会话和相关分支，可按需加载更早的记录。
- 「模型用量」按本地时间和轮次模型归属汇总，重复计数和无法核实的差量不计入。没有用量时显示横线。会话累计值可能跨多个模型和时间段。
- 「本机会话」按轮次开始时间统计未归档会话、耗时和工具使用。「历史用量」只读旧版数据库，默认展示近 90 天，筛选不会删数据。
- 会话状态来自本机客户端，不能据此推断厂商实时健康、订阅余额、限流窗口或最终账单。详情见 [本机数据说明](docs/ADVANCED.md)。

## 构建桌面安装包

在相应平台完成上面的两次 `npm ci` 后，选择一个构建命令。命令会重新编译面板，将所需运行环境包含在安装包内，输出到 `release/`。终端用户无需另装 Node.js。签名和公证需要发布者自己的凭据。

| 目标平台 | 命令 | 输出 |
| --- | --- | --- |
| macOS | `npm run desktop:mac` | Apple Silicon 和 Intel 的 DMG |
| Windows | `npm run desktop:win` | x64 和 ARM64 的 NSIS 安装程序 |

构建命令不自动上传安装包。源码级回归用例在 `scripts/check-*.test.mjs`，通过 `npm test` 手动运行。
