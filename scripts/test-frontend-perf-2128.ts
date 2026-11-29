// 前端性能深查回归（2026-11-29 每小时检查 21:28）：
// ① livekit-client 不得静态值导入（首屏预加载 540KB 通话库），须动态加载
// ② PWA 预缓存只留外壳白名单（此前全量 glob 实测 70 条 7.5MB）
// ③ CompanionAvatar 三条 rAF 循环须有不可见暂停守卫（隐藏挂载空转耗电）
// ④ favicon.svg 内嵌图不得回到 90KB 级
// 运行：npx tsx scripts/test-frontend-perf-2128.ts
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(path.join(root, p), 'utf8');

let pass = 0;
let fail = 0;
const check = (name: string, ok: boolean, extra = '') => {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; console.log(`  ✗ ${name} ${extra}`); }
};

console.log('① LiveKit 按需加载');
const media = read('src/services/calls/media.ts');
check('media.ts 无 livekit-client 静态值导入', !/^import\s*\{[^}]*\}\s*from\s*'livekit-client'/m.test(media.replace(/import type[\s\S]*?from 'livekit-client';/, '')));
check('media.ts 有动态 import 加载器', media.includes("import('livekit-client')") && media.includes('loadLiveKit'));
check('建连前 await loadLiveKit', media.includes('await loadLiveKit()'));
check('同步路径用 LK_SOURCE 字面量', media.includes('LK_SOURCE.Camera') && !media.includes('Track.Source.'));

console.log('② PWA 预缓存外壳白名单');
const vite = read('vite.config.ts');
check('globPatterns 为白名单（含 index 主包）', vite.includes("'assets/index-*.js'"));
check('不再全量 glob js', !vite.includes("'**/*.{js,css,html,ico,png,svg,woff,woff2}'"));
check('woff 双份字体不进预缓存', !/'[^']*\.woff'/.test(vite) && vite.includes("'assets/*.woff2'"));
check('分享封面不进预缓存', !vite.includes("'earth-one-cover.jpg',\n              ],"));
check('JS/CSS 运行时缓存已配', vite.includes("cacheName: 'one-assets'"));

console.log('③ 头像不可见暂停');
const avatar = read('src/components/ai/CompanionAvatar.tsx');
check('有 IntersectionObserver 可见性跟踪', avatar.includes('IntersectionObserver') && avatar.includes('avatarInViewRef'));
check('三条 rAF 循环均有暂停守卫', (avatar.match(/avatarPaused\(\)/g) || []).length >= 4);
check('根节点挂 rootRef', avatar.includes('ref={rootRef}'));

console.log('④ favicon 体积');
const faviconBytes = statSync(path.join(root, 'public/favicon.svg')).size;
check('favicon.svg < 20KB', faviconBytes < 20 * 1024, `${faviconBytes}B`);

console.log(`\n结果：${pass} 过 / ${fail} 败`);
process.exit(fail ? 1 : 0);
