import React from 'react';
import type { CategoryInfo, SearchCategoryId } from '../types';

export interface CategoryTabsProps {
  categories: CategoryInfo[];
  active: SearchCategoryId;
  lang: 'zh' | 'en' | 'ar';
  unsupportedLabel: string;
  onSelect: (id: SearchCategoryId) => void;
}

export function CategoryTabs({ categories, active, lang, unsupportedLabel, onSelect }: CategoryTabsProps) {
  return (
    <div className="os-tabs" role="tablist" aria-label="ONE SEARCH categories">
      {categories.map((cat) => {
        const label = lang === 'ar' ? cat.labelAr : lang === 'en' ? cat.labelEn : cat.labelZh;
        const selected = cat.id === active;
        return (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={selected}
            className="os-tab"
            onClick={() => onSelect(cat.id)}
          >
            {label}
            {cat.supported === false && <span className="os-tab-off">{unsupportedLabel}</span>}
          </button>
        );
      })}
    </div>
  );
}
