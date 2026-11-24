import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Languages,
  Loader2,
  Play,
  RefreshCw,
  Save,
  Sparkles,
  Volume2,
  Waves,
  AlertCircle,
} from 'lucide-react';

interface ModuleRuntimeStats {
  totalCalls: number;
  successCalls: number;
  fallbackCalls: number;
  errorCalls: number;
  lastProvider: string;
  lastModel: string;
  lastVoice?: string;
  lastLatencyMs: number;
  avgLatencyMs: number;
  lastStatus: 'idle' | 'ok' | 'fallback' | 'error';
  lastError?: string;
  lastUsedAt?: string;
}

interface BossAiModulesConfig {
  library: {
    provider: 'auto' | 'gemini' | 'one-ai-router';
    primaryModel: string;
    deepModel: string;
    fallbackModel: string;
    readingVoice: string;
    readingEmotion: string;
    allBooksEnabled: boolean;
  };
  language: {
    provider: 'auto' | 'gemini' | 'one-ai-router';
    primaryModel: string;
    fallbackModel: string;
    expressiveVoiceEnabled: boolean;
    voiceName: string;
    emotionStyle: string;
  };
  floating: {
    liveVoiceModel: string;
    textProvider: 'auto' | 'gemini' | 'one-ai-router';
    textModel: string;
    fallbackModel: string;
    voiceName: string;
    emotionMirroring: 'high' | 'balanced' | 'calm';
  };
  voice: {
    primaryTtsModel: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts';
    fallbackTtsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
    defaultVoice: string;
    defaultEmotion: string;
    applyToLanguageCenter: boolean;
    applyToLibrary: boolean;
    applyToFloating: boolean;
  };
  updatedAt: string;
}

interface AvailableOptions {
  textModels: Array<{ id: string; label: string; provider: string; desc: string }>;
  liveModels: Array<{ id: string; label: string; provider: string; desc: string }>;
  ttsModels: Array<{ id: string; label: string; desc: string }>;
  voices: Array<{ id: string; labelZh: string; labelEn: string; tone: string }>;
  emotions: Array<{ id: string; labelZh: string; labelEn: string; desc: string }>;
}

interface BossAiModulesPanelProps {
  isZh: boolean;
  isLight: boolean;
  onNotice?: (kind: 'ok' | 'err', text: string) => void;
}

