# Codex Monitor

Electron desktop app for macOS and Windows. Codex calls each provider directly. The local dashboard listens on `127.0.0.1:15730` and serves read-only metadata. Exiting the dashboard leaves direct sessions running.

Use Node.js 24 on the development machine. Run `npm ci` and `npm --prefix web-admin ci`, then `npm run desktop`. For the browser-only dashboard use `npm start` separately. Rebuild the checked-in web interface with `npm --prefix web-admin run build`.

After installing the dependencies on the target platform, you can also double-click `Codex Monitor.command` on macOS or `Codex Monitor.cmd` on Windows to start the desktop app.

Save the provider's HTTPS base URL, model ID and API key in the desktop model manager. Only models confirmed to support Responses can become the default. Confirm the change in the native dialog, restart Codex and open a new chat. The official provider can be restored in the same screen.

Open **ChatGPT 额度** in the desktop app to authorize each ChatGPT account in your system browser. The app uses a compatible local Codex CLI to display remaining Codex usage, reset times and available credit balances. Refresh one account or all accounts. Previous subscriptions need a fresh authorization. Your active Codex login and model settings are preserved.

Build the desktop distribution with `npm run desktop:mac` or `npm run desktop:win` on the respective platform. The app bundles its runtime. Read the [storage and recovery notes](docs/ADVANCED.en.md) before copying any user files.
