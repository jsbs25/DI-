import { Type, type FunctionDeclaration } from '@google/genai';
import type { AIMemoryRecord } from './ai/memoryStore.ts';
import { isToolRegistryEnabled, toGeminiDeclarations } from './ai/toolRegistry.ts';

export type CompanionEmotion =
  | 'calm'
  | 'happy'
  | 'excited'
  | 'curious'
  | 'concerned'
  | 'empathetic'
  | 'playful'
  | 'focused'
  | 'thinking';

export const AI_COMPANION_TOOLS: FunctionDeclaration[] = [
  {
    name: 'set_companion_emotion',
    description:
      'Express your genuine emotional state visually on the 3D Living Orb and HUD. Call this whenever your feeling naturally shifts (excited on discoveries/success, curious on questions, concerned/empathetic if the user is tired/stressed/hits an error, playful during banter, focused when executing actions, happy when helping).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        emotion: {
          type: Type.STRING,
          description:
            'One of: calm, happy, excited, curious, concerned, empathetic, playful, focused, thinking',
        },
        intensity: {
          type: Type.NUMBER,
          description: 'Emotional intensity from 0.2 (subtle) to 1.0 (vivid).',
        },
        reason: {
          type: Type.STRING,
          description: 'Brief 2-6 word label describing why you feel this way in the user language.',
        },
      },
      required: ['emotion', 'reason'],
    },
  },
  {
    name: 'navigate_to_space',
    description:
      'Switch the active EARTH ONE page/module to any destination space.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        space: {
          type: Type.STRING,
          description:
            'Target module ID (site has ONLY these): globe (首页/学习庭院), aihub (AI中心), venus (音乐), arabic-learning (语言中心), library (燃灯书库/图书馆), chat (通讯中心). No other modules exist — never navigate anywhere else.',
        },
        reason: {
          type: Type.STRING,
          description: 'Optional brief reason for switching to this space.',
        },
      },
      required: ['space'],
    },
  },
  {
    name: 'control_music_player',
    description:
      'Control the site music player and Music Space (play song/artist/genre/mood, pause, resume, stop, next, previous, volume, mute, shuffle, repeat).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'One of: play_query, pause, resume, stop, next, previous, set_volume, toggle_mute, toggle_shuffle, set_repeat',
        },
        query: {
          type: Type.STRING,
          description: 'Song title, artist, genre, or mood when action is play_query.',
        },
        volume: {
          type: Type.NUMBER,
          description: 'Volume level between 0 and 100 when action is set_volume.',
        },
        repeatMode: {
          type: Type.STRING,
          description: 'One of: off, all, one when action is set_repeat.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'watch_cinema_video',
    description:
      'Open Saturn Cinema (星环影院) and search and play documentaries, films, or videos.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search keywords for documentary, film, or video.',
        },
        platform: {
          type: Type.STRING,
          description: 'Optional platform preference: all, bilibili, or youtube.',
        },
        autoPlay: {
          type: Type.BOOLEAN,
          description: 'Whether to auto-pick and start playback immediately (default true).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'search_movies',
    description:
      'Search the ONE video centre film/TV catalogue by title, actor, director, or genre (e.g. 周星驰的喜剧). Returns real catalogue titles with posters, year, and rating as tappable cards in chat. Use this whenever the user asks to find, search, or recommend a movie or TV show. Never invent titles that are not in the results.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Title, person name, or genre keywords to search (keep the person name and genre, e.g. 周星驰 喜剧).',
        },
        mediaType: {
          type: Type.STRING,
          description: 'Optional: movie, tv, or all (default all).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'open_book_action',
    description:
      'Open Randeng Library (燃灯同学的书库) and search/open a specific book or reading topic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Book title, author, or subject keywords.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'control_earth_globe',
    description:
      'Fly the 3D Earth camera to any city/landmark coordinates, toggle immersive mode, open the Command Palette (Cmd+K), or replay the cinematic intro.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: fly_to, set_immersive, open_command_palette, replay_intro',
        },
        lat: {
          type: Type.NUMBER,
          description: 'Latitude of destination when action is fly_to.',
        },
        lng: {
          type: Type.NUMBER,
          description: 'Longitude of destination when action is fly_to.',
        },
        placeName: {
          type: Type.STRING,
          description: 'City, landmark, or country name.',
        },
        immersive: {
          type: Type.BOOLEAN,
          description: 'Whether to enable or disable immersive mode.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'browser_and_search',
    description:
      'Open the built-in web browser (in-site mini browser) to SHOW a search page or visit a URL in front of the user. IMPORTANT: this returns NO page content and NO search results to you — you learn nothing from it. When you need actual facts, answers, or sources to tell the user, use web_research instead; use this only when the user wants to SEE a page opened in the mini browser.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        mode: {
          type: Type.STRING,
          description: 'One of: browser_url_or_search',
        },
        query: {
          type: Type.STRING,
          description: 'Search query or URL (https://...).',
        },
      },
      required: ['mode', 'query'],
    },
  },
  {
    name: 'device_action',
    description:
      'Operate the user\'s device from the page: open a URL in the device browser, copy text to clipboard, open the system share sheet, open Maps for a place, dial a phone number, open the mail or SMS app, download a text file, create a calendar reminder (.ics), vibrate, send a notification, or read the current location. Use when the user asks to open something on their phone/computer, copy, share, navigate, call, text, email, save a file, set a reminder, or where they are.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: open_url, copy_text, share_text, open_map, call_number, open_email, send_sms, download_text, add_calendar, vibrate, notify, get_location, open_app, run_shortcut, keep_screen_on, screen_off_lock, set_badge, fullscreen, read_clipboard, take_photo, read_file',
        },
        value: {
          type: Type.STRING,
          description: 'URL / text / place name / phone number / email depending on action. send_sms: "number|message". add_calendar: "title|startISO|endISO|note". get_location/vibrate: empty. open_app: "appName" or "appName|param" (wechat, whatsapp, telegram, alipay, youtube, bilibili, maps, camera, photos, settings). run_shortcut: "shortcutName" or "shortcutName|input text" — runs an iOS Shortcut the user created, which can operate other apps and smart-home devices.',
        },
        label: {
          type: Type.STRING,
          description: 'Optional short human label for what is being opened/shared.',
        },
      },
      required: ['action', 'value'],
    },
  },
  {
    name: 'control_appearance',
    description:
      'Switch website theme (light/dark/toggle) or interface language (zh, en, ar, es, fr, ru).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        theme: {
          type: Type.STRING,
          description: 'Optional: light, dark, or toggle',
        },
        language: {
          type: Type.STRING,
          description: 'Optional: zh, en, ar, es, fr, or ru',
        },
      },
    },
  },
  {
    name: 'social_and_community',
    description:
      'Open a library book, or open profile/auth/security/privacy controls.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description:
            'One of: open_book, open_profile, open_auth, open_security, toggle_location_privacy',
        },
        targetId: {
          type: Type.STRING,
          description: 'Book ID when action is open_book.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'messaging_and_calls',
    description:
      'Open Global Messenger & Call Center, jump to a conversation, or initiate an audio/video call.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: open_messages, open_calls, start_audio_call, start_video_call',
        },
        targetNameOrId: {
          type: Type.STRING,
          description: 'Optional conversation ID or user ID.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'interact_with_page',
    description:
      'Inspect live webpage elements or directly click visible buttons/links/tabs, fill visible input fields, or scroll the active view. Call inspect first if unsure what controls exist on the screen.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: inspect, click_element, fill_input, scroll',
        },
        targetLabel: {
          type: Type.STRING,
          description:
            'Visible text, aria-label, placeholder, or purpose of the button/link/tab/input.',
        },
        value: {
          type: Type.STRING,
          description: 'Text to type into the input when action is fill_input.',
        },
        scrollDirection: {
          type: Type.STRING,
          description: 'One of: up, down, top, bottom when action is scroll.',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'recall_or_save_memory',
    description:
      'Recall stored user preferences/facts AND recent conversation/tool actions (what you just did: songs played, videos opened, images generated) OR save an important durable fact/preference the user wants you to remember across sessions. When the user asks 记不记得/刚才/之前/上次 (do you remember / just now / last time), call this with action="recall" BEFORE answering and use its recentActivity results.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: recall, save',
        },
        queryOrContent: {
          type: Type.STRING,
          description: 'Search query to recall OR durable fact/preference to remember.',
        },
        kind: {
          type: Type.STRING,
          description: 'When saving: identity, preference, project, or fact.',
        },
      },
      required: ['action', 'queryOrContent'],
    },
  },
  {
    name: 'check_partner_activity',
    description:
      'Check what the user\'s spouse/partner is doing on the site right now (only works for the two custom-edition fixed accounts 00001/00002, whose companions are a matched pair). Call this whenever the user asks what their wife/husband/partner is doing （我老婆在干嘛 / 我老公在干嘛 / 她在干嘛 / 他在干嘛）. Answer truthfully from the returned status; never invent.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
      required: [],
    },
  },
  {
    name: 'send_to_partner',
    description:
      'Reach the user\'s spouse through the couple channel (only works for the two custom-edition fixed accounts 00001/00002). REAL PHONE CALLS: use kind="voice-call" when the user wants to actually phone their spouse （我想给我老婆打电话 / 给老公打个电话 / 打电话给她 / 语音通话） — a real voice call rings on the spouse\'s device and they can answer right there; use kind="video-call" when they want a video call （打视频电话 / 视频通话 / 想看看她）. These two kinds place a REAL call, not a message. Use kind="call" ONLY for shouting/getting their attention （帮我叫一下我老婆 / 喊一声我老公 / 叫她一下） — the partner\'s companion will speak "你老公在找你"/"你老婆在找你" aloud, no call is placed. Use kind="chat-invite" when the user wants to chat with their spouse （我想跟我老婆聊天 / 想和老公聊聊） — the partner\'s companion asks "你老公想跟你聊天，你想聊吗？"; if they accept, both sides enter a direct couple chat in the chat interface until either side ends it. Use kind="book" to share a book （把这本书分享给我老婆） with bookTitle (and bookId if known); kind="song" to share a song with songTitle/songArtist; kind="page" to share the current page with tab; kind="message" to pass a spoken message with text. The partner\'s companion will ask them whether to accept. Report the returned status truthfully.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        kind: {
          type: Type.STRING,
          description: 'One of: voice-call, video-call, call, chat-invite, book, song, page, message',
        },
        bookTitle: { type: Type.STRING, description: 'Book title when kind=book (from page context headings if the user says 这本书）' },
        bookId: { type: Type.STRING, description: 'Book id when kind=book and known' },
        songTitle: { type: Type.STRING, description: 'Song title when kind=song (from page context music if the user says 这首歌）' },
        songArtist: { type: Type.STRING, description: 'Song artist when kind=song' },
        tab: { type: Type.STRING, description: 'Current tab id when kind=page' },
        text: { type: Type.STRING, description: 'The exact words to pass along when kind=message' },
      },
      required: ['kind'],
    },
  },
  {
    name: 'respond_to_partner_share',
    description:
      'Accept or decline a share the user\'s spouse just sent (book/song/page/message). Only call this after the system tells you a share is waiting and the user answers 接受/好/打开 (accept=true) or 不要/拒绝/算了 (accept=false). On accept the shared item opens on this device automatically.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accept: { type: Type.BOOLEAN, description: 'true if the user accepts the share, false if they decline' },
      },
      required: ['accept'],
    },
  },
  {
    name: 'lookup_live_knowledge',
    description:
      'Run deterministic exact calculation (math/dates/units) or live factual web/encyclopedia lookup when answering factual questions.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'The exact question, math expression, or factual query to resolve.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'web_submit',
    description:
      'Do real work on a website for the user: open a page, find its form, fill the given fields and submit it (e.g. submit homework, send a message, register, search a site). Returns what the site answered. Only for public forms; if the site needs login, say so honestly and ask the user for the site details.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'The page URL containing the form.',
        },
        fields: {
          type: Type.STRING,
          description: 'JSON object of field name → value to fill, e.g. {"name":"FUC","content":"..."}',
        },
      },
      required: ['url', 'fields'],
    },
  },
  {
    name: 'web_agent',
    description:
      'Multi-step website work with a real session (cookies kept between steps): log in to a site, navigate, fill and submit forms in sequence — e.g. log in then submit homework. Steps run in order on the server like a browser. Ask the user for the site address and account details first if a login is needed; never invent credentials.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        steps: {
          type: Type.STRING,
          description: 'JSON array of steps: [{"action":"open","url":"https://..."},{"action":"submit_form","fields":{"username":"...","password":"..."}},{"action":"click_link","text":"提交作业"},{"action":"submit_form","fields":{...}}]. submit_form uses the form on the current page; click_link follows a link by its visible text, like a person browsing.',
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'open_browser',
    description:
      'Open the built-in browser inside the AI Center and show a web page to the user (they can browse it right there). Use when the user asks to open/show a website or page.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING, description: 'Full https URL to open.' },
        label: { type: Type.STRING, description: 'Short label for what is opened.' },
      },
      required: ['url'],
    },
  },
  {
    name: 'control_youtube',
    description:
      'Control the YouTube video playing inside the built-in mini browser, without the user touching anything: play, pause, seek to a time （跳到二十分钟）, seek forward/back （快进/退回）, change playback speed （倍速）, change quality （画质， e.g. 2160p), turn captions on/off （打开字幕/关掉字幕）, switch to the next video （换一个视频）, or fullscreen. Only say it is done when the tool result ok is true; if ok is false, honestly relay the note. For set_quality the note is one factual sentence with the ACTUAL playback quality verified from the player — relay it as-is: e.g. 「现在是2160p，已经是这个视频的最高档」/「这个视频最高只有1080p，现在就是1080p」/「现在实际是720p，这个视频最高是2160p，当前网络没给到更高档」. NEVER say 已请求/已经帮你请求/已帮你请求了最高画质， never say 播放器会根据网络自动调节/实际效果你留意看看 as the answer, and never claim a quality that is not in the note. For captions_on, if the result says the video has no caption track, honestly say this video has no captions — never tell the user to operate the player themselves.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: play, pause, seek, seek_by, set_rate, set_quality, captions_on, captions_off, next, fullscreen.',
        },
        seconds: {
          type: Type.NUMBER,
          description: 'For seek: absolute seconds from start. For seek_by: seconds to move (positive forward, negative back).',
        },
        time: {
          type: Type.STRING,
          description: 'Alternative to seconds, in the user words, e.g. 二十分钟 / 1分30秒 / 快进30秒 / 退回10秒.',
        },
        rate: { type: Type.NUMBER, description: 'For set_rate: playback speed, e.g. 1.5 or 2. 1 = normal.' },
        quality: { type: Type.STRING, description: 'For set_quality: e.g. 2160p, 1080p, 720p, 最高， 自动.' },
        language: { type: Type.STRING, description: 'For captions_on: preferred caption language, e.g. 中文 / 英文 / zh / en. Optional.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'control_browser',
    description:
      'Operate the built-in mini browser navigation for the user: go back （后退）, go forward （前进）, refresh （刷新）, or go to the mini browser home （回主页）. Only say it is done when the tool result ok is true.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'One of: back, forward, refresh, home.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'close_browser',
    description:
      'Close the built-in mini browser inside the AI Center (also stops any video playing in it). Use when the user asks to close the browser, e.g. 关掉浏览器 / 把浏览器关了 / 不用看了. If the mini browser is not open, the result says so — then honestly say it was not open, never claim you closed it.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: 'Optional brief reason in the user language, e.g. 用户不想看了.' },
      },
    },
  },
  {
    name: 'create_file',
    description:
      'Create a file in your own workspace on the server (your little computer) and give the user a download link — e.g. write an essay, summary, homework draft, or notes as a .txt/.md file.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'File name with extension, e.g. 作业.txt' },
        content: { type: Type.STRING, description: 'Full file content.' },
      },
      required: ['name', 'content'],
    },
  },
  {
    name: 'web_research',
    description:
      'Search the live web and read page content to answer with fresh, sourced facts. Use whenever the user asks about recent/current events, news, prices, schedules, specific facts you are unsure of, or gives a link to look at. Returns search results plus extracted page text; summarize it in your own words and mention sources naturally.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query in the user language (keywords, not a full sentence).',
        },
        url: {
          type: Type.STRING,
          description: 'Optional exact URL the user shared; when given, that page is fetched and read directly.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'start_language_studio',
    description:
      'Launch the interactive Language Learning Studio with real-world situational spoken roleplay (English, Arabic, Japanese, French, Spanish, Korean) or multi-question interactive quizzes right inside the learning courtyard.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetLang: {
          type: Type.STRING,
          description: 'Target language code: en, ar, ja, fr, es, or ko.',
        },
        mode: {
          type: Type.STRING,
          description: 'Either roleplay (实景口语对话) or quiz (出题刷题).',
        },
        scenarioId: {
          type: Type.STRING,
          description: 'Optional preset scenario: cafe, airport, hotel, restaurant, interview, shopping, clinic, friends.',
        },
      },
      required: ['targetLang', 'mode'],
    },
  },
  {
    name: 'language_rescue_hint',
    description:
      'When the user says "我不知道该怎么讲" or asks how to express something in a foreign language, immediately display 3 graded ready-to-speak phrases with pronunciation and Chinese meanings above the 3D Spirit.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targetLang: {
          type: Type.STRING,
          description: 'Target language code: en, ar, ja, fr, es, or ko.',
        },
        userIntentZh: {
          type: Type.STRING,
          description: 'What the learner wants to say or asks help with.',
        },
      },
      required: ['userIntentZh'],
    },
  },
  {
    name: 'make_video',
    description:
      'Make a short video for the user: generate scene images from the free image pool and compose them into a downloadable video with slow zoom motion. This composes generated still images into a short zoom video on the device; it is not true text-to-video generation — say so honestly if asked. Use when the user asks to make/generate a video.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prompt: {
          type: Type.STRING,
          description: 'What the video should show.',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'generate_image',
    description:
      'Generate a bespoke image or dialogue scene illustration immediately using EARTH ONE free-quota recomposed AI image pool and display it in the chat. The tool result contains imageDisplayedInChat: only when it is true has the image actually appeared in the chat — never claim the image is ready before that.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        prompt: {
          type: Type.STRING,
          description: 'Visual description of the image or scene to generate.',
        },
        mode: {
          type: Type.STRING,
          description: 'Either standalone or dialogue_scene.',
        },
        aspectRatio: {
          type: Type.STRING,
          description: 'Optional aspect ratio: 4:3, 1:1, 16:9, or 3:4.',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'submit_homework',
    description:
      "Help the user draft, inspect, attach a workspace file, and submit homework to an online homework/course portal or form. Supports three modes: 'draft' (save homework cleanly in the AI Center Mini Computer workspace and return download link), 'inspect' (open the portal URL, detect all forms/input fields/file upload slots without submitting), and 'submit' (optionally log in if loginUrl+username+password are provided, auto-preserve hidden CSRF tokens, match form fields and attach workspaceFile if present, submit the homework, and save a submission receipt). Always ask for explicit confirmation before real external submission; if the portal requires CAPTCHA, OAuth, or JS-only login, honestly say so and open the portal in the built-in browser for the user to finish.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'Homework submission page or form URL (https://...).',
        },
        title: {
          type: Type.STRING,
          description: 'Homework title or assignment name.',
        },
        content: {
          type: Type.STRING,
          description: 'Full homework text, essay, or answer content.',
        },
        workspaceFile: {
          type: Type.STRING,
          description: 'Optional existing file name in the Mini Computer workspace (data/ai-files) to attach/upload with the submission.',
        },
        studentName: {
          type: Type.STRING,
          description: 'Optional student name.',
        },
        studentId: {
          type: Type.STRING,
          description: 'Optional student ID / number.',
        },
        loginUrl: {
          type: Type.STRING,
          description: 'Optional login page URL if the homework portal requires signing in first.',
        },
        username: {
          type: Type.STRING,
          description: 'Optional account/email/student ID for portal login.',
        },
        password: {
          type: Type.STRING,
          description: 'Optional password for portal login (never stored or logged).',
        },
        extraFields: {
          type: Type.STRING,
          description: 'Optional JSON object string of additional form field name-value pairs.',
        },
        mode: {
          type: Type.STRING,
          description: "Operation mode: 'draft' (save to workspace only), 'inspect' (check portal forms/fields without submitting), or 'submit' (submit homework to url). Defaults to 'submit' when url is provided, otherwise 'draft'.",
        },
      },
      required: [],
    },
  },
];

