import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { AccessKeyDuration, AccessKeyRecord, Language } from '../../types/index.ts';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Crown,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

export interface BossAccessKeyItem extends AccessKeyRecord {
  status: 'unused' | 'active' | 'expired' | 'revoked';
  remainingMs: number;
  remainingDays: number;
}

interface BossKeyManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
}

const DURATION_OPTIONS: { id: AccessKeyDuration; zh: string; en: string; days: number }[] = [
  { id: '1m', zh: '1 个月', en: '1 Month', days: 30 },
  { id: '2m', zh: '2 个月', en: '2 Months', days: 60 },
  { id: '3m', zh: '3 个月', en: '3 Months', days: 90 },
  { id: '1y', zh: '1 年', en: '1 Year', days: 365 },
];

function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day} ${hh}:${mm}`;
  } catch {
    return '—';
  }
}

export const BossKeyManagerModal: React.FC<BossKeyManagerModalProps> = ({ isOpen, onClose, lang }) => {
  const L = (zh: string, en: string) => (lang === 'en' ? en : zh);
  const [keys, setKeys] = useState<BossAccessKeyItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [duration, setDuration] = useState<AccessKeyDuration>('1m');
  const [note, setNote] = useState('');
  const [latestKey, setLatestKey] = useState<BossAccessKeyItem | null>(null);
  const [filter, setFilter] = useState<'all' | 'unused' | 'active' | 'inactive'>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/boss/keys', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && Array.isArray(data.keys)) {
        setKeys(data.keys);
      } else {
        setErrorMsg(data?.error || L('加载钥匙码列表失败。', 'Failed to load access keys.'));
      }
    } catch {
      setErrorMsg(L('网络连接异常，请稍后重试。', 'Network error while loading keys.'));
    } finally {
      setLoading(false);
    }
  }, [lang]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setConfirmDeleteId(null);
    void loadKeys();
  }, [isOpen, loadKeys]);

  const copyText = async (text: string, marker: string, toast?: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(marker);
      if (toast) setInfoMsg(toast);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === marker ? null : prev));
      }, 2200);
    } catch {
      setErrorMsg(L('当前浏览器限制了剪贴板复制，请手动长按选中复制。', 'Clipboard copy blocked; please select and copy manually.'));
    }
  };

  const buildShareMessage = (item: BossAccessKeyItem) => {
    const label = item.durationLabel || DURATION_OPTIONS.find((d) => d.id === item.duration)?.zh || item.duration;
    return `ONE 专属解锁码：${item.code}\n有效期：${label}（首次解锁开始计时）\n打开网站直接输入此钥匙码即可进入，无需注册账号。`;
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const res = await fetch('/api/boss/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
        body: JSON.stringify({ duration, note: note.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.key) {
        setLatestKey(data.key);
        setKeys((prev) => [data.key, ...prev]);
        setNote('');
        setInfoMsg(L(`已生成 ${data.key.durationLabel} 钥匙码，点击下方即可一键复制发送。`, `Generated ${data.key.duration} access key.`));
      } else {
        setErrorMsg(data?.error || L('生成钥匙码失败。', 'Failed to generate key.'));
      }
    } catch {
      setErrorMsg(L('网络错误，生成失败。', 'Network error while generating key.'));
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (id: string) => {
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/boss/keys/${encodeURIComponent(id)}/revoke`, {
        method: 'POST',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success && data?.key) {
        setKeys((prev) => prev.map((k) => (k.id === id ? data.key : k)));
        if (latestKey?.id === id) setLatestKey(data.key);
        setInfoMsg(L('该钥匙码已停用，对应会话已立即失效。', 'Key revoked and active session ended.'));
      } else {
        setErrorMsg(data?.error || L('停用失败。', 'Failed to revoke key.'));
      }
    } catch {
      setErrorMsg(L('网络错误，停用失败。', 'Network error.'));
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyKeyId(id);
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/boss/keys/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'X-Requested-With': 'XMLHttpRequest' },
        credentials: 'include',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.success) {
        setKeys((prev) => prev.filter((k) => k.id !== id));
        if (latestKey?.id === id) setLatestKey(null);
        setConfirmDeleteId(null);
        setInfoMsg(L('钥匙码已删除。', 'Access key deleted.'));
      } else {
        setErrorMsg(data?.error || L('删除失败。', 'Failed to delete key.'));
      }
    } catch {
      setErrorMsg(L('网络错误，删除失败。', 'Network error.'));
    } finally {
      setBusyKeyId(null);
    }
  };

  const stats = useMemo(() => {
    let unused = 0;
    let active = 0;
    let inactive = 0;
    for (const k of keys) {
      if (k.status === 'unused') unused += 1;
      else if (k.status === 'active') active += 1;
      else inactive += 1;
    }
    return { total: keys.length, unused, active, inactive };
  }, [keys]);

  const filteredKeys = useMemo(() => {
    if (filter === 'all') return keys;
    if (filter === 'inactive') return keys.filter((k) => k.status === 'expired' || k.status === 'revoked');
    return keys.filter((k) => k.status === filter);
  }, [keys, filter]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] bg-[#020712]/78 backdrop-blur-lg flex items-center justify-center p-3 sm:p-5">
      <div
        className="w-full max-w-3xl max-h-[92dvh] flex flex-col rounded-[28px] border border-sky-300/24 bg-[#071326]/92 text-slate-100 shadow-[0_28px_90px_rgba(1,6,18,0.8)] backdrop-blur-2xl overflow-hidden"
        style={{ WebkitBackdropFilter: 'blur(24px)' }}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-6 py-4 border-b border-sky-300/14 bg-slate-950/40 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-2xl bg-gradient-to-br from-amber-400/25 via-sky-400/20 to-cyan-400/20 border border-amber-300/35 flex items-center justify-center shrink-0">
              <Crown className="w-5 h-5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-white truncate">
                {L('Boss 钥匙码管理中心', 'Boss Unlock Key Console')}
              </h2>
              <p className="text-[11px] text-sky-200/70 truncate">
                {L('专属主控编号 NO. 00001 · 生成并分发 1 个月 / 2 个月 / 3 个月 / 1 年解锁码（每位成员独立编号 00002 起递增）', 'Sovereign NO. 00001 · Issue 1m / 2m / 3m / 1y access keys')}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadKeys()}
              disabled={loading}
              title={L('刷新列表', 'Refresh')}
              className="p-2 rounded-xl border border-sky-300/18 bg-white/[0.05] text-sky-200/80 hover:text-white hover:bg-white/[0.1] cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={L('关闭', 'Close')}
              className="p-2 rounded-xl border border-sky-300/18 bg-white/[0.05] text-sky-200/80 hover:text-white hover:bg-white/[0.1] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-5 sm:p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-400/35 bg-rose-500/14 px-3.5 py-2.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}
          {infoMsg && (
            <div className="rounded-xl border border-sky-400/35 bg-sky-500/14 px-3.5 py-2.5 text-xs text-sky-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-300 shrink-0" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* Generator Card */}
          <form
            onSubmit={handleGenerate}
            className="rounded-2xl border border-sky-300/20 bg-slate-950/55 p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-300" />
                <h3 className="text-sm font-semibold text-white">
                  {L('生成新钥匙码（解锁码）', 'Generate New Access Key')}
                </h3>
              </div>
              <span className="text-[11px] text-sky-200/65">
                {L('首次使用开始计时', 'Timer starts on first unlock')}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {DURATION_OPTIONS.map((opt) => {
                const selected = duration === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setDuration(opt.id)}
                    className={`rounded-xl px-3 py-2.5 text-left border transition cursor-pointer ${
                      selected
                        ? 'border-amber-300/65 bg-amber-400/16 text-white shadow-[0_0_20px_rgba(251,191,36,0.16)]'
                        : 'border-sky-300/16 bg-white/[0.03] text-slate-300 hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    <div className="text-sm font-semibold">{lang === 'en' ? opt.en : opt.zh}</div>
                    <div className="text-[11px] text-sky-200/65 mt-0.5 tabular-nums">
                      {L(`${opt.days} 天有效`, `${opt.days} days`)}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                maxLength={60}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={L('备注（选填，例如：发给张三 / 朋友试用）', 'Note (optional, e.g. recipient name)')}
                className="flex-1 h-11 rounded-xl border border-sky-300/20 bg-slate-950/70 px-3.5 text-xs sm:text-sm text-white placeholder:text-slate-400/65 outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={creating}
                className="h-11 px-5 rounded-xl bg-gradient-to-r from-amber-300 via-sky-300 to-cyan-300 text-slate-950 text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 hover:brightness-110 active:scale-[0.96] transition cursor-pointer disabled:opacity-50 shrink-0"
              >
                {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                <span>{L('生成钥匙码', 'Generate Key')}</span>
              </button>
            </div>

            {latestKey && (
              <div className="rounded-xl border border-amber-300/35 bg-gradient-to-r from-amber-500/12 via-sky-500/10 to-cyan-500/10 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-semibold text-amber-200">
                    {L('最新生成的钥匙码', 'Latest Generated Key')} · {latestKey.durationLabel}
                  </span>
                  {latestKey.note && <span className="text-sky-200/80 truncate">{latestKey.note}</span>}
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                  <code className="flex-1 rounded-lg bg-slate-950/80 border border-sky-300/20 px-3 py-2 text-sm font-mono tracking-wider text-white select-all break-all">
                    {latestKey.code}
                  </code>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copyText(latestKey.code, `latest-${latestKey.id}`, L('钥匙码已复制，可以直接发给对方。', 'Key copied.'))}
                      className="h-9 px-3 rounded-lg bg-sky-400/22 border border-sky-300/40 text-sky-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-sky-400/32 cursor-pointer"
                    >
                      {copiedId === `latest-${latestKey.id}` ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{L('复制码', 'Copy')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyText(buildShareMessage(latestKey), `share-${latestKey.id}`, L('已复制完整发送文案，可直接粘贴到微信/QQ发送。', 'Share message copied.'))}
                      className="h-9 px-3 rounded-lg bg-amber-400/20 border border-amber-300/40 text-amber-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-amber-400/30 cursor-pointer"
                    >
                      {copiedId === `share-${latestKey.id}` ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Share2 className="w-3.5 h-3.5" />}
                      <span>{L('复制发送文案', 'Copy Invite')}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </form>

          {/* Stats + Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-sky-200/80 tabular-nums">
              <span>{L(`共 ${stats.total} 个`, `Total ${stats.total}`)}</span>
              <span className="opacity-35">·</span>
              <span className="text-emerald-300">{L(`使用中 ${stats.active}`, `Active ${stats.active}`)}</span>
              <span className="opacity-35">·</span>
              <span className="text-sky-300">{L(`待使用 ${stats.unused}`, `Unused ${stats.unused}`)}</span>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-xl border border-sky-300/14 bg-slate-950/55 text-[11px]">
              {(
                [
                  { id: 'all', label: L('全部', 'All') },
                  { id: 'unused', label: L('待使用', 'Unused') },
                  { id: 'active', label: L('生效中', 'Active') },
                  { id: 'inactive', label: L('已失效', 'Inactive') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg font-medium transition cursor-pointer ${
                    filter === tab.id ? 'bg-sky-400/22 text-white' : 'text-slate-300/75 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Keys List */}
          <div className="space-y-2.5">
            {loading && keys.length === 0 ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-sky-200/70">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{L('正在加载钥匙码…', 'Loading keys…')}</span>
              </div>
            ) : filteredKeys.length === 0 ? (
              <div className="py-10 text-center rounded-2xl border border-dashed border-sky-300/16 bg-slate-950/35 text-xs text-sky-200/65">
                {L('暂无符合条件的钥匙码，可在上方选择时长一键生成。', 'No access keys yet. Generate one above.')}
              </div>
            ) : (
              filteredKeys.map((item) => {
                const isRevoked = item.status === 'revoked';
                const isExpired = item.status === 'expired';
                const isActive = item.status === 'active';
                const statusBadge = isActive
                  ? { cls: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200', text: L(`生效中 · 剩 ${item.remainingDays} 天`, `Active · ${item.remainingDays}d left`) }
                  : item.status === 'unused'
                    ? { cls: 'border-sky-400/35 bg-sky-500/15 text-sky-200', text: L('待使用', 'Unused') }
                    : isRevoked
                      ? { cls: 'border-rose-400/35 bg-rose-500/15 text-rose-200', text: L('已停用', 'Revoked') }
                      : { cls: 'border-slate-500/35 bg-slate-700/30 text-slate-300', text: L('已过期', 'Expired') };

                return (
                  <div
                    key={item.id}
                    className={`rounded-2xl border p-3.5 sm:p-4 transition ${
                      isRevoked || isExpired
                        ? 'border-slate-700/60 bg-slate-950/40 opacity-75'
                        : 'border-sky-300/18 bg-slate-950/60'
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <code className="font-mono text-xs sm:text-sm font-semibold tracking-wider text-white select-all">
                            {item.code}
                          </code>
                          <span className="px-2 py-0.5 rounded-md border border-amber-300/30 bg-amber-400/12 text-[11px] font-medium text-amber-200">
                            {item.durationLabel}
                          </span>
                          <span className={`px-2 py-0.5 rounded-md border text-[11px] font-medium ${statusBadge.cls}`}>
                            {statusBadge.text}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-sky-200/65">
                          {item.note && <span className="text-sky-100/90">{L('备注', 'Note')}: {item.note}</span>}
                          {item.boundDisplayName && (
                            <span>{L('使用者', 'User')}: {item.boundDisplayName}</span>
                          )}
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            {item.expiresAt
                              ? `${L('到期', 'Expires')}: ${formatDateTime(item.expiresAt)}`
                              : `${L('生成于', 'Created')}: ${formatDateTime(item.createdAt)}`}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void copyText(item.code, `copy-${item.id}`, L('钥匙码已复制。', 'Key copied.'))}
                          className="h-8 px-2.5 rounded-lg border border-sky-300/22 bg-white/[0.05] text-sky-100 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-white/[0.12] cursor-pointer"
                        >
                          {copiedId === `copy-${item.id}` ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{L('复制', 'Copy')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText(buildShareMessage(item), `msg-${item.id}`, L('发送文案已复制。', 'Invite copied.'))}
                          className="h-8 px-2.5 rounded-lg border border-sky-300/22 bg-white/[0.05] text-sky-100 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-white/[0.12] cursor-pointer"
                          title={L('复制完整发送文案', 'Copy share message')}
                        >
                          {copiedId === `msg-${item.id}` ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Share2 className="w-3.5 h-3.5" />}
                        </button>
                        {!isRevoked && !isExpired && (
                          <button
                            type="button"
                            disabled={busyKeyId === item.id}
                            onClick={() => void handleRevoke(item.id)}
                            className="h-8 px-2.5 rounded-lg border border-amber-400/28 bg-amber-500/12 text-amber-200 text-[11px] font-medium inline-flex items-center gap-1 hover:bg-amber-500/22 cursor-pointer disabled:opacity-50"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>{L('停用', 'Revoke')}</span>
                          </button>
                        )}
                        {confirmDeleteId === item.id ? (
                          <button
                            type="button"
                            disabled={busyKeyId === item.id}
                            onClick={() => void handleDelete(item.id)}
                            className="h-8 px-2.5 rounded-lg bg-rose-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {L('确认删除', 'Confirm')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busyKeyId === item.id}
                            onClick={() => setConfirmDeleteId(item.id)}
                            title={L('删除钥匙码', 'Delete key')}
                            className="h-8 w-8 rounded-lg border border-rose-400/24 bg-rose-500/10 text-rose-300 inline-flex items-center justify-center hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
