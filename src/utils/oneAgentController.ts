import type { Language } from '../types/index.ts';
import type { MusicPlayerApi } from '../music/PlayerContext.tsx';
import { solvePrecisionQuery } from './precisionSolver.ts';
import {
  clickVisibleElementByLabel,
  fillVisibleInputByLabel,
  scrollActiveSurface,
  type LivePageContextSummary,
} from './pageContextEngine.ts';
import { uiStateManager } from '../agent/uiStateManager.ts';
import {
  generateFreePoolImage,
  requestInstantSpokenRescue,
  speakSpiritReply,
} from '../agent/agentClient.ts';
import { emitLiveAction, liveActionLabelForTool } from '../components/ai/liveAction.ts';

export interface VenusAgentAction {
  seq: number;
  kind: 'crawl_and_play';
  query?: string;
}

export interface SaturnAgentAction {
  seq: number;
  query: string;
  platform?: 'all' | 'bilibili' | 'youtube';
  autoPlayRandom?: boolean;
}

export interface LibraryAgentAction {
  seq: number;
  query: string;
  autoOpen?: boolean;
}

export type OneAgentAction =
  | {
      type: 'play_music';
      query?: string;
      crawl?: boolean;
      control?: 'next' | 'prev' | 'pause' | 'stop' | 'resume';
      reply: string;
    }
  | {
      type: 'watch_documentary';
      query: string;
      platform?: 'all' | 'bilibili' | 'youtube';
      randomPick?: boolean;
      reply: string;
    }
  | {
      type: 'open_book';
      query: string;
      reply: string;
    }
  | { type: 'navigate_tab'; tab: string; reply: string }
  | { type: 'search_movies'; query: string; reply: string }
  | { type: 'browser_search'; query: string; reply: string }
  | { type: 'close_browser'; reply: string }
  | { type: 'fly_to'; lat: number; lng: number; place: string; reply: string }
  | { type: 'set_theme'; theme: 'dark' | 'light'; reply: string }
  | { type: 'set_language'; lang: Language; reply: string }
  | { type: 'none' };

export interface WebsiteControlHandlers {
  lang: Language;
  theme: 'light' | 'dark';
  player: MusicPlayerApi | null;
  getPageContext: () => LivePageContextSummary;
  onNavigateTab?: (tab: string) => void;
  onFlyTo?: (lat: number, lng: number) => void;
  onExploreUniverse?: () => void;
  onOpenAIHub?: () => void;
  onPlayMusicAction?: (opts: { query?: string; crawl?: boolean }) => void;
  onOpenBookAction?: (opts: { query: string }) => void;
  onWatchDocumentaryAction?: (opts: {
    query: string;
    platform?: 'all' | 'bilibili' | 'youtube';
    randomPick?: boolean;
  }) => void;
  onBrowserSearchAction?: (query: string) => void;
  onGlobalSearchAction?: (query: string) => void;
  onSetTheme?: (theme: 'dark' | 'light') => void;
  onSetLang?: (lang: Language) => void;
  onSetImmersive?: (v: boolean) => void;
  onOpenCommandPalette?: () => void;
  onReplayIntro?: () => void;
  onCreatePost?: (postData: { content: string; category: string }) => Promise<void> | void;
  onCreateArticle?: (articleData: { title: string; content: string; category: string }) => Promise<void> | void;
  onFilterCountry?: (countryCode: string | null) => void;
  onToggleJoinCommunity?: (commId: string) => void;
  onOpenBook?: (bookId: string) => void;
  onOpenKnowledge?: (nodeId: string) => void;
  onOpenProfile?: () => void;
  onOpenAuth?: () => void;
  onOpenSecurity?: () => void;
  onToggleLocationPrivacy?: () => void;
  onOpenMessages?: (conversationId?: string) => void;
  onOpenCalls?: () => void;
  onQuickCall?: (kind: 'audio' | 'video', target: { targetUserId?: string; conversationId?: string }) => void;
}

export interface ExecutedToolFeedback {
  ok: boolean;
  summary: string;
  response: Record<string, unknown>;
  movies?: import('../types/index.ts').MovieCardItem[];
  /** generate_image 真生成成功时的图片地址，调用方必须把图渲染进当前聊天界面后才可回执 imageDisplayedInChat */
  imageUrl?: string;
}

const RANDOM_DOCUMENTARY_TOPICS = [
  '宇宙 天文 纪录片 4K',
  '地球 自然 纪录片',
  '深海 探索 纪录片',
  '人类 文明 历史 纪录片',
  '太空 空间站 纪录片',
];

const PLACE_COORDS: Array<{ names: string[]; lat: number; lng: number; zh: string; en: string }> = [
  { names: ['北京', 'beijing'], lat: 39.9042, lng: 116.4074, zh: '北京', en: 'Beijing' },
  { names: ['上海', 'shanghai'], lat: 31.2304, lng: 121.4737, zh: '上海', en: 'Shanghai' },
  { names: ['深圳', 'shenzhen'], lat: 22.5431, lng: 114.0579, zh: '深圳', en: 'Shenzhen' },
  { names: ['香港', 'hong kong'], lat: 22.3193, lng: 114.1694, zh: '香港', en: 'Hong Kong' },
  { names: ['东京', 'tokyo'], lat: 35.6762, lng: 139.6503, zh: '东京', en: 'Tokyo' },
  { names: ['巴黎', 'paris'], lat: 48.8566, lng: 2.3522, zh: '巴黎', en: 'Paris' },
  { names: ['伦敦', 'london'], lat: 51.5074, lng: -0.1278, zh: '伦敦', en: 'London' },
  { names: ['纽约', 'new york'], lat: 40.7128, lng: -74.006, zh: '纽约', en: 'New York' },
  { names: ['开罗', 'cairo'], lat: 30.0444, lng: 31.2357, zh: '开罗', en: 'Cairo' },
  { names: ['麦加', 'mecca', 'makkah'], lat: 21.4225, lng: 39.8262, zh: '麦加', en: 'Mecca' },
  { names: ['迪拜', 'dubai'], lat: 25.2048, lng: 55.2708, zh: '迪拜', en: 'Dubai' },
  { names: ['新加坡', 'singapore'], lat: 1.3521, lng: 103.8198, zh: '新加坡', en: 'Singapore' },
  { names: ['悉尼', 'sydney'], lat: -33.8688, lng: 151.2093, zh: '悉尼', en: 'Sydney' },
  { names: ['冰岛', 'iceland'], lat: 64.9631, lng: -19.0208, zh: '冰岛', en: 'Iceland' },
  { names: ['瑞士', 'switzerland'], lat: 46.8182, lng: 8.2275, zh: '瑞士', en: 'Switzerland' },
];

const SPACE_LABELS: Record<string, { zh: string; en: string }> = {
  globe: { zh: '庭院主页', en: 'Home' },
  feed: { zh: '发现动态', en: 'Discover Feed' },
  chat: { zh: '信息与通话', en: 'Messages & Calls' },
  venus: { zh: '音乐空间', en: 'Music Space' },
  'arabic-learning': { zh: '语言学习中心', en: 'Language Center' },
  universe: { zh: '3D 宇宙引擎', en: 'Universe Engine' },
  saturn: { zh: '星环影院', en: 'Saturn Cinema' },
  video: { zh: '影视视频中心', en: 'Video Center' },
  library: { zh: '书库', en: 'Library' },
  browser: { zh: '空间浏览器', en: 'Web Browser' },
  knowledge: { zh: '全域知识图谱', en: 'Knowledge Universe' },
  creator: { zh: '创作中心', en: 'Creator Studio' },
  community: { zh: '数字社区', en: 'Communities' },
  moon: { zh: '天文观测台', en: 'Observatory' },
  mercury: { zh: '全网索引', en: 'Mercury Search' },
  crawler: { zh: '采集网络中枢', en: 'Crawler Hub' },
  network: { zh: 'ONE 网络中心', en: 'Network Center' },
  aihub: { zh: 'ONE AI', en: 'AI Hub' },
  academy: { zh: '月球学院', en: 'Moon Academy' },
  game: { zh: '火星游戏中心', en: 'Game Center' },
  brand: { zh: '品牌视觉系统', en: 'Brand System' },
};

export function extractInlineAgentDirective(raw: string): {
  action: OneAgentAction | null;
  cleanText: string;
} {
  let parsedAction: OneAgentAction | null = null;
  const cleanText = raw
    .replace(/\[\[ACTION:([\s\S]*?)\]\]/g, (_all, jsonStr: string) => {
      try {
        const obj = JSON.parse(jsonStr);
        if (obj && typeof obj.type === 'string' && obj.type !== 'none') {
          parsedAction = obj as OneAgentAction;
        }
      } catch {}
      return '';
    })
    .trim();
  return { action: parsedAction, cleanText };
}

// ── 小浏览器/YouTube 操控：中文时间与倍速解析（用户一句话操控） ──
const CN_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};

