/**
 * ONE 独一智声 · 跨语种全双工通话舞台 — Sovereign Two-Way Call Interpretation Stage
 *
 * Designed specifically for live international voice/video calls:
 *  - Split Far-End (对方来声与译文) vs. Near-End (我方发言与外语播报) tracks so callers never tangle
 *  - One-click Remote Companion Call Room (QR code + shareable link via real server companionRoomHub)
 *  - System/Tab Audio Capture support (captures Zoom / Teams / WhatsApp Web call audio without bots)
 *  - Clean Call Controls + End & Synthesize Call Brief PDF
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  FileText,
  MonitorSpeaker,
  PhoneCall,
  QrCode,
  Volume2,
  X,
} from 'lucide-react';
import { QrCodeSvg } from '../QrCodeSvg.tsx';
import {
  findLangLabel,
  formatMmSs,
  isRtlCode,
  sovereignInterpreterFetch,
  type SovereignCaptionItem,
} from './types.ts';
import { oneToast } from '../../ui/interactions.tsx';

interface SovereignCallStageProps {
  sessionId: string | null;
  segments: SovereignCaptionItem[];
  livePartial: SovereignCaptionItem | null;
  isRecording: boolean;
  elapsedSec: number;
  audioSource: 'mic' | 'system';
  canSystemAudio: boolean;
  onChangeAudioSource: (src: 'mic' | 'system') => void;
  onSpeakSegment: (seg: SovereignCaptionItem) => void;
  onOpenDossier: () => void;
  isDark: boolean;
}

export const SovereignCallStage: React.FC<SovereignCallStageProps> = ({
  sessionId,
  segments,
  livePartial,
  isRecording,
  elapsedSec,
  audioSource,
  canSystemAudio,
  onChangeAudioSource,
  onSpeakSegment,
  onOpenDossier,
  isDark,
}) => {
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteUrl, setInviteUrl] = useState('');
  const [inviteLoading, setInviteLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const farRef = useRef<HTMLDivElement | null>(null);
  const nearRef = useRef<HTMLDivElement | null>(null);

  const allItems = livePartial ? [...segments, livePartial] : segments;
  const remoteItems = allItems.filter((s) => s.direction === 'B' || s.speakerRole === 'remote');
  const selfItems = allItems.filter((s) => s.direction === 'A' && s.speakerRole !== 'remote');

  useEffect(() => {
    if (farRef.current) farRef.current.scrollTo({ top: farRef.current.scrollHeight, behavior: 'smooth' });
  }, [remoteItems.length, livePartial?.translatedText]);

  useEffect(() => {
    if (nearRef.current) nearRef.current.scrollTo({ top: nearRef.current.scrollHeight, behavior: 'smooth' });
  }, [selfItems.length, livePartial?.translatedText]);

  const handleGenerateInvite = async () => {
    if (!sessionId) {
      oneToast('请先点击下方开始通话按钮，建立通话频道后再邀请对方加入');
      return;
    }
    setInviteOpen(true);
    if (inviteUrl) return;
    setInviteLoading(true);
    try {
      const res = await sovereignInterpreterFetch<{ shareUrl?: string; url?: string; token?: string }>(
        `/api/interpreter/sessions/${encodeURIComponent(sessionId)}/companion-token`,
        {
          method: 'POST',
          body: JSON.stringify({ mode: 'bilingual_call' }),
        },
      );
      const rawUrl = res.shareUrl || res.url || (res.token ? `${window.location.origin}/?interpreterCompanion=${encodeURIComponent(res.token)}` : '');
      setInviteUrl(rawUrl);
    } catch (err: any) {
      oneToast(String(err?.message || '生成远程通话链接失败'));
    } finally {
      setInviteLoading(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!inviteUrl) return;
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopied(true);
      oneToast('远程通话同传链接已复制');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      oneToast('复制失败，请手动复制链接');
    }
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
      {/* Call Utility Strip */}
      <div
        className={`px-4 sm:px-6 py-2.5 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
          isDark ? 'border-white/10 bg-[#121419]' : 'border-[#E6E1D8] bg-[#FAF9F6]'
        }`}
      >
        <div className="flex items-center gap-3 text-xs text-[#6B7280] dark:text-[#9CA3AF]">
          <span className="font-semibold text-[#1B1E23] dark:text-white inline-flex items-center gap-1.5">
            <PhoneCall className="w-3.5 h-3.5 text-[#D94221]" />
            双工通话同传
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{formatMmSs(elapsedSec * 1000)}</span>
          <span aria-hidden="true">·</span>
          <span>{isRecording ? '通话传译进行中' : '准备就绪'}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          {canSystemAudio && (
            <button
              type="button"
              onClick={() => onChangeAudioSource(audioSource === 'system' ? 'mic' : 'system')}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                audioSource === 'system'
                  ? 'border-[#D94221] bg-[#D94221]/10 text-[#C83E21] dark:text-[#F49A83]'
                  : isDark
                    ? 'border-white/12 text-[#D1D5DB] hover:bg-white/5'
                    : 'border-[#DDD7CD] text-[#2B303A] hover:bg-black/5'
              }`}
            >
              <MonitorSpeaker className="w-3.5 h-3.5" />
              {audioSource === 'system' ? '正在采集网页/会议音轨' : '采集网页通话音轨'}
            </button>
          )}

          <button
            type="button"
            onClick={handleGenerateInvite}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              isDark
                ? 'border-white/12 text-[#D1D5DB] hover:bg-white/5'
                : 'border-[#DDD7CD] text-[#2B303A] hover:bg-black/5'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            远程扫码同传
          </button>

          <button
            type="button"
            onClick={onOpenDossier}
            disabled={segments.length === 0}
            className="min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-[#D94221] hover:bg-[#C23819] text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-45"
          >
            <FileText className="w-3.5 h-3.5" />
            导出通话纪要 PDF
          </button>
        </div>
      </div>

      {/* Split Two-Way Call Tracks (Desktop 2-Column / Mobile Stacked) */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-[#E5E0D6] dark:divide-white/10 overflow-hidden">
        {/* Track 1: Far-End Caller (对方来声) */}
        <section className="min-h-0 flex flex-col overflow-hidden">
          <div className="px-5 py-2.5 border-b border-[#ECE8DF] dark:border-white/8 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#C83E21] dark:text-[#F49A83]">对方原声与译文</span>
            <span className="font-mono tabular-nums text-[#6B7280]">{remoteItems.length} 句</span>
          </div>
          <div ref={farRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
            {remoteItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#6B7280] leading-relaxed">
                对方开口或网页通话来声时，实时双语译文与同声播报将在此清晰呈现。
              </div>
            ) : (
              remoteItems.map((seg) => (
                <div key={seg.id} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#7A818E]">
                    <span>
                      {findLangLabel(seg.sourceLanguage)} ·{' '}
                      <span className="font-mono tabular-nums">{formatMmSs(seg.startMs)}</span>
                    </span>
                    {seg.status === 'finalized' && (
                      <button
                        type="button"
                        onClick={() => onSpeakSegment(seg)}
                        className="p-1 hover:text-[#1B1E23] dark:hover:text-white"
                        aria-label="重播对方译文"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p
                    dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                    className="text-sm text-[#636A77] dark:text-[#9CA3AF]"
                  >
                    {seg.sourceText}
                  </p>
                  <p
                    dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                    className="text-xl font-semibold leading-snug"
                  >
                    {seg.translatedText || '正在同步译出…'}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>

        {/* Track 2: Near-End Self (我方发言) */}
        <section className="min-h-0 flex flex-col overflow-hidden">
          <div className="px-5 py-2.5 border-b border-[#ECE8DF] dark:border-white/8 flex items-center justify-between text-xs">
            <span className="font-semibold text-[#1B1E23] dark:text-white">我方发言与外语播报</span>
            <span className="font-mono tabular-nums text-[#6B7280]">{selfItems.length} 句</span>
          </div>
          <div ref={nearRef} className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-5">
            {selfItems.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#6B7280] leading-relaxed">
                您直接用母语说话即可，引擎将在语义停顿处自动以地道目标语为对方自然播报。
              </div>
            ) : (
              selfItems.map((seg) => (
                <div key={seg.id} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#7A818E]">
                    <span>
                      {findLangLabel(seg.sourceLanguage)} → {findLangLabel(seg.targetLanguage)} ·{' '}
                      <span className="font-mono tabular-nums">{formatMmSs(seg.startMs)}</span>
                    </span>
                    {seg.status === 'finalized' && (
                      <button
                        type="button"
                        onClick={() => onSpeakSegment(seg)}
                        className="p-1 hover:text-[#1B1E23] dark:hover:text-white"
                        aria-label="播报我方译文"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <p
                    dir={isRtlCode(seg.sourceLanguage) ? 'rtl' : 'ltr'}
                    className="text-sm text-[#636A77] dark:text-[#9CA3AF]"
                  >
                    {seg.sourceText}
                  </p>
                  <p
                    dir={isRtlCode(seg.targetLanguage) ? 'rtl' : 'ltr'}
                    className="text-xl font-semibold leading-snug"
                  >
                    {seg.translatedText || '正在同步译出…'}
                  </p>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Remote Companion Call Room QR Modal */}
      {inviteOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            className={`w-full max-w-sm rounded-2xl border p-5 space-y-4 ${
              isDark ? 'bg-[#14161B] border-white/12 text-white' : 'bg-white border-[#DFDAD0] text-[#1B1E23]'
            }`}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">邀请对方免安装加入通话同传</h3>
              <button
                type="button"
                onClick={() => setInviteOpen(false)}
                className="p-1.5 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#6B7280] dark:text-[#9CA3AF] leading-relaxed">
              对方用手机扫码或打开链接即可实时看到您说的话的双语字幕并双向连线，无需登录或下载应用。
            </p>
            {inviteLoading ? (
              <div className="py-10 text-center text-xs text-[#6B7280]">正在生成专属安全通话码…</div>
            ) : inviteUrl ? (
              <>
                <div className="flex justify-center p-4 rounded-xl bg-white border border-[#EAE5DC]">
                  <QrCodeSvg value={inviteUrl} size={172} />
                </div>
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="w-full min-h-[42px] rounded-xl bg-[#D94221] hover:bg-[#C23819] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? '已复制链接' : '复制通话邀请链接'}
                </button>
              </>
            ) : (
              <div className="text-xs text-red-500">链接暂未生成，请重试。</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
