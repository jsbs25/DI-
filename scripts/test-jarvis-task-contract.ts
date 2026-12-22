import assert from 'node:assert/strict';
import { buildJarvisTaskContract } from '../server/ai/jarvisTaskContract.ts';

const publishTask = buildJarvisTaskContract(
  '贾维斯，打开微信公众号帮我写一篇文章，好好排版，标题摘要和封面都弄好，检查预览后自动群发。'
);
assert.equal(publishTask.domain, 'wechat_official_account');
assert.equal(publishTask.publishRequested, true);
assert.ok(publishTask.workflow.length >= 9);
assert.ok(publishTask.workflow.some((step) => /预览/.test(step)));
assert.ok(publishTask.workflow.some((step) => /官方成功回执/.test(step)));
assert.ok(publishTask.acceptanceCriteria.some((item) => /发布状态/.test(item)));
assert.ok(publishTask.invariants.some((item) => /不绕过登录/.test(item)));

const draftOnly = buildJarvisTaskContract(
  '贾维斯，打开微信公众号，把这篇文章重新排版，整理好标题和摘要，只保存草稿，不要发布，也不要群发。'
);
assert.equal(draftOnly.domain, 'wechat_official_account');
assert.equal(draftOnly.publishRequested, false);
assert.ok(draftOnly.workflow.some((step) => /只保存为草稿/.test(step)));

const sendForReview = buildJarvisTaskContract('写完公众号文章后发我看看，不要公开发布');
assert.equal(sendForReview.publishRequested, false);

const priorContextTask = buildJarvisTaskContract('打开微信公众号帮我完成这篇文章');
assert.equal(priorContextTask.publishRequested, false);

const generic = buildJarvisTaskContract('打开 Chrome 搜索约旦大学阿拉伯语课程并整理信息');
assert.equal(generic.domain, 'general_browser');
assert.equal(generic.publishRequested, false);
assert.ok(generic.acceptanceCriteria.some((item) => /真实页面/.test(item)));

console.log('Jarvis goal contract checks: PASS');
