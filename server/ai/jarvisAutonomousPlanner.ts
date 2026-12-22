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
8. system_control: { command, value? } — command in [volume_set, volume_up, volume_down, mute, unmute, toggle_dark_mode, clipboard_write, clipboard_write_html, clipboard_read, reveal_downloads, notify].
   - Use \`clipboard_write_html\` when drafting a beautifully formatted WeChat Official Account article (clean inline styles, headings, callout quotes, spacing) so pasting with Cmd+V keeps magazine-grade layout!
9. create_pdf: { title, content } — Compile researched notes, summaries, or articles into a clean A4 formatted Chinese PDF saved in ~/Downloads/ONE-Jarvis-Docs/ and reveal it in Finder ready to share in WeChat/email!
10. cleanup_background_apps: { appName? } — Safely quit idle background macOS apps (or a specific appName) while protecting Chrome, Finder & active work.
11. send_wechat_message: { contact, message?, autoSend? } — Activate WeChat on Mac, search contact, paste & send message.
12. mac_click: { xPct, yPct, doubleClick?, rightClick? } — Click ANY pixel on the user's Mac screen using percentages (xPct: 0..100 from left, yPct: 0..100 from top) based on what you SEE in the attached screenshot! Works on EVERY Mac app (WeChat, NetEase Music, Photos, Notes, Excel, Finder, System Settings, anything!).
13. mac_type: { text, pressEnter? } — Type ANY Chinese/English text into the currently focused Mac input/editor via clipboard paste + optional Enter.
14. mac_hotkey: { keys } — Press ANY Mac keyboard shortcut (e.g. "cmd+f", "cmd+n", "cmd+s", "cmd+w", "cmd+space", "enter", "escape", "tab", "down").
15. mac_applescript: { script } — Run native macOS AppleScript to automate Notes, Calendar, Reminders, Mail, Finder, Safari, Chrome, Music, Photos, or System Events directly!
16. mac_shell: { command } — Run safe local macOS zsh commands for file organization (mkdir, mv, ls, find, zip, ffmpeg, python3, sips image conversion, disk/cache checks, etc.). NEVER run destructive commands (rm -rf /).
17. system_diagnostics: { scope: "cache" | "disk" | "memory" | "battery" | "all" }
18. real_browser_book_import: { query } — Search & download a book in Chrome and import to EARTH ONE library.
19. import_local_book: { query? } — Import a downloaded local PDF/EPUB into EARTH ONE library.
20. open_file: { query } — Find & open a local file on Mac.

SMART AUTONOMOUS LOGIC RULES (CRITICAL):
- RULE 0 (Universal Control of ANY Mac App): You are NOT limited to a few websites! Using the attached live Mac screenshot + \`open_app\`, \`mac_click(xPct, yPct)\`, \`mac_type\`, \`mac_hotkey\`, \`mac_applescript\`, and \`mac_shell\`, you can operate **ANY** app, file, folder, or setting on the user's Mac step by step without asking the user what to do next!
- RULE 1 (App-First -> Web-Fallback): When the user asks to use a desktop platform like NetEase Cloud Music (网易云音乐), QQ Music, Spotify, WeChat, etc., FIRST check with \`check_app\`. If \`installed: true\`, open it AND operate it using \`mac_hotkey("cmd+f")\` / \`mac_click\` / \`mac_type\` while watching the live screenshot! If \`installed: false\`, IMMEDIATELY open its web version via \`browser_open\` (e.g., \`https://music.163.com/#/search/m/?s=...\`), inspect the elements, and click Play!
- RULE 2 (Multi-Step Web Creation & Rich Formatting, e.g. WeChat Official Account Article):
  - Open \`https://mp.weixin.qq.com/\` via \`browser_open\`.
  - If the user asks you to pick a strong topic, write a complete article, and format/typeset it nicely: choose an engaging, high-value timely topic yourself (NEVER ask the user what topic to pick!), write a complete polished Chinese article with clean HTML magazine formatting (section headings, highlight quotes, clean spacing), and save it to rich clipboard via \`system_control({ command: "clipboard_write_html", value: "<section>...</section>" })\`!
  - If the page shows a QR login screen or CAPTCHA (\`needsLoginOrCaptcha: true\` or you see a QR code login on screen): NEVER bypass login/CAPTCHA — finish writing the formatted article to rich clipboard first, then return \`status: "need_user_action"\` explaining that Chrome is open at WeChat Official Account login and the formatted article is ready in clipboard for 1-click Cmd+V (or say "继续" after scanning QR!).
  - If ALREADY logged into WeChat Official Account: click the new article / 图文消息 button, then fill Title & Body directly into the editor!
- RULE 3 (Research -> PDF -> WeChat Handoff): When the user asks to compile info into a PDF and send to a friend in WeChat: call \`create_pdf({ title, content })\` to generate & reveal the real PDF, call \`open_app({ appName: "微信" })\`, and return \`status: "need_user_action"\` so the user confirms the recipient in WeChat and clicks Send cleanly!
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

  const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3-flash', 'gemini-2.5-flash-lite'];
  let lastErr: any = null;

  for (const modelName of candidateModels) {
    try {
      const resp = await ai.models.generateContent({
        model: modelName,
        contents: [{ role: 'user', parts: parts as any }],
        config: {
          systemInstruction: AUTONOMOUS_SYSTEM_PROMPT,
          temperature: 0.15,
          responseMimeType: 'application/json',
        } as any,
      });

      const rawText = resp?.text || '';
      const parsed = extractJsonObject(rawText);
      if (!parsed) continue;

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
      lastErr = err;
    }
  }

  return {
    thought: String(lastErr?.message || 'planner error'),
    status: 'done',
    speakProgress: '自主规划遇到波动',
    finalReport: '刚才规划下一步时网络略有波动，您再喊我一声即可继续。',
  };
}
