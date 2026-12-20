// 六背景可选（Boss 2026-12-14 选定）：默认现版化隆黄河水墨，其余六种真图。
// 选择存 localStorage，html[data-one-bg] 驱动 index.css 的 body::before 背景层。
export type OneBgId = 'ink' | 'malachite' | 'deepsea' | 'rosewood' | 'porcelain' | 'pineink' | 'sakura';

export const ONE_BACKGROUNDS: { id: OneBgId; zh: string; en: string; thumb: string | null }[] = [
  { id: 'ink', zh: '黄河水墨', en: 'Ink', thumb: '/ink-hometown-bg-sm.jpg' },
  { id: 'malachite', zh: '孔雀石绿', en: 'Malachite', thumb: '/bg/malachite-thumb.webp' },
  { id: 'deepsea', zh: '深海珍珠', en: 'Deep Sea', thumb: '/bg/deepsea-thumb.webp' },
  { id: 'rosewood', zh: '紫檀木纹', en: 'Rosewood', thumb: '/bg/rosewood-thumb.webp' },
  { id: 'porcelain', zh: '青花瓷', en: 'Porcelain', thumb: '/bg/porcelain-thumb.webp' },
  { id: 'pineink', zh: '松烟墨', en: 'Pine Ink', thumb: '/bg/pineink-thumb.webp' },
  { id: 'sakura', zh: '樱花雾', en: 'Sakura', thumb: '/bg/sakura-thumb.webp' },
];

const KEY = 'one-home-bg-v1';
const IDS = new Set(ONE_BACKGROUNDS.map((b) => b.id));

export function getOneBackground(): OneBgId {
  try {
    const v = localStorage.getItem(KEY) as OneBgId | null;
    if (v && IDS.has(v)) return v;
  } catch { /* ignore */ }
  return 'ink';
}

export function applyOneBackground(id: OneBgId, remember = true) {
  const next = IDS.has(id) ? id : 'ink';
  if (next === 'ink') document.documentElement.removeAttribute('data-one-bg');
  else document.documentElement.dataset.oneBg = next;
  if (remember) {
    try { localStorage.setItem(KEY, next); } catch { /* ignore */ }
  }
  window.dispatchEvent(new CustomEvent('one-bg-change', { detail: next }));
  return next;
}
