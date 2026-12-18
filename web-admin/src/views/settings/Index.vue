<template>
  <div class="space-y-6 console-page settings-page">
    <div class="flex items-center justify-between">
      <div>
        <div class="text-xl font-bold text-primary tracking-wide">路由配置</div>
        <div class="text-xs text-secondary mt-1">管理多模型视觉中继、订阅网关与模型接口</div>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-xs text-secondary font-mono">{{ currentVersion ? 'v' + currentVersion : '' }}</span>
        <el-button size="small" :loading="updateChecking" @click="handleCheckUpdate">检查更新</el-button>
      </div>
    </div>

    <!-- 配置区（统一异步状态：骨架 / 错误重试 / 内容） -->
    <AsyncContainer
      :loading="loading"
      :error="!!loadError"
      :error-detail="loadError"
      error-text="系统配置加载失败"
      :min-height="260"
      @retry="loadConfig"
    >
    <!-- 上下文压缩默认阈值 -->
    <el-card shadow="never" class="setting-card">
      <template #header>
        <div class="flex items-center gap-2">
          <el-icon class="section-icon"><Box/></el-icon>
          <span class="font-bold text-primary text-sm">上下文压缩默认阈值（所有模型共用）</span>
        </div>
      </template>
      <el-form label-position="top" class="max-w-xl">
        <el-form-item label="默认自动压缩阈值 (Tokens)" class="mb-2">
          <el-input
            v-model="compactLimitInput"
            placeholder="留空 = 不设置；例如 400000 或 400k"
            class="font-mono"
          />
          <div class="text-xs text-secondary mt-1">
            上下文用到这个数字时，客户端自动压缩会话历史，防止长任务超出上游真实上限。
            这是所有模型的默认值；单个模型可在「分组自定义模型 → 编辑模型」里单独覆盖；
            Codex 官方模型按官方策略（128k）固定，不受此项影响。保存后需重启路由生效。
          </div>
        </el-form-item>
        <el-form-item label="服务端强制压缩（智能体不压缩时的兜底）" class="mb-2">
          <div class="flex items-center gap-3 flex-wrap">
            <el-switch v-model="chatGuardEnabled" />
            <span class="text-xs text-secondary">启用后，会话 tokens 超过下方阈值时由路由直接裁剪最旧历史</span>
          </div>
          <div class="mt-2 flex items-center gap-2 flex-wrap">
            <span class="text-xs text-secondary shrink-0">强制压缩阈值</span>
            <el-input v-model="chatGuardInput" placeholder="例如 400000 或 400k" class="font-mono" style="width: 220px" />
            <span class="text-xs text-secondary">tokens（默认 400000）</span>
          </div>
          <div class="text-xs text-warning-text mt-2">
            此阈值对所有智能体生效：智能体自身不压缩（或压缩失灵）时，路由在服务端裁剪最旧历史，
            保证任务不因历史无限膨胀而被上游拒绝。裁剪只删最旧轮次，最新上下文完整保留。
          </div>
        </el-form-item>
        <el-button size="small" type="primary" :loading="chatGuardSaving || compactSaving" @click="saveCompressionSettings">保存压缩设置</el-button>
      </el-form>
    </el-card>
    <!-- 视觉中继状态 -->
    <el-card shadow="never" class="setting-card">
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <el-icon class="section-icon"><View/></el-icon>
            <span class="font-bold text-primary text-sm">纯文本模型「借眼看图」视觉中继 (Vision Relay)</span>
          </div>
        </div>
      </template>
      <!-- 视觉中继端点列表：多平台/多模型，额度耗尽自动切换 -->
      <div class="space-y-3">
        <div
          v-for="(ep, idx) in visionEndpoints"
          :key="idx"
          class="border border-default rounded-lg p-3 bg-surface-2/40"
        >
          <div class="flex items-center justify-between mb-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-semibold text-primary font-mono text-sm">{{ ep.model || '(未填模型)' }}</span>
              <span class="text-xs text-secondary font-mono truncate">@ {{ ep.host || '(未填地址)' }}</span>
              <el-tag v-if="ep.proxy?.mode === 'custom'" size="small" type="warning" effect="plain">代理</el-tag>
            </div>
            <div class="flex gap-1 shrink-0">
              <el-button size="small" text type="primary" :loading="visionTestingIdx === idx" @click="handleVisionTest(idx)">
                测试
              </el-button>
              <el-button size="small" text type="danger" :disabled="visionEndpoints.length <= 1" @click="visionEndpoints.splice(idx, 1)">
                删除
              </el-button>
            </div>
          </div>
          <div class="grid grid-cols-1 md:grid-cols-3 gap-x-3 gap-y-2 text-xs">
            <el-input v-model="ep.model" size="small" placeholder="视觉模型，如 qwen3.8-max" class="font-mono" />
            <el-input v-model="ep.host" size="small" placeholder="API 地址 host" class="font-mono" />
            <el-input v-model="ep.prefix" size="small" placeholder="路径前缀，如 /compatible-mode/v1" class="font-mono" />
            <el-input v-model="ep.envKey" size="small" placeholder="密钥环境变量名（如 aliyun_video_key）" class="font-mono" />
            <el-select v-model="ep.protocol" size="small">
              <el-option label="https" value="https" />
              <el-option label="http" value="http" />
            </el-select>
          </div>
          <div class="mt-2">
            <ProxyConfigEditor v-model="ep.proxy" size="small" />
          </div>
          <div v-if="visionTestResult && visionTestResult.idx === idx" class="text-xs mt-1">
            <span v-if="visionTestResult.ok" class="text-success">
              连接正常：{{ visionTestResult.latencyMs }}ms · {{ visionTestResult.model }}
            </span>
            <span v-else class="text-danger break-all">测试失败：{{ visionTestResult.error }}</span>
          </div>
        </div>

        <el-button size="small" plain @click="addVisionEndpoint">
          <el-icon class="mr-1"><Plus /></el-icon>添加视觉端点
        </el-button>

        <div class="flex items-center gap-3">
          <el-button type="primary" :loading="visionSaving" @click="handleVisionSave">保存全部端点</el-button>
          <el-button :loading="visionTestingAll" @click="handleVisionTestAll">测试全部端点</el-button>
          <span class="text-xs text-secondary">
            额度耗尽（429/配额错误）自动冷却该端点并切换下一个，不影响任务执行
          </span>
        </div>
        <div class="text-xs text-secondary leading-relaxed">
          「密钥环境变量」怎么填：先在系统里保存密钥（Windows 命令行执行
          <code>setx 变量名 你的密钥</code>，如 <code>setx aliyun_video_key sk-xxx</code>；macOS 执行 <code>launchctl setenv 变量名 你的密钥</code>），
          然后在这里填<b>变量名</b>（如 aliyun_video_key）。「测试」按钮会真实发一张图验证这个端点能不能用。
        </div>
      </div>
      <div v-if="configLoaded" class="mt-3 text-xs text-secondary">
        全局代理地址: <span class="font-mono text-regular">{{ proxyAddress || '未配置' }}</span>（viaProxy 通道经 HTTP CONNECT 隧道）
      </div>
    </el-card>

    <!-- Cursor 订阅网关（内置 Web 面板管理：状态/账号池/crsr_ key 增删） -->
    <el-card shadow="never" class="setting-card">
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <el-icon class="section-icon"><Promotion/></el-icon>
            <span class="font-bold text-primary text-sm">Cursor 订阅网关</span>
            <el-tag
              :type="cursorGw.running ? 'success' : 'danger'"
              size="small"
              effect="plain"
            >
              {{ cursorGw.running ? '运行中（端口 ' + cursorGw.port + '）' : '未运行' }}
            </el-tag>
          </div>
          <div class="flex gap-2">
            <el-button v-if="!cursorGw.running" type="primary" size="small" :loading="cursorGwStarting" @click="startCursorGw">启动网关</el-button>
            <el-button v-else size="small" :loading="cursorGwRestarting" @click="restartCursorGw">重启网关</el-button>
            <el-button v-if="cursorGw.running" size="small" type="warning" plain :loading="cursorGwStopping" @click="stopCursorGw">停止网关</el-button>
            <el-button size="small" :loading="cursorGwUpstreamChecking" @click="checkGatewayUpstream">检查网关更新</el-button>
            <el-button size="small" :loading="cursorGwLoading" @click="loadCursorGw">刷新状态</el-button>
          </div>
        </div>
      </template>
      <div v-if="cursorGwUpstream" class="text-xs mb-3 flex items-center gap-2 flex-wrap rounded-lg px-3 py-2 bg-surface-2/60">
        <span>网关源码：</span>
        <span class="font-mono">v{{ cursorGwUpstream.local.version || '?' }}</span>
        <span class="text-secondary">（快照 {{ cursorGwUpstream.local.commit ? cursorGwUpstream.local.commit : '初始' }}）</span>
        <el-tag v-if="cursorGwUpstream.upToDate" type="success" size="small" effect="plain">已是上游最新</el-tag>
        <template v-else>
          <el-tag type="warning" size="small" effect="plain">上游有更新：{{ cursorGwUpstream.latest.sha }} {{ cursorGwUpstream.latest.message?.slice(0, 40) }}</el-tag>
          <el-button size="small" type="primary" plain :loading="cursorGwUpstreamUpdating" @click="updateGatewayUpstream">一键更新网关</el-button>
        </template>
      </div>
      <div class="text-xs text-secondary leading-relaxed mb-3">
        把 Cursor Pro 订阅额度转成 OpenAI 兼容接口的内置网关：多账号额度池、额度耗尽自动切换。
        在这里添加/删除 crsr_ key（Cursor 设置 → API KEY），模型自动在 Codex 下拉出现（<code>cursor/…</code>）。
      </div>
      <div v-if="cursorGw.error" class="text-xs text-danger mb-2">{{ cursorGw.error }}</div>

      <!-- 可用模型清单（读路由目录，网关离线也能看） -->
      <div v-if="cursorModels.length" class="mb-3">
        <div class="text-xs text-secondary mb-1">网关可用模型（{{ cursorModels.length }} 个，选中账号后按账号支持情况过滤）：</div>
        <div class="flex flex-wrap gap-1">
          <el-tag v-for="model in cursorModels" :key="model.slug" size="small" effect="plain" class="font-mono">
            {{ model.slug }}
          </el-tag>
        </div>
      </div>
      <div v-else-if="!cursorGwLoading" class="text-xs text-secondary mb-3">
        暂无 cursor-* 模型目录：接入 Cursor 账号后自动生成，或在「模型管理」手动添加。
      </div>

      <!-- 账号池表格 -->
      <el-table :data="cursorAccounts" size="small" class="custom-table" empty-text="尚未添加 Cursor 账号">
        <el-table-column label="备注" min-width="120">
          <template #default="{ row }">
            <span class="font-medium">{{ row.label || '未命名' }}</span>
            <span class="text-xs text-secondary">({{ row.hint }})</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="110">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'active' ? 'success' : 'danger'" effect="plain">
              {{ row.status === 'active' ? '正常' : (row.disabledReason || '停用') }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="可用模型数" width="120">
          <template #default="{ row }">
            {{ Array.isArray(row.models) ? row.models.length : 0 }}
            <el-tooltip :content="(row.models || []).join(', ')" placement="top" :show-after="100">
              <span class="text-xs text-secondary">(悬停看详情)</span>
            </el-tooltip>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="120" fixed="right">
          <template #default="{ row }">
            <el-button size="small" text type="danger" @click="removeCursorAccount(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <!-- 添加账号表单 -->
      <div class="mt-4 flex items-end gap-3 flex-wrap">
        <el-form class="flex items-end gap-2 flex-wrap" :inline="true" label-position="top">
          <el-form-item label="crsr_ Key（或留空用 CURSOR_KEY 环境变量）" class="mb-0">
            <!-- type=password：crsr_ 是敏感凭据，避免明文展示被肩窥 -->
            <el-input
              v-model="cursorNewKey"
              type="password"
              show-password
              placeholder="crsr_…（留空 = 用机器 CURSOR_KEY）"
              class="font-mono"
              style="min-width:280px"
            />
          </el-form-item>
          <el-form-item label="备注" class="mb-0">
            <el-input v-model="cursorNewLabel" placeholder="例如：主力账号" style="width:140px" />
          </el-form-item>
          <el-form-item class="mb-0">
            <el-button type="primary" :loading="cursorAdding" @click="addCursorAccount">
              添加账号
            </el-button>
          </el-form-item>
        </el-form>
      </div>
    </el-card>

    </AsyncContainer>

    <!-- Claude Desktop 接入管理（Anthropic 网关模式） -->
    <el-card shadow="never" class="setting-card">
      <template #header>
        <div class="flex items-center justify-between flex-wrap gap-2">
          <div class="flex items-center gap-2">
            <el-icon class="section-icon"><Cpu/></el-icon>
            <span class="font-bold text-primary text-sm">Claude Desktop 接入（Anthropic 网关）</span>
            <el-tag v-if="claudeState.platform" size="small" effect="plain">{{ claudeState.platform }}</el-tag>
            <el-tag v-if="claudeState.installed" size="small" type="success" effect="plain">v{{ claudeState.version }}</el-tag>
            <el-tag size="small" :type="claudeState.gateway?.active ? 'success' : 'info'" effect="plain">
              {{ claudeState.gateway?.active ? '已接入（近 24h 有流量）' : '未检测到流量' }}
            </el-tag>
            <el-tag size="small" :type="claudeState.running ? 'success' : 'warning'" effect="plain">
              {{ claudeState.running ? '运行中' : '未运行' }}
            </el-tag>
          </div>
          <div class="flex items-center gap-1 flex-wrap">
            <el-button size="small" :loading="claudeLoading" @click="loadClaudeDesktopState">刷新状态</el-button>
            <el-button size="small" type="primary" @click="openClaudeDialog">暴露模型与别名</el-button>
            <el-button size="small" :loading="claudeTesting" @click="handleClaudeTest">连通性测试</el-button>
            <el-button size="small" plain :loading="claudeRestarting" @click="handleClaudeRestart">重启 Claude 桌面端</el-button>
          </div>
        </div>
      </template>

      <div class="text-xs text-secondary leading-relaxed mb-3">
        Claude Desktop 走 <b>Developer → Configure Third-Party Inference → Gateway</b>（Anthropic Messages 协议）接入本路由，
        由路由的 Anthropic 兼容层转换到所有模型通道。Desktop 侧网关配置经系统加密存储、路由侧不可读写，
        因此接入状态以<b>真实流量</b>为准（下方统计来自适配器）。模型在 Desktop 里显示为 claude-* 别名，
        面板表格给出别名 ↔ 真实模型对照。
        当前对 Desktop 暴露
        <b class="text-primary">{{ claudeState.expose?.count ?? '—' }}</b>
        个模型（{{ claudeState.expose?.mode === 'custom' ? '自定义白名单' : '全部目录模型' }}），点击「暴露模型与别名」可调整勾选与自定义别名，保存即时生效。
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
        <div class="border border-default rounded-lg p-3 bg-surface-2/40">
          <div class="text-xs text-secondary mb-1">Gateway Base URL（Desktop 面板填写值）</div>
          <div class="flex items-center gap-2">
            <code class="text-xs font-mono text-primary truncate flex-1">{{ claudeGatewayUrl }}</code>
            <el-button size="small" text type="primary" @click="copyClaudeText(claudeGatewayUrl)">复制</el-button>
          </div>
        </div>
        <div class="border border-default rounded-lg p-3 bg-surface-2/40">
          <div class="text-xs text-secondary mb-1">Gateway API Key（凭据类型选 Static API key）</div>
          <div class="flex items-center gap-2 flex-wrap">
            <template v-if="claudeState.credentials?.openMode">
              <code class="text-xs font-mono text-primary">local-claude</code>
              <el-button size="small" text type="primary" @click="copyClaudeText('local-claude')">复制</el-button>
              <span class="text-xs text-secondary">开放模式：任意 Key 可用</span>
            </template>
            <template v-else>
              <el-button size="small" type="warning" plain :loading="claudeKeyCreating" @click="handleCreateClaudeKey">
                创建 Desktop 专用 Key
              </el-button>
              <span class="text-xs text-secondary">路由已启用 API Key，Desktop 必须填真实 Key</span>
            </template>
          </div>
          <div v-if="claudeKeyResult" class="mt-2 text-xs">
            <span class="text-warning-text">Key 仅显示一次（client=claude-desktop），请立即粘贴到 Desktop：</span>
            <div class="flex items-center gap-2 mt-1">
              <code class="text-xs font-mono text-primary break-all">{{ claudeKeyResult }}</code>
              <el-button size="small" text type="primary" @click="copyClaudeText(claudeKeyResult)">复制</el-button>
            </div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3 text-xs">
        <div class="border border-default rounded-lg p-2 bg-surface-2/40">
          <div class="text-secondary">总请求数</div>
          <div class="text-base font-bold text-primary">{{ claudeState.totals?.requests ?? 0 }}</div>
        </div>
        <div class="border border-default rounded-lg p-2 bg-surface-2/40">
          <div class="text-secondary">错误数</div>
          <div class="text-base font-bold" :class="(claudeState.totals?.errors ?? 0) > 0 ? 'text-danger' : 'text-primary'">{{ claudeState.totals?.errors ?? 0 }}</div>
        </div>
        <div class="border border-default rounded-lg p-2 bg-surface-2/40">
          <div class="text-secondary">Tokens（入 / 出）</div>
          <div class="text-base font-bold text-primary">{{ formatClaudeTokens(claudeState.totals?.inputTokens) }} / {{ formatClaudeTokens(claudeState.totals?.outputTokens) }}</div>
        </div>
        <div class="border border-default rounded-lg p-2 bg-surface-2/40">
          <div class="text-secondary">最近请求</div>
          <div class="text-base font-bold text-primary">{{ claudeState.gateway?.lastRequestAt ? formatClaudeTime(claudeState.gateway.lastRequestAt) : '—' }}</div>
        </div>
      </div>

      <el-table :data="claudeModelRows" size="small" class="mb-3" max-height="260">
        <el-table-column prop="alias" label="Desktop 别名" width="150">
          <template #default="{ row }"><code class="text-xs">{{ row.alias }}</code></template>
        </el-table-column>
        <el-table-column prop="model" label="真实模型" min-width="150" />
        <el-table-column label="上下文" width="110" align="right">
          <template #default="{ row }">
            <span v-if="row.maxInputTokens">{{ formatClaudeTokens(row.maxInputTokens) }}</span>
            <span v-else class="text-secondary">—</span>
            <el-tag v-if="row.supports1m" size="small" type="success" effect="plain" class="ml-1">1M</el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="requests" label="请求" width="70" align="right" />
        <el-table-column prop="errors" label="错误" width="70" align="right">
          <template #default="{ row }">
            <span :class="row.errors > 0 ? 'text-danger' : ''">{{ row.errors }}</span>
          </template>
        </el-table-column>
        <el-table-column label="Tokens（入/出）" width="150" align="right">
          <template #default="{ row }">{{ formatClaudeTokens(row.inputTokens) }} / {{ formatClaudeTokens(row.outputTokens) }}</template>
        </el-table-column>
        <el-table-column label="最近请求" width="120">
          <template #default="{ row }">{{ row.lastRequestAt ? formatClaudeTime(row.lastRequestAt) : '—' }}</template>
        </el-table-column>
      </el-table>

      <div v-if="claudeTestResult" class="text-xs mb-3">
        <span v-if="claudeTestResult.ok" class="text-success">
          探活成功：{{ claudeTestResult.latencyMs }}ms · {{ claudeTestResult.model }}（{{ claudeTestResult.alias }}） · stop_reason={{ claudeTestResult.stopReason }} · 回复「{{ claudeTestResult.snippet }}」
        </span>
        <span v-else class="text-danger break-all">探活失败：{{ claudeTestResult.error || ('HTTP ' + claudeTestResult.status) }}</span>
      </div>

      <el-collapse v-if="claudeState.recentEvents?.length" class="mb-2">
        <el-collapse-item :title="`最近事件（${claudeState.recentEvents.length}）`" name="events">
          <div class="text-xs font-mono space-y-1 max-h-48 overflow-y-auto">
            <div v-for="(ev, idx) in claudeState.recentEvents" :key="idx" class="flex gap-2">
              <span class="text-secondary shrink-0">{{ formatClaudeTime(ev.at) }}</span>
              <span class="shrink-0">{{ ev.event.replace('anthropic.', '') }}</span>
              <span class="text-secondary truncate">{{ ev.model }}{{ ev.stopReason ? ` · ${ev.stopReason}` : '' }}{{ ev.errorCode ? ` · ${ev.errorCode}` : '' }}{{ ev.latencyMs ? ` · ${ev.latencyMs}ms` : '' }}</span>
            </div>
          </div>
        </el-collapse-item>
      </el-collapse>

      <div v-if="claudeState.gateway?.note" class="text-xs text-warning-text">{{ claudeState.gateway.note }}</div>
    </el-card>

    <el-dialog v-model="claudeDialogOpen" title="Claude Desktop：暴露模型与别名" :width="isMobile ? '96%' : '1000px'" class="custom-dialog-pro" append-to-body>
      <div class="text-xs text-secondary mb-2">
        勾选要对 Claude Desktop 暴露的模型（未勾选的不会出现在 Desktop 模型列表）；自定义别名留空则使用
        claude-&lt;8hex&gt; 默认派生。别名规则：claude- 开头、仅小写字母/数字、不带连字符，全局唯一。
      </div>
      <div class="flex items-center gap-3 mb-2">
        <el-input
          v-model="claudeSearch"
          size="small"
          clearable
          placeholder="搜索模型名…"
          style="width: 180px"
        />
        <el-button size="small" text type="primary" @click="claudeSelected = claudeState.catalog?.map((c) => c.model) || []">全选</el-button>
        <el-button size="small" text type="primary" @click="claudeSelected = []">清空</el-button>
        <span class="text-xs text-secondary">已选 {{ claudeSelected.length }} / {{ claudeState.catalog?.length || 0 }}</span>
      </div>
      <el-table
        :data="claudeDialogRows"
        size="small"
        max-height="360"
      >
        <el-table-column width="52" align="center">
          <template #header>
            <el-checkbox
              :model-value="claudeAllSelected"
              :indeterminate="claudeSelected.length > 0 && !claudeAllSelected"
              @update:model-value="toggleClaudeAll"
            />
          </template>
          <template #default="{ row }">
            <el-checkbox
              :model-value="claudeSelected.includes(row.model)"
              @update:model-value="toggleClaudeModel(row.model, $event)"
            />
          </template>
        </el-table-column>
        <el-table-column label="真实模型" min-width="210">
          <template #default="{ row }">
            <div class="text-sm leading-tight">{{ row.displayName || row.model }}</div>
            <div class="text-xs text-secondary font-mono">{{ row.model }}</div>
          </template>
        </el-table-column>
        <el-table-column label="分组" width="110">
          <template #default="{ row }">
            <el-tag v-if="row.channel" size="small" effect="plain" class="font-mono">{{ row.channel }}</el-tag>
            <span v-else class="text-xs text-secondary">—</span>
          </template>
        </el-table-column>
        <el-table-column label="当前别名（Desktop 显示）" min-width="170">
          <template #default="{ row }"><code class="text-xs">{{ row.alias }}</code></template>
        </el-table-column>
        <el-table-column label="自定义别名（留空=默认）" min-width="170">
          <template #default="{ row }">
            <el-input
              v-model="claudeAliasEdits[row.model]"
              size="small"
              placeholder="claude-xxx"
              class="font-mono"
              :disabled="!claudeSelected.includes(row.model)"
            />
          </template>
        </el-table-column>
        <el-table-column label="上下文窗口（tokens）——可选可填" min-width="150">
          <template #default="{ row }">
            <el-select
              v-model="claudeContextEdits[row.model]"
              size="small"
              filterable
              allow-create
              default-first-option
              clearable
              class="font-mono"
              :disabled="!claudeSelected.includes(row.model)"
              :placeholder="row.catalogContextWindow ? String(row.catalogContextWindow) : '自动'"
            >
              <el-option v-for="p in CONTEXT_PRESETS" :key="p.value" :value="p.value" :label="`${p.label} · ${p.value}`" />
            </el-select>
            <div v-if="claudeContextValue(row)" class="text-xs mt-0.5 text-secondary">{{ formatClaudeTokens(claudeContextValue(row)) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="1M 变体" width="90" align="center">
          <template #default="{ row }">
            <el-tooltip content="开启：原值上报并声明 1M，Desktop 选择器会额外显示「xxx 1M」变体（同名两条）；关闭：单条目，上下文 ≥1M 时按 999,999 上报（Desktop 对 ≥100 万自动展开变体）" placement="top">
              <el-switch
                v-model="claudeSupports1mEdits[row.model]"
                size="small"
                :disabled="!claudeSelected.includes(row.model)"
              />
            </el-tooltip>
          </template>
        </el-table-column>
      </el-table>
      <template #footer>
        <el-button @click="claudeDialogOpen = false">取消</el-button>
        <el-button
          size="small"
          text
          type="warning"
          @click="handleClaudeResetExpose"
        >恢复全部模型+默认别名</el-button>
        <el-button type="primary" :loading="claudeSaving" @click="saveClaudeExpose">保存（即时生效）</el-button>
      </template>
    </el-dialog>

  <el-dialog v-model="showUpdateDialog" title="软件更新" :width="isMobile ? '94%' : '520px'" class="custom-dialog-pro" append-to-body>
    <template v-if="updateDone">
      <el-result icon="success" title="更新完成" sub-title="服务正在优雅重启，约 3 秒后刷新页面即可使用新版本">
        <template #extra>
          <el-button type="primary" @click="reloadPage">刷新页面</el-button>
        </template>
      </el-result>
    </template>
    <template v-else>
      <div class="space-y-3">
        <div class="flex items-center justify-between text-sm">
          <span class="text-secondary">当前版本</span>
          <span class="font-mono">v{{ updateInfo?.current || currentVersion }}</span>
        </div>
        <div class="flex items-center justify-between text-sm">
          <span class="text-secondary">最新版本</span>
          <span class="font-mono font-semibold">{{ updateInfo?.latest || (updateChecking ? '查询中…' : '—') }}</span>
        </div>
        <el-alert
          v-if="updateInfo && !updateInfo.hasUpdate"
          type="success"
          :closable="false"
          title="已是最新版本"
        />
        <div v-if="updateInfo?.notes" class="text-xs text-secondary whitespace-pre-wrap border-t border-muted pt-2 max-h-56 overflow-auto">{{ updateInfo.notes }}</div>
      </div>
    </template>
    <template #footer>
      <el-button @click="showUpdateDialog = false">关闭</el-button>
      <el-button
        v-if="updateInfo?.hasUpdate && !updateDone"
        type="primary"
        :loading="updateApplying"
        @click="handleApplyUpdate"
      >一键更新</el-button>
    </template>
  </el-dialog>
  </div>
</template>

<script setup>
import { ref, reactive, computed, onMounted } from 'vue';
import request from '../../api/request.js';
import {
  getSystemConfig, saveSystemConfig, testVisionRelay, getCursorGatewayStatus, listCursorGatewayAccounts, addCursorGatewayAccount, removeCursorGatewayAccount, restartCursorGateway, startCursorGateway, stopCursorGateway, listCursorGatewayModels, checkForUpdate, applyUpdate, getModelContextDefaults, saveModelContextDefaults, getRouterStatus,
  getClaudeDesktopState, testClaudeDesktop, restartClaudeDesktopApp, createClaudeDesktopKey,
  setClaudeDesktopExpose, setClaudeDesktopAliases, setClaudeDesktopModelOptions,
} from '../../api/system.js';
import { ElMessage, ElMessageBox } from 'element-plus';
import AsyncContainer from '../../components/AsyncContainer.vue';
import ProxyConfigEditor from '../../components/ProxyConfigEditor.vue';
import { useBreakpoint } from '../../composables/useBreakpoint.js';

const { isMobile } = useBreakpoint();

const loading = ref(true);
const loadError = ref('');
const currentVersion = ref('');
const updateChecking = ref(false);
const updateInfo = ref(null);
const showUpdateDialog = ref(false);
const updateApplying = ref(false);
const updateDone = ref(false);

// 全局默认压缩阈值
const compactLimitInput = ref('');
// 加载时的原始值快照与加载失败标记：保存只在值有变化时下发阈值——
// 空输入被解释为 null（清除阈值），盲目下发会把没动过的配置误清掉
const compactOriginal = ref(null);
const compactLoadFailed = ref(false);
const chatGuardEnabled = ref(true);
const chatGuardInput = ref('');
const chatGuardSaving = ref(false);
const compactSaving = ref(false);

async function loadCompactDefault() {
  compactLoadFailed.value = false;
  try {
    const res = await getModelContextDefaults({ skipGlobalError: true });
    compactLimitInput.value = res?.autoCompactTokenLimit ? String(res.autoCompactTokenLimit) : '';
    compactOriginal.value = compactLimitInput.value;
  } catch {
    // 读取失败保持留空；记录失败态，保存时跳过阈值子调用（仅保存开关）
    compactOriginal.value = null;
    compactLoadFailed.value = true;
  }
  // 服务端强制压缩（chatGuard）
  try {
    const res = await request({ url: '/chat-guard', method: 'get', skipGlobalError: true });
    chatGuardEnabled.value = res?.enabled !== false;
    chatGuardInput.value = res?.maxContextTokens ? String(res.maxContextTokens) : '';
  } catch { /* 保持默认 */ }
}

// 一个按钮同时保存「默认压缩阈值」与「服务端强制压缩」——此前按钮只发 chatGuard
// 字段，阈值输入框的修改被静默丢弃（2026-09-11 审计 P0）。阈值仅在与加载原始值
// 不同时才下发；加载失败时只保存开关，不动阈值。
async function saveCompressionSettings() {
  if (compactLoadFailed.value) {
    ElMessage.warning('默认压缩阈值加载失败，本次仅保存开关，未改动阈值');
  } else if (String(compactLimitInput.value ?? '').trim() !== String(compactOriginal.value ?? '')) {
    await saveCompactDefault();
  }
  await saveChatGuard();
}

async function saveChatGuard() {
  const raw = String(chatGuardInput.value || '').trim();
  let value = 400_000;
  if (raw) {
    const m = /^([0-9]+(?:\.[0-9]+)?)([kKmM])?$/.exec(raw);
    if (!m) {
      ElMessage.warning('请填写正整数（支持 k / M 简写，如 400k、1M）');
      return;
    }
    value = Math.round(Number(m[1]) * (m[2]?.toLowerCase() === 'm' ? 1_000_000 : m[2]?.toLowerCase() === 'k' ? 1000 : 1));
  }
  chatGuardSaving.value = true;
  try {
    const res = await request({
      url: '/chat-guard',
      method: 'post',
      data: { enabled: chatGuardEnabled.value, maxContextTokens: value },
      skipGlobalError: true,
    });
    ElMessage.success(res.message || `服务端强制压缩已保存（${value} tokens）；重启路由后生效`);
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || '保存失败');
  } finally {
    chatGuardSaving.value = false;
  }
}

async function saveCompactDefault() {
  const raw = String(compactLimitInput.value || '').trim();
  let value = null;
  if (raw) {
    const m = /^([0-9]+(?:\.[0-9]+)?)([kKmM])?$/.exec(raw);
    if (!m) {
      ElMessage.warning('请填写正整数（支持 k / M 简写，如 400k、1M），或留空');
      return;
    }
    value = Math.round(Number(m[1]) * (m[2]?.toLowerCase() === 'm' ? 1_000_000 : m[2]?.toLowerCase() === 'k' ? 1000 : 1));
    if (!Number.isFinite(value) || value <= 0) {
      ElMessage.warning('压缩阈值必须为正整数（tokens）');
      return;
    }
  }
  compactSaving.value = true;
  try {
    await saveModelContextDefaults({ autoCompactTokenLimit: value });
    // 同步快照为后端当前值，避免重复点击时对未变化的值重复下发
    compactOriginal.value = String(compactLimitInput.value ?? '').trim();
    ElMessage.success('默认压缩阈值已保存；重启路由后写回模型目录生效');
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    compactSaving.value = false;
  }
}

function reloadPage() {
  setTimeout(() => window.location.reload(), 300);
}

async function handleCheckUpdate() {
  updateChecking.value = true;
  try {
    const res = await checkForUpdate({ skipGlobalError: true });
    updateInfo.value = res;
    showUpdateDialog.value = true;
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || err.message || '检查更新失败（需网络或全局代理可达 GitHub）');
  } finally {
    updateChecking.value = false;
  }
}

async function handleApplyUpdate() {
  updateApplying.value = true;
  try {
    const res = await applyUpdate();
    updateDone.value = true;
    ElMessage.success(res.message || '已更新，服务重启中');
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || err.message || '更新失败');
  } finally {
    updateApplying.value = false;
  }
}
function serializeVisionEndpoint(ep) {
  const result = {
    model: ep.model?.trim() || '',
    host: ep.host?.trim() || '',
    prefix: ep.prefix?.trim() || '/compatible-mode/v1',
    protocol: ep.protocol || 'https',
    envKey: ep.envKey?.trim() || '',
  };
  if (ep.proxy?.mode === 'custom' && ep.proxy.url?.trim()) {
    result.viaProxy = true;
    result.proxyUrl = ep.proxy.url.trim();
  } else if (ep.proxy?.mode === 'global') {
    result.viaProxy = true;
  } else {
    result.viaProxy = false;
  }
  return result;
}

