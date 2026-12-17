import React, { useEffect, useState } from 'react';
import {
  Check,
  FlipVertical2,
  Keyboard,
  Mic,
  Monitor,
  Moon,
  Plus,
  QrCode,
  Sun,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  AudioControlState,
  InterpreterAudioSource,
  InterpreterGlossaryEntry,
  InterpreterMode,
  InterpreterTone,
} from '../../services/interpreter/types';
import { supportsSystemAudioCapture } from '../../services/interpreter/audioEngine';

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
      checked ? 'bg-[var(--ae-accent)]' : 'bg-[var(--i2-fill-secondary)] border border-[var(--i2-border)]'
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
}) => {
  const [glossarySrc, setGlossarySrc] = useState('');
  const [glossaryTgt, setGlossaryTgt] = useState('');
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
                  className="h-9 w-full rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] focus:border-[var(--ae-accent)] focus:outline-none"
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
                        ? 'border-[var(--ae-accent)] bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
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

          {/* 2. Voice Playback */}
          <section className="space-y-3">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--i2-text-tertiary)]">
              译文语音播报
            </h3>

            <div className="flex items-center justify-between py-1">
              <div className="flex items-center gap-2">
                {audioControls.muted || !audioControls.autoPlay ? (
                  <VolumeX className="h-3.5 w-3.5 text-[var(--i2-text-tertiary)]" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5 text-[var(--ae-accent)]" />
                )}
                <span className="text-[13px] font-medium text-[var(--i2-text)]">自动朗读译文</span>
              </div>
              <ToggleSwitch
                checked={audioControls.autoPlay && !audioControls.muted}
                onChange={(next) => onUpdateAudioControls({ autoPlay: next, muted: !next })}
                label="自动朗读译文"
              />
            </div>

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
                className="w-full accent-[var(--ae-accent)]"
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
                        ? 'border-[var(--ae-accent)] bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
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

          {/* 3. Scene, Tone & Glossary */}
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
                      ? 'border-[var(--ae-accent)] bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
                      : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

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
                        ? 'border-[var(--ae-accent)] bg-[var(--ae-accent)]/10 text-[var(--ae-accent)]'
                        : 'border-[var(--i2-border)] bg-[var(--i2-surface)] text-[var(--i2-text-secondary)] hover:text-[var(--i2-text)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <span className="text-xs text-[var(--i2-text-secondary)]">自定义术语表（优先按此译法）</span>
              <form onSubmit={submitGlossary} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={glossarySrc}
                  onChange={(e) => setGlossarySrc(e.target.value)}
                  placeholder="原词"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--ae-accent)] focus:outline-none"
                />
                <input
                  type="text"
                  value={glossaryTgt}
                  onChange={(e) => setGlossaryTgt(e.target.value)}
                  placeholder="固定译法"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface)] px-2.5 text-xs text-[var(--i2-text)] placeholder:text-[var(--i2-text-tertiary)] focus:border-[var(--ae-accent)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!glossarySrc.trim() || !glossaryTgt.trim()}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--ae-accent)] text-white disabled:opacity-40 cursor-pointer"
                  aria-label="添加术语"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
              {customGlossary.length > 0 && (
                <div className="space-y-1">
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
                <span>跨设备扫码同步看字幕</span>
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
