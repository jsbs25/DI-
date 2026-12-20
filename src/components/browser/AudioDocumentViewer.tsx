import React, { useRef, useState } from 'react';
import { ExternalLink, Music2 } from 'lucide-react';
import { Language } from '../../types/index.ts';

interface AudioDocumentViewerProps {
  sourceUrl: string;
  title: string;
  lang: Language;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const AudioDocumentViewer: React.FC<AudioDocumentViewerProps> = ({ sourceUrl, title, lang }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [duration, setDuration] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const isChinese = lang === 'zh';
  const durationLabel = duration === null || !Number.isFinite(duration)
    ? ''
    : `${Math.floor(duration / 60)}:${Math.floor(duration % 60).toString().padStart(2, '0')}`;

  const handlePlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (audioRef.current) audioRef.current.playbackRate = rate;
  };

  return (
    <section aria-label={isChinese ? '音频播放器' : 'Audio player'} className="mx-auto w-full max-w-4xl i2-card p-5 sm:p-10">
      <header className="mb-8 flex items-start gap-4 border-b border-[var(--i2-border)] pb-6">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]">
          <Music2 className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="qh-label">JUPITER · AUDIO</p>
          <h1 className="mt-1 break-words qh-serif text-xl font-semibold text-[var(--i2-text)] sm:text-2xl">{title}</h1>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex max-w-full items-center gap-1.5 break-all text-xs text-[var(--i2-brand)] hover:text-[var(--i2-brand-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]">
            {isChinese ? '原始来源 / 下载（遵循来源权限）' : 'Original source / download (subject to source permissions)'}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        </div>
      </header>

      {error ? (
        <div role="alert" className="rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-brand-soft)] p-6 text-sm text-[var(--i2-text)]">
          <p>{isChinese ? '无法从原始来源播放此音频。来源可能不可用或拒绝访问。' : 'This audio could not be played from its original source. The source may be unavailable or deny access.'}</p>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 underline underline-offset-4">
            {isChinese ? '在来源网站打开' : 'Open at source'} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      ) : (
        <div className="space-y-4 rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-surface-sunken)] p-4 sm:p-6">
          <audio
            ref={audioRef}
            src={sourceUrl}
            controls
            preload="metadata"
            className="w-full"
            aria-label={title}
            onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
            onError={() => setError(true)}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--i2-text-tertiary)]">
            <span>{durationLabel ? (isChinese ? `时长 ${durationLabel}` : `Duration ${durationLabel}`) : (isChinese ? '时长由来源提供' : 'Duration provided by source')}</span>
            <label className="flex items-center gap-2">
              <span>{isChinese ? '播放速度' : 'Playback speed'}</span>
              <select
                value={playbackRate}
                onChange={event => handlePlaybackRate(Number(event.target.value))}
                aria-label={isChinese ? '选择播放速度' : 'Select playback speed'}
                className="min-h-9 rounded-lg border border-[var(--i2-border)] bg-[var(--i2-surface-sunken)] px-2 text-[var(--i2-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]"
              >
                {PLAYBACK_RATES.map(rate => <option key={rate} value={rate}>{rate}×</option>)}
              </select>
            </label>
          </div>
        </div>
      )}
    </section>
  );
};