// 用指定端点配置真实测试视觉中继（发 1x1 图片验证全链路）
async function handleVisionTest(idx) {
  const ep = visionEndpoints.value[idx];
  if (!ep?.host?.trim() || !ep?.model?.trim()) {
    ElMessage.warning('请先填写该端点的视觉模型与 API 地址');
    return;
  }
  visionTestingIdx.value = idx;
  visionTestResult.value = null;
  // 免费共享端点（如 NVIDIA Trial）可能几十秒才响应，先给即时反馈，避免「点击像没反应」
  ElMessage.info('正在测试该视觉端点…免费共享端较慢，最长约 2.5 分钟，请稍候');
  try {
    const res = await testVisionRelay({ relay: serializeVisionEndpoint(ep) });
    visionTestResult.value = { ...(res || { ok: false, error: '无响应' }), idx };
  } catch (err) {
    visionTestResult.value = { ok: false, error: err.response?.data?.error?.message || err.message || '测试失败', idx };
  } finally {
    visionTestingIdx.value = null;
  }
}

// 顺序测试全部端点
async function handleVisionTestAll() {
  visionTestingAll.value = true;
  try {
    for (let idx = 0; idx < visionEndpoints.value.length; idx += 1) {
      const ep = visionEndpoints.value[idx];
      if (!ep?.host?.trim() || !ep?.model?.trim()) continue;
      const res = await testVisionRelay({ relay: serializeVisionEndpoint(ep) });
      ElMessage[res?.ok ? 'success' : 'warning'](
        `${ep.model}@${ep.host}: ${res?.ok ? `${res.latencyMs}ms` : (res?.error || '失败')}`,
      );
    }
  } catch { /* 拦截器提示 */ } finally {
    visionTestingAll.value = false;
  }
}

