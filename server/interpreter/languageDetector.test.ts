import assert from 'node:assert/strict';
import test from 'node:test';
import { detectArabicDialectHint, resolveBidirectionalRoute } from './languageDetector.ts';

test('recognizes common Jordanian and Levantine speech markers', () => {
  for (const phrase of ['شو الأخبار؟', 'بدي أروح هسا', 'هاظ مش مناسب', 'وينك؟', 'إشي منيح']) {
    assert.equal(detectArabicDialectHint(phrase), 'ar-JO', phrase);
  }
});

test('keeps Egyptian and Gulf dialect hints distinct', () => {
  assert.equal(detectArabicDialectHint('إزيك؟ عايز أروح دلوقتي'), 'ar-EG');
  assert.equal(detectArabicDialectHint('وش أخبارك؟ أبي أروح الحين'), 'ar-SA');
});

test('keeps formal Arabic as MSA when no colloquial marker is present', () => {
  assert.equal(detectArabicDialectHint('السلام عليكم ورحمة الله وبركاته'), 'ar-MSA');
});

test('carries the detected Jordanian dialect into bidirectional translation routing', () => {
  const route = resolveBidirectionalRoute({
    text: 'بدي أروح هسا',
    langA: 'zh',
    langB: 'ar',
  });
  assert.equal(route.dir, 'B');
  assert.equal(route.sourceLanguage, 'ar');
  assert.equal(route.targetLanguage, 'zh');
  assert.equal(route.dialectHint, 'ar-JO');
});
