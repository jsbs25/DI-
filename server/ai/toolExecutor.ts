/**
 * ONE 自主智能体执行核心 · 里程碑① 工具执行器（ToolExecutor）
 *
 * 语音侧 9 个服务端工具的 handler 从 aiLiveWs.ts 大分支原样迁移到这里，
 * 逻辑与回包形状与迁移前逐字一致；执行器统一做参数校验（记录不拦截，
 * 保持旧链路行为）、计时与 ai_tool_audit 审计写入（只写，失败不影响执行）。
 * 客户端工具仍由 aiLiveWs 下发 tool_call 事件，本执行器不接管。
 */
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { aiMemoryStore } from './memoryStore.ts';
import { store } from '../store.ts';
import {
  getPartnerPresence,
  isFixedMember,
  isPartnerOnline,
  partnerLabelFor,
  sendPartnerDelivery,
} from '../partnerPresence.ts';
import { answerWithLiveKnowledge } from '../liveKnowledge.ts';
import { fetchAndExtract, searchWebProviders } from '../webFetcher.ts';
import { solvePrecisionQuery } from '../../src/utils/precisionSolver.ts';
import {
  assertSafePublicUrl,
  readResponseBufferWithLimit,
  resolveConfinedFilePath,
  safePublicFetch,
} from '../urlSafety.ts';
import { oneAiDb } from '../oneAi/db.ts';
import { getToolDef, validateToolArgs } from './toolRegistry.ts';
import { generateImageDirect, type ImageAspectRatio } from '../aiImageGenerator.ts';
import { resolveCompanionPersonaId } from './companionPersona.ts';
import {
  getPersonaStateStore,
  isPersonaStateEnabled,
  personaStateToVoiceEmotion,
} from './personaState.ts';
import { isSemanticMemoryEnabled } from './semanticMemory.ts';

export interface VoiceToolContext {
  memberNumber?: string;
  uid: string;
  lang: string;
  authUserId?: string;
  urlProfileKey: string;
  sessionId?: string;
  /** 里程碑③：自主执行任务 id（审计按任务核对用；语音链路不传，行为不变） */
  taskId?: string;
  /** 里程碑③：当前步序号（审计 step_index） */
  stepIndex?: number;
  /** 人格状态机（第二阶段）：伙伴名字/id（set_companion_emotion 对齐状态机用；不传则按编号解析） */
  aiName?: string;
  personaId?: string;
  sendToClient: (payload: Record<string, unknown>) => void;
}

type VoiceToolHandler = (
  args: Record<string, unknown>,
  ctx: VoiceToolContext
) => Promise<Record<string, unknown>>;

