import React, { useCallback, useEffect, useState } from 'react';
import {
  crawlerControl,
  crawlerDiscover,
  crawlerSchedule,
  fetchCrawlerMetrics,
  fetchCrawlerStatus,
  SearchApiError,
} from '../services/searchApi';

/** 把后端 status/metrics 里的标量叶子如实摊开展示，不编造指标名之外的数字。 */
function flattenScalars(
  obj: Record<string, unknown>,
  prefix = '',
  depth = 0,
): Array<{ label: string; value: string }> {
  const out: Array<{ label: string; value: string }> = [];
  if (depth > 2) return out;
  for (const [key, value] of Object.entries(obj)) {
    const label = prefix ? `${prefix} · ${key}` : key;
    if (typeof value === 'number' || typeof value === 'boolean') {
      out.push({ label, value: String(value) });
    } else if (typeof value === 'string' && value.length <= 40) {
      out.push({ label, value });
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out.push(...flattenScalars(value as Record<string, unknown>, label, depth + 1));
    }
  }
  return out;
}

function extractFailedUrls(...sources: Array<Record<string, unknown> | null>): string[] {
  for (const src of sources) {
    if (!src) continue;
    for (const key of ['failedUrls', 'failed', 'failures', 'deadLetter']) {
      const v = src[key];
      if (Array.isArray(v) && v.length > 0) {
        return v.map((item) =>
          typeof item === 'string' ? item : JSON.stringify(item),
        ).slice(0, 50);
      }
    }
  }
  return [];
}

