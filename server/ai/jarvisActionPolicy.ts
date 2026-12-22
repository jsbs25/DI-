/**
 * J.A.R.V.I.S. action policy.
 *
 * This module is deliberately model-independent: tool calls and autonomous computer-use
 * plans are treated as untrusted proposals and validated before reaching an executor.
 */

export interface JarvisConfirmationRequirement {
  required: boolean;
  reason?: string;
  summary?: string;
}

const EXTERNAL_OR_DESTRUCTIVE_INTENT_ZH =
  /发送|发消息|发微信|发邮件|发短信|发帖|发文|发出去|群发|发布|提交|删除|移除|清空|清除|覆盖|替换|支付|付款|购买|下单|转账|汇款|预订|预约|取消订单|安装|卸载|共享|分享|公开|推送|退订|注销|终止|销毁|上传|移动文件|重命名|发到.{0,8}(?:公众号|平台|网站)|(?:公众号|平台).{0,8}发出/;
const EXTERNAL_OR_DESTRUCTIVE_INTENT_EN =
  /\b(?:send|publish|submit|delete|remove|erase|overwrite|replace|pay|purchase|buy|order|transfer|book|install|uninstall|share|post|upload|move|rename|cancel subscription|close account)\b/i;

function nonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Require an explicit second confirmation only for actions with meaningful external
 * side effects or potentially destructive effects. Normal navigation and read-only
 * operations remain one-step.
 */
export function getJarvisConfirmationRequirement(
  toolName: string,
  rawArgs: Record<string, unknown> = {},
): JarvisConfirmationRequirement {
  const args = rawArgs && typeof rawArgs === 'object' ? rawArgs : {};

  if (toolName === 'desktop_control') {
    const action = nonEmpty(args.action);
    if (action === 'mac_shell' || action === 'mac_applescript') {
      const detail = action === 'mac_shell' ? nonEmpty(args.command) : nonEmpty(args.script);
      return {
        required: true,
        reason: action === 'mac_shell' ? 'execute_local_shell_command' : 'execute_local_automation_script',
        summary: `执行本机${action === 'mac_shell' ? '命令' : '自动化脚本'}：${detail.slice(0, 120) || '（未提供内容）'}`,
      };
    }
    if (action === 'send_wechat_message') {
      const message = nonEmpty(args.message);
      const autoSend = args.autoSend !== false;
      if (message && autoSend) {
        const contact = nonEmpty(args.contact) || '指定联系人';
        return {
          required: true,
          reason: 'external_message',
          summary: `发送微信给「${contact}」：${message.slice(0, 120)}`,
        };
      }
    }
    if (action === 'cleanup_background_apps') {
      return {
        required: true,
        reason: 'close_running_apps',
        summary: '退出 Mac 上的后台应用',
      };
    }
  }

  if (toolName === 'platform_control' && nonEmpty(args.action) === 'start_call') {
    const mode = nonEmpty(args.mode) === 'video' ? '视频' : '语音';
    return {
      required: true,
      reason: 'start_outgoing_call',
      summary: `发起${mode}通话`,
    };
  }

  if (toolName === 'autonomous_desktop_task') {
    const goal = nonEmpty(args.goal);
    if (goal && (EXTERNAL_OR_DESTRUCTIVE_INTENT_ZH.test(goal) || EXTERNAL_OR_DESTRUCTIVE_INTENT_EN.test(goal))) {
      return {
        required: true,
        reason: 'external_or_destructive_workflow',
        summary: `执行可能产生外部提交或破坏性变更的电脑任务：${goal.slice(0, 180)}`,
      };
    }
  }

  return { required: false };
}

export interface AutonomousActionItem {
  action: string;
  args: Record<string, unknown>;
}

export type AutonomousActionValidation =
  | { ok: true; value: AutonomousActionItem }
  | { ok: false; reason: string };