export const BossAiModulesPanel: React.FC<BossAiModulesPanelProps> = ({
  isZh,
  isLight,
  onNotice,
}) => {
  const L = (zh: string, en: string) => (isZh ? zh : en);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [config, setConfig] = useState<BossAiModulesConfig | null>(null);
  const [stats, setStats] = useState<Record<'library' | 'language' | 'floating' | 'voice', ModuleRuntimeStats> | null>(null);
  const [options, setOptions] = useState<AvailableOptions | null>(null);
  const [geminiReady, setGeminiReady] = useState(false);
  const [routerReady, setRouterReady] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; model?: string; latencyMs?: number; text?: string; error?: string }>>({});
  const [previewText, setPreviewText] = useState('你好呀，我是你的专属陪伴老师。今天不管读什么书、练什么口语，我都会带着真情实感一直陪着你！');
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const loadModules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/boss/ai/modules', { credentials: 'include' });
      const data = await res.json();
      if (res.ok && data?.success) {
        setConfig(data.config);
        setStats(data.stats);
        setOptions(data.availableOptions);
        setGeminiReady(Boolean(data.geminiReady));
        setRouterReady(Boolean(data.routerReady));
      }
    } catch {
      onNotice?.('err', L('读取 AI 模块状态失败。', 'Failed to load AI module status.'));
    } finally {
      setLoading(false);
    }
  }, [isZh, onNotice]);

  useEffect(() => {
    void loadModules();
  }, [loadModules]);

  const handleSave = async () => {
    if (!config || saving) return;
    setSaving(true);
    try {
      const res = await fetch('/api/boss/ai/modules', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(config),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setConfig(data.config);
        setStats(data.stats);
        onNotice?.('ok', L('三大模块 AI 与情感语音配置已即时生效。', 'All AI module & expressive voice settings saved and active.'));
      } else {
        onNotice?.('err', data?.error || L('保存失败。', 'Save failed.'));
      }
    } catch {
      onNotice?.('err', L('网络错误，无法保存配置。', 'Network error saving config.'));
    } finally {
      setSaving(false);
    }
  };

  const handleTestModule = async (
    moduleId: 'library' | 'language' | 'floating' | 'voice',
    extra?: { targetModule?: string; voiceName?: string; emotion?: string; text?: string }
  ) => {
    setTestingId(moduleId);
    try {
      const res = await fetch('/api/boss/ai/modules/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ module: moduleId, ...extra }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        if (data.stats) setStats(data.stats);
        if (moduleId === 'voice' && data.audioBase64) {
          try {
            if (audioRef.current) {
              audioRef.current.pause();
              audioRef.current = null;
            }
            const bin = atob(data.audioBase64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
            const url = URL.createObjectURL(blob);
            const audio = new Audio(url);
            audioRef.current = audio;
            audio.onended = () => URL.revokeObjectURL(url);
            await audio.play();
          } catch {}
          setTestResults((prev) => ({
            ...prev,
            voice: {
              ok: true,
              model: `${data.model} (${data.voice})`,
              latencyMs: data.latencyMs,
              text: L('已生成并播放真情实感人声 WAV 音频。', 'Expressive human audio synthesized and playing.'),
            },
          }));
          void loadModules();
        } else {
          setTestResults((prev) => ({
            ...prev,
            [moduleId]: {
              ok: true,
              model: data.model,
              latencyMs: data.latencyMs,
              text: data.reply,
            },
          }));
        }
      } else {
        setTestResults((prev) => ({
          ...prev,
          [moduleId]: {
            ok: false,
            latencyMs: data?.latencyMs,
            error: data?.error || L('测试未通过', 'Test failed'),
          },
        }));
      }
    } catch {
      setTestResults((prev) => ({
        ...prev,
        [moduleId]: { ok: false, error: L('网络请求失败', 'Network error') },
      }));
    } finally {
      setTestingId(null);
    }
  };

  const cardClass = isLight
    ? 'rounded-xl border border-slate-200 bg-white shadow-xs'
    : 'rounded-xl border border-slate-800 bg-slate-900/75';
  const subCardClass = isLight
    ? 'rounded-lg border border-slate-200/80 bg-slate-50/90'
    : 'rounded-lg border border-slate-800 bg-slate-950/60';
  const selectClass = isLight
    ? 'h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900 outline-none focus:border-amber-500'
    : 'h-9 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 text-xs text-slate-100 outline-none focus:border-amber-400';
  const headingClass = isLight ? 'text-slate-900' : 'text-slate-100';
  const mutedClass = isLight ? 'text-slate-500' : 'text-slate-400';
  const subTextClass = isLight ? 'text-slate-700' : 'text-slate-300';

  if (loading || !config || !stats || !options) {
    return (
      <div className={`${cardClass} p-6 flex items-center justify-center gap-2 text-xs ${mutedClass}`}>
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>{L('正在加载全域三大 AI 模块状态…', 'Loading AI module control center…')}</span>
      </div>
    );
  }

  const renderStatusBadge = (st: ModuleRuntimeStats) => {
    const active = st.lastStatus === 'ok' || st.lastStatus === 'idle';
    const warn = st.lastStatus === 'fallback';
    const cls = active
      ? isLight
        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : warn
        ? isLight
          ? 'bg-amber-50 text-amber-700 border-amber-200'
          : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
        : isLight
          ? 'bg-rose-50 text-rose-700 border-rose-200'
          : 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    const label =
      st.lastStatus === 'ok'
        ? L('在线运行中', 'Live')
        : st.lastStatus === 'fallback'
          ? L('降级兜底中', 'Fallback')
          : st.lastStatus === 'error'
            ? L('最近异常', 'Error')
            : L('就绪待命', 'Ready');
    return (
      <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium ${cls}`}>
        <span className={`h-1.5 w-1.5 rounded-full ${active ? 'bg-emerald-500' : warn ? 'bg-amber-500' : 'bg-rose-500'}`} />
        {label}
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Header Bar */}
      <div className={`${cardClass} p-5`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className={`h-4 w-4 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
              <h2 className={`text-base font-semibold ${headingClass}`}>
                {L('全域核心 AI 引擎总览与实时调度', 'Core AI Modules & Expressive Voice Control')}
              </h2>
            </div>
            <p className={`mt-1 text-xs ${mutedClass}`}>
              {L(
                '一眼查看并切换「图书馆 AI」「语言中心 AI」「悬浮 AI」及「全域真情实感语音引擎」当前所用的模型与音色，修改保存后全端立即生效。',
                'Inspect and live-switch the active AI models and expressive human voices for Library, Language Center, Floating Companion, and Global Voice.'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md border px-2.5 py-1 text-[11px] font-mono ${
                geminiReady
                  ? isLight
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              }`}
            >
              Gemini: {geminiReady ? 'ONLINE' : 'OFFLINE'}
            </span>
            <span
              className={`rounded-md border px-2.5 py-1 text-[11px] font-mono ${
                routerReady
                  ? isLight
                    ? 'border-sky-200 bg-sky-50 text-sky-700'
                    : 'border-sky-500/30 bg-sky-500/10 text-sky-300'
                  : isLight
                    ? 'border-slate-200 bg-slate-100 text-slate-500'
                    : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              ONE AI Pool: {routerReady ? 'READY' : 'STANDBY'}
            </span>
            <button
              type="button"
              onClick={() => void loadModules()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium cursor-pointer transition ${
                isLight
                  ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{L('刷新', 'Refresh')}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-xs font-semibold cursor-pointer transition disabled:opacity-50 ${
                isLight
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              }`}
            >
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
              <span>{L('保存并全端生效', 'Save & Apply')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* 3 Core AI Modules Grid */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        {/* 1. 图书馆 AI */}
        <section className={`${cardClass} p-5 flex flex-col justify-between space-y-4`}>
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${isLight ? 'bg-amber-50 text-amber-700 border border-amber-200' : 'bg-amber-500/15 text-amber-300 border border-amber-400/25'}`}>
                  <BookOpen className="h-4 w-4" />
                </div>
                <div>
                  <h3 className={`text-sm font-semibold ${headingClass}`}>
                    {L('1. 图书馆 AI', '1. Library AI')}
                  </h3>
                  <p className={`text-[11px] ${mutedClass}`}>
                    {L('PDF / EPUB / 任意书架藏书全覆盖', 'All PDFs, EPUBs & uploaded books')}
                  </p>
                </div>
              </div>
              {renderStatusBadge(stats.library)}
            </div>

            <div className={`${subCardClass} p-3 space-y-1.5 text-xs`}>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('当前在用引擎', 'Active Engine')}</span>
                <span className={`font-mono font-semibold ${headingClass}`}>{stats.library.lastModel || config.library.primaryModel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('深度精讲引擎', 'Deep Model')}</span>
                <span className={`font-mono ${subTextClass}`}>{config.library.deepModel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('调用统计 / 延迟', 'Calls / Latency')}</span>
                <span className={`font-mono tabular-nums ${subTextClass}`}>
                  {stats.library.totalCalls} {L('次', 'calls')} · {stats.library.avgLatencyMs || 0}ms
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('极速阅读 / 划词问答模型', 'Fast Reading / Q&A Model')}</span>
                <select
                  value={config.library.primaryModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      library: {
                        ...config.library,
                        primaryModel: e.target.value,
                        provider: e.target.value === 'one-ai-router' ? 'one-ai-router' : 'auto',
                      },
                    })
                  }
                  className={selectClass}
                >
                  {options.textModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('全书深度精讲 / 摘要模型', 'Deep Analysis / Summary Model')}</span>
                <select
                  value={config.library.deepModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      library: { ...config.library, deepModel: e.target.value },
                    })
                  }
                  className={selectClass}
                >
                  {options.textModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('听书声线', 'Reading Voice')}</span>
                  <select
                    value={config.library.readingVoice}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        library: { ...config.library, readingVoice: e.target.value },
                      })
                    }
                    className={selectClass}
                  >
                    {options.voices.map((v) => (
                      <option key={v.id} value={v.id}>{v.id}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('朗读情感', 'Reading Emotion')}</span>
                  <select
                    value={config.library.readingEmotion}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        library: { ...config.library, readingEmotion: e.target.value },
                      })
                    }
                    className={selectClass}
                  >
                    {options.emotions.map((em) => (
                      <option key={em.id} value={em.id}>{isZh ? em.labelZh.split('（')[0] : em.labelEn}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <button
              type="button"
              disabled={testingId === 'library'}
              onClick={() => void handleTestModule('library')}
              className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                isLight
                  ? 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  : 'border-slate-700 bg-slate-800/80 text-slate-100 hover:bg-slate-800'
              }`}
            >
              {testingId === 'library' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{L('实测图书馆 AI', 'Test Library AI')}</span>
            </button>
            {testResults.library && (
              <div className={`rounded-lg border p-2.5 text-[11px] ${testResults.library.ok ? (isLight ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200') : (isLight ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-rose-500/30 bg-rose-500/10 text-rose-200')}`}>
                <div className="flex items-center justify-between font-mono text-[10px] opacity-80 mb-1">
                  <span>{testResults.library.model || 'Error'}</span>
                  <span>{testResults.library.latencyMs}ms</span>
                </div>
                <p className="leading-relaxed">{testResults.library.text || testResults.library.error}</p>
              </div>
            )}
          </div>
        </section>

        {/* 2. 语言中心 AI */}
        <section className={`${cardClass} p-5 flex flex-col justify-between space-y-4`}>
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${isLight ? 'bg-sky-50 text-sky-700 border border-sky-200' : 'bg-sky-500/15 text-sky-300 border border-sky-400/25'}`}>
                  <Languages className="h-4 w-4" />
                </div>
                <div>
                  <h3 className={`text-sm font-semibold ${headingClass}`}>
                    {L('2. 语言中心 AI', '2. Language Center AI')}
                  </h3>
                  <p className={`text-[11px] ${mutedClass}`}>
                    {L('口语陪练 · 词典精讲 · 真情实感发声', 'Spoken tutor · Dictionary · Expressive voice')}
                  </p>
                </div>
              </div>
              {renderStatusBadge(stats.language)}
            </div>

            <div className={`${subCardClass} p-3 space-y-1.5 text-xs`}>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('当前在用引擎', 'Active Engine')}</span>
                <span className={`font-mono font-semibold ${headingClass}`}>{stats.language.lastModel || config.language.primaryModel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('情感发声状态', 'Expressive Voice')}</span>
                <span className={`font-mono ${isLight ? 'text-emerald-700' : 'text-emerald-300'}`}>
                  {config.voice.primaryTtsModel} · {config.language.voiceName}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('调用统计 / 延迟', 'Calls / Latency')}</span>
                <span className={`font-mono tabular-nums ${subTextClass}`}>
                  {stats.language.totalCalls} {L('次', 'calls')} · {stats.language.avgLatencyMs || 0}ms
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('主语言教学模型', 'Primary Tutor Model')}</span>
                <select
                  value={config.language.primaryModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      language: {
                        ...config.language,
                        primaryModel: e.target.value,
                        provider: e.target.value === 'one-ai-router' ? 'one-ai-router' : 'auto',
                      },
                    })
                  }
                  className={selectClass}
                >
                  {options.textModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('备用降级模型', 'Fallback Model')}</span>
                <select
                  value={config.language.fallbackModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      language: { ...config.language, fallbackModel: e.target.value },
                    })
                  }
                  className={selectClass}
                >
                  {options.textModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('口语发音声线', 'Tutor Voice')}</span>
                  <select
                    value={config.language.voiceName}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        language: { ...config.language, voiceName: e.target.value },
                      })
                    }
                    className={selectClass}
                  >
                    {options.voices.map((v) => (
                      <option key={v.id} value={v.id}>{v.id}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('情感语气', 'Emotion Style')}</span>
                  <select
                    value={config.language.emotionStyle}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        language: { ...config.language, emotionStyle: e.target.value },
                      })
                    }
                    className={selectClass}
                  >
                    {options.emotions.map((em) => (
                      <option key={em.id} value={em.id}>{isZh ? em.labelZh.split('（')[0] : em.labelEn}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={testingId === 'language'}
                onClick={() => void handleTestModule('language')}
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                  isLight
                    ? 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                    : 'border-slate-700 bg-slate-800/80 text-slate-100 hover:bg-slate-800'
                }`}
              >
                {testingId === 'language' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                <span>{L('实测语言 AI', 'Test Tutor')}</span>
              </button>
              <button
                type="button"
                disabled={testingId === 'voice'}
                onClick={() =>
                  void handleTestModule('voice', {
                    targetModule: 'language',
                    voiceName: config.language.voiceName,
                    emotion: config.language.emotionStyle,
                    text: 'You are doing wonderfully! 你的发音越来越地道啦，我们再来充满感情地读一遍吧！',
                  })
                }
                className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                  isLight
                    ? 'border-sky-300 bg-sky-50 text-sky-800 hover:bg-sky-100'
                    : 'border-sky-500/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25'
                }`}
              >
                {testingId === 'voice' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
                <span>{L('试听真情发音', 'Hear Voice')}</span>
              </button>
            </div>
            {testResults.language && (
              <div className={`rounded-lg border p-2.5 text-[11px] ${testResults.language.ok ? (isLight ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200') : (isLight ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-rose-500/30 bg-rose-500/10 text-rose-200')}`}>
                <div className="flex items-center justify-between font-mono text-[10px] opacity-80 mb-1">
                  <span>{testResults.language.model || 'Error'}</span>
                  <span>{testResults.language.latencyMs}ms</span>
                </div>
                <p className="leading-relaxed">{testResults.language.text || testResults.language.error}</p>
              </div>
            )}
          </div>
        </section>

        {/* 3. 悬浮 AI */}
        <section className={`${cardClass} p-5 flex flex-col justify-between space-y-4`}>
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${isLight ? 'bg-violet-50 text-violet-700 border border-violet-200' : 'bg-violet-500/15 text-violet-300 border border-violet-400/25'}`}>
                  <Waves className="h-4 w-4" />
                </div>
                <div>
                  <h3 className={`text-sm font-semibold ${headingClass}`}>
                    {L('3. 悬浮 AI（实时伴侣）', '3. Floating Companion AI')}
                  </h3>
                  <p className={`text-[11px] ${mutedClass}`}>
                    {L('全双工原生语音 · 情绪感知 · 主动陪伴', 'Full-duplex voice · Emotional resonance')}
                  </p>
                </div>
              </div>
              {renderStatusBadge(stats.floating)}
            </div>

            <div className={`${subCardClass} p-3 space-y-1.5 text-xs`}>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('实时语音引擎', 'Live Audio Model')}</span>
                <span className={`font-mono font-semibold ${headingClass}`}>{config.floating.liveVoiceModel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('文本伴侣引擎', 'Text Turn Model')}</span>
                <span className={`font-mono ${subTextClass}`}>{stats.floating.lastModel || config.floating.textModel}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className={mutedClass}>{L('调用统计 / 延迟', 'Calls / Latency')}</span>
                <span className={`font-mono tabular-nums ${subTextClass}`}>
                  {stats.floating.totalCalls} {L('次', 'calls')} · {stats.floating.avgLatencyMs || 0}ms
                </span>
              </div>
            </div>

            <div className="space-y-2.5">
              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('原生实时语音模型 (WebSocket Live)', 'Real-Time Live Audio Model')}</span>
                <select
                  value={config.floating.liveVoiceModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      floating: { ...config.floating, liveVoiceModel: e.target.value },
                    })
                  }
                  className={selectClass}
                >
                  {options.liveModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className={`text-[11px] font-medium ${subTextClass}`}>{L('悬浮伴侣对话推理模型', 'Companion Turn Model')}</span>
                <select
                  value={config.floating.textModel}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      floating: {
                        ...config.floating,
                        textModel: e.target.value,
                        textProvider: e.target.value === 'one-ai-router' ? 'one-ai-router' : 'auto',
                      },
                    })
                  }
                  className={selectClass}
                >
                  {options.textModels.map((m) => (
                    <option key={m.id} value={m.id}>{m.label}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('默认伴侣声线', 'Companion Voice')}</span>
                  <select
                    value={config.floating.voiceName}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        floating: { ...config.floating, voiceName: e.target.value },
                      })
                    }
                    className={selectClass}
                  >
                    {options.voices.map((v) => (
                      <option key={v.id} value={v.id}>{v.id}</option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1">
                  <span className={`text-[11px] font-medium ${subTextClass}`}>{L('情绪共鸣强度', 'Emotion Mirroring')}</span>
                  <select
                    value={config.floating.emotionMirroring}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        floating: { ...config.floating, emotionMirroring: e.target.value as 'high' | 'balanced' | 'calm' },
                      })
                    }
                    className={selectClass}
                  >
                    <option value="high">{L('高共鸣（真情丰沛）', 'High Resonance')}</option>
                    <option value="balanced">{L('均衡自然', 'Balanced')}</option>
                    <option value="calm">{L('沉稳克制', 'Calm')}</option>
                  </select>
                </label>
              </div>
            </div>
          </div>

          <div className="space-y-2 pt-2">
            <button
              type="button"
              disabled={testingId === 'floating'}
              onClick={() => void handleTestModule('floating')}
              className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border text-xs font-medium cursor-pointer transition disabled:opacity-50 ${
                isLight
                  ? 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  : 'border-slate-700 bg-slate-800/80 text-slate-100 hover:bg-slate-800'
              }`}
            >
              {testingId === 'floating' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              <span>{L('实测悬浮 AI', 'Test Floating AI')}</span>
            </button>
            {testResults.floating && (
              <div className={`rounded-lg border p-2.5 text-[11px] ${testResults.floating.ok ? (isLight ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200') : (isLight ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-rose-500/30 bg-rose-500/10 text-rose-200')}`}>
                <div className="flex items-center justify-between font-mono text-[10px] opacity-80 mb-1">
                  <span>{testResults.floating.model || 'Error'}</span>
                  <span>{testResults.floating.latencyMs}ms</span>
                </div>
                <p className="leading-relaxed">{testResults.floating.text || testResults.floating.error}</p>
              </div>
            )}
          </div>
        </section>
      </div>

      {/* 4. Global Expressive Human Voice Engine */}
      <section className={`${cardClass} p-5 space-y-4`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className={`flex h-9 w-9 items-center justify-center rounded-lg ${isLight ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/25'}`}>
              <Volume2 className="h-4 w-4" />
            </div>
            <div>
              <h3 className={`text-sm font-semibold ${headingClass}`}>
                {L('全域真情实感语音引擎（语言中心 · 图书馆 · 悬浮 AI 统一发声）', 'Global Expressive Human Voice Engine')}
              </h3>
              <p className={`text-[11px] ${mutedClass}`}>
                {L(
                  '已全面取代浏览器机械合成声：语言中心所有发音/跟读、图书馆朗读与悬浮 AI 均由 Gemini 3.8 Expressive TTS 驱动，具备真实人类情感与呼吸起伏。',
                  'Replaces robotic browser TTS across Language Center, Library Reader, and Companion with authentic Gemini 3.8 Expressive TTS.'
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className={`text-xs font-mono tabular-nums ${mutedClass}`}>
              {L('累计发声', 'Syntheses')}: {stats.voice.totalCalls} · {stats.voice.avgLatencyMs || 0}ms
            </span>
            {renderStatusBadge(stats.voice)}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block space-y-1">
            <span className={`text-[11px] font-medium ${subTextClass}`}>{L('情感发声主引擎', 'Primary Expressive TTS Model')}</span>
            <select
              value={config.voice.primaryTtsModel}
              onChange={(e) =>
                setConfig({
                  ...config,
                  voice: {
                    ...config.voice,
                    primaryTtsModel: e.target.value as 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts',
                  },
                })
              }
              className={selectClass}
            >
              {options.ttsModels.map((m) => (
                <option key={m.id} value={m.id}>{m.label}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className={`text-[11px] font-medium ${subTextClass}`}>{L('全局默认人声声线', 'Global Default Voice')}</span>
            <select
              value={config.voice.defaultVoice}
              onChange={(e) =>
                setConfig({
                  ...config,
                  voice: { ...config.voice, defaultVoice: e.target.value },
                })
              }
              className={selectClass}
            >
              {options.voices.map((v) => (
                <option key={v.id} value={v.id}>{isZh ? v.labelZh : v.labelEn}</option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className={`text-[11px] font-medium ${subTextClass}`}>{L('默认真情实感风格', 'Default Emotional Style')}</span>
            <select
              value={config.voice.defaultEmotion}
              onChange={(e) =>
                setConfig({
                  ...config,
                  voice: { ...config.voice, defaultEmotion: e.target.value },
                })
              }
              className={selectClass}
            >
              {options.emotions.map((em) => (
                <option key={em.id} value={em.id}>{isZh ? em.labelZh : em.labelEn}</option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            type="text"
            value={previewText}
            onChange={(e) => setPreviewText(e.target.value)}
            maxLength={200}
            placeholder={L('输入任意中/英/阿语台词试听情感人声…', 'Enter sample sentence to audition expressive voice…')}
            className={`h-9 flex-1 rounded-lg border px-3 text-xs outline-none ${
              isLight
                ? 'border-slate-300 bg-white text-slate-900 focus:border-amber-500'
                : 'border-slate-700 bg-slate-950 text-slate-100 focus:border-amber-400'
            }`}
          />
          <button
            type="button"
            disabled={testingId === 'voice' || !previewText.trim()}
            onClick={() =>
              void handleTestModule('voice', {
                targetModule: 'floating',
                voiceName: config.voice.defaultVoice,
                emotion: config.voice.defaultEmotion,
                text: previewText.trim(),
              })
            }
            className={`inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-4 text-xs font-semibold cursor-pointer transition disabled:opacity-50 ${
              isLight
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {testingId === 'voice' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Volume2 className="h-3.5 w-3.5" />}
            <span>{L('立即试听真情发声', 'Audition Expressive Voice')}</span>
          </button>
        </div>

        {testResults.voice && (
          <div className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${testResults.voice.ok ? (isLight ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200') : (isLight ? 'border-rose-200 bg-rose-50 text-rose-800' : 'border-rose-500/30 bg-rose-500/10 text-rose-200')}`}>
            {testResults.voice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <AlertCircle className="h-4 w-4 shrink-0" />}
            <span>
              {testResults.voice.text || testResults.voice.error}
              {testResults.voice.model ? ` · ${testResults.voice.model} (${testResults.voice.latencyMs}ms)` : ''}
            </span>
          </div>
        )}
      </section>
    </div>
  );
};
