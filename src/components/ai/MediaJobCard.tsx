import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Film,
  Image as ImageIcon,
  Loader2,
  Music,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase.ts';

export type MediaKind = 'image' | 'audio' | 'video' | 'gif';

export interface MediaJobItem {
  id: string;
  kind: MediaKind;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  provider: string;
  idempotencyKey: string;
  promptHash: string;
  assetUrl: string | null;
  errorCode: string | null;
  createdAt: string;
  promptPreview?: string;
  metadata?: {
    watermark?: string;
    safetyChecked?: boolean;
    mimeType?: string;
  };
}

interface MediaJobCardProps {
  isZh?: boolean;
  isTemporary: boolean;
  conversationId: string | null;
}

const KIND_OPTIONS: Array<{ id: MediaKind; labelZh: string; labelEn: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'image', labelZh: '图像', labelEn: 'Image', icon: ImageIcon },
  { id: 'audio', labelZh: '语音音频', labelEn: 'Audio', icon: Music },
  { id: 'gif', labelZh: '动图', labelEn: 'GIF', icon: Sparkles },
  { id: 'video', labelZh: '视频分镜', labelEn: 'Video', icon: Film },
];

export const MediaJobCard: React.FC<MediaJobCardProps> = ({
  isZh = true,
  isTemporary,
  conversationId,
}) => {
  const [kind, setKind] = useState<MediaKind>('image');
  const [prompt, setPrompt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [jobs, setJobs] = useState<MediaJobItem[]>([]);
  const [errorMsg, setErrorMsg] = useState('');

  const loadJobs = useCallback(async () => {
    try {
      const res = await authFetch('/api/ai/media/jobs');
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok && Array.isArray(data.jobs)) {
        setJobs(data.jobs);
      }
    } catch {}
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  // Poll active queued/running jobs cleanly
  useEffect(() => {
    const active = jobs.filter((j) => j.status === 'queued' || j.status === 'running');
    if (active.length === 0) return;
    const timer = window.setInterval(async () => {
      for (const job of active) {
        try {
          const res = await authFetch(`/api/ai/media/jobs/${encodeURIComponent(job.id)}`);
          if (!res.ok) continue;
          const data = await res.json();
          if (data?.ok && data.job) {
            setJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, ...data.job } : item)));
          }
        } catch {}
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [jobs]);

  const handleSubmitJob = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || submitting) return;
    setSubmitting(true);
    setErrorMsg('');

    const idempotencyKey = `job_${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      const res = await authFetch('/api/ai/media/jobs', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify({
          kind,
          prompt: cleanPrompt,
          conversationId: !isTemporary ? conversationId : null,
          isTemporary,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setErrorMsg(data?.error || (res.status === 401 ? (isZh ? '请先登录再提交媒体任务。' : 'Sign in first.') : `HTTP ${res.status}`));
        return;
      }
      const created: MediaJobItem = { ...data.job, promptPreview: cleanPrompt };
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      setPrompt('');
    } catch (err: any) {
      setErrorMsg(String(err?.message || '提交失败'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetry = async (job: MediaJobItem) => {
    try {
      const res = await authFetch(`/api/ai/media/jobs/${encodeURIComponent(job.id)}/retry`, {
        method: 'POST',
        body: JSON.stringify({ prompt: job.promptPreview || '' }),
      });
      const data = await res.json().catch(() => null);
      if (data?.ok && data.job) {
        setJobs((prev) => prev.map((item) => (item.id === job.id ? { ...item, ...data.job } : item)));
      }
    } catch {}
  };

  return (
    <div className="flex h-full flex-col bg-[#FFFFFF] text-[#111827] dark:bg-[#0D0E10] dark:text-[#F3F4F6]">
      {/* Async Media Job Submission Form */}
      <form onSubmit={handleSubmitJob} className="space-y-3 border-b border-[#E5E7EB] p-4 dark:border-[#27272A]">
        <div className="flex flex-wrap items-center gap-1.5">
          {KIND_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = kind === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setKind(opt.id)}
                className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[#111827] bg-[#111827] text-white dark:border-[#F3F4F6] dark:bg-[#F3F4F6] dark:text-[#111827]'
                    : 'border-[#E5E7EB] text-[#4B5563] hover:bg-[#F3F4F6] dark:border-[#27272A] dark:text-[#9CA3AF] dark:hover:bg-[#17181C]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{isZh ? opt.labelZh : opt.labelEn}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={
              kind === 'audio'
                ? isZh
                  ? '输入要异步合成的旁白或朗读文本…'
                  : 'Enter narration text to synthesize…'
                : isZh
                  ? '描述画面、动图或分镜创意（202 异步队列 + 幂等去重）…'
                  : 'Describe visual prompt (async 202 queue)…'
            }
            className="min-h-[40px] flex-1 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] px-3 text-sm outline-none focus:border-[#111827] dark:border-[#27272A] dark:bg-[#141519] dark:focus:border-[#F3F4F6]"
          />
          <button
            type="submit"
            disabled={!prompt.trim() || submitting}
            className="min-h-[40px] shrink-0 whitespace-nowrap rounded-xl bg-[#111827] px-4 text-xs font-semibold text-white disabled:opacity-40 dark:bg-[#F3F4F6] dark:text-[#111827]"
          >
            {submitting ? (isZh ? '入队中…' : 'Queueing…') : isZh ? '提交任务' : 'Enqueue'}
          </button>
        </div>

        {errorMsg && <p className="text-xs text-[#DC2626]">{errorMsg}</p>}
      </form>

      {/* Job Status List & Signed Asset Players */}
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {jobs.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <p className="text-sm font-medium">{isZh ? '异步多模态媒体队列' : 'Async Multimodal Media Queue'}</p>
            <p className="mt-1 max-w-xs text-xs text-[#6B7280] dark:text-[#9CA3AF]">
              {isZh
                ? '提交后立即返回 202 Accepted，后台生成并托管为签名 URL，支持安全水印与失败免重复扣费重试。'
                : 'Returns 202 Accepted with idempotency lock, signed URL hosting, and safe retries.'}
            </p>
          </div>
        ) : (
          jobs.map((job) => (
            <div
              key={job.id}
              className="rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5 dark:border-[#27272A] dark:bg-[#141519]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-md border border-[#E5E7EB] bg-white px-2 py-0.5 font-mono text-[11px] uppercase dark:border-[#27272A] dark:bg-[#0D0E10]">
                    {job.kind}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-[#6B7280]">
                    {job.id.slice(0, 8)}
                  </span>
                </div>

                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                    job.status === 'succeeded'
                      ? 'bg-[#16A34A]/10 text-[#16A34A]'
                      : job.status === 'failed'
                        ? 'bg-[#DC2626]/10 text-[#DC2626]'
                        : 'bg-[#D97706]/10 text-[#D97706]'
                  }`}
                >
                  {job.status === 'succeeded' && <CheckCircle2 className="h-3.5 w-3.5" />}
                  {job.status === 'failed' && <XCircle className="h-3.5 w-3.5" />}
                  {(job.status === 'queued' || job.status === 'running') && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {job.status === 'queued'
                      ? isZh ? '排队中' : 'Queued'
                      : job.status === 'running'
                        ? isZh ? '生成中' : 'Running'
                        : job.status === 'succeeded'
                          ? isZh ? '已完成' : 'Ready'
                          : isZh ? '失败' : 'Failed'}
                  </span>
                </span>
              </div>

              {job.promptPreview && (
                <p className="mt-2 text-xs text-[#374151] dark:text-[#D1D5DB]">{job.promptPreview}</p>
              )}

              {/* Signed Asset Renderer */}
              {job.status === 'succeeded' && job.assetUrl && (
                <div className="mt-3 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white dark:border-[#27272A] dark:bg-[#0D0E10]">
                  {job.kind === 'audio' ? (
                    <div className="p-3">
                      <audio controls src={job.assetUrl} className="w-full" />
                    </div>
                  ) : (
                    <img
                      src={job.assetUrl}
                      alt={job.promptPreview || 'Generated AI media'}
                      className="max-h-56 w-full object-cover"
                    />
                  )}
                </div>
              )}

              {/* Failure Retry Bar */}
              {job.status === 'failed' && (
                <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg bg-[#DC2626]/10 px-2.5 py-2 text-xs text-[#DC2626]">
                  <span className="truncate">{job.errorCode || 'MEDIA_JOB_FAILED'}</span>
                  <button
                    type="button"
                    onClick={() => void handleRetry(job)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#DC2626] px-2.5 py-1 text-[11px] font-medium text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{isZh ? '免费重试' : 'Retry'}</span>
                  </button>
                </div>
              )}

              <div className="mt-2.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#6B7280]">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3 text-[#16A34A]" />
                  <span>{job.metadata?.watermark || 'watermarked'}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  <span>{new Date(job.createdAt).toLocaleTimeString()}</span>
                </span>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
