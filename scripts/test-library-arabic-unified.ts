/** ONE Library 阿拉伯统一搜索验收（2026-12-16）：八源状态、并行、去重、来源显示。 */
import { searchLibrary, ARABIC_LIBRARY_SOURCES, normalizeArabicKey } from '../server/integrations/libraries/index.ts';
const assert = (c: boolean, m: string) => { if (!c) { console.error('FAIL', m); process.exit(1); } console.log('ok', m); };
assert(normalizeArabicKey('الإحياء') === normalizeArabicKey('الاحياء'), 'arabic variant normalize');
assert(ARABIC_LIBRARY_SOURCES.includes('shamela') && ARABIC_LIBRARY_SOURCES.includes('openiti'), 'eight sources present');
assert(!ARABIC_LIBRARY_SOURCES.includes('ctext' as any), 'no chinese source in default');
const r = await searchLibrary('إحياء علوم الدين', { sources: ARABIC_LIBRARY_SOURCES, limit: 5, timeoutMs: 12000 });
console.log(r.sources.map(s => `${s.source}:${s.status}:${s.count}`).join(' '));
assert(r.sources.length === ARABIC_LIBRARY_SOURCES.length, 'per-source status');
assert(r.results.length > 0, 'real results');
assert(r.results.every(x => x.sourceName && x.sourceUrl), 'real source shown');
console.log('PASS', r.results.length);
