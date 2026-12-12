import React, { useEffect, useRef, useState } from 'react';
import { saveToLibrary } from '../services/originApi';
import type { SaveKind, SaveToLibraryInput } from '../types';

const KIND_OPTIONS: Array<{ value: SaveKind; zh: string; en: string; ar: string }> = [
  { value: 'website', zh: '网站', en: 'Website', ar: 'موقع' },
  { value: 'article', zh: '文章', en: 'Article', ar: 'مقال' },
  { value: 'pdf', zh: 'PDF', en: 'PDF', ar: 'PDF' },
  { value: 'research', zh: '研究材料', en: 'Research material', ar: 'مادة بحثية' },
  { value: 'bookmark', zh: '书签', en: 'Bookmark', ar: 'إشارة مرجعية' },
  { value: 'translation', zh: '译文', en: 'Translation', ar: 'ترجمة' },
  { value: 'ai-note', zh: 'AI 笔记', en: 'AI note', ar: 'ملاحظة AI' },
];

export interface SaveToLibraryDialogProps {
  initial: Partial<SaveToLibraryInput> & { url: string; title: string };
  lang: 'zh' | 'en' | 'ar';
  onClose: () => void;
  onSaved?: () => void;
}

/** 存书库表单：保留原 URL/标题/作者/日期/来源；调后端接口，失败如实报错。 */
export function SaveToLibraryDialog({ initial, lang, onClose, onSaved }: SaveToLibraryDialogProps) {
  const zh = lang === 'zh';
  const [url, setUrl] = useState(initial.url);
  const [title, setTitle] = useState(initial.title);
  const [author, setAuthor] = useState(initial.author ?? '');
  const [publishedAt, setPublishedAt] = useState(
    initial.publishedAt ? initial.publishedAt.slice(0, 10) : '',
  );
  const [source, setSource] = useState(initial.source ?? '');
  const [kind, setKind] = useState<SaveKind>(initial.kind ?? 'article');
  const [content, setContent] = useState(initial.content ?? '');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const firstRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    firstRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state === 'saving') return;
    if (!url.trim() || !title.trim()) {
      setState('error');
      setError(zh ? '原 URL 和标题不能为空（出处不可丢）。' : 'Original URL and title are required.');
      return;
    }
    setState('saving');
    setError(null);
    try {
      await saveToLibrary({
        url: url.trim(),
        title: title.trim(),
        author: author.trim() || undefined,
        publishedAt: publishedAt || undefined,
        source: source.trim() || (() => { try { return new URL(url.trim()).hostname; } catch { return 'ONE SEARCH'; } })(),
        content: content.trim() || undefined,
        kind,
      });
      setState('saved');
      onSaved?.();
      window.setTimeout(onClose, 900);
    } catch (err) {
      setState('error');
      setError(err instanceof Error ? err.message : zh ? '保存失败，没有存上。' : 'Save failed.');
    }
  };

  return (
    <div
      className="os-dialog-backdrop"
      role="presentation"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="os-dialog" role="dialog" aria-modal="true" aria-label={zh ? '存入书库' : 'Save to Library'}>
        <h2>{zh ? '存入书库' : lang === 'ar' ? 'حفظ في المكتبة' : 'Save to Library'}</h2>
        <p className="os-dialog-sub">
          {zh
            ? '存进你自己的书库，原 URL、作者、日期与来源一并保留。需要登录。'
            : 'Saved to your own library with the original URL, author, date and source. Login required.'}
        </p>
        <form onSubmit={submit}>
          <label className="os-field">
            <span>{zh ? '种类' : 'Kind'}</span>
            <select value={kind} onChange={(e) => setKind(e.target.value as SaveKind)}>
              {KIND_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o[lang]}</option>
              ))}
            </select>
          </label>
          <label className="os-field">
            <span>{zh ? '标题' : 'Title'}</span>
            <input ref={firstRef} value={title} onChange={(e) => setTitle(e.target.value)} required />
          </label>
          <label className="os-field">
            <span>{zh ? '原 URL（出处）' : 'Original URL'}</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} required dir="ltr" inputMode="url" />
          </label>
          <label className="os-field">
            <span>{zh ? '作者（可选）' : 'Author (optional)'}</span>
            <input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </label>
          <label className="os-field">
            <span>{zh ? '发布日期（可选）' : 'Published date (optional)'}</span>
            <input type="date" value={publishedAt} onChange={(e) => setPublishedAt(e.target.value)} />
          </label>
          <label className="os-field">
            <span>{zh ? '来源（域名 / 发现源）' : 'Source'}</span>
            <input value={source} onChange={(e) => setSource(e.target.value)} dir="ltr" />
          </label>
          <label className="os-field">
            <span>{zh ? '正文 / 笔记内容（可选）' : 'Content / note (optional)'}</span>
            <textarea value={content} onChange={(e) => setContent(e.target.value)} />
          </label>
          {state === 'error' && error && (
            <div className="os-notice" role="alert">{error}</div>
          )}
          {state === 'saved' && (
            <div className="os-notice" role="status">{zh ? '已存入书库。' : 'Saved to your library.'}</div>
          )}
          <div className="os-dialog-actions">
            <button type="button" className="os-tool-btn" onClick={onClose}>
              {zh ? '取消' : 'Cancel'}
            </button>
            <button type="submit" className="os-btn-primary" disabled={state === 'saving' || state === 'saved'}>
              {state === 'saving' ? (zh ? '保存中…' : 'Saving…') : zh ? '存入书库' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
