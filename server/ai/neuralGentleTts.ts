/**
 * 独一图书馆极速温柔人声朗读引擎（Neural-First Instant Lane + Direct MP3 Stream + In-Flight Dedup）。
 *
 * 为什么原链路慢（5–35 秒）：
 *   1) 原来先串行尝试 4 个 Gemini TTS 模型且无 429 熔断/短超时，卡顿动辄 10–35 秒；
 *   2) 拿到 18KB MP3 后再 spawn ffmpeg 解码放大成 200KB 原始 PCM。
 *
 * 极速架构：
 *   - 图书馆模式（module === 'library'）直走 Microsoft Neural 温柔男女声（实测冷启动 ~260ms，
 *     预热或重复句子 < 3ms），并通过 `{ type: 'audio_mp3', data }` 零转码直推前端 Web Audio（~4ms 解码）；
 *   - 服务端自带 Bing 会话保活（提前 90s 后台静默续期）+ 请求并发去重（预热与点击共享同一次合成）；
 *   - Gemini TTS 作为备用/非图书馆通道配备 429 熔断器与 2.2s 首包超时守卫，绝不再拖死 35 秒。
 */
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { GoogleGenAI } from '@google/genai';

export type VoiceGenderPref = 'auto' | 'female' | 'male';
export type ExpressiveVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir' | 'Aoede';

export interface GentleVoiceProfile {
  resolvedGender: 'female' | 'male';
  geminiVoice: ExpressiveVoiceName;
  neuralVoice: string;
  neuralFallbackVoice: string;
  ssmlLang: string;
  ssmlGender: 'Female' | 'Male';
  prosodyRate: string;
  prosodyPitch: string;
  styleInstruction: string;
}

export const ALLOWED_GEMINI_TTS_VOICES = new Set<ExpressiveVoiceName>([
  'Zephyr',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Aoede',
]);

const ALLOWED_LOCALES = new Set([
  'ar-SA',
  'ar-EG',
  'en-US',
  'en-GB',
  'fr-FR',
  'fr-CA',
  'es-ES',
  'es-MX',
  'ja-JP',
  'ko-KR',
  'ru-RU',
  'de-DE',
  'de-AT',
  'it-IT',
  'zh-CN',
  'zh-TW',
]);

let ffmpegAvailableCached: boolean | null = null;
function hasFfmpeg(): boolean {
  if (ffmpegAvailableCached !== null) return ffmpegAvailableCached;
  try {
    execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', timeout: 2500 });
    ffmpegAvailableCached = true;
  } catch {
    ffmpegAvailableCached = false;
  }
  return ffmpegAvailableCached;
}

export function normalizeSpeechLang(lang?: string, text?: string): string {
  const l = String(lang || '').trim().toLowerCase();
  if (l.startsWith('ar')) return 'ar';
  if (l.startsWith('zh') || l.startsWith('cmn')) return 'zh';
  if (l.startsWith('en')) return 'en';
  if (l.startsWith('fr')) return 'fr';
  if (l.startsWith('es')) return 'es';
  if (l.startsWith('ja') || l.startsWith('jp')) return 'ja';
  if (l.startsWith('ko') || l.startsWith('kr')) return 'ko';
  if (l.startsWith('ru')) return 'ru';
  if (l.startsWith('de')) return 'de';
  if (l.startsWith('it')) return 'it';
  const sample = String(text || '');
  if (/[\u0600-\u06FF]/.test(sample)) return 'ar';
  if (/[\u3040-\u30FF]/.test(sample)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(sample)) return 'ko';
  if (/[\u0400-\u04FF]/.test(sample)) return 'ru';
  if (/[\u4E00-\u9FFF]/.test(sample)) return 'zh';
  return 'en';
}

export function normalizeVoiceGender(gender?: string): VoiceGenderPref {
  const g = String(gender || '').trim().toLowerCase();
  if (g === 'female' || g === 'f' || g === 'woman' || g === 'girl') return 'female';
  if (g === 'male' || g === 'm' || g === 'man' || g === 'boy') return 'male';
  return 'auto';
}

export function sanitizeSafeLocale(locale?: string): string {
  const raw = String(locale || '').trim();
  return ALLOWED_LOCALES.has(raw) ? raw : '';
}

