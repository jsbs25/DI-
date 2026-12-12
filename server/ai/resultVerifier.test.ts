import assert from 'node:assert/strict';
import test from 'node:test';
import type { ToolDef } from './toolRegistry.ts';
import { summarizeChecks, verifyToolResult } from './resultVerifier.ts';

function tool(name: string, sideEffect: ToolDef['sideEffect']): ToolDef {
  return {
    name,
    description: name,
    paramsSchema: { type: 'object', properties: {} },
    executor: 'client',
    channels: ['text'],
    sideEffect,
    timeoutMs: 10_000,
    quotaCost: 1,
    enabled: true,
    source: 'agent-orchestrator',
  };
}

test('a dispatched client action is not considered verified before device acknowledgement', () => {
  const result = verifyToolResult(tool('navigate_to_space', 'write'), {
    ok: true,
    dispatched: true,
    note: '已下发到设备执行。',
  });

  assert.equal(result.pass, false);
  assert.match(result.evidence, /尚未收到设备执行回执/);

  const summary = summarizeChecks([
    { step: 1, tool: 'navigate_to_space', ...result },
  ]);
  assert.equal(summary.verified, false);
  assert.equal(summary.checks[0].pass, false);
  assert.equal(summary.gaps.length, 1);
});

test('a custom verifier cannot promote an unacknowledged dispatch to verified', () => {
  const unverifiedTool = tool('custom_client_action', 'write');
  unverifiedTool.verify = () => true;

  const result = verifyToolResult(unverifiedTool, {
    ok: true,
    dispatched: true,
  });

  assert.equal(result.pass, false);
  assert.match(result.evidence, /尚未收到设备执行回执/);
});

test('browser open dispatch keeps its stricter page-visibility requirement', () => {
  const result = verifyToolResult(tool('open_browser', 'write'), {
    ok: true,
    dispatched: true,
  });

  assert.equal(result.pass, false);
  assert.match(result.evidence, /页面真打开并可见/);
});

test('browser search dispatch is not confused with a successful search result', () => {
  const result = verifyToolResult(tool('browser_and_search', 'write'), {
    ok: true,
    dispatched: true,
  });

  assert.equal(result.pass, false);
  assert.match(result.evidence, /回读证据/);
});

test('a server-side partner delivery with a successful delivery acknowledgement remains verified', () => {
  const result = verifyToolResult(tool('send_to_partner', 'external'), {
    ok: true,
    delivered: true,
  });

  assert.deepEqual(result, {
    pass: true,
    evidence: '传话通道已确认送达',
  });
});

test('a real browser session result still passes when it includes successful action evidence', () => {
  const result = verifyToolResult(tool('browser_session', 'write'), {
    ok: true,
    results: [{ ok: true, text: 'The page title and body were extracted.' }],
  });

  assert.equal(result.pass, true);
  assert.match(result.evidence, /提取到 1 段页面文本/);
});

test('failed tool calls never pass deterministic verification', () => {
  const result = verifyToolResult(tool('navigate_to_space', 'write'), {
    ok: false,
    error: 'client unavailable',
  });

  assert.equal(result.pass, false);
  assert.equal(result.evidence, '工具返回未成功');
});
