import React, { useState } from 'react';
import { BookOpen, BookmarkPlus, ExternalLink, Globe, Library } from 'lucide-react';
import type { SearchResultItem } from '../types';

/** 只解析 <mark>…</mark> 高亮，其余一律按纯文本渲染，防注入。 */
function renderHighlighted(text: string): React.ReactNode[] {
  const parts = text.split(/(<mark>.*?<\/mark>)/gis);
  return parts.map((part, i) => {
    const match = part.match(/^<mark>(.*?)<\/mark>$/is);
    if (match) return <mark key={i}>{match[1]}</mark>;
    return <React.Fragment key={i}>{part}</React.Fragment>;
  });
}

export function discoveryLabel(source: string, lang: 'zh' | 'en' | 'ar'): { text: string; own: boolean } {
  if (source === 'one-index') {
    return { text: lang === 'zh' ? 'ONE 索引' : lang === 'ar' ? 'فهرس ONE' : 'ONE Index', own: true };
  }
  if (source === 'one-crawler-live') {
    return { text: lang === 'zh' ? 'ONE 爬虫实时发现' : lang === 'ar' ? 'اكتشاف مباشر من زاحف ONE' : 'Found live by ONE Crawler', own: true };
  }
  if (source.startsWith('external:')) {
    const name = source.slice('external:'.length) || 'external';
    return { text: lang === 'zh' ? `外部发现源 · ${name}` : `External discovery · ${name}`, own: false };
  }
  return { text: lang === 'zh' ? '来源未标注' : 'Source not labelled', own: false };
}

function formatDate(value?: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toISOString().slice(0, 10);
}

const BREAKDOWN_LABELS: Record<string, { zh: string; en: string }> = {
  bm25: { zh: '关键词相关性', en: 'Keyword relevance' },
  semantic: { zh: '语义相关性', en: 'Semantic relevance' },
  freshness: { zh: '新鲜度', en: 'Freshness' },
  quality: { zh: '来源质量', en: 'Source quality' },
  language: { zh: '语言匹配', en: 'Language match' },
  exact: { zh: '精确匹配', en: 'Exact match' },
};

export interface ResultCardProps {
  result: SearchResultItem;
  lang: 'zh' | 'en' | 'ar';
  /** 图书类结果跳书库（真实导航）；非图书结果不传 */
  onOpenInLibrary?: () => void;
  /** 把该结果标题存为词汇（走现有存词汇接口） */
  onSaveVocabulary?: (result: SearchResultItem) => Promise<void>;
  /** 在 ONE WEB 打开（默认原网页，用户主动进阅读模式） */
  onOpenInWeb?: () => void;
  /** 存入书库（保留出处） */
  onSaveToLibrary?: () => void;
}