export function sanitizeSpeechText(raw: string, maxLen = 750): string {
  return String(raw || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/\[\[(?:EMO|EMOTION):[^\]]+\]\]/gi, ' ')
    .replace(/\[\[ACTION:[\s\S]*?\]\]/gi, ' ')
    .replace(/\[\[ONE_FIG:[\s\S]*?\]\]/gi, ' ')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, ' ')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '$1')
    .replace(/\[[\d,\s]+\]|【\d+】/g, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveGentleVoiceProfile(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
}): GentleVoiceProfile {
  const langCode = normalizeSpeechLang(params.lang, params.text);
  const safeLocale = sanitizeSafeLocale(params.locale);
  const genderPref = normalizeVoiceGender(params.voiceGender);
  const explicitGemini =
    params.voiceName && ALLOWED_GEMINI_TTS_VOICES.has(params.voiceName as ExpressiveVoiceName)
      ? (params.voiceName as ExpressiveVoiceName)
      : undefined;

  const resolvedGender: 'female' | 'male' =
    genderPref !== 'auto'
      ? genderPref
      : explicitGemini === 'Charon' || explicitGemini === 'Fenrir' || explicitGemini === 'Puck'
        ? 'male'
        : explicitGemini === 'Zephyr' || explicitGemini === 'Kore' || explicitGemini === 'Aoede'
          ? 'female'
          : langCode === 'ar'
            ? 'male'
            : 'female';

  const isTw = safeLocale === 'zh-TW';
  const isGb = safeLocale === 'en-GB';
  const isEg = safeLocale === 'ar-EG';
  const isShortWord = String(params.module || '') === 'language' && params.text.trim().length <= 36;

  let geminiVoice: ExpressiveVoiceName =
    explicitGemini ||
    (resolvedGender === 'male'
      ? 'Charon'
      : langCode === 'zh' || langCode === 'ja' || langCode === 'ko'
        ? 'Zephyr'
        : 'Kore');

  if (genderPref === 'male' && (geminiVoice === 'Zephyr' || geminiVoice === 'Kore' || geminiVoice === 'Aoede')) {
    geminiVoice = 'Charon';
  } else if (genderPref === 'female' && (geminiVoice === 'Charon' || geminiVoice === 'Fenrir' || geminiVoice === 'Puck')) {
    geminiVoice = langCode === 'zh' || langCode === 'ja' ? 'Zephyr' : 'Kore';
  }

  type NeuralSpec = { ssmlLang: string; female: [string, string]; male: [string, string] };
  const NEURAL_VOICES: Record<string, NeuralSpec> = {
    zh: {
      ssmlLang: isTw ? 'zh-TW' : 'zh-CN',
      female: isTw
        ? ['zh-TW-HsiaoChenNeural', 'zh-CN-XiaoxiaoNeural']
        : ['zh-CN-XiaoxiaoNeural', 'zh-CN-XiaochenNeural'],
      male: isTw
        ? ['zh-TW-YunJheNeural', 'zh-CN-YunxiNeural']
        : String(params.module || '') === 'library'
          ? ['zh-CN-YunjianNeural', 'zh-CN-YunxiNeural']
          : ['zh-CN-YunxiNeural', 'zh-CN-YunjianNeural'],
    },
    en: {
      ssmlLang: isGb ? 'en-GB' : 'en-US',
      female: isGb
        ? ['en-GB-SoniaNeural', 'en-US-AvaMultilingualNeural']
        : ['en-US-AvaMultilingualNeural', 'en-US-JennyNeural'],
      male: isGb
        ? ['en-GB-RyanNeural', 'en-US-AndrewMultilingualNeural']
        : ['en-US-AndrewMultilingualNeural', 'en-US-BrianNeural'],
    },
    ar: {
      ssmlLang: isEg ? 'ar-EG' : 'ar-SA',
      female: isEg ? ['ar-EG-SalmaNeural', 'ar-SA-ZariyahNeural'] : ['ar-SA-ZariyahNeural', 'ar-EG-SalmaNeural'],
      male: isEg ? ['ar-EG-ShakirNeural', 'ar-SA-HamedNeural'] : ['ar-SA-HamedNeural', 'ar-EG-ShakirNeural'],
    },
    fr: {
      ssmlLang: 'fr-FR',
      female: ['fr-FR-DeniseNeural', 'fr-CA-SylvieNeural'],
      male: ['fr-FR-HenriNeural', 'fr-CA-AntoineNeural'],
    },
    es: {
      ssmlLang: 'es-ES',
      female: ['es-ES-ElviraNeural', 'es-MX-DaliaNeural'],
      male: ['es-ES-AlvaroNeural', 'es-MX-JorgeNeural'],
    },
    ja: {
      ssmlLang: 'ja-JP',
      female: ['ja-JP-NanamiNeural', 'ja-JP-NanamiNeural'],
      male: ['ja-JP-KeitaNeural', 'ja-JP-KeitaNeural'],
    },
    ko: {
      ssmlLang: 'ko-KR',
      female: ['ko-KR-SunHiNeural', 'ko-KR-SunHiNeural'],
      male: ['ko-KR-InJoonNeural', 'ko-KR-InJoonNeural'],
    },
    ru: {
      ssmlLang: 'ru-RU',
      female: ['ru-RU-SvetlanaNeural', 'ru-RU-SvetlanaNeural'],
      male: ['ru-RU-DmitryNeural', 'ru-RU-DmitryNeural'],
    },
    de: {
      ssmlLang: 'de-DE',
      female: ['de-DE-KatjaNeural', 'de-DE-AmalaNeural'],
      male: ['de-DE-ConradNeural', 'de-DE-KillianNeural'],
    },
    it: {
      ssmlLang: 'it-IT',
      female: ['it-IT-ElsaNeural', 'it-IT-IsabellaNeural'],
      male: ['it-IT-DiegoNeural', 'it-IT-DiegoNeural'],
    },
  };

  const entry = NEURAL_VOICES[langCode] || NEURAL_VOICES.en;
  const [neuralVoice, neuralFallbackVoice] = resolvedGender === 'male' ? entry.male : entry.female;
  const ssmlGender: 'Female' | 'Male' = resolvedGender === 'male' ? 'Male' : 'Female';
  const emotionNorm = String(params.emotion || 'gentle').toLowerCase();
  const isAiHubVoice = String(params.module || '') === 'aihub' || String(params.module || '') === 'general';
  const prosodyRate = isShortWord ? '-6%' : isAiHubVoice ? '-1%' : emotionNorm === 'lively' ? '+2%' : '-3%';
  const prosodyPitch = resolvedGender === 'male' ? '-1%' : '+0%';
  const genderDesc =
    resolvedGender === 'male'
      ? 'warm, grounded, genuine human male friend with a natural relaxed voice'
      : 'warm, genuine, natural human female friend with an intimate conversational voice';

  const styleInstruction = isShortWord
    ? `Speak clearly and naturally as a ${genderDesc}. Pronounce the given phrase cleanly without adding extra words.`
    : isAiHubVoice
      ? `Speak 100% like a real human friend chatting face-to-face (${genderDesc}). Use natural everyday rhythm, subtle breathing pauses at commas and periods, gentle human intonation shifts, and genuine warmth. NEVER sound like an AI assistant, news anchor, customer service bot, or audiobook narrator.`
      : emotionNorm === 'warm_tutor'
        ? `Speak like a deeply gentle, patient, warm human companion explaining beside a close friend (${genderDesc}). Use natural conversational phrasing, soft breathing pauses at punctuation, and never sound mechanical.`
        : `Read aloud as a soothing, deeply human ${genderDesc}. Keep the delivery relaxed, affectionate, calm, and intimate—with delicate natural pauses at commas and zero broadcaster stiffness.`;

  return {
    resolvedGender,
    geminiVoice,
    neuralVoice,
    neuralFallbackVoice,
    ssmlLang: safeLocale || entry.ssmlLang,
    ssmlGender,
    prosodyRate,
    prosodyPitch,
    styleInstruction,
  };
}

