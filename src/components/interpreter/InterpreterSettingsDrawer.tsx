import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  FileUp,
  FlipVertical2,
  Headphones,
  Keyboard,
  Loader2,
  Mic,
  Monitor,
  Moon,
  Plus,
  QrCode,
  Sparkles,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioControlState,
  EngineRolloutMode,
  InterpreterAudioSource,
  InterpreterGlossaryEntry,
  InterpreterMode,
  InterpreterTone,
} from '../../services/interpreter/types';
import type { InterpreterScenePreset } from '../../services/interpreter/scenePresets';
import { supportsSystemAudioCapture } from '../../services/interpreter/audioEngine';

interface RealAudioEvalResponse {
  ok?: boolean;
  error?: string;
  report?: {
    datasetKind: 'real_audio_recording';
    realAudioVerified: boolean;
    honestDisclosure: string;
    quality: {
      avgWer: number;
      avgCer: number;
      avgTranslationAccuracy: number;
      avgTerminologyAccuracy: number;
    };
    latencies: {
      firstSourceMs: { mean: number };
      finalResultMs: { mean: number };
    };
    scenarios?: Array<{ notes: string[] }>;
  };
  recognizedText?: string;
  translatedText?: string;
  provider?: string;
}

interface InterpreterSettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  theme: 'light' | 'dark';
  onToggleTheme?: () => void;
  mode: InterpreterMode;
  onSelectMode: (mode: InterpreterMode) => void;
  audioSource: InterpreterAudioSource;
  onSelectAudioSource: (source: InterpreterAudioSource) => void;
  activeSpeakerDir: 'AUTO' | 'A' | 'B';
  onSwitchDirection: (dir: 'AUTO' | 'A' | 'B') => void;
  myLanguageLabel: string;
  otherLanguageLabel: string;
  audioControls: AudioControlState;
  onUpdateAudioControls: (patch: Partial<AudioControlState>) => void;
  inputDevices: MediaDeviceInfo[];
  recordEnabled: boolean;
  onToggleRecordEnabled: (enabled: boolean) => void;
  showQuickInput: boolean;
  onToggleQuickInput: (show: boolean) => void;
  translationTone: InterpreterTone;
  onChangeTone: (tone: InterpreterTone) => void;
  customGlossary: InterpreterGlossaryEntry[];
  onAddGlossary: (source: string, target: string) => void;
  onRemoveGlossary: (index: number) => void;
  onOpenQrShare: () => void;
  creatingQrShare: boolean;
  onOpenSplitView: () => void;
  contextSummary?: string;
  onChangeContextSummary?: (summary: string) => void;
  onExtractGlossaryFromMaterial?: (text: string, filename?: string) => Promise<void>;
  extractingGlossary?: boolean;
  scenePresets?: InterpreterScenePreset[];
  activeScenePresetId?: string;
  onApplyScenePreset?: (preset: InterpreterScenePreset) => void;
  earbudMode?: boolean;
  onToggleEarbudMode?: (enabled: boolean) => void;
  classroomTopic?: string;
  onChangeClassroomTopic?: (topic: string) => void;
  engineMode?: EngineRolloutMode;
  onChangeEngineMode?: (mode: EngineRolloutMode) => void;
}