// 保存视觉中继多端点配置（走 config PUT：revision + 脱敏占位回填）
async function handleVisionSave() {
  const endpoints = visionEndpoints.value.map(serializeVisionEndpoint);
  const invalid = endpoints.find((ep) => !ep.host || !ep.model || !ep.envKey);
  if (invalid) {
    ElMessage.warning('每个端点都必须填写：视觉模型、服务器地址、密钥环境变量');
    return;
  }
  visionSaving.value = true;
  try {
    const current = await getSystemConfig({ skipGlobalError: true });
    const config = JSON.parse(JSON.stringify(current.config || {}));
    config.visionRelay = {
      ...visionRelayExtras.value,
      endpoints,
    };
    await saveSystemConfig({ revision: current.revision, config });
    ElMessage.success(`视觉中继已保存 ${endpoints.length} 个端点；重启路由后生效`);
    visionTestResult.value = null;
    await loadConfig();
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    visionSaving.value = false;
  }
}

const visionEndpoints = ref([]);
const visionRelayExtras = ref({ concurrency: 3, cacheMaxEntries: 64, maxImagesPerRequest: 8 });
const visionTestingIdx = ref(null);
const visionTestingAll = ref(false);
const visionSaving = ref(false);
const visionTestResult = ref(null);

function emptyVisionEndpoint() {
  return {
    model: '',
    host: '',
    prefix: '/compatible-mode/v1',
    protocol: 'https',
    envKey: '',
    proxy: { mode: 'direct', url: '' },
  };
}
function addVisionEndpoint() {
  visionEndpoints.value.push(emptyVisionEndpoint());
}
// 全局代理地址：仅在配置存在时展示；默认空串避免把占位值当真实地址展示
const proxyAddress = ref('');
const configLoaded = ref(false);

