// 夫妻定制款互相感知 + 互叫 + 互动分享：固定账号 00001（用户本人）与 00002（妻子）
// 客户端定时上报当前在网站里做什么；对方的 AI 通过工具查询。
// 传话通道：一方伙伴把「叫人/分享书/分享歌/分享页面/留言」存成待送达消息，
// 对方客户端轮询（或随 presence 上报）取走，对方伙伴出声询问是否接受。
// 只保留最近一次状态与待送达队列（内存），不落盘、不记录历史轨迹。

export const FIXED_MEMBER_1 = '00001';
export const FIXED_MEMBER_2 = '00002';

type PresenceEntry = {
  activity: string;
  detail: string;
  updatedAt: number;
};

const presenceMap = new Map<string, PresenceEntry>();

export function isFixedMember(memberNumber: unknown): boolean {
  const n = String(memberNumber || '').trim();
  return n === FIXED_MEMBER_1 || n === FIXED_MEMBER_2;
}

export function partnerOf(memberNumber: unknown): string | null {
  const n = String(memberNumber || '').trim();
  if (n === FIXED_MEMBER_1) return FIXED_MEMBER_2;
  if (n === FIXED_MEMBER_2) return FIXED_MEMBER_1;
  return null;
}

export function partnerLabelFor(memberNumber: unknown): string {
  // 00001 问的是老婆；00002 问的是老公。
  return String(memberNumber || '').trim() === FIXED_MEMBER_1 ? '老婆' : '老公';
}

export function reportPresence(memberNumber: unknown, activity: unknown, detail?: unknown): boolean {
  if (!isFixedMember(memberNumber)) return false;
  const n = String(memberNumber).trim();
  const act = typeof activity === 'string' ? activity.trim().slice(0, 80) : '';
  const det = typeof detail === 'string' ? detail.trim().slice(0, 120) : '';
  if (!act && !det) return false;
  presenceMap.set(n, { activity: act, detail: det, updatedAt: Date.now() });
  return true;
}

