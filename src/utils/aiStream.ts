import { normalizeOfficialVideoEmbedUrl } from './officialVideoEmbed.ts';
export interface AIRecalledMemorySummary {
  id: string;
  category: string;
  summary: string;
}

export interface AIResearchSource {
  title: string;
  url: string;
}

export interface AIWorkspaceAction {
  openUrl?: string;
  openLabel?: string;
  searchQuery?: string;
  createdFile?: {
    name: string;
    downloadUrl: string;
    size: number;
  };
}

export interface AIInlineMediaEpisode {
  label: string;
  streamUrl: string;
  episodeNumber?: number;
}

export interface AIInlineMediaPlayer {
  id: string;
  title: string;
  embedUrl?: string;
  streamUrl?: string;
  posterUrl?: string;
  category: '4k' | 'arabic_news' | 'vod' | 'site_video';
  language: 'en' | 'ar' | 'zh';
  quality?: '4K';
  episodes?: AIInlineMediaEpisode[];
  selectedEpisode?: string;
}

const BLOCKED_MEDIA_HOSTS = new Set([
  'localhost', 'ffzyplayer.com', 'lziplayer.com', 'jsjiexi.com',
  'jisuzyjx.com', 'jisuzyjiexi.com', 'jx.xllmcms.com', 'jx.wujinkk.com',
]);

function safeDirectVideoUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password) return null;
    if (BLOCKED_MEDIA_HOSTS.has(host) || host.endsWith('.local') || host.endsWith('.internal')) return null;
    if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':')) return null;
    if (!/\.(?:m3u8|mp4)$/i.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function safePosterUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 2048) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
    if (BLOCKED_MEDIA_HOSTS.has(url.hostname.toLowerCase())) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function parseAIInlineMediaPlayer(value: unknown): AIInlineMediaPlayer | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const item = value as Record<string, unknown>;
  if (typeof item.id !== 'string' || typeof item.title !== 'string') return undefined;

  if (item.category === 'vod') {
    const streamUrl = safeDirectVideoUrl(item.streamUrl);
    if (!streamUrl || item.language !== 'zh') return undefined;
    const episodes = Array.isArray(item.episodes)
      ? item.episodes
          .filter((episode): episode is Record<string, unknown> => Boolean(episode) && typeof episode === 'object')
          .map((episode) => ({
            label: (typeof episode.label === 'string' ? episode.label : '播放').slice(0, 80),
            streamUrl: safeDirectVideoUrl(episode.streamUrl) || '',
            ...(Number(episode.episodeNumber) > 0 ? { episodeNumber: Number(episode.episodeNumber) } : {}),
          }))
          .filter((episode) => Boolean(episode.streamUrl))
          .slice(0, 80)
      : [];
    return {
      id: item.id.slice(0, 64),
      title: item.title.slice(0, 120),
      category: 'vod',
      language: 'zh',
      streamUrl,
      ...(safePosterUrl(item.posterUrl) ? { posterUrl: safePosterUrl(item.posterUrl) } : {}),
      episodes,
      selectedEpisode: (typeof item.selectedEpisode === 'string' ? item.selectedEpisode : episodes[0]?.label || '播放').slice(0, 80),
    };
  }

  if (item.category === 'site_video') {
    const embedUrl = normalizeOfficialVideoEmbedUrl(item.embedUrl);
    if (!embedUrl || item.language !== 'zh') return undefined;
    return {
      id: item.id.slice(0, 64),
      title: item.title.slice(0, 120),
      embedUrl,
      category: 'site_video',
      language: 'zh',
      ...(safePosterUrl(item.posterUrl) ? { posterUrl: safePosterUrl(item.posterUrl) } : {}),
      ...(typeof item.selectedEpisode === 'string' ? { selectedEpisode: item.selectedEpisode.slice(0, 80) } : {}),
    };
  }

  if (typeof item.embedUrl !== 'string' ||
      (item.category !== '4k' && item.category !== 'arabic_news') ||
      (item.language !== 'en' && item.language !== 'ar')) return undefined;

  try {
    const url = new URL(item.embedUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'www.youtube-nocookie.com') return undefined;
    if (item.category === '4k') {
      if (url.pathname !== '/embed/yMMTtY_L-y0' ||
          [...url.searchParams.keys()].some((key) => !['autoplay', 'mute'].includes(key))) return undefined;
    } else {
      const allowedChannels = new Set([
        'UCelk6aHijZq-GJBBB9YpReA',
        'UC30ditU5JI16o5NbFsHde_Q',
        'UCdTyuXgmJkG_O8_75eqej-w',
      ]);
      if (url.pathname !== '/embed/live_stream' ||
          !allowedChannels.has(url.searchParams.get('channel') || '') ||
          [...url.searchParams.keys()].some((key) => key !== 'channel')) return undefined;
    }
  } catch {
    return undefined;
  }

  return {
    id: item.id.slice(0, 64),
    title: item.title.slice(0, 120),
    embedUrl: item.embedUrl,
    category: item.category,
    language: item.language,
    ...(item.quality === '4K' ? { quality: '4K' as const } : {}),
  };
}

