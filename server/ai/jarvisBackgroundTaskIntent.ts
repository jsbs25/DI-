/**
 * J.A.R.V.I.S. · Background Runtime intent fast-path
 *
 * Small deterministic parser kept separate from the voice/model orchestration layer
 * so task routing can be regression-tested without opening a model connection.
 */
export type JarvisBackgroundTaskIntent = {
  toolName: 'background_task';
  args: Record<string, unknown> & {
    action: 'list' | 'status' | 'enqueue' | 'cancel';
    taskId?: string;
    goal?: string;
    kind?: 'chat_task' | 'orchestrated' | 'browser' | 'dev' | 'maintenance' | 'custom';
    limit?: number;
  };
};

const TASK_ID_RE = /\brt_[a-z0-9_-]{8,64}\b/i;

export function matchJarvisBackgroundTaskIntent(rawCommand: string): JarvisBackgroundTaskIntent | null {
  const command = String(rawCommand || '').trim();
  if (!command) return null;

  const taskId = command.match(TASK_ID_RE)?.[0];

  // A specific task must be named before it can be cancelled or inspected.
  if (taskId && /(?:取消|停止|终止|撤销|cancel|stop)\s*(?:这个|该)?\s*(?:后台)?(?:任务)?/i.test(command)) {
    return { toolName: 'background_task', args: { action: 'cancel', taskId } };
  }
  if (taskId && /(?:状态|进度|详情|怎么样|完成了没|跑完了没|status|progress|details)/i.test(command)) {
    return { toolName: 'background_task', args: { action: 'status', taskId } };
  }

  if (/(?:查看|列出|显示|看看|管理|有哪些|查询).{0,12}(?:我的)?(?:后台任务|任务队列|后台队列)|(?:我的后台任务|后台任务列表|任务队列|background tasks)/i.test(command)) {
    return { toolName: 'background_task', args: { action: 'list', limit: 15 } };
  }

  const asksForBackgroundWork =
    /后台.{0,18}(?:执行|运行|研究|调研|分析|处理|完成|继续)|(?:执行|运行|研究|调研|分析|处理).{0,18}后台|(?:放到|转到|交给|安排到)\s*后台|(?:关闭|关掉|退出)页面后.{0,14}(?:继续|完成)|(?:继续在后台|后台继续)|(?:持续|一直|长期).{0,14}(?:研究|调研|分析|学习|监控|处理|运行|执行)|(?:完成后|结束后|跑完后).{0,12}(?:通知|告诉我)|(?:帮我|给我).{0,12}(?:持续监控|长期跟踪)/i.test(command);
  if (!asksForBackgroundWork) return null;

  const goal = command
    .replace(/^(?:请|帮我|给我)?\s*(?:放到|转到|交给|安排到)?\s*后台(?:持续)?(?:帮我)?(?:执行|运行|处理)?[，,：:\s]*/i, '')
    .trim() || command;

  const kind: JarvisBackgroundTaskIntent['args']['kind'] =
    /(?:开发|修复代码|修改代码|重构|编程|仓库|typescript|python|build|debug)/i.test(goal)
      ? 'dev'
      : /(?:浏览器|网页|chrome|网站表单)/i.test(goal)
        ? 'browser'
        : 'orchestrated';

  return { toolName: 'background_task', args: { action: 'enqueue', goal, kind } };
}
