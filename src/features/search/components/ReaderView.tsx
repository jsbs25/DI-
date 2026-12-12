import React, { useEffect, useRef, useState } from 'react';
import '../styles/tokens.css';
import '../styles/search.css';
import '../styles/origin.css';

type UiLang = 'zh' | 'en' | 'ar';

export interface ReaderViewProps {
  url: string;
  title: string;
  documentId?: string;
  lang: UiLang;
  onNavigateTab?: (tab: string) => void;
}

/**
 * The browser viewport shows the original page only.
 * It does not pretend every third-party site can be embedded: sites that block
 * framing receive a compact, honest fallback with an original-site link.
 */
export function ReaderView({ url, title, lang }: ReaderViewProps) {
  const zh = lang === 'zh';
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameLoaded, setFrameLoaded] = useState(false);
  const [frameSlow, setFrameSlow] = useState(false);

  useEffect(() => {
    setFrameLoaded(false);
    setFrameSlow(false);
    const timer = window.setTimeout(() => setFrameSlow(true), 8000);
    return () => window.clearTimeout(timer);
  }, [url]);

  useEffect(() => {
    frameRef.current?.setAttribute('credentialless', '');
  }, [url]);

  return (
    <div
      className="os-web-viewport"
      style={{
        marginTop: 12,
        minHeight: 'calc(100dvh - var(--one-topbar-h, 0px) - 92px)',
        flex: 1,
      }}
    >
      {frameSlow && !frameLoaded && (
        <div className="px-4 py-3 text-sm" role="status" style={{ color: 'var(--os-text-2)' }}>
          {zh
            ? '这个网站可能不允许嵌入。'
            : lang === 'ar'
              ? 'قد يمنع هذا الموقع عرضه داخل الصفحة.'
              : 'This website may block embedded viewing.'}
          {' '}
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="underline underline-offset-2"
            style={{ color: 'var(--os-seal)' }}
          >
            {zh ? '打开原网站' : lang === 'ar' ? 'افتح الموقع الأصلي' : 'Open original site'}
          </a>
        </div>
      )}
      <iframe
        ref={frameRef}
        className="os-web-frame"
        src={url}
        title={title || url}
        sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        loading="eager"
        onLoad={() => setFrameLoaded(true)}
      />
    </div>
  );
}

export default ReaderView;
