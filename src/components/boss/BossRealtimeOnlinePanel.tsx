import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Loader2, Radio, RefreshCw, User, Users } from 'lucide-react';

interface RealtimeOnlineData {
  generatedAt: string;
  total: number;
  guests: number;
  members: number;
  memberNumbers: string[];
  membersOnline: Array<{
    memberNumber: string;
    tab: string;
    tabLabelZh: string;
    tabLabelEn: string;
    location: string | null;
  }>;
  guestLocations: Array<{ label: string; count: number }>;
  byFeature: Array<{ key: string; labelZh: string; labelEn: string; count: number }>;
  trend: Array<{ minute: string; total: number; guests: number; members: number }>;
}

interface Props {
  isZh: boolean;
  isLight: boolean;
}

export const BossRealtimeOnlinePanel: React.FC<Props> = ({ isZh, isLight }) => {
  const [data, setData] = useState<RealtimeOnlineData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updatedAgo, setUpdatedAgo] = useState(0);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch('/api/boss/realtime-online', { credentials: 'include' });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.error || `HTTP ${res.status}`);
      setData(json);
      setUpdatedAgo(0);
      setError(null);
    } catch (err: any) {
      setError(String(err?.message || 'Failed to load realtime online data.'));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
    const timer = window.setInterval(() => void load(true), 5000);
    const agoTimer = window.setInterval(() => setUpdatedAgo((v) => v + 1), 1000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(agoTimer);
    };
  }, [load]);

  const card = isLight
    ? 'rounded-xl border border-[var(--i2-card-border)] bg-[var(--i2-surface-elevated)] shadow-[var(--i2-shadow-xs)]'
    : 'rounded-xl border border-slate-800 bg-[#0D111A]';
  const heading = isLight ? 'text-[var(--i2-text)]' : 'text-slate-100';
  const muted = isLight ? 'text-[var(--i2-text-muted)]' : 'text-slate-400';
  const accentText = isLight ? 'text-[#B8381F]' : 'text-[#E0785A]';
  const subCard = isLight
    ? 'border border-[var(--i2-card-border)] bg-[var(--i2-fill-secondary)]'
    : 'border border-slate-800 bg-[#090C12]';

  const maxTrend = Math.max(1, ...(data?.trend.map((t) => t.total) || [0]));
  const maxFeature = Math.max(1, ...(data?.byFeature.map((f) => f.count) || [0]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--i2-separator)] pb-4">
        <div>
          <h1 className={`text-xl font-semibold tracking-tight ${heading}`}>
            {isZh ? '实时在线' : 'Live Online'}
          </h1>
          <p className={`mt-1 text-xs ${muted}`}>
            {isZh
              ? '访客无需登录即可使用网站；只要有人在用，这里就能看到实时人数与大概位置（登录用户逐人，游客按地区汇总）。每 5 秒自动刷新，30 秒无心跳算离线。仅 Boss 可见。'
              : 'Visitors use the site without login; live counts and coarse locations appear here whenever anyone is online (members one by one, guests grouped by region). Auto-refreshes every 5s; 30s without a heartbeat counts as offline. Boss only.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load(false)}
          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{isZh ? '刷新' : 'Refresh'}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-medium text-rose-800">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className={`flex items-center gap-2 text-xs ${muted}`}>
          <Loader2 className="h-4 w-4 animate-spin" />
          {isZh ? '加载实时数据…' : 'Loading live data…'}
        </div>
      ) : data ? (
        <>
          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <section className={`${card} p-4 sm:p-5`}>
              <div className={`flex items-center gap-1.5 text-xs ${muted}`}>
                <Radio className="h-3.5 w-3.5" />
                {isZh ? '当前在线' : 'Online now'}
              </div>
              <div className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${accentText}`}>
                {data.total}
              </div>
              <div className={`mt-1 text-[11px] ${muted}`}>
                {isZh ? `更新于 ${updatedAgo} 秒前` : `Updated ${updatedAgo}s ago`}
              </div>
            </section>
            <section className={`${card} p-4 sm:p-5`}>
              <div className={`flex items-center gap-1.5 text-xs ${muted}`}>
                <User className="h-3.5 w-3.5" />
                {isZh ? '游客' : 'Guests'}
              </div>
              <div className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${heading}`}>
                {data.guests}
              </div>
              <div className={`mt-1 text-[11px] ${muted}`}>{isZh ? '未登录访客' : 'Not logged in'}</div>
            </section>
            <section className={`${card} p-4 sm:p-5`}>
              <div className={`flex items-center gap-1.5 text-xs ${muted}`}>
                <Users className="h-3.5 w-3.5" />
                {isZh ? '登录用户' : 'Members'}
              </div>
              <div className={`mt-2 font-mono text-3xl font-semibold tabular-nums ${heading}`}>
                {data.members}
              </div>
              <div className={`mt-1 text-[11px] ${muted}`}>
                {data.memberNumbers.length > 0
                  ? data.memberNumbers.join(' · ')
                  : isZh
                    ? '暂无登录用户在线'
                    : 'No members online'}
              </div>
            </section>
          </div>

          <section className={`${card} p-5`}>
            <h2 className={`flex items-center gap-2 text-sm font-semibold ${heading}`}>
              <Users className="h-4 w-4" />
              {isZh ? '登录用户在哪里' : 'Where members are'}
            </h2>
            <p className={`mt-1 text-[11px] ${muted}`}>
              {isZh
                ? 'IP 粗定位，只到国家 / 城市，不精确到街道，不用手机定位权限。仅 Boss 可见。'
                : 'Coarse IP location, country / city only — no street, no GPS, no location permission. Boss only.'}
            </p>
            {(data.membersOnline || []).length === 0 ? (
              <p className={`mt-3 text-xs ${muted}`}>{isZh ? '当前没有登录用户在线。' : 'No members online right now.'}</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className={muted}>
                      <th className="py-1.5 pr-3 font-medium">{isZh ? '会员编号' : 'Member'}</th>
                      <th className="py-1.5 pr-3 font-medium">{isZh ? '位置' : 'Location'}</th>
                      <th className="py-1.5 font-medium">{isZh ? '正在用' : 'Using'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data.membersOnline || []).map((m) => (
                      <tr key={`${m.memberNumber}-${m.tab}`} className={`border-t border-[var(--i2-separator)] ${heading}`}>
                        <td className="py-2 pr-3 font-mono font-semibold tabular-nums">{m.memberNumber}</td>
                        <td className="py-2 pr-3">{m.location || (isZh ? '定位中…' : 'Locating…')}</td>
                        <td className="py-2">{isZh ? m.tabLabelZh : m.tabLabelEn}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className={`${card} p-5`}>
            <h2 className={`flex items-center gap-2 text-sm font-semibold ${heading}`}>
              <Activity className="h-4 w-4" />
              {isZh ? '游客地区分布' : 'Guest regions'}
            </h2>
            {(data.guestLocations || []).length === 0 ? (
              <p className={`mt-3 text-xs ${muted}`}>{isZh ? '当前没有游客在线。' : 'No guests online right now.'}</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {(data.guestLocations || []).map((g) => (
                  <li key={g.label} className="flex items-center gap-3">
                    <span className={`w-36 shrink-0 text-xs ${muted}`}>{g.label}</span>
                    <span className={`h-2.5 flex-1 overflow-hidden rounded-full ${subCard}`}>
                      <span
                        className="block h-full rounded-full bg-[#B8381F]"
                        style={{ width: `${Math.max(4, Math.round((g.count / Math.max(1, ...data.guestLocations.map((x) => x.count))) * 100))}%` }}
                      />
                    </span>
                    <span className={`w-8 shrink-0 text-right font-mono text-xs font-semibold tabular-nums ${heading}`}>
                      {g.count}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <p className={`mt-3 text-[11px] ${muted}`}>
              {isZh ? '游客不逐人列位置，只按地区汇总人数。' : 'Guests are grouped by region, never listed one by one.'}
            </p>
          </section>

          <section className={`${card} p-5`}>
            <h2 className={`flex items-center gap-2 text-sm font-semibold ${heading}`}>
              <Activity className="h-4 w-4" />
              {isZh ? '正在用的功能' : 'Features in use'}
            </h2>
            {data.byFeature.length === 0 ? (
              <p className={`mt-3 text-xs ${muted}`}>{isZh ? '当前无人在线。' : 'Nobody is online right now.'}</p>
            ) : (
              <ul className="mt-4 space-y-3">
                {data.byFeature.map((f) => (
                  <li key={f.key} className="flex items-center gap-3">
                    <span className={`w-20 shrink-0 text-xs ${muted}`}>{isZh ? f.labelZh : f.labelEn}</span>
                    <span className={`h-2.5 flex-1 overflow-hidden rounded-full ${subCard}`}>
                      <span
                        className="block h-full rounded-full bg-[#B8381F]"
                        style={{ width: `${Math.max(4, Math.round((f.count / maxFeature) * 100))}%` }}
                      />
                    </span>
                    <span className={`w-8 shrink-0 text-right font-mono text-xs font-semibold tabular-nums ${heading}`}>
                      {f.count}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={`${card} p-5`}>
            <h2 className={`flex items-center gap-2 text-sm font-semibold ${heading}`}>
              <Activity className="h-4 w-4" />
              {isZh ? '最近 15 分钟在线趋势' : 'Online trend — last 15 minutes'}
            </h2>
            <div className="mt-4 flex h-28 items-end gap-1">
              {data.trend.map((t) => (
                <div key={t.minute} className="flex flex-1 flex-col items-center gap-1">
                  <span className={`font-mono text-[10px] tabular-nums ${muted}`}>{t.total > 0 ? t.total : ''}</span>
                  <div
                    className="w-full rounded-t bg-[#B8381F] opacity-80"
                    style={{ height: `${Math.max(t.total > 0 ? 6 : 2, Math.round((t.total / maxTrend) * 88))}px` }}
                    title={`${t.minute} · ${t.total} (${t.guests} ${isZh ? '游客' : 'guests'} / ${t.members} ${isZh ? '登录' : 'members'})`}
                  />
                  <span className={`font-mono text-[9px] tabular-nums ${muted}`}>{t.minute}</span>
                </div>
              ))}
            </div>
            <p className={`mt-3 text-[11px] ${muted}`}>
              {isZh
                ? '每柱为该分钟内有心跳的不同访客数；服务端重启后趋势清零。'
                : 'Each bar counts distinct visitors with a heartbeat in that minute; the trend resets on server restart.'}
            </p>
          </section>
        </>
      ) : null}
    </div>
  );
};
