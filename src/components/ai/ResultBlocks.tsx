import React from 'react';
import { FileText, Globe, Star } from 'lucide-react';
import type { AIResultBlock } from '../../utils/aiStream.ts';

/**
 * ONE NEXT §6.4 结构化结果块渲染（预定义安全组件）：
 * 数据来自服务端 done 载荷的 blocks（真实产物派生），不执行任何生成内容。
 */

export type ResultBlock = AIResultBlock;

export const ResultBlocks: React.FC<{
  blocks: ResultBlock[];
  isZh?: boolean;
  onOpenSource?: (url: string) => void;
  onOpenMovie?: (item: { id: number; mediaType: 'movie' | 'tv'; title: string }) => void;
  onOpenFile?: (name: string) => void;
}> = ({ blocks, isZh = true, onOpenSource, onOpenMovie, onOpenFile }) => {
  if (!blocks?.length) return null;
  return (
    <div className="mt-3 space-y-3">
      {blocks.map((block, bi) => {
        if (block.type === 'search-results') {
          return (
            <div key={bi}>
              <p className="mb-1.5 text-[11px] font-medium tracking-wide" style={{ color: 'var(--i2-text-tertiary)' }}>
                {isZh ? `来源 · ${block.items.length}` : `Sources · ${block.items.length}`}
              </p>
              <div className="space-y-1.5">
                {block.items.map((item, ii) => (
                  <button
                    key={`${item.url}_${ii}`}
                    type="button"
                    onClick={() => onOpenSource?.(item.url)}
                    className="flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left text-xs cursor-pointer"
                    style={{ borderColor: 'var(--i2-separator, var(--i2-border))', background: 'var(--i2-surface)' }}
                  >
                    <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.title}</span>
                      {item.snippet && (
                        <span className="mt-0.5 line-clamp-2 block text-[11px] leading-relaxed" style={{ color: 'var(--i2-text-tertiary)' }}>
                          {item.snippet}
                        </span>
                      )}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          );
        }
        if (block.type === 'info-cards') {
          return (
            <div key={bi} className="flex gap-2.5 overflow-x-auto pb-1">
              {block.items.map((item) => (
                <button
                  key={`${item.mediaType}-${item.id}`}
                  type="button"
                  onClick={() => onOpenMovie?.(item)}
                  className="w-[92px] shrink-0 text-left cursor-pointer"
                >
                  {item.posterUrl ? (
                    <img
                      src={item.posterUrl}
                      alt={item.title}
                      loading="lazy"
                      className="aspect-[2/3] w-full rounded-lg border object-cover"
                      style={{ borderColor: 'var(--i2-separator, var(--i2-border))' }}
                    />
                  ) : (
                    <span
                      className="flex aspect-[2/3] w-full items-center justify-center rounded-lg border px-2 text-center text-[11px]"
                      style={{ borderColor: 'var(--i2-separator, var(--i2-border))', background: 'var(--i2-surface)' }}
                    >
                      {item.title}
                    </span>
                  )}
                  <span className="mt-1 block truncate text-[11px] font-medium">{item.title}</span>
                  <span className="flex items-center gap-1 text-[10px]" style={{ color: 'var(--i2-text-tertiary)' }}>
                    {item.year}
                    {item.rating > 0 && (
                      <>
                        <Star className="h-2.5 w-2.5" aria-hidden="true" />
                        {item.rating.toFixed(1)}
                      </>
                    )}
                  </span>
                </button>
              ))}
            </div>
          );
        }
        if (block.type === 'file') {
          return (
            <button
              key={bi}
              type="button"
              onClick={() => onOpenFile?.(block.name)}
              className="flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left cursor-pointer"
              style={{ borderColor: 'var(--i2-separator, var(--i2-border))', background: 'var(--i2-surface)' }}
            >
              <FileText className="h-4 w-4 shrink-0" style={{ color: 'var(--i2-brand)' }} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{block.name}</span>
                <span className="block text-[11px]" style={{ color: 'var(--i2-text-tertiary)' }}>
                  {isZh ? '在小电脑打开' : 'Open in Computer'}
                  {typeof block.size === 'number' && block.size > 0 ? ` · ${(block.size / 1024).toFixed(1)} KB` : ''}
                </span>
              </span>
            </button>
          );
        }
        return null;
      })}
    </div>
  );
};