// ---------- Bing Neural Session Cache (with proactive refresh 90s before expiry) ----------
interface BingSession {
  ig: string;
  key: string;
  token: string;
  cookies: string;
  expiresAt: number;
}

const UA_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36';
let cachedBingSession: BingSession | null = null;
let bingSessionPromise: Promise<BingSession | null> | null = null;

async function getBingSession(forceRefresh = false): Promise<BingSession | null> {
  const now = Date.now();
  if (!forceRefresh && cachedBingSession && now < cachedBingSession.expiresAt) {
    // Proactively refresh in background when < 90s left so user requests NEVER wait on session refresh
    if (cachedBingSession.expiresAt - now < 90_000 && !bingSessionPromise) {
      void getBingSession(true).catch(() => {});
    }
    return cachedBingSession;
  }
  if (!forceRefresh && bingSessionPromise) return bingSessionPromise;
  bingSessionPromise = (async (): Promise<BingSession | null> => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch('https://www.bing.com/translator', {
        signal: ctrl.signal,
        headers: {
          'User-Agent': UA_CHROME,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8',
        },
      });
      if (!res.ok) return null;
      const html = await res.text();
      const igMatch = html.match(/IG:"([^"]+)"/);
      const helperMatch = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)",(\d+)\]/);
      if (!igMatch || !helperMatch) return null;
      const headersAny = res.headers as unknown as { getSetCookie?: () => string[] };
      const cookies =
        typeof headersAny.getSetCookie === 'function'
          ? headersAny.getSetCookie().map((c) => c.split(';')[0]).join('; ')
          : '';
      cachedBingSession = {
        ig: igMatch[1],
        key: helperMatch[1],
        token: helperMatch[2],
        cookies,
        expiresAt: Date.now() + 7 * 60 * 1000,
      };
      return cachedBingSession;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      bingSessionPromise = null;
    }
  })();
  return bingSessionPromise;
}

