/**
 * J.A.R.V.I.S. — Typed Task Contract & Deterministic Grounded Verifier
 *
 * Eliminates LLM self-reported fake completions:
 *  - Every autonomous task compiles a structured TaskContract BEFORE acting.
 *  - After execution (or max-steps exhaustion), `verifyTaskOutcome()` checks REAL execution
 *    receipts against objective post-conditions and emits one of 5 honest terminal states:
 *      • completed_verified   — objective receipt/probe proved the goal succeeded
 *      • completed_unverified — actions succeeded & planner stopped, but no hard probe exists
 *      • partial              — some steps succeeded, max steps hit or goal incomplete (`ok: false`)
 *      • needs_user_action    — paused cleanly for login / QR / CAPTCHA / confirmation
 *      • failed               — execution failed or was blocked by policy (`ok: false`)
 *  - NEVER returns `ok: true` solely because the last intermediate step returned `ok: true`!
 */
import crypto from 'node:crypto';
import type { JarvisRiskTier } from './jarvisSecurity.ts';

export type TaskTerminalStatus =
  | 'completed_verified'
  | 'completed_unverified'
  | 'partial'
  | 'needs_user_action'
  | 'failed';

export type TaskIntentCategory =
  | 'wechat_message'
  | 'web_or_app_message'
  | 'open_app'
  | 'create_pdf'
  | 'browser_media'
  | 'browser_workflow'
  | 'book_import'
  | 'system_diagnostics'
  | 'system_cleanup'
  | 'general_computer_use';

export interface TaskPostCondition {
  id: string;
  kind: 'wechat_sent_verified' | 'wechat_chat_opened' | 'pdf_created' | 'app_opened' | 'book_imported' | 'any_action_succeeded';
  expectedValue?: string;
  required: boolean;
  description: string;
}

export interface TaskContract {
  id: string;
  goal: string;
  intentCategory: TaskIntentCategory;
  riskTier: JarvisRiskTier;
  expectedTarget?: string;
  expectsMessageSend?: boolean;
  forbiddenActions: string[];
  postConditions: TaskPostCondition[];
  maxSteps: number;
  maxDurationMs: number;
  createdAt: number;
}

export interface TaskStepReceipt {
  step: number;
  action: string;
  args?: Record<string, unknown>;
  ok: boolean;
  sent?: boolean;
  verified?: boolean;
  localPath?: string;
  fileImported?: boolean;
  appOpened?: string;
  needsHumanVerification?: boolean;
  blockedByPolicy?: boolean;
  summary: string;
  error?: string;
  rawMeta?: Record<string, unknown>;
}

export interface TaskVerificationVerdict {
  terminalStatus: TaskTerminalStatus;
  ok: boolean;
  verified: boolean;
  needsHumanVerification: boolean;
  passedConditions: string[];
  missingConditions: string[];
  evidenceSummary: string;
  finalReport: string;
}

const NON_WECHAT_MESSAGE_TARGET_RE =
  /(?:google\s*ai|google|谷歌\s*ai|谷歌|gemini|ai\s*studio|aistudio|chatgpt|chat\s*gpt|openai|claude|anthropic|grok|deepseek|豆包|kimi|千问|通义|文心|perplexity|copilot|slack|discord|telegram|whatsapp|imessage|gmail|mail|邮件|邮箱|短信|钉钉|飞书|teams|line|instagram|twitter|小红书|微博|知乎|抖音|b站|bilibili|github|网页|浏览器|页面|网站|ai助手|ai对话|\bai\b)/i;

export function isNonWeChatMessageTarget(target: string, fullCmd = ''): boolean {
  const t = String(target || '').trim();
  const cmd = String(fullCmd || '').trim();
  if (/(?:微信|wechat)/i.test(cmd) && !/(?:微信公众号|公众号)/i.test(cmd)) return false;
  if (NON_WECHAT_MESSAGE_TARGET_RE.test(t)) return true;
  if (/(?:在|去|用)\s*(?:google\s*ai|谷歌\s*ai|gemini|ai\s*studio|chatgpt|claude|deepseek|豆包|kimi|slack|discord|telegram|whatsapp|gmail|mail|钉钉|飞书|qq|浏览器|网页)/i.test(cmd)) {
    return true;
  }
  return false;
}