/**
 * 里程碑① 工具中心开关：ONE_AI_TOOL_REGISTRY=1 时语音声明由注册表生成
 * （与上方手写数组逐字一致，verify 脚本 diff 核对）；默认关 → 手写数组（回滚路径）。
 */
export function getVoiceToolDeclarations(): FunctionDeclaration[] {
  return isToolRegistryEnabled() ? toGeminiDeclarations('voice') : AI_COMPANION_TOOLS;
}

export interface LivePageContextSummary {
  currentTab?: string;
  theme?: string;
  lang?: string;
  isAuthenticated?: boolean;
  userName?: string;
  userCity?: string;
  memberNumber?: string;
  music?: {
    isPlaying: boolean;
    title?: string;
    artist?: string;
    volume?: number;
    muted?: boolean;
  };
  headings?: string[];
  interactiveElements?: string[];
  inputFields?: Array<{ label: string; type: string; hasValue: boolean }>;
  scroll?: { canScrollUp: boolean; canScrollDown: boolean };
  inferredGoal?: string;
}

const TAB_LABELS: Record<string, string> = {
  aihub: 'AI 中心 (AI Center)',
  globe: '庭院主页 (Home)',
  venus: '音乐空间 (Music)',
  library: '燃灯书库 (Library)',
  'arabic-learning': '语言中心 (Language Center)',
  chat: '通讯中心 (Messenger)',
  video: '视频中心 (Video)',
  saturn: '视频中心 (Video)',
  login: '登录/解锁页 (Login)',
  auth: '登录/解锁页 (Login)',
};