/** 与 create_file 相同的工作区作用域推导（里程碑⑤ workspace_files 复用，口径一致） */
function resolveWorkspaceScopeId(ctx: VoiceToolContext): string {
  if (ctx.authUserId) {
    return `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`;
  }
  const ck = String(ctx.urlProfileKey || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
}

function workspaceDownloadUrl(ctx: VoiceToolContext, safeName: string): string {
  const qs = !ctx.authUserId && ctx.urlProfileKey ? `?profileKey=${encodeURIComponent(ctx.urlProfileKey)}` : '';
  return `/api/ai/files/${encodeURIComponent(safeName)}${qs}`;
}

const WEB_CHROME_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface ParsedFormField {
  tag: 'input' | 'textarea' | 'select';
  name: string;
  type: string;
  value: string;
  placeholder: string;
  id: string;
  required: boolean;
}

interface ParsedHtmlForm {
  index: number;
  actionUrl: string;
  method: 'GET' | 'POST';
  enctype: string;
  fields: ParsedFormField[];
  hasPasswordField: boolean;
  hasFileField: boolean;
  hasTextarea: boolean;
  isSearchLike: boolean;
}

function buildBrowserHeaders(ua: string, jar: Map<string, string>, referer?: string): Record<string, string> {
  const cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  return {
    'User-Agent': ua,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    ...(referer ? { Referer: referer } : {}),
    ...(cookie ? { Cookie: cookie } : {}),
  };
}

function saveCookiesToJar(jar: Map<string, string>, res: Response): void {
  const sc = (res.headers as any).getSetCookie?.() || [];
  for (const c of sc) {
    const pair = String(c).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

function stripHtmlToPlain(html: string): string {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function getHtmlAttr(tag: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  return (m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim();
}

function parseHtmlForms(html: string, baseUrl: string): ParsedHtmlForm[] {
  const forms: ParsedHtmlForm[] = [];
  const formRe = /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = formRe.exec(html)) !== null && idx < 16) {
    const attrs = m[1] || '';
    const inner = m[2] || '';
    const rawAction = getHtmlAttr(attrs, 'action');
    let actionUrl = baseUrl;
    try {
      actionUrl = new URL(rawAction || baseUrl, baseUrl).toString();
    } catch {}
    const method: 'GET' | 'POST' = getHtmlAttr(attrs, 'method').toLowerCase() === 'post' ? 'POST' : 'GET';
    const enctype = (getHtmlAttr(attrs, 'enctype') || 'application/x-www-form-urlencoded').toLowerCase();

    const fields: ParsedFormField[] = [];
    const inputRe = /<input\b([^>]*)>/gi;
    let im: RegExpExecArray | null;
    while ((im = inputRe.exec(inner)) !== null) {
      const a = im[1] || '';
      const name = getHtmlAttr(a, 'name');
      const type = (getHtmlAttr(a, 'type') || 'text').toLowerCase();
      if (!name && type !== 'submit') continue;
      if (type === 'button' || type === 'reset' || type === 'image') continue;
      if ((type === 'checkbox' || type === 'radio') && !/\bchecked\b/i.test(a)) continue;
      fields.push({
        tag: 'input',
        name,
        type,
        value: getHtmlAttr(a, 'value'),
        placeholder: getHtmlAttr(a, 'placeholder'),
        id: getHtmlAttr(a, 'id'),
        required: /\brequired\b/i.test(a),
      });
    }

    const textareaRe = /<textarea\b([^>]*)>([\s\S]*?)<\/textarea>/gi;
    let tm: RegExpExecArray | null;
    while ((tm = textareaRe.exec(inner)) !== null) {
      const a = tm[1] || '';
      const name = getHtmlAttr(a, 'name');
      if (!name) continue;
      fields.push({
        tag: 'textarea',
        name,
        type: 'textarea',
        value: stripHtmlToPlain(tm[2] || ''),
        placeholder: getHtmlAttr(a, 'placeholder'),
        id: getHtmlAttr(a, 'id'),
        required: /\brequired\b/i.test(a),
      });
    }

    const selectRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
    let sm: RegExpExecArray | null;
    while ((sm = selectRe.exec(inner)) !== null) {
      const a = sm[1] || '';
      const name = getHtmlAttr(a, 'name');
      if (!name) continue;
      const optBody = sm[2] || '';
      const selOpt =
        optBody.match(/<option\b[^>]*\bselected\b[^>]*value=["']([^"']*)["']/i)?.[1] ||
        optBody.match(/<option\b[^>]*value=["']([^"']*)["']/i)?.[1] ||
        '';
      fields.push({
        tag: 'select',
        name,
        type: 'select',
        value: selOpt,
        placeholder: '',
        id: getHtmlAttr(a, 'id'),
        required: /\brequired\b/i.test(a),
      });
    }

    const visibleInputs = fields.filter((f) => f.type !== 'hidden' && f.type !== 'submit');
    const hasPasswordField = fields.some((f) => f.type === 'password');
    const hasFileField = fields.some((f) => f.type === 'file');
    const hasTextarea = fields.some((f) => f.tag === 'textarea');
    const isSearchLike =
      method === 'GET' &&
      !hasPasswordField &&
      !hasFileField &&
      !hasTextarea &&
      visibleInputs.length <= 2 &&
      (visibleInputs.some((f) => f.type === 'search' || /^(q|query|s|kw|wd|keyword|search)$/i.test(f.name)) ||
        /search/i.test(rawAction) ||
        /\brole=["']search["']/i.test(attrs));

    forms.push({
      index: idx++,
      actionUrl,
      method,
      enctype,
      fields,
      hasPasswordField,
      hasFileField,
      hasTextarea,
      isSearchLike,
    });
  }
  return forms;
}

function summarizeFormsForModel(forms: ParsedHtmlForm[]): Array<{
  index: number;
  method: string;
  actionUrl: string;
  hasFileUpload: boolean;
  hasPassword: boolean;
  fields: Array<{ name: string; type: string; placeholder?: string; required?: boolean }>;
}> {
  return forms.slice(0, 6).map((f) => ({
    index: f.index,
    method: f.method,
    actionUrl: f.actionUrl,
    hasFileUpload: f.hasFileField,
    hasPassword: f.hasPasswordField,
    fields: f.fields
      .filter((x) => x.name && x.type !== 'hidden' && x.type !== 'submit')
      .slice(0, 16)
      .map((x) => ({
        name: x.name,
        type: x.type,
        ...(x.placeholder ? { placeholder: x.placeholder.slice(0, 60) } : {}),
        ...(x.required ? { required: true } : {}),
      })),
  }));
}

function pickBestForm(
  forms: ParsedHtmlForm[],
  userFields: Record<string, string>,
  purpose: 'login' | 'submit'
): ParsedHtmlForm | null {
  if (!forms.length) return null;
  const userKeys = Object.keys(userFields).map((k) => k.toLowerCase());
  let best: ParsedHtmlForm | null = null;
  let bestScore = -1000;
  for (const form of forms) {
    let score = 0;
    if (form.method === 'POST') score += 8;
    if (form.isSearchLike) score -= 20;
    if (purpose === 'login') {
      if (form.hasPasswordField) score += 25;
      if (/login|signin|sign-in|auth/i.test(form.actionUrl)) score += 10;
    } else {
      if (form.hasFileField) score += 14;
      if (form.hasTextarea) score += 12;
      if (form.hasPasswordField && !userKeys.some((k) => /pass|pwd/i.test(k))) score -= 12;
      if (/submit|homework|assignment|upload|turnin|post|answer|course/i.test(form.actionUrl)) score += 10;
    }
    const fieldNames = form.fields.map((f) => f.name.toLowerCase());
    for (const k of userKeys) {
      if (fieldNames.includes(k)) score += 10;
    }
    const visibleCount = form.fields.filter((f) => f.type !== 'hidden' && f.type !== 'submit').length;
    if (visibleCount > 0) score += Math.min(6, visibleCount);
    if (score > bestScore) {
      bestScore = score;
      best = form;
    }
  }
  return best;
}

function readWorkspaceAttachment(
  ctx: VoiceToolContext,
  fileName: string
): { fileName: string; buffer: Buffer; mimeType: string } | null {
  const scopeId = resolveWorkspaceScopeId(ctx);
  if (!scopeId || !fileName) return null;
  const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
  const target = resolveConfinedFilePath(dir, fileName);
  if (!target || !fs.existsSync(target.resolvedPath)) return null;
  try {
    const stat = fs.statSync(target.resolvedPath);
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) return null;
    const buffer = fs.readFileSync(target.resolvedPath);
    const ext = path.extname(target.safeName).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.txt': 'text/plain; charset=utf-8',
      '.md': 'text/markdown; charset=utf-8',
      '.pdf': 'application/pdf',
      '.json': 'application/json',
      '.csv': 'text/csv; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    };
    return { fileName: target.safeName, buffer, mimeType: mimeMap[ext] || 'application/octet-stream' };
  } catch {
    return null;
  }
}

function matchUserValueForField(field: ParsedFormField, userFields: Record<string, string>): string | undefined {
  const nameLower = field.name.toLowerCase();
  const idLower = field.id.toLowerCase();
  const phLower = field.placeholder.toLowerCase();
  const hint = `${nameLower} ${idLower} ${phLower}`;

  // 1. Exact or case-insensitive match
  for (const [k, v] of Object.entries(userFields)) {
    if (k.toLowerCase() === nameLower) return v;
  }
  // 2. Semantic aliases for login & homework forms
  const findAny = (patterns: RegExp[]): string | undefined => {
    for (const [k, v] of Object.entries(userFields)) {
      if (!v) continue;
      if (patterns.some((p) => p.test(k))) return v;
    }
    return undefined;
  };
  if (field.type === 'password' || /pass(word|wd)?|pwd|密码/i.test(hint)) {
    return findAny([/^pass(word|wd)?$/i, /^pwd$/i]);
  }
  if (/user(name)?|login|account|email|学号|账号|邮箱/i.test(hint)) {
    return findAny([/^user(name)?$/i, /^account$/i, /^email$/i, /^student_?id$/i, /^sid$/i]);
  }
  if (/student.?name|real.?name|fullname|姓名|名字/i.test(hint) || nameLower === 'name') {
    return findAny([/^student_?name$/i, /^name$/i, /^fullname$/i]);
  }
  if (/student.?id|sid|sno|学号/i.test(hint)) {
    return findAny([/^student_?id$/i, /^sid$/i, /^sno$/i]);
  }
  if (/title|subject|topic|assignment|标题|题目|作业名/i.test(hint)) {
    return findAny([/^title$/i, /^subject$/i, /^assignment$/i]);
  }
  if (field.tag === 'textarea' || /content|body|answer|homework|submission|essay|text|message|comment|正文|答案|作业内容/i.test(hint)) {
    return findAny([/^content$/i, /^answer$/i, /^homework$/i, /^submission$/i, /^body$/i, /^text$/i, /^comment$/i]);
  }
  return undefined;
}

async function submitParsedForm(opts: {
  form: ParsedHtmlForm;
  pageUrl: string;
  userFields: Record<string, string>;
  attachment: { fileName: string; buffer: Buffer; mimeType: string } | null;
  jar: Map<string, string>;
  ua: string;
}): Promise<{
  ok: boolean;
  status: number;
  submitUrl: string;
  finalUrl: string;
  html: string;
  matchedFields: string[];
  hiddenCount: number;
}> {
  const { form, pageUrl, userFields, attachment, jar, ua } = opts;
  const submitUrl = (await assertSafePublicUrl(form.actionUrl || pageUrl)).toString();
  const matchedFields: string[] = [];
  let hiddenCount = 0;

  const entries: Array<[string, string]> = [];
  const addedNames = new Set<string>();
  let fileFieldName = '';

  for (const field of form.fields) {
    if (!field.name) continue;
    if (field.type === 'file') {
      if (!fileFieldName) fileFieldName = field.name;
      continue;
    }
    if (field.type === 'hidden') {
      entries.push([field.name, field.value]);
      addedNames.add(field.name);
      hiddenCount++;
      continue;
    }
    if (field.type === 'submit') {
      if (field.value) entries.push([field.name, field.value]);
      continue;
    }
    const matched = matchUserValueForField(field, userFields);
    if (matched !== undefined) {
      entries.push([field.name, matched]);
      addedNames.add(field.name);
      matchedFields.push(field.name);
    } else if (field.value) {
      entries.push([field.name, field.value]);
      addedNames.add(field.name);
    }
  }

  // Include explicit userFields that were not mapped yet (in case JS-enhanced form expects exact keys)
  for (const [k, v] of Object.entries(userFields)) {
    if (!addedNames.has(k) && v !== '') {
      // Skip broad synthetic alias keys unless exact match was not found at all
      if (matchedFields.length > 0 && /^(subject|assignment|answer|homework|submission|body|text|comment|student_name|student_id|sid|account|email)$/.test(k)) {
        continue;
      }
      entries.push([k, v]);
      addedNames.add(k);
    }
  }

  const useMultipart = form.method === 'POST' && (form.enctype.includes('multipart/form-data') || Boolean(attachment && fileFieldName));

  let res: Response;
  let finalUrl: string;
  if (form.method === 'POST') {
    if (useMultipart) {
      const fd = new FormData();
      for (const [k, v] of entries) fd.append(k, v);
      if (attachment) {
        const slot = fileFieldName || 'file';
        const blob = new Blob([new Uint8Array(attachment.buffer)], { type: attachment.mimeType });
        fd.append(slot, blob, attachment.fileName);
        matchedFields.push(`${slot}(file:${attachment.fileName})`);
      }
      const out = await safePublicFetch(submitUrl, {
        method: 'POST',
        headers: buildBrowserHeaders(ua, jar, pageUrl),
        body: fd,
        timeoutMs: 12000,
      });
      res = out.response;
      finalUrl = out.finalUrl;
    } else {
      const params = new URLSearchParams();
      for (const [k, v] of entries) params.append(k, v);
      const out = await safePublicFetch(submitUrl, {
        method: 'POST',
        headers: {
          ...buildBrowserHeaders(ua, jar, pageUrl),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        timeoutMs: 12000,
      });
      res = out.response;
      finalUrl = out.finalUrl;
    }
  } else {
    const params = new URLSearchParams();
    for (const [k, v] of entries) params.append(k, v);
    const sep = submitUrl.includes('?') ? '&' : '?';
    const targetWithQuery = entries.length ? `${submitUrl}${sep}${params.toString()}` : submitUrl;
    const out = await safePublicFetch(targetWithQuery, {
      headers: buildBrowserHeaders(ua, jar, pageUrl),
      timeoutMs: 12000,
    });
    res = out.response;
    finalUrl = out.finalUrl;
  }

  saveCookiesToJar(jar, res);
  const html = (await readResponseBufferWithLimit(res, 2 * 1024 * 1024)).toString('utf8');
  return {
    ok: res.ok,
    status: res.status,
    submitUrl,
    finalUrl,
    html,
    matchedFields,
    hiddenCount,
  };
}

const handlers: Record<string, VoiceToolHandler> = {
  check_partner_activity: async (_args, ctx) => {
    const presence = getPartnerPresence(ctx.memberNumber);
    return { ok: presence.ok, partnerLabel: presence.partnerLabel, status: presence.status, online: presence.online };
  },

  send_to_partner: async (args, ctx) => {
    const kindRaw = String(args.kind || '').trim();
    if (kindRaw === 'voice-call' || kindRaw === 'video-call') {
      // 真打电话：工具在服务器执行，通话必须由用户自己这台设备发起。
      // 通过实时语音的 WS 通道把「拨号」动作下发给调用方客户端，
      // 客户端收到后走夫妻通话引擎真拨号，对方任何页面弹接/不接。
      if (!isFixedMember(ctx.memberNumber)) {
        return { ok: false, error: '只有夫妻定制款（001/002）能打电话，这个账号没有这个功能。' };
      }
      const video = kindRaw === 'video-call';
      ctx.sendToClient({ type: 'couple_call_start', video });
      return {
        ok: true,
        action: 'calling',
        video,
        partnerOnline: isPartnerOnline(ctx.memberNumber),
        partnerLabel: partnerLabelFor(ctx.memberNumber),
        status: video ? '正在拨打视频电话' : '正在拨打语音电话',
      };
    }
    const sent = sendPartnerDelivery(ctx.memberNumber, {
      kind: args.kind,
      text: args.text,
      bookId: args.bookId,
      bookTitle: args.bookTitle,
      songTitle: args.songTitle,
      songArtist: args.songArtist,
      tab: args.tab,
    });
    return { ok: sent.ok, partnerOnline: sent.partnerOnline, partnerLabel: sent.partnerLabel, status: sent.status };
  },

  set_companion_emotion: async (args, ctx) => {
    let emotion = typeof args.emotion === 'string' ? args.emotion : 'calm';
    let intensity = typeof args.intensity === 'number' ? args.intensity : 0.75;
    let source = 'model';
    let personaStateName: string | undefined;
    // 人格状态机（第二阶段）：开关开时以状态机为准生成情绪指令，
    // 模型自报的情绪只作兜底（无状态记录/解析不到伙伴时）。关时行为与改动前一致。
    if (isPersonaStateEnabled()) {
      try {
        const personaId =
          ctx.personaId ||
          resolveCompanionPersonaId({ memberNumber: ctx.memberNumber, aiName: ctx.aiName });
        const record = personaId ? getPersonaStateStore().getState(ctx.uid, personaId) : null;
        if (record) {
          emotion = personaStateToVoiceEmotion(record.state);
          intensity = record.intensity;
          source = 'persona_state';
          personaStateName = record.state;
        }
      } catch {
        // 状态机故障不阻断情绪下发
      }
    }
    ctx.sendToClient({
      type: 'emotion',
      emotion,
      intensity,
      reason: typeof args.reason === 'string' ? args.reason : '',
      ...(personaStateName ? { personaState: personaStateName } : {}),
    });
    return { ok: true, applied: true, emotion, source };
  },

  recall_or_save_memory: async (args, ctx) => {
    const act = String(args.action || 'recall');
    const queryOrContent = String(args.queryOrContent || '').trim();
    if (act === 'save' && queryOrContent) {
      const kindRaw = String(args.kind || 'fact');
      const category =
        kindRaw === 'identity'
          ? 'fact'
          : kindRaw === 'preference'
            ? 'preference'
            : kindRaw === 'project'
              ? 'project'
              : 'fact';
      const res = aiMemoryStore.upsertMemory({
        userId: ctx.uid,
        category,
        canonicalKey: `${category}:voice_${Date.now().toString(36)}`,
        summary: queryOrContent,
        keywords: queryOrContent,
        confidence: 0.96,
        importance: 9,
        sourceSessionId: ctx.sessionId || '',
        sourceQuote: queryOrContent,
        replacesConflictingKey: true,
      });
      if (res.memory) {
        ctx.sendToClient({
          type: 'memory_saved',
          count: 1,
          items: [{ action: res.action, summary: res.memory.summary }],
        });
      }
      return { ok: true, saved: true, content: res.memory?.summary || queryOrContent };
    }
    const memories = aiMemoryStore.recallMemories(ctx.uid, queryOrContent, {
      limit: 8,
      includeCorePreferences: true,
    });
    // 语音记忆对齐：召回同时查最近会话记录（含工具动作 voice_tool 行），
    // 让「记不记得刚才放谁的歌/打开的视频/画的图」能从会话记录里答出来，
    // 而不只是长期记忆。只查本用户自己的会话，不跨用户。
    const recentActivity: Array<{ at: number; role: string; kind: string; content: string }> = [];
    try {
      const splitTokens = queryOrContent
        .split(/[\s,，。？?！!、/]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2);
      // 中文没空格：再加二字组（bigram）做命中词，如「刚才放谁的歌」→「的歌」能命中「放一首周杰伦的歌」
      const bigrams: string[] = [];
      for (const t of splitTokens) {
        for (let i = 0; i + 2 <= t.length; i += 1) bigrams.push(t.slice(i, i + 2));
      }
      const queryTokens = Array.from(new Set([...splitTokens, ...bigrams]));
      const sessions = aiMemoryStore.listSessions(ctx.uid, undefined, 5);
      const all: Array<{ at: number; role: string; kind: string; content: string }> = [];
      for (const s of sessions) {
        for (const m of aiMemoryStore.getSessionMessages(ctx.uid, s.id, 80)) {
          all.push({
            at: m.createdAt,
            role: m.role,
            kind: m.intent === 'voice_tool' ? 'tool_action' : 'message',
            content: m.content.slice(0, 240),
          });
        }
      }
      all.sort((a, b) => a.at - b.at);
      const matched = queryTokens.length
        ? all.filter((r) => queryTokens.some((t) => r.content.includes(t)))
        : [];
      // 命中优先，并带上同期的工具动作记录（模型问「放谁的歌」时，动作行才是答案）；
      // 没命中（或没给关键词）时回最近的工具动作 + 最近几条对话，保证模型有据可查。
      const withActions = matched.length > 0
        ? all.filter((r) => matched.includes(r) || r.kind === 'tool_action')
        : all;
      const picked = withActions.slice(-12);
      recentActivity.push(...picked);
    } catch {
      // 会话记录查询失败不影响长期记忆召回
    }
    return {
      ok: true,
      memories: memories.map((m) => ({ category: m.category, summary: m.summary })),
      recentActivity,
      note:
        recentActivity.length > 0
          ? 'recentActivity 是最近会话的真实记录（含你执行过的工具动作），回答记不记得类问题时以它为准；没有相关记录就如实说查不到，不要编造。'
          : '最近会话里没有相关记录；如实告诉用户查不到，不要编造。',
    };
  },

  lookup_live_knowledge: async (args, ctx) => {
    const q = String(args.query || '').trim();
    const exact = q ? solvePrecisionQuery(q, ctx.lang === 'zh') : null;
    if (exact) {
      return { ok: true, source: 'precision', answer: exact.answer };
    }
    if (q) {
      try {
        const live = await answerWithLiveKnowledge(q, 'voice-agent');
        return { ok: true, source: live.source, answer: live.text };
      } catch {
        return { ok: false, answer: '' };
      }
    }
    return { ok: false, error: 'Empty query' };
  },

  create_file: async (args, ctx) => {
    try {
      const fsMod = await import('node:fs');
      const pathMod = await import('node:path');
      const scopeId = ctx.authUserId
        ? `user_${ctx.authUserId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64)}`
        : (() => {
            const ck = ctx.urlProfileKey.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
            return ck.length >= 8 ? (ck.startsWith('anon_') ? ck : `anon_${ck}`) : '';
          })();
      if (!scopeId) {
        return { ok: false, error: '当前会话暂无法写入工作区。' };
      }
      const dir = pathMod.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, String(args.name || 'ONE-AI.txt'), 'ONE-AI.txt');
      if (!target) {
        return { ok: false, error: '非法文件名。' };
      }
      const contentStr = String(args.content || '').slice(0, 1024 * 1024);
      fsMod.mkdirSync(dir, { recursive: true });
      fsMod.writeFileSync(target.resolvedPath, contentStr, 'utf8');
      const qs = !ctx.authUserId && ctx.urlProfileKey ? `?profileKey=${encodeURIComponent(ctx.urlProfileKey)}` : '';
      const downloadUrl = `/api/ai/files/${encodeURIComponent(target.safeName)}${qs}`;
      ctx.sendToClient({
        type: 'tool_activity',
        activity: 'create_file',
        status: 'done',
        fileName: target.safeName,
        downloadUrl,
      });
      return { ok: true, fileName: target.safeName, downloadUrl };
    } catch {
      return { ok: false, error: '文件没能创建。' };
    }
  },

  web_agent: async (args, ctx) => {
    let stepsArr: any[] = [];
    try { stepsArr = JSON.parse(String(args.steps || '[]')); } catch {}
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: '正在打开网站干活', url: '' });
    try {
      const agentResult = await Promise.race([
        (async () => {
          const jar = new Map<string, string>();
          const ua = WEB_CHROME_UA;
          let currentUrl = '';
          let currentHtml = '';
          const log: string[] = [];
          let lastDetectedForms: ReturnType<typeof summarizeFormsForModel> = [];
          for (const step of stepsArr.slice(0, 8)) {
            if (step.action === 'open' && typeof step.url === 'string') {
              const safeOpenUrl = (await assertSafePublicUrl(step.url)).toString();
              currentUrl = safeOpenUrl;
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: currentUrl });
              const { response: r, finalUrl } = await safePublicFetch(currentUrl, {
                headers: buildBrowserHeaders(ua, jar),
                timeoutMs: 10000,
              });
              saveCookiesToJar(jar, r);
              currentUrl = finalUrl;
              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
              lastDetectedForms = summarizeFormsForModel(parseHtmlForms(currentHtml, currentUrl));
              log.push(`打开 ${currentUrl}（HTTP ${r.status}，识别到 ${lastDetectedForms.length} 个表单）`);
            } else if (step.action === 'inspect_page') {
              const forms = parseHtmlForms(currentHtml, currentUrl);
              lastDetectedForms = summarizeFormsForModel(forms);
              log.push(`检查页面表单：共 ${forms.length} 个表单`);
            } else if (step.action === 'click_link') {
              const want = String(step.text || '').trim();
              const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
              let found = '';
              let m: RegExpExecArray | null;
              while ((m = linkRe.exec(currentHtml)) !== null) {
                const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                if (label && want && label.toLowerCase().includes(want.toLowerCase())) { found = m[1]; break; }
              }
              if (!found) { log.push(`没找到「${want}」这个链接`); continue; }
              const nextUrl = (await assertSafePublicUrl(new URL(found, currentUrl).toString())).toString();
              currentUrl = nextUrl;
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: `点进「${want}」` });
              const { response: r, finalUrl } = await safePublicFetch(currentUrl, {
                headers: buildBrowserHeaders(ua, jar, currentUrl),
                timeoutMs: 10000,
              });
              saveCookiesToJar(jar, r);
              currentUrl = finalUrl;
              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
              lastDetectedForms = summarizeFormsForModel(parseHtmlForms(currentHtml, currentUrl));
              log.push(`点进「${want}」→ ${currentUrl}（HTTP ${r.status}）`);
            } else if (step.action === 'submit_form') {
              const forms = parseHtmlForms(currentHtml, currentUrl);
              const fieldsObj: Record<string, string> = {};
              for (const [k, v] of Object.entries(step.fields || {})) fieldsObj[k] = String(v ?? '');
              const chosen = pickBestForm(forms, fieldsObj, step.purpose === 'login' ? 'login' : 'submit');
              if (!chosen) { log.push('当前页面没有可提交的表单'); continue; }
              const attachFile = typeof step.attachFile === 'string' && step.attachFile.trim()
                ? readWorkspaceAttachment(ctx, step.attachFile.trim())
                : null;
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: chosen.actionUrl, title: '正在提交表单' });
              const sub = await submitParsedForm({
                form: chosen,
                pageUrl: currentUrl,
                userFields: fieldsObj,
                attachment: attachFile,
                jar,
                ua,
              });
              currentUrl = sub.finalUrl;
              currentHtml = sub.html;
              lastDetectedForms = summarizeFormsForModel(parseHtmlForms(currentHtml, currentUrl));
              log.push(`提交到 ${sub.submitUrl}（HTTP ${sub.status}，已匹配字段：${sub.matchedFields.join(', ') || '默认'}）`);
            }
          }
          const finalText = stripHtmlToPlain(currentHtml).slice(0, 1400);
          return { stepsDone: log, finalUrl: currentUrl, resultText: finalText, detectedForms: lastDetectedForms };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 25000)),
      ]);
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '干完了', results: [] });
      return agentResult ? { ...agentResult, ok: true } : { ok: false, error: '干活超时了。' };
    } catch (err: any) {
      return { ok: false, error: err?.message ? `网站操作未成功：${String(err.message).slice(0, 120)}` : '这个网站没能操作成功，可能需要验证码或更复杂的登录。' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  web_submit: async (args, ctx) => {
    const targetUrl = String(args.url || '').trim();
    let fieldsObj: Record<string, string> = {};
    try {
      const parsed = JSON.parse(String(args.fields || '{}'));
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) fieldsObj[k] = String(v ?? '');
      }
    } catch {}
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: targetUrl, url: targetUrl });
    try {
      const result = await Promise.race([
        (async () => {
          const safeTarget = (await assertSafePublicUrl(targetUrl)).toString();
          const jar = new Map<string, string>();
          const { response: pageRes, finalUrl: resolvedPageUrl } = await safePublicFetch(safeTarget, {
            headers: buildBrowserHeaders(WEB_CHROME_UA, jar),
            timeoutMs: 9000,
          });
          saveCookiesToJar(jar, pageRes);
          const html = (await readResponseBufferWithLimit(pageRes, 2 * 1024 * 1024)).toString('utf8');
          const forms = parseHtmlForms(html, resolvedPageUrl);
          const chosen = pickBestForm(forms, fieldsObj, 'submit');
          if (!chosen) return { ok: false, error: '这个页面上没找到可以提交的标准表单（可能是需要登录后由前端渲染的页面）。', detectedForms: [] };
          const attachName = typeof args.workspaceFile === 'string' ? args.workspaceFile.trim() : '';
          const attachment = attachName ? readWorkspaceAttachment(ctx, attachName) : null;
          ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: chosen.actionUrl, title: '正在提交表单' });
          const sub = await submitParsedForm({
            form: chosen,
            pageUrl: resolvedPageUrl,
            userFields: fieldsObj,
            attachment,
            jar,
            ua: WEB_CHROME_UA,
          });
          return {
            ok: sub.ok,
            status: sub.status,
            resultText: stripHtmlToPlain(sub.html).slice(0, 1200),
            submittedTo: sub.submitUrl,
            matchedFields: sub.matchedFields,
            hiddenCount: sub.hiddenCount,
          };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 15000)),
      ]);
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '提交完成', results: [{ title: targetUrl, url: targetUrl }] });
      return result ? result : { ok: false, error: '提交超时了。' };
    } catch (err: any) {
      return { ok: false, error: err?.message ? `提交失败：${String(err.message).slice(0, 120)}` : '提交失败，这个网站可能需要登录或验证码。' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  submit_homework: async (args, ctx) => {
    const targetUrl = String(args.url || '').trim();
    const loginUrl = String(args.loginUrl || '').trim();
    const title = String(args.title || '').trim();
    const content = String(args.content || '').trim();
    const studentName = String(args.studentName || '').trim();
    const studentId = String(args.studentId || '').trim();
    const username = String(args.username || '').trim();
    const password = String(args.password || '').trim();
    const requestedFile = String(args.workspaceFile || '').trim();
    const rawMode = String(args.mode || '').trim().toLowerCase();
    const mode: 'draft' | 'inspect' | 'submit' =
      rawMode === 'draft' || rawMode === 'inspect' || rawMode === 'submit'
        ? rawMode
        : targetUrl
          ? 'submit'
          : 'draft';

    let extraFields: Record<string, string> = {};
    if (args.extraFields) {
      try {
        const parsed = typeof args.extraFields === 'string' ? JSON.parse(args.extraFields) : args.extraFields;
        if (parsed && typeof parsed === 'object') {
          for (const [k, v] of Object.entries(parsed)) extraFields[k] = String(v ?? '');
        }
      } catch {}
    }

    // 1. Always save a clean workspace draft file when homework content is provided and no existing workspaceFile was passed
    let savedFileName = requestedFile;
    let savedDownloadUrl = '';
    const scopeId = resolveWorkspaceScopeId(ctx);
    const workspaceDir = scopeId ? path.resolve(process.cwd(), 'data', 'ai-files', scopeId) : '';

    if (!savedFileName && content && workspaceDir) {
      try {
        const slugBase = (title || '作业草稿')
          .replace(/[\\/:*?"<>|\r\n]+/g, '-')
          .replace(/\s+/g, '-')
          .slice(0, 42) || '作业草稿';
        const draftTarget = resolveConfinedFilePath(workspaceDir, `${slugBase}.md`, 'homework.md');
        if (draftTarget) {
          fs.mkdirSync(workspaceDir, { recursive: true });
          const headerLines = [
            title ? `# ${title}` : '# 作业提交稿',
            studentName ? `- 姓名：${studentName}` : '',
            studentId ? `- 学号：${studentId}` : '',
            `- 生成时间：${new Date().toISOString()}`,
            '',
            content,
          ].filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== ''));
          fs.writeFileSync(draftTarget.resolvedPath, headerLines.join('\n'), 'utf8');
          savedFileName = draftTarget.safeName;
          savedDownloadUrl = workspaceDownloadUrl(ctx, draftTarget.safeName);
          ctx.sendToClient({
            type: 'tool_activity',
            activity: 'create_file',
            status: 'done',
            fileName: draftTarget.safeName,
            downloadUrl: savedDownloadUrl,
          });
        }
      } catch {}
    } else if (savedFileName && workspaceDir) {
      const existing = resolveConfinedFilePath(workspaceDir, savedFileName);
      if (existing && fs.existsSync(existing.resolvedPath)) {
        savedFileName = existing.safeName;
        savedDownloadUrl = workspaceDownloadUrl(ctx, existing.safeName);
      }
    }

    // Draft-only mode (no targetUrl or explicit draft mode)
    if (mode === 'draft' || !targetUrl) {
      if (!savedFileName) {
        return {
          ok: false,
          mode: 'draft',
          error: '请提供作业内容或作业提交网址（url），我可以帮你整理成文件并提交到作业网站。',
        };
      }
      return {
        ok: true,
        mode: 'draft',
        fileName: savedFileName,
        downloadUrl: savedDownloadUrl,
        summary: `已将作业保存至 AI 中心小电脑工作区：${savedFileName}。如需直接提交到线上作业平台，请提供作业页面网址。`,
      };
    }

    ctx.sendToClient({
      type: 'tool_activity',
      activity: 'web_research',
      status: 'start',
      step: 'open',
      query: mode === 'inspect' ? '正在检查作业页面表单' : '正在提交作业',
      url: targetUrl,
    });

    try {
      const outcome = await Promise.race([
        (async () => {
          const jar = new Map<string, string>();
          const log: string[] = [];

          // Optional portal login step first
          if (loginUrl && username && password) {
            const safeLoginUrl = (await assertSafePublicUrl(loginUrl)).toString();
            const { response: loginPageRes, finalUrl: resolvedLoginUrl } = await safePublicFetch(safeLoginUrl, {
              headers: buildBrowserHeaders(WEB_CHROME_UA, jar),
              timeoutMs: 9000,
            });
            saveCookiesToJar(jar, loginPageRes);
            const loginHtml = (await readResponseBufferWithLimit(loginPageRes, 2 * 1024 * 1024)).toString('utf8');
            const loginForms = parseHtmlForms(loginHtml, resolvedLoginUrl);
            const loginForm = pickBestForm(loginForms, { username, password }, 'login');
            if (loginForm) {
              const loginSub = await submitParsedForm({
                form: loginForm,
                pageUrl: resolvedLoginUrl,
                userFields: { username, email: username, account: username, student_id: studentId || username, password },
                attachment: null,
                jar,
                ua: WEB_CHROME_UA,
              });
              log.push(`登录 ${resolvedLoginUrl} → HTTP ${loginSub.status}`);
            } else {
              log.push(`登录页 ${resolvedLoginUrl} 未识别到标准登录表单，尝试直接访问作业页`);
            }
          }

          // Fetch target homework portal page
          const safeTargetUrl = (await assertSafePublicUrl(targetUrl)).toString();
          ctx.sendToClient({
            type: 'tool_activity',
            activity: 'web_research',
            status: 'step',
            step: 'open',
            url: safeTargetUrl,
            title: mode === 'inspect' ? '正在扫描作业表单字段' : '正在打开作业页面',
          });
          const { response: pageRes, finalUrl: resolvedPageUrl } = await safePublicFetch(safeTargetUrl, {
            headers: buildBrowserHeaders(WEB_CHROME_UA, jar),
            timeoutMs: 10000,
          });
          saveCookiesToJar(jar, pageRes);
          const html = (await readResponseBufferWithLimit(pageRes, 2 * 1024 * 1024)).toString('utf8');
          const forms = parseHtmlForms(html, resolvedPageUrl);
          const detectedForms = summarizeFormsForModel(forms);
          const hasCaptcha = /captcha|recaptcha|hcaptcha|turnstile|验证码/i.test(html);
          const pageTitle = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim();

          if (mode === 'inspect') {
            return {
              ok: true,
              mode: 'inspect',
              url: resolvedPageUrl,
              pageTitle,
              hasCaptcha,
              fileName: savedFileName || undefined,
              downloadUrl: savedDownloadUrl || undefined,
              detectedForms,
              needsInteractiveBrowser: forms.length === 0 || hasCaptcha,
              summary: forms.length > 0
                ? `已检查「${pageTitle || resolvedPageUrl}」，发现 ${forms.length} 个表单${hasCaptcha ? '（页面含验证码，可能需在内置浏览器手动完成）' : ''}。`
                : `已检查「${pageTitle || resolvedPageUrl}」，页面没有静态 HTML 表单（可能是登录后动态渲染的作业系统，建议在 AI 中心内置浏览器里打开并操作）。`,
            };
          }

          const userFields: Record<string, string> = {
            ...(title ? { title, subject: title, assignment: title } : {}),
            ...(content ? { content, answer: content, homework: content, submission: content, body: content, text: content, comment: content } : {}),
            ...(studentName ? { studentName, student_name: studentName, name: studentName } : {}),
            ...(studentId ? { studentId, student_id: studentId, sid: studentId } : {}),
            ...extraFields,
          };

          const chosen = pickBestForm(forms, userFields, 'submit');
          if (!chosen) {
            return {
              ok: false,
              mode: 'submit',
              url: resolvedPageUrl,
              pageTitle,
              hasCaptcha,
              fileName: savedFileName || undefined,
              downloadUrl: savedDownloadUrl || undefined,
              detectedForms,
              needsInteractiveBrowser: true,
              error: hasCaptcha
                ? '这个作业页面需要验证码或交互式登录，已在工作区为你保存好作业文件，请在右侧内置浏览器里打开页面直接粘贴或上传。'
                : '这个作业页面是前端动态渲染或需要站内登录的系统，无法纯后台直提。已在工作区为你保存好作业文件，你可以让我在右侧内置浏览器打开该网页一起完成提交。',
            };
          }

          const attachment = savedFileName ? readWorkspaceAttachment(ctx, savedFileName) : null;
          ctx.sendToClient({
            type: 'tool_activity',
            activity: 'web_research',
            status: 'step',
            step: 'open',
            url: chosen.actionUrl,
            title: '正在提交作业',
          });
          const sub = await submitParsedForm({
            form: chosen,
            pageUrl: resolvedPageUrl,
            userFields,
            attachment,
            jar,
            ua: WEB_CHROME_UA,
          });
          log.push(`提交至 ${sub.submitUrl}（HTTP ${sub.status}）`);

          // Persist sanitized submission receipt in workspace (NEVER store passwords/credentials!)
          let receiptFile = '';
          if (workspaceDir) {
            try {
              const receiptTarget = resolveConfinedFilePath(workspaceDir, 'homework-receipts.json');
              if (receiptTarget) {
                fs.mkdirSync(workspaceDir, { recursive: true });
                let list: Array<Record<string, unknown>> = [];
                if (fs.existsSync(receiptTarget.resolvedPath)) {
                  try {
                    const prev = JSON.parse(fs.readFileSync(receiptTarget.resolvedPath, 'utf8'));
                    if (Array.isArray(prev)) list = prev;
                  } catch {}
                }
                list.unshift({
                  submittedAt: new Date().toISOString(),
                  title: title || savedFileName || '未命名作业',
                  portalUrl: resolvedPageUrl,
                  submittedTo: sub.submitUrl,
                  status: sub.status,
                  ok: sub.ok,
                  attachedFile: attachment ? attachment.fileName : null,
                  matchedFields: sub.matchedFields,
                });
                fs.writeFileSync(receiptTarget.resolvedPath, JSON.stringify(list.slice(0, 50), null, 2), 'utf8');
                receiptFile = receiptTarget.safeName;
              }
            } catch {}
          }

          const plainResp = stripHtmlToPlain(sub.html).slice(0, 1200);
          return {
            ok: sub.ok,
            mode: 'submit',
            status: sub.status,
            submittedTo: sub.submitUrl,
            matchedFields: sub.matchedFields,
            attachedFile: attachment?.fileName || undefined,
            fileName: savedFileName || undefined,
            downloadUrl: savedDownloadUrl || undefined,
            receiptFile: receiptFile || undefined,
            stepsDone: log,
            resultText: plainResp,
            needsInteractiveBrowser: !sub.ok || hasCaptcha,
            summary: sub.ok
              ? `作业已提交至 ${sub.submitUrl}（HTTP ${sub.status}）${attachment ? `，已附带文件 ${attachment.fileName}` : ''}${receiptFile ? `，提交回执已记录到 ${receiptFile}` : ''}。`
              : `提交返回 HTTP ${sub.status}，可能需要先登录或验证码确认，建议在内置浏览器中打开核对。`,
          };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 24000)),
      ]);

      ctx.sendToClient({
        type: 'tool_activity',
        activity: 'web_research',
        status: 'step',
        step: 'read',
        title: outcome?.ok ? '作业操作完成' : '作业提交未完成',
        results: [{ title: title || targetUrl, url: targetUrl }],
      });
      return outcome ? outcome : { ok: false, mode, error: '连接作业网站超时了，请稍后再试或直接在内置浏览器打开。', fileName: savedFileName || undefined, downloadUrl: savedDownloadUrl || undefined };
    } catch (err: any) {
      return {
        ok: false,
        mode,
        fileName: savedFileName || undefined,
        downloadUrl: savedDownloadUrl || undefined,
        needsInteractiveBrowser: true,
        error: err?.message ? `作业提交未成功：${String(err.message).slice(0, 140)}` : '无法连接该作业网站，请确认网址是否公网可访问。',
      };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  web_research: async (args, ctx) => {
    const q = String(args.query || '').trim();
    const directUrl = String(args.url || '').trim();
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: q, url: directUrl });
    try {
      const research = await Promise.race([
        (async () => {
          if (/^https?:\/\//i.test(directUrl)) {
            const safeDirect = (await assertSafePublicUrl(directUrl)).toString();
            ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: safeDirect, title: safeDirect });
            const doc = await fetchAndExtract(safeDirect);
            return {
              results: [{ title: doc.title, url: doc.url, snippet: doc.description || '' }],
              pageText: String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400),
              pageTitle: doc.title,
            };
          }
          const hits = await searchWebProviders(q, 5, ctx.lang === 'zh' ? 'zh' : 'en');
          ctx.sendToClient({
            type: 'tool_activity', activity: 'web_research', status: 'step', step: 'results',
            results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url })),
          });
          let pageText = '';
          let pageTitle = '';
          if (hits[0]?.url) {
            ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: hits[0].url, title: hits[0].title });
            try {
              const doc = await fetchAndExtract(hits[0].url);
              pageText = String(doc.content || '').replace(/\s+/g, ' ').slice(0, 2400);
              pageTitle = doc.title || hits[0].title;
            } catch {}
          }
          return {
            results: hits.slice(0, 4).map((h) => ({ title: h.title, url: h.url, snippet: h.snippet })),
            pageText,
            pageTitle,
          };
        })(),
        // 2026-11-28 回执审查：9 秒竞速常在正文抓取完成前超时，模型只能凭常识答还以为查过。
        // 拉长到 14 秒，宁可多等几秒也要把真结果+来源回给模型。
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 14000)),
      ]);
      if (research) {
        ctx.sendToClient({
          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read',
          title: research.pageTitle || '', results: research.results.map((r: any) => ({ title: r.title, url: r.url })),
        });
      }
      return research
        ? {
            ok: true,
            ...research,
            note: 'These are the real results you just looked up. Answer from pageText/results in your own words and mention the source (page title or site) naturally. Do not say you could not find it.',
          }
        : { ok: false, error: 'Web research timed out; answer from general knowledge and say you could not verify online.' };
    } catch {
      return { ok: false, error: 'Web research failed; answer from general knowledge and say you could not verify online.' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  // ---- 里程碑⑤ 新增工具（文字侧；审计/校验由 executeVoiceServerTool 统一处理）----

  github_read: async (args, _ctx) => {
    const repo = String(args.repo || '').trim();
    const actionRaw = String(args.action || 'repo').trim().toLowerCase();
    const action = ['repo', 'commits', 'prs', 'file'].includes(actionRaw) ? actionRaw : 'repo';
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
      return { ok: false, error: '仓库名格式不对，要形如 owner/name（例如 jsbs25/DI-）。' };
    }
    const limit = Math.max(1, Math.min(10, Math.floor(Number(args.limit) || 5)));
    const filePath = String(args.path || '').trim();
    if (action === 'file' && !filePath) {
      return { ok: false, error: '读文件需要给出 path（仓库内文件路径）。' };
    }
    // token 只从 Boss 后台表单（store.githubSettings）或环境变量读取，绝不出现在代码/回包/审计里
    const token = store.githubToken();
    const authNote = token
      ? '已用 Boss 后台配置的 GitHub token 查询（只读）。'
      : '未配置 GitHub token，走公开 API 低限额（每小时 60 次）；在 Boss 后台填 token 后限额更高。';
    const encodedRepo = repo.split('/').map((s) => encodeURIComponent(s)).join('/');
    const apiPath =
      action === 'commits'
        ? `/repos/${encodedRepo}/commits?per_page=${limit}`
        : action === 'prs'
          ? `/repos/${encodedRepo}/pulls?state=open&per_page=${limit}`
          : action === 'file'
            ? `/repos/${encodedRepo}/contents/${filePath.split('/').map((s) => encodeURIComponent(s)).join('/')}`
            : `/repos/${encodedRepo}`;
    try {
      const res = await fetch(`https://api.github.com${apiPath}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'ONE-AI-github-read',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(12_000),
      });
      const rateRemaining = res.headers.get('x-ratelimit-remaining');
      if (res.status === 404) {
        return { ok: false, error: `GitHub 上没找到 ${repo}${action === 'file' ? ` 的文件 ${filePath}` : ''}（404），可能仓库不存在或是私密仓库。`, note: authNote };
      }
      if (res.status === 403 || res.status === 429) {
        return { ok: false, error: `GitHub 接口限流了（HTTP ${res.status}，剩余配额 ${rateRemaining ?? '未知'}），稍后再试。`, note: authNote };
      }
      if (!res.ok) {
        return { ok: false, error: `GitHub 接口返回 HTTP ${res.status}，没能查到。`, note: authNote };
      }
      const data: any = await res.json().catch(() => null);
      if (action === 'commits') {
        const commits = (Array.isArray(data) ? data : []).map((c: any) => ({
          sha: String(c?.sha || '').slice(0, 10),
          message: String(c?.commit?.message || '').split('\n')[0].slice(0, 160),
          author: String(c?.commit?.author?.name || c?.author?.login || ''),
          date: String(c?.commit?.author?.date || ''),
          url: String(c?.html_url || ''),
        }));
        return { ok: true, action, repo, commits, note: authNote, summary: commits.map((c: any, i: number) => `${i + 1}. ${c.sha} ${c.message}（${c.author}，${c.date.slice(0, 10)}）`).join('\n') || '没有提交记录。' };
      }
      if (action === 'prs') {
        const prs = (Array.isArray(data) ? data : []).map((p: any) => ({
          number: Number(p?.number || 0),
          title: String(p?.title || '').slice(0, 160),
          author: String(p?.user?.login || ''),
          url: String(p?.html_url || ''),
        }));
        return { ok: true, action, repo, prs, note: authNote, summary: prs.length ? prs.map((p: any) => `#${p.number} ${p.title}（${p.author}）`).join('\n') : '当前没有开放的 PR。' };
      }
      if (action === 'file') {
        let content = '';
        if (data && data.encoding === 'base64' && typeof data.content === 'string') {
          content = Buffer.from(data.content, 'base64').toString('utf8');
        } else if (data && typeof data.content === 'string') {
          content = data.content;
        }
        if (!content && data?.type !== 'file') {
          return { ok: false, error: `${filePath} 不是普通文件（可能是目录），请换具体文件路径。`, note: authNote };
        }
        return {
          ok: true,
          action,
          repo,
          path: filePath,
          size: Number(data?.size || content.length),
          content: content.slice(0, 6000),
          truncated: content.length > 6000,
          note: authNote,
          summary: `文件 ${filePath}（${Number(data?.size || content.length)} 字节）内容已读到。`,
        };
      }
      return {
        ok: true,
        action,
        repo,
        fullName: String(data?.full_name || repo),
        description: String(data?.description || ''),
        defaultBranch: String(data?.default_branch || ''),
        stars: Number(data?.stargazers_count || 0),
        forks: Number(data?.forks_count || 0),
        openIssues: Number(data?.open_issues_count || 0),
        updatedAt: String(data?.updated_at || ''),
        url: String(data?.html_url || `https://github.com/${repo}`),
        note: authNote,
        summary: `仓库 ${data?.full_name || repo}：${data?.description || '无简介'}（默认分支 ${data?.default_branch || ''}，星标 ${data?.stargazers_count ?? 0}，最近更新 ${String(data?.updated_at || '').slice(0, 10)}）`,
      };
    } catch (err: any) {
      const msg = String(err?.message || err);
      return {
        ok: false,
        error: /abort|timeout/i.test(msg) ? '查 GitHub 超时了，稍后再试。' : '查 GitHub 没成功（网络不可达或接口异常）。',
        note: authNote,
      };
    }
  },

  workspace_files: async (args, ctx) => {
    const action = String(args.action || '').trim().toLowerCase();
    if (!['list', 'read', 'write', 'delete'].includes(action)) {
      return { ok: false, error: 'action 只能是 list / read / write / delete。' };
    }
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    try {
      if (action === 'list') {
        if (!fs.existsSync(dir)) return { ok: true, action, files: [], summary: '工作区还是空的，没有文件。' };
        const files = fs
          .readdirSync(dir, { withFileTypes: true })
          .filter((d) => d.isFile())
          .map((d) => {
            const resolved = resolveConfinedFilePath(dir, d.name);
            if (!resolved) return null;
            const stat = fs.statSync(resolved.resolvedPath);
            return { name: resolved.safeName, size: stat.size, updatedAt: stat.mtimeMs, downloadUrl: workspaceDownloadUrl(ctx, resolved.safeName) };
          })
          .filter((f): f is NonNullable<typeof f> => Boolean(f))
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 100);
        return { ok: true, action, files, summary: files.length ? files.map((f) => `${f.name}（${f.size} 字节）`).join('、') : '工作区还是空的，没有文件。' };
      }
      const rawName = String(args.name || '').trim();
      if (!rawName) return { ok: false, error: `${action} 需要给出文件名 name。` };
      const target = resolveConfinedFilePath(dir, rawName);
      if (!target) return { ok: false, error: '非法文件名。' };
      if (action === 'read') {
        if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
          return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件。` };
        }
        const stat = fs.statSync(target.resolvedPath);
        if (stat.size > 512 * 1024) return { ok: false, error: '文件太大，没法直接读全文。' };
        const content = fs.readFileSync(target.resolvedPath, 'utf8');
        return { ok: true, action, fileName: target.safeName, size: stat.size, content: content.slice(0, 8000), truncated: content.length > 8000, summary: `已读到 ${target.safeName}（${stat.size} 字节）。` };
      }
      if (action === 'write') {
        const contentStr = String(args.content ?? '');
        if (contentStr.length > 1024 * 1024) return { ok: false, error: '文件内容超过 1 MB 上限。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(target.resolvedPath, contentStr, 'utf8');
        const stat = fs.statSync(target.resolvedPath);
        const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
        ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
        return { ok: true, action, fileName: target.safeName, size: stat.size, downloadUrl, summary: `文件 ${target.safeName} 已写好（${stat.size} 字节）。` };
      }
      // delete：确认门由 agentExecutor 按 requiresConfirmFor 拦截，走到这里即已确认（或语音直调路径，仍只删自己工作区）
      if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
        return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件，没什么可删的。` };
      }
      fs.unlinkSync(target.resolvedPath);
      return { ok: true, action, deleted: target.safeName, summary: `文件 ${target.safeName} 已删除。` };
    } catch {
      return { ok: false, error: '工作区文件操作没成功。' };
    }
  },

  memory_search: async (args, ctx) => {
    const query = String(args.query || '').trim();
    if (!query) return { ok: false, error: '检索需要给出 query。' };
    const limit = Math.max(1, Math.min(12, Math.floor(Number(args.limit) || 6)));
    const modeRaw = String(args.mode || 'keyword').trim().toLowerCase();
    // 语义记忆（第二阶段）：mode=semantic 且开关开时走语义混合召回；开关关时回退关键词并注明
    const wantSemantic = modeRaw === 'semantic';
    const memories = aiMemoryStore.recallMemories(ctx.uid, query, {
      limit,
      includeCorePreferences: true,
      semantic: wantSemantic,
    });
    const semanticApplied = wantSemantic && isSemanticMemoryEnabled();
    return {
      ok: true,
      memories: memories.map((m) => ({ category: m.category, summary: m.summary })),
      count: memories.length,
      ...(wantSemantic
        ? {
            note: semanticApplied
              ? '已按语义混合召回（同义词扩展+重要度/时间加权，过渡实现；真向量接口已预留）。'
              : '语义开关未开启，当前按关键词/FTS5 召回。',
          }
        : {}),
      summary: memories.length
        ? memories.map((m) => `${m.category}: ${m.summary}`).join('\n')
        : '长期记忆里没有匹配的内容。',
    };
  },

  // ---- 工具中心补齐（ONE_AI_TOOLBOX 门控的文字侧工具；审计/校验由 executeVoiceServerTool 统一处理）----

  generate_image_file: async (args, ctx) => {
    const prompt = String(args.prompt || '').trim();
    if (!prompt) return { ok: false, error: '生图需要给出画面描述 prompt。' };
    const aspectRatio: ImageAspectRatio =
      args.aspectRatio === '16:9' || args.aspectRatio === '4:3' || args.aspectRatio === '3:4' || args.aspectRatio === '1:1'
        ? (args.aspectRatio as ImageAspectRatio)
        : '1:1';
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法写入工作区。' };
    let img;
    try {
      img = await generateImageDirect({ prompt, aspectRatio });
    } catch (err: any) {
      return { ok: false, error: String(err?.message || '图片没生成出来。') };
    }
    try {
      const ext = img.mimeType.includes('png') ? 'png' : img.mimeType.includes('webp') ? 'webp' : 'jpg';
      const rawName = String(args.fileName || '').trim();
      const base = rawName ? rawName.replace(/\.[a-zA-Z0-9]+$/, '') : `ONE-AI-image-${Date.now().toString(36)}`;
      const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, `${base}.${ext}`);
      if (!target) return { ok: false, error: '非法文件名。' };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target.resolvedPath, img.buffer);
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
      return {
        ok: true,
        fileName: target.safeName,
        downloadUrl,
        size: img.buffer.length,
        engine: img.engine,
        engineLabelZh: img.engineLabelZh,
        latencyMs: img.latencyMs,
        summary: `图片已生成并存到工作区：${target.safeName}（${img.engineLabelZh}，${Math.round(img.latencyMs / 100) / 10} 秒）。`,
      };
    } catch {
      return { ok: false, error: '图片生成了但没能存进工作区。' };
    }
  },

  set_companion_avatar: async (args, ctx) => {
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const prompt = String(args.prompt || '').trim();
    const srcName = String(args.fileName || '').trim();
    if (!prompt && !srcName) {
      return { ok: false, error: '换形象需要给出画面描述 prompt，或工作区里已有图片的 fileName。' };
    }
    try {
      let savedName = '';
      if (srcName) {
        const src = resolveConfinedFilePath(dir, srcName);
        if (!src || !fs.existsSync(src.resolvedPath) || !fs.statSync(src.resolvedPath).isFile()) {
          return { ok: false, error: `工作区里没有 ${srcName} 这个图片文件。` };
        }
        const extMatch = /\.([a-zA-Z0-9]+)$/.exec(src.safeName);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
        if (!['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
          return { ok: false, error: '新形象得是图片文件（png/jpg/webp）。' };
        }
        const target = resolveConfinedFilePath(dir, `companion-avatar.${ext === 'jpeg' ? 'jpg' : ext}`);
        if (!target) return { ok: false, error: '非法文件名。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.copyFileSync(src.resolvedPath, target.resolvedPath);
        savedName = target.safeName;
      } else {
        const img = await generateImageDirect({ prompt, aspectRatio: '1:1' });
        const ext = img.mimeType.includes('png') ? 'png' : img.mimeType.includes('webp') ? 'webp' : 'jpg';
        const target = resolveConfinedFilePath(dir, `companion-avatar.${ext}`);
        if (!target) return { ok: false, error: '非法文件名。' };
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(target.resolvedPath, img.buffer);
        savedName = target.safeName;
      }
      const entry = store.setCompanionAvatar(ctx.uid, savedName);
      const downloadUrl = workspaceDownloadUrl(ctx, savedName);
      ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: savedName, downloadUrl });
      return {
        ok: true,
        fileName: savedName,
        downloadUrl,
        savedAt: entry?.updatedAt || '',
        note: '新形象图已生成并存档。页面显示还没接入新形象存档，伙伴暂时仍用原来的动画帧图；接入后会换上这张图。',
        summary: `伙伴新形象已生成并存档：${savedName}（页面显示接入后换上，暂时仍用原形象）。`,
      };
    } catch (err: any) {
      return { ok: false, error: String(err?.message || '新形象没能生成。') };
    }
  },

  set_reminder: async (args, ctx) => {
    const title = String(args.title || '').trim();
    const startISO = String(args.startISO || '').trim();
    if (!title) return { ok: false, error: '提醒需要给出标题 title。' };
    const start = new Date(startISO);
    if (!startISO || Number.isNaN(start.getTime())) {
      return { ok: false, error: '开始时间 startISO 格式不对，要 ISO 格式（例如 2026-11-29T09:00:00+03:00）。' };
    }
    let end = new Date(start.getTime() + 60 * 60 * 1000);
    const endISO = String(args.endISO || '').trim();
    if (endISO) {
      const parsedEnd = new Date(endISO);
      if (Number.isNaN(parsedEnd.getTime())) return { ok: false, error: '结束时间 endISO 格式不对，要 ISO 格式。' };
      end = parsedEnd;
    }
    if (end.getTime() <= start.getTime()) end = new Date(start.getTime() + 60 * 60 * 1000);
    const note = String(args.note || '').trim().slice(0, 500);
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法写入工作区。' };
    const fmtUtc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
    const uid = `one-ai-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}@one-ai`;
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ONE AI//Reminder//ZH',
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${fmtUtc(new Date())}`,
      `DTSTART:${fmtUtc(start)}`,
      `DTEND:${fmtUtc(end)}`,
      `SUMMARY:${esc(title.slice(0, 120))}`,
      note ? `DESCRIPTION:${esc(note)}` : '',
      'END:VEVENT',
      'END:VCALENDAR',
    ].filter(Boolean).join('\r\n');
    try {
      const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
      const target = resolveConfinedFilePath(dir, `reminder-${Date.now().toString(36)}.ics`);
      if (!target) return { ok: false, error: '非法文件名。' };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(target.resolvedPath, ics, 'utf8');
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      ctx.sendToClient({ type: 'tool_activity', activity: 'create_file', status: 'done', fileName: target.safeName, downloadUrl });
      return {
        ok: true,
        fileName: target.safeName,
        downloadUrl,
        title,
        startISO: start.toISOString(),
        endISO: end.toISOString(),
        note: '日历文件已生成，点下载链接打开就能加进手机日历；提醒靠手机日历响，站内不做定时推送。',
        summary: `提醒「${title}」的日历文件已生成（${start.toISOString()}），点开下载链接加进手机日历即可。`,
      };
    } catch {
      return { ok: false, error: '提醒文件没能生成。' };
    }
  },

  download_file: async (args, ctx) => {
    const rawName = String(args.name || '').trim();
    if (!rawName) return { ok: false, error: '下载需要给出文件名 name。' };
    const scopeId = resolveWorkspaceScopeId(ctx);
    if (!scopeId) return { ok: false, error: '当前会话暂无法访问工作区。' };
    const dir = path.resolve(process.cwd(), 'data', 'ai-files', scopeId);
    const target = resolveConfinedFilePath(dir, rawName);
    if (!target) return { ok: false, error: '非法文件名。' };
    try {
      if (!fs.existsSync(target.resolvedPath) || !fs.statSync(target.resolvedPath).isFile()) {
        return { ok: false, error: `工作区里没有 ${target.safeName} 这个文件。` };
      }
      const stat = fs.statSync(target.resolvedPath);
      const downloadUrl = workspaceDownloadUrl(ctx, target.safeName);
      return {
        ok: true,
        fileName: target.safeName,
        size: stat.size,
        downloadUrl,
        summary: `文件 ${target.safeName}（${stat.size} 字节）可以下载了。`,
      };
    } catch {
      return { ok: false, error: '文件下载链接没能生成。' };
    }
  },
};

function summarizeArgsForAudit(args: Record<string, unknown>): string {
  try {
    const text = JSON.stringify(args, (k, v) =>
      /pass|secret|token|api[_-]?key|credential/i.test(k) ? '***' : v
    );
    return text
      .replace(/"(password|passwd|pwd)"\s*:\s*"[^"]*"/gi, '"$1":"***"')
      .replace(/\\"(password|passwd|pwd)\\"\s*:\s*\\"[^\\]*\\"/gi, '\\"$1\\":\\"***\\"')
      .slice(0, 500);
  } catch {
    return '';
  }
}

function writeAudit(entry: {
  toolName: string;
  args: Record<string, unknown>;
  ok: boolean;
  errorCode?: string | null;
  durationMs: number;
  ctx: VoiceToolContext;
}) {
  try {
    oneAiDb.insertToolAudit({
      id: `ta_${Date.now().toString(36)}_${randomBytes(5).toString('hex')}`,
      taskId: entry.ctx.taskId || null,
      sessionId: entry.ctx.sessionId || null,
      userId: entry.ctx.uid || null,
      toolName: entry.toolName,
      argsSummary: summarizeArgsForAudit(entry.args),
      ok: entry.ok,
      errorCode: entry.errorCode ?? null,
      durationMs: entry.durationMs,
      stepIndex: typeof entry.ctx.stepIndex === 'number' ? entry.ctx.stepIndex : null,
      createdAt: new Date().toISOString(),
    });
  } catch {
    // 审计只写不读，写失败绝不影响工具执行
  }
}

/**
 * 执行一个语音服务端工具。返回 null 表示该工具不是服务端工具（调用方走客户端下发）。
 * 参数校验只记录（写入审计 error_code 前缀 invalid_args:），不拦截，保持旧链路行为。
 */
export async function executeVoiceServerTool(
  name: string,
  args: Record<string, unknown>,
  ctx: VoiceToolContext
): Promise<Record<string, unknown> | null> {
  const handler = handlers[name];
  if (!handler) return null;
  const startedAt = Date.now();
  const validation = validateToolArgs(getToolDef(name), args);
  let response: Record<string, unknown>;
  try {
    response = await handler(args, ctx);
  } catch {
    response = { ok: false, error: 'Tool execution failed.' };
  }
  const ok = response.ok === true;
  writeAudit({
    toolName: name,
    args,
    ok,
    errorCode: ok
      ? validation.ok
        ? null
        : `invalid_args:${validation.errors.join(',')}`
      : validation.ok
        ? 'tool_failed'
        : `invalid_args:${validation.errors.join(',')}`,
    durationMs: Date.now() - startedAt,
    ctx,
  });
  return response;
}
