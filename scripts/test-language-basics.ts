/**
 * 语言基础 + 建议句缓存测试（2026-11-30 语言中心实时对话加速批次）
 *
 * 覆盖：
 * - 语言基础目录：阿语/英语各 8 节、首节内置字母；其他语言占位不可用
 * - 课程生成缓存：注入假生成器，首调生成、次调命中缓存（生成器只跑一次）、
 *   落盘后重置内存仍能读回；生成不足 5 条诚实返回 null 且不缓存
 * - normalizeBasicsItems：过滤空条目、上限 12
 * - 建议句缓存纯函数：键归一化、已展示过滤（不足 2 条返回 null）
 *
 * 真实性铁律：模型调用全部用注入的假生成器（沙箱无密钥），只验证管线与缓存
 * 纪律，绝不假装真实模型通过；真实生成质量待 Boss 环境实测。
 *
 * 运行：npx tsx scripts/test-language-basics.ts
 * 退出码：0 全过；1 有失败（逐项打印 PASS/FAIL）。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail = ''): void {
  if (cond) {
    passed += 1;
    console.log(`  PASS ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${detail ? ` —— ${detail}` : ''}`);
  }
}

async function main(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-basics-test-'));
  process.env.EARTH_ONE_DATA_DIR = tmpDir;

  const basics = await import('../server/languageBasics.ts');
  const coach = await import('../server/languageCoach.ts');

  console.log('[语言基础目录]');
  const ar = basics.getBasicsCatalog('ar');
  check('阿语目录可用', ar.available && ar.units.length === 8, `units=${ar.units.length}`);
  check('阿语首节是内置字母', ar.units[0]?.builtIn === true && ar.units[0]?.kind === 'letters');
  check('阿语含基础词/基础句/日常对话', ['words', 'sentences', 'dialogue'].every((k) => ar.units.some((u) => u.kind === k)));
  const en = basics.getBasicsCatalog('en');
  check('英语目录可用', en.available && en.units.length === 8, `units=${en.units.length}`);
  check('英语首节是内置字母', en.units[0]?.builtIn === true);
  const fr = basics.getBasicsCatalog('fr');
  check('法语占位不可用（不编造课程）', !fr.available && fr.units.length === 0);
  check('findBasicsUnit 命中', basics.findBasicsUnit('ar', 'ar-words-1')?.kind === 'words');
  check('findBasicsUnit 未命中返回 null', basics.findBasicsUnit('ar', 'nope') === null);
  check('findBasicsUnit 跨语言不串', basics.findBasicsUnit('en', 'ar-words-1') === null);

  console.log('[normalizeBasicsItems]');
  const normalized = basics.normalizeBasicsItems([
    { targetText: 'ماء', vocalizedText: 'مَاء', romanization: 'māʾ', translationZh: '水', noteZh: '' },
    { targetText: '', translationZh: '空' },
    { targetText: 'كتاب', translationZh: '' },
    null,
    'junk',
  ]);
  check('过滤空条目', normalized.length === 1 && normalized[0].targetText === 'ماء', `len=${normalized.length}`);
  const many = basics.normalizeBasicsItems(
    Array.from({ length: 20 }, (_, i) => ({ targetText: `w${i}`, translationZh: `词${i}` }))
  );
  check('上限 12 条', many.length === 12, `len=${many.length}`);

  console.log('[课程生成缓存]');
  let genCalls = 0;
  const fakeGen = async () => {
    genCalls += 1;
    return {
      introZh: '测试课',
      items: Array.from({ length: 10 }, (_, i) => ({
        targetText: `word${i}`,
        vocalizedText: `word${i}`,
        romanization: `word${i}`,
        translationZh: `词${i}`,
        noteZh: '',
      })),
    };
  };
  basics.__resetBasicsCacheForTest();
  const first = await basics.getBasicsUnit('ar', 'ar-words-1', fakeGen);
  check('首调生成成功', Boolean(first) && first?.cacheHit === false && first?.items.length === 10);
  const second = await basics.getBasicsUnit('ar', 'ar-words-1', fakeGen);
  check('次调命中缓存', second?.cacheHit === true);
  check('生成器只跑一次', genCalls === 1, `calls=${genCalls}`);
  basics.__resetBasicsCacheForTest();
  const third = await basics.getBasicsUnit('ar', 'ar-words-1', fakeGen);
  check('重置内存后落盘读回仍命中', third?.cacheHit === true && genCalls === 1, `calls=${genCalls}`);
  const builtIn = await basics.getBasicsUnit('ar', 'ar-letters', fakeGen);
  check('内置字母单元不走生成', builtIn === null);
  const unknown = await basics.getBasicsUnit('ar', 'nope', fakeGen);
  check('未知单元返回 null', unknown === null);
  const shortGen = async () => ({
    introZh: '',
    items: [{ targetText: 'x', vocalizedText: 'x', romanization: '', translationZh: '叉', noteZh: '' }],
  });
  const shortResult = await basics.getBasicsUnit('en', 'en-words-1', shortGen);
  check('生成不足 5 条诚实返回 null', shortResult === null);
  const shortRetry = await basics.getBasicsUnit('en', 'en-words-1', fakeGen);
  check('失败不缓存、重试可成功', Boolean(shortRetry) && shortRetry?.cacheHit === false);

  console.log('[建议句缓存纯函数]');
  check(
    '键归一化（大小写/空白）',
    coach.suggestionCacheKey(['ar', 'beginner', '  Hello   World ', '']) ===
      coach.suggestionCacheKey(['AR', 'BEGINNER', 'hello world', undefined])
  );
  const sug = (t: string) => ({ targetText: t, vocalizedText: t, romanization: '', translationZh: '', toneTagZh: '' });
  const three = [sug('a'), sug('b'), sug('c')];
  check('无已展示时全留', coach.filterFreshSuggestions(three, [])?.length === 3);
  check('过滤已展示后剩 2 条仍可用', coach.filterFreshSuggestions(three, ['a'])?.length === 2);
  check('过滤后不足 2 条返回 null', coach.filterFreshSuggestions(three, ['a', 'b']) === null);
  check('过滤大小写不敏感', coach.filterFreshSuggestions(three, ['A', 'B']) === null);

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log(`\n结果：${passed} 通过，${failed} 失败`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('测试运行失败：', err);
  process.exit(1);
});
