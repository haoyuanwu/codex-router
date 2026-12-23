# Storage and recovery

macOS reuses `~/Library/Application Support/CodexRouter-15730` and reads the previous catalog and history without changing them. Windows starts with template models under `%APPDATA%\CodexMonitor-15730`. Neither build contains user data.

The application keeps direct model settings under `direct/` in its data directory. Private API keys are plaintext files in `direct/keys/`. Codex reads these through its local credential command without requiring the app to be running. Treat the entire directory, including the previous configuration backups in `direct/backups/`, as private.

The desktop quota page uses a separate `CODEX_HOME` for each ChatGPT authorization under `chatgpt-quota/`. The local Codex CLI stores sensitive credentials there and manages the temporary loopback login callback. Keep this directory private. The monitor stays on port 15730. Its HTTP API does not expose account data. Quota snapshots stay in memory and refresh on the first visit after a restart. Removing an account clears the local authorization for this app only. Reauthorizing requires the same account and workspace.

Only a confirmed change in the desktop model manager modifies `~/.codex/config.toml`. Switching to OpenAI restores the saved official defaults while retaining other provider definitions. To restore a full backup, quit Codex and keep a copy of the current configuration before restoring the selected TOML file.

Usage comes from local Codex records. Per-model totals exclude repeated counts, ambiguous deltas and previous gateway sessions. Thread totals may span several models and time windows. The dashboard cannot determine provider billing, remaining quota or platform availability from local activity.
