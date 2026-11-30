// 音乐框路由作用域回归（Boss 2026-11-30 平板截图：图书馆页出现黑色视频框+底部播放条+伙伴小控制条）
// Boss 定版：「音乐里的这个框只能固定在音乐界面，不能胡乱来」
// ① GlobalMiniPlayer 非音乐页不得渲染可见悬浮播放条，只保留隐藏音频宿主（声音不断）
// ② 伙伴常驻 embed iframe 只许停靠音乐页 #venus-stage-slot，非音乐页不得可见停靠
// ③ 伙伴音乐控件条/音乐卡片只许在音乐页渲染；离开音乐页自动收起
// ④ 音乐页舞台槽位仍在（回音乐页框恢复）
// 运行：npx tsx scripts/test-music-box-route-scope.ts
import { readFileSync } from 'node:fs';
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

console.log('① GlobalMiniPlayer 路由作用域');
const mini = read('src/music/GlobalMiniPlayer.tsx');
check('无可见悬浮播放条容器（fixed 底栏已移除）', !mini.includes('fixed left-1/2 -translate-x-1/2 z-[53]'));
check('无播放条按钮 JSX（Pause/SkipForward 图标已移除）', !mini.includes('<Pause') && !mini.includes('<SkipForward'));
check('音乐页返回 null（全屏播放器在页面内）', mini.includes("currentTab === 'venus'"));
check('非音乐页仍保留隐藏音频 iframe 宿主', mini.includes('<iframe') && mini.includes('left: -9999'));
check('iframe 宿主不拦截指针、不可见', mini.includes("pointerEvents: 'none'") && mini.includes('opacity: 0'));

console.log('② 伙伴常驻 embed 只停靠音乐页舞台');
const companion = read('src/components/ai/HolographicAICompanion.tsx');
check('measure 只认 #venus-stage-slot', companion.includes("document.getElementById('venus-stage-slot')") && !companion.includes('popoverStageAnchorRef'));
check('非音乐页直接清 stageRect（无陈旧矩形残留）', companion.includes('!canRunAudioSession || !liveEmbedSrc || !isOnVenus'));
check('迷你视频开关已移除（showMiniVideo 无残留）', !companion.includes('showMiniVideo'));
check('非音乐页 iframe 保持 2x2 不可见态（音频继续、画面不渲染）', companion.includes("width: '2px'") && companion.includes('opacity: 0.01'));

console.log('③ 伙伴音乐控件只在音乐页');
check('音乐卡片只在音乐页渲染', companion.includes('isOnVenus && canRunAudioSession && musicPopoverOpen'));
check('离开音乐页自动收起音乐卡片', companion.includes('if (!isOnVenus || !canRunAudioSession)'));
const stripGates = (companion.match(/\{isOnVenus && canRunAudioSession && \(/g) || []).length;
check('两处控件条均已加音乐页作用域门', stripGates >= 2, `found=${stripGates}`);

console.log('④ 音乐页舞台槽位仍在');
const venus = read('src/universe/VenusMusicSpace.tsx');
check('VenusMusicSpace 仍渲染 #venus-stage-slot', venus.includes('id="venus-stage-slot"'));

console.log(`\n结果：${pass} 通过，${fail} 失败`);
process.exit(fail > 0 ? 1 : 0);
