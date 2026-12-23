export function genericInstructions(displayName) {
  const name = typeof displayName === 'string' && displayName ? displayName : 'an expert coding agent';
  return `You are ${name}. Collaborate with the user in their shared workspace using the available tools; reason about each step, verify your work, and keep responses concise and actionable.`;
}

// 桌面端目录条目缺省字段补全：历史数据（早期谷歌订阅导入的条目）可能缺少
// display_name / supported_in_api / priority / base_instructions 等桌面端必填字段，
// 勾选这类模型接入路由时会被 assertDesktopSafeModels 拦下。在写入桌面端
// models.json 前调用本函数补全缺省；已有合法值的字段一律保留原值。
//
// 2026-09-02 起补齐桌面端 ModelInfo 反序列化的全部硬必需字段（client 0.151.0
// 实测契约，对应 codex-rs protocol/openai_models.rs）：slug / display_name /
// supported_reasoning_levels / shell_type / visibility / supported_in_api /
// priority / support_verbosity / truncation_policy / experimental_supported_tools，
// 外加目录级约束 base_instructions（或 model_messages.instructions_template）。
// 这些字段无 serde default，缺任何一个都会让桌面端整个 /models 目录解析失败
// （静默回退官方内置模型，第三方模型全部消失——这正是「选择器没有其他模型」的
// 根因之一）。取值与 model-routing-plan 的 create/update 补全保持一致。
export function ensureDesktopModelDefaults(entry) {
  if (!entry || typeof entry !== 'object') return entry;
  if (typeof entry.slug !== 'string' || !entry.slug) return entry;
  if (typeof entry.display_name !== 'string' || !entry.display_name) {
    entry.display_name = entry.slug;
  }
  if (typeof entry.supported_in_api !== 'boolean') {
    entry.supported_in_api = true;
  }
  if (!Number.isSafeInteger(entry.priority) || entry.priority < 0) {
    entry.priority = 0;
  }
  if (typeof entry.base_instructions !== 'string' || !entry.base_instructions.trim()) {
    entry.base_instructions = genericInstructions(entry.display_name || entry.slug);
  }
  // ---- 桌面端 ModelInfo 硬必需字段（无 serde default，缺失整目录解析失败）----
  if (!Array.isArray(entry.supported_reasoning_levels) || entry.supported_reasoning_levels.length === 0) {
    entry.supported_reasoning_levels = [
            { effort: 'low', description: '快速响应，较轻推理' },
            { effort: 'medium', description: '平衡速度与推理深度' },
            { effort: 'high', description: '复杂问题的更深推理' },
            { effort: 'max', description: '最大推理深度' },
          ];
  }
  if (typeof entry.default_reasoning_level !== 'string' || !entry.default_reasoning_level) {
    entry.default_reasoning_level = entry.supported_reasoning_levels.some((l) => l.effort === 'medium')
      ? 'medium'
      : entry.supported_reasoning_levels[0].effort;
  }
  if (typeof entry.shell_type !== 'string' || !entry.shell_type) {
    entry.shell_type = 'shell_command';
  }
  if (typeof entry.visibility !== 'string' || !entry.visibility) {
    entry.visibility = 'list';
  }
  if (typeof entry.support_verbosity !== 'boolean') {
    entry.support_verbosity = true;
  }
  if (!entry.truncation_policy || typeof entry.truncation_policy !== 'object'
    || !Number.isSafeInteger(entry.truncation_policy.limit) || entry.truncation_policy.limit < 1) {
    entry.truncation_policy = { mode: 'tokens', limit: 10000 };
  }
  if (!Array.isArray(entry.experimental_supported_tools)) {
    entry.experimental_supported_tools = [
      'apply_patch', 'shell', 'goal', 'computer_use',
      'web_search', 'tool_search', 'mcp_read', 'mcp_write',
      'image_generation',
    ];
  }
  // 2026-09-02 第 2 轮实锤（codex-rs protocol/openai_models.rs v0.152.1）：
  // 以下字段同样无 serde(default)——即使语义是 Option，反序列化也要求 key 必须
  // 出现（值可为 null）；缺失会令整个目录解析失败（静默回退官方内置模型）。
  // availability_nux / upgrade / default_verbosity / apply_patch_tool_type 均是
  // 这种「optional-but-required-key」形态：补 null 即可。
  for (const field of ['availability_nux', 'upgrade', 'default_verbosity', 'apply_patch_tool_type']) {
    if (!(field in entry)) entry[field] = null;
  }
  return entry;
}

