/**
 * 语音通道客户端工具 ack 策略（2026-11-29 第 1 批假完成根治）。
 *
 * 背景：open_browser 此前走 5.5 秒 dispatched 兜底，前端不回执服务端就替它回 ok:true，
 * 模型据此宣称「已经打开好了」而屏幕上什么都没有（Boss 实测）。
 * 现在打开类工具与生图/做视频一样等真回执：超时如实回 ok:false，绝不 dispatched 假 ok。
 */

/** 真执行要几十秒、必须等前端真回执的慢工具（生图/做视频） */
export const SLOW_CLIENT_TOOLS = new Set(['generate_image', 'make_video']);

/** 打开类工具：页面真加载+可见才算打开，必须等前端真回执 */
export const OPEN_CLIENT_TOOLS = new Set(['open_browser', 'browser_and_search']);

export const SLOW_TOOL_TIMEOUT_MS = 90000;
export const OPEN_TOOL_TIMEOUT_MS = 25000;
export const DEFAULT_TOOL_TIMEOUT_MS = 5500;

/** 客户端工具等真回执的超时（毫秒） */
export function voiceClientToolTimeoutMs(name: string): number {
  if (SLOW_CLIENT_TOOLS.has(name)) return SLOW_TOOL_TIMEOUT_MS;
  if (OPEN_CLIENT_TOOLS.has(name)) return OPEN_TOOL_TIMEOUT_MS;
  return DEFAULT_TOOL_TIMEOUT_MS;
}

/**
 * 客户端工具超时未回执时回给模型的响应。
 * 慢工具与打开类：ok:false（如实失败，模型不许宣称完成）；
 * 其余轻量页面动作保持 dispatched 旧口径（本批范围外）。
 */
export function voiceClientToolTimeoutResponse(name: string): Record<string, unknown> {
  if (SLOW_CLIENT_TOOLS.has(name)) {
    return { ok: false, error: 'tool timed out before finishing; nothing was generated or displayed' };
  }
  if (OPEN_CLIENT_TOOLS.has(name)) {
    return {
      ok: false,
      visible: false,
      error: 'mini browser did not confirm the page loaded and is visible; the page may not have opened',
      instruction: '页面没有确认打开成功。必须如实告诉用户还没打开/没确认打开，绝不能说已经打开好了；可以再试一次或换个方式打开。',
    };
  }
  return { ok: true, status: 'dispatched' };
}