export interface AIStreamResult {
  reply?: string;
  tokens?: number;
  model?: string;
  sessionId?: string;
  intent?: string;
  recalledMemories?: AIRecalledMemorySummary[];
  researchSources?: AIResearchSource[];
  workspaceAction?: AIWorkspaceAction;
  savedMemories?: Array<{ action: string; summary: string }>;
  movieResults?: import('../types/index.ts').MovieCardItem[];
  mediaPlayer?: AIInlineMediaPlayer;
  /** 里程碑② 自主执行引擎：已执行步骤摘要与待客户端执行的动作（旧服务端不返回，全部可选） */
  agentSteps?: Array<{ step: number; tool: string; ok: boolean }>;
  clientToolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
  /** 生图工具产出的图片（服务端生成，前端在聊天里显示） */
  generatedImages?: Array<{ url: string; fileName?: string }>;
  confirmRequest?: { tool: string; summary: string; confirmToken: string };
  /** 里程碑③ 任务持久化：任务 id 与状态（旧服务端不返回，全部可选） */
  taskId?: string;
  taskStatus?: 'pending' | 'running' | 'waiting_confirm' | 'paused' | 'failed' | 'completed' | 'cancelled';
  waitingConfirm?: boolean;
}

/** 里程碑② 自主执行进度事件（NDJSON agent_step 行） */
export interface AIAgentStepEvent {
  type: 'agent_step';
  step: number;
  tool?: string;
  status: 'started' | 'done' | 'failed' | 'confirm_required' | 'planning' | 'finished';
  label: string;
  /** ONE NEXT §6.3：真实耗时（毫秒），done/failed 携带 */
  durationMs?: number;
  /** ONE NEXT §6.3：真实结果摘要，前端可展开 */
  detail?: string;
  /** ONE NEXT §6.3：显式规划的真实计划步骤，planning 事件携带 */
  plan?: Array<{ tool?: string; label: string }>;
}

export interface AIResearchProgress {
  stage: 'search' | 'results' | 'open' | 'read' | 'done';
  query?: string;
  url?: string;
  title?: string;
  results?: Array<{ title: string; url: string; snippet?: string }>;
}

/** 带 HTTP 状态与可重试标记的 AI 请求错误（调用方可据此自动重试瞬时故障，如部署重启的 520/502） */
export interface AIRequestError extends Error {
  status?: number;
  retryable?: boolean;
}

function makeAiError(message: string, status?: number, retryable = false): AIRequestError {
  const err = new Error(message) as AIRequestError;
  err.status = status;
  err.retryable = retryable;
  return err;
}

