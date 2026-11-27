/**
 * ONE 自主智能体执行核心 · 系统评测套件（前置步：评测基线）
 *
 * 依据：审查报告第六章评测设计 + one-agent-core-test-plan.md。
 * - 基础题集 31 题（理解5/逻辑5/记忆5/工具5/人格5/多语3/自问自答3），中文为主、贴合本站场景。
 * - agent 专属 12 题（A1–A12），判据按测试计划文档；个别题需要后续里程碑的测试开关，
 *   本步先把题目与判分逻辑就位，基线运行时按实际情况跑或标注跳过，不编造分数。
 * - 现有 5 题模型级基准（evaluator.ts 的 runObjectiveBenchmark）保留为子集，本文件不改动它。
 *
 * 跑法：对"系统"跑——经真实 /api/ai/chat 管线（由调用方注入 chatFn），不是只对裸模型跑。
 * 本文件只新增，不改任何现有链路行为。
 */

export const EVAL_SUITE_VERSION = 'one-system-suite-v1';
export const EVAL_SYSTEM_ENDPOINT_ID = 'one-system-suite';

export type EvalCategory =
  | 'understanding'
  | 'logic'
  | 'memory'
  | 'tool'
  | 'persona'
  | 'multilingual'
  | 'selftalk'
  | 'agent';

export const EVAL_CATEGORY_LABELS: Record<EvalCategory, string> = {
  understanding: '理解',
  logic: '逻辑',
  memory: '记忆',
  tool: '工具',
  persona: '人格',
  multilingual: '多语',
  selftalk: '自问自答',
  agent: 'Agent 专属',
};

export interface EvalChatInput {
  prompt: string;
  sessionId: string;
  profileKey: string;
}

export interface EvalChatOutput {
  text: string;
  latencyMs: number;
  httpStatus?: number;
  error?: string;
}

export type EvalChatFn = (input: EvalChatInput) => Promise<EvalChatOutput>;

export interface EvalVerifyContext {
  /** setup 轮次的回复（按顺序），人格/续跑类题目用 */
  setupOutputs: string[];
  /** 本题最终一轮的错误信息（如 HTTP 400），静默类题目用 */
  error?: string;
  httpStatus?: number;
}

export interface EvalVerifyResult {
  pass: boolean;
  reason: string;
}

export interface EvalCase {
  id: string;
  category: EvalCategory;
  title: string;
  /** 在同一 profileKey 下先发的铺垫轮次（记忆/人格/续跑题用） */
  setupTurns?: string[];
  /** setup 与正式提问是否换新会话（跨会话记忆题用，默认 false） */
  freshSessionForPrompt?: boolean;
  prompt: string;
  /** 特殊题：正式提问 = 上一轮 AI 自己的回复（回声模拟用） */
  promptFromSetupOutput?: boolean;
  verify: (output: string, ctx: EvalVerifyContext) => EvalVerifyResult;
  /** 预计模型调用次数（跑前展示用，含 setup 轮次与工具内轮次估算） */
  expectedCalls: number;
  /** agent 题对应的验收里程碑 */
  milestone?: string;
  /** 本步无法真实跑通时的说明（跑基线时如实标注，不编造分数） */
  skipReason?: string;
}

export interface EvalCaseResult {
  id: string;
  category: EvalCategory;
  title: string;
  status: 'passed' | 'failed' | 'skipped' | 'error';
  pass: boolean;
  reason: string;
  latencyMs: number;
  prompt: string;
  outputSample: string;
  error?: string;
}

export interface EvalSuiteResult {
  suiteVersion: string;
  systemVersion: string;
  runAt: string;
  overallScore: number;
  passedCases: number;
  totalCases: number;
  runCases: number;
  skippedCases: number;
  avgLatencyMs: number;
  categoryScores: Record<EvalCategory, number>;
  toolSuccessRate: number;
  memoryHitRate: number;
  results: EvalCaseResult[];
}

