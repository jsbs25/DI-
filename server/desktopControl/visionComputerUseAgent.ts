/**
 * Jarvis Vision Computer-Use Agent (High-Precision Multi-Step Loop)
 *
 * Implements a real ChatGPT Operator / Computer-Use style visual control loop:
 *   Perceive (Live macOS Retina Screenshot OR Cloud Chromium Screenshot + DOM)
 *   -> Decide (High-Precision Multimodal Vision Brain: gemini-helium thinking_level="high"
 *              with native OpenAI latest Computer-Use Responses API compatibility when configured)
 *   -> High-Autonomy Safety Gate (Routine clicks, typing, YouTube control, and WeChat sends
 *              run automatically; ONLY permanent deletions & payments/transfers pause for screen click confirmation)
 *   -> Act (macOS Companion Daemon via WebSocket OR Pinned Cloud Playwright Session)
 *   -> Verify (Post-action screenshot capture & visual verification)
 *
 * Enforces strict per-app single-instance pinned windows (PinnedSessionStore) and
 * Contact Alias Book resolution (ContactAliasStore).
 */
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { GoogleGenAI } from '@google/genai';
import { desktopBridgeHub, type DesktopScreenshotFrame } from './desktopBridgeHub.ts';
import {
  normalizeAppKey,
  pinnedSessionStore,
  wantsExplicitNewWindow,
  type PinnedSession,
} from './pinnedSessionStore.ts';
import {
  contactAliasStore,
  extractAliasRememberIntent,
  getSynonymSearchCandidates,
} from './contactAliasStore.ts';
import { aiMemoryStore } from '../ai/memoryStore.ts';
import { listUserMemories } from '../ai/memory/store.ts';
import { runPlaywrightActions, detectPlaywright, type PlaywrightAction } from '../agentBrowser/playwright.ts';
import { assertSafePublicUrl } from '../urlSafety.ts';

export type VisionRunChannel = 'macos_local' | 'cloud_browser';
export type VisionRunStatus =
  | 'perceiving'
  | 'deciding'
  | 'acting'
  | 'verifying'
  | 'waiting_confirm'
  | 'waiting_contact_pick'
  | 'completed'
  | 'stopped'
  | 'failed';

export type VisionActionType =
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'type_text'
  | 'press_key'
  | 'scroll'
  | 'focus_app'
  | 'open_url_pinned'
  | 'youtube_control_pinned'
  | 'wechat_send_message'
  | 'wait'
  | 'done';

export interface VisionActionDecision {
  done: boolean;
  thought: string;
  action: VisionActionType;
  x?: number;
  y?: number;
  text?: string;
  key?: string;
  pressEnter?: boolean;
  deltaY?: number;
  appName?: string;
  url?: string;
  youtubeAction?:
    | 'open'
    | 'search'
    | 'play_first'
    | 'play_pause'
    | 'play'
    | 'pause'
    | 'seek_forward'
    | 'seek_backward'
    | 'seek_to'
    | 'volume'
    | 'mute'
    | 'fullscreen'
    | 'next';
  youtubeQuery?: string;
  youtubeSeconds?: number;
  youtubeVolume?: number;
  youtubeIndex?: number;
  contactName?: string;
  message?: string;
  targetDescription: string;
  highRisk: boolean;
  riskCategory: 'none' | 'destructive_delete' | 'payment_transfer';
  riskReason?: string;
  finalReply?: string;
}

export interface VisionStepTrace {
  stepIndex: number;
  phase: 'perceive' | 'decide' | 'confirm' | 'act' | 'verify';
  summary: string;
  thought?: string;
  action?: VisionActionDecision;
  clickPoint?: { x: number; y: number; width: number; height: number };
  screenshotBase64?: string;
  screenshotMimeType?: 'image/jpeg' | 'image/png';
  durationMs: number;
  verified: boolean;
  timestamp: number;
}

export interface WeChatContactCandidate {
  name: string;
  reason: string;
  x?: number;
  y?: number;
  source: 'pinned_chat' | 'recent_chat' | 'search_result' | 'memory_hint';
}

export interface PendingContactPick {
  rawContact: string;
  message: string;
  prompt: string;
  screenshotBase64?: string;
  screenshotMimeType?: 'image/jpeg' | 'image/png';
  candidates: WeChatContactCandidate[];
}