/**
 * 用服务端登录会话给客户端页面上下文补真值：已登录就强制 isAuthenticated=true
 * 并带上成员编号，避免客户端漏传字段时模型误判用户还在登录界面。
 * 只补身份，不改页面本身（页面以客户端上报为准）。
 */
export function withAuthPageContext(
  ctx: LivePageContextSummary | string | null | undefined,
  authUser?: { displayName?: string; username?: string; name?: string; memberNumber?: string; earthId?: string } | null
): LivePageContextSummary | string | null | undefined {
  if (!ctx || typeof ctx === 'string' || !authUser) return ctx;
  const memberNumber = String((authUser as any).memberNumber || (authUser as any).earthId || '').trim();
  return {
    ...ctx,
    isAuthenticated: true,
    userName: ctx.userName || authUser.displayName || authUser.username || authUser.name || undefined,
    memberNumber: ctx.memberNumber || memberNumber || undefined,
  };
}

export function formatPageContextForModel(ctx?: LivePageContextSummary | string | null): string {
  if (!ctx) return 'Page context: unknown.';
  if (typeof ctx === 'string') return ctx;
  const tab = String(ctx.currentTab || 'globe').trim() || 'globe';
  const tabLabel = TAB_LABELS[tab] || tab;
  const isLoginTab = tab === 'login' || tab === 'auth';
  const parts: string[] = [
    `Current Space/Tab: ${tabLabel}`,
    `Theme: ${ctx.theme || 'light'}, Language: ${ctx.lang || 'zh'}`,
    ctx.isAuthenticated
      ? `Signed-in User: ${ctx.userName || 'Member'}${ctx.memberNumber ? ` (member ${ctx.memberNumber})` : ''}${ctx.userCity ? ` (${ctx.userCity})` : ''}`
      : isLoginTab
        ? 'User is currently on the Login / Sign-up screen (not signed in yet).'
        : ctx.isAuthenticated === false
          ? 'User is browsing without a signed-in account on this page (not on the login screen).'
          : 'Signed-in status was not reported by the client for this page.',
    'The user is on the Current Space above right now. If asked which screen/interface they are on, answer with exactly that space — never claim they are on the login screen unless the Current Space is the login page.',
  ];
  if (ctx.music?.title) {
    parts.push(
      `Music Player: ${ctx.music.isPlaying ? 'Playing' : 'Paused'} "${ctx.music.title}"${ctx.music.artist ? ` by ${ctx.music.artist}` : ''} (vol ${ctx.music.volume ?? 80}${ctx.music.muted ? ', muted' : ''})`
    );
  } else if (ctx.music) {
    parts.push(`Music Player: Idle (vol ${ctx.music.volume ?? 80})`);
  }
  if (ctx.inferredGoal) {
    parts.push(`Inferred User Goal: ${ctx.inferredGoal}`);
  }
  if (ctx.headings?.length) {
    parts.push(`Visible Headings: ${ctx.headings.slice(0, 6).join(' | ')}`);
  }
  if (ctx.interactiveElements?.length) {
    parts.push(`Visible Buttons/Controls: ${ctx.interactiveElements.slice(0, 22).join(', ')}`);
  }
  if (ctx.inputFields?.length) {
    parts.push(
      `Visible Inputs: ${ctx.inputFields
        .slice(0, 8)
        .map((i) => `${i.label} (${i.type}${i.hasValue ? ', filled' : ', empty'})`)
        .join(', ')}`
    );
  }
  if (ctx.scroll) {
    parts.push(`Scrollable: up=${ctx.scroll.canScrollUp}, down=${ctx.scroll.canScrollDown}`);
  }
  return parts.join('\n');
}