// 在原文上带引号感知地提取表头括号内的键路径文本：引号内的 ] 不计深度。
// 返回 inner 文本（保留引号），表头未闭合/闭括号后有多余内容时返回 null。
const headerInner = (text) => {
  const open = text.startsWith('[[') ? 2 : 1;
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (quote === '"' && ch === '\\') { i += 1; continue; }
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '[') depth += 1;
    else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        const close = open === 2 ? 2 : 1;
        const innerEnd = i + 1 - close;
        if (innerEnd < open) return null;
        const rest = text.slice(i + 1).trim();
        if (rest && !rest.startsWith('#')) return null;
        return text.slice(open, innerEnd);
      }
      if (depth < 0) return null;
    }
  }
  return null;
};

// 字符级解析点分键路径（表头段名或 = 左侧键），返回去重用的唯一身份：
// 裸键段 [A-Za-z0-9_-]+；带引号段解码内容（基本串支持 \\ \" \n \uXXXX \UXXXXXXXX 等转义，
// 字面串原样），段间允许点旁空白，结尾允许注释。非法结构返回 null。
// 不能用「剥离引号后的文本」做身份：[plugins."a"] 与 [plugins."b"] 会坍缩成同一段，
// 各段内同名键（enabled 等）会被误判重复——这正是桌面端真实配置大量使用的形态。
const canonicalKeyPath = (text) => {
  const src = String(text || '');
  const len = src.length;
  const tokens = [];
  let i = 0;
  const skipWs = () => { while (i < len && /\s/.test(src[i])) i += 1; };
  skipWs();
  if (i >= len) return null;
  for (;;) {
    const ch = src[i];
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let decoded = '';
      let closed = false;
      i += 1;
      while (i < len) {
        const c = src[i];
        if (quote === '"' && c === '\\') {
          const next = src[i + 1];
          if (next === undefined) return null;
          if (next === 'u' || next === 'U') {
            const hexLen = next === 'u' ? 4 : 8;
            const hex = src.slice(i + 2, i + 2 + hexLen);
            if (!/^[0-9a-fA-F]+$/.test(hex) || hexLen !== hex.length) return null;
            const code = Number.parseInt(hex, 16);
            if (Number.isNaN(code) || code > 0x10ffff) return null;
            decoded += String.fromCodePoint(code);
            i += 2 + hexLen;
            continue;
          }
          const map = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
          if (!(next in map)) return null;
          decoded += map[next];
          i += 2;
          continue;
        }
        if (c === quote) { closed = true; i += 1; break; }
        if (quote === '"' && /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(c)) return null;
        decoded += c;
        i += 1;
      }
      if (!closed) return null;
      // 引号键与等值的裸键在 TOML 中是同一个键：token 只存解码内容。
      tokens.push(decoded);
    } else if (/[A-Za-z0-9_-]/.test(ch)) {
      let bare = '';
      while (i < len && /[A-Za-z0-9_-]/.test(src[i])) { bare += src[i]; i += 1; }
      tokens.push(bare);
    } else {
      return null;
    }
    skipWs();
    if (i >= len) break;
    if (src[i] === '.') {
      i += 1;
      skipWs();
      if (i >= len) return null;
      continue;
    }
    if (src[i] === '#') break; // 尾注释
    return null;
  }
  return JSON.stringify(tokens);
};

