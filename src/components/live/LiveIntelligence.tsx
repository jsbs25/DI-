/**
 * ONE LIVE INTELLIGENCE — Milestone 6/7/8：实时翻译界面
 * src/components/live/LiveIntelligence.tsx
 *
 * 不采用传统 AI 聊天窗口。中央是双语字幕（视觉中心）：
 * 上方原文字幕、下方目标语言字幕；上方语言选择与模式；
 * 底部麦克风与监听状态。手机 / 平板 / 电脑同一套交互逻辑。
 *
 * 设计：Quiet Futurism + F 朱砂印（浅灰底、朱砂红 #B8381F 只落在
 * 印章 / 选中态 / 监听圆环等关键处、银为辅、克制玻璃），去 AI 痕迹：
 * 无紫蓝渐变、无模板玻璃拟态、无 emoji 图标、无 AI 腔文案。
 *
 * 数据：字幕时间线唯一事实来源是 server/live-audio/subtitleManager.ts
 * （纯 TS、零 Node API，服务端与前端共用）。本组件只做渲染与交互，
 * 不再写任何去重 / 防覆盖 / 排序逻辑。
 *
 * 事件接入：父级（后续接 /ws/interpreter 的集成层）通过 onSubscribe
 * 把上游事件流进来，或持有 ref 调用 handle.ingest(event)。组件本身
 * 不直接连 WebSocket、不直接调模型——保持与现有 OneInterpreter
 * 的 WS/音频链路解耦，由集成层复用已有链路喂事件。
 */
import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeftRight,
  Check,
  Clock,
  Copy,
  Download,
  Languages,
  Mic,
  Pause,
  Play,
  ScrollText,
  X,
} from 'lucide-react';
import {
  LiveSession,
  type ApplyResult,
  type ConversationMode,
  type SessionKind,
  type SessionRecord,
  type SpeakerSide,
  type SubtitleInputEvent,
  type SubtitleLine,
} from '../../../server/live-audio/subtitleManager.ts';
import './LiveIntelligence.css';
import { buildSpeakerSideMap } from './speakerSideMap';

export interface LiveIntelligenceHandle {
  ingest: (ev: SubtitleInputEvent) => ApplyResult;
  pause: () => void;
  resume: () => { applied: number; dropped: number };
  endSession: () => SessionRecord;
  exportText: () => string;
}

export interface LiveIntelligenceProps {
  sessionId: string;
  kind: SessionKind;
  mode: ConversationMode;
  myLanguage: string;
  otherLanguage: string;
  /** 语言代码 → 显示名，例如 { zh: '中文', ar: '阿拉伯语', en: '英语' }。 */
  languageNames?: Record<string, string>;
  /** 父级把事件流接进来：收到 ingest 回调后，WS 事件直接喂给它。 */
  onSubscribe?: (ingest: (ev: SubtitleInputEvent) => void) => (() => void) | void;
  onModeChange?: (mode: ConversationMode) => void;
  /** 麦克风开关：父级据此启停音频采集；组件只反映状态。 */
  onMicToggle?: (on: boolean) => void;
  onSessionEnd?: (record: SessionRecord) => void;
  onClose?: () => void;
}

const MODE_LABELS: Record<ConversationMode, string> = {
  AUTO: '自动识别',
  FIXED: '指定语言',
  FACE_TO_FACE: '面对面',
};