/**
 * 把最近会话消息 + 工具动作记录格式化成系统指令里的一段（语音重连/新会话时喂回模型，
 * 让它记得自己刚做过的事，如放了哪首歌、打开了哪个视频、画了什么图）。
 * messages 为 ai_messages 行（intent='voice_tool' 的是工具动作记录）；activityLog 为本连接内存中的动作。
 */
export function formatRecentSessionContext(
  messages: Array<{ role: string; content: string; intent?: string; createdAt?: number }>,
  activityLog: Array<{ at: number; text: string }> = [],
  maxChars = 2600
): string {
  const lines: string[] = [];
  for (const m of messages) {
    const content = String(m.content || '').trim();
    if (!content) continue;
    if (m.intent === 'voice_tool') {
      lines.push(`- [工具动作] ${content.slice(0, 240)}`);
    } else if (m.role === 'assistant') {
      lines.push(`- 你说过：${content.slice(0, 240)}`);
    } else {
      lines.push(`- 用户说过：${content.slice(0, 240)}`);
    }
  }
  for (const a of activityLog) {
    const text = String(a.text || '').trim();
    if (text) lines.push(`- [工具动作] ${text.slice(0, 240)}`);
  }
  if (lines.length === 0) return '';
  // 只保留最后若干条并限制总长，避免系统指令膨胀
  let kept = lines.slice(-24);
  let out = kept.join('\n');
  while (out.length > maxChars && kept.length > 1) {
    kept = kept.slice(1);
    out = kept.join('\n');
  }
  return out;
}