const ACTION_ARGUMENTS: Record<string, { allowed: string[]; required?: string[] }> = {
  check_app: { allowed: ['appName'], required: ['appName'] },
  open_app: { allowed: ['appName'], required: ['appName'] },
  wait: { allowed: ['ms'], required: ['ms'] },
  browser_open: { allowed: ['url', 'waitMs'], required: ['url'] },
  real_browser_search: { allowed: ['query', 'engine', 'url'], required: [] },
  browser_click: { allowed: ['ref', 'text'], required: [] },
  browser_type: { allowed: ['ref', 'placeholder', 'text', 'pressEnter'], required: ['text'] },
  browser_press_key: { allowed: ['key'], required: ['key'] },
  browser_scroll: { allowed: ['direction'], required: ['direction'] },
  mac_click: { allowed: ['xPct', 'yPct', 'doubleClick', 'rightClick'], required: ['xPct', 'yPct'] },
  mac_scroll: { allowed: ['xPct', 'yPct', 'direction', 'amount'], required: ['direction'] },
  mac_type: { allowed: ['text', 'pressEnter'], required: ['text'] },
  mac_hotkey: { allowed: ['keys'], required: ['keys'] },
  mac_applescript: { allowed: ['script'], required: ['script'] },
  mac_shell: { allowed: ['command'], required: ['command'] },
  send_wechat_message: { allowed: ['contact', 'message', 'autoSend'], required: ['contact'] },
  create_pdf: { allowed: ['title', 'content'], required: ['title', 'content'] },
  cleanup_background_apps: { allowed: ['appName'] },
  system_control: { allowed: ['command', 'value'], required: ['command'] },
  system_diagnostics: { allowed: ['scope'], required: ['scope'] },
  real_browser_book_import: { allowed: ['query'], required: ['query'] },
  import_local_book: { allowed: ['query', 'path', 'title', 'author'] },
  open_file: { allowed: ['query', 'path'], required: [] },
};

const MAX_STRING_LENGTH: Record<string, number> = {
  appName: 120,
  url: 2048,
  query: 800,
  ref: 24,
  text: 30_000,
  placeholder: 200,
  key: 40,
  direction: 8,
  keys: 80,
  script: 4_000,
  command: 1_200,
  contact: 80,
  message: 3_000,
  title: 180,
  content: 30_000,
  path: 1_024,
  author: 180,
  scope: 20,
  engine: 20,
};

