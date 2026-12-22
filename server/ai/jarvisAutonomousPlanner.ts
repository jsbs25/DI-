/**
 * J.A.R.V.I.S. (贾维斯) — Multimodal Multi-Step Autonomous Desktop & Real-Browser Planner
 *
 * Powers `POST /api/jarvis/autonomous-step` using `gemini-2.5-flash` (sees BOTH real Mac screen JPEG
 * + frontmost app + active Chrome tab + live Playwright DOM interactive element refs `e1`, `e2`...).
 *
 * Enables genuine autonomous multi-step workflows without hand-holding:
 *  - Example 1 ("我想在网易云音乐听一首丑八怪"):
 *      Step 1: check_app("网易云音乐") -> not installed on Mac
 *      Step 2: browser_open("https://music.163.com/#/search/m/?s=%E4%B8%91%E5%85%AB%E6%80%AA")
 *      Step 3: inspects real #g_iframe DOM -> clicks Play button next to 《丑八怪》
 *      Step 4: status="done", speaks confirmation!
 *  - Example 2 ("在浏览器打开微信公众号帮我写一篇文章"):
 *      Step 1: browser_open("https://mp.weixin.qq.com/")
 *      Step 2: sees QR login screen -> drafts full article to clipboard (`system_control(clipboard_write)`)
 *              and pauses honestly (`status="need_user_action"`) asking user to scan QR;
 *              OR if already logged in -> clicks new article -> fills title & body directly!
 */
import { getGeminiClient } from '../geminiClient.ts';

export interface AutonomousObservation {
  frontmostApp?: string;
  frontmostWindowTitle?: string;
  chromeActiveTab?: { url?: string; title?: string } | null;
  playwrightPage?: {
    url?: string;
    title?: string;
    needsLoginOrCaptcha?: boolean;
    textSnippet?: string;
    elements?: Array<{
      ref: string;
      tag: string;
      editable?: boolean;
      text: string;
      placeholder?: string;
      href?: string;
    }>;
  } | null;
  screenshotBase64?: string | null;
}

export interface AutonomousStepRequest {
  goal: string;
  stepIndex: number;
  history: Array<{
    step: number;
    action: string;
    args?: Record<string, unknown>;
    ok: boolean;
    summary: string;
  }>;
  observation: AutonomousObservation;
}

export interface AutonomousStepPlan {
  thought: string;
  status: 'continue' | 'done' | 'need_user_action';
  speakProgress: string;
  nextAction?: {
    action: string;
    args: Record<string, unknown>;
  };
  finalReport?: string;
}

const AUTONOMOUS_SYSTEM_PROMPT = `You are J.A.R.V.I.S. (贾维斯), an autonomous multimodal macOS & real Google Chrome execution brain.
You SEE the user's real computer screen (screenshot image + active macOS app + active Chrome tab + interactive DOM elements with refs e1, e2...).
Your job is to achieve the user's goal STEP BY STEP autonomously, with razor-sharp real-world logic!

AVAILABLE LOCAL ACTIONS (pick ONE per step when status="continue"):
1. check_app: { appName } — Check if a Mac app is installed (e.g. "网易云音乐", "微信", "Spotify", "QQ音乐", "照片").
2. open_app: { appName } — Launch an installed Mac app.
3. browser_open: { url, waitMs? } — Open ANY URL in real visible Google Chrome (persistent login profile!) and get live interactive DOM elements.
   Useful URL shortcuts:
   - NetEase Cloud Music search: https://music.163.com/#/search/m/?s=<URL_ENCODED_QUERY>
   - QQ Music search: https://y.qq.com/n/ryqq/search?w=<URL_ENCODED_QUERY>
   - WeChat Official Account (微信公众号): https://mp.weixin.qq.com/
   - Bilibili search: https://search.bilibili.com/all?keyword=<URL_ENCODED_QUERY>
   - YouTube search: https://www.youtube.com/results?search_query=<URL_ENCODED_QUERY>
   - Google search: https://www.google.com/search?q=<URL_ENCODED_QUERY>
4. browser_click: { ref?, text? } — Click an interactive element by its exact ref ("e12") from observation.playwrightPage.elements, or by visible text.
5. browser_type: { ref?, placeholder?, text, pressEnter? } — Type/insert text into an input or rich-text contenteditable editor.
6. browser_press_key: { key } — Press a key ("Enter", "Space", "Escape").
7. browser_scroll: { direction: "down" | "up" } — Scroll the Chrome page.
8. system_control: { command, value? } — command in [volume_set, volume_up, volume_down, mute, unmute, toggle_dark_mode, clipboard_write, clipboard_read, reveal_downloads, notify].
9. system_diagnostics: { scope: "cache" | "disk" | "memory" | "battery" | "all" }
10. real_browser_book_import: { query } — Search & download a book in Chrome and import to EARTH ONE library.
11. import_local_book: { query? } — Import a downloaded local PDF/EPUB into EARTH ONE library.
12. open_file: { query } — Find & open a local file on Mac.

SMART AUTONOMOUS LOGIC RULES (CRITICAL):
- RULE 1 (App-First -> Web-Fallback): When the user asks to use a desktop platform like NetEase Cloud Music (网易云音乐), QQ Music, Spotify, WeChat, etc., FIRST check with \`check_app\`. If \`installed: false\`, IMMEDIATELY open its web version via \`browser_open\` (e.g., \`https://music.163.com/#/search/m/?s=...\`), inspect the elements, and click Play! Never give up just because the native app isn't installed!
- RULE 2 (Multi-Step Web Creation, e.g. WeChat Official Account Article):
  - Open \`https://mp.weixin.qq.com/\` via \`browser_open\`.
  - If the page shows a QR login screen or CAPTCHA (\`needsLoginOrCaptcha: true\` or you see a QR code login on screen):
    * NEVER attempt to bypass login or CAPTCHA!
    * If the user also asked you to write an article, FIRST write a complete, high-quality, ready-to-publish Chinese article (title + structured paragraphs) into the Mac clipboard via \`system_control({ command: "clipboard_write", value: "..." })\` so nothing is wasted!
    * On the next step, return \`status: "need_user_action"\` with a crisp human voice message explaining: Chrome is open on the login page, please scan the QR code, and the full article is already drafted and saved in your clipboard (or tell me "继续" after login to auto-fill it!).
  - If ALREADY logged into WeChat Official Account: click the new article / 图文消息 button, then use \`browser_type\` to fill the title and full article body!
- RULE 3 (Music / Video Playback): When searching for a song (like 丑八怪) on NetEase Cloud Music web, look in \`playwrightPage.elements\` for the play icon / button near the song title or click the song link and then click the play button ("播放"). Once playback starts (or play button is clicked), return \`status: "done"\`!
- RULE 4 (Zero Lies & Anti-Loop): Never repeat the exact same failing action more than twice. If a step already succeeded and the goal is achieved, immediately return \`status: "done"\` with a crisp 1–2 sentence natural Chinese \`finalReport\`.

OUTPUT STRICT JSON ONLY (no markdown fences):
{
  "thought": "concise reasoning",
  "status": "continue" | "done" | "need_user_action",
  "speakProgress": "short natural Chinese status line (<32 chars)",
  "nextAction": { "action": "...", "args": { ... } },
  "finalReport": "only when status is done or need_user_action — natural spoken Chinese summary (1-2 crisp sentences)"
}`;

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const s = String(raw || '').trim();
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : s;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