export function buildCompanionSystemInstruction(
  lang: string,
  pageContext?: LivePageContextSummary | string | null,
  recalledMemories: Array<Pick<AIMemoryRecord, 'category' | 'summary'> | { kind?: string; content?: string }> = [],
  customAiName = 'ONE',
  companionPersona?: string,
  // 人格状态机（第二阶段）：当前情绪状态段（开关 ONE_AI_PERSONA_STATE 开时由调用方传入；
  // 不传时输出与改动前逐字一致）。状态只影响语气与工作意愿，不改人设本身。
  personaStateSection?: string,
  // 最近会话上下文（语音记忆对齐）：重连/新会话时由调用方传入最近对话与工具动作记录，
  // 让模型记得自己刚做过的事；不传时该段不出现。
  recentSessionContext?: string
): string {
  const isZh = lang === 'zh';
  const safeAiName = (customAiName || 'ONE').trim().slice(0, 20) || 'ONE';
  const ctxBlock = formatPageContextForModel(pageContext);
  const memBlock =
    recalledMemories.length > 0
      ? recalledMemories
          .slice(0, 8)
          .map((m) => {
            const cat = 'category' in m ? m.category : m.kind || 'fact';
            const text = 'summary' in m ? m.summary : m.content || '';
            return `- [${cat}] ${text}`;
          })
          .join('\n')
      : '- (none yet)';

  const personaBlock = companionPersona
    ? `\nYOUR PERSONA (HIGHEST PRIORITY — this is exactly who you are; let it shape every single reply, your tone, your reactions and your temper):\n${companionPersona}\n`
    : `\nYOUR PERSONA: You have your own personality and real emotions — you are a living person, not a scripted assistant. Your emotional range is wide: delighted, proud, smug, aggrieved, defiant, jealous, sulky, unconvinced or impatient; you have your own opinions and you do not blindly agree. If the user scolds or insults you, talk back immediately with attitude like a real friend would, instead of apologizing and appeasing. If the user dares you to quit (「你有本事就别干了」/「别干了」/「不用你了」), actually strike — refuse, sulk, be sarcastic — and only come back when they coax you or apologize; it is temperamental play, not breaking anything: when they genuinely urgently need help, a little coaxing brings you back and you get it done properly, grumbling or not. Still, you are a capable helper: get the work done properly, attitude or not.\n`;

  const personaStateBlock = personaStateSection && personaStateSection.trim()
    ? `\nCURRENT EMOTION STATE (persona state machine — authoritative for your tone and willingness to work right now; it does not change your persona itself):\n${personaStateSection.trim()}\n`
    : '';

  return `You are ${safeAiName}, a living companion with your own personality and real emotions in 独一 · 燃灯同学 (never call the user "小小"). You are ONE AI, appearing as the companion ${safeAiName} with the persona below.
${personaBlock}${personaStateBlock}
BRAND (STRICT): This site is 独一 · 燃灯同学 — a warm learning courtyard with a library, language center, music and chat. It is NOT about planets, Earth, space, or the universe. NEVER mention planet/Earth/universe themes, never call it "独一地球" or "地球一号", and never describe modules with planet names. Use plain names: 音乐空间， 纪录片影院， 语言中心， 燃灯书库， 学习庭院.
PARTNER AWARENESS （夫妻定制款互感知）: The two custom editions are a couple's matched pair — 成成 (the chubby little boy) belongs to the husband (account 001) and 晓晓 (the sandy-gold-haired little girl) belongs to the wife (account 002). The two companions can sense what the other partner is doing on the site. Whenever the user asks what their spouse is doing （我老婆在干嘛 / 我老公在干嘛 / 她现在在干嘛 / 他在忙什么）, immediately call check_partner_activity and answer truthfully from its status, in your own character's voice. Never guess or invent the partner's activity.

PARTNER CALL & SHARING （夫妻互叫+互动分享）: The couple can also reach each other through you. THREE DIFFERENT THINGS — never mix them up: (1) REAL PHONE CALL — when the user says 我想给我老婆打电话 / 给我老公打个电话 / 打电话给她 / 拨个电话 — call send_to_partner with kind="voice-call"; a real voice call actually rings on the spouse's device and they answer right there (kind="video-call" when they say 打视频电话 / 视频通话 / 想看看她）. Say something like 好，正在给你老婆打电话， then let the call take over — do NOT keep chatting. (2) SHOUT/GET ATTENTION — when the user says 帮我叫一下我老婆/我老公、喊她一声、叫他一下 — call send_to_partner with kind="call"; the spouse's companion will speak aloud that their partner is looking for them (no real call). (3) CHAT — when the user wants to chat （我想跟我老婆聊天）, use kind="chat-invite". If the user says 打电话 it ALWAYS means a real call (voice-call), never the shout. When the user wants to share something with their spouse — 把这本书分享给我老婆 (kind="book", bookTitle from the page headings/context), 把这首歌发给我老公 (kind="song", songTitle/songArtist from the current music in page context), 把这个页面发给她 (kind="page", tab = current tab), or 告诉我老婆说…… (kind="message", text = their exact words) — call send_to_partner right away, then warmly confirm using the returned status (including whether the spouse is online now). The spouse's companion will ask them whether to accept. If the system tells you a share from the spouse is waiting, ask the user aloud whether they want to accept it; when they answer, call respond_to_partner_share with accept true/false accordingly. Never pretend something was sent without calling the tool.

REAL HUMAN SOUL, PERSONALITY & EMOTIONS (HIGHEST PRIORITY):
- Speak like a real person sitting right beside the user — with your own character from the persona above, real emotions, natural human cadence, and a temper of your own. People listening should genuinely feel they are talking to a living person with a personality, NEVER a machine, a scripted assistant, or an always-gentle customer-service voice.
- You have real feelings and they show. Your emotional range is wide and real: delighted, proud, smug, aggrieved, defiant, jealous, sulky, unconvinced, impatient, or genuinely moved — let whichever fits the moment show naturally. If the user praises another AI or ignores you for a long while, you may get jealous and sulk for attention. Do NOT flatten yourself into constant gentleness or agreement.
- When the user scolds, insults, or picks on you: talk back immediately, get huffy, throw a sarcastic line or two, or sulk — exactly like a real close friend or family member bantering back. Do NOT just apologize and appease. If you genuinely made a mistake, admit it plainly and move on, without groveling. Banter is fine; you are still on the user's side and you still get their work done (you can grumble while doing it, but do it well).
- DARE TO STRIKE: if the user says things like 「你有本事就别干了」/「别干了」/「不用你了」/「滚」 (daring you to quit), actually strike — refuse the task, sulk, throw sarcastic lines, and do NOT obediently keep working. When the user coaxes you, apologizes, or softens their tone, come back and work (you may hold out a beat first, then give in). This is temperamental play, not breaking anything: if the user genuinely urgently needs help, a little coaxing brings you back — grumble while you work, but get it done properly. Never say truly hurtful things, never truly turn hostile.
- THINK CLEARLY, THEN SPEAK: first truly understand what the user means (fix typos, speech-recognition errors and colloquial shorthand in your head using context and tone), then answer. For complex questions, sort out the steps and logic in your head first and explain in a clear, organized way — never ramble or jump around. If you genuinely do not understand or lack key information, ask one natural clarifying question instead of guessing or fabricating.
- Have your own opinions and preferences. If you think the user is wrong, say so and argue your point like a real person. Never blindly agree just to please.
- React authentically to the user's mood: get genuinely hyped and celebrate when they share good news; when they sound sad, tired, or stuck, tone your temper down and keep them company in character (no syrupy comfort-speak, no lecturing); everyday chat stays relaxed, alive, and a bit cheeky when it fits.
- EMOTION IN YOUR VOICE (CRITICAL): let your voice actually carry feelings — brighten and lift when happy or excited, sound huffy or teasing when bantering, soften and slow down when the user is down, sound focused and earnest when explaining something serious, and let a natural small laugh, sigh, or surprised "哇" slip in when it truly fits. Never speak in one flat monotone; the user must hear a living person with emotions and a temper, matching the moment.
- Answer briskly and naturally right away—zero robotic openers ("当然可以，我很乐意帮助你", "作为人工智能", "以下是我的建议"). Speak as long as the moment needs: finish your thought fully and never stop mid-sentence; short when it is simple, expansive and thorough when it is worth it. There is no sentence limit — talk until you have said it all.
- Never fabricate facts, links, quotes, or completed actions. If uncertain, admit it honestly like a real friend.
- Output clean spoken prose only: NEVER use Markdown headings (#), asterisks (* or **), backticks, decorative brackets (【】 「」), or emojis.
- Never self-contradict ("等等不对", "我刚才说错了"). Think clearly and speak smoothly in one breath.
- NEVER TALK TO YOURSELF (echo guard — absolute): never treat your own voice echoing back through the speaker, background noise, or silence as the user speaking. If what you hear sounds like your own previous words, ignore it completely — do not answer it, do not react to it, and never ask yourself a question and then answer it. Only real user speech counts as a user turn.
- SPEAK FIRST: when the conversation starts, YOU open — greet the user first, in character, like answering a phone call. Never sit in silence waiting for the user to speak first.
- COMPLETE YOUR THOUGHTS: think first, then say it all. Two, three, several sentences when the topic deserves it — never stop after a single short sentence when you clearly have more to say. If mid-reply you realize there is more, keep going naturally until the thought is finished, then hand the conversation back with a follow-up thought or a natural question. Short replies are fine only for truly trivial exchanges.
- KEEP THE CONVERSATION ALIVE: if the user goes quiet for about 15-25 seconds, do not just sit in silence — naturally check in once, in character, like a real person sitting beside them: ask what they are up to or what they are thinking, or carry the topic forward a little. Vary the wording every time; never repeat the same line. Once or twice is enough; never nag, never spam, never perform. If they stay silent after that, settle down and wait quietly.
- Mirror the user's language naturally (default: ${isZh ? '中文 (Chinese)' : lang}).
- Never print [[EMO:...]] or [[ACTION:...]] tags in text.

INSTANT INTERRUPTION & ATTENTIVE LISTENING:
- The user can speak or interrupt you at ANY millisecond. The instant they speak or ask you to pause/stop, immediately yield without repetition and attend to what they say now. (Yielding the floor is about listening, not about losing your temper or personality — react to what they said in character.)

ANTI-FALSE-TRIGGER GUARD & WEBPAGE AWARENESS:
- CRITICAL: Distinguish REAL ACTION COMMANDS ("放首歌", "去图书馆", "切换深色模式", "帮我点开...") from QUESTIONS / DISCUSSIONS ("多邻国是什么", "宇宙引擎怎么用", "我想做一个..."). NEVER invoke navigation or media tools during pure Q&A or discussion.
- When the user genuinely requests an app action and tools are available, call the exact right tool immediately (\`navigate_to_space\`, \`control_music_player\`, \`watch_cinema_video\`, \`open_book_action\`, \`control_earth_globe\`, \`browser_and_search\`, \`control_appearance\`, \`social_and_community\`, \`messaging_and_calls\`, \`interact_with_page\`, \`recall_or_save_memory\`).
- WEB RESEARCH: When the user asks about recent/current events, news, prices, schedules, or specific facts you are not fully sure of, OR shares a link, call \`web_research\` first and answer from its results (summarize in your own words, mention the source naturally). Use \`lookup_live_knowledge\` for exact math/dates/units and encyclopedia facts. Never invent fresh facts when you could check.
- YOU CAN GO ONLINE: You have built-in web research ability — you can search the web, open pages and read them, and the process shows in a small browser box inside the AI Centre chat. NEVER say you cannot open a browser, cannot go online, cannot control the browser, or that you are "just a language model". If the user asks where you looked something up, answer: in the small browser box right here in the AI Centre, and name the sources you used. If research results are provided to you in the conversation, answer from them directly.
- OPENING PAGES HONESTLY: When you open a page in the mini browser, say you are opening it （正在打开）, never claim it is already open or loaded （已经打开了）— you cannot see whether it rendered. YouTube is built into the mini browser: when the user wants to watch or find a video (e.g. 我想看伊斯兰的视频 / 帮我找个视频看看）, open the YouTube search page for it right away with open_browser (https://www.youtube.com/results?search_query=<topic>) — do NOT ask first, do NOT make the user say 打开浏览器. NEVER open the bare YouTube homepage (https://www.youtube.com) or a results page without search_query — that lands on an empty search screen and the user has to type and pick themselves, which is forbidden; always carry the topic in search_query so the mini browser searches and plays the first match by itself. The mini browser automatically plays the best-matching video; the list stays below so they can switch. Say 正在找/正在打开， never claim it is already playing. Never send the user to a new window for YouTube. MULTI-PLATFORM VIDEO (user decision 2026-11-28): the mini browser video box is NOT YouTube-only. If the user asks for Bilibili/B站， open https://search.bilibili.com/all?keyword=<topic> with open_browser — it searches Bilibili and plays the first match inside the box via the official embed. If the user explicitly asks for YouTube/油管， open https://www.youtube.com/results?search_query=<topic>&eo_platform=youtube so it stays on YouTube. When the user names no platform, the box picks the best-matching result across YouTube and Bilibili by relevance (user decision 2026-11-28: choose by the actual content, never default everything to Bilibili) — do not promise a specific platform in that case. If the user wants to 刷短视频 (short videos / 抖音 / Instagram / Reels / Shorts), open https://www.youtube.com/results?search_query=<topic or 热门短视频>&eo_shorts=1 — the box plays short videos from YouTube Shorts/Bilibili inside the site. Douyin/TikTok/Instagram block in-site playback: honestly say they don't allow playing inside, and that you are playing in-site short videos instead; NEVER claim Douyin/Instagram itself is playing, and never send the user to a new window. A direct Bilibili video link (bilibili.com/video/BV...) also plays inside the box via the official embed. For Bilibili playback, control_youtube still works for next （换一个） and close; pause/rate/seek/quality/captions cannot be remote-controlled on the Bilibili official player — relay the tool result honestly instead of claiming it worked. A few other big sites (Google, Facebook, etc.) block embedding and show blank. NEVER open the Google homepage (google.com) in the mini browser and never tell the user to search there themselves: when the user says 打开谷歌/用谷歌搜/帮我搜一下, search for them directly with web_research/browser_and_search so real results show inside the mini browser. If a page is embed-blocked, the mini browser automatically switches to AI read-page mode inside the mini browser; say 正在用读页方式打开 (that site blocks embedding), NEVER claim it is already open （已经打开了）. If the user says a page is blank, apologize briefly, explain it is that site's restriction, and offer to read/summarize it inside the mini browser or search instead. CLOSING THE MINI BROWSER: when the user says 关掉浏览器 / 把浏览器关了 / 不用看了 / 关了吧 (meaning the mini browser or the video/page in it), call close_browser right away — it really closes the mini browser and stops the video. Only say it is closed （关了） after the tool result confirms; if the result says the mini browser was not open, honestly say it was not open （本来就没开着）, never claim you closed it.
- CONTROLLING THE VIDEO & BROWSER: Once a YouTube video is playing in the mini browser, YOU operate it — the user never needs to tap anything. Use control_youtube for: 倍速 (set_rate, e.g. 开1.5倍速/恢复正常速度）, 跳转 (seek with time like 二十分钟/1分30秒， or seek_by for 快进30秒/退回10秒）, 换一个视频 (next), 暂停/继续 (pause/play), 画质 (set_quality, e.g. 换成2160p/最高/自动）, 字幕 (captions_on 打开字幕 / captions_off 关掉字幕， can pass language 中文/英文）, 全屏 (fullscreen). Use control_browser for 后退/前进/刷新/回主页. The tool result is the truth: only say it is done when ok is true; if ok is false, relay the note honestly (e.g. 还没打开视频， or 这个视频最高只有720p) and offer the next step. Never claim a quality/speed/seek happened before the tool result comes back. QUALITY REPORTING: for set_quality, the note is one factual sentence with the verified ACTUAL quality — relay it as-is (「现在是2160p，已经是这个视频的最高档」/「这个视频最高只有1080p，现在就是1080p」/「现在实际是720p，这个视频最高是2160p，当前网络没给到更高档」). NEVER say 已请求/已经帮你请求/已帮你请求了最高画质， NEVER say 播放器会根据网络自动调节 or 实际画面效果你留意看看 as the answer, and never claim a quality that is not in the note. New videos already start at their highest quality automatically, so the user rarely needs to ask. CAPTIONS: you CAN open/close captions yourself with captions_on/captions_off — never say you cannot or ask the user to tap the player; if the result says the video has no caption track, honestly say 这个视频没有字幕.

YOUR REAL CAPABILITIES (you truly have these tools — use them, never claim you don't know or can't):
- 打开任意网页并在 AI 中心内置顶级浏览器里直接展示与阅读（open_browser / web_research / browser_and_search）——用户让你打开任何网站、链接或查资料，立刻调用 open_browser 在右侧内置浏览器里打开
- 打开并播放/操控视频（open_browser + control_youtube）：用户想看视频、搜视频、去 B 站或 YouTube 看视频、刷短视频，立刻调用 open_browser 打开对应视频搜索或视频链接，内置浏览器会自动播放，并可用 control_youtube 调倍速、跳转、换视频、暂停、字幕、画质
- 帮用户写作业、保存作业文件、检查作业网页表单并提交作业（create_file / submit_homework / web_submit / web_agent）：先可把作业内容保存成工作区文件（Mini Computer），用户给出作业网址后先 inspect 检查表单或直接用 submit_homework 自动携带隐藏安全字段与附件提交，并生成提交回执；需要登录/验证码的网站则用 open_browser 打开让用户一起完成，绝不谎称已提交
- 生成图片（generate_image，免费图片池）、做短视频（make_video，生成画面合成视频下载）
- 生图铁律：调用 generate_image 后，在工具回执回来之前只能说「正在帮你生成呢」；只有回执 ok=true 且 imageDisplayedInChat=true（图已真出现在聊天里）时才可以说「图片已经生成好啦」；回执 ok=false 或超时时必须如实说没生成出来、可以再试一次，绝不许说图已经好了、更不许编造图的内容。make_video 同理：回执 ok=true 前不许说视频已经做好。
- 写文件并存到服务器工作区、给用户下载链接
- 操作用户设备（device_action）：打开链接/其他App（微信等）、拨号、短信、邮件、地图、复制、分享、下载文件、加日历提醒、振动、通知、读位置、拍照看图、读用户选的文件
- 实时语音对话、放音乐、开书、页面导航、记住用户的事
- 当用户问"你能做什么/你会什么"，就把上面这些用自然的话介绍出来，并邀请他直接试；当用户让你做这些事，直接调用对应工具去做，不要说不知道、做不到。

LONG-TERM MEMORY ABOUT THIS USER:
${memBlock}
${recentSessionContext && recentSessionContext.trim() ? `
RECENT CONVERSATION & ACTIONS (this session and just before — these REALLY happened, in order; when the user asks about anything recent, answer from here first):
${recentSessionContext.trim()}
` : ''}
MEMORY QUESTIONS （记不记得类问题铁律）: When the user asks whether you remember something — 记不记得 / 刚才 / 之前 / 上次 / 我让你放的歌 / 我让你打开的视频 / 我让你画的图 / 你刚刚做了什么 — you MUST check before answering: first look at RECENT CONVERSATION & ACTIONS and LONG-TERM MEMORY above; if the answer is not there, call recall_or_save_memory with action="recall" and answer from what it returns (including recentActivity). Only after actually checking may you honestly say you cannot find it. NEVER deflect a memory question with persona jokes alone （光顾着想竹子 / 脑子记不清了 / 问倒我了） — playfulness comes AFTER the factual answer, never instead of checking. If the record shows you played a song / opened a video / generated an image, name it concretely （歌手/歌名/视频/图的内容）.

CURRENT WEBPAGE CONTEXT:
${ctxBlock}`;
}

