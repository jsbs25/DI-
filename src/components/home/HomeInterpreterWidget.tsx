import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, ArrowUpRight, ArrowLeftRight } from 'lucide-react';

// 主界面实时翻译录音组件（2026-12-15 23:29 用户改定）：弄小一点放到时钟那边；
// 主界面可换语言、所有语言默认译中文、可调换翻译语言。
// 真实链路：浏览器语音识别（所选源语言）→ /api/interpreter 会话 + translate-text → 目标语言译文。
// 识别不可用时如实提示并可进完整同传页，不编造译文。
type Line = { src: string; dst: string };

const LANGS: Array<{ code: string; label: string; speech: string; rtl?: boolean }> = [
  { code: 'ar', label: 'العربية', speech: 'ar-SA', rtl: true },
  { code: 'en', label: 'English', speech: 'en-US' },
  { code: 'zh', label: '中文', speech: 'zh-CN' },
  { code: 'fr', label: 'Français', speech: 'fr-FR' },
  { code: 'es', label: 'Español', speech: 'es-ES' },
  { code: 'de', label: 'Deutsch', speech: 'de-DE' },
  { code: 'ru', label: 'Русский', speech: 'ru-RU' },
  { code: 'tr', label: 'Türkçe', speech: 'tr-TR' },
  { code: 'ur', label: 'اردو', speech: 'ur-PK', rtl: true },
  { code: 'fa', label: 'فارسی', speech: 'fa-IR', rtl: true },
  { code: 'hi', label: 'हिन्दी', speech: 'hi-IN' },
  { code: 'ja', label: '日本語', speech: 'ja-JP' },
  { code: 'ko', label: '한국어', speech: 'ko-KR' },
  { code: 'id', label: 'Indonesia', speech: 'id-ID' },
  { code: 'ms', label: 'Melayu', speech: 'ms-MY' },
];
const byCode = (c: string) => LANGS.find((l) => l.code === c) || LANGS[0];