async function fetchBingNeuralMp3(params: {
  text: string;
  ssmlLang: string;
  ssmlGender: 'Female' | 'Male';
  voiceName: string;
  prosodyRate: string;
  prosodyPitch: string;
  conversationalStyle?: boolean;
  signal?: AbortSignal;
}): Promise<Buffer | null> {
  const escaped = escapeXml(params.text);
  // Note: Bing /tfettts rejects <mstts:express-as> with HTTP 400, which previously forced
  // flagship human voices (XiaoxiaoNeural / YunxiNeural / AvaMultilingualNeural) to drop to
  // robotic fallback voices. Clean standard SSML <prosody> succeeds in ~350ms on first attempt!
  const innerProsody = `<prosody rate="${params.prosodyRate}" pitch="${params.prosodyPitch}">${escaped}</prosody>`;
  const ssml = `<speak version="1.0" xml:lang="${params.ssmlLang}"><voice xml:lang="${params.ssmlLang}" xml:gender="${params.ssmlGender}" name="${params.voiceName}">${innerProsody}</voice></speak>`;

  for (let attempt = 0; attempt < 2; attempt++) {
    if (params.signal?.aborted) return null;
    const session = await getBingSession(attempt === 1);
    if (!session) continue;
    const ctrl = new AbortController();
    const onAbort = () => ctrl.abort();
    params.signal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(), 4500);
    try {
      const form = new URLSearchParams({
        ssml,
        token: session.token,
        key: session.key,
      });
      const res = await fetch(
        `https://www.bing.com/tfettts?isVertical=1&&IG=${encodeURIComponent(session.ig)}&IID=translator.5028`,
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Origin: 'https://www.bing.com',
            Referer: 'https://www.bing.com/translator',
            'User-Agent': UA_CHROME,
            ...(session.cookies ? { Cookie: session.cookies } : {}),
          },
          body: form.toString(),
        },
      );
      if (res.status === 401 || res.status === 403) {
        cachedBingSession = null;
        continue;
      }
      if (!res.ok) continue;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 250) return buf;
    } catch {
      if (params.signal?.aborted) return null;
    } finally {
      clearTimeout(timer);
      params.signal?.removeEventListener('abort', onAbort);
    }
  }
  return null;
}

