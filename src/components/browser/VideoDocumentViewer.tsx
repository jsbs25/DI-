import React, { useRef, useState } from 'react';
import { ExternalLink, Film, Info } from 'lucide-react';
import { Language } from '../../types/index.ts';
import { toEmbedVideoUrl } from './videoDocumentUrl.ts';

interface VideoDocumentViewerProps {
  sourceUrl: string;
  title: string;
  lang: Language;
}

const PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];

export const VideoDocumentViewer: React.FC<VideoDocumentViewerProps> = ({ sourceUrl, title, lang }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [error, setError] = useState(false);
  const isChinese = lang === 'zh';
  const embedUrl = toEmbedVideoUrl(sourceUrl);

  const handlePlaybackRate = (rate: number) => {
    setPlaybackRate(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  return (
    <section aria-label={isChinese ? '视频播放器' : 'Video player'} className="mx-auto w-full max-w-5xl i2-card p-4 sm:p-8">
      <header className="mb-5 flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--i2-border)] bg-[var(--i2-brand-soft)] text-[var(--i2-brand)]">
          <Film className="h-6 w-6" />
        </span>
        <div className="min-w-0">
          <p className="qh-label">JUPITER · VIDEO</p>
          <h1 className="mt-1 break-words qh-serif text-xl font-semibold text-[var(--i2-text)] sm:text-2xl">{title}</h1>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex max-w-full items-center gap-1.5 break-all text-xs text-[var(--i2-brand)] hover:text-[var(--i2-brand-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--i2-brand)]">
            {isChinese ? '原始来源' : 'Original source'}
            <ExternalLink className="h-3.5 w-3.5 shrink-0" />
          </a>
        </div>
      </header>

      {embedUrl ? (
        <>
          <div className="overflow-hidden rounded-2xl border border-[var(--i2-border)] bg-[var(--i2-gray-950)]">
            <iframe
              src={embedUrl}
              title={title}
              className="aspect-video w-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <p className="mt-3 flex items-start gap-1.5 text-[11px] leading-relaxed text-[var(--i2-text-tertiary)]">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--i2-text-tertiary)]" />
            <span>{isChinese ? '通过官方嵌入播放器播放；可用性、版权与地区限制由来源平台控制。若无法播放，请使用上方“原始来源”打开。' : 'Played via the official embed player; availability, copyright, and region restrictions are controlled by the source platform. If playback fails, open the original source above.'}</span>
          </p>
        </>
      ) : error ? (
        <div role="alert" className="rounded-2xl border border-[var(--i2-border-strong)] bg-[var(--i2-brand-soft)] p-6 text-sm text-[var(--i2-text)]">
          <p>{isChinese ? '无法从原始来源播放此视频。来源可能不可用、需要登录或拒绝访问。' : 'This video could not be played from its original source. The source may be unavailable, require login, or deny access.'}</p>
          <a href={sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex items-center gap-2 underline underline-offset-4">
            {isChinese ? '在来源网站打开' : 'Open at source'} <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      ) : (
        <>
          <video
            ref={videoRef}
            src={sourceUrl}
            controls
            playsInline
            preload="metadata"
            onError={() => setError(true)}
            aria-label={title}
            className="max-h-[75vh] w-full rounded-2xl bg-[var(--i2-gray-950)]"
          />
          <label className="mt-4 flex w-fit items-center gap-2 text-xs text-[var(--i2-text-tertiary)]">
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
        </>
      )}
    </section>
  );
};
