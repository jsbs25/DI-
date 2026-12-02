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
    // 2026-12-01 实时动态补全：服务端工具的开始/完成标签由服务端 activityLabel
    // 随 tool_activity 事件下发（带城市/词/网址等真实参数）；这里是客户端工具与
    // 兜底口径，保证每个工具都有人话，绝不露内部工具名。
    case 'get_weather':
      return isZh ? '正在查天气…' : 'Checking weather…';
    case 'dictionary_lookup':
      return isZh ? '正在查词…' : 'Looking up the word…';
    case 'translate_text':
      return isZh ? '正在翻译…' : 'Translating…';
    case 'search_open_catalog':
      return isZh ? '正在开放馆藏里搜书…' : 'Searching the open catalog…';
    case 'import_book_to_shelf':
      return isZh ? '正在把书放上书架…' : 'Putting the book on your shelf…';
    case 'save_word_to_vocab':
      return isZh ? '正在存生词…' : 'Saving the word…';
    case 'search_music':
      return isZh ? '正在找歌…' : 'Finding music…';
    case 'search_library':
      return isZh ? '正在书库里找书…' : 'Searching your library…';
    case 'ask_book':
      return isZh ? '正在书里找答案…' : 'Looking in the book…';
    case 'read_section':
      return isZh ? '正在读章节…' : 'Reading the section…';
    case 'make_study_cards':
      return isZh ? '正在做学习卡片…' : 'Making study cards…';
    case 'start_research':
      return isZh ? '正在做专题研究…' : 'Researching the topic…';
    case 'library_progress':
      return isZh ? '正在看阅读进度…' : 'Checking reading progress…';
    case 'language_learning_status':
    case 'language_progress_report':
      return isZh ? '正在看学习进度…' : 'Checking study progress…';
    case 'language_arrange_review':
      return isZh ? '正在安排复习…' : 'Arranging review…';
    case 'language_analyze_writing':
      return isZh ? '正在分析作文…' : 'Analyzing your writing…';
    case 'language_explain_grammar':
      return isZh ? '正在讲语法…' : 'Explaining grammar…';
    case 'language_create_study_task':
      return isZh ? '正在布置学习任务…' : 'Setting a study task…';
    case 'language_from_book':
      return isZh ? '正在从书里提炼学习点…' : 'Pulling study points from the book…';
    case 'recent_trends':
      return isZh ? '正在看最近的动态…' : 'Checking recent updates…';
    case 'flight_lookup':
      return isZh ? '正在查航班…' : 'Checking the flight…';
    case 'earthquake_lookup':
      return isZh ? '正在查地震…' : 'Checking earthquakes…';
    case 'news_live':
      return isZh ? '正在找新闻直播…' : 'Finding live news…';
    case 'fetch_page_text':
      return isZh ? '正在读网页…' : 'Reading the page…';
    case 'read_workspace_document':
      return isZh ? '正在读文件…' : 'Reading the document…';
    case 'vps_browser_act':
      return isZh ? '正在用真浏览器办事…' : 'Using the real browser…';
    case 'vps_run_command':
      return isZh ? '正在云端电脑运行命令…' : 'Running on the cloud machine…';
    case 'vps_net_diag':
      return isZh ? '正在检查云端网络…' : 'Checking the cloud network…';
    case 'lookup_live_knowledge':
      return isZh ? '正在查实时资料…' : 'Checking live info…';
    case 'memory_search':
    case 'memory_manage':
      return isZh ? '正在翻记忆…' : 'Recalling…';
    case 'github_read':
      return isZh ? '正在看代码仓库…' : 'Reading the repo…';
    case 'github_write':
      return isZh ? '正在改代码仓库…' : 'Editing the repo…';
    case 'workspace_files':
      return isZh ? '正在整理文件…' : 'Handling files…';
    case 'download_file':
      return isZh ? '正在准备下载…' : 'Preparing download…';
    case 'generate_image_file':
      return isZh ? '正在生成图片…' : 'Generating image…';
    case 'set_companion_emotion':
      return isZh ? '正在调整状态…' : 'Adjusting…';
    case 'set_reminder':
      return isZh ? '正在设提醒…' : 'Setting a reminder…';
    case 'control_earth_globe':
      return isZh ? '正在转地球…' : 'Turning the globe…';
    case 'social_and_community':
      return isZh ? '正在看社区动态…' : 'Checking the community…';
    case 'respond_to_partner_share':
      return isZh ? '正在回复对方…' : 'Replying…';
    default:
      return isZh ? '正在处理…' : 'Working…';
  }
}
