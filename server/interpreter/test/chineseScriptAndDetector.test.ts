import test from 'node:test';
import assert from 'node:assert/strict';
import { toSimplifiedChinese, normalizeChineseScript } from '../chineseScript.ts';
import {
  detectSpokenLanguage,
  isOutOfPairHallucination,
  sanitizeAsrScriptArtifacts,
} from '../languageDetector.ts';

test('toSimplifiedChinese converts Traditional Chinese & Taiwan/HK phrases deterministically', () => {
  assert.equal(toSimplifiedChinese('即時翻譯軟體與語音辨識系統'), '实时翻译软件与语音识别系统');
  assert.equal(toSimplifiedChinese('繁體中文轉換為簡體中文'), '繁体中文转换为简体中文');
  assert.equal(toSimplifiedChinese('歡迎使用我們的語言學習中心'), '欢迎使用我们的语言学习中心');
});

test('normalizeChineseScript preserves Japanese text containing kana or ja lang tag', () => {
  const jpSentence = 'これは日本語の翻譯テストです。';
  assert.equal(normalizeChineseScript(jpSentence, 'ja'), jpSentence);
  assert.equal(normalizeChineseScript(jpSentence), jpSentence);
  assert.equal(normalizeChineseScript('這是一段繁體測試', 'zh'), '这是一段繁体测试');
  assert.equal(normalizeChineseScript('這是一段繁體測試'), '这是一段繁体测试');
});

test('detectSpokenLanguage recognizes single-character Chinese utterances in zh<->en pair', () => {
  const det1 = detectSpokenLanguage('好', 'zh', 'en');
  assert.equal(det1?.code, 'zh');
  const det2 = detectSpokenLanguage('对', 'zh', 'en');
  assert.equal(det2?.code, 'zh');
});

test('sanitizeAsrScriptArtifacts normalizes Traditional Chinese to Simplified Chinese', () => {
  assert.equal(sanitizeAsrScriptArtifacts('請問這個會議什麼時候開始？', 'zh'), '请问这个会议什么时候开始？');
});

test('isOutOfPairHallucination handles Vietnamese circumflex wordCount split properly', () => {
  assert.equal(isOutOfPairHallucination('Nhiều hôm', 'zh', 'en'), true);
  assert.equal(isOutOfPairHallucination('Hello everyone', 'zh', 'en'), false);
});