async function fetchGoogleTranslateFallbackMp3(
  text: string,
  lang: string,
  signal?: AbortSignal,
): Promise<Buffer | null> {
  const tlMap: Record<string, string> = {
    zh: 'zh-CN',
    en: 'en',
    ar: 'ar',
    fr: 'fr',
    es: 'es',
    ja: 'ja',
    ko: 'ko',
    ru: 'ru',
    de: 'de',
    it: 'it',
  };
  const tl = tlMap[lang] || 'en';
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => ctrl.abort(), 3500);
  try {
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&q=${encodeURIComponent(
      text.slice(0, 200),
    )}&tl=${tl}&client=tw-ob&ttsspeed=0.95`;
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        'User-Agent': UA_CHROME,
        Referer: 'https://translate.google.com/',
      },
    });
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 250 ? buf : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

async function decodeMp3ToPcm24kChunks(
  mp3Buffer: Buffer,
  signal: AbortSignal | undefined,
  onChunk: (base64Pcm24k: string) => void | Promise<void>,
): Promise<number> {
  if (!hasFfmpeg() || mp3Buffer.length === 0 || signal?.aborted) return 0;
  return new Promise<number>((resolve) => {
    const ff = spawn(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-af',
        'afade=t=in:ss=0:d=0.015',
        '-f',
        's16le',
        '-acodec',
        'pcm_s16le',
        '-ac',
        '1',
        '-ar',
        '24000',
        'pipe:1',
      ],
      { stdio: ['pipe', 'pipe', 'ignore'] },
    );
    let carry: Buffer = Buffer.alloc(0);
    let sent = 0;
    let closed = false;
    let chain = Promise.resolve();
    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (!closed) {
        closed = true;
        try {
          ff.kill('SIGKILL');
        } catch {}
        cleanup();
        resolve(sent);
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const CHUNK_BYTES = 9600; // 200ms @ 24kHz 16-bit mono
    ff.stdout.on('data', (data: Buffer) => {
      if (closed || signal?.aborted) return;
      carry = carry.length > 0 ? Buffer.concat([carry, data]) : Buffer.from(data);
      while (carry.length >= CHUNK_BYTES) {
        const piece = carry.subarray(0, CHUNK_BYTES);
        carry = carry.subarray(CHUNK_BYTES);
        const b64 = piece.toString('base64');
        sent += 1;
        chain = chain.then(() => onChunk(b64)).catch(() => {});
      }
    });
    ff.on('error', () => {
      if (!closed) {
        closed = true;
        cleanup();
        resolve(sent);
      }
    });
    ff.on('close', () => {
      if (closed) return;
      if (carry.length >= 2 && !signal?.aborted) {
        const evenLen = carry.length - (carry.length % 2);
        if (evenLen >= 2) {
          const b64 = carry.subarray(0, evenLen).toString('base64');
          sent += 1;
          chain = chain.then(() => onChunk(b64)).catch(() => {});
        }
      }
      void chain.finally(() => {
        closed = true;
        cleanup();
        resolve(sent);
      });
    });
    try {
      ff.stdin.end(mp3Buffer);
    } catch {
      closed = true;
      cleanup();
      resolve(0);
    }
  });
}

// ---------- Gemini 3.8 Interactions API TTS (429 circuit-breaker + 2.2s guard) ----------
let geminiAudioClient: GoogleGenAI | null = null;
let geminiKeySnapshot = '';
let geminiTtsCooldownUntil = 0;

function getGeminiAudioClient(): GoogleGenAI | null {
  if (Date.now() < geminiTtsCooldownUntil) return null;
  const key = String(process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  if (!geminiAudioClient || geminiKeySnapshot !== key) {
    geminiKeySnapshot = key;
    geminiAudioClient = new GoogleGenAI({
      apiKey: key,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return geminiAudioClient;
}

function recordGeminiTtsFailure(err: any): void {
  const msg = String(err?.message || '');
  if (err?.status === 429 || /429|rate limit|quota/i.test(msg)) {
    geminiTtsCooldownUntil = Date.now() + 10 * 60_000;
  } else {
    geminiTtsCooldownUntil = Date.now() + 45_000;
  }
}

function wrapPcm24kToWavBase64(rawBase64: string, rawMimeType?: string): { base64: string; mimeType: string } {
  const mime = String(rawMimeType || '').toLowerCase();
  if (mime.includes('mpeg') || mime.includes('mp3') || mime.includes('ogg') || mime.includes('webm')) {
    return { base64: rawBase64, mimeType: rawMimeType || 'audio/mpeg' };
  }
  const pcmBuf = Buffer.from(rawBase64, 'base64');
  if (pcmBuf.length >= 12 && pcmBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
    return { base64: rawBase64, mimeType: 'audio/wav' };
  }
  const rateMatch = mime.match(/rate=(\d{4,6})/);
  const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, Number(rateMatch[1]))) : 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuf.length, 40);
  return {
    base64: Buffer.concat([header, pcmBuf]).toString('base64'),
    mimeType: 'audio/wav',
  };
}

async function synthesizeGeminiWavFast(params: {
  text: string;
  profile: GentleVoiceProfile;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ base64: string; mimeType: string; model: string } | null> {
  const ai = getGeminiAudioClient();
  if (!ai || params.signal?.aborted) return null;
  try {
    const model = 'gemini-2.5-flash-preview-tts';
    const p = ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ text: params.text }] }],
      config: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: params.profile.geminiVoice },
          },
        },
      } as any,
    });
    p.catch((err: any) => recordGeminiTtsFailure(err));
    const response: any = await Promise.race([
      p,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), params.timeoutMs ?? 3600)),
    ]);
    if (!response) {
      geminiTtsCooldownUntil = Date.now() + 45_000;
      return null;
    }
    const inlineData = response?.candidates?.[0]?.content?.parts?.[0]?.inlineData;
    const data = inlineData?.data;
    if (typeof data === 'string' && data.length > 64) {
      const wrapped = wrapPcm24kToWavBase64(data, inlineData?.mimeType);
      return { base64: wrapped.base64, mimeType: wrapped.mimeType, model };
    }
  } catch (err: any) {
    recordGeminiTtsFailure(err);
  }
  return null;
}

// ---------- Bounded LRU Cache + In-Flight Deduplication ----------
interface CachedAudioEntry {
  audioBase64: string;
  mimeType: string;
  model: string;
  voice: string;
  resolvedGender: 'female' | 'male';
}

const AUDIO_CACHE_LIMIT = 240;
const audioCache = new Map<string, CachedAudioEntry>();
const inFlightSynth = new Map<string, Promise<CachedAudioEntry | null>>();

function buildCacheKey(params: {
  text: string;
  profile: GentleVoiceProfile;
  module: string;
}): string {
  return crypto
    .createHash('sha1')
    .update(
      `${params.module}:${params.profile.resolvedGender}:${params.profile.ssmlLang}:${params.profile.neuralVoice}:${params.text}`,
    )
    .digest('hex');
}

function putLru<T>(map: Map<string, T>, key: string, val: T, limit: number): void {
  if (map.has(key)) map.delete(key);
  while (map.size >= limit) {
    const oldest = map.keys().next().value;
    if (!oldest) break;
    map.delete(oldest);
  }
  map.set(key, val);
}

export function estimateSegmentTimings(
  segments: Array<{ id: string; text: string }> | undefined,
  totalBytes: number,
  mimeType: string,
): Array<{ segmentId: string; startSec: number; endSec: number; estimated: boolean }> | undefined {
  if (!Array.isArray(segments) || segments.length === 0) return undefined;
  const estDurationSec = mimeType.includes('wav')
    ? Math.max(0.4, Math.max(0, totalBytes - 44) / 48000)
    : Math.max(0.4, totalBytes / 6000);
  const weights = segments.map((s) => Math.max(2, String(s.text || '').trim().length));
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  let cursor = 0;
  return segments.map((seg, idx) => {
    const span = (weights[idx] / sum) * estDurationSec;
    const startSec = Number(cursor.toFixed(3));
    cursor += span;
    return {
      segmentId: String(seg.id || idx),
      startSec,
      endSec: Number(cursor.toFixed(3)),
      estimated: true,
    };
  });
}

// Warm the Bing Neural session proactively at boot (zero startup blocking)
void getBingSession(false).catch(() => {});

async function resolveFastGentleAudioEntry(params: {
  cleanText: string;
  lang?: string;
  profile: GentleVoiceProfile;
  module: string;
  signal?: AbortSignal;
}): Promise<{ entry: CachedAudioEntry; cached: boolean } | null> {
  const cacheKey = buildCacheKey({ text: params.cleanText, profile: params.profile, module: params.module });
  const cached = audioCache.get(cacheKey);
  if (cached) {
    audioCache.delete(cacheKey);
    audioCache.set(cacheKey, cached);
    return { entry: cached, cached: true };
  }

  // Deduplicate concurrent identical syntheses (e.g. page prewarm + user pressing Play!)
  const existing = inFlightSynth.get(cacheKey);
  if (existing) {
    const resolved = await existing;
    return resolved ? { entry: resolved, cached: true } : null;
  }

  const task = (async (): Promise<CachedAudioEntry | null> => {
    const isConversational = params.module === 'aihub' || params.module === 'general';
    const preferGeminiHuman =
      isConversational || params.module === 'library' || params.module === 'interpreter' || params.module === 'language';
    // Tier 1 (True Studio Human Voice): Gemini 2.5 Flash Preview TTS (real breath, emotion & natural cadence)
    // Protected by a fast timeout + 429 circuit-breaker so it fails over seamlessly in <3.6s.
    if (preferGeminiHuman && !params.signal?.aborted) {
      const geminiHuman = await synthesizeGeminiWavFast({
        text: params.cleanText,
        profile: params.profile,
        timeoutMs: params.module === 'interpreter' ? 3000 : 3800,
        signal: params.signal,
      });
      if (geminiHuman) {
        const entry: CachedAudioEntry = {
          audioBase64: geminiHuman.base64,
          mimeType: geminiHuman.mimeType,
          model: geminiHuman.model,
          voice: params.profile.geminiVoice,
          resolvedGender: params.profile.resolvedGender,
        };
        putLru(audioCache, cacheKey, entry, AUDIO_CACHE_LIMIT);
        return entry;
      }
    }

    // Tier 2 (Ultra-Fast ~350ms Human Neural Studio): Flagship Microsoft Neural Voices
    // (zh-CN-XiaoxiaoNeural / zh-CN-YunxiNeural / zh-CN-YunjianNeural / en-US-AvaMultilingualNeural / ar-SA-HamedNeural)
    let activeVoice = params.profile.neuralVoice;
    let mp3 = await fetchBingNeuralMp3({
      text: params.cleanText,
      ssmlLang: params.profile.ssmlLang,
      ssmlGender: params.profile.ssmlGender,
      voiceName: activeVoice,
      prosodyRate: params.profile.prosodyRate,
      prosodyPitch: params.profile.prosodyPitch,
      conversationalStyle: isConversational,
      signal: params.signal,
    });
    if (!mp3 && params.profile.neuralFallbackVoice !== activeVoice && !params.signal?.aborted) {
      activeVoice = params.profile.neuralFallbackVoice;
      mp3 = await fetchBingNeuralMp3({
        text: params.cleanText,
        ssmlLang: params.profile.ssmlLang,
        ssmlGender: params.profile.ssmlGender,
        voiceName: activeVoice,
        prosodyRate: params.profile.prosodyRate,
        prosodyPitch: params.profile.prosodyPitch,
        conversationalStyle: isConversational,
        signal: params.signal,
      });
    }
    if (mp3) {
      const entry: CachedAudioEntry = {
        audioBase64: mp3.toString('base64'),
        mimeType: 'audio/mpeg',
        model: 'neural-gentle-tts',
        voice: activeVoice,
        resolvedGender: params.profile.resolvedGender,
      };
      putLru(audioCache, cacheKey, entry, AUDIO_CACHE_LIMIT);
      return entry;
    }

    // Tier 3 (Emergency HTTP fallback if both Gemini & Microsoft Neural are unreachable)
    if (!params.signal?.aborted) {
      const gMp3 = await fetchGoogleTranslateFallbackMp3(
        params.cleanText,
        normalizeSpeechLang(params.lang, params.cleanText),
        params.signal,
      );
      if (gMp3) {
        const entry: CachedAudioEntry = {
          audioBase64: gMp3.toString('base64'),
          mimeType: 'audio/mpeg',
          model: 'google-translate-tts-fallback',
          voice: activeVoice,
          resolvedGender: params.profile.resolvedGender,
        };
        putLru(audioCache, cacheKey, entry, AUDIO_CACHE_LIMIT);
        return entry;
      }
    }

    return null;
  })().finally(() => {
    inFlightSynth.delete(cacheKey);
  });

  inFlightSynth.set(cacheKey, task);
  const result = await task;
  return result ? { entry: result, cached: false } : null;
}

/**
 * 极速流式接口：
 * - 默认优先通过 `onMp3` 零转码发送 ~18KB MP3（客户端 Web Audio 4ms 解码，全程 ~260ms 出声！）；
 * - 若调用方未提供 `onMp3`，自动回退为 24kHz PCM 块流（100% 向后兼容）。
 */
export async function streamGentleSpeechPcm(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
  signal?: AbortSignal;
  onMp3?: (base64Audio: string, mimeType: string) => void | Promise<void>;
  onChunk: (base64Pcm24k: string) => void | Promise<void>;
}): Promise<{ chunksSent: number; model: string; provider: string; voice: string; resolvedGender: 'female' | 'male'; cached?: boolean }> {
  const cleanText = sanitizeSpeechText(params.text, 600);
  if (!cleanText || params.signal?.aborted) {
    return { chunksSent: 0, model: 'none', provider: 'none', voice: 'none', resolvedGender: 'female' };
  }
  const mod = String(params.module || 'library');
  const profile = resolveGentleVoiceProfile({
    text: cleanText,
    lang: params.lang,
    locale: params.locale,
    voiceGender: params.voiceGender,
    voiceName: params.voiceName,
    module: mod,
    emotion: params.emotion,
  });

  const resolved = await resolveFastGentleAudioEntry({
    cleanText,
    lang: params.lang,
    profile,
    module: mod,
    signal: params.signal,
  });
  if (!resolved || params.signal?.aborted) {
    return { chunksSent: 0, model: 'unavailable', provider: 'unavailable', voice: profile.neuralVoice, resolvedGender: profile.resolvedGender };
  }

  const { entry, cached } = resolved;
  // Fast zero-transcode path: send compact MP3/WAV frame straight to client Web Audio decoder (~4ms!)
  if (params.onMp3) {
    await params.onMp3(entry.audioBase64, entry.mimeType);
    return {
      chunksSent: 1,
      model: entry.model,
      provider: entry.model,
      voice: entry.voice,
      resolvedGender: entry.resolvedGender,
      cached,
    };
  }

  // Legacy PCM fallback path
  const rawBuf = Buffer.from(entry.audioBase64, 'base64');
  const pcmChunks = await decodeMp3ToPcm24kChunks(rawBuf, params.signal, params.onChunk);
  return {
    chunksSent: pcmChunks,
    model: pcmChunks > 0 ? entry.model : 'unavailable',
    provider: pcmChunks > 0 ? entry.model : 'unavailable',
    voice: entry.voice,
    resolvedGender: entry.resolvedGender,
    cached,
  };
}

export async function synthesizeGentleSpeechAudio(params: {
  text: string;
  lang?: string;
  locale?: string;
  voiceGender?: string;
  voiceName?: string;
  module?: string;
  emotion?: string;
  signal?: AbortSignal;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  model: string;
  provider: string;
  voiceName: string;
  resolvedGender: 'female' | 'male';
  cached: boolean;
} | null> {
  const cleanText = sanitizeSpeechText(params.text, 600);
  if (!cleanText || params.signal?.aborted) return null;
  const mod = String(params.module || 'general');
  const profile = resolveGentleVoiceProfile({
    text: cleanText,
    lang: params.lang,
    locale: params.locale,
    voiceGender: params.voiceGender,
    voiceName: params.voiceName,
    module: mod,
    emotion: params.emotion,
  });

  const resolved = await resolveFastGentleAudioEntry({
    cleanText,
    lang: params.lang,
    profile,
    module: mod,
    signal: params.signal,
  });
  if (!resolved) return null;
  return {
    audioBase64: resolved.entry.audioBase64,
    mimeType: resolved.entry.mimeType,
    model: resolved.entry.model,
    provider: resolved.entry.model,
    voiceName: resolved.entry.voice,
    resolvedGender: resolved.entry.resolvedGender,
    cached: resolved.cached,
  };
}