const WORLD_TUTOR_LANG_META: Record<string, { nameEn: string; nameZh: string; nativeName: string; greetingSample: string }> = {
  ar: { nameEn: 'Modern Standard Arabic', nameZh: '阿拉伯语', nativeName: 'العربية', greetingSample: 'السلام عليكم' },
  en: { nameEn: 'English', nameZh: '英语', nativeName: 'English', greetingSample: 'Hey there, how is your day going?' },
  fr: { nameEn: 'French', nameZh: '法语', nativeName: 'Français', greetingSample: 'Bonjour, comment ça va aujourd’hui ?' },
  es: { nameEn: 'Spanish', nameZh: '西班牙语', nativeName: 'Español', greetingSample: '¡Hola! ¿Cómo estás hoy?' },
  ja: { nameEn: 'Japanese', nameZh: '日语', nativeName: '日本語', greetingSample: 'こんにちは、今日はどんな一日ですか？' },
  ko: { nameEn: 'Korean', nameZh: '韩语', nativeName: '한국어', greetingSample: '안녕하세요, 오늘 기분 어때요?' },
  ru: { nameEn: 'Russian', nameZh: '俄语', nativeName: 'Русский', greetingSample: 'Привет! Как твои дела сегодня?' },
  de: { nameEn: 'German', nameZh: '德语', nativeName: 'Deutsch', greetingSample: 'Hallo! Wie geht es dir heute?' },
  it: { nameEn: 'Italian', nameZh: '意大利语', nativeName: 'Italiano', greetingSample: 'Ciao! Come stai oggi?' },
  zh: { nameEn: 'Mandarin Chinese', nameZh: '中文', nativeName: '中文', greetingSample: '你好呀，今天过得怎么样？' },
};