function agoText(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  if (sec < 90) return '刚刚';
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}分钟前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}小时前`;
  return `${Math.floor(hour / 24)}天前`;
}

export function isPartnerOnline(memberNumber: unknown): boolean {
  const partner = partnerOf(memberNumber);
  if (!partner) return false;
  const entry = presenceMap.get(partner);
  return Boolean(entry && Date.now() - entry.updatedAt < 90_000);
}

// ── 夫妻互叫 + 互动分享传话通道 ─────────────────────────────────────────────

export type PartnerDeliveryKind =
  | 'call'
  | 'book'
  | 'song'
  | 'page'
  | 'message'
  | 'share-result'
  | 'chat-invite'
  | 'chat-accept'
  | 'chat-decline'
  | 'chat-msg'
  | 'chat-end'
  | 'voice-offer'
  | 'voice-answer'
  | 'voice-end';

// 夫妻聊天会话状态：邀请→同意→双方直接聊天→任一方结束
const coupleChatSession = { active: false, invitedBy: '', startedAt: 0 };

export function getCoupleChatSession(): { active: boolean; invitedBy: string; startedAt: number } {
  return { ...coupleChatSession };
}

export type PartnerDelivery = {
  id: string;
  from: string;
  kind: PartnerDeliveryKind;
  // call/message 的出声文本；share-result 的结果说明
  text?: string;
  // voice-offer/voice-answer 的 WebRTC SDP（JSON 字符串）
  signal?: string;
  bookId?: string;
  bookTitle?: string;
  songTitle?: string;
  songArtist?: string;
  tab?: string;
  accepted?: boolean;
  createdAt: number;
};

const pendingDeliveries = new Map<string, PartnerDelivery[]>();
let deliverySeq = 0;

function deliveryTtlMs(kind: PartnerDeliveryKind): number {
  // 叫人/聊天邀请要趁热；分享类可以等对方上线再送达
  if (kind.startsWith('voice-')) return 90_000;
  if (kind === 'call' || kind === 'share-result' || kind.startsWith('chat-')) return 3 * 60_000;
  return 30 * 60_000;
}

function cleanStr(v: unknown, max: number): string | undefined {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, max);
  return s || undefined;
}

export function sendPartnerDelivery(
  fromMember: unknown,
  input: {
    kind?: unknown;
    text?: unknown;
    signal?: unknown;
    bookId?: unknown;
    bookTitle?: unknown;
    songTitle?: unknown;
    songArtist?: unknown;
    tab?: unknown;
    accepted?: unknown;
  }
): { ok: boolean; partnerOnline: boolean; partnerLabel: string; status: string } {
  const from = String(fromMember || '').trim();
  const partner = partnerOf(from);
  const label = partnerLabelFor(from);
  if (!partner) {
    return { ok: false, partnerOnline: false, partnerLabel: label, status: '只有两个定制款账号之间才能互叫和分享。' };
  }
  const kindRaw = String(input?.kind || '').trim();
  const kind: PartnerDeliveryKind =
    kindRaw === 'book' ||
    kindRaw === 'song' ||
    kindRaw === 'page' ||
    kindRaw === 'message' ||
    kindRaw === 'share-result' ||
    kindRaw === 'chat-invite' ||
    kindRaw === 'chat-accept' ||
    kindRaw === 'chat-decline' ||
    kindRaw === 'chat-msg' ||
    kindRaw === 'chat-end' ||
    kindRaw === 'voice-offer' ||
    kindRaw === 'voice-answer' ||
    kindRaw === 'voice-end'
      ? kindRaw
      : 'call';
  const senderLabel = from === FIXED_MEMBER_1 ? '老公' : '老婆';

  // 夫妻聊天会话状态流转
  if (kind === 'chat-invite') {
    coupleChatSession.invitedBy = from;
  } else if (kind === 'chat-accept') {
    coupleChatSession.active = true;
    coupleChatSession.startedAt = Date.now();
  } else if (kind === 'chat-decline') {
    coupleChatSession.invitedBy = '';
  } else if (kind === 'chat-end') {
    coupleChatSession.active = false;
    coupleChatSession.invitedBy = '';
  } else if (kind === 'chat-msg' && !coupleChatSession.active) {
    return { ok: false, partnerOnline: isPartnerOnline(from), partnerLabel: label, status: '聊天已经结束啦，想聊的话重新邀请一下吧。' };
  }

  const delivery: PartnerDelivery = {
    id: `pd_${Date.now().toString(36)}_${(deliverySeq += 1)}`,
    from,
    kind,
    text:
      cleanStr(input?.text, kind === 'chat-msg' ? 500 : 200) ||
      (kind === 'call'
        ? `你${senderLabel}在找你`
        : kind === 'chat-invite'
          ? `你${senderLabel}想跟你聊天，你想聊吗？`
          : kind === 'chat-accept'
            ? '好，聊天开始啦'
            : kind === 'chat-decline'
              ? '现在不方便，先不聊啦'
              : kind === 'chat-end'
                ? '聊天结束啦'
                : kind === 'voice-offer'
                  ? `你${senderLabel}想跟你语音聊天`
                  : undefined),
    signal: cleanStr(input?.signal, 12000),
    bookId: cleanStr(input?.bookId, 120),
    bookTitle: cleanStr(input?.bookTitle, 120),
    songTitle: cleanStr(input?.songTitle, 120),
    songArtist: cleanStr(input?.songArtist, 80),
    tab: cleanStr(input?.tab, 40),
    accepted: typeof input?.accepted === 'boolean' ? input.accepted : undefined,
    createdAt: Date.now(),
  };
  const queue = pendingDeliveries.get(partner) || [];
  queue.push(delivery);
  pendingDeliveries.set(partner, queue.slice(-20));
  const online = isPartnerOnline(from);
  const what =
    kind === 'call'
      ? `已经帮你叫${label}啦`
      : kind === 'book'
        ? `已经把《${delivery.bookTitle || '这本书'}》分享给${label}啦`
        : kind === 'song'
          ? `已经把歌分享给${label}啦`
          : kind === 'page'
            ? `已经把这个页面分享给${label}啦`
            : kind === 'message'
              ? `已经帮你把话带给${label}啦`
              : kind === 'chat-invite'
                ? `已经邀请${label}聊天啦`
                : kind === 'chat-accept'
                  ? '聊天开始啦，你们直接聊吧'
                  : kind === 'chat-decline'
                    ? '已经回绝啦'
                    : kind === 'chat-msg'
                      ? '发过去啦'
                      : kind === 'chat-end'
                        ? '聊天结束啦'
                        : '已经传过去啦';
  return {
    ok: true,
    partnerOnline: online,
    partnerLabel: label,
    status: online ? `${what}，${label}那边马上就能收到。` : `${what}，${label}现在不在线，等她/他上线我就告诉她/他。`,
  };
}

export function takePartnerDeliveries(memberNumber: unknown): PartnerDelivery[] {
  const n = String(memberNumber || '').trim();
  if (!isFixedMember(n)) return [];
  const queue = pendingDeliveries.get(n) || [];
  pendingDeliveries.delete(n);
  const now = Date.now();
  return queue.filter((d) => now - d.createdAt < deliveryTtlMs(d.kind));
}

// ── 文字聊天意图识别（服务端确定性判断，只对 00001/00002） ───────────────────

type PageCtxLike = {
  currentTab?: string;
  headings?: string[];
  music?: { title?: string; artist?: string };
};

export type PartnerShareIntent = {
  kind: PartnerDeliveryKind;
  text?: string;
  bookTitle?: string;
  songTitle?: string;
  songArtist?: string;
  tab?: string;
  // 识别到意图但缺信息时直接回给用户的话（不发送）
  needInfoReply?: string;
};

export function detectPartnerShareIntent(
  prompt: unknown,
  memberNumber: unknown,
  pageContext?: PageCtxLike | string | null
): PartnerShareIntent | null {
  if (!isFixedMember(memberNumber)) return null;
  const text = String(prompt || '').trim();
  if (!text || text.length > 300) return null;
  const label = partnerLabelFor(memberNumber);
  const ctx: PageCtxLike = pageContext && typeof pageContext === 'object' ? pageContext : {};
  const quoted = text.match(/《([^》]{1,80})》/)?.[1]?.trim();

  // 夫妻聊天邀请：我想跟我老婆聊天 / 想和老公聊聊
  if (/(想|要)(跟|和)?(我)?(老婆|老公)(聊|聊天|聊聊|说说话)/.test(text) || /(跟|和)(我)?(老婆|老公)聊天/.test(text)) {
    return { kind: 'chat-invite' };
  }

  // 留言：告诉我老婆说…… / 跟我老公说……
  const msgMatch = text.match(/(?:告诉|跟|和|对)(?:我)?(?:老婆|老公)(?:说|讲)[:：]?\s*(.{1,120})/);
  if (msgMatch && msgMatch[1].trim()) {
    return { kind: 'message', text: msgMatch[1].trim() };
  }

  const shareVerb = /(分享|发给|送给|传给|转发给)/.test(text);
  const toPartner = /(老婆|老公)/.test(text);

  // 分享书（带《书名》也算，如「把《活着》分享给我老公」）
  if (shareVerb && toPartner && (/书|这本|那本/.test(text) || (quoted && !/(歌|音乐|这首|曲子)/.test(text)))) {
    const bookTitle = quoted || (ctx.currentTab === 'library' ? ctx.headings?.[0] : undefined);
    if (!bookTitle) {
      return { kind: 'book', needInfoReply: `好呀，你想把哪本书分享给${label}？告诉我书名，或者打开那本书再跟我说一声。` };
    }
    return { kind: 'book', bookTitle };
  }

  // 分享歌
  if (shareVerb && toPartner && /(歌|音乐|这首|曲子)/.test(text)) {
    const songTitle = quoted || ctx.music?.title;
    if (!songTitle) {
      return { kind: 'song', needInfoReply: `好呀，你想把哪首歌分享给${label}？先放起来，或者告诉我歌名。` };
    }
    return { kind: 'song', songTitle, songArtist: ctx.music?.artist };
  }

  // 分享当前页面
  if (shareVerb && toPartner && /(页面|这页|当前页|这里)/.test(text)) {
    return { kind: 'page', tab: ctx.currentTab || 'globe' };
  }

  // 互叫：帮我叫一下我老婆 / 喊一声我老公
  if (/(叫|喊)(一下|一声|下)?[^，。！？]{0,6}(老婆|老公)/.test(text) || /帮我(叫|喊)/.test(text)) {
    return { kind: 'call' };
  }

  return null;
}

export function getPartnerPresence(memberNumber: unknown): {
  ok: boolean;
  partnerLabel: string;
  status: string;
  online: boolean;
} {
  const partner = partnerOf(memberNumber);
  const label = partnerLabelFor(memberNumber);
  if (!partner) {
    return { ok: false, partnerLabel: label, status: '只有两个定制款账号之间才能互相查看。', online: false };
  }
  const entry = presenceMap.get(partner);
  if (!entry) {
    return {
      ok: true,
      partnerLabel: label,
      status: `还没记录到${label}在网站上的活动，可能还没打开过网站。`,
      online: false,
    };
  }
  const age = Date.now() - entry.updatedAt;
  const what = entry.detail || entry.activity || '在网站里';
  if (age < 90_000) {
    return { ok: true, partnerLabel: label, status: `${label}现在就在网站里：${what}。`, online: true };
  }
  if (age < 30 * 60_000) {
    return {
      ok: true,
      partnerLabel: label,
      status: `${label}${agoText(age)}还在网站里：${what}，现在可能刚离开一会儿。`,
      online: false,
    };
  }
  return {
    ok: true,
    partnerLabel: label,
    status: `${label}现在不在网站上，上次在线是${agoText(age)}，当时${what}。`,
    online: false,
  };
}