/** 把 HTTP 状态码翻成用户能看懂的中文人话，绝不把英文原始报错甩给用户 */
export function friendlyAiHttpError(status: number, serverError?: unknown): AIRequestError {
  const serverText = typeof serverError === 'string' ? serverError.trim() : '';
  const serverIsChinese = /[一-鿿]/.test(serverText);
  if (status === 413) {
    return makeAiError('图片太大了，没发出去。换一张小一点的图再发一次。', status, false);
  }
  if (status === 429) {
    return makeAiError(serverIsChinese ? serverText : '请求太频繁了，稍等一下再试。', status, true);
  }
  if (status === 409) {
    return makeAiError(serverIsChinese ? serverText : '上一条还在处理中，稍等几秒再试。', status, true);
  }
  if ([502, 503, 504, 520, 522, 524].includes(status)) {
    // 部署重启/源站瞬时不可用：可重试，调用方会自动再试
    return makeAiError('服务器正在重启或网络不稳，正在自动重试…', status, true);
  }
  if (status >= 500) {
    return makeAiError('服务器开小差了，正在自动重试…', status, true);
  }
  if (serverIsChinese && serverText) return makeAiError(serverText, status, false);
  return makeAiError('没发成功，再试一次。', status, false);
}

export async function readAIStream(
  response: Response,
  onDelta: (delta: string) => void,
  onProgress?: (progress: AIResearchProgress) => void,
  onAgentStep?: (event: AIAgentStepEvent) => void
): Promise<AIStreamResult> {
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw friendlyAiHttpError(response.status, data?.error);
  }

  if (response.headers.get('content-type')?.includes('application/json')) {
    const data = await response.json();
    if (!data.success || typeof data.reply !== 'string') {
      const serverText = typeof data.error === 'string' ? data.error.trim() : '';
      throw makeAiError(/[一-鿿]/.test(serverText) && serverText ? serverText : '回复没收到，再试一次。', response.status, true);
    }
    onDelta(data.reply);
    return {
      reply: data.reply,
      tokens: data.tokens,
      model: data.model,
      sessionId: typeof data.sessionId === 'string' ? data.sessionId : undefined,
      intent: typeof data.intent === 'string' ? data.intent : undefined,
      recalledMemories: Array.isArray(data.recalledMemories) ? data.recalledMemories : undefined,
      researchSources: Array.isArray(data.researchSources) ? data.researchSources : undefined,
      workspaceAction: data.workspaceAction && typeof data.workspaceAction === 'object' ? data.workspaceAction : undefined,
      savedMemories: Array.isArray(data.savedMemories) ? data.savedMemories : undefined,
      movieResults: Array.isArray(data.movieResults) ? data.movieResults : undefined,
      mediaPlayer: parseAIInlineMediaPlayer(data.mediaPlayer),
      agentSteps: Array.isArray(data.agentSteps) ? data.agentSteps : undefined,
      clientToolCalls: Array.isArray(data.clientToolCalls) ? data.clientToolCalls : undefined,
      generatedImages: Array.isArray(data.generatedImages) ? data.generatedImages : undefined,
      confirmRequest: data.confirmRequest && typeof data.confirmRequest === 'object' ? data.confirmRequest : undefined,
      taskId: typeof data.taskId === 'string' ? data.taskId : undefined,
      taskStatus: typeof data.taskStatus === 'string' ? data.taskStatus : undefined,
      waitingConfirm: data.waitingConfirm === true ? true : undefined,
    };
  }

  if (!response.body) throw makeAiError('回复没收到，再试一次。', response.status, true);

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let completed = false;
  let result: AIStreamResult = {};
  // 首个真实内容（delta/progress/agent_step）的截止时间：服务端每 3.5s 发 ping 保活，
  // 若模型链路整段卡死（多模型依次超时），ping 会一直来、前端空等无上限。
  // 30s 内没有任何真实内容就判定链路假死，取消读取交调用方重试/报错；
  // 收到第一个真实内容后解除（长任务靠 agent_step/progress 持续报活，不误杀）。
  const FIRST_CONTENT_TIMEOUT_MS = 30_000;
  let sawContent = false;
  const firstContentDeadline = Date.now() + FIRST_CONTENT_TIMEOUT_MS;

  const processLine = (line: string) => {
    if (!line.trim()) return;
    let chunk: any;
    try {
      chunk = JSON.parse(line);
    } catch {
      return; // 损坏/半截帧直接跳过，别让一行坏数据杀掉整轮回复
    }
    if (chunk.ping) return;
    if (chunk.error) {
      const raw = String(chunk.error);
      throw makeAiError(/[一-鿿]/.test(raw) ? raw : '回复中断了，再试一次。', undefined, true);
    }
    if (chunk.progress && typeof chunk.progress === 'object' && typeof chunk.progress.stage === 'string') {
      sawContent = true;
      onProgress?.(chunk.progress as AIResearchProgress);
    }
    if (chunk.agent_step && typeof chunk.agent_step === 'object' && typeof chunk.agent_step.label === 'string') {
      sawContent = true;
      onAgentStep?.(chunk.agent_step as AIAgentStepEvent);
    }
    if (typeof chunk.delta === 'string') {
      sawContent = true;
      onDelta(chunk.delta);
    }
    if (chunk.done) {
      completed = true;
      result = {
        reply: typeof chunk.reply === 'string' ? chunk.reply : undefined,
        tokens: chunk.tokens,
        model: chunk.model,
        sessionId: typeof chunk.sessionId === 'string' ? chunk.sessionId : undefined,
        intent: typeof chunk.intent === 'string' ? chunk.intent : undefined,
        recalledMemories: Array.isArray(chunk.recalledMemories) ? chunk.recalledMemories : undefined,
        researchSources: Array.isArray(chunk.researchSources) ? chunk.researchSources : undefined,
        workspaceAction: chunk.workspaceAction && typeof chunk.workspaceAction === 'object' ? chunk.workspaceAction : undefined,
        savedMemories: Array.isArray(chunk.savedMemories) ? chunk.savedMemories : undefined,
        movieResults: Array.isArray(chunk.movieResults) ? chunk.movieResults : undefined,
        mediaPlayer: parseAIInlineMediaPlayer(chunk.mediaPlayer),
        agentSteps: Array.isArray(chunk.agentSteps) ? chunk.agentSteps : undefined,
        clientToolCalls: Array.isArray(chunk.clientToolCalls) ? chunk.clientToolCalls : undefined,
        generatedImages: Array.isArray(chunk.generatedImages) ? chunk.generatedImages : undefined,
        confirmRequest: chunk.confirmRequest && typeof chunk.confirmRequest === 'object' ? chunk.confirmRequest : undefined,
        taskId: typeof chunk.taskId === 'string' ? chunk.taskId : undefined,
        taskStatus: typeof chunk.taskStatus === 'string' ? chunk.taskStatus : undefined,
        waitingConfirm: chunk.waitingConfirm === true ? true : undefined,
      };
    }
  };

  // 服务端每 3.5s 发 ping 心跳；但生产反代会整段缓冲 NDJSON（2026-12-01 实证：心跳与正文
  // 全在响应结束时才到达），「收不到字节」≠连接假死。空闲上限须大于服务端最坏总时长
  // （双模型故障转移+路由兜底可达 ~2 分钟），取 180s 只兜真死连接，避免误杀慢回复无限重试。
  const READ_IDLE_TIMEOUT_MS = 180_000;
  try {
    while (true) {
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      // 未见真实内容时，单次等待上限取「35s 空闲」与「首内容截止剩余」较小者
      const firstContentWaitMs = sawContent
        ? READ_IDLE_TIMEOUT_MS
        : Math.min(READ_IDLE_TIMEOUT_MS, Math.max(1_000, firstContentDeadline - Date.now()));
      const readRes = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          idleTimer = setTimeout(() => {
            void reader.cancel().catch(() => {});
            reject(
              makeAiError(
                sawContent ? '网络响应超时，正在自动重试…' : '等了太久没回应，正在自动重试…',
                undefined,
                true
              )
            );
          }, firstContentWaitMs);
        }),
      ]).finally(() => {
        if (idleTimer) clearTimeout(idleTimer);
      });
      const { value, done } = readRes;
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line);
      if (!sawContent && !done && Date.now() > firstContentDeadline) {
        void reader.cancel().catch(() => {});
        throw makeAiError('等了太久没回应，正在自动重试…', undefined, true);
      }
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
  if (buffer.trim()) processLine(buffer);
  if (!completed) throw makeAiError('回复中断了，正在自动重试…', undefined, true);
  return result;
}
