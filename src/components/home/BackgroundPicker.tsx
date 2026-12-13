import React, { useEffect, useState } from 'react';
import { ONE_BACKGROUNDS, applyOneBackground, getOneBackground, type OneBgId } from '../../utils/oneBackground.ts';

// 庭院背景选择：默认黄河水墨 + 六种可选，横滑缩略图，点选即换并记住。
export const BackgroundPicker: React.FC<{ lang?: string }> = ({ lang }) => {
  const [current, setCurrent] = useState<OneBgId>(() => getOneBackground());
  useEffect(() => {
    const onChange = (e: Event) => setCurrent((e as CustomEvent<OneBgId>).detail);
    window.addEventListener('one-bg-change', onChange);
    return () => window.removeEventListener('one-bg-change', onChange);
  }, []);
  const isZh = lang !== 'en' && lang !== 'ar';
  return (
    <section aria-label={isZh ? '背景' : 'Background'} className="w-full">
      <div className="mb-2 flex items-baseline justify-between px-0.5">
        <h2 className="text-[13px] font-medium tracking-[0.08em] text-[color:var(--color-one-text-muted)]">
          {isZh ? '背景' : 'Background'}
        </h2>
        <span className="text-[12px] text-[color:var(--color-one-text-dim)]">
          {ONE_BACKGROUNDS.find((b) => b.id === current)?.[isZh ? 'zh' : 'en']}
        </span>
      </div>
      <div className="flex gap-2.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {ONE_BACKGROUNDS.map((bg) => {
          const on = current === bg.id;
          return (
            <button
              key={bg.id}
              type="button"
              aria-pressed={on}
              onClick={() => setCurrent(applyOneBackground(bg.id))}
              className="shrink-0 cursor-pointer text-center"
            >
              <img
                src={bg.thumb ?? ''}
                alt=""
                loading="lazy"
                className={`h-[76px] w-[54px] rounded-[14px] object-cover ${
                  on ? 'ring-2 ring-[#B8381F] ring-offset-2 ring-offset-transparent' : 'ring-1 ring-black/10'
                }`}
              />
              <span className={`mt-1.5 block text-[11.5px] leading-none ${on ? 'font-semibold text-[color:var(--color-one-text)]' : 'text-[color:var(--color-one-text-muted)]'}`}>
                {isZh ? bg.zh : bg.en}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
