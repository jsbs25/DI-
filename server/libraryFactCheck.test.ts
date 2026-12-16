import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractGroundedWebSources,
  normalizeVerdict,
  parseStructuredFactCheckPayload,
  runLibraryFactCheck,
  verdictLabelFor,
} from './libraryFactCheck.ts';
import { simplifyDictionaryEntry, type AuthoritativeDictionaryEntry } from './dictionaryService.ts';

test('normalizeVerdict maps English/Chinese aliases into canonical 5-state verdicts', () => {
  assert.equal(normalizeVerdict('verified'), 'verified');
  assert.equal(normalizeVerdict('已证实'), 'verified');
  assert.equal(normalizeVerdict('partially_verified'), 'partially_verified');
  assert.equal(normalizeVerdict('部分属实'), 'partially_verified');
  assert.equal(normalizeVerdict('disputed'), 'disputed');
  assert.equal(normalizeVerdict('存疑'), 'disputed');
  assert.equal(normalizeVerdict('opinion'), 'opinion');
  assert.equal(normalizeVerdict('作者观点'), 'opinion');
  assert.equal(normalizeVerdict('unknown-token'), 'insufficient');
});

test('verdictLabelFor returns Simplified Chinese labels by default', () => {
  assert.equal(verdictLabelFor('verified', 'zh'), '已证实');
  assert.equal(verdictLabelFor('partially_verified', 'zh'), '部分属实 / 需结合语境');
  assert.equal(verdictLabelFor('disputed', 'zh'), '存疑 / 存在争议或出入');
  assert.equal(verdictLabelFor('opinion', 'zh'), '属作者观点或修辞');
  assert.equal(verdictLabelFor('insufficient', 'zh'), '证据不足 / 暂无法定论');
});

test('extractGroundedWebSources extracts deduplicated url_citation links', () => {
  const sources = extractGroundedWebSources({
    steps: [
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            annotations: [
              { type: 'url_citation', url: 'https://plato.stanford.edu/entries/aristotle/', title: 'Stanford Encyclopedia' },
              { type: 'url_citation', url: 'https://plato.stanford.edu/entries/aristotle/', title: 'Duplicate' },
              { type: 'url_citation', url: 'javascript:alert(1)', title: 'Unsafe' },
              { type: 'url_citation', url: 'https://www.britannica.com/biography/Ibn-Khaldun', title: 'Britannica' },
            ],
          },
        ],
      },
    ],
  });

  assert.equal(sources.length, 2);
  assert.equal(sources[0].domain, 'plato.stanford.edu');
  assert.equal(sources[1].domain, 'britannica.com');
});

test('parseStructuredFactCheckPayload parses JSON and normalizes Traditional Chinese to Simplified Chinese', () => {
  const raw = JSON.stringify({
    verdict: 'partially_verified',
    summary: '該書關於歷史事件的敘述大體準確，但時間細節略有出入。',
    bookBasis: '原文認為該制度形成於十四世紀末。',
    factVsOpinion: '史實部分可查證，評價屬於作者主觀觀點。',
    claims: [
      {
        claim: '伊本·赫勒敦完成《歷史緒論》於 1377 年。',
        verdict: 'verified',
        explanation: '學界普遍認同初稿完成於 1377 年。',
      },
    ],
  });

  const parsed = parseStructuredFactCheckPayload(raw, 'zh');
  assert.ok(parsed, 'parsed payload should not be null');
  assert.equal(parsed.verdict, 'partially_verified');
  assert.ok(!parsed.summary.includes('該'));
  assert.ok(!parsed.summary.includes('敘'));
  assert.ok(parsed.summary.includes('历史'));
  assert.equal(parsed.claims.length, 1);
  assert.equal(parsed.claims[0].verdict, 'verified');
  assert.ok(parsed.claims[0].explanation.includes('学界'));
});

test('runLibraryFactCheck uses grounded runner and returns webGrounded=true with Simplified Chinese', async () => {
  const result = await runLibraryFactCheck({
    passage: '伊本·赫勒敦在 1377 年完成了《历史绪论》初稿。',
    bookTitle: '历史绪论',
    lang: 'zh',
    _testGroundedRunner: async () => ({
      text: JSON.stringify({
        verdict: 'verified',
        summary: '該陳述與權威史料一致。',
        bookBasis: '選段明確提及 1377 年完成初稿。',
        factVsOpinion: '此處為可核驗的歷史事實。',
        claims: [
          {
            claim: '《歷史緒論》初稿成書於 1377 年。',
            verdict: 'verified',
            explanation: '多部百科全書與學術文獻均記載為 1377 年。',
          },
        ],
      }),
      sources: [
        {
          title: 'Ibn Khaldun — Britannica',
          url: 'https://www.britannica.com/biography/Ibn-Khaldun',
          domain: 'britannica.com',
        },
      ],
    }),
  });

  assert.equal(result.webGrounded, true);
  assert.equal(result.verdict, 'verified');
  assert.equal(result.verdictLabel, '已证实');
  assert.equal(result.webSources.length, 1);
  assert.ok(result.summary.includes('权威'));
  assert.ok(!result.summary.includes('權威'));
  assert.ok(result.bookBasis.includes('选段'));
  assert.equal(result.claims.length, 1);
});

test('simplifyDictionaryEntry deterministically converts Traditional Chinese fields to Simplified Chinese', () => {
  const entry: AuthoritativeDictionaryEntry = {
    word: 'epistemology',
    lemma: 'epistemology',
    language: 'en',
    wordForms: ['epistemological'],
    etymology: '源自希臘語 epistēmē（知識）與 logos（學說）。',
    usageNote: '常見於哲學與社會科學文獻。',
    contextMeaning: '此處指代人類認識論的基礎框架。',
    senses: [
      {
        partOfSpeech: '名詞',
        guideword: '哲學',
        definitionEn: 'The theory of knowledge.',
        definitionZh: '認識論；知識論。',
        examples: [{ en: 'Epistemology studies knowledge.', zh: '認識論研究知識的來源。' }],
      },
    ],
    collocations: [{ phrase: 'epistemological framework', zh: '認識論框架' }],
    synonyms: [],
    antonyms: [],
    related: [],
    sources: ['Test'],
  };

  const simplified = simplifyDictionaryEntry(entry);
  assert.ok(simplified.etymology?.includes('希腊语'));
  assert.ok(simplified.usageNote?.includes('哲学'));
  assert.ok(simplified.contextMeaning?.includes('认识论'));
  assert.equal(simplified.senses[0].partOfSpeech, '名词');
  assert.equal(simplified.senses[0].definitionZh, '认识论；知识论。');
  assert.equal(simplified.senses[0].examples[0].zh, '认识论研究知识的来源。');
  assert.equal(simplified.collocations[0].zh, '认识论框架');
});