function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function download(filename: string, text: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function statusText(line: SubtitleLine | null, listening: boolean, paused: boolean): string {
  if (paused) return '已暂停 · 内容已保存，恢复后继续';
  if (!line) return listening ? '正在聆听…' : '等待说话…';
  if (line.status === 'Recognizing') return '正在识别…';
  if (line.status === 'Translating') return '正在翻译…';
  if (line.status === 'Stable') return '已稳定 · 即将定稿';
  if (line.status === 'Corrected') return '已根据上下文修正';
  return listening ? '正在聆听…' : '等待下一句…';
}

function SubtitlePair({
  line,
  large,
}: {
  line: SubtitleLine;
  large?: boolean;
}): React.ReactElement {
  const interim = line.status === 'Recognizing' || line.status === 'Translating';
  return (
    <div className={`li-pair${interim ? ' li-interim' : ''}${large ? ' li-pair-large' : ''}`}>
      <p className="li-source" dir="auto" lang={line.sourceLanguage || undefined}>
        {line.sourceText || '…'}
      </p>
      <p className="li-target" dir="auto" lang={line.targetLanguage || undefined}>
        {line.targetText || '…'}
      </p>
      <div className="li-meta">
        {line.speakerLabel ? <span className="li-speaker">{line.speakerLabel}</span> : null}
        {line.correctedCount > 0 ? (
          <span className="li-corrected-tag">已更正 {line.correctedCount} 次</span>
        ) : null}
      </div>
    </div>
  );
}

const LiveIntelligence = forwardRef<LiveIntelligenceHandle, LiveIntelligenceProps>(
  function LiveIntelligence(props, ref) {
    const { sessionId, kind, mode, myLanguage, otherLanguage } = props;
    const sessionRef = useRef<LiveSession | null>(null);
    if (!sessionRef.current) {
      sessionRef.current = new LiveSession({
        sessionId,
        kind,
        mode,
        myLanguage,
        otherLanguage,
      });
    }
    const session = sessionRef.current;

    const [tick, setTick] = useState(0);
    const [micOn, setMicOn] = useState(false);
    const [paused, setPaused] = useState(false);
    const [showTranscript, setShowTranscript] = useState(false);
    const [copied, setCopied] = useState(false);
    const [elapsedMs, setElapsedMs] = useState(0);
    const [ended, setEnded] = useState<SessionRecord | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const stickRef = useRef(true);

    const langName = useCallback(
      (code: string) => props.languageNames?.[code] ?? code,
      [props.languageNames],
    );

    const ingest = useCallback(
      (ev: SubtitleInputEvent): ApplyResult => {
        const r = session.ingest(ev);
        if (r.applied) setTick((t) => t + 1);
        return r;
      },
      [session],
    );

    useEffect(() => {
      if (!props.onSubscribe) return;
      const cleanup = props.onSubscribe(ingest);
      return () => {
        if (typeof cleanup === 'function') cleanup();
      };
    }, [props.onSubscribe, ingest]);

    // 同声传译计时（仅未暂停时走字）。
    useEffect(() => {
      if (kind !== 'interpretation' || paused || ended) return;
      const id = window.setInterval(() => {
        setElapsedMs(Date.now() - session.startedAt);
      }, 1000);
      return () => window.clearInterval(id);
    }, [kind, paused, ended, session]);

    useImperativeHandle(
      ref,
      () => ({
        ingest,
        pause: () => {
          session.pause();
          setPaused(true);
          setTick((t) => t + 1);
        },
        resume: () => {
          const r = session.resume();
          setPaused(false);
          setTick((t) => t + 1);
          return r;
        },
        endSession: () => {
          const rec = session.end();
          setEnded(rec);
          return rec;
        },
        exportText: () => session.exportTranscriptText(),
      }),
      [ingest, session],
    );

    const lines = useMemo(() => session.timeline.getLines(), [session, tick]);
    const speakerSides = useMemo(() => buildSpeakerSideMap(lines), [lines]);
    const activeLine = useMemo(() => session.timeline.getActiveLine(), [session, tick]);
    const listening = session.timeline.getListeningState();
    const stats = useMemo(() => session.timeline.getStats(), [session, tick]);

    // 自动滚动：只在用户停留在底部时跟随；用户上翻查看历史时不抢滚动。
    useEffect(() => {
      const el = scrollRef.current;
      if (!el || !stickRef.current) return;
      el.scrollTop = el.scrollHeight;
    }, [tick]);

    const onScroll = useCallback(() => {
      const el = scrollRef.current;
      if (!el) return;
      stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    }, []);

    const toggleMic = useCallback(() => {
      const next = !micOn;
      setMicOn(next);
      session.timeline.setListening(next);
      props.onMicToggle?.(next);
      setTick((t) => t + 1);
    }, [micOn, props, session]);

    const togglePause = useCallback(() => {
      if (paused) {
        session.resume();
        setPaused(false);
      } else {
        session.pause();
        setPaused(true);
      }
      setTick((t) => t + 1);
    }, [paused, session]);

    const copyTranscript = useCallback(async () => {
      try {
        await navigator.clipboard.writeText(session.exportTranscriptText());
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        setCopied(false);
      }
    }, [session]);

    const exportTxt = useCallback(() => {
      download(`one-live-${sessionId}.txt`, session.exportTranscriptText(), 'text/plain;charset=utf-8');
    }, [session, sessionId]);

    const exportJson = useCallback(() => {
      download(
        `one-live-${sessionId}.json`,
        JSON.stringify(session.exportTranscriptJson(), null, 2),
        'application/json;charset=utf-8',
      );
    }, [session, sessionId]);

    const endSession = useCallback(() => {
      const rec = session.end();
      setEnded(rec);
      props.onSessionEnd?.(rec);
    }, [props, session]);

    const faceA = useMemo(
      () => (mode === 'FACE_TO_FACE' ? session.getViewForSide('A' as SpeakerSide) : []),
      [session, mode, tick],
    );
    const faceB = useMemo(
      () => (mode === 'FACE_TO_FACE' ? session.getViewForSide('B' as SpeakerSide) : []),
      [session, mode, tick],
    );

    return (
      <div className="li-root">
        {/* 顶部：语言选择与模式 */}
        <header className="li-topbar">
          <div className="li-top-left">
            {props.onClose ? (
              <button type="button" className="li-icon-btn" onClick={props.onClose} aria-label="关闭">
                <X size={20} />
              </button>
            ) : null}
            <span className="li-title">
              <Languages size={18} className="li-title-icon" />
              实时翻译
            </span>
          </div>
          <div className="li-lang-pair" aria-label="语言对">
            <span>{langName(myLanguage)}</span>
            <ArrowLeftRight size={15} className="li-swap-icon" />
            <span>{langName(otherLanguage)}</span>
          </div>
          <div className="li-mode-switch" role="tablist" aria-label="对话模式">
            {(Object.keys(MODE_LABELS) as ConversationMode[]).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                className={`li-mode-btn${mode === m ? ' li-mode-btn-active' : ''}`}
                onClick={() => props.onModeChange?.(m)}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>
        </header>

        {/* 中央：双语字幕（视觉中心） */}
        {mode === 'FACE_TO_FACE' ? (
          <main className="li-face">
            <section className="li-face-side" aria-label="我方视角">
              <p className="li-face-label">我的语言 · {langName(myLanguage)}</p>
              <div className="li-face-lines">
                {faceA.length === 0 ? (
                  <p className="li-empty">等待对方说话…</p>
                ) : (
                  faceA.slice(-6).map((v) => (
                    <div key={v.line.id} className="li-face-line">
                      <p className="li-face-primary" dir="auto">
                        {v.primaryText || '…'}
                      </p>
                      <p className="li-face-secondary" dir="auto">
                        {v.secondaryText || ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </section>
            <section className="li-face-side li-face-side-b" aria-label="对方视角">
              <p className="li-face-label">对方的语言 · {langName(otherLanguage)}</p>
              <div className="li-face-lines li-face-flipped">
                {faceB.length === 0 ? (
                  <p className="li-empty">等待对方说话…</p>
                ) : (
                  faceB.slice(-6).map((v) => (
                    <div key={v.line.id} className="li-face-line">
                      <p className="li-face-primary" dir="auto">
                        {v.primaryText || '…'}
                      </p>
                      <p className="li-face-secondary" dir="auto">
                        {v.secondaryText || ''}
                      </p>
                    </div>
                  ))
                )}
              </div>
              <p className="li-face-hint">把手机递给对方，对方从这一侧看</p>
            </section>
          </main>
        ) : (
          <main className="li-stage li-chat-stage">
            <div className="li-chat-scroll" ref={scrollRef} onScroll={onScroll} aria-label="实时双语对话">
              {lines.length === 0 ? (
                <p className="li-empty">{paused ? '已暂停' : '等待说话…'}</p>
              ) : (
                <div className="li-chat-list">
                  {lines.map((line) => {
                    const side = speakerSides[line.speakerId || line.speakerLabel || 'unknown'] || 'right';
                    const live = line.status === 'Recognizing' || line.status === 'Translating' || line.status === 'Stable';
                    return (
                      <div key={line.id} className={`li-chat-row li-chat-row-${side}`}>
                        <article className={`li-chat-bubble li-chat-bubble-${side}${live ? ' li-chat-bubble-live' : ''}`}>
                          <div className="li-chat-meta">
                            <span className="li-chat-speaker">{line.speakerLabel || (side === 'right' ? '我方' : '对方')}</span>
                            <span>{langName(line.sourceLanguage)} → {langName(line.targetLanguage)}</span>
                            {live ? <span className="li-chat-live"><i />{statusText(line, micOn, paused)}</span> : null}
                            {line.correctedCount > 0 ? <span>已修正 {line.correctedCount}</span> : null}
                          </div>
                          <p className="li-chat-source" dir="auto" lang={line.sourceLanguage || undefined}>{line.sourceText || '…'}</p>
                          <div className="li-chat-divider" />
                          <p className="li-chat-target" dir="auto" lang={line.targetLanguage || undefined}>
                            {line.targetText || (live ? '正在等待译文…' : '—')}
                            {live ? <span className="li-chat-caret" aria-hidden="true" /> : null}
                          </p>
                        </article>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </main>
        )}

        {/* 状态行 */}
        <div className="li-statusbar">
          <span className={`li-dot${micOn && !paused ? ' li-dot-live' : ''}`} aria-hidden="true" />
          <span className="li-status-text">
            {statusText(activeLine, micOn, paused)}
            {listening.listening && listening.speakerLabel
              ? ` · ${listening.speakerLabel}在说话`
              : ''}
          </span>
          {kind === 'interpretation' ? (
            <span className="li-elapsed">
              <Clock size={14} /> {formatElapsed(ended ? ended.durationMs : elapsedMs)}
            </span>
          ) : null}
          <span className="li-count">
            {lines.length} 句
            {stats.correctionsApplied > 0 ? ` · 已修正 ${stats.correctionsApplied}` : ''}
          </span>
        </div>

        {/* 底部：麦克风与监听状态 */}
        <footer className="li-bottombar">
          <button
            type="button"
            className={`li-mic-btn${micOn ? ' li-mic-btn-on' : ''}`}
            onClick={toggleMic}
            aria-label={micOn ? '停止聆听' : '开始聆听'}
            aria-pressed={micOn}
          >
            <Mic size={26} />
          </button>
          {kind === 'interpretation' ? (
            <button type="button" className="li-action-btn" onClick={togglePause}>
              {paused ? <Play size={18} /> : <Pause size={18} />}
              {paused ? '恢复' : '暂停'}
            </button>
          ) : null}
          <button
            type="button"
            className="li-action-btn"
            onClick={() => setShowTranscript((v) => !v)}
            aria-expanded={showTranscript}
          >
            <ScrollText size={18} />
            完整对话
          </button>
          <button type="button" className="li-action-btn" onClick={copyTranscript}>
            {copied ? <Check size={18} /> : <Copy size={18} />}
            {copied ? '已复制' : '复制'}
          </button>
          <button type="button" className="li-action-btn" onClick={exportTxt}>
            <Download size={18} />
            导出
          </button>
          {kind === 'interpretation' && !ended ? (
            <button type="button" className="li-end-btn" onClick={endSession}>
              结束并生成记录
            </button>
          ) : null}
        </footer>

        {/* 完整对话抽屉 */}
        {showTranscript ? (
          <section className="li-transcript" aria-label="完整对话记录">
            <div className="li-transcript-head">
              <h2>完整对话 · {lines.length} 句</h2>
              <div className="li-transcript-actions">
                <button type="button" className="li-action-btn" onClick={exportTxt}>
                  <Download size={16} /> .txt
                </button>
                <button type="button" className="li-action-btn" onClick={exportJson}>
                  <Download size={16} /> .json
                </button>
                <button
                  type="button"
                  className="li-icon-btn"
                  onClick={() => setShowTranscript(false)}
                  aria-label="关闭完整对话"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <pre className="li-transcript-body">{session.exportTranscriptText()}</pre>
            {ended ? (
              <p className="li-ended-note">
                会话已结束 · 时长 {formatElapsed(ended.durationMs)} · 共 {ended.segmentCount} 句
                · 双语记录已可导出
              </p>
            ) : null}
          </section>
        ) : null}
      </div>
    );
  },
);

export default LiveIntelligence;