const SYSTEM_CONTROL_COMMANDS = new Set([
  'volume_set', 'volume_up', 'volume_down', 'mute', 'unmute',
  'toggle_dark_mode', 'sleep_display', 'reveal_downloads',
  'reveal_desktop', 'notify', 'clipboard_read', 'clipboard_write',
  'active_app',
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Validate and reduce a model-proposed desktop action to the exact action/argument
 * surface supported by the local daemon. Unknown actions and unsafe URL schemes fail closed.
 */
export function validateAutonomousActionItem(raw: unknown): AutonomousActionValidation {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, reason: 'Action must be an object.' };
  }
  const item = raw as Record<string, unknown>;
  const action = nonEmpty(item.action);
  const spec = ACTION_ARGUMENTS[action];
  if (!spec) return { ok: false, reason: `Unsupported action: ${action || '(empty)'}` };

  const rawArgs = item.args && typeof item.args === 'object' && !Array.isArray(item.args)
    ? item.args as Record<string, unknown>
    : {};
  const args: Record<string, unknown> = {};

  for (const key of spec.allowed) {
    const value = rawArgs[key];
    if (value === undefined || value === null) continue;

    if (typeof value === 'string') {
      const clean = value.trim();
      const max = MAX_STRING_LENGTH[key] ?? 1_024;
      if (clean.length > max) return { ok: false, reason: `${action}.${key} exceeds the allowed length.` };
      args[key] = clean;
      continue;
    }
    if (typeof value === 'boolean') {
      args[key] = value;
      continue;
    }
    if (isFiniteNumber(value)) {
      args[key] = value;
      continue;
    }
    return { ok: false, reason: `${action}.${key} has an invalid type.` };
  }

  for (const key of spec.required || []) {
    const value = args[key];
    if (value === undefined || value === null || value === '') {
      if (action === 'real_browser_search' && (args.query || args.url)) continue;
      if (action === 'browser_click' && (args.ref || args.text)) continue;
      if (action === 'open_file' && (args.path || args.query)) continue;
      return { ok: false, reason: `${action} requires ${key}.` };
    }
  }

  if (action === 'wait') {
    const ms = args.ms;
    if (!isFiniteNumber(ms) || ms < 50 || ms > 3_000) {
      return { ok: false, reason: 'wait.ms must be between 50 and 3000.' };
    }
  }
  if (action === 'browser_open') {
    try {
      const url = new URL(String(args.url));
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, reason: 'Only HTTP(S) browser URLs are allowed.' };
      }
    } catch {
      return { ok: false, reason: 'browser_open requires a valid HTTP(S) URL.' };
    }
  }
  if (action === 'real_browser_search' && args.url) {
    try {
      const url = new URL(String(args.url));
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return { ok: false, reason: 'Only HTTP(S) browser URLs are allowed.' };
      }
    } catch {
      return { ok: false, reason: 'real_browser_search URL is invalid.' };
    }
  }
  if (action === 'real_browser_search' && !args.query && !args.url) {
    return { ok: false, reason: 'real_browser_search requires query or url.' };
  }
  if (action === 'browser_click' && !args.ref && !args.text) {
    return { ok: false, reason: 'browser_click requires ref or text.' };
  }
  if (action === 'mac_click') {
    if (!isFiniteNumber(args.xPct) || !isFiniteNumber(args.yPct) ||
        args.xPct < 0 || args.xPct > 100 || args.yPct < 0 || args.yPct > 100) {
      return { ok: false, reason: 'mac_click coordinates must be percentages from 0 to 100.' };
    }
  }
  if ((action === 'browser_scroll' || action === 'mac_scroll') &&
      args.direction !== 'up' && args.direction !== 'down') {
    return { ok: false, reason: `${action}.direction must be up or down.` };
  }
  if (action === 'system_control' && !SYSTEM_CONTROL_COMMANDS.has(String(args.command))) {
    return { ok: false, reason: 'Unsupported system_control command.' };
  }
  if (action === 'system_diagnostics' &&
      !['cache', 'disk', 'memory', 'battery', 'all'].includes(String(args.scope))) {
    return { ok: false, reason: 'Unsupported system_diagnostics scope.' };
  }

  return { ok: true, value: { action, args } };
}


export interface JarvisPendingConfirmation {
  summary: string;
  userConfirmed: boolean;
  at: number;
}

function stableSerialize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableSerialize(record[key])}`).join(',')}}`;
}

export function jarvisConfirmationKey(toolName: string, args: Record<string, unknown>): string {
  return `${toolName}:${stableSerialize(args || {})}`;
}

/**
 * Shared confirmation gate used by both Gemini Live native tool calls and the
 * Super-Brain fast/LLM paths. A model cannot self-confirm; only the user's next
 * explicit voice utterance can mark the matching pending item as confirmed.
 */
export function authorizeJarvisAction(
  toolName: string,
  args: Record<string, unknown>,
  pending: Map<string, JarvisPendingConfirmation>,
  now: number = Date.now(),
): { allowed: true } | { allowed: false; summary: string; reason: string } {
  for (const [key, entry] of pending) {
    if (now - entry.at > 3 * 60 * 1000) pending.delete(key);
  }

  const requirement = getJarvisConfirmationRequirement(toolName, args);
  if (!requirement.required) return { allowed: true };

  const key = jarvisConfirmationKey(toolName, args);
  const existing = pending.get(key);
  if (!existing?.userConfirmed) {
    const summary = requirement.summary || `执行操作：${toolName}`;
    pending.set(key, { summary, userConfirmed: false, at: existing?.at ?? now });
    return { allowed: false, summary, reason: requirement.reason || 'confirmation_required' };
  }

  pending.delete(key);
  return { allowed: true };
}