/**
 * 生成内容的轻量 TOML 结构校验：把「生成器 bug 产出坏文件」拦在写盘前
 * （桌面端解析失败会整体打不开）。字符级扫描 + 行级状态机：字符串字面量内容
 * 被剥离、注释只在引号外生效，因此引号内的 #/]/[ 不会误判；表头/键名身份在
 * 原文上解析（headerInner + canonicalKeyPath），带引号的段名与键不坍缩；跟踪
 * 多行字符串（""" / '''）、跨行数组括号深度、[[数组表]] 每次出现都是新表。
 * 已知宽松项（放行而非误拒）：内联表跨行、多行字符串内的转义定界符、重复表头。
 * @returns {{ok: boolean, problems: string[]}}
 */
export function validateTomlSyntax(content, visit = {}) {
  const problems = [];
  const seenKeys = new Map();
  const tableArrayCounts = new Map();
  let section = '';
  let multiline = '';
  let arrayDepth = 0;
  const lines = String(content || '').split(/\r?\n/);

  // 单遍扫描：剥离字符串内容、在引号外第一个 # 截断注释；
  // 同时记录引号外第一个 '=' 在原文与剥离文本中的位置。
  // basic string 内的反斜杠转义必须校验后继字符（b t n f r " \ u U）——
  // 盲跳过会让 `\q` 这类非法转义通过写前校验、写坏桌面端（2026-09-13 审计）。
  const scanLine = (text, lineno = 0) => {
    let bare = '';
    let quote = '';
    let eqAt = -1;
    let origEqAt = -1;
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (quote) {
        if (quote === '"' && ch === '\\') {
          const next = text[i + 1];
          if (next === undefined || !'btnfr"\\uU'.includes(next)) {
            if (lineno > 0) problems.push(`第 ${lineno} 行含非法转义序列 \\${next ?? '行尾'}`);
          }
          i += 1;
          continue;
        }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '#') break;
      if (ch === '=' && eqAt === -1) { eqAt = bare.length; origEqAt = i; }
      bare += ch;
    }
    return { bare, eqAt, origEqAt, inString: quote !== '' };
  };
  const bracketDelta = (bareText) => {
    const text = String(bareText);
    return (text.match(/\[/g) || []).length - (text.match(/\]/g) || []).length;
  };
  // 提取以引号开头的值的首个字符串字面量：返回 [token, 其后剩余] 或 null（未闭合）。
  const extractQuoted = (text) => {
    const quote = text[0];
    for (let i = 1; i < text.length; i += 1) {
      const ch = text[i];
      if (quote === '"' && ch === '\\') { i += 1; continue; }
      if (ch === quote) return [text.slice(0, i + 1), text.slice(i + 1)];
    }
    return null;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const lineno = index + 1;
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(line)) {
      problems.push(`第 ${lineno} 行含控制字符`);
      continue;
    }
    if (multiline) {
      const closer = multiline === 'basic' ? '"""' : "'''";
      const at = line.indexOf(closer);
      if (at === -1) continue;
      multiline = '';
      // 闭合后的同行剩余内容罕见，保守跳过该行其余检查
      continue;
    }
    if (arrayDepth > 0) {
      arrayDepth += bracketDelta(scanLine(line, lineno).bare);
      continue;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const scanned = scanLine(trimmed, lineno);
    if (scanned.inString) {
      // 可能是多行字符串的开头（值以 """ / ''' 开始）：交给多行状态机，不算未闭合
      const valueEarly = scanned.eqAt > 0 ? trimmed.slice(scanned.origEqAt + 1).trim() : '';
      if (valueEarly.startsWith('"""') || valueEarly.startsWith("'''")) {
        const closer = valueEarly.startsWith('"""') ? '"""' : "'''";
        if (!valueEarly.slice(3).includes(closer)) multiline = valueEarly.startsWith('"""') ? 'basic' : 'literal';
        continue;
      }
      problems.push(`第 ${lineno} 行引号未闭合：${trimmed.slice(0, 60)}`);
      continue;
    }
    const bareTrimmed = scanned.bare.trim();
    if (bareTrimmed.startsWith('[')) {
      const opens = (bareTrimmed.match(/\[/g) || []).length;
      const closes = (bareTrimmed.match(/\]/g) || []).length;
      // 括号配平用剥离文本粗查；段名身份必须在原文上取（保留引号键）。
      const inner = opens === closes && /^\[{1,2}[^\[\]]+\]{1,2}$/.test(bareTrimmed)
        ? headerInner(trimmed)
        : null;
      const canonical = inner === null ? null : canonicalKeyPath(inner);
      if (canonical) visit.header?.(JSON.parse(canonical), index);
      if (!canonical) {
        problems.push(`第 ${lineno} 行段头格式非法：${trimmed.slice(0, 60)}`);
        // 段身份未知：落到当行唯一哨兵，后续键不会误挂到旧段造成假重复。
        section = `#invalid-header#${lineno}`;
      } else if (bareTrimmed.startsWith('[[')) {
        // [[数组表]]：每次出现都是独立的新表，键不跨出现去重。
        const count = (tableArrayCounts.get(canonical) || 0) + 1;
        tableArrayCounts.set(canonical, count);
        section = `${canonical}#arr#${count}`;
      } else {
        section = canonical;
      }
      continue;
    }
    if (scanned.eqAt <= 0) {
      problems.push(`第 ${lineno} 行缺少键值分隔（=）：${trimmed.slice(0, 60)}`);
      continue;
    }
    const value = trimmed.slice(scanned.origEqAt + 1).trim();
    // 键名身份在原文上解析：裸键/点分/带引号键（含转义）统一解码后去重，
    // 全引号键之间不会坍缩成同一个 "<quoted>" 假身份。
    const dedupeKey = canonicalKeyPath(trimmed.slice(0, scanned.origEqAt));
    if (!dedupeKey) {
      problems.push(`第 ${lineno} 行键名非法：${trimmed.slice(0, scanned.origEqAt + 1).trim().slice(0, 40)}`);
      continue;
    }
    if (!section) visit.top?.(JSON.parse(dedupeKey), value, index);
    const bucket = seenKeys.get(section) || new Set();
    if (bucket.has(dedupeKey)) {
      problems.push(`第 ${lineno} 行重复键（${section || '顶层'}）：${dedupeKey}`);
    }
    bucket.add(dedupeKey);
    seenKeys.set(section, bucket);

    if (value.startsWith('"""') || value.startsWith("'''")) {
      const closer = value.startsWith('"""') ? '"""' : "'''";
      if (!value.slice(3).includes(closer)) multiline = value.startsWith('"""') ? 'basic' : 'literal';
      continue;
    }
    if (value.startsWith('"') || value.startsWith("'")) {
      const extracted = extractQuoted(value);
      const rest = extracted ? extracted[1].trim() : '';
      if (!extracted || (rest && !rest.startsWith('#') && !rest.startsWith(']'))) {
        problems.push(`第 ${lineno} 行引号未配对或其后有多余内容：${trimmed.slice(0, 60)}`);
      }
      continue;
    }
    if (value.startsWith('[')) {
      const delta = bracketDelta(scanned.bare.slice(scanned.eqAt + 1));
      if (delta > 0) arrayDepth = delta;
      else if (delta < 0) problems.push(`第 ${lineno} 行数组括号不配平：${trimmed.slice(0, 60)}`);
      continue;
    }
    if (value.startsWith('{')) {
      const braces = (value.match(/\{/g) || []).length - (value.match(/\}/g) || []).length;
      if (braces !== 0) problems.push(`第 ${lineno} 行内联表大括号不配平：${trimmed.slice(0, 60)}`);
      continue;
    }
    if (!/^(true|false|[+-]?(?:inf|nan)|[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?)/.test(value)) {
      // 裸值只允许布尔/数字/inf/nan/日期时间；其余必须引号/数组/内联表开头
      problems.push(`第 ${lineno} 行值缺少引号或非法字面量：${trimmed.slice(0, 60)}`);
    }
  }
  if (multiline) problems.push('文件在多行字符串中间结束（未闭合）');
  if (arrayDepth > 0) problems.push('文件在跨行数组中间结束（未闭合）');
  return { ok: problems.length === 0, problems };
}