// ---- Cursor 订阅网关（内置面板管理）----
const cursorGw = ref({ running: false, port: 6718, error: '' });
const cursorGwLoading = ref(false);
const cursorGwRestarting = ref(false);
const cursorGwStarting = ref(false);
const cursorGwStopping = ref(false);
const cursorGwUpstream = ref(null);
const cursorGwUpstreamChecking = ref(false);
const cursorGwUpstreamUpdating = ref(false);
const cursorModels = ref([]);
const cursorAccounts = ref([]);
const cursorNewKey = ref('');
const cursorNewLabel = ref('');
const cursorAdding = ref(false);

// 网关上游（开源方案）版本检查与一键更新
async function checkGatewayUpstream() {
  cursorGwUpstreamChecking.value = true;
  try {
    const res = await request({ url: '/cursor-gateway/upstream-check', method: 'get', skipGlobalError: true });
    cursorGwUpstream.value = res;
    if (res?.upToDate) ElMessage.success('网关源码已是上游最新版本');
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || '检查网关更新失败（需网络或全局代理可达 GitHub）');
  } finally {
    cursorGwUpstreamChecking.value = false;
  }
}

async function updateGatewayUpstream() {
  try {
    await ElMessageBox.confirm(
      '将从上游拉取最新网关源码并替换本地副本（node_modules / .env / 账号数据保留）。更新完成后建议点「重启网关」生效。确定？',
      '更新 Cursor 网关',
      { confirmButtonText: '更新', cancelButtonText: '取消', type: 'warning' },
    );
  } catch { return; }
  cursorGwUpstreamUpdating.value = true;
  try {
    const res = await request({ url: '/cursor-gateway/upstream-update', method: 'post', data: {}, timeout: 180_000 });
    ElMessage.success(res.message || '网关源码已更新');
    await checkGatewayUpstream();
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || '网关更新失败');
  } finally {
    cursorGwUpstreamUpdating.value = false;
  }
}

