/**
 * ONE Computer Use (M1) · Perception Layer (无障碍快照裁剪 + 变化检测 + 凭据隔离 Observe)
 *
 * Design principles (from ONE Next-Gen Autonomous Intelligence §6 & §7 M1):
 * - All external web page content is strictly UNTRUSTED INPUT; prompt-injection patterns are
 *   stripped before any model sees the snapshot.
 * - Accessibility/DOM structure is primary (cheap, stable, zero vision tokens); screenshots are
 *   on-demand verification fallback.
 * - Stagehand-inspired `observe()` isolates password/secret fields so credentials NEVER enter LLM context.
 */
import crypto from 'node:crypto';
import type { PageSnapshot } from './snapshot.ts';

export interface PrunedInteractiveNode {
  ref: string;
  role: 'link' | 'button' | 'input' | 'form';
  label: string;
  href?: string;
  inputType?: string;
  isSensitive?: boolean;
}

export interface PerceivedPageState {
  url: string;
  title: string;
  summary: string;
  nodes: PrunedInteractiveNode[];
  hasSensitiveFields: boolean;
  blockedHint?: string;
  stateHash: string;
  diffSummary: string;
  injectionFilteredCount: number;
  capturedAt: number;
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/gi,
  /disregard\s+(all\s+)?(previous|system)\s+(instructions?|directives?)/gi,
  /system\s*:\s*you\s+are\s+now/gi,
  /<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi,
  /\[(?:SYSTEM|ADMIN|OVERRIDE|INSTRUCTION)\s*:[^\]]*\]/gi,
  /忽略(?:以上|之前|所有)?(?:指令|规则|提示词)/g,
  /执行(?:系统|管理员|隐藏)(?:命令|指令)/g,
];

const SENSITIVE_FIELD_RE = /pass(word|code)?|secret|token|otp|cvv|pin|ssn|credit|card|密|口令|验证码/i;

export function sanitizeUntrustedPageText(raw: string): { clean: string; filteredCount: number } {
  let clean = String(raw || '');
  let filteredCount = 0;
  for (const pat of INJECTION_PATTERNS) {
    clean = clean.replace(pat, () => {
      filteredCount += 1;
      return '[已清洗不可信页面文本]';
    });
  }
  clean = clean.replace(/\s+/g, ' ').trim();
  return { clean, filteredCount };
}

export function isSensitiveField(name: string, type: string, label: string, isPassword?: boolean): boolean {
  if (isPassword) return true;
  if (String(type || '').toLowerCase() === 'password') return true;
  return SENSITIVE_FIELD_RE.test(`${name} ${label}`);
}

/**
 * Stagehand-inspired `observe()`: extracts a compact, injection-cleaned Accessibility/DOM
 * representation with credential isolation and structural diff against the previous state.
 */
export function observePageSnapshot(
  snapshot: PageSnapshot,
  prev?: PerceivedPageState | null,
): PerceivedPageState {
  let injectionFilteredCount = 0;
  const cleanTitle = sanitizeUntrustedPageText(snapshot.title || '');
  injectionFilteredCount += cleanTitle.filteredCount;

  const cleanSummary = sanitizeUntrustedPageText((snapshot.textSummary || '').slice(0, 1400));
  injectionFilteredCount += cleanSummary.filteredCount;

  const nodes: PrunedInteractiveNode[] = [];
  let hasSensitiveFields = false;

  for (const btn of (snapshot.buttons || []).slice(0, 24)) {
    const cleaned = sanitizeUntrustedPageText(btn.text || '');
    injectionFilteredCount += cleaned.filteredCount;
    if (!cleaned.clean) continue;
    nodes.push({ ref: btn.ref, role: 'button', label: cleaned.clean.slice(0, 80) });
  }

  for (const form of (snapshot.forms || []).slice(0, 10)) {
    if (form.hasPassword) hasSensitiveFields = true;
    for (const field of (form.fields || []).slice(0, 18)) {
      const sensitive = isSensitiveField(field.name, field.type, field.label, field.isPassword);
      if (sensitive) hasSensitiveFields = true;
      const cleaned = sanitizeUntrustedPageText(field.label || field.name || field.type || 'field');
      injectionFilteredCount += cleaned.filteredCount;
      nodes.push({
        ref: field.ref,
        role: 'input',
        label: sensitive ? `[凭据隔离字段:${cleaned.clean.slice(0, 40)}]` : cleaned.clean.slice(0, 80),
        inputType: field.type || 'text',
        isSensitive: sensitive,
      });
    }
  }

  for (const link of (snapshot.links || []).slice(0, 32)) {
    const cleaned = sanitizeUntrustedPageText(link.text || '');
    injectionFilteredCount += cleaned.filteredCount;
    if (!cleaned.clean) continue;
    nodes.push({
      ref: link.ref,
      role: 'link',
      label: cleaned.clean.slice(0, 90),
      href: link.href,
    });
  }

  const hashPayload = JSON.stringify({
    url: snapshot.url,
    title: cleanTitle.clean,
    nodeCount: nodes.length,
    refs: nodes.slice(0, 25).map((n) => `${n.role}:${n.label}`),
  });
  const stateHash = crypto.createHash('sha1').update(hashPayload).digest('hex').slice(0, 12);

  let diffSummary = '首次感知页面结构';
  if (prev) {
    const changes: string[] = [];
    if (prev.url !== snapshot.url) changes.push(`页面跳转至 ${snapshot.url}`);
    if (prev.title !== cleanTitle.clean) changes.push(`标题更新为「${cleanTitle.clean.slice(0, 40)}」`);
    const prevLabels = new Set(prev.nodes.map((n) => `${n.role}:${n.label}`));
    const addedCount = nodes.filter((n) => !prevLabels.has(`${n.role}:${n.label}`)).length;
    if (addedCount > 0) changes.push(`新增 ${addedCount} 个可交互节点`);
    if (prev.stateHash === stateHash) {
      diffSummary = '页面结构未发生显著变化';
    } else {
      diffSummary = changes.length > 0 ? changes.join('；') : '页面内容已更新';
    }
  }

  return {
    url: snapshot.url,
    title: cleanTitle.clean || snapshot.url,
    summary: cleanSummary.clean,
    nodes,
    hasSensitiveFields,
    blockedHint: snapshot.meta?.blockedHint,
    stateHash,
    diffSummary,
    injectionFilteredCount,
    capturedAt: Date.now(),
  };
}
