import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { SearchStreamEvent } from '../types';
import { discoveryLabel } from './ResultCard';

const TYPE_LABELS: Record<string, { zh: string; en: string; ar: string }> = {
  'search.started': { zh: '搜索开始', en: 'Search started', ar: 'بدأ البحث' },
  'discovery.started': { zh: '发现开始', en: 'Discovery started', ar: 'بدأ الاكتشاف' },
  'discovery.candidates_found': { zh: '发现候选', en: 'Candidates found', ar: 'وُجدت مرشحات' },
  'crawler.started': { zh: '爬虫激活', en: 'Crawler started', ar: 'بدأ الزاحف' },
  'fetch.started': { zh: '开始抓取', en: 'Fetch started', ar: 'بدأ الجلب' },
  'fetch.completed': { zh: '抓取完成', en: 'Fetch completed', ar: 'اكتمل الجلب' },
  'extraction.completed': { zh: '抽取完成', en: 'Extraction completed', ar: 'اكتمل الاستخراج' },
  'index.updated': { zh: '索引更新', en: 'Index updated', ar: 'حُدّث الفهرس' },
  'results.partial': { zh: '增量结果', en: 'Partial results', ar: 'نتائج جزئية' },
  'results.final': { zh: '最终结果', en: 'Final results', ar: 'النتائج النهائية' },
  'search.completed': { zh: '搜索完成', en: 'Search completed', ar: 'اكتمل البحث' },
  'search.failed': { zh: '搜索失败', en: 'Search failed', ar: 'فشل البحث' },
};

const COUNT_KEYS: Array<[string, string]> = [
  ['count', '数量'],
  ['candidates', '候选'],
  ['candidateCount', '候选'],
  ['fetched', '已抓取'],
  ['fetchCount', '已抓取'],
  ['indexed', '已索引'],
  ['documents', '文档'],
  ['resultsCount', '结果'],
  ['total', '总计'],
  ['durationMs', '耗时ms'],
  ['tookMs', '耗时ms'],
  ['statusCode', 'HTTP'],
  ['bytes', '字节'],
];

function eventDetails(event: SearchStreamEvent, lang: 'zh' | 'en' | 'ar'): React.ReactNode[] {
  const p = event.payload;
  const parts: React.ReactNode[] = [];
  const url = typeof p.url === 'string' ? p.url : undefined;
  if (url) parts.push(<span key="url" className="os-mono" dir="ltr">{url}</span>);
  const sourceRaw =
    typeof p.discoverySource === 'string' ? p.discoverySource
    : typeof p.source === 'string' ? p.source
    : undefined;
  if (sourceRaw) {
    parts.push(<span key="src">{lang === 'zh' ? '来源' : 'Source'}：{discoveryLabel(sourceRaw, lang).text}</span>);
  }
  if (Array.isArray(p.urls) && p.urls.length > 0) {
    const urls = p.urls.filter((u) => typeof u === 'string') as string[];
    parts.push(
      <span key="urls">
        {lang === 'zh' ? `发现 ${urls.length} 个 URL` : `${urls.length} URLs found`}
        {urls.slice(0, 3).map((u) => (
          <span key={u} className="os-mono" dir="ltr" style={{ display: 'block' }}>{u}</span>
        ))}
        {urls.length > 3 && <span>…</span>}
      </span>,
    );
  }
  if (Array.isArray(p.results)) {
    parts.push(<span key="res">{lang === 'zh' ? `${p.results.length} 条结果` : `${p.results.length} results`}</span>);
  }
  for (const [key, label] of COUNT_KEYS) {
    const v = p[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      parts.push(<span key={key}>{label} {v}</span>);
    }
  }
  const status = typeof p.status === 'string' ? p.status : undefined;
  if (status) parts.push(<span key="status">{status}</span>);
  const error = typeof p.error === 'string' ? p.error : typeof p.message === 'string' ? p.message : undefined;
  if (error && event.type === 'search.failed') parts.push(<span key="err">{error}</span>);
  const title = typeof p.title === 'string' ? p.title : undefined;
  if (title && !url) parts.push(<span key="title">{title}</span>);
  return parts;
}

export interface DiscoveryDetailsProps {
  /** 后端 SSE 真实事件（只显示这些，不模拟、不补造） */
  events: SearchStreamEvent[];
  lang: 'zh' | 'en' | 'ar';
  defaultOpen?: boolean;
}

/** 发现状态详情：真实事件明细（发现 URL / 处理 / 抽取 / 索引 / 来源）。 */
export function DiscoveryDetails({ events, lang, defaultOpen = false }: DiscoveryDetailsProps) {
  const [open, setOpen] = useState(defaultOpen);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of events) map.set(e.type, (map.get(e.type) ?? 0) + 1);
    return [...map.entries()];
  }, [events]);

  if (events.length === 0) return null;
  const title = lang === 'zh' ? '发现过程详情' : lang === 'ar' ? 'تفاصيل الاكتشاف' : 'Discovery details';
  const note =
    lang === 'zh'
      ? '以下全部是后端真实事件，没有模拟进度。'
      : lang === 'ar'
        ? 'كل ما يلي أحداث حقيقية من الخادم.'
        : 'All entries below are real backend events — no simulated progress.';

  return (
    <section className="os-discovery" aria-label={title}>
      <button
        type="button"
        className="os-discovery-head"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span>{title}</span>
        <span className="os-badge">{events.length}</span>
        <span style={{ flex: 1 }} />
        {open ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
      </button>
      <div className="os-discovery-counts">
        {counts.map(([type, n]) => (
          <span key={type} className="os-badge">
            {(TYPE_LABELS[type]?.[lang] ?? type)} × {n}
          </span>
        ))}
      </div>
      {open && (
        <>
          <p className="os-tagline" style={{ paddingInline: 16, marginTop: 0, fontSize: 13 }}>{note}</p>
          <ol className="os-discovery-list">
            {events.slice(-100).map((event, i) => {
              const details = eventDetails(event, lang);
              return (
                <li key={`${event.receivedAt}-${i}`} className="os-discovery-item">
                  <span className="os-discovery-time">
                    {new Date(event.receivedAt).toLocaleTimeString([], { hour12: false })}
                  </span>
                  <span className="os-discovery-main">
                    <span className="os-discovery-type">
                      {TYPE_LABELS[event.type]?.[lang] ?? event.type}
                    </span>
                    {details.length > 0 && (
                      <span className="os-discovery-detail" style={{ display: 'block' }}>
                        {details.map((d, j) => (
                          <React.Fragment key={j}>
                            {j > 0 && ' · '}
                            {d}
                          </React.Fragment>
                        ))}
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
          {events.length > 100 && (
            <p className="os-tagline" style={{ paddingInline: 16, fontSize: 13 }}>
              {lang === 'zh' ? `只显示最近 100 条，共 ${events.length} 条真实事件。` : `Showing latest 100 of ${events.length} real events.`}
            </p>
          )}
        </>
      )}
    </section>
  );
}