const ToggleSwitch: React.FC<{ checked: boolean; onChange: (next: boolean) => void; label: string }> = ({
  checked,
  onChange,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors cursor-pointer ${
      checked ? 'bg-[#2563EB]' : 'bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)]'
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm transition-transform ${
        checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
      }`}
    />
  </button>
);

export const InterpreterSettingsDrawer: React.FC<InterpreterSettingsDrawerProps> = ({
  open,
  onClose,
  theme,
  onToggleTheme,
  mode,
  onSelectMode,
  audioSource,
  onSelectAudioSource,
  activeSpeakerDir,
  onSwitchDirection,
  myLanguageLabel,
  otherLanguageLabel,
  audioControls,
  onUpdateAudioControls,
  inputDevices,
  recordEnabled,
  onToggleRecordEnabled,
  showQuickInput,
  onToggleQuickInput,
  translationTone,
  onChangeTone,
  customGlossary,
  onAddGlossary,
  onRemoveGlossary,
  onOpenQrShare,
  creatingQrShare,
  onOpenSplitView,
  contextSummary = '',
  onChangeContextSummary,
  onExtractGlossaryFromMaterial,
  extractingGlossary = false,
  scenePresets = [],
  activeScenePresetId,
  onApplyScenePreset,
  earbudMode = false,
  onToggleEarbudMode,
  classroomTopic = '',
  onChangeClassroomTopic,
  engineMode = 'shadow',
  onChangeEngineMode,
}) => {
  const [glossarySrc, setGlossarySrc] = useState('');
  const [glossaryTgt, setGlossaryTgt] = useState('');
  const [materialText, setMaterialText] = useState('');
  const [materialFilename, setMaterialFilename] = useState('');
  const [evalDirection, setEvalDirection] = useState<string>('ar-JO->zh');
  const [evalReferenceSource, setEvalReferenceSource] = useState('');
  const [evalReferenceTarget, setEvalReferenceTarget] = useState('');
  const [evalAudioFile, setEvalAudioFile] = useState<File | null>(null);
  const [evalRunning, setEvalRunning] = useState(false);
  const [evalResult, setEvalResult] = useState<RealAudioEvalResponse | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const evalFileInputRef = useRef<HTMLInputElement | null>(null);
  const canSystemAudio = supportsSystemAudioCapture();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const submitGlossary = (e: React.FormEvent) => {
    e.preventDefault();
    if (!glossarySrc.trim() || !glossaryTgt.trim()) return;
    onAddGlossary(glossarySrc.trim(), glossaryTgt.trim());
    setGlossarySrc('');
    setGlossaryTgt('');
  };

  const handleMaterialFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMaterialFilename(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (text.trim()) setMaterialText(text.slice(0, 12000));
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleExtractMaterial = async () => {
    if (!onExtractGlossaryFromMaterial || !materialText.trim() || extractingGlossary) return;
    await onExtractGlossaryFromMaterial(materialText.trim(), materialFilename || undefined);
    setMaterialText('');
    setMaterialFilename('');
  };

  const handleRunRealAudioEval = async () => {
    if (!evalAudioFile || evalRunning) return;
    if (evalAudioFile.size > 15 * 1024 * 1024) {
      setEvalResult({ ok: false, error: '录音文件超过 15MB 上限，请截取单段课堂录音（WAV 16kHz PCM16）。' });
      return;
    }
    setEvalRunning(true);
    setEvalResult(null);
    try {
      const arrayBuf = await evalAudioFile.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      const audioBase64 = btoa(binary);
      const res = await fetch('/api/interpreter/v3/evaluate-audio', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          filename: evalAudioFile.name,
          direction: evalDirection,
          audioBase64,
          referenceSourceText: evalReferenceSource.trim(),
          referenceTargetText: evalReferenceTarget.trim(),
          classroomTopic,
          glossary: customGlossary,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as RealAudioEvalResponse;
      if (!res.ok) {
        setEvalResult({ ok: false, error: data?.error || `评测失败 (${res.status})` });
      } else {
        setEvalResult(data);
      }
    } catch {
      setEvalResult({ ok: false, error: '网络异常，无法连接真实录音评测接口。' });
    } finally {
      setEvalRunning(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-[var(--i2-border)] bg-[var(--i2-bg)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[var(--i2-border)] px-5">
          <h2 className="text-sm font-semibold text-[var(--i2-text)]">同传设置与工具</h2>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--i2-text-secondary)] hover:bg-[var(--i2-surface)] hover:text-[var(--i2-text)] cursor-pointer"
            aria-label="关闭设置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5 text-sm">
          {/* 1. Audio Capture & Recording */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-tertiary)]">
              拾音与录音
            </h3>

            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-1">
              <button
                type="button"
                onClick={() => onSelectAudioSource('mic')}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition cursor-pointer ${
                  audioSource === 'mic'
                    ? 'bg-[var(--i2-bg)] text-[var(--i2-text)] shadow-xs'
                    : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
                <span>麦克风拾音</span>
              </button>
              <button
                type="button"
                disabled={!canSystemAudio}
                onClick={() => onSelectAudioSource('system')}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition cursor-pointer disabled:opacity-40 ${
                  audioSource === 'system'
                    ? 'bg-[var(--i2-bg)] text-[var(--i2-text)] shadow-xs'
                    : 'text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                }`}
              >
                <Monitor className="h-3.5 w-3.5" />
                <span>系统音频</span>
              </button>
            </div>

            {inputDevices.length > 0 && audioSource === 'mic' && (
              <label className="block space-y-1.5">
                <span className="text-xs text-[var(--i2-text-secondary)]">麦克风设备</span>
                <select
                  value={audioControls.inputDeviceId || ''}
                  onChange={(e) => onUpdateAudioControls({ inputDeviceId: e.target.value })}
                  className="h-9 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="">系统默认麦克风</option>
                  {inputDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `麦克风 ${idx + 1}`}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="space-y-1.5">
              <span className="text-xs text-[var(--i2-text-secondary)]">同传方向</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'AUTO', label: '双向自动' },
                    { id: 'A', label: `仅${myLanguageLabel}` },
                    { id: 'B', label: `仅${otherLanguageLabel}` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSwitchDirection(item.id)}
                    className={`truncate rounded-lg border px-2 py-1.5 text-xs font-medium transition cursor-pointer ${
                      activeSpeakerDir === item.id
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between py-1">
              <div>
                <div className="text-[13px] font-medium text-[var(--i2-text)]">同步保存录音</div>
                <div className="text-[11px] text-[var(--i2-text-tertiary)]">
                  结束后自动归档音频，点击任意字幕可回听原声
                </div>
              </div>
              <ToggleSwitch checked={recordEnabled} onChange={onToggleRecordEnabled} label="同步保存录音" />
            </div>

            <div className="flex items-center justify-between py-1">
              <div className="flex items-center gap-2">
                <Keyboard className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                <div>
                  <div className="text-[13px] font-medium text-[var(--i2-text)]">底部文字输入框</div>
                  <div className="text-[11px] text-[var(--i2-text-tertiary)]">不方便说话时直接打字翻译与朗读</div>
                </div>
              </div>
              <ToggleSwitch checked={showQuickInput} onChange={onToggleQuickInput} label="底部文字输入框" />
            </div>
          </section>

          <hr className="border-[var(--i2-border)]" />

          {/* 2. Voice Playback & AI Earbud Mode */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-tertiary)]">
              译文语音播报
            </h3>

            <div className="flex items-center justify-between py-1">
              <div className="flex items-center gap-2">
                {audioControls.muted || !audioControls.autoPlay ? (
                  <VolumeX className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[#2563EB]" />
                )}
                <span className="text-[13px] font-medium text-[var(--i2-text)]">自动朗读译文</span>
              </div>
              <ToggleSwitch
                checked={audioControls.autoPlay && !audioControls.muted}
                onChange={(next) => onUpdateAudioControls({ autoPlay: next, muted: !next })}
                label="自动朗读译文"
              />
            </div>

            {onToggleEarbudMode && (
              <div className="flex items-center justify-between py-1">
                <div className="flex items-center gap-2">
                  <Headphones className={`h-3.5 w-3.5 ${earbudMode ? 'text-[#2563EB]' : 'text-[var(--i2-text-tertiary)]'}`} />
                  <div>
                    <div className="text-[13px] font-medium text-[var(--i2-text)]">AI 同传耳机模式</div>
                    <div className="text-[11px] text-[var(--i2-text-tertiary)]">
                      持续拾音不打断说话，译文大字聚焦并随播入耳
                    </div>
                  </div>
                </div>
                <ToggleSwitch checked={earbudMode} onChange={onToggleEarbudMode} label="AI 同传耳机模式" />
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--i2-text-secondary)]">
                <span>播报音量</span>
                <span className="font-mono tabular-nums">{Math.round(audioControls.translatedVolume * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={audioControls.translatedVolume}
                onChange={(e) => onUpdateAudioControls({ translatedVolume: Number(e.target.value) })}
                className="w-full accent-[#2563EB]"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[var(--i2-text-secondary)]">
                <span>播报语速</span>
                <span className="font-mono tabular-nums">{(audioControls.playbackRate || 1).toFixed(2)}x</span>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0.85, 1.0, 1.1, 1.25].map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => onUpdateAudioControls({ playbackRate: rate })}
                    className={`rounded-lg border py-1 font-mono text-xs transition cursor-pointer ${
                      Math.abs((audioControls.playbackRate || 1) - rate) < 0.02
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)]'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>
            </div>
          </section>

          <hr className="border-[var(--i2-border)]" />

          {/* 3. Scene, Tone, Material Preload & Glossary */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-tertiary)]">
              场景与专业术语
            </h3>

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'classroom', label: '课程听讲' },
                  { id: 'meeting', label: '商务会议' },
                  { id: 'face_to_face', label: '日常对话' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectMode(item.id)}
                  className={`rounded-lg border py-1.5 text-xs font-medium transition cursor-pointer ${
                    mode === item.id
                      ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {scenePresets.length > 0 && onApplyScenePreset && (
              <div className="space-y-1.5">
                <span className="text-xs text-[var(--i2-text-secondary)]">行业场景预设（自动载入高频术语）</span>
                <div className="flex flex-wrap gap-1.5">
                  {scenePresets.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyScenePreset(preset)}
                      className={`rounded-md border px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                        activeScenePresetId === preset.id
                          ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                          : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {preset.zh}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <span className="text-xs text-[var(--i2-text-secondary)]">译文风格</span>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'natural', label: '自然准确' },
                    { id: 'formal', label: '正式书面' },
                    { id: 'casual', label: '轻松口语' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onChangeTone(item.id)}
                    className={`rounded-lg border py-1.5 text-xs font-medium transition cursor-pointer ${
                      translationTone === item.id
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {onChangeClassroomTopic && (
              <label className="block space-y-1.5">
                <span className="text-xs text-[var(--i2-text-secondary)]">当前课堂 / 讲座主题（有界上下文锚点）</span>
                <input
                  type="text"
                  maxLength={200}
                  value={classroomTopic}
                  onChange={(e) => onChangeClassroomTopic(e.target.value)}
                  placeholder="例如：约旦大学 · 现代阿拉伯文学史 / 伊斯兰法概论"
                  className="h-9 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
                />
              </label>
            )}

            {onChangeEngineMode && (
              <div className="space-y-1.5">
                <span className="text-xs text-[var(--i2-text-secondary)]">实时翻译引擎模式（可随时无缝回退）</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'legacy', label: '稳定主路' },
                      { id: 'shadow', label: 'Shadow 对照' },
                      { id: 'v3', label: '新一代 V3' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onChangeEngineMode(item.id)}
                      className={`rounded-lg border py-1.5 text-xs font-medium transition cursor-pointer ${
                        engineMode === item.id
                          ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                          : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--i2-text-tertiary)]">
                  {engineMode === 'legacy'
                    ? '仅运行现有生产引擎，零额外开销。'
                    : engineMode === 'shadow'
                      ? '界面继续输出稳定主路，后台并行对照 V3 延迟、防抖与术语命中。'
                      : '启用 V3 三态字幕（草稿→稳定→终稿）、约旦/黎凡特阿语专项精修与自适应防堆积缓冲。'}
                </p>
              </div>
            )}

            {/* Material Context & Glossary Pre-Loader */}
            {onExtractGlossaryFromMaterial && (
              <div className="space-y-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-[var(--i2-text)]">课件 / 议程术语预加载</div>
                    <div className="text-[11px] text-[var(--i2-text-tertiary)]">
                      粘贴或上传提纲，实时注入语境与专有词库
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.csv,.json"
                    onChange={handleMaterialFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                  >
                    <FileUp className="h-3 w-3" />
                    <span>导入文本</span>
                  </button>
                </div>

                <textarea
                  rows={3}
                  value={materialText}
                  onChange={(e) => setMaterialText(e.target.value)}
                  placeholder="粘贴课件大纲、会议议程、专业名词或背景简介…"
                  className="w-full resize-none rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] p-2 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
                />

                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] text-[var(--i2-text-tertiary)]">
                    {materialFilename ? `已载入：${materialFilename}` : '支持自动提炼最多 24 组专业术语'}
                  </span>
                  <button
                    type="button"
                    disabled={!materialText.trim() || extractingGlossary}
                    onClick={() => void handleExtractMaterial()}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md bg-[#2563EB] px-2.5 text-[11px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
                  >
                    {extractingGlossary ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    <span>{extractingGlossary ? '提取中…' : 'AI 提取语境与术语'}</span>
                  </button>
                </div>

                {contextSummary && (
                  <div className="rounded-md border border-[#2563EB]/25 bg-[#2563EB]/[0.04] p-2 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#2563EB]">当前已注入领域语境</span>
                      {onChangeContextSummary && (
                        <button
                          type="button"
                          onClick={() => onChangeContextSummary('')}
                          className="text-[var(--i2-text-tertiary)] hover:text-red-500 cursor-pointer"
                        >
                          清除
                        </button>
                      )}
                    </div>
                    <p className="mt-1 leading-relaxed text-[var(--i2-text-secondary)]">{contextSummary}</p>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-xs text-[var(--i2-text-secondary)]">自定义阿拉伯语 / 专业术语表（优先按此译法）</span>
                <span className="font-mono text-[11px] tabular-nums text-[var(--i2-text-tertiary)]">
                  {customGlossary.length}/48
                </span>
              </div>
              <form onSubmit={submitGlossary} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={glossarySrc}
                  onChange={(e) => setGlossarySrc(e.target.value)}
                  placeholder="原词（如 الجامعة الأردنية）"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
                />
                <input
                  type="text"
                  value={glossaryTgt}
                  onChange={(e) => setGlossaryTgt(e.target.value)}
                  placeholder="固定译法（如 约旦大学）"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!glossarySrc.trim() || !glossaryTgt.trim()}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2563EB] text-white disabled:opacity-40 cursor-pointer"
                  aria-label="添加术语"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
              {customGlossary.length > 0 && (
                <div className="max-h-44 space-y-1 overflow-y-auto pr-0.5">
                  {customGlossary.map((g, idx) => (
                    <div
                      key={`${g.source}_${idx}`}
                      className="flex items-center justify-between rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate text-[var(--i2-text)]">
                        {g.source} <span className="mx-1 text-[var(--i2-text-tertiary)]">→</span> {g.target}
                      </span>
                      <button
                        type="button"
                        onClick={() => onRemoveGlossary(idx)}
                        className="ml-2 text-[var(--i2-text-tertiary)] hover:text-red-500 cursor-pointer"
                        aria-label="删除术语"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Real-Audio Recording Verification Harness (Strictly Separated from Synthetic Benchmarks) */}
            <div className="space-y-2 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-medium text-[var(--i2-text)]">真实课堂录音质量评测</div>
                  <div className="text-[11px] text-[var(--i2-text-tertiary)]">
                    上传 16kHz WAV 课堂录音，输出独立于模拟测试的真实 WER / CER 与术语准确率
                  </div>
                </div>
                <input
                  ref={evalFileInputRef}
                  type="file"
                  accept=".wav,audio/wav"
                  onChange={(e) => {
                    setEvalAudioFile(e.target.files?.[0] || null);
                    setEvalResult(null);
                    e.target.value = '';
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => evalFileInputRef.current?.click()}
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] font-medium text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)] cursor-pointer"
                >
                  <FileUp className="h-3 w-3" />
                  <span>选 WAV</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={evalDirection}
                  onChange={(e) => setEvalDirection(e.target.value)}
                  className="h-8 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] text-[var(--i2-text)] focus:border-[#2563EB] focus:outline-none"
                >
                  <option value="ar-JO->zh">约旦阿语 → 中文</option>
                  <option value="ar-LEV->zh">黎凡特阿语 → 中文</option>
                  <option value="ar-MSA->zh">标准阿语 → 中文</option>
                  <option value="ar->zh">阿拉伯语 → 中文</option>
                  <option value="zh->ar">中文 → 阿拉伯语</option>
                  <option value="en->zh">英语 → 中文</option>
                  <option value="en->ar">英语 → 阿拉伯语</option>
                  <option value="mixed">多语混合</option>
                </select>
                <div className="flex items-center truncate rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] px-2 text-[11px] text-[var(--i2-text-tertiary)]">
                  {evalAudioFile ? evalAudioFile.name : '未选择录音（≤15MB）'}
                </div>
              </div>

              <textarea
                rows={2}
                value={evalReferenceSource}
                onChange={(e) => setEvalReferenceSource(e.target.value)}
                placeholder="可选：标准原文转写（用于计算真实 WER / CER）"
                className="w-full resize-none rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] p-2 text-[11px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
              />
              <textarea
                rows={2}
                value={evalReferenceTarget}
                onChange={(e) => setEvalReferenceTarget(e.target.value)}
                placeholder="可选：参考译文（用于计算译文匹配与术语准确率）"
                className="w-full resize-none rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] p-2 text-[11px] text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[#2563EB] focus:outline-none"
              />

              <button
                type="button"
                disabled={!evalAudioFile || evalRunning}
                onClick={() => void handleRunRealAudioEval()}
                className="inline-flex h-7 w-full items-center justify-center gap-1.5 rounded-md bg-[#2563EB] px-3 text-[11px] font-medium text-white hover:bg-[#1D4ED8] disabled:opacity-45 cursor-pointer"
              >
                {evalRunning && <Loader2 className="h-3 w-3 animate-spin" />}
                <span>{evalRunning ? '正在评测真实录音…' : '运行真实录音评测'}</span>
              </button>

              {evalResult && (
                <div className="space-y-1 rounded-md border border-[var(--i2-border)] bg-[var(--i2-bg)] p-2 text-[11px]">
                  {evalResult.error ? (
                    <p className="text-amber-600 dark:text-amber-400">{evalResult.error}</p>
                  ) : (
                    <>
                      <div className="font-mono text-[10.5px] text-[var(--i2-text-secondary)]">
                        [真实录音评测 · real_audio_recording] · {evalResult.provider || 'ASR'}
                      </div>
                      {evalResult.report && (
                        <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums text-[var(--i2-text)]">
                          <span>WER: {(evalResult.report.quality.avgWer * 100).toFixed(1)}%</span>
                          <span>CER: {(evalResult.report.quality.avgCer * 100).toFixed(1)}%</span>
                          <span>术语命中: {(evalResult.report.quality.avgTerminologyAccuracy * 100).toFixed(1)}%</span>
                          <span>延迟: {evalResult.report.latencies.finalResultMs.mean} ms</span>
                        </div>
                      )}
                      {evalResult.recognizedText && (
                        <p className="pt-1 text-[var(--i2-text-secondary)] break-words">
                          识别：{evalResult.recognizedText}
                        </p>
                      )}
                      {evalResult.translatedText && (
                        <p className="text-[var(--i2-text)] break-words">
                          译文：{evalResult.translatedText}
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </section>

          <hr className="border-[var(--i2-border)]" />

          {/* 4. Collaboration & Display */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-tertiary)]">
              协作与显示
            </h3>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSplitView();
              }}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2.5 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FlipVertical2 className="h-3.5 w-3.5 text-[var(--i2-text-secondary)]" />
                <span>面对面 180° 双人分屏</span>
              </span>
              <span className="text-[11px] text-[var(--i2-text-tertiary)]">打开</span>
            </button>

            <button
              type="button"
              disabled={creatingQrShare}
              onClick={() => {
                onClose();
                onOpenQrShare();
              }}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2.5 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)] disabled:opacity-50 cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <QrCode className="h-3.5 w-3.5 text-[var(--i2-text-secondary)]" />
                <span>跨设备扫码双向互译 / 多人广播</span>
              </span>
              <span className="text-[11px] text-[var(--i2-text-tertiary)]">
                {creatingQrShare ? '生成中…' : '生成二维码'}
              </span>
            </button>

            {onToggleTheme && (
              <button
                type="button"
                onClick={onToggleTheme}
                className="flex w-full items-center justify-between rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-3 py-2.5 text-xs font-medium text-[var(--i2-text)] hover:border-[var(--i2-text-tertiary)] cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  {theme === 'dark' ? (
                    <Sun className="h-3.5 w-3.5 text-[var(--i2-text-secondary)]" />
                  ) : (
                    <Moon className="h-3.5 w-3.5 text-[var(--i2-text-secondary)]" />
                  )}
                  <span>外观主题</span>
                </span>
                <span className="inline-flex items-center gap-1 text-[11px] text-[var(--i2-text-tertiary)]">
                  <Check className="h-3 w-3" />
                  {theme === 'dark' ? '深色模式' : '浅色模式'}
                </span>
              </button>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};

export default InterpreterSettingsDrawer;