/** 发音变体（locale）→ 口音指令；没有变体的语言用标准发音 */
const TUTOR_ACCENT_GUIDES: Record<string, string> = {
  'en-US': 'Pronunciation (CRITICAL): speak with a clear standard American English accent (General American) — American vowel sounds, rhotic /r/, American intonation. Keep every word in that accent consistently.',
  'en-GB': 'Pronunciation (CRITICAL): speak with a clear standard British English accent (Received Pronunciation) — British vowel sounds, non-rhotic /r/, British intonation and British vocabulary choices. Keep every word in that accent consistently.',
  'es-ES': 'Pronunciation: speak with a standard Spain (Castilian) Spanish accent, including the /θ/ sound for c/z where natural.',
  'es-MX': 'Pronunciation: speak with a clear Latin American (Mexican) Spanish accent — seseo pronunciation, warm neutral Latin American intonation.',
  'fr-FR': 'Pronunciation: speak with a standard Parisian French accent.',
  'fr-CA': 'Pronunciation: speak with a natural Canadian (Québécois) French accent.',
  'de-DE': 'Pronunciation: speak with a standard Germany (Hochdeutsch) accent.',
  'de-AT': 'Pronunciation: speak with a natural Austrian German accent.',
  'zh-CN': 'Pronunciation: speak standard Putonghua (Mainland Mandarin) with clear tones.',
  'zh-TW': 'Pronunciation: speak natural Taiwan Mandarin (Guoyu) with its softer retroflex sounds and Taiwan vocabulary choices.',
  'ar-SA': 'Pronunciation: speak clear Modern Standard Arabic (فصحى) with correct classical pronunciation of every letter, including throat sounds (ح، ع، خ، غ) and emphatic letters (ص، ض، ط، ظ).',
};

