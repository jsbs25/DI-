import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Square, ArrowUpRight } from 'lucide-react';

// 主界面实时翻译录音组件（2026-12-15 用户定版格局：右侧苹果小组件式融入背景）
// 真实链路：浏览器语音识别（阿语）→ /api/interpreter 会话 + translate-text → 中文译文。
// 识别不可用时如实提示并可进完整同传页，不编造译文。
type Line = { ar: string; zh: string };

export const HomeInterpreterWidget: React.FC<{
  lang: string;
  pinkTheme?: boolean;
  onOpenInterpreter: () => void;
}> = ({ lang, pinkTheme, onOpenInterpreter }) => {
  const isZh = lang === 'zh';
  const [recording, setRecording] = useState(false);
  const [paused, setPaused] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState('');
  const [error, setError] = useState('');
  const recRef = useRef<any>(null);
  const sessionRef = useRef<string | null>(null);
  const wantRef = useRef(false);

  useEffect(() => {
    if (!recording || paused) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recording, paused]);

  const ensureSession = async (): Promise<string | null> => {
    if (sessionRef.current) return sessionRef.current;
    try {
      const res = await fetch('/api/interpreter/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: 'العربية ↔ 中文 · 主界面实时翻译',
          mode: 'lecture',
          myLanguage: 'zh',
          otherLanguage: 'ar',
          sourceLanguage: 'ar',
          targetLanguage: 'zh',
          bidirectional: false,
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

  const translate = async (ar: string) => {
    const sid = await ensureSession();
    if (!sid) {
      setLines((p) => [...p.slice(-3), { ar, zh: isZh ? '翻译服务没连上' : 'Translation unavailable' }]);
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
          sourceLanguage: 'ar',
          targetLanguage: 'zh',
          text: ar,
          startMs: seconds * 1000,
          endMs: seconds * 1000 + 2000,
        }),
      });
      const data = await res.json();
      const zh = data?.segment?.translatedText || data?.segment?.translation || '';
      setLines((p) => [...p.slice(-3), { ar, zh: zh || (isZh ? '没译出来' : 'No translation') }]);
    } catch {
      setLines((p) => [...p.slice(-3), { ar, zh: isZh ? '翻译服务没连上' : 'Translation unavailable' }]);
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
    rec.lang = 'ar-SA';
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

  return (
    <section
      aria-label={isZh ? '实时翻译' : 'Live translation'}
      className="one-home-interp"
      style={{
        borderRadius: 28,
        padding: '20px 22px',
        background: pinkTheme ? 'rgba(255,255,255,0.55)' : 'var(--i2-surface, rgba(255,255,255,0.6))',
        border: '1px solid var(--i2-border, rgba(0,0,0,0.08))',
        backdropFilter: 'blur(18px)',
      }}
    >
      <div className="flex items-center justify-between">
        <span style={{ fontSize: 13, letterSpacing: '0.14em', color: sub }}>
          {isZh ? '实时翻译' : 'LIVE TRANSLATE'} · العربية → 中文
        </span>
        <button type="button" onClick={onOpenInterpreter} aria-label={isZh ? '打开完整同传' : 'Open interpreter'} className="i2-pressable" style={{ color: sub }}>
          <ArrowUpRight className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-4 flex items-center gap-4">
        {!recording ? (
          <button
            type="button"
            onClick={start}
            aria-label={isZh ? '开始录音翻译' : 'Start'}
            className="i2-pressable shrink-0"
            style={{ width: 56, height: 56, borderRadius: '50%', background: '#B8381F', display: 'grid', placeItems: 'center' }}
          >
            <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#fff' }} />
          </button>
        ) : (
          <span className="shrink-0" style={{ width: 56, height: 56, borderRadius: '50%', border: '2px solid #B8381F', display: 'grid', placeItems: 'center' }}>
            <span style={{ width: 16, height: 16, borderRadius: '50%', background: '#B8381F', opacity: paused ? 0.35 : 1, animation: paused ? 'none' : 'oneInterpPulse 1.2s ease-in-out infinite' }} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <div style={{ fontSize: 28, fontWeight: 300, letterSpacing: '0.04em', fontVariantNumeric: 'tabular-nums' }}>
            {recording ? `${mm}:${ss}` : '00:00'}
          </div>
          <div className="flex items-end gap-1" aria-hidden="true" style={{ height: 18 }}>
            {[10, 16, 8, 18, 12, 16, 9, 14, 7, 15, 11, 17].map((h, i) => (
              <span key={i} style={{ width: 3, borderRadius: 2, height: recording && !paused ? h : 4, background: recording ? '#B8381F' : sub, opacity: recording ? 0.85 : 0.4, transition: 'height 300ms ease' }} />
            ))}
          </div>
        </div>
        {recording && (
          <div className="flex shrink-0 gap-2">
            {paused ? (
              <button type="button" onClick={resume} aria-label={isZh ? '继续' : 'Resume'} className="i2-pressable" style={{ width: 42, height: 42, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
                <Play className="h-4 w-4" />
              </button>
            ) : (
              <button type="button" onClick={pause} aria-label={isZh ? '暂停' : 'Pause'} className="i2-pressable" style={{ width: 42, height: 42, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
                <Pause className="h-4 w-4" />
              </button>
            )}
            <button type="button" onClick={stop} aria-label={isZh ? '结束' : 'Stop'} className="i2-pressable" style={{ width: 42, height: 42, borderRadius: '50%', border: '1px solid var(--i2-border, rgba(0,0,0,0.12))', display: 'grid', placeItems: 'center' }}>
              <Square className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      <div className="mt-4" style={{ minHeight: 76 }}>
        {error && <p style={{ fontSize: 14, color: '#B8381F' }}>{error}</p>}
        {!error && lines.length === 0 && !interim && (
          <p style={{ fontSize: 15, color: sub }}>{isZh ? '点红点，说阿拉伯语，这里出中文。' : 'Tap the red dot and speak Arabic.'}</p>
        )}
        {lines.map((l, i) => (
          <div key={i} className="mb-2">
            <p dir="rtl" lang="ar" style={{ fontSize: 17, lineHeight: 1.7, textAlign: 'right' }}>{l.ar}</p>
            <p style={{ fontSize: 15, color: sub }}>{l.zh}</p>
          </div>
        ))}
        {interim && <p dir="rtl" lang="ar" style={{ fontSize: 17, lineHeight: 1.7, textAlign: 'right', opacity: 0.55 }}>{interim}</p>}
      </div>
      <style>{`@keyframes oneInterpPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.35)}}`}</style>
    </section>
  );
};