export function ResultCard({ result, lang, onOpenInLibrary, onSaveVocabulary, onOpenInWeb, onSaveToLibrary }: ResultCardProps) {
  const [showWhy, setShowWhy] = useState(false);
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);

  const zh = lang === 'zh';
  const source = discoveryLabel(result.discoverySource, lang);
  const published = formatDate(result.publishedAt);
  const verified = formatDate(result.lastVerifiedAt);
  const breakdownEntries = result.scoreBreakdown
    ? Object.entries(result.scoreBreakdown).filter(([, v]) => typeof v === 'number')
    : [];
  const thumb = result.thumbnailUrl ?? result.imageUrl;
  const isRtl = result.language?.toLowerCase().startsWith('ar');

  const handleSave = async () => {
    if (!onSaveVocabulary || saveState === 'saving') return;
    setSaveState('saving');
    setSaveError(null);
    try {
      await onSaveVocabulary(result);
      setSaveState('saved');
    } catch (e) {
      setSaveState('error');
      setSaveError(e instanceof Error ? e.message : zh ? '保存失败' : 'Save failed');
    }
  };

  return (
    <article className="os-result" dir={isRtl ? 'rtl' : undefined}>
      <div className="os-result-source">
        <span className="os-domain">{result.domain || result.url}</span>
        <span className={`os-badge${source.own ? ' is-own' : ''}`}>{source.text}</span>
        {result.sourceType && <span className="os-badge">{result.sourceType}</span>}
        {result.language && <span className="os-badge">{result.language}</span>}
      </div>

      <h3 className="os-result-title">
        {result.url ? (
          <a href={result.url} target="_blank" rel="noopener noreferrer">{result.title}</a>
        ) : (
          result.title
        )}
      </h3>
      {result.url && <div className="os-result-url">{result.url}</div>}

      {thumb && (
        <img className="os-result-thumb" src={thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
      )}

      {result.description && <p className="os-result-desc">{result.description}</p>}
      {result.snippet && result.snippet !== result.description && (
        <div className="os-result-snippet">{renderHighlighted(result.snippet)}</div>
      )}
      {result.aiSummary && (
        <div className="os-ai-summary">
          <span className="os-ai-summary-label">{zh ? 'AI 摘要 · 非原文' : 'AI SUMMARY · NOT THE ORIGINAL'}</span>
          {result.aiSummary}
        </div>
      )}

      <div className="os-result-meta">
        {published && <span>{zh ? '发布' : 'Published'} {published}</span>}
        {verified && <span>{zh ? '最后核验' : 'Last verified'} {verified}</span>}
        {result.freshness !== undefined && result.freshness !== '' && (
          <span>{zh ? '新鲜度' : 'Freshness'} {String(result.freshness)}</span>
        )}
        {result.reliability && (
          <span>
            {zh ? '来源可靠性' : 'Reliability'} {result.reliability}
            {result.reliabilityEvidence ? `（${result.reliabilityEvidence}）` : ''}
          </span>
        )}
        {typeof result.score === 'number' && (
          <span>{zh ? '综合分' : 'Score'} {result.score.toFixed(3)}</span>
        )}
      </div>

      <div className="os-result-actions">
        {result.url && (
          <a className="os-action" href={result.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink size={15} strokeWidth={1.8} aria-hidden="true" />
            {zh ? '打开原站' : 'Open original'}
          </a>
        )}
        {onOpenInWeb && result.url && (
          <button type="button" className="os-action" onClick={onOpenInWeb}>
            <Globe size={15} strokeWidth={1.8} aria-hidden="true" />
            {zh ? '在 ONE WEB 打开' : lang === 'ar' ? 'فتح في ONE WEB' : 'Open in ONE WEB'}
          </button>
        )}
        {onSaveToLibrary && result.url && (
          <button type="button" className="os-action" onClick={onSaveToLibrary}>
            <Library size={15} strokeWidth={1.8} aria-hidden="true" />
            {zh ? '存书库' : lang === 'ar' ? 'حفظ في المكتبة' : 'Save to Library'}
          </button>
        )}
        {onOpenInLibrary && (
          <button type="button" className="os-action" onClick={onOpenInLibrary}>
            <BookOpen size={15} strokeWidth={1.8} aria-hidden="true" />
            {zh ? '在书库中找' : 'Find in Library'}
          </button>
        )}
        {onSaveVocabulary && (
          <button type="button" className="os-action" onClick={handleSave} disabled={saveState === 'saving' || saveState === 'saved'}>
            <BookmarkPlus size={15} strokeWidth={1.8} aria-hidden="true" />
            {saveState === 'saved' ? (zh ? '已存入生词' : 'Saved') : saveState === 'saving' ? (zh ? '保存中…' : 'Saving…') : zh ? '存为词汇' : 'Save word'}
          </button>
        )}
        {result.whySelected && (
          <button type="button" className="os-action" aria-expanded={showWhy} onClick={() => setShowWhy((v) => !v)}>
            {zh ? '为什么选中' : 'Why this result'}
          </button>
        )}
        {breakdownEntries.length > 0 && (
          <button type="button" className="os-action" aria-expanded={showBreakdown} onClick={() => setShowBreakdown((v) => !v)}>
            {zh ? '评分构成' : 'Score breakdown'}
          </button>
        )}
      </div>
      {saveState === 'error' && saveError && (
        <div className="os-notice" role="alert">{saveError}</div>
      )}
      {showWhy && result.whySelected && <div className="os-why">{result.whySelected}</div>}
      {showBreakdown && breakdownEntries.length > 0 && (
        <div className="os-breakdown">
          <table>
            <tbody>
              {breakdownEntries.map(([key, value]) => {
                const label = BREAKDOWN_LABELS[key]
                  ? (zh ? BREAKDOWN_LABELS[key].zh : BREAKDOWN_LABELS[key].en)
                  : key;
                const num = value as number;
                const pct = Math.max(0, Math.min(100, num <= 1 ? num * 100 : num));
                return (
                  <tr key={key}>
                    <td>
                      {label}
                      <div className="os-score-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></div>
                    </td>
                    <td>{num.toFixed(3)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </article>
  );
}
