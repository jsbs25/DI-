/**
 * ONE 自主智能体执行核心 · 里程碑① 工具执行器（ToolExecutor）
 *
 * 语音侧 9 个服务端工具的 handler 从 aiLiveWs.ts 大分支原样迁移到这里，
 * 逻辑与回包形状与迁移前逐字一致；执行器统一做参数校验（记录不拦截，
 * 保持旧链路行为）、计时与 ai_tool_audit 审计写入（只写，失败不影响执行）。
 * 客户端工具仍由 aiLiveWs 下发 tool_call 事件，本执行器不接管。
 */
import { randomBytes } from 'node:crypto';
import { aiMemoryStore } from './memoryStore.ts';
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

export interface VoiceToolContext {
  memberNumber?: string;
  uid: string;
  lang: string;
  authUserId?: string;
  urlProfileKey: string;
  sessionId?: string;
  sendToClient: (payload: Record<string, unknown>) => void;
}

type VoiceToolHandler = (
  args: Record<string, unknown>,
  ctx: VoiceToolContext
) => Promise<Record<string, unknown>>;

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
    ctx.sendToClient({
      type: 'emotion',
      emotion: typeof args.emotion === 'string' ? args.emotion : 'calm',
      intensity: typeof args.intensity === 'number' ? args.intensity : 0.75,
      reason: typeof args.reason === 'string' ? args.reason : '',
    });
    return { ok: true, applied: true };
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
    return {
      ok: true,
      memories: memories.map((m) => ({ category: m.category, summary: m.summary })),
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
          const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36';
          const cookieHeader = () => [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
          const saveCookies = (res: Response) => {
            const sc = (res.headers as any).getSetCookie?.() || [];
            for (const c of sc) {
              const pair = String(c).split(';')[0];
              const eq = pair.indexOf('=');
              if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
            }
          };
          let currentUrl = '';
          let currentHtml = '';
          const log: string[] = [];
          for (const step of stepsArr.slice(0, 6)) {
            if (step.action === 'open' && typeof step.url === 'string') {
              const safeOpenUrl = (await assertSafePublicUrl(step.url)).toString();
              currentUrl = safeOpenUrl;
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: currentUrl });
              const { response: r, finalUrl } = await safePublicFetch(currentUrl, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
              saveCookies(r);
              currentUrl = finalUrl;
              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
              log.push(`打开 ${currentUrl}（${r.status}）`);
            } else if (step.action === 'click_link') {
              const want = String(step.text || '').trim();
              const linkRe = /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
              let found = '';
              let m: RegExpExecArray | null;
              while ((m = linkRe.exec(currentHtml)) !== null) {
                const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
                if (label && want && label.includes(want)) { found = m[1]; break; }
              }
              if (!found) { log.push(`没找到「${want}」这个链接`); continue; }
              const nextUrl = (await assertSafePublicUrl(new URL(found, currentUrl).toString())).toString();
              currentUrl = nextUrl;
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: currentUrl, title: `点进「${want}」` });
              const { response: r, finalUrl } = await safePublicFetch(currentUrl, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
              saveCookies(r);
              currentUrl = finalUrl;
              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
              log.push(`点进「${want}」→ ${currentUrl}（${r.status}）`);
            } else if (step.action === 'submit_form') {
              const formMatch = currentHtml.match(/<form[^>]*>/i);
              if (!formMatch) { log.push('当前页面没有表单'); continue; }
              const formTag = formMatch[0];
              const actionAttr = (formTag.match(/action=["']([^"']*)["']/i)?.[1] || '').trim();
              const method = ((formTag.match(/method=["']([^"']*)["']/i)?.[1] || 'get').toLowerCase() === 'post') ? 'POST' : 'GET';
              const submitUrl = (await assertSafePublicUrl(new URL(actionAttr || currentUrl, currentUrl).toString())).toString();
              const params = new URLSearchParams();
              for (const [k, v] of Object.entries(step.fields || {})) params.set(k, String(v));
              ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: submitUrl, title: '正在提交' });
              const { response: r, finalUrl } = method === 'POST'
                ? await safePublicFetch(submitUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': ua, Referer: currentUrl, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, body: params.toString(), timeoutMs: 10000 })
                : await safePublicFetch(`${submitUrl}${submitUrl.includes('?') ? '&' : '?'}${params.toString()}`, { headers: { 'User-Agent': ua, ...(jar.size ? { Cookie: cookieHeader() } : {}) }, timeoutMs: 10000 });
              saveCookies(r);
              currentUrl = finalUrl;
              currentHtml = (await readResponseBufferWithLimit(r, 2 * 1024 * 1024)).toString('utf8');
              log.push(`提交到 ${submitUrl}（${r.status}）`);
            }
          }
          const finalText = currentHtml.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
          return { stepsDone: log, finalUrl: currentUrl, resultText: finalText };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 25000)),
      ]);
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '干完了', results: [] });
      return agentResult ? { ...agentResult, ok: true } : { ok: false, error: '干活超时了。' };
    } catch {
      return { ok: false, error: '这个网站没能操作成功，可能需要验证码或更复杂的登录。' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
    }
  },

  web_submit: async (args, ctx) => {
    const targetUrl = String(args.url || '').trim();
    let fieldsObj: Record<string, string> = {};
    try { fieldsObj = JSON.parse(String(args.fields || '{}')); } catch {}
    ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'start', step: 'search', query: targetUrl, url: targetUrl });
    try {
      const result = await Promise.race([
        (async () => {
          const safeTarget = (await assertSafePublicUrl(targetUrl)).toString();
          const { response: pageRes, finalUrl: resolvedPageUrl } = await safePublicFetch(safeTarget, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/134.0 Safari/537.36' }, timeoutMs: 8000 });
          const html = (await readResponseBufferWithLimit(pageRes, 2 * 1024 * 1024)).toString('utf8');
          const formMatch = html.match(/<form[^>]*>/i);
          if (!formMatch) return { ok: false, error: '这个页面上没找到可以提交的表单。' };
          const formTag = formMatch[0];
          const actionAttr = (formTag.match(/action=["']([^"']*)["']/i)?.[1] || '').trim();
          const method = ((formTag.match(/method=["']([^"']*)["']/i)?.[1] || 'get').toLowerCase() === 'post') ? 'POST' : 'GET';
          const submitUrl = (await assertSafePublicUrl(new URL(actionAttr || resolvedPageUrl, resolvedPageUrl).toString())).toString();
          const params = new URLSearchParams();
          for (const [k, v] of Object.entries(fieldsObj)) params.set(k, String(v));
          ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'open', url: submitUrl, title: '正在提交表单' });
          const { response: submitRes } = method === 'POST'
            ? await safePublicFetch(submitUrl, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0' }, body: params.toString(), timeoutMs: 8000 })
            : await safePublicFetch(`${submitUrl}${submitUrl.includes('?') ? '&' : '?'}${params.toString()}`, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeoutMs: 8000 });
          const outText = (await readResponseBufferWithLimit(submitRes, 2 * 1024 * 1024)).toString('utf8').replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1200);
          return { ok: submitRes.ok, status: submitRes.status, resultText: outText, submittedTo: submitUrl };
        })(),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 12000)),
      ]);
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read', title: '提交完成', results: [{ title: targetUrl, url: targetUrl }] });
      return result ? { ...result, ok: true } : { ok: false, error: '提交超时了。' };
    } catch {
      return { ok: false, error: '提交失败，这个网站可能需要登录。' };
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
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 9000)),
      ]);
      if (research) {
        ctx.sendToClient({
          type: 'tool_activity', activity: 'web_research', status: 'step', step: 'read',
          title: research.pageTitle || '', results: research.results.map((r: any) => ({ title: r.title, url: r.url })),
        });
      }
      return research
        ? { ok: true, ...research }
        : { ok: false, error: 'Web research timed out; answer from general knowledge and say you could not verify online.' };
    } catch {
      return { ok: false, error: 'Web research failed; answer from general knowledge and say you could not verify online.' };
    } finally {
      ctx.sendToClient({ type: 'tool_activity', activity: 'web_research', status: 'done' });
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
      sessionId: entry.ctx.sessionId || null,
      userId: entry.ctx.uid || null,
      toolName: entry.toolName,
      argsSummary: summarizeArgsForAudit(entry.args),
      ok: entry.ok,
      errorCode: entry.errorCode ?? null,
      durationMs: entry.durationMs,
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