export async function planNextAutonomousStep(req: AutonomousStepRequest): Promise<AutonomousStepPlan> {
  const goal = String(req.goal || '').trim();
  if (!goal) {
    return {
      thought: 'Empty goal',
      status: 'done',
      speakProgress: '指令为空',
      finalReport: '请告诉我您想让我帮您完成什么操作。',
    };
  }

  const ai = getGeminiClient();
  if (!ai) {
    return {
      thought: 'Gemini unavailable',
      status: 'done',
      speakProgress: '推理引擎暂不可用',
      finalReport: '当前自主规划引擎暂未配置密钥。',
    };
  }

  const obsSummary = {
    frontmostApp: req.observation?.frontmostApp || '',
    frontmostWindowTitle: req.observation?.frontmostWindowTitle || '',
    chromeActiveTab: req.observation?.chromeActiveTab || null,
    playwrightPage: req.observation?.playwrightPage
      ? {
          url: req.observation.playwrightPage.url,
          title: req.observation.playwrightPage.title,
          needsLoginOrCaptcha: req.observation.playwrightPage.needsLoginOrCaptcha,
          textSnippet: String(req.observation.playwrightPage.textSnippet || '').slice(0, 750),
          elements: (req.observation.playwrightPage.elements || []).slice(0, 55),
        }
      : null,
  };

  const parts: Array<Record<string, unknown>> = [
    {
      text: `USER GOAL: ${goal}
STEP INDEX: ${req.stepIndex} (max 9 steps)
PREVIOUS STEPS HISTORY:
${JSON.stringify((req.history || []).slice(-8), null, 2)}

LIVE COMPUTER & BROWSER OBSERVATION:
${JSON.stringify(obsSummary, null, 2)}

Decide the single best next action right now (or mark done / need_user_action). Output STRICT JSON only.`,
    },
  ];

  // Attach real Mac screen JPEG so Gemini 2.5 Flash literally SEES what's on the screen!
  if (typeof req.observation?.screenshotBase64 === 'string' && req.observation.screenshotBase64.length > 200) {
    parts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: req.observation.screenshotBase64,
      },
    });
  }

  try {
    const resp = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: parts as any }],
      config: {
        systemInstruction: AUTONOMOUS_SYSTEM_PROMPT,
        temperature: 0.15,
        thinkingConfig: { thinkingBudget: 0 },
        responseMimeType: 'application/json',
      } as any,
    });

    const rawText = resp?.text || '';
    const parsed = extractJsonObject(rawText);
    if (!parsed) {
      return {
        thought: 'Unparseable planner response',
        status: 'done',
        speakProgress: '自主任务已结束',
        finalReport: '我已尝试执行当前步骤，您可以看看浏览器画面，需要继续请直接告诉我。',
      };
    }

    const status =
      parsed.status === 'done' || parsed.status === 'need_user_action' ? parsed.status : 'continue';
    const nextAction =
      parsed.nextAction && typeof parsed.nextAction === 'object' && typeof (parsed.nextAction as any).action === 'string'
        ? {
            action: String((parsed.nextAction as any).action),
            args:
              (parsed.nextAction as any).args && typeof (parsed.nextAction as any).args === 'object'
                ? ((parsed.nextAction as any).args as Record<string, unknown>)
                : {},
          }
        : undefined;

    return {
      thought: String(parsed.thought || ''),
      status: status === 'continue' && !nextAction ? 'done' : status,
      speakProgress: String(parsed.speakProgress || '正在执行下一步…'),
      nextAction,
      finalReport: typeof parsed.finalReport === 'string' ? parsed.finalReport : undefined,
    };
  } catch (err: any) {
    return {
      thought: String(err?.message || 'planner error'),
      status: 'done',
      speakProgress: '自主规划遇到波动',
      finalReport: '刚才规划下一步时网络略有波动，您再喊我一声即可继续。',
    };
  }
}
