import assert from 'node:assert/strict';
import {
  buildJarvisRouterToolSpecs,
  normalizeJarvisJsonSchema,
  parseJarvisRouterToolArguments,
} from '../server/ai/jarvisModelRouting.ts';

import {
  authorizeJarvisAction,
  getJarvisConfirmationRequirement,
  jarvisConfirmationKey,
  validateAutonomousActionItem,
} from '../server/ai/jarvisActionPolicy.ts';
import { confirmLatestVoicePending } from '../server/ai/voiceConfirmGate.ts';

const routedTools = buildJarvisRouterToolSpecs([{
  functionDeclarations: [{
    name: 'open_library',
    description: 'Open the library',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: { type: 'STRING', description: 'A book title' },
        limit: { type: 'INTEGER' },
      },
      required: ['query'],
    },
  }],
}]);
assert.equal(routedTools.length, 1);
assert.equal(routedTools[0].name, 'open_library');
assert.equal(routedTools[0].parameters.type, 'object');
assert.equal((routedTools[0].parameters.properties as Record<string, any>).query.type, 'string');
assert.equal((routedTools[0].parameters.properties as Record<string, any>).limit.type, 'integer');
assert.deepEqual(parseJarvisRouterToolArguments('{"query":"Arabic grammar"}'), { query: 'Arabic grammar' });
assert.deepEqual(parseJarvisRouterToolArguments('not-json'), {});
assert.equal((normalizeJarvisJsonSchema({ type: 'ARRAY', items: { type: 'OBJECT' } }) as any).items.type, 'object');

assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'open_app', appName: 'Notes',
}).required, false);

assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'send_wechat_message', contact: '老婆', message: '我今晚八点回家', autoSend: true,
}).required, true);

assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'send_wechat_message', contact: '老婆', message: '', autoSend: false,
}).required, false);

assert.equal(getJarvisConfirmationRequirement('platform_control', {
  action: 'start_call', mode: 'video',
}).required, true);

assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'cleanup_background_apps',
}).required, true);
assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'mac_shell', command: 'cat ~/notes.txt',
}).required, true);
assert.equal(getJarvisConfirmationRequirement('desktop_control', {
  action: 'mac_applescript', script: 'tell application "Mail" to send',
}).required, true);

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '打开浏览器搜索阿拉伯语学习资料',
}).required, false);

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '登录公众号，发布这篇文章',
}).required, true);

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '删除下载目录中的重复文件',
}).required, true);
assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '把这篇文章发到公众号',
}).required, true);
assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '我想了解一本书的内容',
}).required, false);

assert.equal(validateAutonomousActionItem({
  action: 'real_browser_search',
  args: {},
}).ok, false);

const openApp = validateAutonomousActionItem({
  action: 'open_app',
  args: { appName: 'Notes', ignoredProperty: 'discard me' },
});
assert.equal(openApp.ok, true);
if (openApp.ok) {
  assert.deepEqual(openApp.value, { action: 'open_app', args: { appName: 'Notes' } });
}

assert.equal(validateAutonomousActionItem({
  action: 'exec_arbitrary_code',
  args: { command: 'echo hello' },
}).ok, false);

assert.equal(validateAutonomousActionItem({
  action: 'browser_open',
  args: { url: 'javascript:alert(1)' },
}).ok, false);

assert.equal(validateAutonomousActionItem({
  action: 'mac_click',
  args: { xPct: 140, yPct: 50 },
}).ok, false);

assert.equal(validateAutonomousActionItem({
  action: 'wait',
  args: { ms: 25 },
}).ok, false);

const browserClick = validateAutonomousActionItem({
  action: 'browser_click',
  args: { ref: 'e12', unexpected: true },
});
assert.equal(browserClick.ok, true);
if (browserClick.ok) assert.deepEqual(browserClick.value.args, { ref: 'e12' });

console.log('Jarvis action policy checks: PASS');

const pending = new Map<string, { summary: string; userConfirmed: boolean; at: number }>();
const sendArgs = { action: 'send_wechat_message', contact: '老婆', message: '我今晚八点回家', autoSend: true };
const firstAttempt = authorizeJarvisAction('desktop_control', sendArgs, pending, 10_000);
assert.equal(firstAttempt.allowed, false);
assert.equal(pending.size, 1);
assert.equal(confirmLatestVoicePending(pending), jarvisConfirmationKey('desktop_control', sendArgs));
const confirmedAttempt = authorizeJarvisAction('desktop_control', {
  autoSend: true, message: '我今晚八点回家', contact: '老婆', action: 'send_wechat_message',
}, pending, 10_500);
assert.equal(confirmedAttempt.allowed, true);
assert.equal(pending.size, 0);

const expires = new Map<string, { summary: string; userConfirmed: boolean; at: number }>();
assert.equal(authorizeJarvisAction('platform_control', { action: 'start_call', mode: 'audio' }, expires, 1_000).allowed, false);
assert.equal(authorizeJarvisAction('platform_control', { action: 'start_call', mode: 'audio' }, expires, 181_001).allowed, false);
assert.equal(expires.size, 1, 'expired confirmations must not authorize a later action');

console.log('Jarvis action authorization checks: PASS');
