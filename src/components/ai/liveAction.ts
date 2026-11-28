// 实时动作状态（用户定版 2026-11-28）：跟伙伴聊天时状态条不只写「正在聆听」，
// 干活时要实时显示正在干什么（三个点跳动+文字）。文字由真实工具执行驱动：
// 工具开始 → emit 对应动作，工具结束 → emit 空切回聆听/说话，不许假进度。
// AI 中心与悬浮伙伴共用这一条事件通道，显示保持一致。

export const LIVE_ACTION_EVENT = 'eo-live-action';

export function emitLiveAction(label: string) {
  try {
    window.dispatchEvent(new CustomEvent(LIVE_ACTION_EVENT, { detail: { label } }));
  } catch {}
}

export function liveActionLabelForTool(name: string, isZh: boolean): string {
  switch (name) {
    case 'generate_image':
      return isZh ? '正在生成图片…' : 'Generating image…';
    case 'make_video':
    case 'generate_video':
      return isZh ? '正在生成视频…' : 'Generating video…';
    case 'control_music_player':
      return isZh ? '正在帮你放歌…' : 'Playing music…';
    case 'watch_cinema_video':
    case 'control_youtube':
      return isZh ? '正在帮你打开视频…' : 'Opening video…';
    case 'search_movies':
      return isZh ? '正在帮你找影视…' : 'Finding titles…';
    case 'browser_and_search':
      return isZh ? '正在搜索…' : 'Searching…';
    case 'open_browser':
      return isZh ? '正在打开网页…' : 'Opening page…';
    case 'control_browser':
      return isZh ? '正在操作浏览器…' : 'Using browser…';
    case 'close_browser':
      return isZh ? '正在关闭浏览器…' : 'Closing browser…';
    case 'interact_with_page':
      return isZh ? '正在帮你操作页面…' : 'Working on the page…';
    case 'web_research':
    case 'research':
      return isZh ? '正在查资料…' : 'Researching…';
    case 'open_book_action':
      return isZh ? '正在打开书库…' : 'Opening library…';
    case 'navigate_to_space':
      return isZh ? '正在带你过去…' : 'Taking you there…';
    case 'messaging_and_calls':
    case 'voice_call':
    case 'video_call':
    case 'voice-call':
    case 'video-call':
      return isZh ? '正在拨号…' : 'Calling…';
    case 'send_to_partner':
      return isZh ? '正在传话…' : 'Passing your message…';
    case 'recall_or_save_memory':
      return isZh ? '正在回忆…' : 'Recalling…';
    case 'check_partner_activity':
      return isZh ? '正在看看对方在干嘛…' : 'Checking in…';
    case 'device_action':
      return isZh ? '正在帮你操作…' : 'Working on it…';
    case 'start_language_studio':
      return isZh ? '正在打开语言中心…' : 'Opening language centre…';
    case 'language_rescue_hint':
      return isZh ? '正在想提示…' : 'Thinking of a hint…';
    case 'control_appearance':
      return isZh ? '正在调整外观…' : 'Adjusting appearance…';
    case 'set_companion_avatar':
      return isZh ? '正在换形象…' : 'Changing look…';
    case 'create_file':
      return isZh ? '正在创建文件…' : 'Creating file…';
    default:
      return isZh ? '正在处理…' : 'Working…';
  }
}
