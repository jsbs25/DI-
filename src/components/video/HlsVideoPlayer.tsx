import React, { useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { AlertTriangle, ExternalLink, Loader2, RefreshCw } from 'lucide-react';

interface HlsVideoPlayerProps {
  url: string;
  proxyUrl?: string;
  playKind: 'hls' | 'mp4' | 'iframe';
  title: string;
  poster?: string;
  isZh: boolean;
  onErrorFallback?: () => void;
}

export const HlsVideoPlayer: React.FC<HlsVideoPlayerProps> = ({
  url,
  proxyUrl,
  playKind,
  title,
  poster,
  isZh,
  onErrorFallback,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  // Use server proxy automatically for HTTP streams when page is HTTPS (avoids mixed-content blocking)
  const needsProxyFirst =
    Boolean(proxyUrl) &&
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    url.startsWith('http://');

  const [useProxy, setUseProxy] = useState(needsProxyFirst);
  const [loading, setLoading] = useState(playKind !== 'iframe');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retrySeq, setRetrySeq] = useState(0);

  useEffect(() => {
    setUseProxy(needsProxyFirst);
    setErrorMsg(null);
    setLoading(playKind !== 'iframe');
  }, [url, proxyUrl, playKind, needsProxyFirst]);

  const activeUrl = useProxy && proxyUrl ? proxyUrl : url;

  useEffect(() => {
    if (playKind === 'iframe') return;
    const videoEl = videoRef.current;
    if (!videoEl || !activeUrl) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setLoading(true);
    setErrorMsg(null);

    let cancelled = false;
    let branchCleanup: (() => void) | undefined;

    const switchToProxyOrFail = (reason: string) => {
      if (!useProxy && proxyUrl) {
        setUseProxy(true);
        return;
      }
      setLoading(false);
      setErrorMsg(reason);
    };

    if (playKind === 'hls') {
      // hls.js 按需加载：只有真正播放 HLS 流时才下载，不进视频中心主包
      void (async () => {
        const { default: Hls } = await import('hls.js');
        if (cancelled) return;
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            maxBufferLength: 30,
            fragLoadingTimeOut: 15000,
            manifestLoadingTimeOut: 12000,
            levelLoadingTimeOut: 12000,
          });
          hlsRef.current = hls;
          hls.loadSource(activeUrl);
          hls.attachMedia(videoEl);

          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            setLoading(false);
            void videoEl.play().catch(() => {});
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              hls.recoverMediaError();
              return;
            }
            hls.destroy();
            hlsRef.current = null;
            switchToProxyOrFail(
              isZh
                ? '当前线路无法直接播放，可点击下方切换其他线路或片源。'
                : 'Unable to load this HLS stream. Try another line or source below.'
            );
          });
        } else if (videoEl.canPlayType('application/vnd.apple.mpegurl')) {
          videoEl.src = activeUrl;
          const onCanPlay = () => {
            setLoading(false);
            void videoEl.play().catch(() => {});
          };
          const onErr = () => {
            switchToProxyOrFail(
              isZh ? '视频流加载失败，请尝试切换线路。' : 'Stream failed to load. Try another line.'
            );
          };
          videoEl.addEventListener('canplay', onCanPlay, { once: true });
          videoEl.addEventListener('error', onErr, { once: true });
          branchCleanup = () => {
            videoEl.removeEventListener('canplay', onCanPlay);
            videoEl.removeEventListener('error', onErr);
          };
        } else {
          setLoading(false);
          setErrorMsg(isZh ? '当前浏览器不支持 HLS 播放。' : 'HLS playback is not supported in this browser.');
        }
      })();
    } else {
      // Direct MP4 / WebM
      videoEl.src = activeUrl;
      const onCanPlay = () => {
        setLoading(false);
        void videoEl.play().catch(() => {});
      };
      const onErr = () => {
        switchToProxyOrFail(
          isZh ? '视频加载失败，请尝试切换线路或外部打开。' : 'Video failed to load. Try another line.'
        );
      };
      videoEl.addEventListener('canplay', onCanPlay, { once: true });
      videoEl.addEventListener('error', onErr, { once: true });
      branchCleanup = () => {
        videoEl.removeEventListener('canplay', onCanPlay);
        videoEl.removeEventListener('error', onErr);
      };
    }

    return () => {
      cancelled = true;
      branchCleanup?.();
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [activeUrl, playKind, useProxy, proxyUrl, retrySeq, isZh]);

  if (playKind === 'iframe') {
    return (
      <iframe
        key={url}
        title={title}
        src={url}
        className="h-full w-full border-0 bg-black"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
        allowFullScreen
        referrerPolicy="no-referrer"
      />
    );
  }

  return (
    <div className="relative h-full w-full bg-black">
      <video
        ref={videoRef}
        controls
        playsInline
        poster={poster || undefined}
        className="h-full w-full object-contain"
      />

      {loading && !errorMsg && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/50 text-white">
          <Loader2 className="h-7 w-7 animate-spin" />
          <span className="text-xs text-white/85">
            {useProxy
              ? isZh
                ? '正在通过加速通道解析播放流…'
                : 'Loading stream via relay…'
              : isZh
                ? '正在加载视频流…'
                : 'Loading video stream…'}
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 p-6 text-center text-white">
          <AlertTriangle className="h-8 w-8 text-amber-400" />
          <p className="max-w-md text-sm text-white/90">{errorMsg}</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetrySeq((s) => s + 1)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-slate-900 hover:bg-slate-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              {isZh ? '重试播放' : 'Retry'}
            </button>
            {proxyUrl && !useProxy && (
              <button
                type="button"
                onClick={() => setUseProxy(true)}
                className="inline-flex items-center gap-1.5 rounded-full border border-white/30 bg-white/10 px-4 py-1.5 text-xs font-medium text-white hover:bg-white/20"
              >
                {isZh ? '切换中继通道' : 'Try Relay'}
              </button>
            )}
            {onErrorFallback && (
              <button
                type="button"
                onClick={onErrorFallback}
                className="inline-flex items-center gap-1.5 rounded-full border border-amber-300/40 bg-amber-500/20 px-4 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/30"
              >
                {isZh ? '切换下一个源' : 'Next Source'}
              </button>
            )}
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/25 px-3.5 py-1.5 text-xs text-white/85 hover:bg-white/10"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {isZh ? '新窗口打开' : 'Open URL'}
            </a>
          </div>
        </div>
      )}
    </div>
  );
};