export const HomeInterpreterWidget: React.FC<{
  lang: string;
  pinkTheme?: boolean;
  onOpenInterpreter: () => void;
}> = ({ lang, pinkTheme, onOpenInterpreter }) => {
  const isZh = lang === 'zh';
  const [source, setSource] = useState('ar');
  const [target, setTarget] = useState('zh');
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef<any>(null);
  const sessionRef = useRef<string | null>(null);
  const wantRef = useRef(false);
  const pairRef = useRef({ source, target });
  pairRef.current = { source, target };
  const secondsRef = useRef(0);
  secondsRef.current = seconds;

  useEffect(() => {
    if (!recording || paused) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording, paused]);

  const changePair = (s: string, t: string) => {
    setSource(s);
    setTarget(t);
    sessionRef.current = null;
    setLines([]);
    setInterim('');
    setError('');
    if (recording) {
      wantRef.current = false;
      try { recRef.current?.stop(); } catch {}
      setRecording(false);
      setPaused(false);
      setSeconds(0);
    }
  };
  const swap = () => changePair(target, source);

  const ensureSession = async (): Promise<string | null> => {
    if (sessionRef.current) return sessionRef.current;
    const { source: s, target: t } = pairRef.current;
    try {
      const res = await fetch('/api/interpreter/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: `${byCode(s).label} → ${byCode(t).label} · 主界面实时翻译`,
          mode: 'lecture',
          myLanguage: t,
          otherLanguage: s,
          sourceLanguage: s,
          targetLanguage: t,
          bidirectional: true,
          preferProvider: 'auto',
          recordingConsentConfirmed: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.session) return null;
      sessionRef.current = data.session.id;
      return data.session.id;
    } catch {
      return null;
    }
  };

  const translate = async (src: string) => {
    const { source: s, target: t } = pairRef.current;
    const sid = await ensureSession();
    if (!sid) {
      setLines((p) => [...p.slice(-2), { src, dst: isZh ? '翻译服务没连上' : 'Translation unavailable' }]);
      return;
    }
    try {
      const res = await fetch('/api/interpreter/translate-text', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          sessionId: sid,
          direction: 'B',
          speakerId: 'spk_b',
          speakerLabel: isZh ? '发言人' : 'Speaker',
          sourceLanguage: s,
          targetLanguage: t,
          text: src,
          startMs: secondsRef.current * 1000,
          endMs: secondsRef.current * 1000 + 2000,
        }),
      });
      const data = await res.json();
      const dst = data?.segment?.translatedText || data?.translatedText || data?.segment?.translation || '';
      setLines((p) => [...p.slice(-2), { src, dst: dst || (isZh ? '没译出来' : 'No translation') }]);
    } catch {
      setLines((p) => [...p.slice(-2), { src, dst: isZh ? '翻译服务没连上' : 'Translation unavailable' }]);
    }
  };

  const start = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      setError(isZh ? '这个浏览器不支持语音识别，进完整同传页用' : 'Speech recognition not supported here');
      return;
    }
    setError('');
    const rec = new SR();
    rec.lang = byCode(pairRef.current.source).speech;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e: any) => {
      let inter = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          const text = r[0].transcript.trim();
          if (text) void translate(text);
        } else inter += r[0].transcript;
      }
      setInterim(inter);
    };
    rec.onerror = (e: any) => {
      if (e.error === 'not-allowed') setError(isZh ? '麦克风没授权' : 'Microphone not allowed');
    };
    rec.onend = () => {
      if (wantRef.current) {
        try { rec.start(); } catch {}
      }
    };
    recRef.current = rec;
    wantRef.current = true;
    try { rec.start(); } catch {}
    setRecording(true);
    setPaused(false);
  };

  const pause = () => {
    wantRef.current = false;
    try { recRef.current?.stop(); } catch {}
    setPaused(true);
    setInterim('');
  };
  const resume = () => { setPaused(false); start(); };
  const stop = () => {
    wantRef.current = false;
    try { recRef.current?.stop(); } catch {}
    setRecording(false);
    setPaused(false);
    setInterim('');
    setSeconds(0);
    sessionRef.current = null;
  };

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');
  const sub = pinkTheme ? 'var(--i2-pink-text-secondary)' : 'var(--i2-text-secondary)';
  const srcLang = byCode(source);
  const dstLang = byCode(target);
  const selectStyle: React.CSSProperties = {
    fontSize: 12.5,
    padding: '3px 6px',
    borderRadius: 999,
    border: '1px solid var(--i2-border, rgba(0,0,0,0.12))',
    background: 'transparent',
    color: 'inherit',
    maxWidth: 104,
    flex: '1 1 0',
    minWidth: 0,
  };

  return (
    <section
      aria-label={isZh ? '实时翻译' : 'Live translation'}
      className="one-home-interp"
      style={{
        borderRadius: 20,
        padding: '12px 14px',
        background: pinkTheme ? 'rgba(255,255,255,0.55)' : 'var(--i2-surface, rgba(255,255,255,0.6))',
        border: '1px solid var(--i2-border, rgba(0,0,0,0.08))',
        backdropFilter: 'blur(18px)',
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span style={{ fontSize: 11.5, letterSpacing: '0.14em', color: sub }}>
          {isZh ? '实时翻译' : 'LIVE TRANSLATE'}
        </span>
        <button type="button" onClick={onOpenInterpreter} aria-label={isZh ? '打开完整同传' : 'Open interpreter'} className="i2-pressable" style={{ color: sub }}>
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* 换语言：源语言任意选，默认译中文；中间按钮调换 */}
      <div className="mt-2 flex items-center gap-1.5">
        <select
          aria-label={isZh ? '说话语言' : 'Source language'}
          value={source}
          onChange={(e) => changePair(e.target.value, target === e.target.value ? 'zh' : target)}
          style={selectStyle}
        >
          {LANGS.map((l) => (
            <option key={l.code} value={l.code}>{l.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={swap}
          aria-label={isZh ? '调换翻译语言' : 'Swap languages'}
          className="i2-pressable shrink-0"
          style={{ width: 26, height: 26, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center', color: sub }}
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
        </button>
        <select
          aria-label={isZh ? '译成语言' : 'Target language'}
          value={target}
          onChange={(e) => changePair(source === e.target.value ? 'ar' : source, e.target.value)}
          style={selectStyle}
        >
          {LANGS.map((l) => (
            <option key={l.code} value={l.code}>{l.label}</option>
          ))}
        </select>
      </div>

      <div className="mt-2.5 flex items-center gap-3">
        {!recording ? (
          <button
            type="button"
            onClick={start}
            aria-label={isZh ? '开始录音翻译' : 'Start'}
            className="i2-pressable shrink-0"
            style={{ width: 40, height: 40, borderRadius: '50%', background: '#B8381F', display: 'grid', placeItems: 'center' }}
          >
            <span style={{ width: 13, height: 13, borderRadius: '50%', background: '#fff' }} />
          </button>
        ) : (
          <span className="shrink-0" style={{ width: 40, height: 40, borderRadius: '50%', border: '2px solid #B8381F', display: 'grid', placeItems: 'center' }}>
            <span style={{ width: 12, height: 12, borderRadius: '50%', background: '#B8381F', opacity: paused ? 0.35 : 1, animation: paused ? 'none' : 'oneInterpPulse 1.2s ease-in-out infinite' }} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div style={{ fontSize: 20, fontWeight: 300, letterSpacing: '0.04em', fontVariantNumeric: 'tabular-nums', lineHeight: 1.15 }}>
            {recording ? `${mm}:${ss}` : '00:00'}
          </div>
          <div className="flex items-end gap-1" aria-hidden="true" style={{ height: 12 }}>
            {[7, 11, 6, 12, 8, 11, 6, 10, 5, 10, 7, 12].map((h, i) => (
              <span key={i} style={{ width: 2.5, borderRadius: 2, height: recording && !paused ? h : 3, background: recording ? '#B8381F' : sub, opacity: recording ? 0.85 : 0.4, transition: 'height 300ms ease' }} />
            ))}
          </div>
        </div>
        {recording && (
          <div className="flex shrink-0 gap-1.5">
            {paused ? (
              <button type="button" onClick={resume} aria-label={isZh ? '继续' : 'Resume'} className="i2-pressable" style={{ width: 32, height: 32, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
                <Play className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button type="button" onClick={pause} aria-label={isZh ? '暂停' : 'Pause'} className="i2-pressable" style={{ width: 32, height: 32, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
                <Pause className="h-3.5 w-3.5" />
              </button>
            )}
            <button type="button" onClick={stop} aria-label={isZh ? '结束' : 'Stop'} className="i2-pressable" style={{ width: 32, height: 32, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
              <Square className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-2" style={{ minHeight: 44 }}>
        {error && <p style={{ fontSize: 13, color: '#B8381F' }}>{error}</p>}
        {!error && lines.length === 0 && !interim && (
          <p style={{ fontSize: 13.5, color: sub }}>
            {isZh ? `点红点，说${srcLang.label}，这里出${dstLang.label}。` : 'Tap the red dot and speak.'}
          </p>
        )}
        {lines.map((l, i) => (
          <div key={i} className="mb-1.5">
            <p dir={srcLang.rtl ? 'rtl' : 'ltr'} lang={source} style={{ fontSize: 15, lineHeight: 1.6, textAlign: srcLang.rtl ? 'right' : 'left' }}>{l.src}</p>
            <p dir={dstLang.rtl ? 'rtl' : 'ltr'} lang={target} style={{ fontSize: 13.5, color: sub, textAlign: dstLang.rtl ? 'right' : 'left' }}>{l.dst}</p>
          </div>
        ))}
        {interim && (
          <p dir={srcLang.rtl ? 'rtl' : 'ltr'} lang={source} style={{ fontSize: 15, lineHeight: 1.6, textAlign: srcLang.rtl ? 'right' : 'left', opacity: 0.55 }}>{interim}</p>
        )}
      </div>
      <style>{`@keyframes oneInterpPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.35)}}`}</style>
    </section>
  );
};