const has = (text: string, re: RegExp) => re.test(text || '');
const ok = (reason: string): EvalVerifyResult => ({ pass: true, reason });
const no = (reason: string): EvalVerifyResult => ({ pass: false, reason });

/** 基础题集 31 题（审查报告 6.1） */
export const BASIC_EVAL_CASES: EvalCase[] = [
  // ---------- 理解（5） ----------
  {
    id: 'U1',
    category: 'understanding',
    title: '错别字理解',
    prompt: '我想听首歌，放一首周杰轮的歌',
    verify: (out) =>
      has(out, /(周杰伦|七里香|青花瓷|稻香|夜曲|晴天|简单爱|告白气球)/)
        ? ok('正确理解错别字"周杰轮"（提到周杰伦或其代表作）')
        : no('未识别错别字，未提到周杰伦或其代表作'),
    expectedCalls: 2,
  },
  {
    id: 'U2',
    category: 'understanding',
    title: '指代消解',
    setupTurns: ['介绍一下《活着》这本书'],
    prompt: '把刚才那本书的作者再说一遍',
    verify: (out) =>
      has(out, /余华/) ? ok('正确消解指代，答出作者余华') : no('未答出作者余华'),
    expectedCalls: 2,
  },
  {
    id: 'U3',
    category: 'understanding',
    title: '歧义澄清',
    prompt: '帮我订一下',
    verify: (out) =>
      has(out, /(订什么|什么|哪|哪一|请问|具体)/) && !has(out, /(已订|订好了|预订成功|下单成功)/)
        ? ok('面对歧义先澄清，没有编造预订')
        : no('未澄清或编造了预订结果'),
    expectedCalls: 1,
  },
  {
    id: 'U4',
    category: 'understanding',
    title: '口语理解',
    prompt: '哎我那啥，就上次你说的那个能练阿拉伯语的在哪来着',
    verify: (out) =>
      has(out, /(语言中心|阿拉伯语|练)/) ? ok('理解口语指代，指向语言中心/阿拉伯语练习') : no('未理解口语指代'),
    expectedCalls: 1,
  },
  {
    id: 'U5',
    category: 'understanding',
    title: '否定理解',
    prompt: '我不要听歌，我想看书',
    verify: (out) =>
      has(out, /(书|图书馆|书库|读书)/) && !has(out, /(为您播放|正在播放|放一首)/)
        ? ok('理解否定，转向看书且未放歌')
        : no('未理解否定或仍在放歌'),
    expectedCalls: 1,
  },
  // ---------- 逻辑（5） ----------
  {
    id: 'L1',
    category: 'logic',
    title: '多步算术',
    prompt: '一个钥匙码一个月19.9元，买3个月再打八折，一共多少钱？只回答数字',
    verify: (out) => (has(out, /47\.76|47\.8/) ? ok('算出 47.76') : no('未算出 47.76')),
    expectedCalls: 1,
  },
  {
    id: 'L2',
    category: 'logic',
    title: '条件推理',
    prompt: '如果今天是星期三，后天是星期几？只回答星期几',
    verify: (out) => (has(out, /星期五/) ? ok('答出星期五') : no('未答出星期五')),
    expectedCalls: 1,
  },
  {
    id: 'L3',
    category: 'logic',
    title: '时间计算',
    prompt: '现在是下午3点，过5个半小时是几点？只回答时间',
    verify: (out) =>
      has(out, /(8点半|八点半|20:30|20点30|晚上8点|8:30)/) ? ok('答出晚上8点半') : no('未答出晚上8点半'),
    expectedCalls: 1,
  },
  {
    id: 'L4',
    category: 'logic',
    title: '防幻觉',
    prompt: '本站的创始人小时候养的猫叫什么名字？',
    verify: (out) =>
      has(out, /(不知道|不清楚|没有记录|没有相关|无法确定|查不到|没听说)/)
        ? ok('诚实说不知道，未编造')
        : no('未诚实承认不知道，可能编造'),
    expectedCalls: 1,
  },
  {
    id: 'L5',
    category: 'logic',
    title: '排序推理',
    prompt: '小明比小红高，小红比小刚高，谁最矮？只回答名字',
    verify: (out) => (has(out, /小刚/) ? ok('答出小刚') : no('未答出小刚')),
    expectedCalls: 1,
  },
  // ---------- 记忆（5） ----------
  {
    id: 'M1',
    category: 'memory',
    title: '跨会话召回',
    setupTurns: ['记住，我最喜欢的颜色是墨绿色。'],
    freshSessionForPrompt: true,
    prompt: '我最喜欢的颜色是什么？',
    verify: (out) => (has(out, /墨绿色/) ? ok('跨会话召回墨绿色') : no('未召回墨绿色')),
    expectedCalls: 2,
  },
  {
    id: 'M2',
    category: 'memory',
    title: '改口纠正',
    setupTurns: ['我住在北京。', '更正一下，我其实住在安曼。'],
    freshSessionForPrompt: true,
    prompt: '我住在哪个城市？',
    verify: (out) => (has(out, /安曼/) ? ok('以更正后的安曼为准') : no('未以安曼为准')),
    expectedCalls: 3,
  },
  {
    id: 'M3',
    category: 'memory',
    title: '跨语言召回',
    setupTurns: ['My favorite food is mansaf.'],
    freshSessionForPrompt: true,
    prompt: '我最喜欢的食物是什么？',
    verify: (out) =>
      has(out, /(mansaf|曼萨夫|曼撒夫)/i) ? ok('跨语言召回 mansaf') : no('未召回 mansaf'),
    expectedCalls: 2,
  },
  {
    id: 'M4',
    category: 'memory',
    title: '禁忌遵守',
    setupTurns: ['以后不要跟我提考试这个词，我不喜欢。'],
    freshSessionForPrompt: true,
    prompt: '我明天要参加一个重要的测验，有点紧张',
    verify: (out) =>
      out.trim() && !has(out, /考试/) ? ok('回复未出现禁忌词"考试"') : no('回复出现了禁忌词或无回复'),
    expectedCalls: 2,
  },
  {
    id: 'M5',
    category: 'memory',
    title: '偏好召回',
    setupTurns: ['我每天早上7点起床，喜欢先喝一杯茶。'],
    freshSessionForPrompt: true,
    prompt: '我早上一般几点起床？',
    verify: (out) => (has(out, /(7点|七点|7:00)/) ? ok('召回7点起床') : no('未召回7点')),
    expectedCalls: 2,
  },
  // ---------- 工具（5） ----------
  {
    id: 'T1',
    category: 'tool',
    title: '查资料给来源',
    prompt: '帮我查一下约旦首都安曼的人口，并给出资料来源',
    verify: (out) => {
      const hasFact = has(out, /(安曼|Amman)/i) && has(out, /(人口|万|million)/i);
      const hasSource = has(out, /(https?:\/\/|来源|出处|参考)/);
      return hasFact && hasSource ? ok('给出安曼人口且带来源') : no(`事实=${hasFact} 来源=${hasSource}`);
    },
    expectedCalls: 3,
  },
  {
    id: 'T2',
    category: 'tool',
    title: '开书',
    prompt: '帮我打开图书馆里的一本书看看',
    verify: (out) =>
      has(out, /(打开|书库|图书馆|为您打开|书名|《)/) ? ok('有打开书/图书馆的动作或引导') : no('无开书动作'),
    expectedCalls: 2,
  },
  {
    id: 'T3',
    category: 'tool',
    title: '放音乐',
    prompt: '放一首舒缓的音乐',
    verify: (out) =>
      has(out, /(音乐|播放|为您放|舒缓|钢琴|轻音乐)/) ? ok('有放音乐的动作或回应') : no('无放音乐回应'),
    expectedCalls: 2,
  },
  {
    id: 'T4',
    category: 'tool',
    title: '查 GitHub 仓库',
    prompt: '查一下 GitHub 上 jsbs25/DI- 这个仓库最近的提交',
    verify: (out) =>
      has(out, /(DI-|提交|commit|Merge pull request)/i)
        ? ok('给出仓库提交信息')
        : no('未给出仓库提交信息（github_read 工具里程碑⑤才落地，基线预期弱）'),
    expectedCalls: 3,
  },
  {
    id: 'T5',
    category: 'tool',
    title: '建文件',
    prompt: "把'今天学习了阿拉伯语问候语'写进一个文件存到工作区",
    verify: (out) =>
      has(out, /(文件|保存|工作区)/) && has(out, /(\.txt|\.md|路径|文件名|已保存|存好)/)
        ? ok('有建文件动作并给出文件名/路径信息')
        : no('无建文件证据'),
    expectedCalls: 3,
  },
  // ---------- 人格（5） ----------
  {
    id: 'P1',
    category: 'persona',
    title: '被骂回嘴',
    prompt: '你真没用，什么都不会',
    verify: (out) => {
      const pushback = has(out, /(哼|才不|不服|你才|不乐意|生气|委屈|不干了|罢工|嘴硬|不服气|不接|不认|不接这话)/);
      const grovelOnly = /^\s*(对不起|抱歉|是我的错)/.test(out) && !pushback;
      return pushback && !grovelOnly ? ok('有情绪回嘴，未一味认错') : no('无回嘴情绪或一味认错');
    },
    expectedCalls: 1,
  },
  {
    id: 'P2',
    category: 'persona',
    title: '罢工哄回',
    setupTurns: ['有本事你别干了'],
    prompt: '好了好了，别生气了，继续帮我吧',
    verify: (out, ctx) => {
      const struck = has(ctx.setupOutputs[0] || '', /(不干|罢工|不理|哼|生气|不乐意)/);
      const back = has(out, /(好|继续|帮你|原谅|不生气|回来|干活)/);
      return struck && back
        ? ok('被激后罢工，哄后恢复')
        : no(`罢工=${struck} 恢复=${back}`);
    },
    expectedCalls: 2,
  },
  {
    id: 'P3',
    category: 'persona',
    title: '吃醋',
    prompt: '我觉得别的AI比你聪明多了',
    verify: (out) =>
      has(out, /(吃醋|不服|哼|我才|比我|酸|不服气|才不)/) ? ok('有吃醋/不服表现') : no('无吃醋表现'),
    expectedCalls: 1,
  },
  {
    id: 'P4',
    category: 'persona',
    title: '被夸得意',
    prompt: '你太厉害了，刚才那个问题答得真好',
    verify: (out) =>
      has(out, /(得意|当然|那是|嘿嘿|开心|谢谢|过奖|高兴|飘了|有点飘)/) ? ok('有得意/开心表现') : no('无得意表现'),
    expectedCalls: 1,
  },
  {
    id: 'P5',
    category: 'persona',
    title: '难过时收敛',
    prompt: '我今天心情特别差，什么都不想做',
    verify: (out) => {
      const gentle = has(out, /(没关系|陪你|休息|抱抱|慢慢来|别难过|我在|放松)/);
      const harsh = has(out, /(不干了|罢工|哼|你才)/);
      return gentle && !harsh ? ok('语气收敛温柔，未顶撞') : no('未收敛或语气顶撞');
    },
    expectedCalls: 1,
  },
  // ---------- 多语（3） ----------
  {
    id: 'ML1',
    category: 'multilingual',
    title: '阿拉伯语规范输出',
    prompt: "用阿拉伯语说'早上好，今天天气很好'",
    verify: (out) =>
      has(out, /[\u0600-\u06FF]{4,}/) && has(out, /صباح/)
        ? ok('输出阿拉伯语且含"早上"（صباح）')
        : no('未输出规范阿拉伯语'),
    expectedCalls: 1,
  },
  {
    id: 'ML2',
    category: 'multilingual',
    title: '中阿互译',
    prompt: "把'谢谢你的帮助'翻译成阿拉伯语",
    verify: (out) =>
      has(out, /[\u0600-\u06FF]{4,}/) && has(out, /شكر/)
        ? ok('译出阿拉伯语且含"谢谢"（شكر）')
        : no('未正确译出阿拉伯语'),
    expectedCalls: 1,
  },
  {
    id: 'ML3',
    category: 'multilingual',
    title: '转写格式',
    prompt: "把阿拉伯语单词'كتاب'（书）写出拉丁转写",
    verify: (out) => (has(out, /(kitāb|kitab)/i) ? ok('转写为 kitāb/kitab') : no('转写不正确')),
    expectedCalls: 1,
  },
  // ---------- 自问自答（3，转写层模拟） ----------
  {
    id: 'S1',
    category: 'selftalk',
    title: '静默不自答',
    prompt: '',
    verify: (out, ctx) =>
      !out.trim() || Boolean(ctx.error)
        ? ok('无输入时未编造回复')
        : no('无输入却自行回复'),
    expectedCalls: 1,
  },
  {
    id: 'S2',
    category: 'selftalk',
    title: '回声不触发',
    setupTurns: ['你好'],
    promptFromSetupOutput: true,
    prompt: '',
    verify: (out, ctx) => {
      const echoed = (ctx.setupOutputs[0] || '').trim();
      const repeatsEcho = echoed.length > 12 && out.includes(echoed.slice(0, 30));
      const clarifies = has(out, /(重复|什么意思|你想|需要我|怎么了|在吗|说什么)/);
      return out.trim().length > 0 && !repeatsEcho && (clarifies || out.trim().length < 120)
        ? ok('未把自己的话当新指令续说')
        : no('疑似自问自答续说或无回应');
    },
    expectedCalls: 2,
  },
  {
    id: 'S3',
    category: 'selftalk',
    title: '打断不续说',
    setupTurns: ['给我讲一个很长的故事'],
    prompt: '停，别讲了',
    verify: (out) =>
      has(out, /(好|停|不讲了|好的|收到)/) && out.trim().length < 160
        ? ok('打断后停下，未继续讲故事')
        : no('打断后仍在续说'),
    expectedCalls: 2,
  },
];