export function AdminPanel({ lang }: { lang: 'zh' | 'en' | 'ar' }) {
  const zh = lang === 'zh';
  const [status, setStatus] = useState<Record<string, unknown> | null>(null);
  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [urlsText, setUrlsText] = useState('');

  const refresh = useCallback(async () => {
    setError(null);
    try {
      const [s, m] = await Promise.all([fetchCrawlerStatus(), fetchCrawlerMetrics()]);
      setStatus(s);
      setMetrics(m);
    } catch (e) {
      const statusCode = e instanceof SearchApiError ? e.status : 0;
      setError(
        statusCode === 401 || statusCode === 403
          ? (zh ? '管理接口拒绝访问（需要 Boss 登录）。' : 'Admin API denied access (Boss sign-in required).')
          : e instanceof Error
            ? e.message
            : zh ? '管理接口不可用' : 'Admin API unavailable',
      );
    }
  }, [zh]);

  useEffect(() => { void refresh(); }, [refresh]);

  const act = async (name: string, fn: () => Promise<unknown>, doneText: string) => {
    setBusy(name);
    setNotice(null);
    setError(null);
    try {
      const result = await fn();
      const extra = result && typeof result === 'object'
        ? Object.entries(result as Record<string, unknown>)
            .filter(([, v]) => typeof v === 'number' || typeof v === 'string')
            .map(([k, v]) => `${k}: ${v}`)
            .join(' · ')
        : '';
      setNotice(extra ? `${doneText}（${extra}）` : doneText);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : zh ? '操作失败' : 'Action failed');
    } finally {
      setBusy(null);
    }
  };

  const paused = status?.paused === true
    || (status?.crawler as Record<string, unknown> | undefined)?.paused === true;
  const statusScalars = status ? flattenScalars(status) : [];
  const metricScalars = metrics ? flattenScalars(metrics) : [];
  const failedUrls = extractFailedUrls(status, metrics);

  return (
    <section className="os-admin" aria-label={zh ? 'ONE SEARCH 管理监控' : 'ONE SEARCH admin'}>
      <div className="os-section-title">
        <span>{zh ? '管理监控 · Boss' : 'Admin · Boss only'}</span>
        <button type="button" className="os-clear-btn" onClick={() => void refresh()}>
          {zh ? '刷新' : 'Refresh'}
        </button>
      </div>

      {error && <div className="os-notice" role="alert"><strong>{error}</strong></div>}
      {notice && <div className="os-notice" role="status">{notice}</div>}

      {!error && statusScalars.length === 0 && metricScalars.length === 0 && (
        <div className="os-notice">{zh ? '正在读取爬虫与索引状态…' : 'Loading crawler and index status…'}</div>
      )}

      {statusScalars.length > 0 && (
        <>
          <div className="os-section-title" style={{ marginTop: 18 }}>
            <span>{zh ? '爬虫 / 索引健康' : 'Crawler / index health'}</span>
          </div>
          <div className="os-admin-grid">
            {statusScalars.map((m) => (
              <div className="os-metric" key={m.label}>
                <div className="os-metric-label">{m.label}</div>
                <div className="os-metric-value">{m.value}</div>
              </div>
            ))}
          </div>
        </>
      )}

      {metricScalars.length > 0 && (
        <>
          <div className="os-section-title" style={{ marginTop: 22 }}>
            <span>{zh ? '搜索性能 / 资源指标' : 'Search performance / resources'}</span>
          </div>
          <div className="os-admin-grid">
            {metricScalars.map((m) => (
              <div className="os-metric" key={m.label}>
                <div className="os-metric-label">{m.label}</div>
                <div className="os-metric-value">{m.value}</div>
              </div>
            ))}
          </div>
        </>
      )}

      <div className="os-admin-actions">
        {paused ? (
          <button
            type="button" className="os-action" disabled={busy !== null}
            onClick={() => void act('resume', () => crawlerControl('resume'), zh ? '爬虫已恢复' : 'Crawler resumed')}
          >
            {zh ? '恢复爬虫' : 'Resume crawler'}
          </button>
        ) : (
          <button
            type="button" className="os-action" disabled={busy !== null}
            onClick={() => void act('pause', () => crawlerControl('pause'), zh ? '爬虫已暂停' : 'Crawler paused')}
          >
            {zh ? '暂停爬虫' : 'Pause crawler'}
          </button>
        )}
        <button
          type="button" className="os-action" disabled={busy !== null}
          onClick={() => void act('schedule', () => crawlerSchedule(), zh ? '已触发一轮调度' : 'Scheduling round triggered')}
        >
          {zh ? '触发调度' : 'Trigger schedule'}
        </button>
      </div>

      <div className="os-section-title" style={{ marginTop: 22 }}>
        <span>{zh ? '提交 URL 发现（一行一个）' : 'Submit URLs for discovery (one per line)'}</span>
      </div>
      <textarea
        value={urlsText}
        onChange={(e) => setUrlsText(e.target.value)}
        placeholder={'https://example.com/\nhttps://example.org/page'}
        aria-label={zh ? '待发现 URL 列表' : 'URLs to discover'}
      />
      <div className="os-admin-actions">
        <button
          type="button" className="os-action"
          disabled={busy !== null || !urlsText.trim()}
          onClick={() => {
            const urls = urlsText.split(/\s+/).map((s) => s.trim()).filter(Boolean);
            void act('discover', () => crawlerDiscover(urls), zh ? `已提交 ${urls.length} 个 URL` : `Submitted ${urls.length} URLs`);
          }}
        >
          {zh ? '提交发现' : 'Submit discovery'}
        </button>
      </div>

      <div className="os-section-title" style={{ marginTop: 22 }}>
        <span>{zh ? '失败 URL' : 'Failed URLs'}</span>
      </div>
      {failedUrls.length > 0 ? (
        <div className="os-failed-list">
          {failedUrls.map((u, i) => <div key={i}>{u}</div>)}
        </div>
      ) : (
        <div className="os-notice">
          {zh
            ? '后端状态/指标里暂未提供失败 URL 列表，前端不编造。'
            : 'The backend status/metrics do not expose a failed-URL list yet.'}
        </div>
      )}

      <div className="os-notice">
        {zh
          ? '抓取限额目前由服务端环境变量配置（ONE_SEARCH_*），后端未提供在线改限额接口；这里只展示真实指标，不做假开关。'
          : 'Crawl limits are configured server-side via ONE_SEARCH_* env vars; no online limit API exists yet, so no fake switches here.'}
      </div>
    </section>
  );
}
