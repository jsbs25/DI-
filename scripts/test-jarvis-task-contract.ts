import assert from 'node:assert/strict';
import { buildJarvisTaskContract, canSubmitWeChatArticle, isPublicSubmissionAction, shouldReplanAfterTransientFailure, verifyJarvisTaskCompletion } from '../server/ai/jarvisTaskContract.ts';

const publishTask = buildJarvisTaskContract(
  '贾维斯，打开微信公众号帮我写一篇文章，好好排版，标题摘要和封面都弄好，检查预览后自动群发。'
);
assert.equal(publishTask.domain, 'wechat_official_account');
assert.equal(publishTask.publishRequested, true);
assert.equal(publishTask.requiresTitleAndBodyWrite, true);
assert.equal(canSubmitWeChatArticle(publishTask, false), false);
assert.equal(canSubmitWeChatArticle(publishTask, true), true);
const newArticleWithFormatting = buildJarvisTaskContract('帮我写一篇公众号文章并重新排版');
assert.equal(newArticleWithFormatting.requiresTitleAndBodyWrite, true);

const publishToAccount = buildJarvisTaskContract('帮我把这篇文章发到公众号');
assert.equal(publishToAccount.publishRequested, true);
const onlyPublish = buildJarvisTaskContract('只发布这篇公众号文章');
assert.equal(onlyPublish.publishRequested, true);
const onlyDraft = buildJarvisTaskContract('仅保存为公众号草稿，不要发表');
assert.equal(onlyDraft.publishRequested, false);
const doNotPublishToAccount = buildJarvisTaskContract('帮我排版好，但不要发到公众号，只保存草稿');
assert.equal(doNotPublishToAccount.publishRequested, false);
assert.ok(publishTask.workflow.length >= 9);
assert.ok(publishTask.workflow.some((step) => /预览/.test(step)));
assert.ok(publishTask.workflow.some((step) => /官方成功回执/.test(step)));
assert.ok(publishTask.acceptanceCriteria.some((item) => /发布状态/.test(item)));
assert.ok(publishTask.invariants.some((item) => /不尝试绕过/.test(item)));

const officialPublishProof = verifyJarvisTaskCompletion(publishTask, {
  previewObserved: true,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish',
    title: '发布成功',
    textSnippet: '群发成功，文章已发表',
  },
});
assert.equal(officialPublishProof.verified, true);

const noPublishProof = verifyJarvisTaskCompletion(publishTask, {
  previewObserved: true,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsgpublish',
    title: '图文编辑',
    textSnippet: '正在保存草稿',
  },
});
assert.equal(noPublishProof.verified, false);

const wrongHostProof = verifyJarvisTaskCompletion(publishTask, {
  previewObserved: true,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://example.com',
    title: '发布成功',
    textSnippet: '发布成功',
  },
});
assert.equal(wrongHostProof.verified, false);

const draftOnly = buildJarvisTaskContract(
  '贾维斯，打开微信公众号，把这篇文章重新排版，整理好标题和摘要，只保存草稿，不要发布，也不要群发。'
);
assert.equal(draftOnly.domain, 'wechat_official_account');
assert.equal(draftOnly.publishRequested, false);
assert.equal(draftOnly.requiresTitleAndBodyWrite, false);
assert.equal(canSubmitWeChatArticle(draftOnly, true), false);
assert.ok(draftOnly.workflow.some((step) => /只保存为草稿/.test(step)));

const officialDraftProof = verifyJarvisTaskCompletion(draftOnly, {
  previewObserved: true,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsg',
    title: '草稿已保存',
    textSnippet: '保存成功',
  },
});
assert.equal(officialDraftProof.verified, true);

const unsavedDraftProof = verifyJarvisTaskCompletion(draftOnly, {
  previewObserved: true,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsg',
    title: '图文编辑',
    textSnippet: '请填写标题',
  },
});
assert.equal(unsavedDraftProof.verified, false);

const reformatOnlyProof = verifyJarvisTaskCompletion(draftOnly, {
  previewObserved: true,
  actionHistory: [],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsg',
    title: '草稿已保存',
    textSnippet: '保存成功',
  },
});
assert.equal(reformatOnlyProof.verified, true);

const freshDraftTask = buildJarvisTaskContract('打开微信公众号帮我写一篇文章，只保存草稿，不要发布。');
assert.equal(freshDraftTask.requiresTitleAndBodyWrite, true);
const oldDraftProof = verifyJarvisTaskCompletion(freshDraftTask, {
  previewObserved: true,
  actionHistory: [],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsg',
    title: '草稿已保存',
    textSnippet: '保存成功',
  },
});
assert.equal(oldDraftProof.verified, false);

const missingPreviewProof = verifyJarvisTaskCompletion(draftOnly, {
  previewObserved: false,
  actionHistory: [{ action: 'browser_type → browser_type', ok: true }],
  playwrightPage: {
    url: 'https://mp.weixin.qq.com/cgi-bin/appmsg',
    title: '草稿已保存',
    textSnippet: '保存成功',
  },
});
assert.equal(missingPreviewProof.verified, false);

const sendForReview = buildJarvisTaskContract('写完公众号文章后发我看看，不要公开发布');
assert.equal(sendForReview.publishRequested, false);

const priorContextTask = buildJarvisTaskContract('打开微信公众号帮我完成这篇文章');
assert.equal(priorContextTask.publishRequested, false);

const generic = buildJarvisTaskContract('打开 Chrome 搜索约旦大学阿拉伯语课程并整理信息');
assert.equal(generic.domain, 'general_browser');
assert.equal(generic.publishRequested, false);
assert.ok(generic.acceptanceCriteria.some((item) => /真实页面/.test(item)));

assert.equal(shouldReplanAfterTransientFailure('browser_open', 'Navigation timed out', 0), true);
assert.equal(shouldReplanAfterTransientFailure('wait', '页面尚未加载', 1), true);
assert.equal(shouldReplanAfterTransientFailure('browser_open', 'Permission denied', 0), false);
assert.equal(shouldReplanAfterTransientFailure('browser_open', 'Navigation timed out', 2), false);
assert.equal(shouldReplanAfterTransientFailure('send_wechat_message', 'Timed out', 0), false);
assert.equal(shouldReplanAfterTransientFailure('browser_click', 'Element not found', 0), false);

assert.equal(isPublicSubmissionAction({ action: 'browser_click', args: { text: '群发' } }, {}), true);
assert.equal(isPublicSubmissionAction({ action: 'browser_click', args: { ref: 'e2' } }, {
  playwrightPage: { elements: [{ ref: 'e2', text: '发表' }] },
}), true);
assert.equal(isPublicSubmissionAction({ action: 'browser_click', args: { text: '保存草稿' } }, {}), false);
assert.equal(isPublicSubmissionAction({ action: 'mac_click', args: { xPct: 60, yPct: 70 } }, {
  axElements: [{ label: '群发', xPct: 60.5, yPct: 69.5 }],
}), true);
assert.equal(isPublicSubmissionAction({ action: 'browser_press_key', args: { key: 'Enter' } }, {
  playwrightPage: { textSnippet: '确认发表后，文章将向关注者发送' },
}), true);

console.log('Jarvis goal contract checks: PASS');
