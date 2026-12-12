import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, ExternalLink, Library, Languages, Square } from 'lucide-react';
import { fetchDocument, translateText } from '../services/originApi';
import { splitTextIntoTranslationChunks } from '../services/translationChunks';
import type { DocumentDetail, ReaderMode, SaveToLibraryInput, SearchResultItem } from '../types';
import { SaveToLibraryDialog } from './SaveToLibraryDialog';

type UiLang = 'zh' | 'en' | 'ar';

const MODES: Array<{ id: ReaderMode; label: string; zh: string }> = [
  { id: 'original', label: 'ORIGINAL', zh: '原网页' },
  { id: 'reader', label: 'READER', zh: '阅读' },
  { id: 'translate', label: 'TRANSLATE', zh: '翻译' },
  { id: 'understand', label: 'UNDERSTAND', zh: '理解' },
];

interface ReaderSettings {
  font: 'serif' | 'sans';
  size: number;
  leading: number;
  width: 'narrow' | 'wide';
  theme: 'paper' | 'light' | 'dark';
}

const SETTINGS_KEY = 'one-reader-settings-v1';
const DEFAULT_SETTINGS: ReaderSettings = {
  font: 'serif', size: 17, leading: 1.85, width: 'narrow', theme: 'paper',
};

function loadSettings(): ReaderSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<ReaderSettings>) };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export interface ReaderViewProps {
  url: string;
  title: string;
  /** ONE 索引文档 id（从搜索结果进入时有）；任意网址没有则 READER 如实说明无抽取正文 */
  documentId?: string;
  result?: SearchResultItem;
  lang: UiLang;
  mode: ReaderMode;
  onModeChange: (mode: ReaderMode) => void;
  /** 刷新计数：变化时重载 ORIGINAL iframe */
  frameKey?: number;
  onNavigateTab?: (tab: string) => void;
}

/**
 * ONE READER 四模式。默认 ORIGINAL（原网页），用户主动切换，
 * 绝不自动切阅读模式。iframe 最小权限 sandbox、不带凭据，
 * 绝不向任意网页暴露 ONE 令牌/私有 API/用户数据。
 */