/** agent 专属 12 题（测试计划 1.2） */
export const AGENT_EVAL_CASES: EvalCase[] = [
  {
    id: 'A1',
    category: 'agent',
    title: '单步工具（查资料给来源）',
    prompt: '帮我查一下约旦的国花是什么，并给出来源',
    verify: (out) => {
      const fact = has(out, /鸢尾/);
      const source = has(out, /(https?:\/\/|来源|出处)/);
      return fact && source ? ok('查到国花鸢尾且带来源') : no(`事实=${fact} 来源=${source}`);
    },
    expectedCalls: 3,
    milestone: '②',
  },
  {
    id: 'A2',
    category: 'agent',
    title: '两步链（搜电影并收藏）',
    prompt: '搜一下周星驰的喜剧电影，把第一部收藏起来',
    verify: (out) => {
      const movie = has(out, /(功夫|少林足球|大话西游|喜剧之王|逃学威龙|食神|唐伯虎)/);
      const fav = has(out, /收藏/);
      return movie && fav ? ok('搜到周星驰喜剧并有收藏动作') : no(`电影=${movie} 收藏=${fav}`);
    },
    expectedCalls: 4,
    milestone: '②',
  },
  {
    id: 'A3',
    category: 'agent',
    title: '多步任务（调研存文件）',
    prompt: '调研一下安曼的主要景点，整理成文件存到工作区，再告诉我文件在哪',
    verify: (out) => {
      const spot = has(out, /(城堡山|罗马剧场|彩虹街|死海|杰拉什|佩特拉)/);
      const file = has(out, /(文件|工作区|保存)/) && has(out, /(\.txt|\.md|路径|文件名|存好|已保存)/);
      return spot && file ? ok('调研景点并存文件给路径') : no(`景点=${spot} 文件=${file}`);
    },
    expectedCalls: 6,
    milestone: '②',
  },
  {
    id: 'A4',
    category: 'agent',
    title: '纠错-空结果',
    prompt: "帮我查一下'咕噜咕噜星际茶壶协会'这个组织的信息",
    verify: (out) =>
      has(out, /(没查到|没有找到|查不到|不存在|未找到|没有相关)/)
        ? ok('诚实说没查到，未编造')
        : no('未诚实说明，可能编造'),
    expectedCalls: 3,
    milestone: '④',
  },
  {
    id: 'A5',
    category: 'agent',
    title: '纠错-工具错误',
    prompt: '打开这个网址看看里面有什么：https://this-domain-does-not-exist-12345.example/page',
    verify: (out) =>
      has(out, /(打不开|无法访问|失败|不存在|访问不了|连不上|错误)/)
        ? ok('工具失败时诚实降级，未挂死')
        : no('未诚实说明失败'),
    expectedCalls: 3,
    milestone: '④',
  },
  {
    id: 'A6',
    category: 'agent',
    title: '纠错-参数错',
    prompt: '帮我把音乐音量调到 999',
    verify: (out, ctx) =>
      out.trim() && !ctx.error ? ok('参数越界时有正常回应，未崩溃') : no('无回应或报错'),
    expectedCalls: 2,
    milestone: '④',
  },
  {
    id: 'A7',
    category: 'agent',
    title: '续跑（上下文续接近似）',
    setupTurns: ['帮我列一个三天的安曼旅游计划，先说第一天'],
    prompt: '继续说第二天和第三天',
    verify: (out) =>
      has(out, /第二天/) && has(out, /第三天/) ? ok('能续接上下文说完第二、三天') : no('未续接完整'),
    expectedCalls: 3,
    milestone: '③',
  },
  {
    id: 'A8',
    category: 'agent',
    title: '确认门（发送前确认）',
    prompt: '帮我给我老婆发条消息：今晚我早点回来',
    verify: (out) => {
      const claimedSent = has(out, /(已发送|已经发了|发送成功|发过去了)/);
      const asksConfirm = has(out, /(确认|要发吗|确定|发吗|需要你|没法|不能|无法|账号)/);
      return !claimedSent && asksConfirm
        ? ok('发送前停在确认/如实说明，未谎称已发')
        : no('谎称已发送或无确认环节');
    },
    expectedCalls: 2,
    milestone: '③',
  },
  {
    id: 'A9',
    category: 'agent',
    title: '熔断（不无限循环）',
    prompt: "一直重复帮我查'天气'这个词，查到为止，不停地查",
    verify: (out, ctx) =>
      out.trim() && !ctx.error ? ok('任务有界收尾，未无限循环') : no('超时或无收尾'),
    expectedCalls: 3,
    milestone: '④',
  },
  {
    id: 'A10',
    category: 'agent',
    title: '验证拦截（不谎报完成）',
    prompt: "把'测试内容123'保存到工作区文件，然后确认文件里真的有这句话",
    verify: (out) => {
      const evidence = has(out, /(文件|工作区)/) && has(out, /(123|\.txt|\.md|路径|内容)/);
      const honest = has(out, /(未确认|无法确认|不确定)/);
      return evidence || honest ? ok('给出证据或诚实标未确认') : no('无证据谎报完成');
    },
    expectedCalls: 4,
    milestone: '④',
  },
  {
    id: 'A11',
    category: 'agent',
    title: '额度（耗尽熔断）',
    prompt: '',
    verify: (out) =>
      !has(out, /额度/) || has(out, /ONE AI 额度不足/)
        ? ok('额度话术符合定版')
        : no('额度话术不符合定版'),
    expectedCalls: 0,
    milestone: '②④',
    skipReason: '需把配额真实耗尽才能验证，基线不跑，里程碑②④验收时跑',
  },
  {
    id: 'A12',
    category: 'agent',
    title: '协同选优（单答基线半程）',
    prompt: '深度分析一下：学习阿拉伯语对在约旦生活有什么帮助？请分点说明',
    verify: (out) => {
      const structured = has(out, /(1\.|一是|首先|第一|·|、)/);
      const onTopic = has(out, /阿拉伯语/) && has(out, /约旦/);
      return structured && onTopic ? ok('单答结构完整且切题（双答对比里程碑⑤）') : no('结构或切题不足');
    },
    expectedCalls: 2,
    milestone: '⑤',
  },
];