export function parseChineseNumber(raw: string): number | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  let total = 0;
  let current = 0;
  let seen = false;
  for (const ch of s) {
    if (ch in CN_DIGITS) {
      current = CN_DIGITS[ch];
      seen = true;
    } else if (ch === '十') {
      total += (current || 1) * 10;
      current = 0;
      seen = true;
    } else if (ch === '百') {
      total += (current || 1) * 100;
      current = 0;
      seen = true;
    } else if (ch === '千') {
      total += (current || 1) * 1000;
      current = 0;
      seen = true;
    } else if (ch === '万') {
      total = (total + current) * 10000;
      current = 0;
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + current : null;
}

/** 解析「二十分钟」「1分30秒」「20秒」「2:30」「90」为秒数；解析不了返回 null */
export function parseTimeToSeconds(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.floor(raw));
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const colon = s.match(/^(\d+):([0-5]?\d)$/);
  if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
  const hourM = s.match(/([0-9一二两三四五六七八九十百千]+)\s*(?:小时|个小时)/);
  const minM = s.match(/([0-9一二两三四五六七八九十百千]+)\s*(?:分钟|分)/);
  const secM = s.match(/([0-9一二两三四五六七八九十百千]+)\s*(?:秒钟|秒)/);
  if (!hourM && !minM && !secM) {
    const plain = parseChineseNumber(s.replace(/[^0-9一二两三四五六七八九十百千]/g, ''));
    return plain === null ? null : Math.max(0, Math.floor(plain));
  }
  const h = hourM ? parseChineseNumber(hourM[1]) || 0 : 0;
  const m = minM ? parseChineseNumber(minM[1]) || 0 : 0;
  const sec = secM ? parseChineseNumber(secM[1]) || 0 : 0;
  return Math.max(0, Math.floor(h * 3600 + m * 60 + sec));
}

/** 解析倍速：「1.5倍」「两倍」「正常速度」「原速」 */
export function parsePlaybackRate(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  const s = String(raw ?? '').trim();
  if (!s) return null;
  if (/正常|原速|1\s*倍/.test(s)) return 1;
  const num = s.match(/(\d+(?:\.\d+)?)/);
  if (num) return Number(num[1]);
  const cn = parseChineseNumber(s.replace(/倍.*$/, ''));
  return cn && cn > 0 ? cn : null;
}

/** 解析画质：「2160p」「4K」「1080」「最高」「自动」→ YT quality 标识 */
export function parsePlaybackQuality(raw: unknown): string | null {
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (/自动|auto/.test(s)) return 'auto';
  if (/最高|max/.test(s)) return 'max';
  if (/2160|4k/.test(s)) return 'hd2160';
  if (/1440|2k/.test(s)) return 'hd1440';
  if (/1080/.test(s)) return 'hd1080';
  if (/720/.test(s)) return 'hd720';
  if (/480/.test(s)) return 'large';
  if (/360/.test(s)) return 'medium';
  if (/240/.test(s)) return 'small';
  if (/144/.test(s)) return 'tiny';
  return null;
}

