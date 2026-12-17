import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createToolReceipt,
  guardClaimsWithReceipts,
  summarizeArgsForReceipt,
} from './toolReceipts.ts';

const now = Date.now();
const searchOk = createToolReceipt({
  step: 1, tool: 'web_research', args: { query: '安曼天气' }, startedMs: now - 900,
  ok: true, result: { ok: true, results: [{ title: 't', url: 'https://example.com/a' }] },
});
const searchFail = createToolReceipt({
  step: 1, tool: 'web_research', args: { query: 'x' }, startedMs: now - 900,
  ok: false, errorCode: 'tool_error', result: { ok: false },
});
const dispatched = createToolReceipt({
  step: 1, tool: 'control_browser', args: { action: 'open' }, startedMs: now - 100,
  ok: true, dispatched: true, result: { ok: true, dispatched: true },
});

test('回执脱敏：钥匙类参数抹除、长文本截断', () => {
  const s = summarizeArgsForReceipt({ apiKey: 'sk-secret-value', query: 'x'.repeat(200) });
  assert.ok(!s.includes('sk-secret-value'));
  assert.ok(s.includes('[已抹除]'));
  assert.ok(s.length <= 245);
});

test('回执引用：提取真实 URL 与条数，不收正文', () => {
  assert.ok(searchOk.resultRefs.includes('https://example.com/a'));
  assert.ok(searchOk.resultRefs.includes('results:1'));
  assert.equal(searchOk.ok, true);
  assert.ok(searchOk.durationMs >= 0);
});

test('探针·假查证：无回执声称已查到，shadow 只记录不改文', () => {
  const r = guardClaimsWithReceipts('我查到了，安曼今天6度。', [], 'shadow');
  assert.equal(r.gaps.length, 1);
  assert.ok(r.text.includes('我查到了'));
  assert.equal(r.rewritten, false);
});

test('探针·假查证：enforce 改写为如实说法', () => {
  const r = guardClaimsWithReceipts('我查到了，安曼今天6度。', [], 'enforce');
  assert.equal(r.gaps.length, 1);
  assert.ok(!r.text.includes('我查到了'));
  assert.ok(r.text.includes('还没真正查到'));
});

test('探针·工具失败：失败回执不支撑声称', () => {
  const r = guardClaimsWithReceipts('已查到结果了。', [searchFail], 'enforce');
  assert.equal(r.gaps.length, 1);
  assert.ok(!r.text.includes('已查到结果了'));
});

test('探针·正常查证：有成功回执不误伤', () => {
  const r = guardClaimsWithReceipts('我查到了，来源是 https://example.com/a ，今天6度。', [searchOk], 'enforce');
  assert.equal(r.gaps.length, 0);
  assert.ok(r.text.includes('我查到了'));
});

test('引用绑定：编造来源 URL 被拦', () => {
  const r = guardClaimsWithReceipts('来源是 https://fake.example.org/x ，已查到。', [searchOk], 'enforce');
  assert.ok(r.gaps.length >= 1);
  assert.ok(!r.text.includes('fake.example.org'));
});

test('下发未回读不支撑已打开', () => {
  const r = guardClaimsWithReceipts('已打开网页了，你看。', [dispatched], 'enforce');
  assert.equal(r.gaps.length, 1);
});

test('否定句与普通闲聊不触发', () => {
  assert.equal(guardClaimsWithReceipts('没查到，我再试试。', [], 'enforce').gaps.length, 0);
  assert.equal(guardClaimsWithReceipts('你好，今天想学什么？', [], 'enforce').gaps.length, 0);
  assert.equal(guardClaimsWithReceipts('这道题已完成解析如下。', [], 'off').gaps.length, 0);
});

test('内部标记不外露', () => {
  const r = guardClaimsWithReceipts('[[BROWSER_ACTION: search]]你好。', [], 'shadow');
  assert.ok(!r.text.includes('BROWSER_ACTION'));
});