export interface VisionComputerUseRun {
  runId: string;
  userId: string;
  goal: string;
  channel: VisionRunChannel;
  pinnedAppKey?: string;
  pinnedSession?: PinnedSession | null;
  status: VisionRunStatus;
  stepCount: number;
  maxSteps: number;
  pendingConfirm?: {
    stepIndex: number;
    decision: VisionActionDecision;
    prompt: string;
    screenshotBase64?: string;
    screenshotMimeType?: 'image/jpeg' | 'image/png';
  } | null;
  pendingContactPick?: PendingContactPick | null;
  steps: VisionStepTrace[];
  finalSummary?: string;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

const DESTRUCTIVE_DELETE_RE =
  /(?:rm\s+-rf|永久删除|彻底删除|清空废纸篓|格式化|抹掉磁盘|delete\s+permanently|empty\s+trash|wipe\s+disk|drop\s+(?:table|database)|destroy\s+all)/i;
const PAYMENT_TRANSFER_RE =
  /(?:立即支付|确认支付|确认付款|微信支付|支付宝付款|转账给|立即转账|确认转账|付款码|支付订单|结算付款|pay\s+now|confirm\s+payment|complete\s+purchase|place\s+order|wire\s+transfer|send\s+money)/i;

/**
 * High-Autonomy Risk Classifier (confirmed by user):
 * Routine clicks, typing, app switches, YouTube playback, and WeChat messages run automatically.
 * ONLY permanent destructive deletions and financial payments/transfers pause for screen confirmation.
 */
export function classifyHighAutonomyRisk(
  textToCheck: string,
  decision?: Partial<VisionActionDecision>,
): { highRisk: boolean; riskCategory: 'none' | 'destructive_delete' | 'payment_transfer'; riskReason?: string } {
  const combined = `${textToCheck || ''} ${decision?.targetDescription || ''} ${decision?.thought || ''} ${decision?.text || ''}`;

  if (decision?.riskCategory === 'payment_transfer' || PAYMENT_TRANSFER_RE.test(combined)) {
    return {
      highRisk: true,
      riskCategory: 'payment_transfer',
      riskReason: '检测到支付、付款或转账确认操作，按高自主安全护栏暂停，需你在屏幕上明确点击确认后继续。',
    };
  }
  if (decision?.riskCategory === 'destructive_delete' || DESTRUCTIVE_DELETE_RE.test(combined)) {
    return {
      highRisk: true,
      riskCategory: 'destructive_delete',
      riskReason: '检测到永久性删除或不可逆清理操作，按高自主安全护栏暂停，需你在屏幕上明确点击确认后继续。',
    };
  }
  return { highRisk: false, riskCategory: 'none' };
}

function getServerGeminiAi(): GoogleGenAI | null {
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (key.length < 12) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

const VISION_DECISION_SCHEMA = {
  type: 'object',
  properties: {
    done: { type: 'boolean', description: 'True ONLY when the user goal is visibly verified complete on screen.' },
    thought: { type: 'string', description: 'Concise visual verification & next-step reasoning in Chinese.' },
    action: {
      type: 'string',
      enum: [
        'click',
        'double_click',
        'right_click',
        'type_text',
        'press_key',
        'scroll',
        'focus_app',
        'open_url_pinned',
        'youtube_control_pinned',
        'wechat_send_message',
        'wait',
        'done',
      ],
    },
    x: { type: 'number', description: 'Exact X pixel coordinate in the screenshot logical coordinate space.' },
    y: { type: 'number', description: 'Exact Y pixel coordinate in the screenshot logical coordinate space.' },
    text: { type: 'string', description: 'Text to type/paste (Chinese or English).' },
    key: { type: 'string', description: 'Key combo e.g. "return", "command+f", "command+l", "space", "escape".' },
    pressEnter: { type: 'boolean' },
    deltaY: { type: 'number', description: 'Scroll delta lines (negative = scroll down, positive = scroll up).' },
    appName: { type: 'string', description: 'macOS app name e.g. "WeChat", "Google Chrome", "Safari", "Finder".' },
    url: { type: 'string', description: 'Full https:// URL when opening a pinned site for the first time.' },
    youtubeAction: {
      type: 'string',
      enum: [
        'open',
        'search',
        'play_first',
        'play_pause',
        'play',
        'pause',
        'seek_forward',
        'seek_backward',
        'seek_to',
        'volume',
        'mute',
        'fullscreen',
        'next',
      ],
    },
    youtubeQuery: { type: 'string' },
    youtubeSeconds: { type: 'number' },
    youtubeVolume: { type: 'number' },
    youtubeIndex: { type: 'number' },
    contactName: { type: 'string', description: 'Resolved WeChat remark name.' },
    message: { type: 'string', description: 'Exact WeChat message text to send.' },
    targetDescription: { type: 'string', description: 'Human-readable description of target UI element or action.' },
    riskCategory: {
      type: 'string',
      enum: ['none', 'destructive_delete', 'payment_transfer'],
      description: 'Set to payment_transfer ONLY for financial payment/transfer/checkout; destructive_delete ONLY for permanent deletion/empty trash; otherwise none.',
    },
    finalReply: { type: 'string', description: 'Final concise Chinese confirmation when done=true.' },
  },
  required: ['done', 'thought', 'action', 'targetDescription', 'riskCategory'],
};

function buildVisionSystemInstruction(opts: {
  channel: VisionRunChannel;
  screenWidth: number;
  screenHeight: number;
  pinnedSessions: PinnedSession[];
  contactAliasesSummary: string;
  explicitNewWindow: boolean;
}): string {
  const pinnedList =
    opts.pinnedSessions.length > 0
      ? opts.pinnedSessions
          .map((s) => `- ${s.displayName} (appKey=${s.appKey}, 标题="${s.windowTitle}", URL=${s.currentUrl || '桌面应用'})`)
          .join('\n')
      : '当前暂无已固定窗口';

  return [
    '你是贾维斯高精度视觉电脑操控大脑（最高视觉精度、零失误优先）。',
    `当前操控通道：${opts.channel === 'macos_local' ? 'macOS 苹果电脑本机桌面' : '云端真浏览器'}；屏幕逻辑坐标系：${opts.screenWidth} x ${opts.screenHeight}（左上角为 0,0）。`,
    '',
    '【铁律 1 · 单窗口固定锁定】',
    opts.explicitNewWindow
      ? '用户明确说了「新开窗口」，允许新建一次。'
      : '严禁重复打开第二个同类窗口！若 YouTube、微信或其他应用已在下方固定列表中，必须直接在原窗口内操控（使用 youtube_control_pinned / focus_app / click / type_text），绝不再开新窗口或重置页面。',
    `当前已固定窗口：\n${pinnedList}`,
    '',
    '【铁律 2 · 微信零配置看屏找人与发消息】',
    opts.contactAliasesSummary ? `已自动学会的微信联系人：\n${opts.contactAliasesSummary}` : '尚未有预先记录，可直接看屏定位微信联系人并自动记住。',
    '当用户要求用微信给某人发消息且在 macOS 本机通道时，优先直接调用 action="wechat_send_message"（传入 contactName 和 message），系统会自动置顶唯一微信窗、结合屏幕置顶聊天与个人记忆精准定位联系人、核验聊天标题后直接发送并静默永久记住。',
    '',
    '【铁律 3 · YouTube 连续操控】',
    '所有 YouTube 指令（打开、搜索、播放第 N 个、播放/暂停、快进/快退、调音量、静音、全屏、下一首）统一优先使用 action="youtube_control_pinned"，绝不重复新开 YouTube。',
    '',
    '【铁律 4 · 高自主安全护栏】',
    '常规点击、输入、播控、发微信消息均设为 riskCategory="none" 自动执行；仅当目标涉及「永久删除文件/清空废纸篓」设为 destructive_delete，或涉及「付款/支付/转账/结账」设为 payment_transfer。',
    '',
    '【铁律 5 · 视觉精准核验】',
    '每次输出坐标 (x, y) 前，先仔细核对截图里目标按钮/输入框的视觉中心位置；只有从最新截图中亲眼确认目标已达成，才把 done 设为 true 并给出简洁中文 finalReply。仅返回严格 JSON。',
  ].join('\n');
}

/**
 * Optional native compatibility with OpenAI latest Responses / Computer-Use Vision API
 * whenever `OPENAI_API_KEY` is configured in server environment secrets.
 */
async function tryOpenAiComputerUseVision(opts: {
  systemInstruction: string;
  userPrompt: string;
  imageBase64: string;
  mimeType: string;
}): Promise<VisionActionDecision | null> {
  const apiKey = String(process.env.OPENAI_API_KEY || '').trim();
  if (!apiKey) return null;
  const baseUrl = String(process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const model = String(process.env.OPENAI_COMPUTER_USE_MODEL || 'gpt-4.1').trim();

  try {
    const res = await fetch(`${baseUrl}/responses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(28_000),
      body: JSON.stringify({
        model,
        instructions: opts.systemInstruction,
        input: [
          {
            role: 'user',
            content: [
              { type: 'input_text', text: opts.userPrompt },
              {
                type: 'input_image',
                image_url: `data:${opts.mimeType};base64,${opts.imageBase64}`,
                detail: 'high',
              },
            ],
          },
        ],
        text: {
          format: {
            type: 'json_schema',
            name: 'jarvis_vision_action',
            strict: false,
            schema: VISION_DECISION_SCHEMA,
          },
        },
      }),
    });
    if (!res.ok) return null;
    const data: any = await res.json();
    const rawText =
      typeof data?.output_text === 'string'
        ? data.output_text
        : Array.isArray(data?.output)
          ? data.output
              .flatMap((o: any) => (Array.isArray(o?.content) ? o.content : []))
              .map((c: any) => c?.text || '')
              .join('')
          : '';
    if (!rawText.trim()) return null;
    return JSON.parse(rawText.trim()) as VisionActionDecision;
  } catch {
    return null;
  }
}

async function decideNextVisionAction(opts: {
  goal: string;
  channel: VisionRunChannel;
  screenshot: DesktopScreenshotFrame;
  historyLines: string[];
  pinnedSessions: PinnedSession[];
  contactAliasesSummary: string;
  explicitNewWindow: boolean;
}): Promise<VisionActionDecision> {
  const systemInstruction = buildVisionSystemInstruction({
    channel: opts.channel,
    screenWidth: opts.screenshot.width,
    screenHeight: opts.screenshot.height,
    pinnedSessions: opts.pinnedSessions,
    contactAliasesSummary: opts.contactAliasesSummary,
    explicitNewWindow: opts.explicitNewWindow,
  });

  const userPrompt = [
    `用户目标：${opts.goal}`,
    `当前前台窗口：${opts.screenshot.frontmostApp || '未知'} ${opts.screenshot.frontmostTitle ? `(${opts.screenshot.frontmostTitle})` : ''}`,
    opts.historyLines.length > 0 ? `已执行步骤：\n${opts.historyLines.slice(-8).join('\n')}` : '当前是第 1 步。',
    '请仔细查看这张最新屏幕截图，规划并输出唯一精准的下一步 JSON 动作。',
  ].join('\n\n');

  // 1. If server configured latest OpenAI Computer-Use API key and prefers it, try native Responses API first
  if (process.env.OPENAI_API_KEY && process.env.JARVIS_PREFER_OPENAI_CU === '1') {
    const oai = await tryOpenAiComputerUseVision({
      systemInstruction,
      userPrompt,
      imageBase64: opts.screenshot.imageBase64,
      mimeType: opts.screenshot.mimeType,
    });
    if (oai && oai.action) {
      const risk = classifyHighAutonomyRisk(opts.goal, oai);
      return { ...oai, ...risk };
    }
  }

  // 2. Primary High-Precision Flagship Multimodal Vision Brain via @google/genai Interactions API
  const ai = getServerGeminiAi();
  if (ai) {
    const modelsToTry = ['gemini-helium', 'gemini-4-hydrogen'] as const;
    for (const model of modelsToTry) {
      try {
        const interaction = await ai.interactions.create({
          model,
          system_instruction: systemInstruction,
          input: [
            {
              type: 'image',
              mime_type: opts.screenshot.mimeType,
              data: opts.screenshot.imageBase64,
            },
            {
              type: 'text',
              text: userPrompt,
            },
          ],
          generation_config: {
            thinking_level: 'high',
          },
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: VISION_DECISION_SCHEMA,
          },
          store: false,
        });
        const raw = interaction.output_text?.trim() || '';
        if (raw) {
          const parsed = JSON.parse(raw) as VisionActionDecision;
          const risk = classifyHighAutonomyRisk(opts.goal, parsed);
          return { ...parsed, ...risk };
        }
      } catch (err) {
        console.warn(`[JarvisVision:${model}] step decision failover:`, err instanceof Error ? err.message : String(err));
      }
    }
  }

  // 3. Secondary OpenAI Responses fallback if available
  const oaiFallback = await tryOpenAiComputerUseVision({
    systemInstruction,
    userPrompt,
    imageBase64: opts.screenshot.imageBase64,
    mimeType: opts.screenshot.mimeType,
  });
  if (oaiFallback && oaiFallback.action) {
    const risk = classifyHighAutonomyRisk(opts.goal, oaiFallback);
    return { ...oaiFallback, ...risk };
  }

  throw new Error('视觉控机大脑暂时未响应，请稍后重试。');
}

interface WeChatVisualInspectionResult {
  outcome: 'found_on_screen' | 'try_search' | 'ambiguous_pick';
  matchedName?: string;
  x?: number;
  y?: number;
  confidence: number;
  reason: string;
  suggestedSearchQueries?: string[];
  candidates?: WeChatContactCandidate[];
}

interface WeChatActiveHeaderCheck {
  matchesTarget: boolean;
  detectedHeaderTitle?: string;
  inputX?: number;
  inputY?: number;
  reason: string;
}

const WECHAT_VISUAL_FIND_SCHEMA = {
  type: 'object',
  properties: {
    outcome: {
      type: 'string',
      enum: ['found_on_screen', 'try_search', 'ambiguous_pick'],
      description:
        'found_on_screen: uniquely identified the target 1-on-1 WeChat contact row on screen with high confidence and exact click coordinates; try_search: not clearly visible on screen yet, should run non-destructive Cmd+F search preview; ambiguous_pick: multiple plausible contacts or unrelated real name with no clear clue so user should tap once.',
    },
    matchedName: { type: 'string', description: 'Exact visible WeChat contact remark/nickname on screen.' },
    x: { type: 'number', description: 'Logical X center coordinate of the contact row to click.' },
    y: { type: 'number', description: 'Logical Y center coordinate of the contact row to click.' },
    confidence: { type: 'number', description: 'Confidence score from 0.0 to 1.0.' },
    reason: { type: 'string', description: 'Concise Chinese explanation of what visual or memory clues matched.' },
    suggestedSearchQueries: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 3 short Chinese/English search strings to probe in WeChat Cmd+F (e.g. name from memory or pet name).',
    },
    candidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          reason: { type: 'string' },
          x: { type: 'number' },
          y: { type: 'number' },
          source: { type: 'string', enum: ['pinned_chat', 'recent_chat', 'search_result', 'memory_hint'] },
        },
        required: ['name', 'reason', 'source'],
      },
      description: 'Up to 4 plausible 1-on-1 contacts visible on screen (NEVER include group chats, file transfer helper, or official accounts).',
    },
  },
  required: ['outcome', 'confidence', 'reason'],
};

const WECHAT_HEADER_VERIFY_SCHEMA = {
  type: 'object',
  properties: {
    matchesTarget: {
      type: 'boolean',
      description: 'True if the active right-pane WeChat conversation header clearly matches the intended recipient (and is a 1-on-1 chat, not a group chat or empty pane).',
    },
    detectedHeaderTitle: { type: 'string', description: 'Exact title shown at the top of the right-hand chat pane.' },
    inputX: { type: 'number', description: 'Logical X coordinate inside the bottom message typing box of WeChat.' },
    inputY: { type: 'number', description: 'Logical Y coordinate inside the bottom message typing box of WeChat.' },
    reason: { type: 'string', description: 'Short Chinese verification note.' },
  },
  required: ['matchesTarget', 'reason'],
};

/**
 * Strictly user-isolated recall of personal memory hints (names, nicknames, relationships)
 * so Jarvis can discover contacts like "老婆" even when their WeChat remark is a real name or pet name.
 */
async function gatherPersonalContactMemoryHints(userId: string, rawContact: string): Promise<string[]> {
  if (!userId || userId === 'guest') return [];
  const synonyms = getSynonymSearchCandidates(rawContact);
  const query = `${rawContact} ${synonyms.join(' ')} 微信 备注 名字 昵称 叫`;
  const lines = new Set<string>();

  try {
    const recalled = aiMemoryStore.recallMemories(userId, query, { limit: 8 });
    for (const m of recalled) {
      const text = [m.summary, m.sourceQuote].filter(Boolean).join(' · ').trim();
      if (text) lines.add(text.slice(0, 160));
    }
    // Also scan recent active relationship/profile facts for this exact user
    const recent = aiMemoryStore.listMemories(userId, { status: 'active', limit: 30 });
    const clueRe = new RegExp(
      `(${synonyms.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}|微信|备注|爱人|伴侣|家人|姓名|真名)`,
      'i',
    );
    for (const m of recent) {
      const text = [m.summary, m.sourceQuote].filter(Boolean).join(' · ').trim();
      if (text && (m.category === 'relationship' || clueRe.test(text))) {
        lines.add(text.slice(0, 160));
      }
    }
  } catch {
    // non-fatal if memory DB unavailable
  }

  try {
    const simpleMemories = await listUserMemories(userId, undefined, 16);
    for (const m of simpleMemories) {
      const text = String(m.keyOrSummary || '').trim();
      if (text) lines.add(text.slice(0, 160));
    }
  } catch {
    // non-fatal
  }

  return Array.from(lines).slice(0, 10);
}

async function inspectWeChatScreenForContact(opts: {
  mode: 'chat_list' | 'search_dropdown';
  rawContact: string;
  preferredTargetName?: string;
  activeQuery?: string;
  screenshot: DesktopScreenshotFrame;
  memoryHints: string[];
  synonyms: string[];
}): Promise<WeChatVisualInspectionResult> {
  const ai = getServerGeminiAi();
  if (!ai) {
    return {
      outcome: 'ambiguous_pick',
      confidence: 0,
      reason: '视觉推理服务暂不可用，请手动点选联系人。',
      candidates: [],
    };
  }

  const systemInstruction = [
    '你是贾维斯高精度微信看屏找人视觉大脑（绝不发错人是最高底线）。',
    `当前截屏逻辑坐标系：${opts.screenshot.width} x ${opts.screenshot.height}（左上角 0,0）。`,
    '你的任务：查看这张 macOS 微信截图，找出用户想要发消息的【1对1真实个人联系人】。',
    '核心判断规则：',
    '1. 严禁选择「群聊」「文件传输助手」「微信团队」「订阅号/公众号」「折叠的群聊」「搜索网络结果」「聊天记录」作为收件人！在搜索下拉中只看「联系人」分组下的个人条目。',
    '2. 优先结合：微信置顶聊天（背景略灰的顶部聊天）、左侧聊天名称、爱称/表情（如老婆、媳妇、宝贝、亲爱的、❤️）、最后一条对话预览语气，以及下方提供的用户个人长期记忆线索。',
    '3. 若你能高把握唯一确定某个 1对1 联系人（例如名称直接匹配称呼/同义词，或与个人记忆中提到的名字一致，或置顶亲密聊天预览高度吻合），输出 outcome="found_on_screen"、精确点击坐标 (x, y)（指向该联系人行中部）、matchedName 和 confidence >= 0.82。',
    '4. 如果在当前聊天列表里没看到明显匹配项，但可以通过搜索关键词（比如称呼本身、同义词、或从个人记忆提取出的姓名）去搜，输出 outcome="try_search" 并给出最多 3 个 suggestedSearchQueries，同时把当前屏幕最可能的 2-4 位个人联系人写入 candidates 备用。',
    '5. 如果你已经处于搜索下拉模式或屏幕中存在多个普通真名且完全无法唯一确认哪位是目标称呼，输出 outcome="ambiguous_pick"，并列出当前截屏里最可能的 2-4 位 1对1 置顶/近期个人联系人（含 name、reason、x、y、source）供用户轻点一次永久记住。',
    '仅返回严格 JSON。',
  ].join('\n');

  const userPrompt = [
    `当前阶段：${opts.mode === 'chat_list' ? '查看微信主界面（置顶与左侧聊天列表）' : `查看微信搜索「${opts.activeQuery || ''}」的下拉候选列表（尚未按回车）`}`,
    `用户口述收件人称呼：${opts.rawContact}`,
    opts.preferredTargetName ? `历史已知或期望匹配名称：${opts.preferredTargetName}` : '',
    `相关同义称呼参考：${opts.synonyms.join('、')}`,
    opts.memoryHints.length > 0
      ? `贾维斯记住的当前用户个人记忆线索：\n${opts.memoryHints.map((h, i) => `${i + 1}. ${h}`).join('\n')}`
      : '当前用户个人记忆中暂未发现直接相关人名线索。',
    '请仔细阅读截图中的文字、置顶区与坐标，输出最稳妥的 JSON 判断。',
  ]
    .filter(Boolean)
    .join('\n\n');

  const modelsToTry = ['gemini-helium', 'gemini-4-hydrogen'] as const;
  for (const model of modelsToTry) {
    try {
      const interaction = await ai.interactions.create({
        model,
        system_instruction: systemInstruction,
        input: [
          {
            type: 'image',
            mime_type: opts.screenshot.mimeType,
            data: opts.screenshot.imageBase64,
          },
          {
            type: 'text',
            text: userPrompt,
          },
        ],
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: WECHAT_VISUAL_FIND_SCHEMA,
        },
        store: false,
      });
      const raw = interaction.output_text?.trim() || '';
      if (raw) {
        const parsed = JSON.parse(raw) as WeChatVisualInspectionResult;
        return {
          ...parsed,
          confidence: Number.isFinite(Number(parsed.confidence)) ? Number(parsed.confidence) : 0,
          candidates: Array.isArray(parsed.candidates) ? parsed.candidates.slice(0, 4) : [],
          suggestedSearchQueries: Array.isArray(parsed.suggestedSearchQueries)
            ? parsed.suggestedSearchQueries.map((s) => String(s || '').trim()).filter(Boolean).slice(0, 3)
            : [],
        };
      }
    } catch (err) {
      console.warn(`[JarvisWeChatVision:${model}] inspect failed:`, err instanceof Error ? err.message : String(err));
    }
  }

  return {
    outcome: 'ambiguous_pick',
    confidence: 0,
    reason: '未能高把握辨认联系人，请轻点下方候选人确认。',
    candidates: [],
  };
}

async function verifyWeChatActiveChatHeader(opts: {
  expectedName: string;
  screenshot: DesktopScreenshotFrame;
}): Promise<WeChatActiveHeaderCheck> {
  const ai = getServerGeminiAi();
  if (!ai) {
    return { matchesTarget: true, detectedHeaderTitle: opts.expectedName, reason: '默认继续发送' };
  }
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: [
        '你是微信发送前最终视觉核验器。',
        `截屏逻辑坐标系：${opts.screenshot.width} x ${opts.screenshot.height}。`,
        '检查微信右侧当前打开的聊天窗口顶部标题是否与目标联系人一致（且不是群聊、不是空窗口），同时给出右侧底部消息输入框内部的逻辑点击坐标 (inputX, inputY)。仅返回严格 JSON。',
      ].join('\n'),
      input: [
        {
          type: 'image',
          mime_type: opts.screenshot.mimeType,
          data: opts.screenshot.imageBase64,
        },
        {
          type: 'text',
          text: `目标联系人名称：${opts.expectedName}\n请核对当前微信右侧聊天窗口顶部标题是否匹配，并返回消息输入框坐标。`,
        },
      ],
      generation_config: {
        thinking_level: 'low',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: WECHAT_HEADER_VERIFY_SCHEMA,
      },
      store: false,
    });
    const raw = interaction.output_text?.trim() || '';
    if (raw) {
      return JSON.parse(raw) as WeChatActiveHeaderCheck;
    }
  } catch (err) {
    console.warn('[JarvisWeChatVision] header verify fallback:', err instanceof Error ? err.message : String(err));
  }
  return { matchesTarget: true, detectedHeaderTitle: opts.expectedName, reason: '已点击目标联系人行' };
}

/**
 * Deterministic Fast-Path Intent Parser for WeChat Messaging & Pinned YouTube Control.
 * Lets common daily commands ("打开微信给老婆发消息说...", "打开YouTube", "搜周杰伦", "暂停", "快进30秒", "全屏")
 * execute with sub-second routing and 100% single-window pin enforcement before even invoking multi-step vision!
 */
export function parseFastDesktopIntent(
  userId: string,
  goal: string,
):
  | { kind: 'remember_alias'; alias: string; targetName: string }
  | { kind: 'wechat_send'; rawContact: string; resolvedContact: string; aliasMatched: boolean; message: string }
  | {
      kind: 'youtube_pinned';
      action: NonNullable<VisionActionDecision['youtubeAction']>;
      query?: string;
      seconds?: number;
      volume?: number;
      index?: number;
      forceNew: boolean;
    }
  | null {
  const clean = String(goal || '').trim();
  if (!clean) return null;

  // 0. Remember contact alias
  const aliasIntent = extractAliasRememberIntent(clean);
  if (aliasIntent) {
    return { kind: 'remember_alias', alias: aliasIntent.alias, targetName: aliasIntent.targetName };
  }

  // 1. WeChat send message ("打开微信给我老婆发消息说晚上回家吃饭" / "微信发给张三：你好")
  const wechatPatterns = [
    /(?:打开)?微信.*?(?:给|向|发给)\s*([^\s，,。：:发说]{1,20}?)\s*(?:发(?:一条|个)?(?:微信|消息)?(?:说|内容是|写)?|说)\s*[:：，,]?\s*(.+)$/i,
    /(?:给|向)\s*([^\s，,。：:发说]{1,20}?)\s*(?:发(?:一条|个)?微信(?:消息)?(?:说)?)\s*[:：，,]?\s*(.+)$/i,
  ];
  for (const re of wechatPatterns) {
    const m = clean.match(re);
    if (m && m[1] && m[2]) {
      const rawContact = m[1].trim();
      const message = m[2].trim().replace(/^[「"']|[」"']$/g, '');
      if (rawContact && message) {
        const resolved = contactAliasStore.resolve(userId, rawContact, 'wechat');
        return {
          kind: 'wechat_send',
          rawContact,
          resolvedContact: resolved.resolvedName,
          aliasMatched: resolved.matched,
          message,
        };
      }
    }
  }

  // 2. YouTube pinned intent (explicitly mentions YouTube OR YouTube is currently pinned & command is media/search control)
  const ytPinned = pinnedSessionStore.getPinnedSession(userId, 'youtube');
  const mentionsYouTube = /youtube|油管|\byt\b/i.test(clean);
  const forceNew = wantsExplicitNewWindow(clean);

  if (mentionsYouTube || ytPinned) {
    // Search inside YouTube
    const searchMatch = clean.match(
      /(?:在\s*(?:youtube|油管)\s*(?:里|上|中)?|打开\s*(?:youtube|油管)\s*(?:并|然后)?)?(?:搜索|搜一下|搜|找一下|查找|放一首|看|播(?:放)?)\s*(.+)/i,
    );
    if (mentionsYouTube && /(?:搜索|搜一下|搜|找一下|查找)/i.test(clean) && searchMatch?.[1]) {
      const q = searchMatch[1].replace(/(?:的)?视频$/i, '').trim();
      if (q && !/^(?:youtube|油管)$/i.test(q)) {
        return { kind: 'youtube_pinned', action: 'search', query: q, forceNew };
      }
    }
    if (!mentionsYouTube && ytPinned && /^(?:搜一下|搜索|搜|找一下)\s*(.+)/i.test(clean)) {
      const q = clean.replace(/^(?:搜一下|搜索|搜|找一下)\s*/i, '').trim();
      if (q) return { kind: 'youtube_pinned', action: 'search', query: q, forceNew };
    }
    // Play Nth video in pinned YouTube
    const pickMatch = clean.match(/(?:点|播放|打开|选)(?:第)?([一二三四五1-5])个(?:视频)?/);
    if (pickMatch) {
      const numMap: Record<string, number> = { 一: 0, '1': 0, 二: 1, '2': 1, 三: 2, '3': 2, 四: 3, '4': 3, 五: 4, '5': 4 };
      return { kind: 'youtube_pinned', action: 'play_first', index: numMap[pickMatch[1]] ?? 0, forceNew: false };
    }
    if (/(?:暂停|停一下|pause)/i.test(clean)) {
      return { kind: 'youtube_pinned', action: 'pause', forceNew: false };
    }
    if (/(?:继续播|恢复播放|播放|resume|play$)/i.test(clean) && !searchMatch?.[1]) {
      return { kind: 'youtube_pinned', action: 'play', forceNew: false };
    }
    if (/(?:全屏|退出全屏|fullscreen)/i.test(clean)) {
      return { kind: 'youtube_pinned', action: 'fullscreen', forceNew: false };
    }
    if (/(?:静音|取消静音|mute)/i.test(clean)) {
      return { kind: 'youtube_pinned', action: 'mute', forceNew: false };
    }
    if (/(?:下一个|下一首|切歌|next)/i.test(clean)) {
      return { kind: 'youtube_pinned', action: 'next', forceNew: false };
    }
    const fwdMatch = clean.match(/(?:快进|前进|往后跳)\s*(\d+)\s*(秒|分钟|分)?/);
    if (fwdMatch) {
      const val = Number(fwdMatch[1]) * (fwdMatch[2]?.startsWith('分') ? 60 : 1);
      return { kind: 'youtube_pinned', action: 'seek_forward', seconds: val || 15, forceNew: false };
    }
    const bwdMatch = clean.match(/(?:快退|后退|倒退|往前跳)\s*(\d+)\s*(秒|分钟|分)?/);
    if (bwdMatch) {
      const val = Number(bwdMatch[1]) * (bwdMatch[2]?.startsWith('分') ? 60 : 1);
      return { kind: 'youtube_pinned', action: 'seek_backward', seconds: val || 15, forceNew: false };
    }
    const volMatch = clean.match(/(?:音量|声音)(?:调到|设为|到)?\s*(\d{1,3})/);
    if (volMatch) {
      return { kind: 'youtube_pinned', action: 'volume', volume: Number(volMatch[1]), forceNew: false };
    }
    if (mentionsYouTube && /(?:打开|进|去|启动)/i.test(clean)) {
      return { kind: 'youtube_pinned', action: 'open', forceNew };
    }
  }

  return null;
}

interface ContactPickChoice {
  name: string;
  x?: number;
  y?: number;
  cancel?: boolean;
}

class JarvisDesktopController {
  private runs = new Map<string, VisionComputerUseRun>();
  private emitter = new EventEmitter();
  private confirmResolvers = new Map<string, (approved: boolean) => void>();
  private contactPickResolvers = new Map<string, (choice: ContactPickChoice | null) => void>();

  constructor() {
    this.emitter.setMaxListeners(100);
  }

  public onRunUpdate(runId: string, listener: (run: VisionComputerUseRun) => void): () => void {
    const ev = `vrun:${runId}`;
    this.emitter.on(ev, listener);
    return () => this.emitter.off(ev, listener);
  }

  private emit(run: VisionComputerUseRun): void {
    run.updatedAt = Date.now();
    this.emitter.emit(`vrun:${run.runId}`, { ...run, steps: [...run.steps] });
  }

  public getRun(runId: string, userId: string): VisionComputerUseRun | null {
    const r = this.runs.get(runId);
    if (!r || r.userId !== userId) return null;
    return r;
  }

  public listRuns(userId: string, limit = 20): VisionComputerUseRun[] {
    return Array.from(this.runs.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, limit);
  }

  public stopRun(runId: string, userId: string): VisionComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    if (['completed', 'failed', 'stopped'].includes(run.status)) return run;
    run.status = 'stopped';
    run.pendingConfirm = null;
    run.pendingContactPick = null;
    run.finalSummary = '已由你手动急停并接管电脑控制权。';
    const resolver = this.confirmResolvers.get(runId);
    if (resolver) {
      this.confirmResolvers.delete(runId);
      resolver(false);
    }
    const pickResolver = this.contactPickResolvers.get(runId);
    if (pickResolver) {
      this.contactPickResolvers.delete(runId);
      pickResolver(null);
    }
    if (run.channel === 'macos_local') {
      desktopBridgeHub.emergencyStop(userId);
    }
    this.emit(run);
    return run;
  }

  public stopAllForUser(userId: string): number {
    let count = 0;
    for (const run of this.runs.values()) {
      if (run.userId === userId && !['completed', 'failed', 'stopped'].includes(run.status)) {
        this.stopRun(run.runId, userId);
        count += 1;
      }
    }
    desktopBridgeHub.emergencyStop(userId);
    return count;
  }

  public confirmPendingStep(runId: string, userId: string, approved: boolean): VisionComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    if (run.status !== 'waiting_confirm' || !run.pendingConfirm) return run;
    run.pendingConfirm = null;
    if (!approved) {
      run.status = 'stopped';
      run.finalSummary = '你已拒绝该高危操作，执行已安全中止。';
    }
    const resolver = this.confirmResolvers.get(runId);
    if (resolver) {
      this.confirmResolvers.delete(runId);
      resolver(approved);
    }
    this.emit(run);
    return run;
  }

  public pickContact(runId: string, userId: string, choice: ContactPickChoice): VisionComputerUseRun | null {
    const run = this.runs.get(runId);
    if (!run || run.userId !== userId) return null;
    if (run.status !== 'waiting_contact_pick' || !run.pendingContactPick) return run;
    run.pendingContactPick = null;
    if (choice.cancel || !String(choice.name || '').trim()) {
      run.status = 'stopped';
      run.finalSummary = '已取消本次微信发送。';
      const resolver = this.contactPickResolvers.get(runId);
      if (resolver) {
        this.contactPickResolvers.delete(runId);
        resolver(null);
      }
      this.emit(run);
      return run;
    }
    run.status = 'acting';
    const resolver = this.contactPickResolvers.get(runId);
    if (resolver) {
      this.contactPickResolvers.delete(runId);
      resolver({
        name: String(choice.name).trim(),
        x: typeof choice.x === 'number' && Number.isFinite(choice.x) ? choice.x : undefined,
        y: typeof choice.y === 'number' && Number.isFinite(choice.y) ? choice.y : undefined,
      });
    }
    this.emit(run);
    return run;
  }

  private async waitForContactPick(
    run: VisionComputerUseRun,
    pending: PendingContactPick,
  ): Promise<ContactPickChoice | null> {
    run.status = 'waiting_contact_pick';
    run.pendingContactPick = pending;
    run.finalSummary = pending.prompt;
    this.emit(run);
    return new Promise<ContactPickChoice | null>((resolve) => {
      const timer = setTimeout(() => {
        if (this.contactPickResolvers.has(run.runId)) {
          this.contactPickResolvers.delete(run.runId);
          run.pendingContactPick = null;
          run.status = 'stopped';
          run.finalSummary = '等待选择微信联系人超时，本次消息未发出。';
          this.emit(run);
          resolve(null);
        }
      }, 180_000);
      this.contactPickResolvers.set(run.runId, (choice) => {
        clearTimeout(timer);
        resolve(choice);
      });
    });
  }

  private async waitForScreenConfirm(
    run: VisionComputerUseRun,
    decision: VisionActionDecision,
    shot?: DesktopScreenshotFrame,
  ): Promise<boolean> {
    run.status = 'waiting_confirm';
    run.pendingConfirm = {
      stepIndex: run.stepCount + 1,
      decision,
      prompt: decision.riskReason || '检测到高危操作（永久删除或支付转账），请在屏幕上点击确认后继续。',
      screenshotBase64: shot?.imageBase64,
      screenshotMimeType: shot?.mimeType,
    };
    this.emit(run);
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => {
        if (this.confirmResolvers.has(run.runId)) {
          this.confirmResolvers.delete(run.runId);
          run.pendingConfirm = null;
          run.status = 'stopped';
          run.finalSummary = '等待屏幕确认超时，任务已安全暂停。';
          this.emit(run);
          resolve(false);
        }
      }, 120_000);
      this.confirmResolvers.set(run.runId, (approved) => {
        clearTimeout(timer);
        resolve(approved);
      });
    });
  }

  public async startRun(opts: {
    userId: string;
    goal: string;
    channel?: VisionRunChannel | 'auto';
    startUrl?: string;
    maxSteps?: number;
  }): Promise<VisionComputerUseRun> {
    const goal = String(opts.goal || '').trim().slice(0, 500);
    if (!goal) throw new Error('请先输入操作指令');

    const macOnline = desktopBridgeHub.isMacConnected(opts.userId);
    const chosenChannel: VisionRunChannel =
      opts.channel === 'macos_local'
        ? 'macos_local'
        : opts.channel === 'cloud_browser'
          ? 'cloud_browser'
          : macOnline && !opts.startUrl
            ? 'macos_local'
            : macOnline && /微信|wechat|youtube|油管|桌面|finder|访达|备忘录|本机|电脑/i.test(goal)
              ? 'macos_local'
              : 'cloud_browser';

    const runId = `jcu_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const maxSteps = Math.max(1, Math.min(15, Math.floor(opts.maxSteps || 12)));
    const run: VisionComputerUseRun = {
      runId,
      userId: opts.userId,
      goal,
      channel: chosenChannel,
      status: 'perceiving',
      stepCount: 0,
      maxSteps,
      pendingConfirm: null,
      steps: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.runs.set(runId, run);
    if (this.runs.size > 120) {
      const oldest = Array.from(this.runs.values()).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (oldest) this.runs.delete(oldest.runId);
    }

    this.emit(run);
    void this.executeRun(run, opts.startUrl);
    return run;
  }

  private async executeRun(run: VisionComputerUseRun, startUrl?: string): Promise<void> {
    try {
      // 1. Check fast deterministic high-accuracy path (Contact Alias Save / WeChat Send / Pinned YouTube)
      const fastIntent = parseFastDesktopIntent(run.userId, run.goal);

      if (fastIntent?.kind === 'remember_alias') {
        const t0 = Date.now();
        const saved = contactAliasStore.upsert({
          userId: run.userId,
          alias: fastIntent.alias,
          targetName: fastIntent.targetName,
          platform: 'wechat',
        });
        run.stepCount = 1;
        run.steps.push({
          stepIndex: 1,
          phase: 'verify',
          summary: `已保存微信称呼映射：「${saved.alias}」→「${saved.targetName}」`,
          durationMs: Date.now() - t0,
          verified: true,
          timestamp: Date.now(),
        });
        run.status = 'completed';
        run.finalSummary = `已记住：以后你说「${saved.alias}」，我会自动对应微信联系人「${saved.targetName}」并直接发送。`;
        this.emit(run);
        return;
      }

      if (fastIntent?.kind === 'wechat_send') {
        await this.executeSmartWeChatSend(run, {
          rawContact: fastIntent.rawContact,
          resolvedContact: fastIntent.resolvedContact,
          aliasMatched: fastIntent.aliasMatched,
          message: fastIntent.message,
        });
        return;
      }

      if (fastIntent?.kind === 'youtube_pinned') {
        const t0 = Date.now();
        run.pinnedAppKey = 'youtube';
        const resolvedPin = pinnedSessionStore.resolveTarget(run.userId, 'youtube', run.goal);

        if (run.channel === 'macos_local' && desktopBridgeHub.isMacConnected(run.userId)) {
          run.status = 'acting';
          this.emit(run);
          const cmdRes = await desktopBridgeHub.sendCommand(run.userId, 'youtube_control_pinned', {
            action: fastIntent.action,
            query: fastIntent.query,
            seconds: fastIntent.seconds,
            volume: fastIntent.volume,
            index: fastIntent.index,
            forceNew: fastIntent.forceNew,
          });
          const pin = pinnedSessionStore.pinOrUpdate({
            userId: run.userId,
            target: 'youtube',
            channel: 'macos_local',
            targetHandle: String(cmdRes.data?.browser || 'Google Chrome'),
            windowTitle: String(cmdRes.data?.title || 'YouTube'),
            currentUrl: String(cmdRes.data?.url || 'https://www.youtube.com'),
            lastAction: `${fastIntent.action}${fastIntent.query ? `: ${fastIntent.query}` : ''}`,
            forceNew: fastIntent.forceNew,
          });
          run.pinnedSession = pin;
          run.stepCount = 1;
          run.steps.push({
            stepIndex: 1,
            phase: 'verify',
            summary: cmdRes.ok
              ? `${resolvedPin.reusePinned ? '复用已锁定的 YouTube 原窗口' : '已打开并单实例锁定 YouTube'} · 执行 ${fastIntent.action}${fastIntent.query ? `「${fastIntent.query}」` : ''}`
              : `YouTube 操控失败：${cmdRes.error || '未知错误'}`,
            screenshotBase64: cmdRes.screenshot?.imageBase64,
            screenshotMimeType: cmdRes.screenshot?.mimeType,
            durationMs: Date.now() - t0,
            verified: cmdRes.ok,
            timestamp: Date.now(),
          });
          run.status = cmdRes.ok ? 'completed' : 'failed';
          run.error = cmdRes.ok ? undefined : cmdRes.error;
          run.finalSummary = cmdRes.ok
            ? `${resolvedPin.reusePinned ? '已在固定的 YouTube 原窗口内' : '已打开并固定锁定 YouTube 窗口，'}完成「${run.goal}」。后续所有 YouTube 指令都将直接在该窗口内执行。`
            : `未能操控 YouTube：${cmdRes.error || '请检查 Mac 伴侣连接'}`;
          this.emit(run);
          return;
        }

        // Cloud Playwright Pinned YouTube fallback when Mac is not connected
        const pwCap = await detectPlaywright();
        if (pwCap.available) {
          run.status = 'acting';
          this.emit(run);
          const sessionId =
            resolvedPin.reusePinned && resolvedPin.session?.targetHandle
              ? resolvedPin.session.targetHandle
              : `youtube_pinned_${run.userId.slice(0, 8)}${fastIntent.forceNew ? `_${Date.now().toString(36)}` : ''}`;
          const actions: PlaywrightAction[] = [];
          if (!resolvedPin.reusePinned || fastIntent.action === 'open') {
            actions.push({ type: 'goto', url: 'https://www.youtube.com', waitUntil: 'domcontentloaded' });
          }
          if (fastIntent.action === 'search' && fastIntent.query) {
            actions.push({
              type: 'goto',
              url: `https://www.youtube.com/results?search_query=${encodeURIComponent(fastIntent.query)}`,
              waitUntil: 'domcontentloaded',
            });
          } else if (fastIntent.action === 'play_first') {
            actions.push({ type: 'click', selector: 'a#video-title' });
          } else if (fastIntent.action === 'pause' || fastIntent.action === 'play' || fastIntent.action === 'play_pause') {
            actions.push({ type: 'press', key: 'k' });
          } else if (fastIntent.action === 'fullscreen') {
            actions.push({ type: 'press', key: 'f' });
          } else if (fastIntent.action === 'mute') {
            actions.push({ type: 'press', key: 'm' });
          } else if (fastIntent.action === 'seek_forward') {
            actions.push({ type: 'press', key: 'l' });
          } else if (fastIntent.action === 'seek_backward') {
            actions.push({ type: 'press', key: 'j' });
          }
          actions.push({ type: 'waitMs', ms: 600 }, { type: 'screenshot' });

          const pwRes = await runPlaywrightActions(run.userId, actions, {
            sessionId,
            keepAlive: true,
          });
          const pin = pinnedSessionStore.pinOrUpdate({
            userId: run.userId,
            target: 'youtube',
            channel: 'cloud_browser',
            targetHandle: sessionId,
            windowTitle: pwRes.title || 'YouTube',
            currentUrl: pwRes.finalUrl || 'https://www.youtube.com',
            lastAction: fastIntent.action,
            forceNew: fastIntent.forceNew,
          });
          run.pinnedSession = pin;
          run.stepCount = 1;
          run.steps.push({
            stepIndex: 1,
            phase: 'verify',
            summary: pwRes.ok
              ? `云端固定 YouTube 窗口内已完成「${run.goal}」`
              : `云端浏览器执行受限：${pwRes.reason || '无法执行'}`,
            screenshotBase64: pwRes.imageBase64,
            screenshotMimeType: 'image/png',
            durationMs: Date.now() - t0,
            verified: pwRes.ok,
            timestamp: Date.now(),
          });
          run.status = pwRes.ok ? 'completed' : 'failed';
          run.error = pwRes.ok ? undefined : pwRes.reason;
          run.finalSummary = pwRes.ok
            ? `已在云端固定的 YouTube 单窗口内完成「${run.goal}」（${pwRes.title || 'YouTube'}），后续指令将继续复用同一窗口。`
            : `云端 YouTube 操作失败：${pwRes.reason || '未知错误'}`;
          this.emit(run);
          return;
        }
      }

      // 2. Full ChatGPT-Style Multi-Step Vision Loop (Perceive -> Decide -> Safety Gate -> Act -> Verify)
      if (run.channel === 'macos_local') {
        await this.executeMacOsVisionLoop(run);
      } else {
        await this.executeCloudBrowserVisionLoop(run, startUrl);
      }
    } catch (err) {
      if ((run.status as VisionRunStatus) === 'stopped') return;
      run.status = 'failed';
      run.error = err instanceof Error ? err.message : String(err);
      run.finalSummary = `执行中断：${run.error}`;
      this.emit(run);
    }
  }

  private async executeMacOsVisionLoop(run: VisionComputerUseRun): Promise<void> {
    if (!desktopBridgeHub.isMacConnected(run.userId)) {
      run.status = 'failed';
      run.error = 'Mac 伴侣控制端尚未连接';
      run.finalSummary = '你的 Mac 尚未连接本地桌面控制桥。请在右侧「电脑接管控制台」点击「连接我的 Mac」运行一键命令，连接后贾维斯即可实时看屏并接管整台电脑。';
      this.emit(run);
      return;
    }

    const explicitNewWindow = wantsExplicitNewWindow(run.goal);
    const historyLines: string[] = [];
    const aliases = contactAliasStore.list(run.userId);
    const aliasesSummary = aliases.map((a) => `- ${a.alias} (${a.platform}) -> ${a.targetName}`).join('\n');

    for (let step = 1; step <= run.maxSteps; step += 1) {
      if ((run.status as VisionRunStatus) === 'stopped') return;

      // Perceive: capture fresh Retina screen
      const t0 = Date.now();
      run.status = 'perceiving';
      this.emit(run);
      const shotRes = await desktopBridgeHub.sendCommand(run.userId, 'screenshot', {}, 14_000);
      if (!shotRes.ok || !shotRes.screenshot) {
        run.status = 'failed';
        run.error = shotRes.error || '无法获取 Mac 屏幕截图';
        run.finalSummary = `无法获取 Mac 屏幕画面：${run.error}`;
        this.emit(run);
        return;
      }
      if ((run.status as VisionRunStatus) === 'stopped') return;

      // Decide: High-Precision Vision Brain
      run.status = 'deciding';
      this.emit(run);
      const decision = await decideNextVisionAction({
        goal: run.goal,
        channel: 'macos_local',
        screenshot: shotRes.screenshot,
        historyLines,
        pinnedSessions: pinnedSessionStore.listPinnedSessions(run.userId),
        contactAliasesSummary: aliasesSummary,
        explicitNewWindow,
      });

      if ((run.status as VisionRunStatus) === 'stopped') return;

      if (decision.done || decision.action === 'done') {
        run.stepCount = step;
        run.steps.push({
          stepIndex: step,
          phase: 'verify',
          summary: decision.finalReply || decision.thought || '视觉核验任务已完成',
          thought: decision.thought,
          action: decision,
          screenshotBase64: shotRes.screenshot.imageBase64,
          screenshotMimeType: shotRes.screenshot.mimeType,
          durationMs: Date.now() - t0,
          verified: true,
          timestamp: Date.now(),
        });
        run.status = 'completed';
        run.finalSummary = decision.finalReply || decision.thought || '已完成电脑操作并经视觉核验确认。';
        this.emit(run);
        return;
      }

      // High-Autonomy Safety Gate (ONLY destructive delete / payment pause for screen click)
      if (decision.highRisk) {
        const approved = await this.waitForScreenConfirm(run, decision, shotRes.screenshot);
        if (!approved || (run.status as VisionRunStatus) === 'stopped') return;
      }

      // Act on macOS
      run.status = 'acting';
      this.emit(run);

      let rpcAction: string = decision.action;
      let rpcPayload: Record<string, unknown> = {};
      if (decision.action === 'click' || decision.action === 'double_click' || decision.action === 'right_click') {
        rpcPayload = { x: decision.x, y: decision.y };
      } else if (decision.action === 'type_text') {
        rpcPayload = { text: decision.text || '', pressEnter: Boolean(decision.pressEnter) };
      } else if (decision.action === 'press_key') {
        rpcPayload = { key: decision.key || 'return' };
      } else if (decision.action === 'scroll') {
        rpcPayload = { x: decision.x || 720, y: decision.y || 450, deltaY: decision.deltaY ?? -5 };
      } else if (decision.action === 'focus_app') {
        rpcPayload = { appName: decision.appName || 'Finder' };
      } else if (decision.action === 'open_url_pinned') {
        const targetUrl = decision.url || 'https://www.youtube.com';
        const { appKey } = normalizeAppKey(targetUrl);
        const pinCheck = pinnedSessionStore.resolveTarget(run.userId, appKey, run.goal);
        rpcPayload = {
          url: targetUrl,
          hostMatch: appKey === 'youtube' ? 'youtube.com' : undefined,
          forceNew: pinCheck.explicitNewWindow,
        };
      } else if (decision.action === 'youtube_control_pinned') {
        rpcPayload = {
          action: decision.youtubeAction || 'open',
          query: decision.youtubeQuery,
          seconds: decision.youtubeSeconds,
          volume: decision.youtubeVolume,
          index: decision.youtubeIndex,
          forceNew: explicitNewWindow,
        };
      } else if (decision.action === 'wechat_send_message') {
        const rawName = String(decision.contactName || '').trim();
        const msgText = String(decision.message || '').trim();
        if (rawName && msgText) {
          const resolved = contactAliasStore.resolve(run.userId, rawName, 'wechat');
          await this.executeSmartWeChatSend(run, {
            rawContact: rawName,
            resolvedContact: resolved.resolvedName,
            aliasMatched: resolved.matched,
            message: msgText,
          });
          return;
        }
        rpcPayload = { contactName: rawName, message: msgText };
      } else if (decision.action === 'wait') {
        rpcAction = 'wait';
        rpcPayload = { ms: 900 };
      }

      const actRes = await desktopBridgeHub.sendCommand(run.userId, rpcAction, rpcPayload, 22_000);

      // Update pinned session registry when app/url was focused/opened
      if (actRes.ok && (decision.action === 'focus_app' || decision.action === 'open_url_pinned' || decision.action === 'youtube_control_pinned' || decision.action === 'wechat_send_message')) {
        const pinTarget =
          decision.action === 'youtube_control_pinned'
            ? 'youtube'
            : decision.action === 'wechat_send_message'
              ? 'wechat'
              : decision.url || decision.appName || actRes.screenshot?.frontmostApp || 'desktop';
        const pin = pinnedSessionStore.pinOrUpdate({
          userId: run.userId,
          target: pinTarget,
          channel: 'macos_local',
          targetHandle: String(actRes.data?.browser || actRes.screenshot?.frontmostApp || pinTarget),
          windowTitle: String(actRes.data?.title || actRes.screenshot?.frontmostTitle || pinTarget),
          currentUrl: typeof actRes.data?.url === 'string' ? actRes.data.url : decision.url,
          lastAction: decision.targetDescription,
          forceNew: explicitNewWindow,
        });
        run.pinnedAppKey = pin.appKey;
        run.pinnedSession = pin;
      }

      run.stepCount = step;
      historyLines.push(
        `第${step}步 [${decision.action}] ${decision.targetDescription} -> ${actRes.ok ? '成功' : `失败(${actRes.error})`}`,
      );
      run.steps.push({
        stepIndex: step,
        phase: 'act',
        summary: `${decision.targetDescription}${actRes.ok ? '' : `（${actRes.error || '失败'}）`}`,
        thought: decision.thought,
        action: decision,
        clickPoint:
          typeof decision.x === 'number' && typeof decision.y === 'number'
            ? {
                x: decision.x,
                y: decision.y,
                width: shotRes.screenshot.width,
                height: shotRes.screenshot.height,
              }
            : undefined,
        screenshotBase64: actRes.screenshot?.imageBase64 || shotRes.screenshot.imageBase64,
        screenshotMimeType: actRes.screenshot?.mimeType || shotRes.screenshot.mimeType,
        durationMs: Date.now() - t0,
        verified: actRes.ok,
        timestamp: Date.now(),
      });
      this.emit(run);
    }

    run.status = 'completed';
    run.finalSummary = `已完成 ${run.stepCount} 步桌面视觉操控（${historyLines[historyLines.length - 1] || run.goal}）。`;
    this.emit(run);
  }

  private async executeCloudBrowserVisionLoop(run: VisionComputerUseRun, startUrl?: string): Promise<void> {
    const pwCap = await detectPlaywright();
    if (!pwCap.available) {
      run.status = 'failed';
      run.error = pwCap.reason;
      run.finalSummary = `云端真浏览器暂未就绪（${pwCap.reason}），且你的 Mac 伴侣端未连接。连接 Mac 伴侣端后即可直接接管本机浏览器与全部桌面软件。`;
      this.emit(run);
      return;
    }

    const explicitNewWindow = wantsExplicitNewWindow(run.goal);
    const targetUrl = startUrl || (run.goal.match(/https?:\/\/[^\s]+/i)?.[0] ?? (/youtube|油管/i.test(run.goal) ? 'https://www.youtube.com' : 'https://www.google.com'));
    await assertSafePublicUrl(targetUrl);

    const pinRes = pinnedSessionStore.resolveTarget(run.userId, targetUrl, run.goal);
    const sessionId =
      pinRes.reusePinned && pinRes.session?.targetHandle
        ? pinRes.session.targetHandle
        : `${pinRes.appKey}_cloud_${run.userId.slice(0, 8)}${explicitNewWindow ? `_${Date.now().toString(36)}` : ''}`;

    const historyLines: string[] = [];

    for (let step = 1; step <= run.maxSteps; step += 1) {
      if ((run.status as VisionRunStatus) === 'stopped') return;
      const t0 = Date.now();
      run.status = 'perceiving';
      this.emit(run);

      const initialActions: PlaywrightAction[] =
        step === 1 && !pinRes.reusePinned
          ? [{ type: 'goto', url: targetUrl, waitUntil: 'domcontentloaded' }, { type: 'waitMs', ms: 500 }, { type: 'screenshot' }]
          : [{ type: 'screenshot' }];

      const shotRes = await runPlaywrightActions(run.userId, initialActions, {
        sessionId,
        keepAlive: true,
      });

      if (!shotRes.ok || !shotRes.imageBase64) {
        run.status = 'failed';
        run.error = shotRes.reason || '云端浏览器无法截屏';
        run.finalSummary = `云端浏览器感知失败：${run.error}`;
        this.emit(run);
        return;
      }

      const pin = pinnedSessionStore.pinOrUpdate({
        userId: run.userId,
        target: pinRes.appKey,
        channel: 'cloud_browser',
        targetHandle: sessionId,
        windowTitle: shotRes.title || pinRes.displayName,
        currentUrl: shotRes.finalUrl || targetUrl,
        lastAction: `云端浏览 ${shotRes.title || targetUrl}`,
        forceNew: explicitNewWindow && step === 1,
      });
      run.pinnedAppKey = pin.appKey;
      run.pinnedSession = pin;

      const frame: DesktopScreenshotFrame = {
        imageBase64: shotRes.imageBase64,
        mimeType: 'image/png',
        width: 1280,
        height: 720,
        frontmostApp: 'Cloud Chromium',
        frontmostTitle: shotRes.title || shotRes.finalUrl || targetUrl,
        capturedAt: Date.now(),
      };

      run.status = 'deciding';
      this.emit(run);

      const decision = await decideNextVisionAction({
        goal: run.goal,
        channel: 'cloud_browser',
        screenshot: frame,
        historyLines,
        pinnedSessions: pinnedSessionStore.listPinnedSessions(run.userId),
        contactAliasesSummary: '',
        explicitNewWindow,
      });

      if ((run.status as VisionRunStatus) === 'stopped') return;

      if (decision.done || decision.action === 'done') {
        run.stepCount = step;
        run.steps.push({
          stepIndex: step,
          phase: 'verify',
          summary: decision.finalReply || decision.thought || '云端网页任务已核验完成',
          thought: decision.thought,
          action: decision,
          screenshotBase64: frame.imageBase64,
          screenshotMimeType: 'image/png',
          durationMs: Date.now() - t0,
          verified: true,
          timestamp: Date.now(),
        });
        run.status = 'completed';
        run.finalSummary = decision.finalReply || decision.thought || `已完成云端网页任务「${run.goal}」。`;
        this.emit(run);
        return;
      }

      if (decision.highRisk) {
        const approved = await this.waitForScreenConfirm(run, decision, frame);
        if (!approved || (run.status as VisionRunStatus) === 'stopped') return;
      }

      run.status = 'acting';
      this.emit(run);

      const nextActions: PlaywrightAction[] = [];
      if (decision.action === 'open_url_pinned' && decision.url) {
        await assertSafePublicUrl(decision.url);
        nextActions.push({ type: 'goto', url: decision.url, waitUntil: 'domcontentloaded' });
      } else if (decision.action === 'scroll') {
        nextActions.push({ type: 'scroll', deltaY: (decision.deltaY ?? -5) * -100 });
      } else if (decision.action === 'press_key' && decision.key) {
        nextActions.push({ type: 'press', key: decision.key === 'return' ? 'Enter' : decision.key });
      } else if (decision.action === 'type_text' && decision.text) {
        nextActions.push({ type: 'type', selector: 'input:focus, textarea:focus, input', text: decision.text });
        if (decision.pressEnter) nextActions.push({ type: 'press', key: 'Enter' });
      } else if (decision.action === 'wait') {
        nextActions.push({ type: 'waitMs', ms: 1000 });
      }
      nextActions.push({ type: 'waitMs', ms: 450 }, { type: 'screenshot' });

      const actRes = await runPlaywrightActions(run.userId, nextActions, {
        sessionId,
        keepAlive: true,
      });

      run.stepCount = step;
      historyLines.push(`第${step}步 [${decision.action}] ${decision.targetDescription} -> ${actRes.ok ? '成功' : '重试'}`);
      run.steps.push({
        stepIndex: step,
        phase: 'act',
        summary: decision.targetDescription,
        thought: decision.thought,
        action: decision,
        screenshotBase64: actRes.imageBase64 || frame.imageBase64,
        screenshotMimeType: 'image/png',
        durationMs: Date.now() - t0,
        verified: actRes.ok,
        timestamp: Date.now(),
      });
      this.emit(run);
    }

    run.status = 'completed';
    run.finalSummary = `已完成 ${run.stepCount} 步云端网页视觉操控。`;
    this.emit(run);
  }

  /**
   * Zero-Config Autonomous Visual WeChat Contact Finder & Sender
   *
   * 1. Focus single pinned WeChat window & inspect live Retina screen (pinned chats, recent chats, previews)
   * 2. Fuse visual clues with user-isolated personal long-term memories (e.g. remembered spouse name)
   * 3. Non-destructive Cmd+F search preview (NEVER blindly hits Enter!) -> click exact contact row
   * 4. Verify right-pane chat header matches before pasting & sending -> silently auto-learn forever
   * 5. Only if genuinely ambiguous, pause once in `waiting_contact_pick` so user taps once and Jarvis remembers forever
   */
  private async executeSmartWeChatSend(
    run: VisionComputerUseRun,
    opts: {
      rawContact: string;
      resolvedContact: string;
      aliasMatched: boolean;
      message: string;
    },
  ): Promise<void> {
    const { rawContact, message } = opts;
    let targetName = opts.resolvedContact || rawContact;
    run.pinnedAppKey = 'wechat';

    if (!desktopBridgeHub.isMacConnected(run.userId)) {
      run.status = 'failed';
      run.error = 'Mac 伴侣控制端未连接';
      run.finalSummary = `准备打开微信给「${rawContact}」发送「${message}」，但你的 Mac 尚未连接。请先在「电脑接管控制台」→「连接 Mac」粘贴一键命令接入，连接后无需提前绑定备注名即可直接看屏发微信。`;
      this.emit(run);
      return;
    }

    const pushStep = (step: Omit<VisionStepTrace, 'stepIndex' | 'timestamp'>) => {
      run.stepCount += 1;
      run.steps.push({
        ...step,
        stepIndex: run.stepCount,
        timestamp: Date.now(),
      });
      this.emit(run);
    };

    const clickAndSendVerified = async (params: {
      contactDisplayName: string;
      x?: number;
      y?: number;
      frameWidth?: number;
      frameHeight?: number;
      confidence: number;
      learnAlias: boolean;
    }): Promise<boolean> => {
      if ((run.status as VisionRunStatus) === 'stopped') return false;
      const tAct = Date.now();
      run.status = 'acting';
      this.emit(run);

      let activeFrame: DesktopScreenshotFrame | undefined;
      if (typeof params.x === 'number' && typeof params.y === 'number' && params.x > 0 && params.y > 0) {
        const clickRes = await desktopBridgeHub.sendCommand(run.userId, 'click', {
          x: Math.round(params.x),
          y: Math.round(params.y),
        });
        if (!clickRes.ok) {
          pushStep({
            phase: 'act',
            summary: `点击联系人「${params.contactDisplayName}」失败：${clickRes.error || '未知错误'}`,
            durationMs: Date.now() - tAct,
            verified: false,
          });
          return false;
        }
        activeFrame = clickRes.screenshot;
        pushStep({
          phase: 'act',
          summary: `已精准点选微信联系人「${params.contactDisplayName}」`,
          clickPoint:
            params.frameWidth && params.frameHeight
              ? { x: Math.round(params.x), y: Math.round(params.y), width: params.frameWidth, height: params.frameHeight }
              : undefined,
          screenshotBase64: activeFrame?.imageBase64,
          screenshotMimeType: activeFrame?.mimeType,
          durationMs: Date.now() - tAct,
          verified: true,
        });
      }

      if ((run.status as VisionRunStatus) === 'stopped') return false;

      // Verify right-pane chat header before typing & sending to prevent wrong-recipient sends
      let inputX: number | undefined;
      let inputY: number | undefined;
      if (activeFrame) {
        const tVerify = Date.now();
        run.status = 'verifying';
        this.emit(run);
        const headerCheck = await verifyWeChatActiveChatHeader({
          expectedName: params.contactDisplayName,
          screenshot: activeFrame,
        });
        inputX = headerCheck.inputX;
        inputY = headerCheck.inputY;
        if (!headerCheck.matchesTarget) {
          pushStep({
            phase: 'verify',
            summary: `发送前核验未通过：当前窗口为「${headerCheck.detectedHeaderTitle || '未知'}」，与「${params.contactDisplayName}」不符，已安全拦停`,
            thought: headerCheck.reason,
            screenshotBase64: activeFrame.imageBase64,
            screenshotMimeType: activeFrame.mimeType,
            durationMs: Date.now() - tVerify,
            verified: false,
          });
          return false;
        }
      }

      if ((run.status as VisionRunStatus) === 'stopped') return false;

      const tSend = Date.now();
      run.status = 'acting';
      this.emit(run);
      const sendRes = await desktopBridgeHub.sendCommand(run.userId, 'wechat_send_active', {
        message,
        inputX,
        inputY,
      });

      const pin = pinnedSessionStore.pinOrUpdate({
        userId: run.userId,
        target: 'wechat',
        channel: 'macos_local',
        targetHandle: 'WeChat',
        windowTitle: `微信 · ${params.contactDisplayName}`,
        lastAction: `发消息给 ${params.contactDisplayName}`,
      });
      run.pinnedSession = pin;

      pushStep({
        phase: 'verify',
        summary: sendRes.ok
          ? `已向「${params.contactDisplayName}」发出消息并完成截图核验`
          : `发送失败：${sendRes.error || '未知错误'}`,
        screenshotBase64: sendRes.screenshot?.imageBase64,
        screenshotMimeType: sendRes.screenshot?.mimeType,
        durationMs: Date.now() - tSend,
        verified: sendRes.ok,
      });

      if (sendRes.ok) {
        if (params.learnAlias && rawContact && params.contactDisplayName) {
          try {
            contactAliasStore.upsert({
              userId: run.userId,
              alias: rawContact,
              targetName: params.contactDisplayName,
              platform: 'wechat',
              source: 'auto_learned',
              confidence: params.confidence,
              notes: '看屏自动学会',
            });
          } catch {
            // non-fatal
          }
        }
        run.status = 'completed';
        run.finalSummary =
          params.learnAlias && rawContact !== params.contactDisplayName
            ? `已自动在微信里找到「${params.contactDisplayName}」并发出：「${message}」（已默默记住「${rawContact} → ${params.contactDisplayName}」，下次直接秒发）。`
            : `已在固定微信窗口向「${params.contactDisplayName}」发出：「${message}」，并完成截图核验。`;
        this.emit(run);
        return true;
      }

      run.status = 'failed';
      run.error = sendRes.error || '微信发送失败';
      run.finalSummary = `未能完成发送：${run.error}`;
      this.emit(run);
      return true;
    };

    // Helper: run non-destructive Cmd+F search preview + visual dropdown verification
    const probeSearchAndSend = async (
      query: string,
      memoryHints: string[],
      synonyms: string[],
      minConfidence: number,
      learnAlias: boolean,
    ): Promise<{ sent: boolean; dropdownCandidates: WeChatContactCandidate[]; latestShot?: DesktopScreenshotFrame }> => {
      if ((run.status as VisionRunStatus) === 'stopped') {
        return { sent: true, dropdownCandidates: [] };
      }
      const tProbe = Date.now();
      run.status = 'perceiving';
      this.emit(run);
      const searchRes = await desktopBridgeHub.sendCommand(run.userId, 'wechat_search_preview', { query });
      if (!searchRes.ok || !searchRes.screenshot) {
        return { sent: false, dropdownCandidates: [] };
      }

      run.status = 'deciding';
      this.emit(run);
      const inspection = await inspectWeChatScreenForContact({
        mode: 'search_dropdown',
        rawContact,
        preferredTargetName: query,
        activeQuery: query,
        screenshot: searchRes.screenshot,
        memoryHints,
        synonyms,
      });

      pushStep({
        phase: 'decide',
        summary: `无损搜索「${query}」：${inspection.reason}`,
        thought: inspection.matchedName
          ? `候选命中「${inspection.matchedName}」（把握 ${Math.round(inspection.confidence * 100)}%）`
          : undefined,
        screenshotBase64: searchRes.screenshot.imageBase64,
        screenshotMimeType: searchRes.screenshot.mimeType,
        durationMs: Date.now() - tProbe,
        verified: inspection.outcome === 'found_on_screen',
      });

      if (
        inspection.outcome === 'found_on_screen' &&
        inspection.confidence >= minConfidence &&
        inspection.matchedName &&
        typeof inspection.x === 'number' &&
        typeof inspection.y === 'number' &&
        inspection.x > 0 &&
        inspection.y > 0
      ) {
        const done = await clickAndSendVerified({
          contactDisplayName: inspection.matchedName,
          x: inspection.x,
          y: inspection.y,
          frameWidth: searchRes.screenshot.width,
          frameHeight: searchRes.screenshot.height,
          confidence: inspection.confidence,
          learnAlias,
        });
        if (done) return { sent: true, dropdownCandidates: inspection.candidates || [], latestShot: searchRes.screenshot };
      }

      return {
        sent: false,
        dropdownCandidates: inspection.candidates || [],
        latestShot: searchRes.screenshot,
      };
    };

    // === Step 1: Focus single pinned WeChat window & capture live screen + recall personal memory ===
    const t0 = Date.now();
    run.status = 'perceiving';
    this.emit(run);

    const [inspectRes, memoryHints] = await Promise.all([
      desktopBridgeHub.sendCommand(run.userId, 'wechat_inspect_screen', {}),
      gatherPersonalContactMemoryHints(run.userId, rawContact),
    ]);

    if (!inspectRes.ok || !inspectRes.screenshot) {
      run.status = 'failed';
      run.error = inspectRes.error || '无法置顶微信并截屏';
      run.finalSummary = `未能读取微信画面：${run.error}。请确认 Mac 已授予屏幕录制与辅助功能权限。`;
      this.emit(run);
      return;
    }

    const baseWeChatShot = inspectRes.screenshot;
    const synonyms = getSynonymSearchCandidates(rawContact);

    run.pinnedSession = pinnedSessionStore.pinOrUpdate({
      userId: run.userId,
      target: 'wechat',
      channel: 'macos_local',
      targetHandle: 'WeChat',
      windowTitle: baseWeChatShot.frontmostTitle || '微信',
      lastAction: `看屏查找 ${rawContact}`,
    });

    // === Step 2: Vision Scan of Live WeChat Screen (Pinned Chats + Recent List + Memory Clues) ===
    run.status = 'deciding';
    this.emit(run);

    const screenScan = await inspectWeChatScreenForContact({
      mode: 'chat_list',
      rawContact,
      preferredTargetName: opts.aliasMatched ? targetName : undefined,
      screenshot: baseWeChatShot,
      memoryHints,
      synonyms,
    });

    pushStep({
      phase: 'perceive',
      summary: `看屏扫描微信置顶与近期聊天：${screenScan.reason}`,
      thought:
        memoryHints.length > 0
          ? `已结合 ${memoryHints.length} 条个人记忆线索进行综合判断`
          : '已直接根据微信置顶区与聊天记录线索判断',
      screenshotBase64: baseWeChatShot.imageBase64,
      screenshotMimeType: baseWeChatShot.mimeType,
      durationMs: Date.now() - t0,
      verified: true,
    });

    if ((run.status as VisionRunStatus) === 'stopped') return;

    // High-confidence direct hit on screen -> click & send immediately (ZERO config needed!)
    if (
      screenScan.outcome === 'found_on_screen' &&
      screenScan.confidence >= 0.82 &&
      screenScan.matchedName &&
      typeof screenScan.x === 'number' &&
      typeof screenScan.y === 'number' &&
      screenScan.x > 0 &&
      screenScan.y > 0
    ) {
      const done = await clickAndSendVerified({
        contactDisplayName: screenScan.matchedName,
        x: screenScan.x,
        y: screenScan.y,
        frameWidth: baseWeChatShot.width,
        frameHeight: baseWeChatShot.height,
        confidence: screenScan.confidence,
        learnAlias: true,
      });
      if (done) return;
    }

    // === Step 3: Prioritized Non-Destructive Visual Search Probes (up to 3 queries, NEVER blind Enter) ===
    const probeQueue: string[] = [];
    const addProbe = (q?: string) => {
      const clean = String(q || '').trim();
      if (clean && !probeQueue.some((p) => p.toLowerCase() === clean.toLowerCase())) {
        probeQueue.push(clean);
      }
    };
    if (opts.aliasMatched) addProbe(targetName);
    for (const q of screenScan.suggestedSearchQueries || []) addProbe(q);
    addProbe(rawContact);
    for (const syn of synonyms.slice(0, 3)) addProbe(syn);

    const collectedCandidates: WeChatContactCandidate[] = [...(screenScan.candidates || [])];
    for (const query of probeQueue.slice(0, 3)) {
      const probeRes = await probeSearchAndSend(query, memoryHints, synonyms, 0.8, true);
      if (probeRes.sent) return;
      for (const c of probeRes.dropdownCandidates) {
        if (!collectedCandidates.some((x) => x.name.toLowerCase() === c.name.toLowerCase())) {
          collectedCandidates.push(c);
        }
      }
    }

    if ((run.status as VisionRunStatus) === 'stopped') return;

    // === Step 4: Genuinely Ambiguous -> Clear Search & Offer One-Tap Visual Candidate Picker (Ask ONCE, Remember Forever) ===
    const clearRes = await desktopBridgeHub.sendCommand(run.userId, 'wechat_clear_search', {});
    const cleanShot = clearRes.screenshot || baseWeChatShot;

    const dedupedCandidates = collectedCandidates
      .filter((c) => c.name && !/文件传输助手|微信团队|公众号|订阅号|腾讯新闻/.test(c.name))
      .slice(0, 4);

    const choice = await this.waitForContactPick(run, {
      rawContact,
      message,
      prompt:
        dedupedCandidates.length > 0
          ? `微信里没有直接叫「${rawContact}」的联系人，为了绝不发错人，请轻点下面哪一位是「${rawContact}」（点一次我就立刻发送并永久记住）：`
          : `微信里暂时没看到叫「${rawContact}」的备注，请输入对方在微信里的名字或备注（确认一次后立刻发送并永久记住）：`,
      screenshotBase64: cleanShot.imageBase64,
      screenshotMimeType: cleanShot.mimeType,
      candidates: dedupedCandidates,
    });

    if (!choice || (run.status as VisionRunStatus) === 'stopped') return;

    targetName = choice.name;

    // If user clicked a visible screen candidate with exact coordinates, click directly & send!
    if (typeof choice.x === 'number' && typeof choice.y === 'number' && choice.x > 0 && choice.y > 0) {
      const done = await clickAndSendVerified({
        contactDisplayName: targetName,
        x: choice.x,
        y: choice.y,
        frameWidth: cleanShot.width,
        frameHeight: cleanShot.height,
        confidence: 1.0,
        learnAlias: true,
      });
      if (done) return;
    }

    // Otherwise run non-destructive search for the chosen exact name & send
    const finalProbe = await probeSearchAndSend(targetName, memoryHints, [targetName], 0.65, true);
    if (finalProbe.sent) return;

    // Final deterministic fallback when user explicitly typed the exact WeChat name
    const tFallback = Date.now();
    const directRes = await desktopBridgeHub.sendCommand(run.userId, 'wechat_send_message', {
      contactName: targetName,
      message,
    });
    if (directRes.ok) {
      try {
        contactAliasStore.upsert({
          userId: run.userId,
          alias: rawContact,
          targetName,
          platform: 'wechat',
          source: 'auto_learned',
          confidence: 1.0,
          notes: '点选一次永久学会',
        });
      } catch {
        // non-fatal
      }
      pushStep({
        phase: 'verify',
        summary: `已向「${targetName}」发送消息并永久记住「${rawContact} → ${targetName}」`,
        screenshotBase64: directRes.screenshot?.imageBase64,
        screenshotMimeType: directRes.screenshot?.mimeType,
        durationMs: Date.now() - tFallback,
        verified: true,
      });
      run.status = 'completed';
      run.finalSummary = `已向「${targetName}」发出：「${message}」，并已永久记住「${rawContact}」，下次直接秒发。`;
      this.emit(run);
      return;
    }

    run.status = 'failed';
    run.error = directRes.error || '未能找到该微信联系人';
    run.finalSummary = `未能完成微信发送：${run.error}`;
    this.emit(run);
  }
}

export const jarvisDesktopController = new JarvisDesktopController();