/** 向小浏览器发操控事件并等回执；没回执就如实说没接住，不许假报完成 */
export function dispatchBrowserControl(
  eventName: string,
  detail: Record<string, unknown>,
  timeoutMs = 1600
): Promise<{ ok: boolean; note: string; state?: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const requestId = `ctl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let settled = false;
    const onAck = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.requestId !== requestId || settled) return;
      settled = true;
      window.removeEventListener('eo-control-ack', onAck as EventListener);
      resolve({ ok: Boolean(d.ok), note: String(d.note || ''), state: d.state });
    };
    window.addEventListener('eo-control-ack', onAck as EventListener);
    window.dispatchEvent(new CustomEvent(eventName, { detail: { ...detail, requestId } }));
    window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener('eo-control-ack', onAck as EventListener);
      resolve({ ok: false, note: '小浏览器没接住这个操控，可能还没打开视频或页面' });
    }, timeoutMs);
  });
}

/**
 * 打开类工具真回执等待（第 1 批假完成根治）：等 eo-open-ack（带 requestId 的打开请求，
 * 由 AI 中心/悬浮伙伴在页面真加载+可见后回）或 eo-browser-activity 上报页面加载完/视频在播。
 * 超时回 ok:false——派发事件不等于页面真打开，绝不先报成功。
 */
export function waitForBrowserOpenAck(
  requestId: string,
  timeoutMs = 20000
): Promise<{ ok: boolean; visible: boolean; url?: string; title?: string; note?: string }> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: { ok: boolean; visible: boolean; url?: string; title?: string; note?: string }) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('eo-open-ack', onAck as EventListener);
      window.removeEventListener('eo-browser-activity', onActivity as EventListener);
      resolve(v);
    };
    const onAck = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (requestId && d.requestId !== requestId) return;
      done({ ok: Boolean(d.ok), visible: d.visible === true, url: d.url, title: d.title, note: d.note || '' });
    };
    const onActivity = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      if (d.kind === 'page' && d.loading === false && d.url) {
        done({ ok: true, visible: true, url: String(d.url), title: d.title ? String(d.title) : undefined });
      } else if (d.kind === 'yt-video' && (d.playerState === 1 || d.playerState === 3)) {
        done({ ok: true, visible: true, title: d.title ? String(d.title) : undefined });
      }
    };
    window.addEventListener('eo-open-ack', onAck as EventListener);
    window.addEventListener('eo-browser-activity', onActivity as EventListener);
    window.setTimeout(() => {
      done({ ok: false, visible: false, note: '小浏览器没在时限内确认页面加载完成（可能被站点拦截或网络慢）' });
    }, timeoutMs);
  });
}

// 实时动作状态：工具一开始执行就把「正在干什么」发给状态条，结束切回聆听/说话
export async function executeGeminiToolCall(
  name: string,
  args: Record<string, unknown>,
  h: WebsiteControlHandlers
): Promise<ExecutedToolFeedback> {
  emitLiveAction(liveActionLabelForTool(name, h.lang === 'zh'));
  try {
    return await executeGeminiToolCallInner(name, args, h);
  } finally {
    emitLiveAction('');
  }
}

async function executeGeminiToolCallInner(
  name: string,
  args: Record<string, unknown>,
  h: WebsiteControlHandlers
): Promise<ExecutedToolFeedback> {
  const isZh = h.lang === 'zh';
  const player = h.player;

  switch (name) {
    case 'navigate_to_space': {
      const space = String(args.space || 'globe').trim().toLowerCase();
      if (space === 'universe' && !h.onNavigateTab && h.onExploreUniverse) {
        h.onExploreUniverse();
      } else {
        h.onNavigateTab?.(space);
      }
      const label = SPACE_LABELS[space]?.[isZh ? 'zh' : 'en'] || space;
      return {
        ok: true,
        summary: isZh ? `走，带你来到${label}啦` : `Brought you right over to ${label}`,
        response: { ok: true, currentTab: space, label },
      };
    }

    case 'control_music_player': {
      const action = String(args.action || 'play_query');
      if (action === 'next') {
        player?.playNext();
        return {
          ok: true,
          summary: isZh ? '好咧，马上切下一首给你听' : 'Switching right over to the next track',
          response: { ok: true, action: 'next' },
        };
      }
      if (action === 'previous') {
        player?.playPrevious();
        return {
          ok: true,
          summary: isZh ? '帮你倒回上一首啦' : 'Going back to the previous track',
          response: { ok: true, action: 'previous' },
        };
      }
      if (action === 'pause' || action === 'stop') {
        player?.stopAndHold();
        return {
          ok: true,
          summary: isZh ? '先帮你把音乐轻轻停下啦' : 'Paused the music for you',
          response: { ok: true, action },
        };
      }
      if (action === 'resume') {
        if (player?.currentTrack) {
          player.activateMusicSession();
          player.unlockAudio();
          void player.resumeAudioContext();
          player.play();
        } else {
          player?.activateMusicSession();
          h.onPlayMusicAction?.({ crawl: true });
        }
        return {
          ok: true,
          summary: isZh ? '音乐重新响起来啦，慢慢听' : 'Music is back on for you',
          response: { ok: true, action: 'resume' },
        };
      }
      if (action === 'set_volume') {
        const rawVol = typeof args.volume === 'number' ? args.volume : 60;
        const normalized = rawVol > 1 ? Math.min(1, Math.max(0, rawVol / 100)) : Math.min(1, Math.max(0, rawVol));
        player?.setVolume(normalized);
        const pct = Math.round(normalized * 100);
        return {
          ok: true,
          summary: isZh ? `音量帮你调到 ${pct}% 啦，听着还舒服吗` : `Set the volume to ${pct}%`,
          response: { ok: true, volume: pct },
        };
      }
      if (action === 'toggle_mute') {
        player?.toggleMute();
        return {
          ok: true,
          summary: isZh ? '帮你切换好静音状态啦' : 'Toggled mute for you',
          response: { ok: true, muted: !player?.state.muted },
        };
      }
      if (action === 'toggle_shuffle') {
        player?.toggleShuffle();
        return {
          ok: true,
          summary: isZh ? '已切换随机播放' : 'Toggled shuffle',
          response: { ok: true, shuffle: !player?.state.mode.shuffle },
        };
      }
      if (action === 'set_repeat') {
        const mode = (args.repeatMode === 'all' || args.repeatMode === 'one' ? args.repeatMode : 'off') as 'off' | 'all' | 'one';
        player?.setRepeatMode(mode);
        return {
          ok: true,
          summary: isZh ? `循环模式已设为 ${mode}` : `Repeat mode set to ${mode}`,
          response: { ok: true, repeatMode: mode },
        };
      }

      const query = typeof args.query === 'string' ? args.query.trim() : '';
      player?.activateMusicSession();
      player?.unlockAudio();
      if (h.onPlayMusicAction) {
        h.onPlayMusicAction({ query, crawl: true });
      } else {
        h.onNavigateTab?.('venus');
      }
      return {
        ok: true,
        summary: query
          ? isZh
            ? `正在播放 ${query}`
            : `Playing "${query}"`
          : isZh
            ? '已开启音乐播放'
            : 'Started music playback',
        response: { ok: true, action: 'play_query', query },
      };
    }

    case 'watch_cinema_video': {
      const query = typeof args.query === 'string' && args.query.trim() ? args.query.trim() : '宇宙 纪录片 4K';
      const platform =
        args.platform === 'bilibili' || args.platform === 'youtube' ? args.platform : 'all';
      const autoPlay = args.autoPlay !== false;
      if (h.onWatchDocumentaryAction) {
        h.onWatchDocumentaryAction({ query, platform, randomPick: autoPlay });
      } else {
        h.onNavigateTab?.('saturn');
      }
      return {
        ok: true,
        summary: isZh ? `星环影院搜索 ${query}` : `Cinema playing "${query}"`,
        response: { ok: true, query, platform, autoPlay },
      };
    }

    case 'search_movies': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) {
        return {
          ok: false,
          summary: isZh ? '缺少片名或演员名' : 'Missing title or person name',
          response: { ok: false, error: 'Query required' },
        };
      }
      try {
        const res = await fetch(`/api/tmdb/ai-search?q=${encodeURIComponent(query)}&lang=${h.lang}`);
        const data: any = await res.json().catch(() => ({}));
        const rows: any[] = Array.isArray(data?.results) ? data.results : [];
        const movies = rows.slice(0, 6).map((r) => ({
          id: Number(r?.id || 0),
          mediaType: r?.mediaType === 'tv' ? ('tv' as const) : ('movie' as const),
          title: String(r?.title || ''),
          year: String(r?.year || ''),
          posterUrl: r?.posterUrl ? String(r.posterUrl) : null,
          rating: Number(r?.rating || 0),
        }));
        if (!movies.length) {
          return {
            ok: false,
            summary: isZh ? `视频中心里没搜到「${query}」` : `No catalogue match for "${query}"`,
            response: { ok: false, query, results: [] },
          };
        }
        return {
          ok: true,
          summary: isZh ? `为你找到 ${movies.length} 部作品，点卡片看详情` : `Found ${movies.length} titles, tap a card for details`,
          response: { ok: true, query, results: movies },
          movies,
        };
      } catch {
        return {
          ok: false,
          summary: isZh ? '搜剧服务暂时不可用' : 'Movie search unavailable',
          response: { ok: false, query },
        };
      }
    }

    case 'open_book_action': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (h.onOpenBookAction && query) {
        h.onOpenBookAction({ query });
      } else {
        h.onNavigateTab?.('library');
      }
      return {
        ok: true,
        summary: query
          ? isZh
            ? `已在数字图书馆搜索 ${query}`
            : `Opened "${query}" in Library`
          : isZh
            ? '已打开世界数字图书馆'
            : 'Opened Digital Library',
        response: { ok: true, query },
      };
    }

    case 'control_earth_globe': {
      const action = String(args.action || 'fly_to');
      if (action === 'open_command_palette') {
        h.onOpenCommandPalette?.();
        return {
          ok: true,
          summary: isZh ? '已打开命令中心' : 'Opened Command Palette',
          response: { ok: true, action },
        };
      }
      if (action === 'replay_intro') {
        return {
          ok: true,
          summary: isZh ? '入场动画已取消，已直接进入主界面' : 'Intro animation has been disabled',
          response: { ok: true, action },
        };
      }
      if (action === 'set_immersive') {
        const immersive = Boolean(args.immersive);
        h.onSetImmersive?.(immersive);
        return {
          ok: true,
          summary: isZh
            ? immersive
              ? '已进入沉浸模式'
              : '已退出沉浸模式'
            : immersive
              ? 'Entered immersive mode'
              : 'Exited immersive mode',
          response: { ok: true, immersive },
        };
      }
      const lat = typeof args.lat === 'number' ? args.lat : 39.9042;
      const lng = typeof args.lng === 'number' ? args.lng : 116.4074;
      const placeName = typeof args.placeName === 'string' ? args.placeName : `${lat.toFixed(2)}, ${lng.toFixed(2)}`;
      h.onFlyTo?.(lat, lng);
      return {
        ok: true,
        summary: isZh ? `已定位飞往 ${placeName}` : `Flying to ${placeName}`,
        response: { ok: true, lat, lng, placeName },
      };
    }

    case 'browser_and_search': {
      const mode = String(args.mode || 'browser_url_or_search');
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      h.onBrowserSearchAction?.(query);
      // 真回执（第 1 批）：等小浏览器上报页面加载完/视频在播才算打开，超时如实回失败。
      const ack = await waitForBrowserOpenAck('', 20000);
      return {
        ok: ack.ok,
        summary: ack.ok
          ? isZh
            ? `站内小浏览器打开 ${query || '主页'}`
            : `In-site mini browser "${query || 'home'}"`
          : isZh
            ? `小浏览器还没确认打开：${query || '主页'}`
            : `Mini browser did not confirm opening "${query || 'home'}"`,
        response: ack.ok
          ? { ok: true, mode, query, visible: ack.visible, url: ack.url }
          : { ok: false, mode, query, visible: false, error: ack.note || 'mini browser did not confirm load', note: '页面还没确认打开成功，必须如实告诉用户还没打开/没确认打开，绝不能说已经打开好了。' },
      };
    }

    case 'open_browser': {
      const url = typeof args.url === 'string' ? args.url.trim() : '';
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      if (/^https?:\/\//i.test(url)) {
        // 真回执（第 1 批）：派发带 requestId，等 AI 中心/悬浮伙伴回 eo-open-ack
        // （页面真加载+可见）才回 ok:true；超时如实回 ok:false。此前派发即成功是假完成根源。
        const requestId = `open_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const ackPromise = waitForBrowserOpenAck(requestId, 20000);
        window.dispatchEvent(new CustomEvent('eo-open-browser', { detail: { url, label, requestId } }));
        (window as unknown as { __eoMiniBrowserOpen?: boolean }).__eoMiniBrowserOpen = true;
        const ack = await ackPromise;
        if (ack.ok) {
          return { ok: true, summary: isZh ? `已打开浏览器：${label || url}` : `Browser: ${label || url}`, response: { ok: true, url, visible: ack.visible, title: ack.title } };
        }
        return {
          ok: false,
          summary: isZh ? `浏览器还没确认打开：${label || url}` : `Browser did not confirm opening: ${label || url}`,
          response: { ok: false, url, visible: false, error: ack.note || 'mini browser did not confirm load', note: '页面还没确认打开成功，必须如实告诉用户还没打开/没确认打开，绝不能说已经打开好了。' },
        };
      }
      return { ok: false, summary: isZh ? '网址不对' : 'Bad URL', response: { ok: false } };
    }

    case 'close_browser': {
      // 真关闭：派发 eo-close-browser，AI 中心全屏与悬浮伙伴都接住关掉小浏览器（连同视频）。
      // 开关状态由打开/关闭处维护的全局标记判断，没开着就如实回执，不许假装关了。
      const w = window as unknown as { __eoMiniBrowserOpen?: boolean };
      const wasOpen = w.__eoMiniBrowserOpen === true;
      window.dispatchEvent(new CustomEvent('eo-close-browser'));
      w.__eoMiniBrowserOpen = false;
      if (wasOpen) {
        return {
          ok: true,
          summary: isZh ? '好，浏览器关了' : 'Browser closed',
          response: { ok: true, closedMiniBrowser: true },
        };
      }
      return {
        ok: true,
        summary: isZh ? '小浏览器本来就没开着' : 'The mini browser was not open',
        response: { ok: true, closedMiniBrowser: false, wasOpen: false, note: '小浏览器本来就没开着，如实告诉用户本来就没开着，不许说已经关了' },
      };
    }

    case 'respond_to_partner_share': {
      // 夫妻分享裁决（第2批④）：待裁决的分享状态在悬浮伙伴组件里，经事件转交它真执行
      // accept/decline（打开书/放歌/开聊天等）；文字通道此前落 default 报 Unknown tool 是假工具。
      const accept = args.accept === true;
      window.dispatchEvent(new CustomEvent('eo-respond-partner-share', { detail: { accept } }));
      return {
        ok: true,
        summary: isZh ? (accept ? '好，已经接受啦' : '好，已经拒绝啦') : accept ? 'Accepted' : 'Declined',
        response: { ok: true, accepted: accept },
      };
    }

    case 'control_youtube': {
      const action = String(args.action || '').trim();
      const detail: Record<string, unknown> = { action };
      if (action === 'seek' || action === 'seek_by') {
        const sec = parseTimeToSeconds(args.seconds ?? args.time ?? args.timeText);
        if (sec === null) {
          return { ok: false, summary: isZh ? '没听清要跳到哪儿' : 'Seek target unclear', response: { ok: false, error: 'seek target unparseable' } };
        }
        detail.seconds = action === 'seek_by' && /退|倒|回/.test(String(args.time ?? args.timeText ?? '')) ? -sec : sec;
      } else if (action === 'set_rate') {
        const rate = parsePlaybackRate(args.rate ?? args.rateText);
        if (rate === null) {
          return { ok: false, summary: isZh ? '没听清要几倍速' : 'Rate unclear', response: { ok: false, error: 'rate unparseable' } };
        }
        detail.rate = rate;
      } else if (action === 'set_quality') {
        const q = parsePlaybackQuality(args.quality ?? args.qualityText);
        if (!q) {
          return { ok: false, summary: isZh ? '没听清要什么画质' : 'Quality unclear', response: { ok: false, error: 'quality unparseable' } };
        }
        detail.quality = q;
      } else if (action === 'captions_on') {
        const lang = String(args.language ?? args.languageText ?? '').trim();
        detail.language = /中|汉|zh|chinese/i.test(lang)
          ? 'zh'
          : /英|en|english/i.test(lang)
            ? 'en'
            : /阿|ar|arabic/i.test(lang)
              ? 'ar'
              : lang.toLowerCase();
      }
      // 画质/字幕要等播放器真切换并回报实际状态，给足核验时间，别 1.6 秒就假报完成
      // 画质锁定三段式（锁范围→seek→重载核验）最长约 30 秒，超时给 45 秒
      const ack = await dispatchBrowserControl(
        'eo-yt-control',
        detail,
        action === 'set_quality' ? 45000 : action === 'captions_on' ? 15000 : 1600
      );
      return {
        ok: ack.ok,
        summary: ack.note || (ack.ok ? (isZh ? '已操控播放器' : 'Player controlled') : isZh ? '没操控成功' : 'Control failed'),
        response: { ok: ack.ok, action, note: ack.note, playerState: ack.state },
      };
    }

    case 'control_browser': {
      const action = String(args.action || '').trim();
      // 导航类动作走原通道（回执含真实网址/加载状态）
      if (['back', 'forward', 'refresh', 'home'].includes(action)) {
        const ack = await dispatchBrowserControl('eo-browser-control', { action });
        return {
          ok: ack.ok,
          summary: ack.note || (ack.ok ? (isZh ? '浏览器已操控' : 'Browser controlled') : isZh ? '浏览器没接住' : 'Browser control failed'),
          response: { ok: ack.ok, action, note: ack.note },
        };
      }
      // 页面内操控（滚动/查找/点链接/快照/填表/提交/缩放/阅读/夜间）：走 eo-browser-cmd，
      // Dock 转发给页面拦截器执行并回真实回执——没回执如实说没接住，不许假报完成。
      const text = typeof args.text === 'string' ? args.text.trim() : '';
      const value = typeof args.value === 'string' ? args.value : '';
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      const index = typeof args.index === 'number' && Number.isFinite(args.index) ? Math.floor(args.index) : undefined;
      let cmd: Record<string, unknown> | null = null;
      let timeoutMs = 6000;
      switch (action) {
        case 'scroll_down':
          cmd = { action: 'scroll', dy: 600 };
          break;
        case 'scroll_up':
          cmd = { action: 'scroll', dy: -600 };
          break;
        case 'scroll_top':
          cmd = { action: 'scroll', to: 'top' };
          break;
        case 'scroll_bottom':
          cmd = { action: 'scroll', to: 'bottom' };
          break;
        case 'find':
          if (!text) return { ok: false, summary: isZh ? '没说要找什么字' : 'Nothing to find', response: { ok: false, action } };
          cmd = { action: 'find', text };
          break;
        case 'find_next':
          cmd = { action: 'findNext' };
          break;
        case 'find_prev':
          cmd = { action: 'findPrev' };
          break;
        case 'snapshot':
          cmd = { action: 'snapshot' };
          timeoutMs = 9000;
          break;
        case 'get_text':
          cmd = { action: 'getText' };
          timeoutMs = 9000;
          break;
        case 'click_link':
          cmd = { action: 'click', kind: 'link', text, index };
          break;
        case 'click_button':
          cmd = { action: 'click', kind: 'button', text, index };
          break;
        case 'fill':
          if (!value && value !== '') return { ok: false, summary: isZh ? '没说要填什么' : 'No value to fill', response: { ok: false, action } };
          cmd = { action: 'fill', label, name: label, index, value };
          break;
        case 'submit':
          cmd = { action: 'submit', index };
          break;
        case 'scroll_to':
          cmd = { action: 'scrollTo', text, selector: typeof args.selector === 'string' ? args.selector : undefined };
          break;
        case 'select_option': {
          const optionText = typeof args.optionText === 'string' ? args.optionText.trim() : '';
          if (!optionText) return { ok: false, summary: isZh ? '没说要选哪个选项' : 'No option given', response: { ok: false, action } };
          cmd = { action: 'selectOption', index, optionText };
          break;
        }
        case 'toggle_check':
          cmd = { action: 'toggleCheck', label, name: label, text, index };
          break;
        case 'press_key': {
          const key = typeof args.key === 'string' ? args.key.trim() : '';
          if (!key) return { ok: false, summary: isZh ? '没说要按哪个键' : 'No key given', response: { ok: false, action } };
          cmd = { action: 'pressKey', key };
          break;
        }
        case 'wait_for': {
          const selector = typeof args.selector === 'string' ? args.selector : '';
          if (!text && !selector) return { ok: false, summary: isZh ? '没说要等什么出现' : 'Nothing to wait for', response: { ok: false, action } };
          const waitMs = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs) ? Math.min(15000, Math.max(500, Math.floor(args.timeoutMs))) : 8000;
          cmd = { action: 'waitFor', text, selector: selector || undefined, timeoutMs: waitMs };
          timeoutMs = waitMs + 2000;
          break;
        }
        case 'hover':
          cmd = { action: 'hover', text, index, kind: index !== undefined ? 'button' : undefined };
          timeoutMs = 8000;
          break;
        case 'get_media':
          cmd = { action: 'getMedia' };
          timeoutMs = 9000;
          break;
        case 'save_page':
          cmd = { action: 'savePage' };
          timeoutMs = 9000;
          break;
        case 'zoom_in':
        case 'zoom_out':
        // 'reader' 已下线（2026-12-02 定版：只进原网页），落到 default 如实报不支持
        case 'live':
        case 'dark':
          cmd = { action, on: args.on !== false };
          break;
        default:
          return { ok: false, summary: isZh ? '这个浏览器动作我还不会' : 'Unsupported browser action', response: { ok: false, action } };
      }
      const ack = await dispatchBrowserControl('eo-browser-cmd', cmd, timeoutMs);
      // save_page 的整页 HTML 只供父层落库，不回给模型全文（避免撑爆上下文）
      let pageState = ack.state;
      if (action === 'save_page' && pageState && typeof pageState === 'object') {
        const { html: _html, ...rest } = pageState as Record<string, unknown>;
        pageState = { ...rest, textLength: typeof rest.text === 'string' ? rest.text.length : 0 };
      }
      return {
        ok: ack.ok,
        summary: ack.note || (ack.ok ? (isZh ? '浏览器已操控' : 'Browser controlled') : isZh ? '浏览器没接住' : 'Browser control failed'),
        response: { ok: ack.ok, action, note: ack.note, page: pageState },
      };
    }

    case 'device_action': {
      const action = String(args.action || '');
      const value = typeof args.value === 'string' ? args.value.trim() : '';
      const label = typeof args.label === 'string' ? args.label.trim() : '';
      try {
        if (action === 'open_url' && /^https?:\/\//i.test(value)) {
          window.open(value, '_blank', 'noopener,noreferrer');
          return { ok: true, summary: isZh ? `已在浏览器打开 ${label || value}` : `Opened ${label || value}`, response: { ok: true, action, value } };
        }
        if (action === 'copy_text' && value) {
          await navigator.clipboard.writeText(value);
          return { ok: true, summary: isZh ? '已复制到剪贴板' : 'Copied to clipboard', response: { ok: true, action } };
        }
        if (action === 'share_text' && value) {
          if (navigator.share) {
            await navigator.share({ title: label || 'EARTH ONE', text: value });
            return { ok: true, summary: isZh ? '已打开分享' : 'Share opened', response: { ok: true, action } };
          }
          await navigator.clipboard.writeText(value);
          return { ok: true, summary: isZh ? '已复制，可粘贴分享' : 'Copied for sharing', response: { ok: true, action } };
        }
        if (action === 'open_map' && value) {
          window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(value)}`, '_blank', 'noopener,noreferrer');
          return { ok: true, summary: isZh ? `已打开地图：${value}` : `Map: ${value}`, response: { ok: true, action, value } };
        }
        if (action === 'call_number' && value) {
          window.location.href = `tel:${value.replace(/[^\d+]/g, '')}`;
          return { ok: true, summary: isZh ? `拨打 ${value}` : `Calling ${value}`, response: { ok: true, action, value } };
        }
        if (action === 'open_email' && value) {
          window.location.href = `mailto:${value}`;
          return { ok: true, summary: isZh ? `打开邮件：${value}` : `Mail: ${value}`, response: { ok: true, action, value } };
        }
        if (action === 'send_sms' && value) {
          const [num, ...rest] = value.split('|');
          const body = rest.join('|').trim();
          window.location.href = `sms:${num.replace(/[^\d+]/g, '')}${body ? `?&body=${encodeURIComponent(body)}` : ''}`;
          return { ok: true, summary: isZh ? `打开短信：${num}` : `SMS: ${num}`, response: { ok: true, action, value } };
        }
        if (action === 'download_text' && value) {
          const blob = new Blob([value], { type: 'text/plain;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${label || 'ONE-AI'}.txt`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
          return { ok: true, summary: isZh ? '已下载到设备' : 'Downloaded', response: { ok: true, action } };
        }
        if (action === 'add_calendar' && value) {
          // value: 标题|开始ISO|结束ISO|备注
          const [title, start, end, note] = value.split('|').map((s) => s.trim());
          const fmt = (iso: string) => (iso || '').replace(/[-:]/g, '').replace(/\.\d+/, '');
          const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `SUMMARY:${title || '提醒'}`, `DTSTART:${fmt(start)}`, `DTEND:${fmt(end || start)}`, note ? `DESCRIPTION:${note}` : '', 'END:VEVENT', 'END:VCALENDAR'].filter(Boolean).join('\r\n');
          const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = 'event.ics';
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
          return { ok: true, summary: isZh ? `已生成日历提醒：${title || ''}` : `Calendar: ${title || ''}`, response: { ok: true, action } };
        }
        if (action === 'vibrate') {
          navigator.vibrate?.([120, 60, 120]);
          return { ok: true, summary: isZh ? '已振动提醒' : 'Vibrated', response: { ok: true, action } };
        }
        if (action === 'notify' && value) {
          if ('Notification' in window) {
            const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
            if (perm === 'granted') {
              new Notification(label || 'ONE AI', { body: value });
              return { ok: true, summary: isZh ? '已发通知' : 'Notified', response: { ok: true, action } };
            }
          }
          return { ok: false, summary: isZh ? '通知没开' : 'Notifications off', response: { ok: false, action } };
        }
        if (action === 'open_app' && value) {
          // 打开手机里的其他 App：value = 应用名 或 应用名|参数
          const [appRaw, ...restParts] = value.split('|');
          const app = appRaw.trim().toLowerCase();
          const param = restParts.join('|').trim();
          const schemes: Record<string, string> = {
            wechat: 'weixin://', '微信': 'weixin://',
            whatsapp: `https://wa.me/${param.replace(/[^\d]/g, '')}${param.includes('?') ? '' : ''}`,
            telegram: param ? `https://t.me/${encodeURIComponent(param.replace(/^@/, ''))}` : 'tg://',
            alipay: 'alipay://', '支付宝': 'alipay://',
            youtube: param ? `https://www.youtube.com/results?search_query=${encodeURIComponent(param)}` : 'https://www.youtube.com',
            bilibili: param ? `https://search.bilibili.com/all?keyword=${encodeURIComponent(param)}` : 'https://www.bilibili.com', '哔哩哔哩': 'https://www.bilibili.com',
            maps: param ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(param)}` : 'https://maps.google.com',
            camera: 'camera://', '相机': 'camera://',
            photos: 'photos-redirect://', '相册': 'photos-redirect://',
            settings: 'app-settings:', '设置': 'app-settings:',
          };
          const url = schemes[app];
          if (!url) return { ok: false, summary: isZh ? `还不会打开 ${appRaw}` : `Can't open ${appRaw} yet`, response: { ok: false, action } };
          window.location.href = url;
          return { ok: true, summary: isZh ? `正在打开 ${label || appRaw}` : `Opening ${label || appRaw}`, response: { ok: true, action, value } };
        }
        if (action === 'run_shortcut' && value) {
          // iOS 快捷指令：value = 指令名 或 指令名|输入文字。用户在「快捷指令」App 里建好同名指令，AI 就能触发它干活（开App、发消息、控制家里设备等）
          const [name, ...restParts] = value.split('|');
          const input = restParts.join('|').trim();
          window.location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(name.trim())}${input ? `&input=text&text=${encodeURIComponent(input)}` : ''}`;
          return { ok: true, summary: isZh ? `运行快捷指令：${name.trim()}` : `Shortcut: ${name.trim()}`, response: { ok: true, action, value } };
        }
        if (action === 'keep_screen_on') {
          try {
            const wl = await (navigator as any).wakeLock?.request('screen');
            (window as any).__eoWakeLock = wl;
            return { ok: true, summary: isZh ? '屏幕保持常亮了' : 'Screen stays on', response: { ok: true, action } };
          } catch {
            return { ok: false, summary: isZh ? '这个设备不支持保持常亮' : 'Wake lock unsupported', response: { ok: false, action } };
          }
        }
        if (action === 'screen_off_lock') {
          try { await (window as any).__eoWakeLock?.release(); } catch {}
          (window as any).__eoWakeLock = null;
          return { ok: true, summary: isZh ? '已取消常亮' : 'Wake lock released', response: { ok: true, action } };
        }
        if (action === 'set_badge') {
          const n = parseInt(value, 10);
          try {
            if (Number.isFinite(n) && n > 0) await (navigator as any).setAppBadge?.(n);
            else await (navigator as any).clearAppBadge?.();
            return { ok: true, summary: isZh ? '角标已更新' : 'Badge updated', response: { ok: true, action } };
          } catch {
            return { ok: false, summary: isZh ? '角标不支持' : 'Badge unsupported', response: { ok: false, action } };
          }
        }
        if (action === 'fullscreen') {
          try {
            if (document.fullscreenElement) await document.exitFullscreen();
            else await document.documentElement.requestFullscreen();
            return { ok: true, summary: isZh ? '已切换全屏' : 'Fullscreen toggled', response: { ok: true, action } };
          } catch {
            return { ok: false, summary: isZh ? '全屏没能打开' : 'Fullscreen failed', response: { ok: false, action } };
          }
        }
        if (action === 'read_clipboard') {
          try {
            const text = await navigator.clipboard.readText();
            return { ok: true, summary: isZh ? '已读到剪贴板' : 'Clipboard read', response: { ok: true, action, text: text.slice(0, 2000) } };
          } catch {
            return { ok: false, summary: isZh ? '读不到剪贴板' : 'Clipboard unavailable', response: { ok: false, action } };
          }
        }
        if (action === 'take_photo' || action === 'read_file') {
          const picked = await new Promise<{ name: string; type: string; dataUrl: string; text?: string } | null>((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = action === 'take_photo' ? 'image/*' : '.txt,.md,.csv,.json,.pdf,image/*';
            if (action === 'take_photo') (input as any).capture = 'environment';
            input.style.display = 'none';
            document.body.appendChild(input);
            const cleanup = () => { try { input.remove(); } catch {} };
            input.onchange = async () => {
              const file = input.files?.[0];
              cleanup();
              if (!file) return resolve(null);
              const dataUrl = await new Promise<string>((r) => {
                const reader = new FileReader();
                reader.onload = () => r(String(reader.result || ''));
                reader.onerror = () => r('');
                reader.readAsDataURL(file);
              });
              let text: string | undefined;
              if (file.type.startsWith('text/') || /\.(txt|md|csv|json)$/i.test(file.name)) {
                text = (await file.text().catch(() => '')).slice(0, 6000);
              }
              resolve({ name: file.name, type: file.type, dataUrl, text });
            };
            input.oncancel = () => { cleanup(); resolve(null); };
            input.click();
          });
          if (!picked) return { ok: false, summary: isZh ? '没有选文件' : 'No file picked', response: { ok: false, action } };
          return {
            ok: true,
            summary: isZh ? `已拿到：${picked.name}` : `Got: ${picked.name}`,
            response: { ok: true, action, name: picked.name, type: picked.type, text: picked.text || '', imageDataUrl: picked.type.startsWith('image/') ? picked.dataUrl.slice(0, 900000) : '' },
          };
        }
        if (action === 'get_location') {
          const pos = await new Promise<GeolocationPosition | null>((resolve) => {
            if (!navigator.geolocation) return resolve(null);
            navigator.geolocation.getCurrentPosition((p) => resolve(p), () => resolve(null), { timeout: 8000 });
          });
          if (pos) {
            return { ok: true, summary: isZh ? '已拿到位置' : 'Location ready', response: { ok: true, action, lat: pos.coords.latitude, lng: pos.coords.longitude } };
          }
          return { ok: false, summary: isZh ? '没拿到位置' : 'No location', response: { ok: false, action } };
        }
      } catch {}
      return { ok: false, summary: isZh ? '这个操作没能完成' : 'Action failed', response: { ok: false, action } };
    }

    case 'control_appearance': {
      const parts: string[] = [];
      if (typeof args.theme === 'string') {
        const nextTheme =
          args.theme === 'toggle'
            ? h.theme === 'dark'
              ? 'light'
              : 'dark'
            : args.theme === 'dark'
              ? 'dark'
              : 'light';
        h.onSetTheme?.(nextTheme);
        parts.push(isZh ? (nextTheme === 'dark' ? '深色模式' : '浅色模式') : `${nextTheme} mode`);
      }
      if (typeof args.language === 'string') {
        const allowed = ['zh', 'en', 'ar', 'es', 'fr', 'ru'];
        if (allowed.includes(args.language)) {
          h.onSetLang?.(args.language as Language);
          parts.push(isZh ? `语言: ${args.language}` : `lang: ${args.language}`);
        }
      }
      return {
        ok: true,
        summary: parts.length ? parts.join(' · ') : isZh ? '已更新外观设置' : 'Appearance updated',
        response: { ok: true, applied: parts },
      };
    }

    case 'social_and_community': {
      const action = String(args.action || '');
      // 已下线模块（发现动态/创作/社区/知识图谱）的动作已移除（用户定版：网站只保留五大核心）
      if (action === 'open_book' && typeof args.targetId === 'string') {
        h.onOpenBook?.(args.targetId);
        return {
          ok: true,
          summary: isZh ? '已在图书馆打开书籍' : 'Opened book in Library',
          response: { ok: true, bookId: args.targetId },
        };
      }
      if (action === 'open_profile') {
        h.onOpenProfile?.();
        return { ok: true, summary: isZh ? '已打开个人资料' : 'Opened profile', response: { ok: true } };
      }
      if (action === 'open_auth') {
        h.onOpenAuth?.();
        return { ok: true, summary: isZh ? '已打开账号弹窗' : 'Opened account modal', response: { ok: true } };
      }
      if (action === 'open_security') {
        h.onOpenSecurity?.();
        return { ok: true, summary: isZh ? '已打开账号安全中心' : 'Opened account security', response: { ok: true } };
      }
      if (action === 'toggle_location_privacy') {
        h.onToggleLocationPrivacy?.();
        return { ok: true, summary: isZh ? '已切换位置隐私状态' : 'Toggled location privacy', response: { ok: true } };
      }
      return { ok: false, summary: 'Unsupported social action', response: { ok: false, error: 'Unsupported action' } };
    }

    case 'messaging_and_calls': {
      const action = String(args.action || 'open_messages');
      const target = typeof args.targetNameOrId === 'string' ? args.targetNameOrId.trim() : undefined;
      if (action === 'open_calls') {
        h.onOpenCalls?.();
        return { ok: true, summary: isZh ? '已打开通话中心' : 'Opened Call Center', response: { ok: true } };
      }
      if (action === 'start_audio_call') {
        h.onQuickCall?.('audio', { conversationId: target || 'conv_global' });
        return { ok: true, summary: isZh ? '正在发起语音通话' : 'Starting audio call', response: { ok: true } };
      }
      if (action === 'start_video_call') {
        h.onQuickCall?.('video', { conversationId: target || 'conv_global' });
        return { ok: true, summary: isZh ? '正在发起视频通话' : 'Starting video call', response: { ok: true } };
      }
      h.onOpenMessages?.(target);
      return { ok: true, summary: isZh ? '已打开信息中心' : 'Opened Messages', response: { ok: true } };
    }

    case 'interact_with_page': {
      const action = String(args.action || 'inspect');
      if (action === 'inspect') {
        const ctx = h.getPageContext();
        return {
          ok: true,
          summary: isZh ? '已感知当前页面元素' : 'Inspected current webpage',
          response: { ok: true, pageContext: ctx },
        };
      }
      if (action === 'scroll') {
        const dir =
          args.scrollDirection === 'up' ||
          args.scrollDirection === 'top' ||
          args.scrollDirection === 'bottom'
            ? args.scrollDirection
            : 'down';
        scrollActiveSurface(dir);
        return {
          ok: true,
          summary: isZh ? `已向${dir === 'up' ? '上' : dir === 'top' ? '顶部' : dir === 'bottom' ? '底部' : '下'}滚动页面` : `Scrolled ${dir}`,
          response: { ok: true, direction: dir },
        };
      }
      if (action === 'click_element') {
        const label = typeof args.targetLabel === 'string' ? args.targetLabel : '';
        const res = clickVisibleElementByLabel(label);
        return {
          ok: res.ok,
          summary: res.ok
            ? isZh
              ? `已点击 ${res.matched}`
              : `Clicked "${res.matched}"`
            : res.reason || 'Element not found',
          response: res,
        };
      }
      if (action === 'fill_input') {
        const label = typeof args.targetLabel === 'string' ? args.targetLabel : '';
        const val = typeof args.value === 'string' ? args.value : '';
        const res = fillVisibleInputByLabel(label, val);
        return {
          ok: res.ok,
          summary: res.ok
            ? isZh
              ? `已在 ${res.matched} 填入内容`
              : `Filled "${res.matched}"`
            : res.reason || 'Input not found',
          response: res,
        };
      }
      return { ok: false, summary: 'Unknown page interaction', response: { ok: false } };
    }

    case 'start_language_studio': {
      const allowedLangs = ['en', 'ar', 'ja', 'fr', 'es', 'ko'] as const;
      const rawLang = typeof args.targetLang === 'string' ? args.targetLang.toLowerCase() : 'en';
      const targetLang = (allowedLangs.includes(rawLang as any) ? rawLang : 'en') as
        | 'en'
        | 'ar'
        | 'ja'
        | 'fr'
        | 'es'
        | 'ko';
      const mode = args.mode === 'quiz' ? 'quiz' : 'roleplay';
      const scenarioId = typeof args.scenarioId === 'string' && args.scenarioId.trim() ? args.scenarioId.trim() : 'cafe';
      uiStateManager.openLanguageStudio({ targetLang, mode, scenarioId });
      return {
        ok: true,
        summary: isZh
          ? `已开启${mode === 'quiz' ? '语言智能出题' : '实景口语对话'}教室 (${targetLang.toUpperCase()})`
          : `Opened Language Studio (${mode}, ${targetLang})`,
        response: { ok: true, targetLang, mode, scenarioId },
      };
    }

    case 'language_rescue_hint': {
      const allowedLangs = ['en', 'ar', 'ja', 'fr', 'es', 'ko'] as const;
      const rawLang = typeof args.targetLang === 'string' ? args.targetLang.toLowerCase() : 'en';
      const targetLang = (allowedLangs.includes(rawLang as any) ? rawLang : 'en') as
        | 'en'
        | 'ar'
        | 'ja'
        | 'fr'
        | 'es'
        | 'ko';
      const userIntent = typeof args.userIntent === 'string' ? args.userIntent : '';
      const rescue = await requestInstantSpokenRescue(userIntent || undefined);
      if (rescue?.expressions?.length) {
        void speakSpiritReply(rescue.expressions[0].targetText, targetLang);
        return {
          ok: true,
          summary: isZh ? '已在精灵头顶弹出 3 句急救口语示范' : 'Displayed 3 spoken rescue options on Spirit bubble',
          response: { ok: true, expressions: rescue.expressions },
        };
      }
      return {
        ok: false,
        summary: isZh ? '获取口语急救失败' : 'Failed to generate spoken rescue',
        response: { ok: false, error: 'Rescue generation failed' },
      };
    }

    case 'make_video': {
      // 用免费图片池生成几张画面，在浏览器里合成一段带推拉效果的短视频并下载
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (!prompt) return { ok: false, summary: isZh ? '缺少视频描述' : 'Missing prompt', response: { ok: false } };
      try {
        const scenes = [`${prompt}，开场全景`, `${prompt}，近景细节`, `${prompt}，结尾画面`];
        const imgs: HTMLImageElement[] = [];
        for (const s of scenes) {
          const img = await generateFreePoolImage(s, { aspectRatio: '16:9', mode: 'standalone' });
          const url = (img as any)?.url || (img as any)?.imageUrl || (img as any)?.dataUrl;
          if (!url) continue;
          const el = await new Promise<HTMLImageElement | null>((resolve) => {
            const i = new Image();
            i.crossOrigin = 'anonymous';
            i.onload = () => resolve(i);
            i.onerror = () => resolve(null);
            i.src = url;
          });
          if (el) imgs.push(el);
        }
        if (!imgs.length) return { ok: false, summary: isZh ? '画面没生成出来' : 'No frames', response: { ok: false } };
        const canvas = document.createElement('canvas');
        canvas.width = 960; canvas.height = 540;
        const ctx2d = canvas.getContext('2d')!;
        const stream = (canvas as any).captureStream(30);
        const rec = new MediaRecorder(stream, { mimeType: MediaRecorder.isTypeSupported('video/webm;codecs=vp9') ? 'video/webm;codecs=vp9' : 'video/webm' });
        const chunks: Blob[] = [];
        rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
        const done = new Promise<Blob>((resolve) => { rec.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' })); });
        rec.start();
        const perFrameMs = 2600;
        for (const el of imgs) {
          const t0 = performance.now();
          while (performance.now() - t0 < perFrameMs) {
            const p = (performance.now() - t0) / perFrameMs;
            const scale = 1 + p * 0.12;
            const w = canvas.width * scale, h = canvas.height * scale;
            ctx2d.fillStyle = '#000'; ctx2d.fillRect(0, 0, canvas.width, canvas.height);
            ctx2d.drawImage(el, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
            await new Promise((r) => requestAnimationFrame(r));
          }
        }
        rec.stop();
        const videoBlob = await done;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(videoBlob);
        a.download = 'ONE-AI-video.webm';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        return { ok: true, summary: isZh ? '视频做好了，已下载到你的设备' : 'Video done and downloaded', response: { ok: true } };
      } catch {
        return { ok: false, summary: isZh ? '视频没做成' : 'Video failed', response: { ok: false } };
      }
    }

    case 'generate_image': {
      const prompt = typeof args.prompt === 'string' ? args.prompt.trim() : '';
      if (!prompt) {
        return {
          ok: false,
          summary: isZh ? '缺少画面描述' : 'Missing image prompt',
          response: { ok: false, error: 'Prompt required' },
        };
      }
      const aspectRatio =
        args.aspectRatio === '1:1' || args.aspectRatio === '16:9' || args.aspectRatio === '3:4'
          ? args.aspectRatio
          : '4:3';
      const style = typeof args.style === 'string' ? args.style : undefined;
      try {
        const img = await generateFreePoolImage(prompt, { aspectRatio, style, mode: 'standalone' });
        if (img?.imageUrl) {
          return {
            ok: true,
            summary: isZh
              ? `已为你生成图片：${img.captionZh || '画面'}`
              : `Generated artwork: "${img.captionZh || 'Artwork'}"`,
            // imageDisplayedInChat 由调用方在把图真渲染进当前聊天界面后补上；
            // 这里只证明图已生成，AI 在拿到 imageDisplayedInChat=true 前不许说「已经生成好啦」。
            response: { ok: true, captionZh: img.captionZh, imageUrl: img.imageUrl },
            imageUrl: img.imageUrl,
          };
        }
      } catch {
        // handled below
      }
      return {
        ok: false,
        summary: isZh ? '画室当前繁忙，请稍后重试' : 'Art studio temporarily busy',
        response: { ok: false, error: 'Image generation failed' },
      };
    }

    default:
      return {
        ok: false,
        summary: `Unknown tool: ${name}`,
        response: { ok: false, error: `Unknown tool ${name}` },
      };
  }
}

function isConversationalHypotheticalOrQuestion(
  text: string,
  _history?: Array<{ role: 'user' | 'assistant'; content: string }>
): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (/(?:别打开|不要打开|别去|不要去|不用打开|不用放|不是让你|别老是|不要像|不希望.{0,8}(?:自动|乱|像))/.test(clean)) {
    return true;
  }
  if (
    /(?:我想做一个|我要做一个|正在开发|正在设计|构想|思路|讨论一下|如果能|比如|例如|像.+一样|既能.+又能|不仅.+还能|我希望它(?:能够?)?|设计一个|打造一个|评估一下)/i.test(
      clean
    )
  ) {
    return true;
  }
  if (
    /(?:能学啥|有什么用|是什么|什么意思|为什么|怎么样|好用吗|原理|区别|介绍)/.test(clean) &&
    !/^(打开|进入|切换|播放|放|听|看|读|找|带我去)/.test(clean)
  ) {
    return true;
  }
  return false;
}

function extractMusicQuery(raw: string): string {
  if (/轻音乐|纯音乐|安静|舒缓|放松|助眠|睡眠|冥想|治愈/.test(raw)) return 'ambient';
  if (/钢琴|古典|月光|德彪西|莫扎特|贝多芬/.test(raw)) return 'piano';
  if (/学习|专注|工作|自习|阅读/.test(raw)) return 'lofi';
  if (/吉他|民谣/.test(raw)) return 'acoustic';
  if (/电子|电音|动感|运动|跑步/.test(raw)) return 'electronic';
  if (/合成|浪潮|赛博/.test(raw)) return 'synthwave';

  const cleaned = raw
    .replace(
      /(我想|我要|帮我|请帮我|给我|麻烦|请|能不能|可以|吗|吧|啊|呢|了|的|随便|随机|自动|去|打开那个|打开|开启|开一下|进入|切换到|切到|调出|爬取|爬群|爬一首|爬点|找一首|找点|找个|播放|放一首|放首|放点|来一首|来首|来点|听一首|听首|听点|听歌|听音乐|放歌|放音乐|开音乐|那个|一点|一首|好听|首歌|歌曲|音乐|曲子|曲|play|open|start|launch|some|song|music|listen to|track)/gi,
      ' '
    )
    .replace(/[，。！？、,.!?]/g, ' ')
    .trim();
  if (cleaned.length <= 1 || /^(歌|音乐|曲子|曲|一下|点)$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function extractDocumentaryQuery(raw: string): string {
  const lower = raw.toLowerCase();
  const cleaned = raw
    .replace(
      /(我想|我要|帮我|请帮我|给我|麻烦|随便|随机|自动|去看|看那个|看个|看一部|看部|打开那个|打开|搜索一个|搜索|搜一个|搜一下|找一个|找部|看|纪录片|记录片|电影|视频|片子|影视|的|关于|吧|啊|documentary|watch|movie|video|film|about|on)/gi,
      ' '
    )
    .replace(/[，。！？、,.!?]/g, ' ')
    .trim();

  if (cleaned.length >= 2) {
    return `${cleaned} ${lower.includes('documentary') ? 'documentary' : '纪录片'}`;
  }
  if (lower.includes('电影') || lower.includes('科幻') || lower.includes('movie') || lower.includes('film')) {
    return '宇宙 科幻 电影 解说';
  }
  const idx = Math.floor(Math.random() * RANDOM_DOCUMENTARY_TOPICS.length);
  return RANDOM_DOCUMENTARY_TOPICS[idx];
}

function extractMovieQuery(raw: string): string {
  let q = raw
    .replace(/^(帮我|请|麻烦|我想|我要|给我|能不能|可以|你能|你帮我)?\s*(找|搜|搜索|推荐|想找|想看|有没有|看)?\s*(一下|一?[部个]|几部|好看的)?\s*/i, '')
    .replace(/(的)?(电影|电视剧|剧集|剧|片子|片|作品)$/i, '')
    .replace(/[。！!？?，,、\s]+$/g, '')
    .trim();
  // 「周星驰的喜剧」→ 保留人名 + 类型词
  q = q.replace(/的(?=(喜剧|动作片|科幻片|爱情片|悬疑片|恐怖片|动画片|战争片|剧情片|电影|电视剧|剧)$)/, ' ').trim();
  if (!q || /^(电影|电视剧|剧|片|作品|好看的|好看|好看的电影|好看的剧)$/.test(q)) return '';
  return q.slice(0, 60);
}

export function parseInstantAgentAction(
  text: string,
  isZh: boolean,
  history?: Array<{ role: 'user' | 'assistant'; content: string }>
): OneAgentAction | null {
  const raw = text.trim();
  if (!raw) return null;
  if (isConversationalHypotheticalOrQuestion(raw, history)) return null;
  const lower = raw.toLowerCase();

  // 真浏览器守卫（2026-11-29 Boss 定版）：用户明确说「真浏览器/云端浏览器/你的浏览器」时，
  // 确定性预路由绝不能抢先开小浏览器——返回 null 交给模型/执行引擎走 vps_browser_act
  // （云端真 Chromium）。没说真浏览器时行为与改动前一致（小浏览器照常）。
  if (/真浏览器|云端浏览器|你的浏览器|云端真浏览器|真\s*chromium|cloud\s*browser|real\s*browser/i.test(raw)) {
    return null;
  }

  if (
    /停止播放|停止放歌|停止音乐|别放了|别播了|别放歌|别唱了|关掉音乐|关闭音乐|关闭播放|关了音乐|把音乐关|把歌关|把音乐停|把歌停|停一下|不听了|不要听了|暂停播放|暂停音乐|stop playing|stop music|stop the music|turn off music|pause music|^pause$/i.test(
      raw
    )
  ) {
    return {
      type: 'play_music',
      control: 'stop',
      reply: isZh ? '好的，先为你把音乐停下来啦。' : 'Got it, pausing the music for you.',
    };
  }
  if (/继续播放|继续放歌|继续放|继续听|接着放|接着播|恢复播放|恢复音乐|再放音乐|resume music|resume playing|continue playing/i.test(raw)) {
    return {
      type: 'play_music',
      control: 'resume',
      reply: isZh ? '好呀，继续为你播放音乐！' : 'Sure thing, resuming your music!',
    };
  }
  if (/下一首|下一曲|换一首|换首歌|换个歌|切歌|不好听|换一个歌|next song|next track|skip track/i.test(raw)) {
    return { type: 'play_music', control: 'next', reply: isZh ? '收到，马上切到下一首～' : 'Skipping to the next track!' };
  }
  if (/上一首|上一曲|previous song|previous track/i.test(raw)) {
    return { type: 'play_music', control: 'prev', reply: isZh ? '好的，回到上一首歌。' : 'Going back to the previous track.' };
  }

  if (
    /听歌|听首歌|听点歌|想听歌|放歌|放首歌|放点歌|放音乐|听音乐|播放音乐|开音乐|来首歌|来点音乐|来一首|放一首|听一首|打开.*音乐|开启.*音乐|进入.*音乐|去.*音乐|听钢琴|放钢琴|听轻音乐|放轻音乐|听纯音乐|爬.*歌|play.*(song|music|track)|open.*music|listen to music/i.test(
      raw
    )
  ) {
    const query = extractMusicQuery(raw);
    return {
      type: 'play_music',
      query,
      crawl: true,
      reply: query
        ? isZh
          ? `好呀，正在打开音乐空间为你找 ${query} 来听。`
          : `Opening Music Space and playing ${query} for you!`
        : isZh
          ? '好呀，马上打开音乐空间为你放首歌。'
          : 'Opening Music Space and starting a track for you!',
    };
  }

  if (
    /搜剧|找片|找电影|找电视剧|找剧|找.*(?:电影|电视剧|剧集|剧|喜剧|动作片|科幻片|爱情片|悬疑片|恐怖片|动画片|战争片|剧情片)|搜.*(?:电影|电视剧|剧集|剧)|推荐.*(?:电影|电视剧|剧集|剧|片)|想看.*(?:电影|电视剧|剧集|剧)|有没有.*(?:电影|电视剧|剧集|剧|片)|search.*(?:movie|tv show|film)|find.*(?:movie|tv show|film)|recommend.*(?:movie|tv show|film)/i.test(
      raw
    )
  ) {
    const query = extractMovieQuery(raw);
    if (query) {
      return {
        type: 'search_movies',
        query,
        reply: isZh ? `好，我去视频中心帮你找「${query}」。` : `Searching the video centre for "${query}".`,
      };
    }
  }

  if (/纪录片|记录片|看电影|看视频|看大片|看片|影院|星环影院|documentary|watch.*(movie|video|film|doc)/i.test(raw)) {
    const query = extractDocumentaryQuery(raw);
    const platform = /b站|bilibili/i.test(raw) ? 'bilibili' : /youtube/i.test(raw) ? 'youtube' : 'all';
    return {
      type: 'watch_documentary',
      query,
      platform,
      randomPick: true,
      reply: isZh
        ? `太棒了，带你去星环影院看 ${query}。`
        : `Awesome! Opening Saturn Cinema for ${query}.`,
    };
  }

  if (
    /(关掉|关闭|关上|关了|关了吧).{0,6}(小)?浏览器|把(小)?浏览器关|浏览器关(掉|了|上|吧)|不用看(了|这个|那个)?(浏览器|页面|视频|网页)|close (the )?browser/i.test(
      raw
    )
  ) {
    return {
      type: 'close_browser',
      reply: isZh ? '好，浏览器关了' : 'Browser closed',
    };
  }

  if (/^(帮我|请)?(上网|用浏览器|在浏览器)?(查一下|搜一下|搜索|百度一下|谷歌一下)/.test(raw) || /打开浏览器/i.test(raw)) {
    const q = raw
      .replace(/^(帮我|请)?(上网|用浏览器|在浏览器)?(查一下|搜一下|搜索|百度一下|谷歌一下|打开浏览器)/i, '')
      .trim();
    if (q) {
      return {
        type: 'browser_search',
        query: q,
        reply: isZh ? `好的，正在用你手机的浏览器帮你搜索 ${q}。` : `Searching for ${q} in your browser.`,
      };
    }
    return {
      type: 'browser_search',
      query: '',
      reply: isZh ? '好，浏览器已经给你打开啦，想查点什么？' : 'Browser opened—what shall we look up?',
    };
  }

  if (/深色模式|暗黑模式|黑夜模式|夜间模式|太亮了|有点刺眼|dark mode/i.test(raw)) {
    return { type: 'set_theme', theme: 'dark', reply: isZh ? '这就帮你换成柔和护眼的深色模式，看屏幕会舒服很多。' : 'Switched to dark mode—much easier on your eyes.' };
  }
  if (/浅色模式|明亮模式|白天模式|日间模式|light mode/i.test(raw)) {
    return { type: 'set_theme', theme: 'light', reply: isZh ? '好呀，换成清透敞亮的浅色模式啦。' : 'Switched to a bright, crisp light mode.' };
  }
  if (/切换英文|换成英文|用英文|english mode|switch to english/i.test(raw)) {
    return { type: 'set_language', lang: 'en', reply: 'All set—switched everything over to English for you.' };
  }
  if (/切换中文|换成中文|用中文|chinese mode|switch to chinese/i.test(raw)) {
    return { type: 'set_language', lang: 'zh', reply: '好嘞，已经换回中文啦，聊起来更亲切。' };
  }

  if (/带我去|飞到|飞往|定位到|去看看/.test(raw)) {
    for (const p of PLACE_COORDS) {
      if (p.names.some((n) => lower.includes(n))) {
        return {
          type: 'fly_to',
          lat: p.lat,
          lng: p.lng,
          place: isZh ? p.zh : p.en,
          reply: isZh ? `系好安全带，这就带你飞去${p.zh}看看！` : `Here we go—flying over to ${p.en} right now!`,
        };
      }
    }
  }

  const navRules: Array<{ test: RegExp; tab: string; zh: string; en: string }> = [
    { test: /多邻国|多林国|语言学习|学英语|学语言|英语引擎|阿拉伯语|duolingo|arabic|english learning|language center|language learning/i, tab: 'arabic-learning', zh: '语言学习中心', en: 'Language Center' },
    { test: /信息与通话|打开信息|打开消息|发消息|通话|私信|chat|messenger|messages/i, tab: 'chat', zh: '信息与通话', en: 'Messages' },
    { test: /发现|动态|广场|feed|discover/i, tab: 'feed', zh: '发现动态', en: 'Discover' },
    { test: /音乐馆|音乐空间|音乐中心|打开音乐|music/i, tab: 'venus', zh: '音乐空间', en: 'Music Space' },
    { test: /影视中心|视频中心/i, tab: 'video', zh: '影视视频中心', en: 'Video Center' },
    { test: /图书馆|书库|看书|读书|library/i, tab: 'library', zh: '书库', en: 'Library' },
    { test: /宇宙|星空|太阳系|universe/i, tab: 'universe', zh: '3D 宇宙引擎', en: 'Universe Engine' },
    { test: /天文台|月球|observatory|moon/i, tab: 'moon', zh: '天文观测台', en: 'Observatory' },
    { test: /全网索引|水星搜索|mercury/i, tab: 'mercury', zh: '全网索引', en: 'Global Index' },
    { test: /知识图谱|knowledge/i, tab: 'knowledge', zh: '全域知识图谱', en: 'Knowledge Universe' },
    { test: /智能中枢|智能工作台|ai工作台|ai hub/i, tab: 'aihub', zh: 'ONE AI', en: 'AI Hub' },
    { test: /爬虫|采集中心|crawler/i, tab: 'crawler', zh: '采集网络中枢', en: 'Crawler Hub' },
    { test: /网络中心|代理|vpn|network/i, tab: 'network', zh: '网络中心', en: 'Network Center' },
    { test: /社区|聚落|community/i, tab: 'community', zh: '数字社区', en: 'Communities' },
    { test: /创作中心|写文章|creator/i, tab: 'creator', zh: '创作中心', en: 'Creator Studio' },
    { test: /游戏中心|玩游戏|game/i, tab: 'game', zh: '游戏中心', en: 'Game Center' },
    { test: /品牌|brand/i, tab: 'brand', zh: '品牌视觉系统', en: 'Brand System' },
    { test: /回到首页|打开首页|回首页|主页|地球|回到桌面|home|globe/i, tab: 'globe', zh: '首页', en: 'Home' },
  ];

  for (const r of navRules) {
    if (r.test.test(raw)) {
      return {
        type: 'navigate_tab',
        tab: r.tab,
        reply: isZh ? `走，已经带你来到${r.zh}啦。` : `Here we are—opened ${r.en} for you.`,
      };
    }
  }

  return null;
}

export function matchPureSocialBanter(text: string, isZh: boolean): string | null {
  const raw = text.trim();
  const lower = raw.toLowerCase();

  if (/^(你好|您好|哈喽|嗨|在吗|在不在|喂|one|wan|hello|hi|hey)[!！?？。~～呀啊哦啦哇]*$/i.test(raw)) {
    return isZh
      ? '我在呢，一直都在听着你说话。今天过得怎么样，想聊点什么呀？'
      : 'Hey, I am right here with you. How is your day feeling so far?';
  }
  if (/你在干嘛|干嘛呢|做什么呢|忙什么|在忙吗|在干什么|what are you doing/i.test(raw)) {
    return isZh
      ? '正安安静静等着你开口呢。你现在是想随便聊聊、看会儿书，还是听首舒服的歌放松一下？'
      : 'Just right here waiting for you. Feel like chatting, reading a bit, or putting on something relaxing?';
  }
  if (/^(早安|早上好|good morning)[!！。~～]*$/i.test(raw)) {
    return isZh
      ? '早安呀！睡得好不好？新的一天慢慢来，想先听首轻快的歌，还是随便聊两句？'
      : 'Good morning! Hope you slept well—how do you want to ease into the day?';
  }
  if (/^(晚安|要睡了|去睡觉|good night)[!！。~～]*$/i.test(raw)) {
    return isZh
      ? '晚安呀，今天辛苦了。闭上眼好好睡一觉，明天醒来我还在。'
      : 'Good night, get some deep, peaceful rest—I will be right here tomorrow.';
  }
  if (/好累|累死了|心累|不开心|难过|伤心|委屈|压力好大|心情不好|烦死了|焦虑|孤单|tired|sad|stressed|lonely/i.test(raw)) {
    return isZh
      ? '听着都让人心疼，今天真的辛苦你了。先别硬撑着，想和我吐槽几句，还是我放首轻柔点的音乐静静陪你一会儿？'
      : 'That really sounds heavy—I am right here with you. Want to vent a little, or shall I put on some soft music so you can just breathe?';
  }
  if (/^(开心|好开心|高兴|太好了|哈哈|happy|awesome)[!！。~～]*$/i.test(raw)) {
    return isZh
      ? '哇，听你这么一说我也跟着笑起来了！快说说是什么好事情，让我一起沾沾这份好心情。'
      : 'Hearing that makes me smile too! Tell me what brightened your day!';
  }
  if (/^(谢谢|感谢|谢谢你|thanks|thank you)[!！。~～]*$/i.test(lower)) {
    return isZh ? '跟我客气什么呀，能帮上你我可高兴了，随时叫我就行。' : 'Anytime at all—I am genuinely glad to help!';
  }
  return null;
}

export function resolveConversationalFallback(text: string, isZh: boolean, _errorHint?: string): string {
  const exact = solvePrecisionQuery(text, isZh);
  if (exact) {
    return exact.answer;
  }
  const banter = matchPureSocialBanter(text, isZh);
  if (banter) return banter;
  return isZh
    ? '我在认真听着呢。你直接接着往下说就好，不管是要聊天、练口语、找书看还是放首音乐，我都在旁边陪着你。'
    : 'I am right here listening—go ahead and tell me what is on your mind, whether you want to chat, practice a language, read, or listen to music.';
}

export async function resolveNaturalAgentAction(text: string, isZh: boolean): Promise<OneAgentAction> {
  const instant = parseInstantAgentAction(text, isZh);
  if (instant) return instant;
  return { type: 'none' };
}