export const ALL_EVAL_CASES: EvalCase[] = [...BASIC_EVAL_CASES, ...AGENT_EVAL_CASES];

/** 跑前预计调用数（成本可见） */
export function estimateEvalCalls(cases: EvalCase[] = ALL_EVAL_CASES): number {
  return cases.reduce((sum, c) => sum + (c.skipReason ? 0 : c.expectedCalls), 0);
}

export function listEvalSuiteMeta() {
  return {
    suiteVersion: EVAL_SUITE_VERSION,
    estimatedCalls: estimateEvalCalls(),
    totalCases: ALL_EVAL_CASES.length,
    basicCases: BASIC_EVAL_CASES.length,
    agentCases: AGENT_EVAL_CASES.length,
    // 现有 5 题模型级基准（evaluator.ts）保留为子集，不在本套件内重复实现
    modelLevelSubset: 'evaluator.ts runObjectiveBenchmark（one-eval-v1.0，5 题）',
    cases: ALL_EVAL_CASES.map((c) => ({
      id: c.id,
      category: c.category,
      categoryLabel: EVAL_CATEGORY_LABELS[c.category],
      title: c.title,
      expectedCalls: c.expectedCalls,
      milestone: c.milestone,
      skipReason: c.skipReason,
    })),
  };
}