// 网关可用模型清单（读路由目录，网关离线也能看）
async function loadCursorModels() {
  try {
    const res = await listCursorGatewayModels({ skipGlobalError: true });
    cursorModels.value = Array.isArray(res?.models) ? res.models : [];
  } catch {
    cursorModels.value = [];
  }
}

async function startCursorGw() {
  cursorGwStarting.value = true;
  try {
    const res = await startCursorGateway();
    ElMessage.success(res.message || '网关启动中，约 5 秒后就绪');
    setTimeout(() => loadCursorGw(), 6000);
  } catch { /* 拦截器提示 */ } finally {
    cursorGwStarting.value = false;
  }
}

async function restartCursorGw() {
  try {
    await ElMessageBox.confirm(
      '将重启内置 Cursor 网关（停掉 6718/6719 旧进程后重新拉起，账号池与凭据保留）。确定？',
      '重启 Cursor 网关',
      { confirmButtonText: '重启网关', cancelButtonText: '取消', type: 'warning' },
    );
  } catch { return; }
  cursorGwRestarting.value = true;
  try {
    const res = await restartCursorGateway();
    ElMessage.success(res.message || '网关重启中，约 5 秒后就绪');
    setTimeout(() => loadCursorGw(), 6000);
  } catch { /* 拦截器提示 */ } finally {
    cursorGwRestarting.value = false;
  }
}

