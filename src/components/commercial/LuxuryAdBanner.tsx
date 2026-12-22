import React, { useState, useEffect } from 'react';
import { Advertisement, Language } from '../../types/index.ts';
import { translations } from '../../i18n/translations.ts';
import { Cpu, ExternalLink } from 'lucide-react';

interface LuxuryAdBannerProps {
  lang: Language;
}

export const LuxuryAdBanner: React.FC<LuxuryAdBannerProps> = ({ lang }) => {
  const t = translations[lang];
  const [ads, setAds] = useState<Advertisement[]>([]);
  const [currentAdIndex, setCurrentAdIndex] = useState(0);

  useEffect(() => {
    fetch('/api/ads')
      .then(res => res.json())
      .then(data => {
        if (data.success && data.ads) {
          setAds(data.ads);
        }
      })
      .catch(err => console.warn('Ads fetch error:', err));
  }, []);

  if (ads.length === 0) return null;

  const currentAd = ads[currentAdIndex % ads.length];

  const handleClick = () => {
    fetch(`/api/ads/${currentAd.id}/click`, { method: 'POST' }).catch(() => {});
  };

  return (
    <aside className="w-full max-w-5xl mx-auto px-4 py-3">
      <div className="p-4 sm:p-5 bg-[var(--bg-paper)] border border-[var(--hairline-strong)] flex flex-col sm:flex-row items-center justify-between gap-4">
        <div className="flex items-center space-x-4">
          <img
            src={currentAd.imageUrl}
            alt={currentAd.brand}
            className="w-14 h-14 object-cover border border-[var(--hairline-strong)] shrink-0"
          />
          <div className="space-y-1">
            <div className="flex items-center space-x-2">
              <span className="atelier-mono text-[10px] uppercase tracking-[0.14em] px-2 py-0.5 border border-[var(--hairline-strong)] text-[var(--ink-stone)]">
                {t.sponsored}
              </span>
              <span className="text-xs font-medium text-[var(--ink-primary)]">{currentAd.brand}</span>
            </div>
            <p className="text-xs text-[var(--ink-primary)] font-medium">{currentAd.tagline}</p>
            <p className="text-[11px] text-[var(--ink-stone)] line-clamp-1">{currentAd.description}</p>
          </div>
        </div>

        <a
          href={currentAd.ctaUrl}
          onClick={handleClick}
          className="flex items-center space-x-1.5 px-4 py-2 bg-[var(--ink-primary)] hover:opacity-85 text-[var(--bg-paper)] text-xs tracking-[0.04em] shrink-0 cursor-pointer transition-opacity"
        >
          <span>{currentAd.ctaText}</span>
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      </div>
    </aside>
  );
};