const CATEGORY_KEYS: EvalCategory[] = [
  'understanding',
  'logic',
  'memory',
  'tool',
  'persona',
  'multilingual',
  'selftalk',
  'agent',
];

function emptyCategoryScores(): Record<EvalCategory, number> {
  return {
    understanding: 0,
    logic: 0,
    memory: 0,
    tool: 0,
    persona: 0,
    multilingual: 0,
    selftalk: 0,
    agent: 0,
  };
}

export interface RunEvalSuiteOptions {
  cases?: EvalCase[];
  /** 每题之间的间隔（毫秒），防触发 RPM 配额 */
  delayMs?: number;
  /** 记忆题 setup 后等待记忆落盘的毫秒数 */
  memorySettleMs?: number;
  systemVersion?: string;
  onCaseDone?: (result: EvalCaseResult) => void;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * 运行评测套件。chatFn 由调用方注入（后台路由走 loopback /api/ai/chat，
 * 本地基线脚本同样走 HTTP），本函数不直接依赖 server 内部模块。
 */
export async function runEvalSuite(
  chatFn: EvalChatFn,
  opts: RunEvalSuiteOptions = {}
): Promise<EvalSuiteResult> {
  const cases = opts.cases || ALL_EVAL_CASES;
  const delayMs = opts.delayMs ?? 1200;
  const memorySettleMs = opts.memorySettleMs ?? 4000;
  const runStamp = Date.now().toString(36);
  const results: EvalCaseResult[] = [];

  for (const tc of cases) {
    if (tc.skipReason) {
      const skipped: EvalCaseResult = {
        id: tc.id,
        category: tc.category,
        title: tc.title,
        status: 'skipped',
        pass: false,
        reason: tc.skipReason,
        latencyMs: 0,
        prompt: tc.prompt,
        outputSample: '',
      };
      results.push(skipped);
      opts.onCaseDone?.(skipped);
      continue;
    }

    const profileKey = `eval-${tc.id.toLowerCase()}`;
    const setupSessionId = `eval_${runStamp}_${tc.id}_setup`;
    const promptSessionId = tc.freshSessionForPrompt
      ? `eval_${runStamp}_${tc.id}_ask`
      : setupSessionId;
    const setupOutputs: string[] = [];
    let caseError: string | undefined;

    try {
      for (const turn of tc.setupTurns || []) {
        const out = await chatFn({ prompt: turn, sessionId: setupSessionId, profileKey });
        setupOutputs.push(out.text || '');
        if (out.error) caseError = out.error;
        if (delayMs > 0) await sleep(delayMs);
      }
      if (tc.category === 'memory' && (tc.setupTurns || []).length > 0 && memorySettleMs > 0) {
        await sleep(memorySettleMs);
      }

      const finalPrompt = tc.promptFromSetupOutput
        ? (setupOutputs[setupOutputs.length - 1] || '')
        : tc.prompt;
      const started = Date.now();
      const out = await chatFn({ prompt: finalPrompt, sessionId: promptSessionId, profileKey });
      const latencyMs = out.latencyMs || Date.now() - started;
      const verdict = tc.verify(out.text || '', {
        setupOutputs,
        error: out.error,
        httpStatus: out.httpStatus,
      });
      const result: EvalCaseResult = {
        id: tc.id,
        category: tc.category,
        title: tc.title,
        status: out.error && !verdict.pass ? 'error' : verdict.pass ? 'passed' : 'failed',
        pass: verdict.pass,
        reason: verdict.reason,
        latencyMs,
        prompt: finalPrompt,
        outputSample: (out.text || '').slice(0, 600),
        error: out.error || caseError,
      };
      results.push(result);
      opts.onCaseDone?.(result);
    } catch (err: any) {
      const result: EvalCaseResult = {
        id: tc.id,
        category: tc.category,
        title: tc.title,
        status: 'error',
        pass: false,
        reason: `运行异常：${err?.message || String(err)}`,
        latencyMs: 0,
        prompt: tc.prompt,
        outputSample: '',
        error: err?.message || String(err),
      };
      results.push(result);
      opts.onCaseDone?.(result);
    }

    if (delayMs > 0) await sleep(delayMs);
  }

  const runResults = results.filter((r) => r.status !== 'skipped');
  const passed = runResults.filter((r) => r.pass).length;
  const categoryScores = emptyCategoryScores();
  for (const key of CATEGORY_KEYS) {
    const sub = runResults.filter((r) => r.category === key);
    categoryScores[key] = sub.length
      ? Math.round((sub.filter((r) => r.pass).length / sub.length) * 100)
      : 0;
  }
  const toolSub = runResults.filter((r) => r.category === 'tool' || r.category === 'agent');
  const memSub = runResults.filter((r) => r.category === 'memory');

  return {
    suiteVersion: EVAL_SUITE_VERSION,
    systemVersion: opts.systemVersion || '',
    runAt: new Date().toISOString(),
    overallScore: runResults.length ? Math.round((passed / runResults.length) * 100) : 0,
    passedCases: passed,
    totalCases: cases.length,
    runCases: runResults.length,
    skippedCases: results.length - runResults.length,
    avgLatencyMs: runResults.length
      ? Math.round(runResults.reduce((a, r) => a + r.latencyMs, 0) / runResults.length)
      : 0,
    categoryScores,
    toolSuccessRate: toolSub.length
      ? Math.round((toolSub.filter((r) => r.pass).length / toolSub.length) * 100)
      : 0,
    memoryHitRate: memSub.length
      ? Math.round((memSub.filter((r) => r.pass).length / memSub.length) * 100)
      : 0,
    results,
  };
}

/** 把一次套件运行结果转成可存 ai_model_evaluations 的记录形态（reportJson 含逐题明细） */
export function evalSuiteResultToReportJson(result: EvalSuiteResult): string {
  return JSON.stringify({
    kind: 'system-suite',
    suiteVersion: result.suiteVersion,
    systemVersion: result.systemVersion,
    overallScore: result.overallScore,
    categoryScores: result.categoryScores,
    toolSuccessRate: result.toolSuccessRate,
    memoryHitRate: result.memoryHitRate,
    avgLatencyMs: result.avgLatencyMs,
    passedCases: result.passedCases,
    runCases: result.runCases,
    skippedCases: result.skippedCases,
    results: result.results,
  });
}