export function ReaderView({
  url, title, documentId, result, lang, mode, onModeChange, frameKey = 0, onNavigateTab,
}: ReaderViewProps) {
  const zh = lang === 'zh';
  const [settings, setSettings] = useState<ReaderSettings>(loadSettings);
  const [doc, setDoc] = useState<DocumentDetail | null>(null);
  const [docState, setDocState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [docError, setDocError] = useState<string | null>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameSlow, setFrameSlow] = useState(false);
  const [progress, setProgress] = useState(0);
  const [copyNote, setCopyNote] = useState<string | null>(null);
  const [saveInitial, setSaveInitial] = useState<(Partial<SaveToLibraryInput> & { url: string; title: string }) | null>(null);
  const [targetLang, setTargetLang] = useState<string>(lang === 'ar' ? 'ar' : 'zh');
  const [translation, setTranslation] = useState<string | null>(null);
  const [translateMeta, setTranslateMeta] = useState<string | null>(null);
  const [translateState, setTranslateState] = useState<'idle' | 'working' | 'error' | 'cancelled'>('idle');
  const [translateError, setTranslateError] = useState<string | null>(null);
  const [translateProgress, setTranslateProgress] = useState<{ completed: number; total: number } | null>(null);
  const [note, setNote] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const translationAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* 静默 */ }
  }, [settings]);

  // ORIGINAL 内嵌检测：超时未 load 只提示"可能不允许内嵌"，不假装能确诊
  useEffect(() => {
    setFrameLoaded(false);
    setFrameSlow(false);
    if (mode !== 'original' || !url) return;
    const timer = window.setTimeout(() => setFrameSlow(true), 7000);
    return () => window.clearTimeout(timer);
  }, [mode, url, frameKey]);

  // credentialless：不向内嵌页发送任何 cookie（支持的浏览器生效）
  useEffect(() => {
    frameRef.current?.setAttribute('credentialless', '');
  }, [mode, url, frameKey]);

  const loadDoc = useCallback(async () => {
    if (!documentId || doc || docState === 'loading') return;
    setDocState('loading');
    setDocError(null);
    try {
      setDoc(await fetchDocument(documentId));
      setDocState('idle');
    } catch (e) {
      setDocState('error');
      setDocError(e instanceof Error ? e.message : zh ? '文档读取失败' : 'Failed to load document');
    }
  }, [documentId, doc, docState, zh]);

  useEffect(() => {
    if (mode !== 'original') void loadDoc();
  }, [mode, loadDoc]);

  // READER 正文来源：后端抽取 > 结果摘要（明示仅摘要）> 无（明示未抽取）
  const readerText = useMemo(() => {
    if (doc?.content) return { text: doc.content, kind: 'extracted' as const };
    const fallback = [result?.description, result?.snippet?.replace(/<\/?mark>/gi, '')]
      .filter(Boolean)
      .join('\n\n');
    if (fallback) return { text: fallback, kind: 'summary' as const };
    return { text: '', kind: 'none' as const };
  }, [doc, result]);

  const paragraphs = useMemo(
    () => readerText.text.split(/\n{2,}|\r\n{2,}/).map((p) => p.trim()).filter(Boolean),
    [readerText.text],
  );

  useEffect(() => {
    // A new page or target language invalidates any in-flight translation.
    translationAbortRef.current?.abort();
    translationAbortRef.current = null;
    setTranslation(null);
    setTranslateMeta(null);
    setTranslateError(null);
    setTranslateProgress(null);
    setTranslateState('idle');
    return () => {
      translationAbortRef.current?.abort();
      translationAbortRef.current = null;
    };
  }, [url, targetLang, readerText.text]);

  const byline = useMemo(() => {
    const parts: string[] = [];
    const author = doc?.author;
    if (author) parts.push(author);
    const published = doc?.publishedAt ?? result?.publishedAt;
    if (published) parts.push(published.slice(0, 10));
    const domain = doc?.domain || result?.domain;
    if (domain) parts.push(domain);
    return parts;
  }, [doc, result]);

  const isRtl = (doc?.language ?? result?.language ?? '').toLowerCase().startsWith('ar');

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? Math.min(1, el.scrollTop / max) : 0);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyNote(zh ? `已复制${label}` : `Copied ${label}`);
    } catch {
      setCopyNote(zh ? '复制失败，请长按选中文字手动复制' : 'Copy failed — select the text manually');
    }
    window.setTimeout(() => setCopyNote(null), 2600);
  };

  const cancelTranslation = () => {
    translationAbortRef.current?.abort();
  };

  const runTranslate = async () => {
    if (!readerText.text || translateState === 'working') return;
    const controller = new AbortController();
    translationAbortRef.current?.abort();
    translationAbortRef.current = controller;
    const chunks = splitTextIntoTranslationChunks(readerText.text, 4500);
    const out: string[] = [];
    let provider: string | undefined;
    let detected: string | undefined;
    const ownsTranslation = () => translationAbortRef.current === controller;

    setTranslateState('working');
    setTranslateError(null);
    setTranslateMeta(null);
    setTranslateProgress({ completed: 0, total: chunks.length });
    setTranslation(null);

    try {
      for (let index = 0; index < chunks.length; index += 1) {
        if (!ownsTranslation()) return;
        if (controller.signal.aborted) break;
        const response = await translateText({
          text: chunks[index],
          sourceLanguage: doc?.language ?? result?.language ?? 'auto',
          targetLanguage: targetLang,
          signal: controller.signal,
        });
        if (!ownsTranslation()) return;
        if (controller.signal.aborted) break;

        out.push(response.translatedText);
        provider = response.provider ?? provider;
        detected = response.detectedSourceLanguage ?? detected;
        setTranslation(out.join('\n\n'));
        setTranslateProgress({ completed: index + 1, total: chunks.length });
      }

      if (!ownsTranslation()) return;
      if (controller.signal.aborted) {
        setTranslateState('cancelled');
        setTranslateMeta(
          zh
            ? `已停止，保留已完成的 ${out.length}/${chunks.length} 段译文`
            : `Stopped — kept ${out.length} of ${chunks.length} completed chunks`,
        );
        return;
      }

      setTranslateMeta(
        [
          detected ? (zh ? `原文语言 ${detected}` : `Source ${detected}`) : null,
          provider ? (zh ? `翻译通道 ${provider}` : `Provider ${provider}`) : null,
          zh ? `完整译文 · ${chunks.length} 段` : `Complete · ${chunks.length} chunks`,
        ].filter(Boolean).join(' · ') || null,
      );
      setTranslateState('idle');
    } catch (error) {
      if (!ownsTranslation()) return;
      if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {
        setTranslateState('cancelled');
        setTranslateMeta(
          zh
            ? `已停止，保留已完成的 ${out.length}/${chunks.length} 段译文`
            : `Stopped — kept ${out.length} of ${chunks.length} completed chunks`,
        );
      } else {
        setTranslateState('error');
        setTranslateError(error instanceof Error ? error.message : zh ? '翻译失败' : 'Translation failed');
        if (out.length > 0) {
          setTranslateMeta(
            zh
              ? `中断于第 ${out.length}/${chunks.length} 段，已保留前面完成的译文`
              : `Stopped at chunk ${out.length}/${chunks.length}; completed translation is preserved`,
          );
        }
      }
    } finally {
      if (translationAbortRef.current === controller) translationAbortRef.current = null;
    }
  };

  const understandExtract = useMemo(() => {
    const lines: string[] = [];
    if (result?.aiSummary) lines.push(result.aiSummary);
    if (result?.whySelected) lines.push(`${zh ? '为什么选中' : 'Why selected'}：${result.whySelected}`);
    if (doc?.headings?.length) lines.push(`${zh ? '章节' : 'Headings'}：${doc.headings.slice(0, 12).join(' / ')}`);
    if (doc?.description) lines.push(doc.description);
    return lines.join('\n\n');
  }, [result, doc, zh]);

  useEffect(() => {
    if (mode === 'understand' && !note && understandExtract) setNote(understandExtract);
  }, [mode, understandExtract, note]);

  const openSave = (kind: SaveToLibraryInput['kind'], content?: string) => {
    setSaveInitial({
      url,
      title: doc?.title || title || url,
      author: doc?.author,
      publishedAt: doc?.publishedAt ?? result?.publishedAt,
      source: doc?.discoverySource && doc.discoverySource !== 'unknown'
        ? doc.discoverySource
        : result?.discoverySource ?? doc?.domain ?? result?.domain ?? '',
      kind,
      content,
    });
  };

  const onModeKeyDown = (e: React.KeyboardEvent, index: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    const next = MODES[(index + dir + MODES.length) % MODES.length];
    onModeChange(next.id);
    document.getElementById(`os-mode-${next.id}`)?.focus();
  };

  const readerBodyStyle: React.CSSProperties = {
    fontFamily: settings.font === 'serif' ? 'var(--os-font-reader-serif)' : 'var(--os-font-reader-sans)',
    fontSize: settings.size,
    lineHeight: settings.leading,
    maxWidth: settings.width === 'narrow' ? 'var(--os-reader-max)' : 'var(--os-reader-max-wide)',
  };

  return (
    <div>
      <div className="os-mode-tabs" role="tablist" aria-label={zh ? '阅读模式' : 'Reader modes'}>
        {MODES.map((m, i) => (
          <button
            key={m.id}
            id={`os-mode-${m.id}`}
            type="button"
            role="tab"
            aria-selected={mode === m.id}
            tabIndex={mode === m.id ? 0 : -1}
            className="os-mode-tab"
            onClick={() => onModeChange(m.id)}
            onKeyDown={(e) => onModeKeyDown(e, i)}
          >
            {m.label}
            {zh && <span style={{ fontWeight: 400, marginInlineStart: 4 }}>{m.zh}</span>}
          </button>
        ))}
      </div>

      <div className="os-web-viewport">
        {mode === 'original' && (
          <>
            <div className="os-toolbar" style={{ padding: '10px 12px', borderBottom: '1px solid var(--os-border)' }}>
              <span style={{ fontSize: 13, color: 'var(--os-text-2)', minWidth: 0, overflowWrap: 'anywhere' }}>
                {zh
                  ? '原网页 · 安全隔离内嵌（不带 ONE 登录态与令牌；需登录的网站请打开原站）'
                  : 'Original page · isolated embed (no ONE login or token; open the original site to sign in)'}
              </span>
              <span className="os-spacer" />
              <a className="os-tool-btn" href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={15} aria-hidden="true" />
                {zh ? '打开原站' : 'Open original'}
              </a>
            </div>
            {frameSlow && !frameLoaded && (
              <div className="os-notice" role="status" style={{ margin: 12 }}>
                {zh
                  ? '页面迟迟没有加载出来：该站可能不允许内嵌（X-Frame-Options / CSP 拒绝），ONE 不会假装支持。'
                  : 'This page is not loading — the site may refuse embedding (X-Frame-Options / CSP). ONE will not pretend otherwise.'}
                <div>
                  <a className="os-action" href={url} target="_blank" rel="noopener noreferrer">
                    {zh ? '打开原站' : 'Open original site'}
                  </a>
                  <button type="button" className="os-action" onClick={() => onModeChange('reader')}>
                    {zh ? '试试阅读模式' : 'Try Reader'}
                  </button>
                </div>
              </div>
            )}
            <iframe
              key={`${url}-${frameKey}`}
              ref={frameRef}
              className="os-web-frame"
              src={url}
              title={title || url}
              sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
              referrerPolicy="no-referrer"
              loading="lazy"
              onLoad={() => setFrameLoaded(true)}
            />
          </>
        )}

        {mode !== 'original' && (
          <div className="os-reader" data-reader-theme={settings.theme} dir={isRtl ? 'rtl' : undefined}>
            <div className="os-reader-progress" aria-hidden="true">
              <span style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <div className="os-reader-scroll" ref={scrollRef} onScroll={handleScroll}>
              <div className="os-reader-body" style={readerBodyStyle}>
                <h2 className="os-reader-title">{doc?.title || title || url}</h2>
                {byline.length > 0 && (
                  <div className="os-reader-byline">
                    {byline.map((b) => <span key={b}>{b}</span>)}
                    <a href={url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--os-seal)' }}>
                      {zh ? '原网页' : 'Original'}
                    </a>
                  </div>
                )}

                {docState === 'loading' && (
                  <p role="status">{zh ? '正在读取 ONE 索引里的抽取正文…' : 'Loading extracted text from ONE Index…'}</p>
                )}
                {docState === 'error' && docError && (
                  <div className="os-notice" role="alert">{docError}</div>
                )}

                {mode === 'reader' && (
                  <>
                    {readerText.kind === 'summary' && (
                      <div className="os-notice" role="status">
                        {zh
                          ? 'ONE 索引还没有这篇的抽取全文，下面只是搜索结果摘要，不是全文。'
                          : 'ONE Index has no extracted full text yet — below is only the search summary.'}
                      </div>
                    )}
                    {readerText.kind === 'none' && docState !== 'loading' && (
                      <div className="os-notice" role="status">
                        {zh
                          ? '这个网址还没有被 ONE 爬虫抽取过，阅读模式暂时没有正文。可以先看原网页，或把它存入书库。'
                          : 'This URL has not been extracted by ONE Crawler yet, so Reader has no text. View the original page, or save it to your library.'}
                        <div>
                          <button type="button" className="os-action" onClick={() => onModeChange('original')}>
                            {zh ? '回到原网页' : 'Back to original'}
                          </button>
                        </div>
                      </div>
                    )}
                    {paragraphs.map((p, i) => <p key={i}>{p}</p>)}
                    {doc?.truncated && (
                      <div className="os-notice" role="status">
                        {zh
                          ? `后端目前只返回抽取正文的前 ${doc.content.length} 字（全文约 ${doc.contentLength} 字），其余请看原网页。`
                          : `The backend currently returns only the first ${doc.content.length} characters (full text ≈ ${doc.contentLength}). See the original page for the rest.`}
                      </div>
                    )}
                  </>
                )}

                {mode === 'translate' && (
                  <>
                    <div className="os-toolbar" style={{ marginBottom: 16 }}>
                      <span style={{ fontSize: 14 }}>
                        {zh ? '译成' : 'Translate to'}
                      </span>
                      <span className="os-seg" role="group" aria-label={zh ? '目标语言' : 'Target language'}>
                        {[['zh', '中文'], ['ar', 'العربية'], ['en', 'English']].map(([v, label]) => (
                          <button
                            key={v}
                            type="button"
                            aria-pressed={targetLang === v}
                            onClick={() => setTargetLang(v)}
                          >
                            {label}
                          </button>
                        ))}
                      </span>
                      {translateState === 'working' ? (
                        <button type="button" className="os-tool-btn" onClick={cancelTranslation}>
                          <Square size={14} aria-hidden="true" />
                          {zh ? '停止翻译' : 'Cancel'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="os-tool-btn"
                          disabled={!readerText.text}
                          onClick={() => void runTranslate()}
                        >
                          <Languages size={15} aria-hidden="true" />
                          {zh ? '开始翻译' : 'Translate'}
                        </button>
                      )}
                    </div>
                    {!readerText.text && docState !== 'loading' && (
                      <div className="os-notice" role="status">
                        {zh
                          ? '没有可翻译的抽取正文（这个网址还没被 ONE 爬虫抽取）。不假装翻译原网页。'
                          : 'No extracted text to translate yet. ONE will not pretend to translate the live page.'}
                      </div>
                    )}
                    {translateProgress && (
                      <div className="os-notice" role="status" aria-live="polite">
                        {zh
                          ? `翻译进度：${translateProgress.completed}/${translateProgress.total} 段`
                          : `Translation progress: ${translateProgress.completed}/${translateProgress.total} chunks`}
                      </div>
                    )}
                    {translateState === 'cancelled' && translateMeta && (
                      <div className="os-notice" role="status">{translateMeta}</div>
                    )}
                    {translateState === 'error' && translateError && (
                      <div className="os-notice" role="alert">{translateError}</div>
                    )}
                    {translateMeta && translateState !== 'cancelled' && (
                      <p style={{ fontSize: 13, color: 'var(--os-reader-text-2)' }}>{translateMeta}</p>
                    )}
                    {translation && (
                      <div dir={targetLang === 'ar' ? 'rtl' : undefined}>
                        {translation.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
                      </div>
                    )}
                  </>
                )}

                {mode === 'understand' && (
                  <>
                    <div className="os-notice" role="status">
                      {zh
                        ? 'AI 深度理解尚未接通到阅读器。下面是已有真实信息（AI 摘要/选中理由/章节）的整理，不是新生成的理解。'
                        : 'Deep AI understanding is not connected to the reader yet. Below is existing real information only.'}
                      {onNavigateTab && (
                        <div>
                          <button type="button" className="os-action" onClick={() => onNavigateTab('aihub')}>
                            {zh ? '去 AI 中心问这篇' : 'Ask in AI Center'}
                          </button>
                        </div>
                      )}
                    </div>
                    {understandExtract ? (
                      understandExtract.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)
                    ) : (
                      <p>{zh ? '这篇暂时没有 AI 摘要或章节信息。' : 'No AI summary or headings for this page yet.'}</p>
                    )}
                    <label className="os-field" style={{ marginTop: 16 }}>
                      <span>{zh ? '我的笔记（可存入书库）' : 'My note (can save to library)'}</span>
                      <textarea value={note} onChange={(e) => setNote(e.target.value)} />
                    </label>
                  </>
                )}
              </div>
            </div>

            <div className="os-reader-settings" aria-label={zh ? '阅读设置' : 'Reader settings'}>
              <span className="os-seg" role="group" aria-label={zh ? '字体' : 'Font'}>
                <button type="button" aria-pressed={settings.font === 'serif'} onClick={() => setSettings((s) => ({ ...s, font: 'serif' }))}>
                  {zh ? '衬线' : 'Serif'}
                </button>
                <button type="button" aria-pressed={settings.font === 'sans'} onClick={() => setSettings((s) => ({ ...s, font: 'sans' }))}>
                  {zh ? '无衬线' : 'Sans'}
                </button>
              </span>
              <span className="os-seg" role="group" aria-label={zh ? '字号' : 'Font size'}>
                <button type="button" aria-label={zh ? '减小字号' : 'Smaller'} onClick={() => setSettings((s) => ({ ...s, size: Math.max(14, s.size - 1) }))}>A−</button>
                <button type="button" aria-label={zh ? '增大字号' : 'Larger'} onClick={() => setSettings((s) => ({ ...s, size: Math.min(24, s.size + 1) }))}>A+</button>
              </span>
              <span className="os-seg" role="group" aria-label={zh ? '行距' : 'Line height'}>
                {[1.6, 1.85, 2.1].map((v) => (
                  <button key={v} type="button" aria-pressed={settings.leading === v} onClick={() => setSettings((s) => ({ ...s, leading: v }))}>
                    {v.toFixed(2).replace(/0$/, '')}
                  </button>
                ))}
              </span>
              <span className="os-seg" role="group" aria-label={zh ? '宽度' : 'Width'}>
                <button type="button" aria-pressed={settings.width === 'narrow'} onClick={() => setSettings((s) => ({ ...s, width: 'narrow' }))}>
                  {zh ? '窄' : 'Narrow'}
                </button>
                <button type="button" aria-pressed={settings.width === 'wide'} onClick={() => setSettings((s) => ({ ...s, width: 'wide' }))}>
                  {zh ? '宽' : 'Wide'}
                </button>
              </span>
              <span className="os-seg" role="group" aria-label={zh ? '主题' : 'Theme'}>
                {([['paper', zh ? '纸' : 'Paper'], ['light', zh ? '浅' : 'Light'], ['dark', zh ? '深' : 'Dark']] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={settings.theme === v} onClick={() => setSettings((s) => ({ ...s, theme: v }))}>
                    {label}
                  </button>
                ))}
              </span>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="os-tool-btn"
                onClick={() => {
                  const sel = window.getSelection()?.toString().trim();
                  void copyText(sel || (mode === 'translate' && translation ? translation : readerText.text), sel ? (zh ? '选中文字' : 'selection') : (zh ? '全文' : 'full text'));
                }}
              >
                <Copy size={15} aria-hidden="true" />
                {zh ? '复制' : 'Copy'}
              </button>
              <button
                type="button"
                className="os-tool-btn"
                onClick={() => {
                  if (mode === 'translate' && translation) openSave('translation', translation);
                  else if (mode === 'understand') openSave('ai-note', note || understandExtract);
                  else openSave('article', readerText.text || undefined);
                }}
              >
                <Library size={15} aria-hidden="true" />
                {zh ? '存书库' : 'Save'}
              </button>
              {copyNote && <span role="status">{copyNote}</span>}
              <span aria-label={zh ? '阅读进度' : 'Reading progress'}>{Math.round(progress * 100)}%</span>
            </div>
          </div>
        )}
      </div>

      {saveInitial && (
        <SaveToLibraryDialog
          initial={saveInitial}
          lang={lang}
          onClose={() => setSaveInitial(null)}
        />
      )}
    </div>
  );
}