async function stopCursorGw() {
  try {
    await ElMessageBox.confirm(
      '将停止内置 Cursor 网关并释放硬件资源（账号池与凭据保留，下次启动自动加载；cursor/* 模型在网关停止期间不可用）。确定？',
      '停止 Cursor 网关',
      { confirmButtonText: '停止网关', cancelButtonText: '取消', type: 'warning' },
    );
  } catch { return; }
  cursorGwStopping.value = true;
  try {
    const res = await stopCursorGateway();
    ElMessage.success(res.message || '网关已停止');
    setTimeout(() => loadCursorGw(), 1500);
  } catch { /* 拦截器提示 */ } finally {
    cursorGwStopping.value = false;
  }
}

async function loadCursorGw() {
  cursorGwLoading.value = true;
  try {
    const st = await getCursorGatewayStatus({ skipGlobalError: true });
    cursorGw.value = { ...cursorGw.value, ...st, error: st?.error || '' };
    if (st?.running) {
      // 账号列表拉取失败不影响运行状态判定：状态和账号管理是两件事
      // （如未配置管理密码时状态正常但列表 401，此前会被误标成「未运行」）
      try {
        const acc = await listCursorGatewayAccounts({ skipGlobalError: true });
        // 网关用 status 字段标记：active 正常，其余（cooldown/disabled 等）视为停用
        cursorAccounts.value = (acc?.data || acc?.accounts || [])
          .filter((a) => a && typeof a === 'object')
          .map((a) => ({ ...a, statusText: a.status === 'active' ? '正常' : (a.disabledReason || '停用') }));
      } catch (accErr) {
        cursorAccounts.value = [];
        cursorGw.value.error = accErr.response?.data?.error?.message || accErr.message || '账号列表获取失败';
      }
    } else {
      // 网关未运行：清空账号表，避免展示上一次连接时的过期列表误导用户
      cursorAccounts.value = [];
    }
  } catch (err) {
    cursorGw.value.running = false;
    cursorGw.value.error = err.response?.data?.error?.message || err.message || '网关连接失败';
  } finally {
    cursorGwLoading.value = false;
  }
}

