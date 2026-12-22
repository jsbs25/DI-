import assert from 'node:assert/strict';
import {
  getJarvisConfirmationRequirement,
  validateAutonomousActionItem,
} from '../server/ai/jarvisActionPolicy.ts';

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

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '打开浏览器搜索阿拉伯语学习资料',
}).required, false);

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '登录公众号，发布这篇文章',
}).required, true);

assert.equal(getJarvisConfirmationRequirement('autonomous_desktop_task', {
  goal: '删除下载目录中的重复文件',
}).required, true);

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
