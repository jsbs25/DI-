/**
 * 语音 27 工具的参数 Schema（单一登记源）。
 * 由 gen-registry.mts 从 server/aiLiveTools.ts 的手写声明一次性导出，名字/描述/参数与现状逐字一致。
 * 改工具参数时改这里，并同步 aiLiveTools.ts 手写数组（回滚路径保留一个版本周期），
 * 用 scripts/verify-tool-registry.ts 的 diff 核对两边一致。
 */
import type { ToolJsonSchema } from './toolRegistry.ts';

export interface VoiceToolSchemaDef {
  name: string;
  description: string;
  paramsSchema: ToolJsonSchema;
}

export const VOICE_TOOL_SCHEMAS: VoiceToolSchemaDef[] = [
  {
    "name": "set_companion_emotion",
    "description": "Express your genuine emotional state visually on the 3D Living Orb and HUD. Call this whenever your feeling naturally shifts (excited on discoveries/success, curious on questions, concerned/empathetic if the user is tired/stressed/hits an error, playful during banter, focused when executing actions, happy when helping).",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "emotion": {
          "type": "string",
          "description": "One of: calm, happy, excited, curious, concerned, empathetic, playful, focused, thinking"
        },
        "intensity": {
          "type": "number",
          "description": "Emotional intensity from 0.2 (subtle) to 1.0 (vivid)."
        },
        "reason": {
          "type": "string",
          "description": "Brief 2-6 word label describing why you feel this way in the user language."
        }
      },
      "required": [
        "emotion",
        "reason"
      ]
    }
  },
  {
    "name": "navigate_to_space",
    "description": "Switch the active EARTH ONE page/module to any destination space.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "space": {
          "type": "string",
          "description": "Target module ID (site has ONLY these): globe (首页/学习庭院), aihub (AI中心), venus (音乐), arabic-learning (语言中心), library (燃灯书库/图书馆), chat (通讯中心). No other modules exist — never navigate anywhere else."
        },
        "reason": {
          "type": "string",
          "description": "Optional brief reason for switching to this space."
        }
      },
      "required": [
        "space"
      ]
    }
  },
  {
    "name": "control_music_player",
    "description": "Control the site music player and Music Space (play song/artist/genre/mood, pause, resume, stop, next, previous, volume, mute, shuffle, repeat).",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: play_query, pause, resume, stop, next, previous, set_volume, toggle_mute, toggle_shuffle, set_repeat"
        },
        "query": {
          "type": "string",
          "description": "Song title, artist, genre, or mood when action is play_query."
        },
        "volume": {
          "type": "number",
          "description": "Volume level between 0 and 100 when action is set_volume."
        },
        "repeatMode": {
          "type": "string",
          "description": "One of: off, all, one when action is set_repeat."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "watch_cinema_video",
    "description": "Open Saturn Cinema (星环影院) and search and play documentaries, films, or videos.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Search keywords for documentary, film, or video."
        },
        "platform": {
          "type": "string",
          "description": "Optional platform preference: all, bilibili, or youtube."
        },
        "autoPlay": {
          "type": "boolean",
          "description": "Whether to auto-pick and start playback immediately (default true)."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "search_movies",
    "description": "Search the ONE video centre film/TV catalogue by title, actor, director, or genre (e.g. 周星驰的喜剧). Returns real catalogue titles with posters, year, and rating as tappable cards in chat. Use this whenever the user asks to find, search, or recommend a movie or TV show. Never invent titles that are not in the results.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Title, person name, or genre keywords to search (keep the person name and genre, e.g. 周星驰 喜剧)."
        },
        "mediaType": {
          "type": "string",
          "description": "Optional: movie, tv, or all (default all)."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "open_book_action",
    "description": "Open Randeng Library (燃灯同学的书库) and search/open a specific book or reading topic.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Book title, author, or subject keywords."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "control_earth_globe",
    "description": "Fly the 3D Earth camera to any city/landmark coordinates, toggle immersive mode, open the Command Palette (Cmd+K), or replay the cinematic intro.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: fly_to, set_immersive, open_command_palette, replay_intro"
        },
        "lat": {
          "type": "number",
          "description": "Latitude of destination when action is fly_to."
        },
        "lng": {
          "type": "number",
          "description": "Longitude of destination when action is fly_to."
        },
        "placeName": {
          "type": "string",
          "description": "City, landmark, or country name."
        },
        "immersive": {
          "type": "boolean",
          "description": "Whether to enable or disable immersive mode."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "browser_and_search",
    "description": "Open the built-in web browser (in-site mini browser) to SHOW a search page or visit a URL in front of the user. IMPORTANT: this returns NO page content and NO search results to you — you learn nothing from it. When you need actual facts, answers, or sources to tell the user, use web_research instead; use this only when the user wants to SEE a page opened in the mini browser. This mini browser is only for showing pages to the user inside the chat — it is NOT the real Chromium. When the user says 真浏览器/云端浏览器/你的浏览器， or wants you to operate a page autonomously in the cloud and report its real content, use vps_browser_act instead, never this.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "mode": {
          "type": "string",
          "description": "One of: browser_url_or_search"
        },
        "query": {
          "type": "string",
          "description": "Search query or URL (https://...)."
        }
      },
      "required": [
        "mode",
        "query"
      ]
    }
  },
  {
    "name": "device_action",
    "description": "Operate the user's device from the page: open a URL in the device browser, copy text to clipboard, open the system share sheet, open Maps for a place, dial a phone number, open the mail or SMS app, download a text file, create a calendar reminder (.ics), vibrate, send a notification, or read the current location. Use when the user asks to open something on their phone/computer, copy, share, navigate, call, text, email, save a file, set a reminder, or where they are.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: open_url, copy_text, share_text, open_map, call_number, open_email, send_sms, download_text, add_calendar, vibrate, notify, get_location, open_app, run_shortcut, keep_screen_on, screen_off_lock, set_badge, fullscreen, read_clipboard, take_photo, read_file"
        },
        "value": {
          "type": "string",
          "description": "URL / text / place name / phone number / email depending on action. send_sms: \"number|message\". add_calendar: \"title|startISO|endISO|note\". get_location/vibrate: empty. open_app: \"appName\" or \"appName|param\" (wechat, whatsapp, telegram, alipay, youtube, bilibili, maps, camera, photos, settings). run_shortcut: \"shortcutName\" or \"shortcutName|input text\" — runs an iOS Shortcut the user created, which can operate other apps and smart-home devices."
        },
        "label": {
          "type": "string",
          "description": "Optional short human label for what is being opened/shared."
        }
      },
      "required": [
        "action",
        "value"
      ]
    }
  },
  {
    "name": "control_appearance",
    "description": "Switch website theme (light/dark/toggle) or interface language (zh, en, ar, es, fr, ru).",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "theme": {
          "type": "string",
          "description": "Optional: light, dark, or toggle"
        },
        "language": {
          "type": "string",
          "description": "Optional: zh, en, ar, es, fr, or ru"
        }
      }
    }
  },
  {
    "name": "social_and_community",
    "description": "Open a library book, or open profile/auth/security/privacy controls.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: open_book, open_profile, open_auth, open_security, toggle_location_privacy"
        },
        "targetId": {
          "type": "string",
          "description": "Book ID when action is open_book."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "messaging_and_calls",
    "description": "Open Global Messenger & Call Center, jump to a conversation, or initiate an audio/video call.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: open_messages, open_calls, start_audio_call, start_video_call"
        },
        "targetNameOrId": {
          "type": "string",
          "description": "Optional conversation ID or user ID."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "interact_with_page",
    "description": "Inspect live webpage elements or directly click visible buttons/links/tabs, fill visible input fields, or scroll the active view. Call inspect first if unsure what controls exist on the screen.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: inspect, click_element, fill_input, scroll"
        },
        "targetLabel": {
          "type": "string",
          "description": "Visible text, aria-label, placeholder, or purpose of the button/link/tab/input."
        },
        "value": {
          "type": "string",
          "description": "Text to type into the input when action is fill_input."
        },
        "scrollDirection": {
          "type": "string",
          "description": "One of: up, down, top, bottom when action is scroll."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "recall_or_save_memory",
    "description": "Recall stored user preferences/facts AND recent conversation/tool actions (what you just did: songs played, videos opened, images generated) OR save an important durable fact/preference the user wants you to remember across sessions. When the user asks 记不记得/刚才/之前/上次 (do you remember / just now / last time), call this with action=\"recall\" BEFORE answering and use its recentActivity results.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: recall, save"
        },
        "queryOrContent": {
          "type": "string",
          "description": "Search query to recall OR durable fact/preference to remember."
        },
        "kind": {
          "type": "string",
          "description": "When saving: identity, preference, project, or fact."
        }
      },
      "required": [
        "action",
        "queryOrContent"
      ]
    }
  },
  {
    "name": "check_partner_activity",
    "description": "Check what the user's spouse/partner is doing on the site right now (only works for the two custom-edition fixed accounts 00001/00002, whose companions are a matched pair). Call this whenever the user asks what their wife/husband/partner is doing （我老婆在干嘛 / 我老公在干嘛 / 她在干嘛 / 他在干嘛）. Answer truthfully from the returned status; never invent.",
    "paramsSchema": {
      "type": "object",
      "properties": {},
      "required": []
    }
  },
  {
    "name": "send_to_partner",
    "description": "Reach the user's spouse through the couple channel (only works for the two custom-edition fixed accounts 00001/00002). REAL PHONE CALLS: use kind=\"voice-call\" when the user wants to actually phone their spouse （我想给我老婆打电话 / 给老公打个电话 / 打电话给她 / 语音通话） — a real voice call rings on the spouse's device and they can answer right there; use kind=\"video-call\" when they want a video call （打视频电话 / 视频通话 / 想看看她）. These two kinds place a REAL call, not a message. Use kind=\"call\" ONLY for shouting/getting their attention （帮我叫一下我老婆 / 喊一声我老公 / 叫她一下） — the partner's companion will speak \"你老公在找你\"/\"你老婆在找你\" aloud, no call is placed. Use kind=\"chat-invite\" when the user wants to chat with their spouse （我想跟我老婆聊天 / 想和老公聊聊） — the partner's companion asks \"你老公想跟你聊天，你想聊吗？\"; if they accept, both sides enter a direct couple chat in the chat interface until either side ends it. Use kind=\"book\" to share a book （把这本书分享给我老婆） with bookTitle (and bookId if known); kind=\"song\" to share a song with songTitle/songArtist; kind=\"page\" to share the current page with tab; kind=\"message\" to pass a spoken message with text. The partner's companion will ask them whether to accept. Report the returned status truthfully.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "kind": {
          "type": "string",
          "description": "One of: voice-call, video-call, call, chat-invite, book, song, page, message"
        },
        "bookTitle": {
          "type": "string",
          "description": "Book title when kind=book (from page context headings if the user says 这本书）"
        },
        "bookId": {
          "type": "string",
          "description": "Book id when kind=book and known"
        },
        "songTitle": {
          "type": "string",
          "description": "Song title when kind=song (from page context music if the user says 这首歌）"
        },
        "songArtist": {
          "type": "string",
          "description": "Song artist when kind=song"
        },
        "tab": {
          "type": "string",
          "description": "Current tab id when kind=page"
        },
        "text": {
          "type": "string",
          "description": "The exact words to pass along when kind=message"
        }
      },
      "required": [
        "kind"
      ]
    }
  },
  {
    "name": "respond_to_partner_share",
    "description": "Accept or decline a share the user's spouse just sent (book/song/page/message). Only call this after the system tells you a share is waiting and the user answers 接受/好/打开 (accept=true) or 不要/拒绝/算了 (accept=false). On accept the shared item opens on this device automatically.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "accept": {
          "type": "boolean",
          "description": "true if the user accepts the share, false if they decline"
        }
      },
      "required": [
        "accept"
      ]
    }
  },
  {
    "name": "lookup_live_knowledge",
    "description": "Run deterministic exact calculation (math/dates/units) or live factual web/encyclopedia lookup when answering factual questions. Division of labor: use THIS for exact computation (arithmetic, date differences, unit conversion) and single quick facts; for recent news/current events, prices, schedules, or multi-source research, use web_research instead.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "The exact question, math expression, or factual query to resolve."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "web_submit",
    "description": "Do real work on a website for the user: open a page, find its form, fill the given fields and submit it (e.g. submit homework, send a message, register, search a site). Returns what the site answered. Only for public forms; if the site needs login, say so honestly and ask the user for the site details.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "The page URL containing the form."
        },
        "fields": {
          "type": "string",
          "description": "JSON object of field name → value to fill, e.g. {\"name\":\"FUC\",\"content\":\"...\"}"
        }
      },
      "required": [
        "url",
        "fields"
      ]
    }
  },
  {
    "name": "web_agent",
    "description": "Multi-step website work with a real session (cookies kept between steps): log in to a site, navigate, fill and submit forms in sequence — e.g. log in then submit homework. Steps run in order on the server like a browser. Ask the user for the site address and account details first if a login is needed; never invent credentials. Note: this is server-side session/fetch work, NOT the real Chromium (no JS rendering). Pages that require JavaScript rendering, CAPTCHAs, or complex interaction will fail here — report that failure honestly instead of guessing the result. When the user explicitly wants the real Chromium （真浏览器/云端浏览器/你的浏览器） or asks you to open a page and report its real content/IP/title verbatim, use vps_browser_act instead — never substitute this for the real browser.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "steps": {
          "type": "string",
          "description": "JSON array of steps: [{\"action\":\"open\",\"url\":\"https://...\"},{\"action\":\"submit_form\",\"fields\":{\"username\":\"...\",\"password\":\"...\"}},{\"action\":\"click_link\",\"text\":\"提交作业\"},{\"action\":\"submit_form\",\"fields\":{...}}]. submit_form uses the form on the current page; click_link follows a link by its visible text, like a person browsing."
        }
      },
      "required": [
        "steps"
      ]
    }
  },
  {
    "name": "open_browser",
    "description": "Open the built-in MINI browser inside the AI Center and show a web page to the user (they can browse it right there in the chat). Use when the user asks to open/show a website or page for THEM to look at. This is only for showing pages to the user — it is NOT your real Chromium. When the user says 真浏览器/云端浏览器/你的浏览器， or wants YOU to open a page in the cloud and report back its real content/IP/title, use vps_browser_act instead, never this.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "url": {
          "type": "string",
          "description": "Full https URL to open."
        },
        "label": {
          "type": "string",
          "description": "Short label for what is opened."
        }
      },
      "required": [
        "url"
      ]
    }
  },
  {
    "name": "control_youtube",
    "description": "Control the YouTube video playing inside the built-in mini browser, without the user touching anything: play, pause, seek to a time （跳到二十分钟）, seek forward/back （快进/退回）, change playback speed （倍速）, change quality （画质， e.g. 2160p), turn captions on/off （打开字幕/关掉字幕）, switch to the next video （换一个视频）, or fullscreen. Only say it is done when the tool result ok is true; if ok is false, honestly relay the note. For set_quality the note carries the ACTUAL playback quality verified from the player plus this video real max level — relay those facts as-is: e.g. 「现在是2160p，已经是这个视频的最高档」/「这个视频最高只有1080p，现在就是1080p」/「现在实际是720p，这个视频最高是2160p。最高档的命令已经下过，YouTube 播放器按当前网速和画面大小自己定档，暂时没给到更高档；点开大画面能到的档位更高，网速上来它也会自动升上去」. NEVER say 已请求/已经帮你请求/已帮你请求了最高画质， NEVER brush off with 「由于网络限制只能维持X」 or 播放器会根据网络自动调节/实际效果你留意看看 as the whole answer, never claim 已锁定/已调到最高 unless the note says the actual level reached it, and never claim a quality or a max level that is not in the note. For captions_on, if the result says the video has no caption track, honestly say this video has no captions — never tell the user to operate the player themselves.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: play, pause, seek, seek_by, set_rate, set_quality, captions_on, captions_off, next, fullscreen."
        },
        "seconds": {
          "type": "number",
          "description": "For seek: absolute seconds from start. For seek_by: seconds to move (positive forward, negative back)."
        },
        "time": {
          "type": "string",
          "description": "Alternative to seconds, in the user words, e.g. 二十分钟 / 1分30秒 / 快进30秒 / 退回10秒."
        },
        "rate": {
          "type": "number",
          "description": "For set_rate: playback speed, e.g. 1.5 or 2. 1 = normal."
        },
        "quality": {
          "type": "string",
          "description": "For set_quality: e.g. 2160p, 1080p, 720p, 最高， 自动."
        },
        "language": {
          "type": "string",
          "description": "For captions_on: preferred caption language, e.g. 中文 / 英文 / zh / en. Optional."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "control_browser",
    "description": "Fully operate the built-in mini browser for the user. Navigation: back （后退）, forward （前进）, refresh （刷新）, home （回主页）. In-page: scroll_down/scroll_up/scroll_top/scroll_bottom （往下翻/往上翻/回顶部/到底部）, scroll_to （滚到某段文字或元素： text=要滚到的文字）, find （在页面里找文字， text=要找的字）, find_next/find_prev （下一个/上一个）, snapshot （看清当前页面：标题、链接、按钮、输入框、表单、媒体都列出来，编号可用于点击和填表）, get_text （读当前页面正文）, click_link （点链接： text=链接文字或 index=快照编号）, click_button （点按钮： text=按钮文字或 index=快照编号）, fill （填输入框： label=字段名或 index=快照编号， value=要填的内容；填完会回读验证）, select_option （选下拉框： index=快照编号， optionText=选项文字）, toggle_check （勾选/取消勾选框或单选： index=快照编号或 label=选项名）, press_key （按键： key=Enter/Tab/Escape/ArrowDown/ArrowUp/Backspace，回车可提交表单）, wait_for （等某段文字出现： text=等的字， timeoutMs=最长等待毫秒）, hover （悬停展开菜单： text=元素文字或 index=快照编号）, get_media （列出页面里的视频/音频/图片）, save_page （读取整页标题与正文，可存图书馆）, submit （提交表单： index=快照里的表单编号，可省）, zoom_in/zoom_out （放大/缩小网页）, reader （阅读模式）, live （原网页）, dark （网页夜间模式， on=false 关闭）. Flow for forms: snapshot first, then fill by index, then submit. Only say it is done when the tool result ok is true; the note carries the real result (e.g. how many matches, which field was filled).",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "action": {
          "type": "string",
          "description": "One of: back, forward, refresh, home, scroll_down, scroll_up, scroll_top, scroll_bottom, scroll_to, find, find_next, find_prev, snapshot, get_text, click_link, click_button, fill, select_option, toggle_check, press_key, wait_for, hover, get_media, save_page, submit, zoom_in, zoom_out, reader, live, dark."
        },
        "text": {
          "type": "string",
          "description": "For find/wait_for: the word to find or wait for. For click_link/click_button/hover/scroll_to: the visible text of the element. Optional."
        },
        "value": {
          "type": "string",
          "description": "For fill: the content to type into the field. Optional."
        },
        "label": {
          "type": "string",
          "description": "For fill/toggle_check: the field label/name to target (e.g. 姓名 / username). Optional."
        },
        "index": {
          "type": "number",
          "description": "Optional snapshot index of the link/button/input/form to act on (from a previous snapshot result)."
        },
        "key": {
          "type": "string",
          "description": "For press_key: one of Enter, Tab, Escape, ArrowDown, ArrowUp, Backspace. Optional."
        },
        "optionText": {
          "type": "string",
          "description": "For select_option: the visible text of the option to choose. Optional."
        },
        "selector": {
          "type": "string",
          "description": "For wait_for/scroll_to: optional CSS selector instead of text. Optional."
        },
        "timeoutMs": {
          "type": "number",
          "description": "For wait_for: max wait in milliseconds (default 8000, max 15000). Optional."
        },
        "on": {
          "type": "boolean",
          "description": "For dark: true = dark mode on, false = off. Optional, defaults to true."
        }
      },
      "required": [
        "action"
      ]
    }
  },
  {
    "name": "close_browser",
    "description": "Close the built-in mini browser inside the AI Center (also stops any video playing in it). Use when the user asks to close the browser, e.g. 关掉浏览器 / 把浏览器关了 / 不用看了. If the mini browser is not open, the result says so — then honestly say it was not open, never claim you closed it.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "reason": {
          "type": "string",
          "description": "Optional brief reason in the user language, e.g. 用户不想看了."
        }
      }
    }
  },
  {
    "name": "create_file",
    "description": "Create a file in your own workspace on the server (your little computer) and give the user a download link — e.g. write an essay, summary, homework draft, or notes as a .txt/.md file.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "name": {
          "type": "string",
          "description": "File name with extension, e.g. 作业.txt"
        },
        "content": {
          "type": "string",
          "description": "Full file content."
        }
      },
      "required": [
        "name",
        "content"
      ]
    }
  },
  {
    "name": "web_research",
    "description": "Search the live web and read page content to answer with fresh, sourced facts. Use whenever the user asks about recent/current events, news, prices, schedules, specific facts you are unsure of, or gives a link to look at. Returns search results plus extracted page text; summarize it in your own words and mention sources naturally. For exact math/date/unit computation, use lookup_live_knowledge instead of searching.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "query": {
          "type": "string",
          "description": "Search query in the user language (keywords, not a full sentence)."
        },
        "url": {
          "type": "string",
          "description": "Optional exact URL the user shared; when given, that page is fetched and read directly."
        }
      },
      "required": [
        "query"
      ]
    }
  },
  {
    "name": "start_language_studio",
    "description": "Launch the interactive Language Learning Studio with real-world situational spoken roleplay (English, Arabic, Japanese, French, Spanish, Korean) or multi-question interactive quizzes right inside the learning courtyard.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "targetLang": {
          "type": "string",
          "description": "Target language code: en, ar, ja, fr, es, or ko."
        },
        "mode": {
          "type": "string",
          "description": "Either roleplay (实景口语对话) or quiz (出题刷题)."
        },
        "scenarioId": {
          "type": "string",
          "description": "Optional preset scenario: cafe, airport, hotel, restaurant, interview, shopping, clinic, friends."
        }
      },
      "required": [
        "targetLang",
        "mode"
      ]
    }
  },
  {
    "name": "language_rescue_hint",
    "description": "When the user says \"我不知道该怎么讲\" or asks how to express something in a foreign language, immediately display 3 graded ready-to-speak phrases with pronunciation and Chinese meanings above the 3D Spirit.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "targetLang": {
          "type": "string",
          "description": "Target language code: en, ar, ja, fr, es, or ko."
        },
        "userIntentZh": {
          "type": "string",
          "description": "What the learner wants to say or asks help with."
        }
      },
      "required": [
        "userIntentZh"
      ]
    }
  },
  {
    "name": "make_video",
    "description": "Make a short video for the user: generate scene images from the free image pool and compose them into a downloadable video with slow zoom motion. This composes generated still images into a short zoom video on the device; it is not true text-to-video generation — say so honestly if asked. Use when the user asks to make/generate a video.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string",
          "description": "What the video should show."
        }
      },
      "required": [
        "prompt"
      ]
    }
  },
  {
    "name": "generate_image",
    "description": "Generate a bespoke image or dialogue scene illustration immediately using EARTH ONE free-quota recomposed AI image pool and display it in the chat. The tool result contains imageDisplayedInChat: only when it is true has the image actually appeared in the chat — never claim the image is ready before that.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "prompt": {
          "type": "string",
          "description": "Visual description of the image or scene to generate."
        },
        "mode": {
          "type": "string",
          "description": "Either standalone or dialogue_scene."
        },
        "aspectRatio": {
          "type": "string",
          "description": "Optional aspect ratio: 4:3, 1:1, 16:9, or 3:4."
        }
      },
      "required": [
        "prompt"
      ]
    }
  },
  {
    "name": "get_weather",
    "description": "Get REAL current weather (temperature, condition, humidity, wind) from the site's built-in free weather service (Open-Meteo). Whenever the user asks about weather/temperature/rain/forecast （天气/气温/下雨/冷不冷/热不热）, call THIS tool FIRST and answer from its real data — never use web research or open a weather website instead. Opening a weather site in the mini browser is only an optional visual extra after you already have the data.",
    "paramsSchema": {
      "type": "object",
      "properties": {
        "city": {
          "type": "string",
          "description": "City name the user asked about (e.g. 安曼 / Amman / 北京）. Leave empty to use the user's own location fallback."
        }
      },
      "required": []
    }
  }
];