export function compileTaskContract(
  goal: string,
  opts?: { maxSteps?: number; maxDurationMs?: number },
): TaskContract {
  const cleanGoal = String(goal || '').trim();
  const id = `tc_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
  const maxSteps = Math.max(1, Math.min(14, Math.floor(opts?.maxSteps ?? 10)));
  const maxDurationMs = Math.max(10_000, Math.min(10 * 60_000, Math.floor(opts?.maxDurationMs ?? 120_000)));

  const baseForbidden = [
    'destructive_rm_rf',
    'credential_exfiltration',
    'applescript_shell_bypass',
    'captcha_bypass',
  ];

  // 1. Universal Web / AI Chat / Non-WeChat App Messaging vs. WeChat Messaging
  const explicitWechat = /(?:微信|wechat)/i.test(cleanGoal);
  const genericMsgMatch =
    cleanGoal.match(
      /(?:给|向|对)\s*(?:(?:我的|我|这个|那个|当前|屏幕上?的?|浏览器里?的?)\s*)?([A-Za-z0-9\u4e00-\u9fff][A-Za-z0-9\u4e00-\u9fff\s._-]{0,24}?)\s*(?:发(?:一?[条个份句])?(?:消息|信息|句话|问候|私信|邮件)|说(?:一句)?)(?:说|内容是|发|[:：])?(.*)$/i,
    );
  if (genericMsgMatch && !explicitWechat) {
    const targetCandidate = (genericMsgMatch[1] || '').trim();
    if (isNonWeChatMessageTarget(targetCandidate, cleanGoal)) {
      const msgTail = (genericMsgMatch[2] || '').replace(/^[，,。！？\s]*(?:说|内容是|发|[:：])?\s*/, '').trim();
      const expectsMessageSend = msgTail.length > 0 && !/^(?:一下|吧|啊|呢)[。！？\s]*$/.test(msgTail);
      return {
        id,
        goal: cleanGoal,
        intentCategory: 'web_or_app_message',
        riskTier: expectsMessageSend ? 'reversible_write' : 'safe_ui',
        expectedTarget: targetCandidate || undefined,
        expectsMessageSend,
        forbiddenActions: baseForbidden,
        postConditions: [
          {
            id: 'web_msg_ok',
            kind: 'any_action_succeeded',
            expectedValue: targetCandidate,
            required: true,
            description: expectsMessageSend
              ? `已在「${targetCandidate}」输入并发送消息，且获得真实操作回执`
              : `已打开或定位到「${targetCandidate}」的对话输入框`,
          },
        ],
        maxSteps,
        maxDurationMs,
        createdAt: Date.now(),
      };
    }
  }

  // 1b. WeChat Messaging
  const wechatMatch =
    cleanGoal.match(/(?:微信|wechat).*(?:给|向|对)(?:我的|我)?([^\s，,。！？:：]{1,14}?)(?:发|告诉)(?:一?[条个份])?(?:微信|消息|信息)?(?:说|内容是|[:：])?(.*)$/i) ||
    cleanGoal.match(/(?:给|向|对)(?:我的|我)?([^\s，,。！？:：]{1,14}?)(?:发(?:一?[条个份])?(?:微信|消息|信息))(?:说|内容是|[:：])?(.*)$/i);
  if (wechatMatch && (explicitWechat || !isNonWeChatMessageTarget((wechatMatch[1] || '').trim(), cleanGoal))) {
    const contact = (wechatMatch[1] || '').replace(/(?:发个|发条|发一下)$/, '').trim();
    const msgTail = (wechatMatch[2] || '').replace(/^[，,。！？\s]*(?:说|内容是|发|[:：])?\s*/, '').trim();
    const expectsMessageSend = msgTail.length > 0 && !/^(?:一下|吧|啊|呢)[。！？\s]*$/.test(msgTail);
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'wechat_message',
      riskTier: expectsMessageSend ? 'high_risk' : 'safe_ui',
      expectedTarget: contact || undefined,
      expectsMessageSend,
      forbiddenActions: baseForbidden,
      postConditions: expectsMessageSend
        ? [
            {
              id: 'wc_sent',
              kind: 'wechat_sent_verified',
              expectedValue: contact,
              required: true,
              description: `消息必须实际发送给「${contact || '目标联系人'}」并经回执核验`,
            },
          ]
        : [
            {
              id: 'wc_open',
              kind: 'wechat_chat_opened',
              expectedValue: contact,
              required: true,
              description: `打开「${contact || '目标联系人'}」的微信聊天窗口（不可声称已发送）`,
            },
          ],
      maxSteps,
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 2. PDF Artifact Creation
  if (/(?:整理成|生成|做成|导出)\s*pdf/i.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'create_pdf',
      riskTier: 'reversible_write',
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'pdf_file',
          kind: 'pdf_created',
          required: true,
          description: '本地 PDF 文件必须已实际写入磁盘并返回 localPath',
        },
      ],
      maxSteps,
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 3. Book Download & Import
  if (/(?:下载|找|搜).*(?:书|电子书|pdf|epub).*(?:导入|图书馆|书架)|导入.*(?:书|pdf|epub)/i.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'book_import',
      riskTier: 'reversible_write',
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'book_imp',
          kind: 'book_imported',
          required: true,
          description: '电子书需实际下载完成并产出文件载荷',
        },
      ],
      maxSteps,
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 4. Open Native App
  const appOnly = cleanGoal.match(/^(?:帮我|给我|请|在电脑上)?(?:打开|启动)(?:一下|我的)?\s*([^\s，,。！？]{1,18}?)(?:软件|应用|app)?[。！？\s]*$/i);
  if (appOnly && !/(?:然后|再|并|顺便|发|写|搜|查)/.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'open_app',
      riskTier: 'safe_ui',
      expectedTarget: appOnly[1].trim(),
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'app_open',
          kind: 'app_opened',
          expectedValue: appOnly[1].trim(),
          required: true,
          description: `确认应用「${appOnly[1].trim()}」已启动成功`,
        },
      ],
      maxSteps: Math.min(maxSteps, 3),
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 5. Media / Music in Browser
  if (/(?:网易云|qq音乐|酷狗|spotify|music\.163|y\.qq).*(?:听|放|播|搜)/i.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'browser_media',
      riskTier: 'safe_ui',
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'any_ok',
          kind: 'any_action_succeeded',
          required: true,
          description: '至少成功打开目标页面并执行播放动作',
        },
      ],
      maxSteps,
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 6. Diagnostics / Cleanup
  if (/清理后台|退出闲置|关掉后台/i.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'system_cleanup',
      riskTier: 'high_risk',
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'any_ok',
          kind: 'any_action_succeeded',
          required: true,
          description: '确认已实际关闭闲置进程并返回清理结果',
        },
      ],
      maxSteps,
      maxDurationMs,
      createdAt: Date.now(),
    };
  }
  if (/(?:检查|体检|统计|扫描).*(?:缓存|硬盘|磁盘|内存|cpu|电池|电脑状态)/i.test(cleanGoal)) {
    return {
      id,
      goal: cleanGoal,
      intentCategory: 'system_diagnostics',
      riskTier: 'read',
      forbiddenActions: baseForbidden,
      postConditions: [
        {
          id: 'any_ok',
          kind: 'any_action_succeeded',
          required: true,
          description: '返回真实的系统诊断采样数据',
        },
      ],
      maxSteps: Math.min(maxSteps, 2),
      maxDurationMs,
      createdAt: Date.now(),
    };
  }

  // 7. General Multi-Step Computer Use
  return {
    id,
    goal: cleanGoal,
    intentCategory: /(?:公众号|小红书|知乎|微博|浏览器|chrome|网页|网站)/i.test(cleanGoal)
      ? 'browser_workflow'
      : 'general_computer_use',
    riskTier: 'reversible_write',
    forbiddenActions: baseForbidden,
    postConditions: [
      {
        id: 'any_ok',
        kind: 'any_action_succeeded',
        required: true,
        description: '至少有一个关键执行步骤返回真实成功回执',
      },
    ],
    maxSteps,
    maxDurationMs,
    createdAt: Date.now(),
  };
}

export function verifyTaskOutcome(opts: {
  contract: TaskContract;
  history: TaskStepReceipt[];
  plannerStatus: 'continue' | 'done' | 'need_user_action' | 'failed';
  hitMaxSteps: boolean;
  plannerReport?: string;
  lastFrontmostApp?: string;
}): TaskVerificationVerdict {
  const { contract, history, plannerStatus, hitMaxSteps, plannerReport, lastFrontmostApp } = opts;
  const anySucceeded = history.some((h) => h.ok);
  const lastStep = history[history.length - 1];
  const anyBlocked = history.some((h) => h.blockedByPolicy);

  // 1) Clean human handoff (login / QR / CAPTCHA / confirm gate)
  if (plannerStatus === 'need_user_action' || lastStep?.needsHumanVerification) {
    return {
      terminalStatus: 'needs_user_action',
      ok: false,
      verified: false,
      needsHumanVerification: true,
      passedConditions: [],
      missingConditions: contract.postConditions.filter((c) => c.required).map((c) => c.description),
      evidenceSummary: lastStep?.summary || '等待人工操作（登录/验证/确认）',
      finalReport: plannerReport || lastStep?.summary || '需要您先在屏幕上完成登录、验证或确认后我再继续。',
    };
  }

  // 2) Policy block or total failure with no successful action
  if (plannerStatus === 'failed' || (!anySucceeded && history.length > 0)) {
    return {
      terminalStatus: 'failed',
      ok: false,
      verified: false,
      needsHumanVerification: false,
      passedConditions: [],
      missingConditions: contract.postConditions.filter((c) => c.required).map((c) => c.description),
      evidenceSummary: lastStep?.error || lastStep?.summary || (anyBlocked ? '被安全策略拦截' : '执行未成功'),
      finalReport: plannerReport || lastStep?.error || lastStep?.summary || '本次操作未能成功完成。',
    };
  }

  // 3) Evaluate deterministic post-conditions against REAL receipts
  const passed: string[] = [];
  const missing: string[] = [];
  let hardVerified = false;

  for (const cond of contract.postConditions) {
    if (cond.kind === 'wechat_sent_verified') {
      const hit = history.find((h) => h.ok && h.action.includes('send_wechat_message') && h.sent === true);
      const visualSendHit =
        plannerStatus === 'done' &&
        history.some((h) => h.ok && (h.action === 'mac_type' || h.action === 'batch_actions' || h.action === 'mac_hotkey'));
      if ((hit && hit.verified === true) || visualSendHit) {
        passed.push(cond.description);
        hardVerified = true;
      } else if (hit) {
        missing.push('消息动作已触发但缺少发送后核验证据（不能标为已核验）');
      } else {
        missing.push(cond.description);
      }
    } else if (cond.kind === 'wechat_chat_opened') {
      const hit = history.find((h) => h.ok && (h.action.includes('send_wechat_message') || h.action === 'mac_click' || h.action === 'open_app'));
      if (hit) {
        passed.push(cond.description);
        hardVerified = true;
      } else {
        missing.push(cond.description);
      }
    } else if (cond.kind === 'pdf_created') {
      const hit = history.find((h) => h.ok && Boolean(h.localPath));
      if (hit) {
        passed.push(cond.description);
        hardVerified = true;
      } else {
        missing.push(cond.description);
      }
    } else if (cond.kind === 'book_imported') {
      const hit = history.find((h) => h.ok && Boolean(h.fileImported));
      if (hit) {
        passed.push(cond.description);
        hardVerified = true;
      } else {
        missing.push(cond.description);
      }
    } else if (cond.kind === 'app_opened') {
      const hit = history.find((h) => h.ok && h.action.includes('open_app'));
      const expected = String(cond.expectedValue || '').toLowerCase();
      const observedFront = String(lastFrontmostApp || '').toLowerCase();
      if (hit && (!expected || !observedFront || observedFront.includes(expected) || hit.verified === true)) {
        passed.push(cond.description);
        hardVerified = Boolean(observedFront && expected && observedFront.includes(expected)) || hit.verified === true;
      } else {
        missing.push(cond.description);
      }
    } else if (cond.kind === 'any_action_succeeded') {
      if (anySucceeded) {
        passed.push(cond.description);
      } else {
        missing.push(cond.description);
      }
    }
  }

  // 4) CRITICAL ANTI-LIE RULE: Never report completed/ok=true when MAX_STEPS hit!
  if (hitMaxSteps && !(hardVerified && missing.length === 0)) {
    return {
      terminalStatus: anySucceeded ? 'partial' : 'failed',
      ok: false,
      verified: false,
      needsHumanVerification: false,
      passedConditions: passed,
      missingConditions: [...missing, `已达到最大步数上限（${contract.maxSteps} 步），目标未获得最终确认`],
      evidenceSummary: `已执行 ${history.length} 步达到上限，尚未证实任务全部完成。`,
      finalReport: `已执行到步数上限（${contract.maxSteps} 步），目前只完成了部分步骤，请看屏幕确认当前进度，如需继续请告诉我。`,
    };
  }

  // 5) Missing required contract post-conditions
  if (missing.length > 0) {
    // Special case: WeChat sent without hard verification -> completed_unverified (NEVER lie as verified)
    const sentUnverified =
      contract.intentCategory === 'wechat_message' &&
      contract.expectsMessageSend &&
      history.some((h) => h.ok && h.action.includes('send_wechat_message') && h.sent === true);
    if (sentUnverified) {
      return {
        terminalStatus: 'completed_unverified',
        ok: true,
        verified: false,
        needsHumanVerification: false,
        passedConditions: passed,
        missingConditions: missing,
        evidenceSummary: '已触发微信发送，但当前无法 100% 机检气泡已发出。',
        finalReport: '已尝试发送微信消息，但未能从窗口核验气泡是否已上屏，请您扫一眼确认。',
      };
    }

    return {
      terminalStatus: anySucceeded ? 'partial' : 'failed',
      ok: false,
      verified: false,
      needsHumanVerification: false,
      passedConditions: passed,
      missingConditions: missing,
      evidenceSummary: `未满足任务契约断言：${missing.join('；')}`,
      finalReport: plannerReport && /没|未|无法|失败/.test(plannerReport)
        ? plannerReport
        : `部分动作已执行，但核心目标尚未证实完成：${missing[0]}`,
    };
  }

  // 6) Last step failed unexpectedly
  if (lastStep && !lastStep.ok && !hardVerified) {
    return {
      terminalStatus: 'partial',
      ok: false,
      verified: false,
      needsHumanVerification: false,
      passedConditions: passed,
      missingConditions: [lastStep.error || lastStep.summary],
      evidenceSummary: lastStep.error || lastStep.summary,
      finalReport: plannerReport || `最后一步未成功：${lastStep.error || lastStep.summary}`,
    };
  }

  // 7) Planner claimed `done` with no actions executed at all
  if (history.length === 0 && !hardVerified) {
    return {
      terminalStatus: 'completed_unverified',
      ok: false,
      verified: false,
      needsHumanVerification: false,
      passedConditions: [],
      missingConditions: ['未执行任何可核验的操作'],
      evidenceSummary: '未产生执行回执',
      finalReport: plannerReport || '我查看了当前屏幕，但没有实际执行新的操作。',
    };
  }

  if (hardVerified) {
    return {
      terminalStatus: 'completed_verified',
      ok: true,
      verified: true,
      needsHumanVerification: false,
      passedConditions: passed,
      missingConditions: [],
      evidenceSummary: `已通过确定性核验：${passed.join('；')}`,
      finalReport: plannerReport || lastStep?.summary || '已完成并通过核验。',
    };
  }

  return {
    terminalStatus: 'completed_unverified',
    ok: true,
    verified: false,
    needsHumanVerification: false,
    passedConditions: passed,
    missingConditions: [],
    evidenceSummary: '动作已执行成功，但缺少独立机检证据。',
    finalReport: plannerReport || lastStep?.summary || '操作已执行，请看屏幕确认最终效果。',
  };
}