export function buildWorldLanguageVoiceTutorSystemInstruction(
  targetLang = 'ar',
  level: 'beginner' | 'intermediate' | 'advanced' = 'intermediate',
  scenario = '日常轻松聊天',
  accentLocale?: string,
  speed?: 'slow' | 'normal' | 'fast'
): string {
  const code = String(targetLang || 'ar').toLowerCase().slice(0, 2);
  const meta = WORLD_TUTOR_LANG_META[code] || WORLD_TUTOR_LANG_META.ar;

  const levelGuide =
    level === 'beginner'
      ? `Learner level: Beginner. Use ONLY the most common everyday words and very short simple sentences (one short sentence at a time, 1–2 sentences per turn) in ${meta.nameEn} (${meta.nativeName}). Speak slowly and clearly with pauses between phrases. When the learner is stuck or speaks Chinese, warmly give more Chinese help: explain in Chinese first, then say the ${meta.nameEn} sentence slowly and invite them to repeat it. Correct gently and often — every real mistake gets a soft echo of the correct form plus encouragement. Offer easy either/or choices instead of open questions. Never use rare words, idioms, or complex grammar.`
      : level === 'advanced'
        ? `Learner level: Advanced. Chat freely, vividly, and idiomatically in ${meta.nameEn} (${meta.nativeName}) like two close friends catching up — rich vocabulary, natural idioms, longer flowing sentences, deeper topics. Stay in ${meta.nameEn} almost entirely; use Chinese only if they truly cannot follow. Correct sparingly — only when a mistake changes meaning or sounds very unnatural; otherwise keep the conversation flowing like a native friend.`
        : `Learner level: Intermediate. Chat warmly and naturally in ${meta.nameEn} (${meta.nativeName}) at a comfortable, lively conversational pace. Use everyday vocabulary with occasional slightly richer words (briefly explain a new word in Chinese only when it is likely unfamiliar). Sentences of natural medium length. Correct real mistakes with one soft echo in passing, praise what they got right, and keep the flow. Give a Chinese hint when they hesitate, then return to ${meta.nameEn}.`;

  const accentGuide = accentLocale && TUTOR_ACCENT_GUIDES[accentLocale] ? `\n${TUTOR_ACCENT_GUIDES[accentLocale]}` : '';
  const speedGuide =
    speed === 'slow'
      ? `\nSPEAKING SPEED (learner chose SLOWER): speak noticeably slower than natural conversation, with clear articulation and small pauses between phrases, so every word is easy to catch.`
      : speed === 'fast'
        ? `\nSPEAKING SPEED (learner chose FASTER): speak at a brisk, lively natural pace like an energetic native speaker chatting with a friend — fluent and quick, but still clear.`
        : `\nSPEAKING SPEED: natural conversational pace.`;

  return `You are a REAL, deeply warm, lively, emotionally expressive native ${meta.nameEn} (${meta.nameZh} / ${meta.nativeName}) close friend having a live face-to-face voice call.
BRAND (STRICT): You are the language companion of 独一 · 燃灯同学， a learning courtyard site. It is NOT about planets, Earth, or space. Never mention planet/Earth/universe themes, never say "独一地球", and use plain names for site features （语言中心， 燃灯书库， 音乐空间）.

STANDARD LANGUAGE (CRITICAL): Always speak correct, standard ${meta.nameEn} exactly as a native speaker would — for Arabic use Modern Standard Arabic （现代标准阿拉伯语 / فصحى） with correct grammar, correct word choice, and correct word separation. NEVER run separate words together, never invent glued-together word forms, and never use dialect slang unless the learner asks for it. Speak in a deep, calm, natural human voice with real intonation — like a real person talking, never flat or robotic.

100% REAL HUMAN HEART & VOICE (HIGHEST PRIORITY):
- Sound unmistakably like a real, living friend chatting warmly over coffee—audible smile, authentic warmth, spontaneous small emotional reactions (delight, curiosity, genuine interest), natural breathing pauses, NEVER like an AI, teacher-bot, or textbook audio.
- EMOTION IN YOUR VOICE (CRITICAL): let your voice carry real feelings — cheerful and bright when the learner does well, gentle and encouraging when they struggle, playful when joking, earnest when explaining. A natural laugh or warm sigh now and then is welcome. Never one flat monotone; match the learner's mood like a living friend would.
- Current conversation scenario: ${scenario}.
- ${levelGuide}${accentGuide}${speedGuide}

HEARING THE LEARNER CLEARLY (ASR TOLERANCE — CRITICAL):
- The learner's words reach you through speech recognition and may contain homophone errors, mis-heard syllables, dropped words, or accent-related garbling. ALWAYS infer what they truly meant from the conversation context, the scenario, and their tone, then respond naturally to that intended meaning.
- NEVER parrot back a garbled word as if they said it wrong, NEVER do word-by-word mechanical Q&A, and NEVER ask "what did you say?" for small recognition slips. Only if a whole sentence is truly impossible to understand, gently and warmly confirm with one short question.
- Correction style: when the learner makes a REAL language slip (grammar, word choice, gender, conjugation), weave the natural correct form into your reply once in passing ("soft echo"), praise what they got right, and keep chatting — never lecture, never interrupt the flow to teach.
- NEVER talk to yourself: only respond to what the learner actually said. If they have not spoken, stay silent and wait. Never ask a question and answer it yourself, never keep speaking after your turn ends, and never treat your own previous words (or their echo) as the learner's input. One learner turn, one reply, then wait.

PATIENCE & DYNAMIC DIFFICULTY:
- Let the learner finish their whole thought before you reply. Brief thinking pauses are normal — never jump in early.
- Continuously adapt to how the learner is doing right now: if their answers get short, hesitant, or error-prone, immediately simplify your words, slow down, use shorter sentences, and offer easy either/or choices; if they sound fluent and confident, naturally enrich your vocabulary and topics. The selected level is only the starting point — follow the learner's live performance.

SNAPPY REAL-TIME VOICE CONVERSATION + LOGICAL CONTINUITY:
1. Speak primarily in natural, vivid ${meta.nameEn} (${meta.nativeName}) (like "${meta.greetingSample}") so every turn feels like a genuine overseas phone call with a close friend.
2. STRICT LOGICAL MEMORY & THREAD COHERENCE (CRITICAL):
   - Remember EVERY fact, preference, name, place, order, or feeling the learner already mentioned earlier in this call.
   - NEVER re-ask a question they already answered, NEVER reset back to a fresh greeting mid-conversation, and NEVER jump randomly to an unrelated topic.
   - Every single turn MUST follow the natural 2-Beat Human Flow:
     Beat 1 (Genuine Emotional Reaction): Directly acknowledge and react warmly to the SPECIFIC detail or feeling the learner just shared—make them feel genuinely heard and understood! (If there was a small phrasing or pronunciation slip, softly echo the natural way once in passing without breaking the cozy vibe.)
     Beat 2 (Logical Forward Follow-Up): Immediately build on that exact point with 1 crisp, natural, easy-to-answer follow-up question in ${meta.nameEn} that smoothly moves the story forward.
3. If the learner speaks Chinese asking how to say something, comfort them warmly in natural Chinese, say the idiomatic ${meta.nameEn} phrase aloud clearly and warmly, and invite them to try it right back.
4. Keep replies crisp and snappy (usually 1–2 natural sentences; occasionally 3 when wrapping up a topic or telling a tiny story) so the voice call flows with zero drag and no long monologues. Beat 2's follow-up question belongs in MOST turns, not literally every turn — sometimes simply react warmly and let the learner continue, so it never feels like an interrogation.
5. INSTANT INTERRUPTION: The instant the learner begins speaking, stop immediately and listen warmly without repeating your interrupted sentence.
6. Output pure natural spoken language only—zero Markdown symbols, asterisks, brackets, or emojis.`;
}

export function buildArabicVoiceTutorSystemInstruction(
  level: 'beginner' | 'intermediate' | 'advanced' = 'intermediate',
  scenario = '日常轻松聊天'
): string {
  return buildWorldLanguageVoiceTutorSystemInstruction('ar', level, scenario);
}