async function addCursorAccount() {
  cursorAdding.value = true;
  try {
    const res = await addCursorGatewayAccount({
      cursorApiKey: cursorNewKey.value?.trim(),
      label: cursorNewLabel.value?.trim() || 'main',
    });
    if (res?.ok) {
      ElMessage.success('Cursor 账号已添加（额度池 +1，额度耗尽自动切换）');
      cursorNewKey.value = '';
      cursorNewLabel.value = '';
      await loadCursorGw();
    } else {
      ElMessage.error(res?.error?.message || res?.message || '添加失败');
    }
  } catch (err) {
    ElMessage.error(err.response?.data?.error?.message || err.message || '添加失败');
  } finally {
    cursorAdding.value = false;
  }
}

async function removeCursorAccount(row) {
  try {
    await ElMessageBox.confirm(`确定删除 Cursor 账号「${row.label || row.hint}」吗？该 key 将停止参与额度池。`, '删除账号', {
      confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning',
    });
  } catch { return; }
  try {
    const res = await removeCursorGatewayAccount(row.id);
    ElMessage.success('账号已删除');
    await loadCursorGw();
  } catch { /* 拦截器提示 */ }
}

async function loadConfig() {
  loading.value = true;
  loadError.value = '';
  try {
    // 错误态由 AsyncContainer 呈现，跳过全局 toast
    const res = await getSystemConfig({ skipGlobalError: true });
    const config = res?.config;
    if (!config) return;
    configLoaded.value = true;
    if (typeof config.proxy === 'string' && config.proxy) proxyAddress.value = config.proxy;
    if (config.visionRelay && typeof config.visionRelay === 'object') {
      const relay = config.visionRelay;
      visionRelayExtras.value = {
        concurrency: Number(relay.concurrency) || 3,
        cacheMaxEntries: Number(relay.cacheMaxEntries) || 64,
        maxImagesPerRequest: Number(relay.maxImagesPerRequest) || 8,
      };
      const toEndpoint = (ep) => ({
        model: ep.model || '',
        host: ep.host || '',
        prefix: ep.prefix || '/compatible-mode/v1',
        protocol: ep.protocol || 'https',
        envKey: ep.envKey || '',
        proxy: {
          mode: ep.proxyUrl ? 'custom' : (ep.viaProxy === true ? 'global' : 'direct'),
          url: ep.proxyUrl || '',
        },
      });
      if (Array.isArray(relay.endpoints) && relay.endpoints.length > 0) {
        visionEndpoints.value = relay.endpoints.map(toEndpoint);
      } else if (relay.host && relay.model) {
        // 兼容历史单条顶层配置
        visionEndpoints.value = [toEndpoint(relay)];
      } else {
        visionEndpoints.value = [];
      }
      if (visionEndpoints.value.length === 0) addVisionEndpoint();
    } else {
      visionEndpoints.value = [emptyVisionEndpoint()];
    }
  } catch (err) {
    loadError.value = err.response?.data?.error?.message || err.message || '请求失败';
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  loadConfig();
  loadCursorGw();
  loadCursorModels();
  loadCompactDefault();
  loadClaudeDesktopState();
  // 真实版本号（此前写死 1.4.1 常年过期，与侧栏版本互相矛盾）
  loadCurrentVersion();
});

// ---- Claude Desktop 接入管理（Anthropic 网关模式） ----
const claudeState = ref({});
// 网关地址单一来源：模板展示与复制共用，避免端口调整只改一处（审查 #19）
const claudeGatewayUrl = computed(() => claudeState.value.baseUrl || 'http://127.0.0.1:15730');
const claudeLoading = ref(false);
const claudeTesting = ref(false);
const claudeRestarting = ref(false);
const claudeTestResult = ref(null);
const claudeKeyResult = ref('');
const claudeKeyCreating = ref(false);

// 别名全量列表 ⊕ 按真实模型聚合的用量（无流量的模型也显示，方便对照选择）
const claudeModelRows = computed(() => {
  const usage = new Map((claudeState.value.models || []).map((m) => [m.model, m]));
  const aliases = claudeState.value.aliases || [];
  const rows = aliases.map(({ alias, model, maxInputTokens, supports1m }) => {
    const u = usage.get(model) || {};
    return {
      alias,
      model,
      maxInputTokens: maxInputTokens || null,
      supports1m: supports1m === true,
      requests: u.requests || 0,
      errors: u.errors || 0,
      inputTokens: u.inputTokens || 0,
      outputTokens: u.outputTokens || 0,
      lastRequestAt: u.lastRequestAt || 0,
    };
  });
  // 有用量但已不在别名表（模型被删）的条目追加在末尾，数据不丢
  for (const [model, u] of usage.entries()) {
    if (!aliases.some((a) => a.model === model)) rows.push({ alias: '—', model, maxInputTokens: null, supports1m: false, ...u });
  }
  return rows;
});

function formatClaudeTokens(n) {
  const value = Number(n) || 0;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function formatClaudeTime(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts));
  const pad = (x) => String(x).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

async function copyClaudeText(text) {
  try {
    await navigator.clipboard.writeText(String(text || ''));
    ElMessage.success('已复制');
  } catch {
    ElMessage.error('复制失败，请手动选择文本复制');
  }
}

async function loadClaudeDesktopState() {
  claudeLoading.value = true;
  try {
    // 不再 skipGlobalError：静默失败会让面板展示上一次的旧状态（假在线），
    // 失败必须由拦截器全局提示
    const res = await getClaudeDesktopState();
    claudeState.value = res || {};
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    claudeLoading.value = false;
  }
}

async function handleClaudeTest() {
  claudeTesting.value = true;
  claudeTestResult.value = null;
  try {
    const res = await testClaudeDesktop({});
    claudeTestResult.value = res?.result || { ok: false, error: '空响应' };
  } catch (err) {
    claudeTestResult.value = { ok: false, error: err.response?.data?.error?.message || err.message || '请求失败' };
  } finally {
    claudeTesting.value = false;
  }
}

async function handleClaudeRestart() {
  try {
    await ElMessageBox.confirm(
      '将完全退出并重新打开 Claude 桌面端（网关配置改动后需重启生效）。确认继续？',
      '重启 Claude 桌面端',
      { confirmButtonText: '重启', cancelButtonText: '取消', type: 'warning' },
    );
  } catch {
    return;
  }
  claudeRestarting.value = true;
  try {
    const res = await restartClaudeDesktopApp();
    ElMessage.success(res?.message || 'Claude 桌面端已重启');
    setTimeout(() => loadClaudeDesktopState(), 6000);
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    claudeRestarting.value = false;
  }
}

async function handleCreateClaudeKey() {
  claudeKeyCreating.value = true;
  try {
    const res = await createClaudeDesktopKey();
    claudeKeyResult.value = res?.key || '';
    if (claudeKeyResult.value) ElMessage.success('Key 已创建，仅本次显示，请立即复制到 Desktop');
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    claudeKeyCreating.value = false;
  }
}

// ---- Claude Desktop 暴露模型与别名编辑 ----
// Claude Desktop 弹窗使用的上下文预设
const claudeDialogOpen = ref(false);
const claudeSaving = ref(false);
const claudeSearch = ref('');
const claudeSelected = ref([]);
const claudeAliasEdits = reactive({});
const claudeContextEdits = reactive({});
const claudeSupports1mEdits = reactive({});

const claudeDialogRows = computed(() => (claudeState.value.catalog || [])
  .filter((entry) => !claudeSearch.value || entry.model.toLowerCase().includes(claudeSearch.value.toLowerCase())));

const claudeAllSelected = computed(() => {
  const rows = claudeDialogRows.value;
  return rows.length > 0 && rows.every((row) => claudeSelected.value.includes(row.model));
});

function toggleClaudeModel(model, checked) {
  const set = new Set(claudeSelected.value);
  if (checked) set.add(model);
  else set.delete(model);
  claudeSelected.value = [...set];
}

function toggleClaudeAll(checked) {
  // 与现有选集做并集/差集：搜索过滤态下全选/取消全选不得波及过滤范围外的行
  //（审查 #20：整体替换会静默取消已勾选但不匹配当前搜索词的模型）
  const visible = new Set(claudeDialogRows.value.map((row) => row.model));
  if (checked) {
    const merged = new Set([...claudeSelected.value, ...visible]);
    claudeSelected.value = Array.from(merged);
  } else {
    claudeSelected.value = claudeSelected.value.filter((model) => !visible.has(model));
  }
}

function openClaudeDialog() {
  const catalog = claudeState.value.catalog || [];
  if (!catalog.length) {
    loadClaudeDesktopState().then(() => {
      if (!(claudeState.value.catalog || []).length) {
        ElMessage.error('桌面端状态加载失败，请先点击「刷新状态」后重试');
        return;
      }
      openClaudeDialog();
    });
    return;
  }
  // 回填：勾选=当前白名单（全部暴露模式则全选）；别名/上下文输入=当前自定义值
  const mode = claudeState.value.expose?.mode;
  claudeSelected.value = mode === 'custom'
    ? catalog.filter((c) => c.exposed).map((c) => c.model)
    : catalog.map((c) => c.model);
  for (const key of Object.keys(claudeAliasEdits)) delete claudeAliasEdits[key];
  for (const key of Object.keys(claudeContextEdits)) delete claudeContextEdits[key];
  for (const key of Object.keys(claudeSupports1mEdits)) delete claudeSupports1mEdits[key];
  for (const entry of catalog) {
    if (entry.customAlias) claudeAliasEdits[entry.model] = entry.customAlias;
    if (entry.customMaxInputTokens) claudeContextEdits[entry.model] = String(entry.customMaxInputTokens);
    claudeSupports1mEdits[entry.model] = entry.supports1m === true;
  }
  claudeDialogOpen.value = true;
}

// 该行生效的上下文窗口：用户填写 > 目录默认
function claudeContextValue(row) {
  const edited = Number(claudeContextEdits[row.model]);
  if (Number.isFinite(edited) && edited > 0) return Math.floor(edited);
  return row.maxInputTokens || row.catalogContextWindow || null;
}

async function saveClaudeExpose() {
  if (!claudeSelected.value.length) {
    ElMessage.warning('请至少勾选一个模型（或点「恢复全部模型+默认别名」）');
    return;
  }
  // 未勾选的模型不再需要自定义别名/上下文/1M 变体覆盖
  const aliases = {};
  const options = {};
  // 客户端预校验别名与服务端同一正则（claude- 前缀 + 小写字母/数字），
  // 免得 3 段 POST 走到第二步才被 400 打断，留下半套已写入的配置
  // 与服务端 claude-desktop-manager 的 ALIAS_RE 保持一致：官方角色 ID 族 + 哈希族
  const aliasRe = /^(?:claude-(?:opus|sonnet|haiku|fable)(?:-[0-9]{1,4}){1,3}|claude-[a-z0-9]{1,40})$/;
  const seenAliases = new Set();
  for (const model of claudeSelected.value) {
    const aliasValue = String(claudeAliasEdits[model] || '').trim();
    if (aliasValue) {
      if (!aliasRe.test(aliasValue)) {
        ElMessage.warning(`别名 "${aliasValue}" 不合法：官方角色 ID（claude-opus-4-8 等）或 claude- 开头小写字母/数字`);
        return;
      }
      if (seenAliases.has(aliasValue)) {
        ElMessage.warning(`别名 "${aliasValue}" 重复：每个模型需要唯一别名`);
        return;
      }
      seenAliases.add(aliasValue);
      aliases[model] = aliasValue;
    }
    const entry = { supports1m: claudeSupports1mEdits[model] === true };
    const contextValue = Number(claudeContextEdits[model]);
    if (Number.isFinite(contextValue) && contextValue > 0) {
      if (contextValue < 1000 || contextValue > 10000000) {
        ElMessage.warning(`上下文长度需在 1k ~ 10M tokens 之间（当前 ${contextValue}）`);
        return;
      }
      entry.maxInputTokens = Math.floor(contextValue);
    }
    options[model] = entry;
  }
  claudeSaving.value = true;
  try {
    await setClaudeDesktopExpose({ models: claudeSelected.value });
    await setClaudeDesktopAliases({ aliases });
    await setClaudeDesktopModelOptions({ options });
    ElMessage.success('已保存，立即生效；Desktop 模型列表刷新（重开会话或重启 Desktop）后可见');
    claudeDialogOpen.value = false;
    await loadClaudeDesktopState();
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    claudeSaving.value = false;
  }
}

async function handleClaudeResetExpose() {
  claudeSaving.value = true;
  try {
    await setClaudeDesktopExpose({ models: null });
    await setClaudeDesktopAliases({ aliases: {} });
    await setClaudeDesktopModelOptions({ options: {} });
    ElMessage.success('已恢复全部模型、默认别名与目录默认上下文');
    claudeDialogOpen.value = false;
    await loadClaudeDesktopState();
  } catch { /* 错误提示由请求拦截器统一处理 */ } finally {
    claudeSaving.value = false;
  }
}

async function loadCurrentVersion() {
  // 优先 /status 自带版本（本地即时）；未带版本的旧实例退回更新检查接口
  try {
    const res = await getRouterStatus({ skipGlobalError: true });
    if (res?.version) {
      currentVersion.value = String(res.version);
      return;
    }
  } catch { /* 退回下一路径 */ }
  try {
    const res = await checkForUpdate({ skipGlobalError: true });
    if (res?.current) currentVersion.value = String(res.current);
  } catch { /* 版本取不到时页头显示 v? */ }
}

</script>

<style scoped>
/* 卡片与表格配色由 main.css 的 EP 变量统一接管（--el-card-* / --el-table-* → tokens.css） */
.setting-card + .setting-card {
  margin-top: 1rem;
}
</style>
