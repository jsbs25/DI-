import { ThinkingLevel, Type } from '@google/genai';
import { getGeminiClient } from './geminiClient.ts';
import { oneAiRouter } from './oneAi/router.ts';
import { getBossAiModulesConfig, recordBossModuleAiEvent } from './oneAi/moduleAiConfig.ts';
import { isGeminiModelInCooldown, recordGeminiModelFailure } from './ai/unifiedAiCore.ts';
import { IDENTITY_LOCK_PROMPT_EN } from './ai/identityLock.ts';
import { CONFIDENTIALITY_LOCK_PROMPT_EN, scrubStructuredStrings } from './ai/confidentialityLock.ts';
import { buildClockPromptSection } from '../src/utils/clockContext.ts';

export type SupportedStudyLang = 'en' | 'ar' | 'ja' | 'fr' | 'es' | 'ko';
export type StudyLevel = 'beginner' | 'intermediate' | 'advanced';

export interface LanguageMeta {
  code: SupportedStudyLang;
  nameZh: string;
  nameEn: string;
  nativeName: string;
  speechLang: string;
  ttsLang: string;
}

export const LANGUAGE_CATALOG: LanguageMeta[] = [
  { code: 'en', nameZh: '英语', nameEn: 'English', nativeName: 'English', speechLang: 'en-US', ttsLang: 'en' },
  { code: 'ar', nameZh: '阿拉伯语', nameEn: 'Arabic', nativeName: 'العربية', speechLang: 'ar-SA', ttsLang: 'ar' },
  { code: 'ja', nameZh: '日语', nameEn: 'Japanese', nativeName: '日本語', speechLang: 'ja-JP', ttsLang: 'ja' },
  { code: 'fr', nameZh: '法语', nameEn: 'French', nativeName: 'Français', speechLang: 'fr-FR', ttsLang: 'fr' },
  { code: 'es', nameZh: '西班牙语', nameEn: 'Spanish', nativeName: 'Español', speechLang: 'es-ES', ttsLang: 'es' },
  { code: 'ko', nameZh: '韩语', nameEn: 'Korean', nativeName: '한국어', speechLang: 'ko-KR', ttsLang: 'ko' },
];

export interface RoleplayScenarioPreset {
  id: string;
  titleZh: string;
  titleEn: string;
  settingZh: string;
  settingEn: string;
  npcRoleZh: string;
  npcRoleEn: string;
  missionsZh: string[];
  missionsEn: string[];
}

export const ROLEPLAY_SCENARIOS: RoleplayScenarioPreset[] = [
  {
    id: 'cafe',
    titleZh: '精品咖啡馆点单',
    titleEn: 'Artisan Café Ordering',
    settingZh: '清晨走进街角咖啡馆，点一杯定制饮品并聊几句日常。',
    settingEn: 'A cozy corner coffee shop where you order a customized drink and pastry.',
    npcRoleZh: '热情咖啡师',
    npcRoleEn: 'Friendly Barista',
    missionsZh: ['自然打招呼并点一杯定制饮品', '说明冰量/奶类偏好或堂食外带', '礼貌询问价格并完成支付'],
    missionsEn: ['Greet and order a customized drink', 'Specify milk/ice preference or for here/to go', 'Ask about payment and thank the barista'],
  },
  {
    id: 'airport',
    titleZh: '国际机场值机与海关',
    titleEn: 'Airport Check-in & Immigration',
    settingZh: '在国际机场办理托运行李、选座以及入境边检问答。',
    settingEn: 'Checking in luggage, requesting a seat, and answering immigration questions.',
    npcRoleZh: '值机与海关专员',
    npcRoleEn: 'Airline Agent / Officer',
    missionsZh: ['说明航班目的地并请求靠窗座位', '清晰回答出行目的与停留天数', '确认登机口或行李托运信息'],
    missionsEn: ['Request a window seat and check luggage', 'Explain trip purpose and length of stay', 'Confirm boarding gate or baggage details'],
  },
  {
    id: 'hotel',
    titleZh: '精品酒店办理入住',
    titleEn: 'Boutique Hotel Check-in',
    settingZh: '抵达预订好的酒店前台，办理入住并询问早餐与 Wi-Fi。',
    settingEn: 'Arriving at a boutique hotel reception to check in and ask about amenities.',
    npcRoleZh: '酒店前台礼宾员',
    npcRoleEn: 'Hotel Receptionist',
    missionsZh: ['报出预订姓名办理入住', '询问能否安排安静房型或延迟退房', '确认早餐时间与 Wi-Fi 密码'],
    missionsEn: ['Confirm your reservation details', 'Ask about a quiet room or late checkout', 'Confirm breakfast hours and Wi-Fi'],
  },
  {
    id: 'restaurant',
    titleZh: '特色餐厅实景点餐',
    titleEn: 'Bistro Dining & Ordering',
    settingZh: '晚上在口碑餐厅用餐，请服务员推荐菜品并说明口味偏好。',
    settingEn: 'Dining at a lively bistro, asking for recommendations and dietary preferences.',
    npcRoleZh: '热情餐厅侍者',
    npcRoleEn: 'Attentive Server',
    missionsZh: ['请服务员推荐招牌主菜', '说明饮食偏好或忌口', '用餐后礼貌要求结账买单'],
    missionsEn: ['Ask for the house special recommendation', 'Mention a dietary preference or allergy', 'Politely ask for the check'],
  },
  {
    id: 'interview',
    titleZh: '国际职场求职面试',
    titleEn: 'Global Job Interview',
    settingZh: '参加国际公司面试，用目标语自我介绍并聊项目经验。',
    settingEn: 'A job interview covering your background, strengths, and a key project.',
    npcRoleZh: '专业招聘经理',
    npcRoleEn: 'Hiring Manager',
    missionsZh: ['用简洁自信的口语做自我介绍', '分享一个你的核心优势或项目成果', '向面试官提出一个高质量反问'],
    missionsEn: ['Deliver a crisp self-introduction', 'Share a key strength or project outcome', 'Ask a thoughtful question about the role'],
  },
  {
    id: 'shopping',
    titleZh: '市集购物与问路',
    titleEn: 'Market Shopping & Directions',
    settingZh: '在当地特色街区或市集挑商品、礼貌议价并询问路线。',
    settingEn: 'Browsing a local boutique or souq, asking about sizes/price, and getting directions.',
    npcRoleZh: '热情店主',
    npcRoleEn: 'Shopkeeper',
    missionsZh: ['询问款式、尺码或推荐款', '询问价格并礼貌沟通优惠', '询问前往附近地标或地铁站的路线'],
    missionsEn: ['Ask about styles, sizes, or recommendations', 'Check price and negotiate politely', 'Ask for directions to a nearby landmark'],
  },
  {
    id: 'clinic',
    titleZh: '海外药房与健康咨询',
    titleEn: 'Clinic & Pharmacy Visit',
    settingZh: '旅途中轻微感冒咳嗽，向当地药师描述症状并购药。',
    settingEn: 'Describing mild travel symptoms to a pharmacist and asking about dosage.',
    npcRoleZh: '社区药师',
    npcRoleEn: 'Community Pharmacist',
    missionsZh: ['清楚描述主要症状和持续时间', '询问温和不犯困的药物推荐', '确认服药剂量与注意事项'],
    missionsEn: ['Describe symptoms and duration clearly', 'Ask for a non-drowsy medicine option', 'Confirm dosage instructions'],
  },
  {
    id: 'friends',
    titleZh: '国际聚会自然交友',
    titleEn: 'International Social Gathering',
    settingZh: '在聚会上结识新朋友，聊彼此的城市、美食与周末计划。',
    settingEn: 'Meeting a new friend at a relaxed gathering and chatting about cities and travel.',
    npcRoleZh: '健谈新朋友',
    npcRoleEn: 'Friendly New Acquaintance',
    missionsZh: ['自然破冰寒暄并介绍自己来自哪里', '聊聊共同兴趣（音乐、美食或旅行）', '自然提出保持联系'],
    missionsEn: ['Break the ice and introduce yourself', 'Chat about shared interests', 'Naturally offer to stay in touch'],
  },
];

export interface SpokenRescueCard {
  level: 'simple' | 'natural' | 'native';
  labelZh: string;
  targetText: string;
  translationZh: string;
  phonetic: string;
  chunkGuide: string;
}

export interface QuizQuestionItem {
  id: string;
  type: 'multiple_choice' | 'fill_blank' | 'listen_choose' | 'speak_aloud';
  prompt: string;
  promptZh: string;
  contextZh: string;
  targetAudioText: string;
  phonetic: string;
  options: string[];
  correctAnswer: string;
  explanationZh: string;
  spokenTipZh: string;
}

export interface RoleplayMissionItem {
  id: string;
  labelZh: string;
  labelEn: string;
  completed: boolean;
}

export interface RoleplayTurnResponse {
  scenarioId: string;
  scenarioTitle: string;
  npcRole: string;
  targetLang: SupportedStudyLang;
  npcLine: string;
  npcTranslationZh: string;
  npcPhonetic: string;
  npcMood: 'cheerful' | 'curious' | 'empathetic' | 'playful' | 'calm';
  userFeedback?: {
    score: number;
    praiseZh: string;
    betterWay: string;
    betterWayZh: string;
    pronunciationTipZh: string;
  };
  rescueSuggestions: SpokenRescueCard[];
  missions: RoleplayMissionItem[];
}

export interface SpokenRescueResponse {
  targetLang: SupportedStudyLang;
  coachReplyZh: string;
  expressions: SpokenRescueCard[];
}

export function normalizeStudyLang(raw?: string | null): SupportedStudyLang {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'ar' || /arab|阿语|阿拉伯/.test(s)) return 'ar';
  if (s === 'ja' || s === 'jp' || /japan|日语|日文/.test(s)) return 'ja';
  if (s === 'fr' || /french|法语|法文/.test(s)) return 'fr';
  if (s === 'es' || /span|西语|西班牙/.test(s)) return 'es';
  if (s === 'ko' || s === 'kr' || /korean|韩语|韩文/.test(s)) return 'ko';
  return 'en';
}

export function getLangMeta(code: SupportedStudyLang): LanguageMeta {
  return LANGUAGE_CATALOG.find((l) => l.code === code) || LANGUAGE_CATALOG[0];
}

// ============================================================================
// INSTANT-START (<10ms) NATIVE REAL-WORLD OPENERS FOR ENGLISH & ARABIC
// ============================================================================

interface InstantOpenerSeed {
  npcLine: string;
  npcTranslationZh: string;
  npcPhonetic: string;
  npcMood: RoleplayTurnResponse['npcMood'];
  rescueSuggestions: SpokenRescueCard[];
}

const INSTANT_EN_OPENERS: Record<string, InstantOpenerSeed> = {
  cafe: {
    npcLine: "Good morning! Welcome in — what can I get started for you today?",
    npcTranslationZh: '早上好！欢迎光临——今天想来点什么饮品呢？',
    npcPhonetic: '/ɡʊd ˈmɔːrnɪŋ! ˈwelkəm ɪn — wʌt kæn aɪ ɡet ˈstɑːrtɪd fɔːr juː təˈdeɪ?/',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'Hi! Can I have an iced latte, please?', translationZh: '你好！请给我来一杯冰拿铁。', phonetic: '/haɪ! kæn aɪ hæv ən aɪst ˈlɑːteɪ, pliːz?/', chunkGuide: 'Hi! | Can I have | an iced latte, | please?' },
      { level: 'natural', labelZh: '日常自然', targetText: "Morning! I'd love a medium oat-milk latte with less ice, for here.", translationZh: '早安！我想要一杯中杯少冰燕麦拿铁，在这里喝。', phonetic: '/ˈmɔːrnɪŋ! aɪd lʌv ə ˈmiːdiəm oʊt-mɪlk ˈlɑːteɪ wɪð les aɪs/', chunkGuide: 'Morning! | I’d love a medium oat-milk latte | with less ice, | for here.' },
      { level: 'native', labelZh: '母语地道', targetText: "Hey there! Could I grab a flat white to go, and maybe a warm croissant?", translationZh: '嗨！能帮我打包一杯澳白，再来一个热可颂吗？', phonetic: '/heɪ ðer! kʊd aɪ ɡræb ə flæt waɪt tə ɡoʊ/', chunkGuide: 'Hey there! | Could I grab a flat white | to go, | and maybe a warm croissant?' },
    ],
  },
  airport: {
    npcLine: "Hello! May I see your passport and booking confirmation? Are you checking any bags today?",
    npcTranslationZh: '您好！请出示护照和预订确认单。今天有需要托运的行李吗？',
    npcPhonetic: '/həˈloʊ! meɪ aɪ siː jʊr ˈpæspɔːrt ænd ˈbʊkɪŋ ˌkɑːnfərˈmeɪʃən?/',
    npcMood: 'calm',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'Here is my passport. I have one suitcase to check.', translationZh: '这是我的护照，我有一个行李箱要托运。', phonetic: '/hɪr ɪz maɪ ˈpæspɔːrt. aɪ hæv wʌn ˈsuːtkeɪs tə tʃek./', chunkGuide: 'Here is my passport. | I have one suitcase | to check.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'Sure, here you go. Just one checked bag — could I get a window seat if available?', translationZh: '好的给您，就托运一件行李。如果有靠窗座位能帮我安排一下吗？', phonetic: '/ʃʊr, hɪr juː ɡoʊ. kʊd aɪ ɡet ə ˈwɪndoʊ siːt?/', chunkGuide: 'Sure, here you go. | Just one checked bag — | could I get a window seat?' },
      { level: 'native', labelZh: '母语地道', targetText: "Here's my passport. I'm flying to London for a week — any chance of a window seat?", translationZh: '护照给您。我去伦敦待一周，有机会选个靠窗位吗？', phonetic: '/hɪrz maɪ ˈpæspɔːrt. ˈeni tʃæns əv ə ˈwɪndoʊ siːt?/', chunkGuide: 'Here’s my passport. | I’m flying to London for a week — | any chance of a window seat?' },
    ],
  },
  hotel: {
    npcLine: "Welcome to our hotel! Do you have a reservation with us under your name?",
    npcTranslationZh: '欢迎光临我们酒店！请问您预订登记的是哪位贵宾的姓名呢？',
    npcPhonetic: '/ˈwelkəm tuː ˈaʊər hoʊˈtel! duː juː hæv ə ˌrezərˈveɪʃən?/',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'Yes, I have a reservation for two nights.', translationZh: '是的，我预订了两晚的房间。', phonetic: '/jes, aɪ hæv ə ˌrezərˈveɪʃən fɔːr tuː naɪts./', chunkGuide: 'Yes, | I have a reservation | for two nights.' },
      { level: 'natural', labelZh: '日常自然', targetText: "Hi! I'm checking in — could we possibly get a quiet room on a higher floor?", translationZh: '你好我办理入住，请问能安排一个高楼层安静点的房间吗？', phonetic: '/aɪm ˈtʃekɪŋ ɪn — kʊd wiː ɡet ə ˈkwaɪət ruːm?/', chunkGuide: 'Hi! I’m checking in — | could we possibly get a quiet room | on a higher floor?' },
      { level: 'native', labelZh: '母语地道', targetText: "Checking in, please! Also, what time is breakfast served, and what's the Wi-Fi password?", translationZh: '麻烦办一下入住！顺便问下早餐几点开始，Wi-Fi 密码是多少？', phonetic: '/wʌt taɪm ɪz ˈbrekfəst sɜːrvd?/', chunkGuide: 'Checking in, please! | What time is breakfast served, | and what’s the Wi-Fi password?' },
    ],
  },
  restaurant: {
    npcLine: "Good evening! Welcome in — would you like to start with something to drink, or hear tonight's specials?",
    npcTranslationZh: '晚上好！欢迎光临——您想先点杯饮品，还是听我介绍一下今晚的招牌菜？',
    npcPhonetic: '/ɡʊd ˈiːvnɪŋ! wʊd juː laɪk tə hɪr təˈnaɪts ˈspeʃəlz?/',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'Yes, please! What do you recommend tonight?', translationZh: '好的谢谢！今晚你推荐什么菜？', phonetic: '/jes, pliːz! wʌt duː juː ˌrekəˈmend təˈnaɪt?/', chunkGuide: 'Yes, please! | What do you recommend | tonight?' },
      { level: 'natural', labelZh: '日常自然', targetText: "I'd love to hear the specials! Just a quick note, I'm allergic to peanuts.", translationZh: '想听听招牌菜！顺便说一下我对花生过敏。', phonetic: '/aɪd lʌv tə hɪr ðə ˈspeʃəlz! aɪm əˈlɜːrdʒɪk tə ˈpiːnʌts./', chunkGuide: 'I’d love to hear the specials! | Just a quick note, | I’m allergic to peanuts.' },
      { level: 'native', labelZh: '母语地道', targetText: "Sparkling water to start, please — and what's your personal favorite on the menu?", translationZh: '先来杯气泡水吧——菜单里你自己最喜欢哪道？', phonetic: '/ˈspɑːrklɪŋ ˈwɔːtər tə stɑːrt, wʌts jʊr ˈpɜːrsənəl ˈfeɪvərɪt?/', chunkGuide: 'Sparkling water to start, | and what’s your personal favorite | on the menu?' },
    ],
  },
  interview: {
    npcLine: "Thanks for coming in today! To kick things off, could you tell me a little bit about yourself and what excites you about this role?",
    npcTranslationZh: '感谢今天来参加面试！我们先轻松开个头，能简单介绍一下你自己，以及这个岗位最吸引你的地方吗？',
    npcPhonetic: '/θæŋks fɔːr ˈkʌmɪŋ ɪn təˈdeɪ! kʊd juː tel miː ə ˈlɪtəl bɪt əˈbaʊt jʊrˈself?/',
    npcMood: 'curious',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: "Thank you for having me! I have three years of product experience and love solving user problems.", translationZh: '谢谢邀请！我有三年产品经验，很喜欢解决用户问题。', phonetic: '/θæŋk juː fɔːr ˈhævɪŋ miː!/', chunkGuide: 'Thank you for having me! | I have three years of experience | and love solving problems.' },
      { level: 'natural', labelZh: '日常自然', targetText: "Glad to be here! Over the past few years I've led cross-functional projects, and I really admire your team's global vision.", translationZh: '很高兴来到这里！过去几年我带过跨团队项目，非常欣赏你们团队的全球视野。', phonetic: '/ɡlæd tə biː hɪr! aɪv led krɔːs-ˈfʌŋkʃənəl ˈprɑːdʒekts./', chunkGuide: 'Glad to be here! | I’ve led cross-functional projects, | and I admire your team’s vision.' },
      { level: 'native', labelZh: '母语地道', targetText: "Appreciate the opportunity! I thrive at turning complex ideas into intuitive products, and this role aligns right with my strengths.", translationZh: '感谢这次机会！我擅长把复杂想法打磨成直觉好用的产品，这个岗位正好契合我的强项。', phonetic: '/əˈpriːʃieɪt ði ˌɑːpərˈtuːnəti! aɪ θraɪv æt ˈtɜːrnɪŋ ˈkɑːmpleks aɪˈdiːəz/', chunkGuide: 'Appreciate the opportunity! | I thrive at turning complex ideas | into intuitive products.' },
    ],
  },
  shopping: {
    npcLine: "Hey! Welcome in — let me know if you're looking for a specific size or want to try anything on!",
    npcTranslationZh: '嗨欢迎光临！如果想找特定尺码或者试穿哪件，随时告诉我！',
    npcPhonetic: '/heɪ! ˈwelkəm ɪn — let miː noʊ ɪf juː wɑːnt tə traɪ ˈeniθɪŋ ɑːn!/',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'Hi! Do you have this jacket in medium?', translationZh: '你好！这件外套有中号吗？', phonetic: '/haɪ! duː juː hæv ðɪs ˈdʒækɪt ɪn ˈmiːdiəm?/', chunkGuide: 'Hi! | Do you have this jacket | in medium?' },
      { level: 'natural', labelZh: '日常自然', targetText: 'I love this style! Could I try it on in a larger size, and is it on sale today?', translationZh: '我很喜欢这个款式！能试一下大一码吗？今天有折扣吗？', phonetic: '/kʊd aɪ traɪ ɪt ɑːn ɪn ə ˈlɑːrdʒər saɪz?/', chunkGuide: 'I love this style! | Could I try it on in a larger size, | and is it on sale?' },
      { level: 'native', labelZh: '母语地道', targetText: "Just browsing for a light coat — by the way, how do I get to the nearest subway station from here?", translationZh: '随便看看轻便外套——对了，从这里去最近的地铁站怎么走？', phonetic: '/dʒʌst ˈbraʊzɪŋ — haʊ duː aɪ ɡet tə ðə ˈnɪrɪst ˈsʌbweɪ?/', chunkGuide: 'Just browsing for a light coat — | by the way, | how do I get to the nearest subway?' },
    ],
  },
  clinic: {
    npcLine: "Hello! How can I help you today? Are you picking up a prescription or looking for something over the counter?",
    npcTranslationZh: '您好！今天有什么可以帮您的？是来取处方药，还是想买点非处方常备药？',
    npcPhonetic: '/həˈloʊ! haʊ kæn aɪ help juː təˈdeɪ?/',
    npcMood: 'empathetic',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'I have a sore throat and a mild cough since yesterday.', translationZh: '我从昨天开始嗓子痛，还有点轻咳。', phonetic: '/aɪ hæv ə sɔːr θroʊt ænd ə maɪld kɔːf./', chunkGuide: 'I have a sore throat | and a mild cough | since yesterday.' },
      { level: 'natural', labelZh: '日常自然', targetText: "I've had a runny nose for two days. Could you recommend something gentle that won't make me sleepy?", translationZh: '我流鼻涕两天了，能推荐一款温和不犯困的药吗？', phonetic: '/kʊd juː ˌrekəˈmend ˈsʌmθɪŋ ˈdʒentəl ðæt woʊnt meɪk miː ˈsliːpi?/', chunkGuide: 'I’ve had a runny nose for two days. | Something gentle | that won’t make me sleepy?' },
      { level: 'native', labelZh: '母语地道', targetText: "I came down with a travel cold — what's the best non-drowsy remedy, and how often should I take it?", translationZh: '旅途有点着凉感冒了——有没有不嗜睡的药推荐？多久吃一次？', phonetic: '/aɪ keɪm daʊn wɪð ə ˈtrævəl koʊld — nɑːn-ˈdraʊzi ˈremədi/', chunkGuide: 'I came down with a travel cold — | best non-drowsy remedy, | and how often should I take it?' },
    ],
  },
  friends: {
    npcLine: "Hey! Great view up here, right? I'm Alex — is this your first time visiting the city?",
    npcTranslationZh: '嗨！这上面的风景真棒对吧？我叫 Alex——你是第一次来这座城市吗？',
    npcPhonetic: '/heɪ! ɡreɪt vjuː ʌp hɪr, raɪt? aɪm ˈælɪks!/',
    npcMood: 'playful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: "Nice to meet you, Alex! Yes, it's my first time here and I love it.", translationZh: '很高兴认识你 Alex！对，我第一次来，超级喜欢这里。', phonetic: '/naɪs tə miːt juː, ˈælɪks!/', chunkGuide: 'Nice to meet you, Alex! | It’s my first time here | and I love it.' },
      { level: 'natural', labelZh: '日常自然', targetText: "Hey Alex! The view is amazing. I just arrived yesterday — any local spots or music venues you'd recommend?", translationZh: '嗨 Alex！视野太赞了。我昨天刚到——有什么当地好去处或音乐现场推荐吗？', phonetic: '/ðə vjuː ɪz əˈmeɪzɪŋ! ˈeni ˈloʊkəl spɑːts juːd ˌrekəˈmend?/', chunkGuide: 'Hey Alex! The view is amazing. | Any local spots | you’d recommend?' },
      { level: 'native', labelZh: '母语地道', targetText: "Totally! Loving the vibe so far. What kind of music are you into — we should swap contacts!", translationZh: '可不是嘛！氛围太舒服了。你平时喜欢什么音乐——咱们可以留个联系方式！', phonetic: '/ˈlʌvɪŋ ðə vaɪb soʊ fɑːr — wiː ʃʊd swɑːp ˈkɑːntækts!/', chunkGuide: 'Loving the vibe so far! | What music are you into — | we should swap contacts!' },
    ],
  },
};

const INSTANT_AR_OPENERS: Record<string, InstantOpenerSeed> = {
  cafe: {
    npcLine: 'أَهْلاً وَسَهْلاً! صَبَاحُ الخَيْرِ، مَاذَا تُحِبُّ أَنْ تَشْرَبَ اليَوْمَ؟',
    npcTranslationZh: '欢迎光临！早上好，今天想喝点什么呢？',
    npcPhonetic: 'Ahlan wa sahlan! Sabāḥ al-khayr, mādhā tuḥibbu an tashraba al-yawm?',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'صَبَاحُ النُّورِ! قَهْوَة عَرَبِيَّة مِنْ فَضْلِكَ.', translationZh: '早上好！请给我来一杯阿拉伯咖啡。', phonetic: 'Sabāḥ an-nūr! Qahwa ʿarabiyya min faḍlik.', chunkGuide: 'Sabāḥ an-nūr! | Qahwa ʿarabiyya | min faḍlik.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'مَرْحَباً! أُرِيدُ لَاتِيه بَارِد مَعَ سُكَّر قَلِيل مِنْ فَضْلِكَ.', translationZh: '你好！请给我来一杯少糖冰拿铁。', phonetic: 'Marḥaban! Urīdu lātīh bārid maʿa sukkar qalīl min faḍlik.', chunkGuide: 'Marḥaban! | Urīdu lātīh bārid | maʿa sukkar qalīl.' },
      { level: 'native', labelZh: '母语地道', targetText: 'يَا هَلَا! مُمْكِن قَهْوَة مُخْتَصَّة سَاخِنَة لِلسَّفَرِ، وَكَمِ السِّعْرُ؟', translationZh: '你好呀！可以来一杯热的手冲打包吗？请问多少钱？', phonetic: 'Yā halā! Mumkin qahwa mukhtaṣṣa sākhina lis-safar, wa kam as-siʿr?', chunkGuide: 'Yā halā! | Mumkin qahwa mukhtaṣṣa | wa kam as-siʿr?' },
    ],
  },
  airport: {
    npcLine: 'مَرْحَباً بِكَ فِي المَطَارِ! مُمْكِن جَوَاز السَّفَرِ وَتَذْكِرَة الرِّحْلَةِ مِنْ فَضْلِكَ؟',
    npcTranslationZh: '欢迎来到机场！请出示一下您的护照和机票好吗？',
    npcPhonetic: 'Marḥaban bika fī al-maṭār! Mumkin jawāz as-safar wa tadhkirat ar-riḥla min faḍlik?',
    npcMood: 'calm',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'تَفَضَّلْ، هَذَا جَوَازُ سَفَرِي. لَدَيَّ حَقِيبَةٌ وَاحِدَةٌ.', translationZh: '请拿好，这是我的护照。我有一件行李。', phonetic: 'Tafaḍḍal, hādhā jawāzu safarī. Ladayya ḥaqība wāḥida.', chunkGuide: 'Tafaḍḍal, | hādhā jawāzu safarī. | Ladayya ḥaqība wāḥida.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'تَفَضَّلْ! هَلْ يُمْكِنُنِي الحُصُولُ عَلَى مَقْعَدٍ بِجَانِبِ النَّافِذَةِ؟', translationZh: '给您！请问可以给我安排一个靠窗的座位吗？', phonetic: 'Tafaḍḍal! Hal yumkinunī al-ḥuṣūl ʿalā maqʿad bi-jānib an-nāfidha?', chunkGuide: 'Tafaḍḍal! | Hal yumkinunī | maqʿad bi-jānib an-nāfidha?' },
      { level: 'native', labelZh: '母语地道', targetText: 'أَنَا مُسَافِرٌ لِلسِّيَاحَةِ لِمُدَّةِ أُسْبُوعٍ. أَيُّ بَوَّابَةٍ لِلصُّعُودِ؟', translationZh: '我是来旅游一周的。请问是在哪个登机口登机？', phonetic: 'Anā musāfir lis-siyāḥa li-muddat usbūʿ. Ayyu bawwāba liṣ-ṣuʿūd?', chunkGuide: 'Anā musāfir lis-siyāḥa | li-muddat usbūʿ. | Ayyu bawwāba?' },
    ],
  },
  hotel: {
    npcLine: 'أَهْلاً بِكَ فِي فُنْدُقِنَا! هَلْ لَدَيْكَ حَجْزٌ مُسْبَقٌ؟ وَمَا اسْمُكَ الكَرِيمُ؟',
    npcTranslationZh: '欢迎入住我们酒店！请问您提前预订了吗？贵姓大名？',
    npcPhonetic: 'Ahlan bika fī funduqinā! Hal ladayka ḥajz musbaq? Wa mā ismuka al-karīm?',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'نَعَمْ، عِنْدِي حَجْزٌ لِثَلَاثِ لَيَالٍ.', translationZh: '是的，我预订了三晚。', phonetic: 'Naʿam, ʿindī ḥajz li-thalāth layālin.', chunkGuide: 'Naʿam, | ʿindī ḥajz | li-thalāth layālin.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'مَرْحَباً! أُرِيدُ تَسْجِيلَ الدُّخُولِ، وَهَلْ الغُرْفَةُ هَادِئَةٌ؟', translationZh: '你好！我办理入住，请问房间安静吗？', phonetic: 'Marḥaban! Urīdu tasjīl ad-dukhūl, wa hal al-ghurfa hādiʾa?', chunkGuide: 'Urīdu tasjīl ad-dukhūl, | wa hal al-ghurfa hādiʾa?' },
      { level: 'native', labelZh: '母语地道', targetText: 'شُكْراً جَزِيلاً! مَتَى وَقْتُ الإِفْطَارِ، وَمَا كَلِمَةُ مَرُورِ الوَاي فَاي؟', translationZh: '非常感谢！请问早餐几点开始，Wi-Fi 密码是多少？', phonetic: 'Shukran jazīlan! Matā waqt al-ifṭār, wa mā kalimat murūr al-wāy fāy?', chunkGuide: 'Matā waqt al-ifṭār, | wa mā kalimat murūr al-wāy fāy?' },
    ],
  },
  restaurant: {
    npcLine: 'مَسَاءُ الخَيْرِ وَأَهْلاً بِكُمْ! هَلْ تُرِيدُ قَائِمَةَ الطَّعَامِ أَمْ أَقْتَرِحُ لَكَ أَشْهَرَ أَطْبَاقِنَا؟',
    npcTranslationZh: '晚上好，欢迎光临！您要先看菜单，还是我为您推荐最受欢迎的招牌菜？',
    npcPhonetic: 'Masāʾ al-khayr wa ahlan bikum! Hal turīdu qāʾimat aṭ-ṭaʿām am aqtariḥu laka ashhar aṭbāqinā?',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'مَسَاءُ النُّورِ! مَاذَا تَنْصَحُنِي أَنْ أَطْلُبَ؟', translationZh: '晚上好！你推荐我点什么菜？', phonetic: 'Masāʾ an-nūr! Mādhā tanṣaḥunī an aṭlub?', chunkGuide: 'Masāʾ an-nūr! | Mādhā tanṣaḥunī | an aṭlub?' },
      { level: 'natural', labelZh: '日常自然', targetText: 'مِنْ فَضْلِكَ أُرِيدُ مَشَاوِي مُشَكَّلَة وَعَصِير رُمَّان طَازَج.', translationZh: '请给我来一份特色混合烤肉和一杯鲜榨石榴汁。', phonetic: 'Min faḍlik urīdu mashāwī mushakkala wa ʿaṣīr rummān ṭāzaj.', chunkGuide: 'Min faḍlik | urīdu mashāwī mushakkala | wa ʿaṣīr rummān.' },
      { level: 'native', labelZh: '母语地道', targetText: 'الأَكْلُ لَذِيذٌ جِدّاً! لَا أُحِبُّ الطَّعَامَ الحَارَّ، وَبَعْدَ ذَلِكَ الحِسَابُ مِنْ فَضْلِكَ.', translationZh: '菜太香了！我不吃辣，吃完后麻烦帮我结账。', phonetic: 'Al-akl ladhīdh jiddan! Lā uḥibbu aṭ-ṭaʿām al-ḥārr, wa al-ḥisāb min faḍlik.', chunkGuide: 'Al-akl ladhīdh jiddan! | Lā uḥibbu al-ḥārr, | al-ḥisāb min faḍlik.' },
    ],
  },
  interview: {
    npcLine: 'أَهْلاً بِكَ فِي المُقَابَلَةِ! يُمْكِنُكَ أَنْ تُعَرِّفَنِي بِنَفْسِكَ وَبِخِبْرَتِكَ المِهَنِيَّةِ بِاخْتِصَارٍ؟',
    npcTranslationZh: '欢迎来参加面试！能简短介绍一下你自己和你的工作经验吗？',
    npcPhonetic: 'Ahlan bika fī al-muqābala! Yumkinuka an tuʿarrifanī bi-nafsika wa bi-khibratika bi-ikhtiṣār?',
    npcMood: 'curious',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'شُكْراً عَلَى الفُرْصَةِ! لَدَيَّ خِبْرَةٌ فِي العَمَلِ الجَمَاعِيِّ وَالتِّقْنِيَّةِ.', translationZh: '感谢机会！我有团队协作与技术方面的经验。', phonetic: 'Shukran ʿalā al-furṣa! Ladayya khibra fī al-ʿamal al-jamāʿī wat-tiqniyya.', chunkGuide: 'Shukran ʿalā al-furṣa! | Ladayya khibra | fī at-tiqniyya.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'يُسْعِدُنِي التَّوَاجُدُ مَعَكُمْ! أُحِبُّ حَلَّ المُشْكِلَاتِ وَتَطْوِيرَ المَشَارِيعِ الدَّوْلِيَّةِ.', translationZh: '很高兴来到这里！我热爱解决问题和推进国际项目。', phonetic: 'Yusʿidunī at-tawājud maʿakum! Uḥibbu ḥall al-mushkilāt.', chunkGuide: 'Yusʿidunī at-tawājud maʿakum! | Uḥibbu ḥall al-mushkilāt.' },
      { level: 'native', labelZh: '母语地道', targetText: 'شُكْراً لِتَرْحِيبِكُمْ! مَا أَهَمُّ الأَهْدَافِ الَّتِي يَسْعَى الفَرِيقُ لِتَحْقِيقِهَا هَذَا العَامَ؟', translationZh: '感谢你们的欢迎！请问团队今年最核心的目标是什么？', phonetic: 'Mā ahamm al-ahdāf allatī yasʿā al-farīq li-taḥqīqihā hādhā al-ʿām?', chunkGuide: 'Mā ahamm al-ahdāf | allatī yasʿā al-farīq | hādhā al-ʿām?' },
    ],
  },
  shopping: {
    npcLine: 'تَفَضَّلْ! أَهْلاً بِكَ فِي السُّوقِ، هَلْ تَبْحَثُ عَنْ شَيْءٍ مُعَيَّنٍ أَوْ هَدِيَّةٍ جَمِيلَةٍ؟',
    npcTranslationZh: '请进！欢迎逛市集，您在找什么特别的东西或者礼物吗？',
    npcPhonetic: 'Tafaḍḍal! Ahlan bika fī as-sūq, hal tabḥathu ʿan shayʾ muʿayyan aw hadiyya jamīla?',
    npcMood: 'cheerful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'مَرْحَباً! بِكَمْ هَذَا مِنْ فَضْلِكَ؟', translationZh: '你好！请问这个多少钱？', phonetic: 'Marḥaban! Bi-kam hādhā min faḍlik?', chunkGuide: 'Marḥaban! | Bi-kam hādhā | min faḍlik?' },
      { level: 'natural', labelZh: '日常自然', targetText: 'هَذَا جَمِيلٌ جِدّاً! هَلْ يُوجَدُ لَوْنٌ آخَرُ أَوْ تَخْفِيضٌ بَسِيطٌ؟', translationZh: '这个太好看了！有其他颜色或者能稍微优惠一点吗？', phonetic: 'Hādhā jamīl jiddan! Hal yūjad lawn ākhar aw takhfīḍ basīṭ?', chunkGuide: 'Hādhā jamīl jiddan! | Hal yūjad takhfīḍ basīṭ?' },
      { level: 'native', labelZh: '母语地道', targetText: 'شُكْراً! سَآخُذُ هَذَا، وَمِنْ فَضْلِكَ كَيْفَ أَصِلُ إِلَى أَقْرَبِ مَحَطَّةِ مِتْرُو؟', translationZh: '谢谢我就要这个了！顺便请问最近的地铁站怎么走？', phonetic: 'Sa-ākhudhu hādhā, wa kayfa aṣilu ilā aqrab maḥaṭṭat mitrū?', chunkGuide: 'Sa-ākhudhu hādhā, | kayfa aṣilu ilā | aqrab maḥaṭṭat mitrū?' },
    ],
  },
  clinic: {
    npcLine: 'سَلَامَتُكَ! كَيْفَ يُمْكِنُنِي مُسَاعَدَتُكَ اليَوْمَ فِي الصَّيْدَلِيَّةِ؟',
    npcTranslationZh: '祝您早日康复！今天在药房有什么可以帮您的？',
    npcPhonetic: 'Salāmatak! Kayfa yumkinunī musāʿadatuka al-yawm fī aṣ-ṣaydaliyya?',
    npcMood: 'empathetic',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'عِنْدِي صُدَاعٌ وَسُعَالٌ خَفِيفٌ مُنْذُ أَمْسِ.', translationZh: '我从昨天开始有点头痛和轻咳。', phonetic: 'ʿIndī ṣudāʿ wa suʿāl khafīf mundhu ams.', chunkGuide: 'ʿIndī ṣudāʿ | wa suʿāl khafīf | mundhu ams.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'هَلْ يُوجَدُ دَوَاءٌ لِلزُّكَامِ لَا يُسَبِّبُ النُّعَاسَ؟', translationZh: '请问有不让人犯困的感冒药吗？', phonetic: 'Hal yūjad dawāʾ liz-zukām lā yusabbib an-nuʿās?', chunkGuide: 'Hal yūjad dawāʾ | liz-zukām | lā yusabbib an-nuʿās?' },
      { level: 'native', labelZh: '母语地道', targetText: 'شُكْراً جَزِيلاً! كَمْ مَرَّةً فِي اليَوْمِ يَجِبُ أَنْ أَتَنَاوَلَ هَذَا الدَّوَاءَ؟', translationZh: '非常感谢！请问这个药一天需要吃几次？', phonetic: 'Kam marratan fī al-yawm yajibu an atanāwala hādhā ad-dawāʾ?', chunkGuide: 'Kam marratan fī al-yawm | yajibu an atanāwala | hādhā ad-dawāʾ?' },
    ],
  },
  friends: {
    npcLine: 'أَهْلاً وَسَهْلاً! تَشَرَّفْنَا بِمَعْرِفَتِكَ، أَنَا كَرِيم. مِنْ أَيِّ بَلَدٍ أَنْتَ؟',
    npcTranslationZh: '你好呀！很高兴认识你，我叫卡里姆。你来自哪个国家？',
    npcPhonetic: 'Ahlan wa sahlan! Tasharrafnā bi-maʿrifatik, anā Karīm. Min ayyi balad anta?',
    npcMood: 'playful',
    rescueSuggestions: [
      { level: 'simple', labelZh: '新手最稳', targetText: 'تَشَرَّفْنَا يَا كَرِيم! أَنَا مِنَ الصِّينِ، وَسَعِيدٌ بِلِقَائِكَ.', translationZh: '很高兴认识你卡里姆！我来自中国，很开心见到你。', phonetic: 'Tasharrafnā yā Karīm! Anā min aṣ-Ṣīn, wa saʿīd bi-liqāʾik.', chunkGuide: 'Tasharrafnā yā Karīm! | Anā min aṣ-Ṣīn, | wa saʿīd bi-liqāʾik.' },
      { level: 'natural', labelZh: '日常自然', targetText: 'فُرْصَةٌ سَعِيدَةٌ! الجَوُّ هُنَا رَائِعٌ، هَلْ تُحِبُّ السَّفَرَ وَالمُوسِيقَى؟', translationZh: '很高兴遇见你！这里氛围真棒，你平时喜欢旅行和音乐吗？', phonetic: 'Furṣa saʿīda! Al-jaww hunā rāʾiʿ, hal tuḥibbu as-safar wal-mūsīqā?', chunkGuide: 'Furṣa saʿīda! | Al-jaww hunā rāʾiʿ, | hal tuḥibbu as-safar?' },
      { level: 'native', labelZh: '母语地道', targetText: 'سَعِدْتُ جِدّاً بِالحَدِيثِ مَعَكَ! لِنَبْقَ عَلَى تَوَاصُلٍ قَرِيباً.', translationZh: '和你聊天太开心了！咱们保持联系呀。', phonetic: 'Saʿidtu jiddan bil-ḥadīth maʿak! Li-nabqa ʿalā tawāṣul qarīban.', chunkGuide: 'Saʿidtu jiddan bil-ḥadīth maʿak! | Li-nabqa ʿalā tawāṣul.' },
    ],
  },
};

// ============================================================================
// INSTANT-START (<10ms) CURATED QUIZ DECKS FOR ENGLISH & ARABIC
// ============================================================================

const INSTANT_QUIZ_DECKS: Record<'en' | 'ar', { topicTitleZh: string; questions: QuizQuestionItem[] }> = {
  en: {
    topicTitleZh: '高频英语实景口语极速闯关',
    questions: [
      {
        id: 'en_q1',
        type: 'listen_choose',
        prompt: 'Listen to the barista and pick the most natural reply:',
        promptZh: '听咖啡师问话，选出最自然地道的点单回应：',
        contextZh: '在伦敦咖啡馆，咖啡师问："What can I get started for you?"',
        targetAudioText: 'Could I grab a medium iced oat latte to go, please?',
        phonetic: '/kʊd aɪ ɡræb ə ˈmiːdiəm aɪst oʊt ˈlɑːteɪ tə ɡoʊ, pliːz?/',
        options: [
          'Could I grab a medium iced oat latte to go, please?',
          'I am wanting one cold coffee taking away.',
          'Give me latte ice now please.',
          'My coffee is medium oat milk go.',
        ],
        correctAnswer: 'Could I grab a medium iced oat latte to go, please?',
        explanationZh: '英美日常点单常用 "Could I grab / get ... to go, please?"，礼貌又地道，远比直译 "I want..." 自然。',
        spokenTipZh: '把 "Could I" 连读成 /kʊdaɪ/，末尾 "please" 声调微微上扬更亲切。',
      },
      {
        id: 'en_q2',
        type: 'fill_blank',
        prompt: 'Excuse me, any ___ we could get a table by the window?',
        promptZh: '补全这句在餐厅询问靠窗座位的地道口语：',
        contextZh: '你想礼貌问服务员“有没有可能换个靠窗位”',
        targetAudioText: 'Excuse me, any chance we could get a table by the window?',
        phonetic: '/ɪkˈskjuːz miː, ˈeni tʃæns wiː kʊd ɡet ə ˈteɪbəl baɪ ðə ˈwɪndoʊ?/',
        options: ['chance', 'hope', 'maybe', 'luck'],
        correctAnswer: 'chance',
        explanationZh: '"Any chance we could...?" 是母语者最常用的礼貌请求句型，意思是“有没有可能……”。',
        spokenTipZh: '重音落在 "chance" 和 "window" 上，语速放轻松即可。',
      },
      {
        id: 'en_q3',
        type: 'speak_aloud',
        prompt: "I'm here for a five-day vacation and staying near the city center.",
        promptZh: '实景开口跟读：在机场边检流利回答出行目的与住处',
        contextZh: '入境海关问："What is the purpose of your visit?"',
        targetAudioText: "I'm here for a five-day vacation and staying near the city center.",
        phonetic: '/aɪm hɪr fɔːr ə faɪv-deɪ veɪˈkeɪʃən ænd ˈsteɪɪŋ nɪr ðə ˈsɪti ˈsentər./',
        options: [],
        correctAnswer: "I'm here for a five-day vacation and staying near the city center.",
        explanationZh: '直接交代天数（five-day vacation）+ 住宿区域，简短清晰，边检沟通一次通过。',
        spokenTipZh: '"for a" 轻读连音成 /fərə/，"five-day" 连贯不停顿。',
      },
      {
        id: 'en_q4',
        type: 'multiple_choice',
        prompt: 'How do you politely ask for the bill at a restaurant?',
        promptZh: '在国外餐厅用完餐，哪种结账表达最地道得体？',
        contextZh: '你准备结账离开，向服务员示意',
        targetAudioText: 'Could we get the check whenever you have a moment?',
        phonetic: '/kʊd wiː ɡet ðə tʃek wenˈevər juː hæv ə ˈmoʊmənt?/',
        options: [
          'Could we get the check whenever you have a moment?',
          'Pay money now please.',
          'How much money I owe you?',
          'Bring the paper of price.',
        ],
        correctAnswer: 'Could we get the check whenever you have a moment?',
        explanationZh: '美式用 "the check"，英式常用 "the bill"，加上 "whenever you have a moment" 显得格外有礼貌。',
        spokenTipZh: '"get the check" 节奏轻快，"whenever" 中间 n 与 e 自然过渡。',
      },
      {
        id: 'en_q5',
        type: 'speak_aloud',
        prompt: 'Sorry, could you say that one more time a little slower?',
        promptZh: '实景开口急救句：没听清老外说话时，优雅请对方放慢重复',
        contextZh: '对方语速太快，你想礼貌请他慢一点再说一遍',
        targetAudioText: 'Sorry, could you say that one more time a little slower?',
        phonetic: '/ˈsɑːri, kʊdʒuː seɪ ðæt wʌn mɔːr taɪm ə ˈlɪtəl ˈsloʊər?/',
        options: [],
        correctAnswer: 'Sorry, could you say that one more time a little slower?',
        explanationZh: '比生硬的 "Pardon?" 或 "I don\'t understand" 更自然友好，出国必备保命句。',
        spokenTipZh: '"could you" 自然连读为 /kʊdʒuː/，微笑着说出语气更柔和。',
      },
    ],
  },
  ar: {
    topicTitleZh: '阿拉伯语实景高频口语极速闯关',
    questions: [
      {
        id: 'ar_q1',
        type: 'listen_choose',
        prompt: 'استمع واختر الرد المناسب لصباح الخير:',
        promptZh: '听对方说「صَبَاحُ الخَيْرِ（早上好）」，最地道的阿拉伯语回应是？',
        contextZh: '在阿拉伯国家早晨走进咖啡馆，店主微笑向你问早安',
        targetAudioText: 'صَبَاحُ النُّورِ! كَيْفَ حَالُكَ؟',
        phonetic: 'Sabāḥ an-nūr! Kayfa ḥāluk?',
        options: [
          'صَبَاحُ النُّورِ! كَيْفَ حَالُكَ؟',
          'مَعَ السَّلَامَةِ الآنَ',
          'أَيْنَ المَطَارُ؟',
          'لَا أَعْرِفُ شَيْئاً',
        ],
        correctAnswer: 'صَبَاحُ النُّورِ! كَيْفَ حَالُكَ؟',
        explanationZh: '阿拉伯语经典对答礼仪：对方说 "Sabāḥ al-khayr（美好之晨）"，你回 "Sabāḥ an-nūr（光明之晨）"！',
        spokenTipZh: '注意 "Sabāḥ" 结尾的 ح 是轻柔的喉部吐气音，不要读成汉语的“哈”。',
      },
      {
        id: 'ar_q2',
        type: 'fill_blank',
        prompt: 'مِنْ ___، بِكَمْ هَذِهِ القَهْوَةُ؟',
        promptZh: '补全礼貌询问咖啡价格的阿拉伯语核心词（意为“请问 / 劳驾”）：',
        contextZh: '在市集或咖啡馆礼貌问价',
        targetAudioText: 'مِنْ فَضْلِكَ، بِكَمْ هَذِهِ القَهْوَةُ؟',
        phonetic: 'Min faḍlik, bi-kam hādhihi al-qahwa?',
        options: ['فَضْلِكَ', 'شُكْراً', 'مَسَاء', 'غَداً'],
        correctAnswer: 'فَضْلِكَ',
        explanationZh: '"مِنْ فَضْلِكَ (Min faḍlik)" 相当于英文的 "please / excuse me"，几乎所有实景对话都能用到。',
        spokenTipZh: '对男士说 min faḍlak，对女士说 min faḍlik，日常通用非常加分。',
      },
      {
        id: 'ar_q3',
        type: 'speak_aloud',
        prompt: 'أَهْلاً وَسَهْلاً! أَنَا مِنَ الصِّينِ وَتَشَرَّفْتُ بِمَعْرِفَتِكَ.',
        promptZh: '实景开口跟读：礼貌自我介绍并说“很高兴认识你”',
        contextZh: '在迪拜或利雅得结识新朋友',
        targetAudioText: 'أَهْلاً وَسَهْلاً! أَنَا مِنَ الصِّينِ وَتَشَرَّفْتُ بِمَعْرِفَتِكَ.',
        phonetic: 'Ahlan wa sahlan! Anā min aṣ-Ṣīn wa tasharraftu bi-maʿrifatik.',
        options: [],
        correctAnswer: 'أَهْلاً وَسَهْلاً! أَنَا مِنَ الصِّينِ وَتَشَرَّفْتُ بِمَعْرِفَتِكَ.',
        explanationZh: '"تَشَرَّفْتُ بِمَعْرِفَتِكَ" 意为“荣幸认识您”，是阿拉伯世界极具好感度的社交金句。',
        spokenTipZh: '分三拍读：Ahlan wa sahlan | Anā min aṣ-Ṣīn | wa tasharraftu bi-maʿrifatik。',
      },
      {
        id: 'ar_q4',
        type: 'multiple_choice',
        prompt: 'ما العبارة المناسبة لطلب الحساب في المطعم؟',
        promptZh: '在阿拉伯餐厅用完餐，礼貌要求结账应该怎么说？',
        contextZh: '向侍者示意买单',
        targetAudioText: 'الحِسَابُ مِنْ فَضْلِكَ، كَانَ الطَّعَامُ لَذِيذاً!',
        phonetic: 'Al-ḥisāb min faḍlik, kāna aṭ-ṭaʿām ladhīdhan!',
        options: [
          'الحِسَابُ مِنْ فَضْلِكَ، كَانَ الطَّعَامُ لَذِيذاً!',
          'أَيْنَ الفُنْدُقُ الكَبِيرُ؟',
          'صَبَاحُ الخَيْرِ يَا صَدِيقِي',
          'أُرِيدُ جَوَازَ السَّفَرِ',
        ],
        correctAnswer: 'الحِسَابُ مِنْ فَضْلِكَ، كَانَ الطَّعَامُ لَذِيذاً!',
        explanationZh: '"الحِسَابُ مِنْ فَضْلِكَ (Al-ḥisāb min faḍlik)" 是“请结账”，顺便夸一句 "الطَّعَامُ لَذِيذ (菜很美味)" 极受欢迎。',
        spokenTipZh: '"Al-ḥisāb" 重音在第二音节 sāb，语调温和礼貌。',
      },
      {
        id: 'ar_q5',
        type: 'speak_aloud',
        prompt: 'عَفْواً، هَلْ يُمْكِنُكَ التَّحَدُّثُ بِبُطْءٍ مِنْ فَضْلِكَ؟',
        promptZh: '实景开口急救句：请对方说慢一点',
        contextZh: '听阿拉伯语语速偏快，礼貌请求放慢速度',
        targetAudioText: 'عَفْواً، هَلْ يُمْكِنُكَ التَّحَدُّثُ بِبُطْءٍ مِنْ فَضْلِكَ؟',
        phonetic: 'ʿAfwan, hal yumkinuka at-taḥadduth bi-buṭʾin min faḍlik?',
        options: [],
        correctAnswer: 'عَفْواً، هَلْ يُمْكِنُكَ التَّحَدُّثُ بِبُطْءٍ مِنْ فَضْلِكَ؟',
        explanationZh: '用 "عَفْواً (不好意思)" 开头，再说 "بِبُطْءٍ (慢一点)"，立刻获得对方耐心放慢语速。',
        spokenTipZh: '重点清晰读出 "ʿAfwan" 和 "bi-buṭʾin" 两个关键词，对方立刻就能听懂。',
      },
    ],
  },
};

function safeJsonParse<T>(raw: string): T | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const unwrapped = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(unwrapped) as T;
  } catch {
    const start = unwrapped.indexOf('{');
    const end = unwrapped.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(unwrapped.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function raceFirstValid<T>(tasks: Array<Promise<T | null>>): Promise<T | null> {
  if (tasks.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let remaining = tasks.length;
    let settled = false;
    for (const task of tasks) {
      task
        .then((res) => {
          if (!settled && res) {
            settled = true;
            resolve(res);
            return;
          }
          remaining -= 1;
          if (!settled && remaining <= 0) {
            settled = true;
            resolve(null);
          }
        })
        .catch(() => {
          remaining -= 1;
          if (!settled && remaining <= 0) {
            settled = true;
            resolve(null);
          }
        });
    }
  });
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch(() => {
        clearTimeout(timer);
        resolve(null);
      });
  });
}

interface ModelCooldownEntry {
  until: number;
  reason: 'rpm_quota' | 'daily_quota' | 'not_found';
  logged: boolean;
}

const modelCooldowns = new Map<string, ModelCooldownEntry>();

export class LanguageCoachQuotaError extends Error {
  public readonly statusCode = 429;
  public readonly isQuotaExceeded = true;
  constructor(message: string) {
    super(message);
    this.name = 'LanguageCoachQuotaError';
  }
}

function classifyGeminiFailure(err: any): {
  isQuota: boolean;
  isDailyQuota: boolean;
  isNotFound: boolean;
  isBadRequest: boolean;
  retryDelayMs: number;
  summary: string;
} {
  const raw = String(err?.message || err || '');
  const status = Number(err?.status || err?.code || 0);
  const isQuota =
    status === 429 ||
    /\b429\b|RESOURCE_EXHAUSTED|quota|rate[- ]?limit/i.test(raw);
  const isDailyQuota = /PerDay|daily/i.test(raw);
  const isNotFound = status === 404 || /\b404\b|NOT_FOUND/i.test(raw);
  const isBadRequest = status === 400 || /\b400\b|INVALID_ARGUMENT/i.test(raw);

  let retryDelayMs = isDailyQuota ? 30 * 60_000 : 65_000;
  const retryMatch = raw.match(/retryDelay["']?\s*[:=]\s*["']?(\d+(?:\.\d+)?)s/i) || raw.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (retryMatch) {
    const secs = Number(retryMatch[1]);
    if (Number.isFinite(secs) && secs > 0) {
      retryDelayMs = Math.min(30 * 60_000, Math.max(20_000, Math.ceil(secs * 1000) + 3000));
    }
  }
  const summary = raw.length > 180 ? `${raw.slice(0, 180)}...` : raw;
  return { isQuota, isDailyQuota, isNotFound, isBadRequest, retryDelayMs, summary };
}

function isModelInCooldown(model: string): boolean {
  const entry = modelCooldowns.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    modelCooldowns.delete(model);
    return false;
  }
  return true;
}

function withTimeoutThrow<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Ultra-fast structured JSON generator with 429 quota circuit breaker:
 * Always prefers gemini-3.1-flash-lite first (high free-tier quota & minimal latency),
 * falls back to gemini-4-hydrogen only when not in 429 cooldown, and finally ONE AI router.
 */
async function generateStructuredJson<T>(opts: {
  systemInstruction: string;
  prompt: string;
  responseSchema: Record<string, any>;
  maxTokens?: number;
  timeoutMs?: number;
  /**
   * 竞速对冲（2026-11-30 实时对话加速）：首选模型超过该毫秒数还没返回时，
   * 并行启动第二个候选模型，先成功者胜出、败者立即中止。只在首选慢时才多发
   * 一次调用，不明显增加额度消耗；0/未设 = 关闭（原串行行为）。
   */
  hedgeAfterMs?: number;
  /**
   * 最快优先（2026-12-03 Boss 定版：「下一句这样说，一定要优化」）：
   * ONE AI Router 按实测速度序选路（Groq 打头、谷歌对冲，与 AI 中心
   * ONE_AI_FASTEST_FIRST_CHAT 同口径）与 Gemini 直连对冲并行竞速，
   * 先成功者胜出。只给「下一句」链的调用点开；硬过滤（付费锁/隐私/
   * 冷却）不变，付费调用恒为 0。未设 = 原行为（Gemini 直连优先）。
   */
  fastestFirst?: boolean;
}): Promise<T> {
  const ai = getGeminiClient();
  // 保密锁（2026-12-01）：所有陪练函数共用此卡口，统一拼锁，不逐个函数改
  const lockedSystemInstruction = `${opts.systemInstruction}\n${CONFIDENTIALITY_LOCK_PROMPT_EN}`;
  let sawQuotaError = false;
  const hardTimeoutMs = Math.max(18_000, opts.timeoutMs ?? 24_000);
  const idleTimeoutMs = Math.min(16_000, Math.max(12_000, Math.round(hardTimeoutMs * 0.65)));

  const callGemini = async (model: string, attemptHardMs?: number, externalSignal?: AbortSignal): Promise<T | null> => {
    if (!ai) return null;
    if (externalSignal?.aborted) return null;
    if (isModelInCooldown(model) || isGeminiModelInCooldown(model)) {
      sawQuotaError = true;
      return null;
    }
    // 每次尝试的硬上限：首选模型给短软超时（慢就立刻切下一个，不等满十几秒）
    const attemptCapMs = Math.min(hardTimeoutMs, attemptHardMs ?? hardTimeoutMs);
    const attemptIdleMs = Math.min(idleTimeoutMs, Math.max(6000, Math.round(attemptCapMs * 0.8)));

    const runOnce = async (includeThinking: boolean): Promise<T | null> => {
      const attemptController = new AbortController();
      // 竞速对冲败者中止：外部信号触发时立刻停掉本尝试（不写超时原因，
      // 分类器走普通失败路径，不污染冷却状态）。
      const onExternalAbort = () => attemptController.abort();
      if (externalSignal) {
        if (externalSignal.aborted) attemptController.abort();
        else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
      }
      let timedOutReason = '';
      let idleHandle: ReturnType<typeof setTimeout> | null = null;
      const resetIdle = () => {
        if (idleHandle) clearTimeout(idleHandle);
        idleHandle = setTimeout(() => {
          timedOutReason = `Timeout after ${attemptIdleMs}ms idle`;
          attemptController.abort();
        }, attemptIdleMs);
      };
      resetIdle();
      const hardHandle = setTimeout(() => {
        timedOutReason = `Timeout after ${attemptCapMs}ms`;
        attemptController.abort();
      }, attemptCapMs);

      try {
        const config: Record<string, any> = {
          systemInstruction: lockedSystemInstruction,
          responseMimeType: 'application/json',
          responseSchema: opts.responseSchema,
          abortSignal: attemptController.signal,
        };
        if (model === 'gemini-4-hydrogen') {
          if (includeThinking) {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
          }
        } else {
          // Ultra-fast low-latency path on gemini-3.1-flash-lite
          if (includeThinking) {
            config.thinkingConfig = { thinkingLevel: ThinkingLevel.MINIMAL };
          }
          if (opts.maxTokens) {
            config.maxOutputTokens = opts.maxTokens;
          }
        }

        const stream = await ai.models.generateContentStream({
          model,
          contents: opts.prompt,
          config,
        });
        let fullText = '';
        for await (const chunk of stream) {
          if (attemptController.signal.aborted) {
            throw new Error(timedOutReason || `Timeout after ${attemptCapMs}ms`);
          }
          resetIdle();
          if (chunk.text) {
            fullText += chunk.text;
          }
        }
        return safeJsonParse<T>(fullText);
      } catch (err: any) {
        if (attemptController.signal.aborted && timedOutReason) {
          throw new Error(timedOutReason);
        }
        throw err;
      } finally {
        if (idleHandle) clearTimeout(idleHandle);
        clearTimeout(hardHandle);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    };

    try {
      const parsed = await runOnce(true);
      if (parsed) return parsed;
      return null;
    } catch (err: any) {
      const info = classifyGeminiFailure(err);
      if (info.isQuota) {
        sawQuotaError = true;
        recordGeminiModelFailure(model, err);
        modelCooldowns.set(model, {
          until: Date.now() + info.retryDelayMs,
          reason: info.isDailyQuota ? 'daily_quota' : 'rpm_quota',
          logged: true,
        });
        console.info(
          `[LanguageCoach] ${model} quota exhausted (${info.isDailyQuota ? 'daily' : 'per-minute'}); cooling down ${Math.round(info.retryDelayMs / 1000)}s.`
        );
        return null;
      }
      if (info.isNotFound) {
        recordGeminiModelFailure(model, err);
        modelCooldowns.set(model, {
          until: Date.now() + 12 * 60 * 60_000,
          reason: 'not_found',
          logged: true,
        });
        console.info(`[LanguageCoach] ${model} not found (404); skipped.`);
        return null;
      }
      if (info.isBadRequest) {
        if (externalSignal?.aborted) return null;
        try {
          const retryParsed = await runOnce(false);
          if (retryParsed) return retryParsed;
        } catch (retryErr: any) {
          console.warn(`[LanguageCoach] ${model} retry failed:`, String(retryErr?.message || retryErr).slice(0, 180));
        }
        return null;
      }
      console.warn(`[LanguageCoach] ${model} failed:`, info.summary);
      return null;
    }
  };

  const schemaToJsonHint = (schema: Record<string, any>): any => {
    if (!schema || typeof schema !== 'object') return '';
    if (schema.type === Type.OBJECT && schema.properties) {
      const obj: Record<string, any> = {};
      for (const [k, v] of Object.entries(schema.properties)) {
        obj[k] = schemaToJsonHint(v as Record<string, any>);
      }
      return obj;
    }
    if (schema.type === Type.ARRAY && schema.items) {
      return [schemaToJsonHint(schema.items)];
    }
    if (schema.type === Type.BOOLEAN) return false;
    if (schema.type === Type.NUMBER || schema.type === Type.INTEGER) return 0;
    return schema.description || 'string';
  };

  const jsonShapeHint = JSON.stringify(schemaToJsonHint(opts.responseSchema));

  const routerRunner = (excludeGemini: boolean, fastest = false): Promise<T | null> =>
    withTimeout(
      oneAiRouter
        .executeUnifiedTurn({
          requestId: `lang_coach_${Date.now()}`,
          userId: null,
          subjectKey: 'language_coach',
          userTier: 'free',
          prompt: opts.prompt,
          messages: [
            {
              role: 'system',
              content: `${lockedSystemInstruction}\nReturn ONLY one valid compact JSON object with NO markdown fences and NO extra commentary, matching this exact schema shape:\n${jsonShapeHint}`,
            },
            { role: 'user', content: opts.prompt },
          ],
          mode: 'language-tutor',
          requiresStructuredOutput: false,
          excludeProviders: excludeGemini ? ['gemini'] : undefined,
          // 最快优先（2026-12-03）：速度序选路 Groq > 谷歌 > Cerebras > Kilo…
          preferFastest: fastest || undefined,
          maxTokens: 1200,
          stream: false,
        })
        .then((r) => {
          if (r.errorCategory === 'quota_exhausted' || r.errorCategory === 'rate_limited') {
            sawQuotaError = true;
          }
          return r.success && r.content ? safeJsonParse<T>(r.content) : null;
        }),
      20_000
    );

  const startedAt = Date.now();
  const langCfg = getBossAiModulesConfig().language;
  const preferRouterFirst =
    langCfg.provider === 'one-ai-router' || langCfg.primaryModel === 'one-ai-router';

  if (preferRouterFirst) {
    const routed = await routerRunner(false);
    if (routed) {
      recordBossModuleAiEvent('language', {
        provider: 'ONE AI Router',
        model: 'one-ai-router',
        voice: langCfg.voiceName,
        latencyMs: Date.now() - startedAt,
        status: 'ok',
      });
      return scrubStructuredStrings(routed);
    }
  }

  if (ai) {
    const sanitizeModel = (m: string | null | undefined): string | null => {
      if (!m || m === 'one-ai-router' || m === 'gemini-3-flash-preview' || m === 'gemini-3.8-flash') return null;
      if (m === 'gemini-3.1-flash-lite') return 'gemini-3.5-flash-lite';
      return m;
    };
    // Always try fast high-quota gemini-3.5-flash-lite BEFORE gemini-4-hydrogen
    const geminiCandidates = Array.from(
      new Set(
        [
          'gemini-3.5-flash-lite',
          sanitizeModel(langCfg.primaryModel),
          sanitizeModel(langCfg.fallbackModel),
          'gemini-4-hydrogen',
        ].filter(Boolean) as string[]
      )
    );
    // 竞速对冲：首选模型超过 hedgeAfterMs 还没返回（或已快速失败）时并行启动
    // 第二候选，先成功者胜出、败者立即中止。把「首选慢→等满 7 秒软超时→
    // 再串行试下一个」的尾延迟压掉；首选快时不发第二次调用。
    // Gemini 直连候选链（对冲竞速或串行）：抽成函数，供最快优先时与
    // ONE AI Router 速度序车道并行竞速（2026-12-03）。行为与原内联代码一致。
    const runGeminiCandidates = async (): Promise<T | null> => {
    const hedgeAfterMs = Math.max(0, opts.hedgeAfterMs ?? 0);
    if (hedgeAfterMs > 0 && geminiCandidates.length >= 2) {
      const [firstModel, secondModel] = geminiCandidates;
      const firstAbort = new AbortController();
      const secondAbort = new AbortController();
      const hedged = await new Promise<{ result: T; model: string } | null>((resolve) => {
        let settled = false;
        let firstSettled = false;
        let secondStarted = false;
        const settle = (value: { result: T; model: string } | null) => {
          if (settled) return;
          settled = true;
          resolve(value);
        };
        const startSecond = () => {
          if (secondStarted || settled) return;
          secondStarted = true;
          void callGemini(secondModel, undefined, secondAbort.signal).then((result) => {
            if (settled) return;
            if (result) {
              firstAbort.abort();
              settle({ result, model: secondModel });
            } else if (firstSettled) {
              settle(null);
            }
          });
        };
        const hedgeTimer = setTimeout(startSecond, hedgeAfterMs);
        void callGemini(firstModel, 7000, firstAbort.signal).then((result) => {
          firstSettled = true;
          clearTimeout(hedgeTimer);
          if (settled) return;
          if (result) {
            secondAbort.abort();
            settle({ result, model: firstModel });
          } else if (!secondStarted) {
            startSecond();
          }
          // 第二候选已在跑时由它的回调收尾
        });
      });
      if (hedged) {
        recordBossModuleAiEvent('language', {
          provider: 'Gemini',
          model: hedged.model,
          voice: langCfg.voiceName,
          latencyMs: Date.now() - startedAt,
          status: hedged.model === geminiCandidates[0] ? 'ok' : 'fallback',
        });
        return hedged.result;
      }
      // 前两个候选都失败：继续串行试剩余候选（若有）
      for (let i = 2; i < geminiCandidates.length; i++) {
        const m = geminiCandidates[i];
        const result = await callGemini(m);
        if (result) {
          recordBossModuleAiEvent('language', {
            provider: 'Gemini',
            model: m,
            voice: langCfg.voiceName,
            latencyMs: Date.now() - startedAt,
            status: 'fallback',
          });
          return scrubStructuredStrings(result);
        }
      }
    } else {
      for (let i = 0; i < geminiCandidates.length; i++) {
        const m = geminiCandidates[i];
        // 首选模型 7 秒软超时：教案卡是实时陪练的辅助，不能让学员等十几秒
        const result = await callGemini(m, i === 0 ? 7000 : undefined);
        if (result) {
          recordBossModuleAiEvent('language', {
            provider: 'Gemini',
            model: m,
            voice: langCfg.voiceName,
            latencyMs: Date.now() - startedAt,
            status: i === 0 ? 'ok' : 'fallback',
          });
          return scrubStructuredStrings(result);
        }
      }
    }
    return null;
    };

    // 最快优先（2026-12-03 Boss 定版）：Router 速度序车道（Groq 打头、谷歌
    // 对冲）与 Gemini 直连对冲并行竞速，先成功者胜出；两路都失败再走原兜底。
    if (opts.fastestFirst) {
      const firstSuccess = (promises: Array<Promise<T | null>>): Promise<T | null> =>
        new Promise((resolve) => {
          let pending = promises.length;
          let done = false;
          for (const p of promises) {
            void p
              .then((v) => {
                if (done) return;
                if (v) {
                  done = true;
                  resolve(v);
                  return;
                }
                pending -= 1;
                if (pending === 0) resolve(null);
              })
              .catch(() => {
                if (done) return;
                pending -= 1;
                if (pending === 0) resolve(null);
              });
          }
        });
      const raced = await firstSuccess([routerRunner(false, true), runGeminiCandidates()]);
      if (raced) {
        recordBossModuleAiEvent('language', {
          provider: 'ONE AI Router (fastest) / Gemini',
          model: 'fastest-first',
          voice: langCfg.voiceName,
          latencyMs: Date.now() - startedAt,
          status: 'ok',
        });
        return scrubStructuredStrings(raced);
      }
    } else {
      const geminiResult = await runGeminiCandidates();
      if (geminiResult) return geminiResult;
    }
    const routed = await routerRunner(true);
    if (routed) {
      recordBossModuleAiEvent('language', {
        provider: 'ONE AI Router',
        model: 'one-ai-router',
        voice: langCfg.voiceName,
        latencyMs: Date.now() - startedAt,
        status: 'fallback',
      });
      return scrubStructuredStrings(routed);
    }
  } else {
    const routed = await routerRunner(false);
    if (routed) {
      recordBossModuleAiEvent('language', {
        provider: 'ONE AI Router',
        model: 'one-ai-router',
        voice: langCfg.voiceName,
        latencyMs: Date.now() - startedAt,
        status: 'ok',
      });
      return scrubStructuredStrings(routed);
    }
  }

  recordBossModuleAiEvent('language', {
    provider: 'Gemini / ONE AI',
    model: langCfg.primaryModel,
    voice: langCfg.voiceName,
    latencyMs: Date.now() - startedAt,
    status: 'error',
    error: sawQuotaError ? 'Gemini free-tier quota exhausted (429)' : 'All language coach models unavailable',
  });
  if (sawQuotaError) {
    // 2026-12-01 Boss 定版：用户侧永不出现额度墙。错误类只作内部遥测分类，
    // 文案中性化；各陪练函数均已 catch 后走内置兜底，本消息不应到达用户。
    throw new LanguageCoachQuotaError('语言教练这会儿有点忙。');
  }
  throw new Error('语言教练响应繁忙，请再试一次。');
}

const RESCUE_CARD_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    level: { type: Type.STRING, description: 'One of: simple, natural, native' },
    labelZh: { type: Type.STRING, description: 'Short Chinese label like 新手最稳, 日常自然, 母语地道' },
    targetText: { type: Type.STRING, description: 'Exact spoken sentence in target language' },
    translationZh: { type: Type.STRING, description: 'Natural Chinese translation' },
    phonetic: { type: Type.STRING, description: 'IPA or clear romanized pronunciation guide' },
    chunkGuide: { type: Type.STRING, description: 'Phrase chunking with | separators for spoken rhythm' },
  },
  required: ['level', 'labelZh', 'targetText', 'translationZh', 'phonetic', 'chunkGuide'],
};

export async function generateLanguageQuizPack(params: {
  targetLang: SupportedStudyLang;
  level?: StudyLevel;
  topic?: string;
  count?: number;
  forceFresh?: boolean;
}): Promise<{
  targetLang: SupportedStudyLang;
  topicTitleZh: string;
  level: StudyLevel;
  questions: QuizQuestionItem[];
}> {
  const langMeta = getLangMeta(params.targetLang);
  const level: StudyLevel = params.level || 'intermediate';
  const count = Math.max(4, Math.min(8, params.count || 5));
  const rawTopic = (params.topic || '').trim();
  const isDefaultTopic =
    !rawTopic ||
    rawTopic === '日常实景口语与高频沟通' ||
    rawTopic === '日常高频口语与实景应答' ||
    rawTopic === '日常高频口语' ||
    rawTopic === '实景口语';

  // Instant-start (<10ms!) curated pack for English & Arabic default drills so learners start immediately!
  if (!params.forceFresh && isDefaultTopic && (params.targetLang === 'en' || params.targetLang === 'ar')) {
    const deck = INSTANT_QUIZ_DECKS[params.targetLang];
    return {
      targetLang: params.targetLang,
      topicTitleZh: deck.topicTitleZh,
      level,
      questions: deck.questions.slice(0, count),
    };
  }

  const topic = rawTopic || '日常实景口语与高频沟通';

  const systemInstruction = `You are a fast, engaging ${langMeta.nameEn} (${langMeta.nameZh}) spoken-language coach for Chinese-speaking learners.
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
- Create ${count} practical real-life questions mixing: "multiple_choice", "fill_blank", "listen_choose", and "speak_aloud".
- For "multiple_choice", "fill_blank", and "listen_choose": 4 distinct options, one exact match to correctAnswer.
- For "speak_aloud": options=[], correctAnswer=targetAudioText.
- Keep explanations (explanationZh) and spokenTipZh crisp and concise.
${IDENTITY_LOCK_PROMPT_EN}`;

  const prompt = `Create ${count} ${langMeta.nameEn} (${langMeta.nativeName}) interactive exercises. Level: ${level}. Topic: ${topic}.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      topicTitleZh: { type: Type.STRING },
      questions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            type: { type: Type.STRING },
            prompt: { type: Type.STRING },
            promptZh: { type: Type.STRING },
            contextZh: { type: Type.STRING },
            targetAudioText: { type: Type.STRING },
            phonetic: { type: Type.STRING },
            options: { type: Type.ARRAY, items: { type: Type.STRING } },
            correctAnswer: { type: Type.STRING },
            explanationZh: { type: Type.STRING },
            spokenTipZh: { type: Type.STRING },
          },
          required: [
            'id',
            'type',
            'prompt',
            'promptZh',
            'contextZh',
            'targetAudioText',
            'phonetic',
            'options',
            'correctAnswer',
            'explanationZh',
            'spokenTipZh',
          ],
        },
      },
    },
    required: ['topicTitleZh', 'questions'],
  };

  let result: { topicTitleZh: string; questions: QuizQuestionItem[] } | null = null;
  try {
    result = await generateStructuredJson<{ topicTitleZh: string; questions: QuizQuestionItem[] }>({
      systemInstruction,
      prompt,
      responseSchema: schema,
    });
  } catch {
    result = null;
  }

  const validTypes = new Set(['multiple_choice', 'fill_blank', 'listen_choose', 'speak_aloud']);
  const normalizedQuestions = (result && Array.isArray(result.questions) ? result.questions : []).map((q, idx) => ({
    id: q.id || `q_${Date.now()}_${idx}`,
    type: (validTypes.has(q.type) ? q.type : 'multiple_choice') as QuizQuestionItem['type'],
    prompt: String(q.prompt || '').trim(),
    promptZh: String(q.promptZh || '').trim(),
    contextZh: String(q.contextZh || '').trim(),
    targetAudioText: String(q.targetAudioText || q.correctAnswer || q.prompt || '').trim(),
    phonetic: String(q.phonetic || '').trim(),
    options: Array.isArray(q.options) ? q.options.map((o) => String(o).trim()).filter(Boolean) : [],
    correctAnswer: String(q.correctAnswer || '').trim(),
    explanationZh: String(q.explanationZh || '').trim(),
    spokenTipZh: String(q.spokenTipZh || '').trim(),
  }));

  if (normalizedQuestions.length === 0) {
    if (params.targetLang === 'en' || params.targetLang === 'ar') {
      const deck = INSTANT_QUIZ_DECKS[params.targetLang];
      return {
        targetLang: params.targetLang,
        topicTitleZh: topic || deck.topicTitleZh,
        level,
        questions: deck.questions.slice(0, count),
      };
    }
    throw new Error('未能生成有效题目，请重试。');
  }

  return {
    targetLang: params.targetLang,
    topicTitleZh: result?.topicTitleZh || topic,
    level,
    questions: normalizedQuestions,
  };
}

export async function startRoleplaySession(params: {
  targetLang: SupportedStudyLang;
  scenarioId?: string;
  customScenario?: string;
  level?: StudyLevel;
}): Promise<RoleplayTurnResponse> {
  const langMeta = getLangMeta(params.targetLang);
  const level: StudyLevel = params.level || 'intermediate';
  const preset = ROLEPLAY_SCENARIOS.find((s) => s.id === params.scenarioId) || ROLEPLAY_SCENARIOS[0];
  const isCustom = Boolean(params.customScenario && params.customScenario.trim());

  const defaultMissions: RoleplayMissionItem[] = preset.missionsZh.map((zh, idx) => ({
    id: `m_${idx + 1}`,
    labelZh: zh,
    labelEn: preset.missionsEn[idx] || zh,
    completed: false,
  }));

  // INSTANT (<10ms!) launch for ALL 8 English & Arabic real-world scenarios!
  if (!isCustom) {
    const instantMap = params.targetLang === 'ar' ? INSTANT_AR_OPENERS : params.targetLang === 'en' ? INSTANT_EN_OPENERS : null;
    const instantSeed = instantMap?.[preset.id];
    if (instantSeed) {
      return {
        scenarioId: preset.id,
        scenarioTitle: preset.titleZh,
        npcRole: `${preset.npcRoleZh} (${preset.npcRoleEn})`,
        targetLang: params.targetLang,
        npcLine: instantSeed.npcLine,
        npcTranslationZh: instantSeed.npcTranslationZh,
        npcPhonetic: instantSeed.npcPhonetic,
        npcMood: instantSeed.npcMood,
        rescueSuggestions: instantSeed.rescueSuggestions,
        missions: defaultMissions,
      };
    }
  }

  const scenarioTitle = isCustom ? params.customScenario!.trim() : preset.titleZh;
  const scenarioSetting = isCustom
    ? `Real-world spoken scenario: ${params.customScenario!.trim()}`
    : `${preset.titleEn} — ${preset.settingEn}`;
  const npcRole = isCustom ? `Native ${langMeta.nameEn} partner` : `${preset.npcRoleEn} (${preset.npcRoleZh})`;

  const systemInstruction = `Play a genuinely warm, lively, emotionally real ${langMeta.nameEn} (${langMeta.nativeName}) person in "${scenarioSetting}" chatting with a Chinese learner (level: ${level}).
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
- Sound like a real smiling local person—never stiff or textbook-like.
- Output 1–2 crisp natural spoken sentences (npcLine), heartfelt natural Chinese translation (npcTranslationZh), clean phonetic guide (npcPhonetic), 3 distinct graded rescueSuggestions (simple/natural/native) that DIRECTLY answer your opening question, and 3 missions. Be fast, warm, and concise.\n${buildClockPromptSection(new Date(), undefined, 'en')}\n${IDENTITY_LOCK_PROMPT_EN}`;

  const prompt = `Start roleplay in ${langMeta.nameEn}. Scenario: ${scenarioSetting}. Role: ${npcRole}.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      scenarioTitle: { type: Type.STRING },
      npcRole: { type: Type.STRING },
      npcLine: { type: Type.STRING },
      npcTranslationZh: { type: Type.STRING },
      npcPhonetic: { type: Type.STRING },
      npcMood: { type: Type.STRING },
      rescueSuggestions: { type: Type.ARRAY, items: RESCUE_CARD_SCHEMA },
      missions: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            labelZh: { type: Type.STRING },
            labelEn: { type: Type.STRING },
            completed: { type: Type.BOOLEAN },
          },
          required: ['id', 'labelZh', 'labelEn', 'completed'],
        },
      },
    },
    required: ['scenarioTitle', 'npcRole', 'npcLine', 'npcTranslationZh', 'npcPhonetic', 'npcMood', 'rescueSuggestions', 'missions'],
  };

  const out = await generateStructuredJson<any>({
    systemInstruction,
    prompt,
    responseSchema: schema,
  });

  const moods = new Set(['cheerful', 'curious', 'empathetic', 'playful', 'calm']);
  const missions: RoleplayMissionItem[] =
    Array.isArray(out.missions) && out.missions.length > 0
      ? out.missions.slice(0, 4).map((m: any, idx: number) => ({
          id: String(m.id || `m_${idx + 1}`),
          labelZh: String(m.labelZh || preset.missionsZh[idx] || '完成自然交流'),
          labelEn: String(m.labelEn || preset.missionsEn[idx] || 'Complete exchange'),
          completed: false,
        }))
      : defaultMissions;

  return {
    scenarioId: isCustom ? 'custom' : preset.id,
    scenarioTitle: isCustom ? out.scenarioTitle || scenarioTitle : preset.titleZh,
    npcRole: out.npcRole || npcRole,
    targetLang: params.targetLang,
    npcLine: String(out.npcLine || '').trim(),
    npcTranslationZh: String(out.npcTranslationZh || '').trim(),
    npcPhonetic: String(out.npcPhonetic || '').trim(),
    npcMood: (moods.has(out.npcMood) ? out.npcMood : 'cheerful') as RoleplayTurnResponse['npcMood'],
    rescueSuggestions: normalizeRescueCards(out.rescueSuggestions),
    missions,
  };
}

export async function continueRoleplayTurn(params: {
  targetLang: SupportedStudyLang;
  scenarioId?: string;
  scenarioTitle: string;
  npcRole: string;
  level?: StudyLevel;
  history: Array<{ role: 'npc' | 'user'; text: string }>;
  userMessage: string;
  missions?: RoleplayMissionItem[];
}): Promise<RoleplayTurnResponse> {
  const langMeta = getLangMeta(params.targetLang);
  const level: StudyLevel = params.level || 'intermediate';
  const histText = params.history
    .slice(-10)
    .map((h) => `${h.role === 'npc' ? 'Partner' : 'Learner'}: ${h.text}`)
    .join('\n');
  const missionText = (params.missions || [])
    .map((m, idx) => `${idx}:[${m.completed ? '1' : '0'}] ${m.labelZh}`)
    .join('; ');

  const systemInstruction = `Play a genuinely warm, attentive, lifelike ${langMeta.nameEn} (${langMeta.nativeName}) partner ("${params.npcRole}") in "${params.scenarioTitle}" (level: ${level}).
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
- STRICT LOGICAL COHERENCE: Remember everything the learner already told you in History (orders, preferences, details). NEVER re-ask something already answered, NEVER reset the conversation, and NEVER ignore what they just said.
- 2-BEAT HUMAN FLOW in npcLine (1–2 crisp spoken sentences): First react warmly and specifically to what the learner JUST said, then naturally advance the scene with 1 logical follow-up question or next step.
- npcTranslationZh: warm, natural spoken Chinese (never stiff translationese); npcPhonetic: compact romanization/IPA.
- userFeedback: sincere, specific encouragement in praiseZh referencing what they actually said (never generic template praise!), plus natural betterWay, betterWayZh, and gentle brief pronunciationTipZh.
- rescueSuggestions: 3 distinct, ready-to-say graded replies (simple / natural / native) that DIRECTLY answer YOUR NEW npcLine without repeating what the learner already said.
- doneMissionIndices: array of 0-based completed mission indices. Keep every field crisp and fast; zero Markdown or emojis.\n${buildClockPromptSection(new Date(), undefined, 'en')}`;

  const prompt = `Missions: ${missionText || 'none'}\nFull recent conversation:\n${histText}\nLearner JUST said: "${params.userMessage}"`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      npcLine: { type: Type.STRING },
      npcTranslationZh: { type: Type.STRING },
      npcPhonetic: { type: Type.STRING },
      npcMood: { type: Type.STRING },
      userFeedback: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.NUMBER },
          praiseZh: { type: Type.STRING },
          betterWay: { type: Type.STRING },
          betterWayZh: { type: Type.STRING },
          pronunciationTipZh: { type: Type.STRING },
        },
        required: ['score', 'praiseZh', 'betterWay', 'betterWayZh', 'pronunciationTipZh'],
      },
      rescueSuggestions: { type: Type.ARRAY, items: RESCUE_CARD_SCHEMA },
      doneMissionIndices: { type: Type.ARRAY, items: { type: Type.NUMBER } },
    },
    required: ['npcLine', 'npcTranslationZh', 'npcPhonetic', 'npcMood', 'userFeedback', 'rescueSuggestions', 'doneMissionIndices'],
  };

  const out = await generateStructuredJson<any>({
    systemInstruction,
    prompt,
    responseSchema: schema,
  });

  const doneSet = new Set<number>(
    Array.isArray(out.doneMissionIndices) ? out.doneMissionIndices.map((n: any) => Number(n)) : []
  );
  const updatedMissions = (params.missions || []).map((m, idx) => ({
    ...m,
    completed: m.completed || doneSet.has(idx),
  }));

  const moods = new Set(['cheerful', 'curious', 'empathetic', 'playful', 'calm']);
  return {
    scenarioId: params.scenarioId || 'custom',
    scenarioTitle: params.scenarioTitle,
    npcRole: params.npcRole,
    targetLang: params.targetLang,
    npcLine: String(out.npcLine || '').trim(),
    npcTranslationZh: String(out.npcTranslationZh || '').trim(),
    npcPhonetic: String(out.npcPhonetic || '').trim(),
    npcMood: (moods.has(out.npcMood) ? out.npcMood : 'cheerful') as RoleplayTurnResponse['npcMood'],
    userFeedback: out.userFeedback
      ? {
          // 诚实评分：去掉 50 分地板，说得差就如实给低分（鼓励放在 praiseZh 里，不靠假分）
          score: Math.max(0, Math.min(100, Math.round(Number(out.userFeedback.score) || 0))),
          praiseZh: String(out.userFeedback.praiseZh || '表达很清晰！').trim(),
          betterWay: String(out.userFeedback.betterWay || '').trim(),
          betterWayZh: String(out.userFeedback.betterWayZh || '').trim(),
          pronunciationTipZh: String(out.userFeedback.pronunciationTipZh || '').trim(),
        }
      : undefined,
    rescueSuggestions: normalizeRescueCards(out.rescueSuggestions),
    missions: updatedMissions,
  };
}

/**
 * 口语急救兜底卡（2026-12-01 持续优化）：免费额度耗尽/模型链全失败时，
 * 不让学员等十几秒后只拿到报错——立即返回内置通用接话句（阿/英全标符号），
 * 其余语言保持原报错行为。内容为日常万能句：请对方重复/慢一点/问候回应。
 */
function buildInstantRescueFallback(targetLang: SupportedStudyLang): SpokenRescueResponse | null {
  const coachReplyZh = '别紧张，先用下面任意一句接上，点小喇叭可以先听示范：';
  if (targetLang === 'ar') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: 'عَفْوًا، هَلْ يُمْكِنُكَ أَنْ تُعِيدَ مَا قُلْتَهُ؟',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: 'ʿafwan, hal yumkinuka an tuʿīda mā qultahu?',
          chunkGuide: 'عَفْوًا | هَلْ يُمْكِنُكَ | أَنْ تُعِيدَ مَا قُلْتَهُ؟',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: 'أَنَا أَتَعَلَّمُ الْعَرَبِيَّةَ، هَلْ يُمْكِنُكَ أَنْ تَتَحَدَّثَ بِبُطْءٍ؟',
          translationZh: '我在学阿拉伯语，你能说慢一点吗？',
          phonetic: 'anā ataʿallamu al-ʿarabiyyata, hal yumkinuka an tataḥaddatha bi-buṭʾin?',
          chunkGuide: 'أَنَا أَتَعَلَّمُ الْعَرَبِيَّةَ | هَلْ يُمْكِنُكَ | أَنْ تَتَحَدَّثَ بِبُطْءٍ؟',
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: 'شُكْرًا لَكَ، أَنَا بِخَيْرٍ وَالْحَمْدُ لِلَّهِ، وَأَنْتَ؟',
          translationZh: '谢谢你，我很好，感谢真主，你呢？',
          phonetic: 'shukran laka, anā bi-khayrin wa-l-ḥamdu lillāhi, wa-anta?',
          chunkGuide: 'شُكْرًا لَكَ | أَنَا بِخَيْرٍ | وَالْحَمْدُ لِلَّهِ | وَأَنْتَ؟',
        },
      ],
    };
  }
  if (targetLang === 'en') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: 'Sorry, could you say that again?',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: '/ˈsɒri, kʊd juː seɪ ðæt əˈɡen/',
          chunkGuide: 'Sorry | could you say that again?',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: "I'm still learning English. Could you speak a little slower?",
          translationZh: '我还在学英语，你能说慢一点吗？',
          phonetic: '/aɪm stɪl ˈlɜːnɪŋ ˈɪŋɡlɪʃ. kʊd juː spiːk ə ˈlɪtl ˈsləʊə/',
          chunkGuide: "I'm still learning English | Could you speak a little slower?",
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: "Thanks, I'm doing well! How about you?",
          translationZh: '谢谢，我很好！你呢？',
          phonetic: '/θæŋks, aɪm ˈduːɪŋ wel! haʊ əˈbaʊt juː/',
          chunkGuide: "Thanks | I'm doing well! | How about you?",
        },
      ],
    };
  }
  if (targetLang === 'fr') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: 'Pardon, tu peux répéter ?',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: '/paʁ.dɔ̃ ty pø ʁe.pe.te/',
          chunkGuide: 'Pardon | tu peux répéter ?',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: "J'apprends le français, tu peux parler plus lentement ?",
          translationZh: '我在学法语，你能说慢一点吗？',
          phonetic: '/ʒa.pʁɑ̃ lə fʁɑ̃.sɛ ty pø paʁ.le ply lɑ̃t.mɑ̃/',
          chunkGuide: "J'apprends le français | tu peux parler plus lentement ?",
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: 'Merci, je vais très bien ! Et toi ?',
          translationZh: '谢谢，我很好！你呢？',
          phonetic: '/mɛʁ.si ʒə vɛ tʁɛ bjɛ̃ e twa/',
          chunkGuide: 'Merci | je vais très bien ! | Et toi ?',
        },
      ],
    };
  }
  if (targetLang === 'es') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: 'Perdón, ¿puedes repetirlo?',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: '/peɾˈðon ˈpweðes repeˈtiɾlo/',
          chunkGuide: 'Perdón | ¿puedes repetirlo?',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: 'Estoy aprendiendo español, ¿puedes hablar más despacio?',
          translationZh: '我在学西班牙语，你能说慢一点吗？',
          phonetic: '/esˈtoj apɾenˈdjendo espaˈɲol ˈpweðes aˈβlaɾ mas desˈpasjo/',
          chunkGuide: 'Estoy aprendiendo español | ¿puedes hablar más despacio?',
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: '¡Gracias, estoy muy bien! ¿Y tú?',
          translationZh: '谢谢，我很好！你呢？',
          phonetic: '/ˈɡɾasjas esˈtoj muj bjen i tu/',
          chunkGuide: '¡Gracias | estoy muy bien! | ¿Y tú?',
        },
      ],
    };
  }
  if (targetLang === 'ja') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: 'すみません、もう一度言ってくれますか？',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: 'sumimasen, mō ichido itte kuremasu ka?',
          chunkGuide: 'すみません | もう一度 | 言ってくれますか？',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: '日本語を勉強中です。ゆっくり話してくれますか？',
          translationZh: '我在学日语，你能说慢一点吗？',
          phonetic: 'nihongo o benkyōchū desu. yukkuri hanashite kuremasu ka?',
          chunkGuide: '日本語を勉強中です | ゆっくり | 話してくれますか？',
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: 'ありがとう、元気です！あなたは？',
          translationZh: '谢谢，我很好！你呢？',
          phonetic: 'arigatō, genki desu! anata wa?',
          chunkGuide: 'ありがとう | 元気です！ | あなたは？',
        },
      ],
    };
  }
  if (targetLang === 'ko') {
    return {
      targetLang,
      coachReplyZh,
      expressions: [
        {
          level: 'simple',
          labelZh: '新手最稳',
          targetText: '죄송한데, 다시 말해 주실 수 있어요?',
          translationZh: '不好意思，你能再说一遍吗？',
          phonetic: 'joesonghande, dasi malhae jusil su isseoyo?',
          chunkGuide: '죄송한데 | 다시 | 말해 주실 수 있어요?',
        },
        {
          level: 'natural',
          labelZh: '日常自然',
          targetText: '한국어를 배우고 있어요. 천천히 말해 주실 수 있어요?',
          translationZh: '我在学韩语，你能说慢一点吗？',
          phonetic: 'hangugeoreul baeugo isseoyo. cheoncheonhi malhae jusil su isseoyo?',
          chunkGuide: '한국어를 배우고 있어요 | 천천히 | 말해 주실 수 있어요?',
        },
        {
          level: 'native',
          labelZh: '母语地道',
          targetText: '감사합니다, 잘 지내요! 당신은요?',
          translationZh: '谢谢，我很好！你呢？',
          phonetic: 'gamsahamnida, jal jinaeyo! dangsineunyo?',
          chunkGuide: '감사합니다 | 잘 지내요! | 당신은요?',
        },
      ],
    };
  }
  return null;
}

/**
 * 「下一句你可以这样说」内置精选句兜底（2026-12-01 Boss 定版：不要设上限，
 * 用户侧永不出现额度墙）。免费端点全忙/全失败时立即给通用接话句，
 * 保证每一次点开都有下一句可说；阿语全标符号。内容为日常万能接话：
 * 直接回答 / 分享细节 / 顺势反问 / 没听清请重复，轮换避开已展示过的。
 */
const BUILTIN_NEXT_SUGGESTIONS: Record<string, WorldNextReplySuggestion[]> = {
  ar: [
    { targetText: 'نعم، هذا صحيح تمامًا.', vocalizedText: 'نَعَمْ، هٰذَا صَحِيحٌ تَمَامًا.', romanization: 'naʿam, hādhā ṣaḥīḥun tamāman.', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: 'أنا أتعلم العربية الآن، هل يمكنك أن تتحدث ببطء؟', vocalizedText: 'أَنَا أَتَعَلَّمُ الْعَرَبِيَّةَ الْآنَ، هَلْ يُمْكِنُكَ أَنْ تَتَحَدَّثَ بِبُطْءٍ؟', romanization: 'anā ataʿallamu al-ʿarabiyyata al-ʾāna, hal yumkinuka an tataḥaddatha bi-buṭʾin?', translationZh: '我正在学阿拉伯语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'وأنت، ماذا تفعل اليوم؟', vocalizedText: 'وَأَنْتَ، مَاذَا تَفْعَلُ الْيَوْمَ؟', romanization: 'wa-anta, mādhā tafʿalu al-yawma?', translationZh: '你呢，你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'عفوًا، هل يمكنك أن تعيد ما قلته؟', vocalizedText: 'عَفْوًا، هَلْ يُمْكِنُكَ أَنْ تُعِيدَ مَا قُلْتَهُ؟', romanization: 'ʿafwan, hal yumkinuka an tuʿīda mā qultahu?', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'أنا بخير والحمد لله، شكرًا لك.', vocalizedText: 'أَنَا بِخَيْرٍ وَالْحَمْدُ لِلَّهِ، شُكْرًا لَكَ.', romanization: 'anā bi-khayrin wa-l-ḥamdu lillāhi, shukran laka.', translationZh: '我很好，感谢真主，谢谢你。', toneTagZh: '直接回答' },
    { targetText: 'هذا جميل جدًا، أخبرني المزيد.', vocalizedText: 'هٰذَا جَمِيلٌ جِدًّا، أَخْبِرْنِي الْمَزِيدَ.', romanization: 'hādhā jamīlun jiddan, akhbirnī al-mazīda.', translationZh: '这太好了，跟我多说说。', toneTagZh: '顺势反问' },
    // 2026-12-03 扩容：池子只有 6 条时兜底模式两轮就重复，补 6 条全符号精选句
    { targetText: 'شكرًا جزيلًا لك، أنت لطيف جدًا.', vocalizedText: 'شُكْرًا جَزِيلًا لَكَ، أَنْتَ لَطِيفٌ جِدًّا.', romanization: 'shukran jazīlan laka, anta laṭīfun jiddan.', translationZh: '非常感谢你，你真好。', toneTagZh: '直接回答' },
    { targetText: 'أنا أحب هذا الموضوع كثيرًا.', vocalizedText: 'أَنَا أُحِبُّ هٰذَا الْمَوْضُوعَ كَثِيرًا.', romanization: 'anā uḥibbu hādhā al-mawḍūʿa kathīran.', translationZh: '我特别喜欢这个话题。', toneTagZh: '分享细节' },
    { targetText: 'هل يمكنك أن تخبرني المزيد عن ذلك؟', vocalizedText: 'هَلْ يُمْكِنُكَ أَنْ تُخْبِرَنِي الْمَزِيدَ عَنْ ذٰلِكَ؟', romanization: 'hal yumkinuka an tukhbiranī al-mazīda ʿan dhālika?', translationZh: '你能多跟我说说这个吗？', toneTagZh: '顺势反问' },
    { targetText: 'أنا أوافقك الرأي تمامًا.', vocalizedText: 'أَنَا أُوَافِقُكَ الرَّأْيَ تَمَامًا.', romanization: 'anā uwāfiquka ar-raʾya tamāman.', translationZh: '我完全同意你的看法。', toneTagZh: '直接回答' },
    { targetText: 'ماذا تقصد بذلك؟', vocalizedText: 'مَاذَا تَقْصِدُ بِذٰلِكَ؟', romanization: 'mādhā taqṣidu bi-dhālika?', translationZh: '你这话是什么意思？', toneTagZh: '顺势反问' },
    { targetText: 'أنا سعيد جدًا بالتحدث معك.', vocalizedText: 'أَنَا سَعِيدٌ جِدًّا بِالتَّحَدُّثِ مَعَكَ.', romanization: 'anā saʿīdun jiddan bi-t-taḥadduthi maʿaka.', translationZh: '和你聊天我特别开心。', toneTagZh: '分享细节' },
  ],
  en: [
    { targetText: "Yes, that's exactly right.", vocalizedText: "Yes, that's exactly right.", romanization: '/jes, ðæts ɪɡˈzæktli raɪt/', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: "I'm still learning English. Could you speak a little slower?", vocalizedText: "I'm still learning English. Could you speak a little slower?", romanization: '/aɪm stɪl ˈlɜːnɪŋ ˈɪŋɡlɪʃ. kʊd juː spiːk ə ˈlɪtl ˈsləʊə/', translationZh: '我还在学英语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'And you? What are you up to today?', vocalizedText: 'And you? What are you up to today?', romanization: '/ənd juː wɒt ɑː juː ʌp tuː təˈdeɪ/', translationZh: '你呢？你今天在忙什么？', toneTagZh: '顺势反问' },
    { targetText: 'Sorry, could you say that again?', vocalizedText: 'Sorry, could you say that again?', romanization: '/ˈsɒri, kʊd juː seɪ ðæt əˈɡen/', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: "I'm doing well, thanks!", vocalizedText: "I'm doing well, thanks!", romanization: '/aɪm ˈduːɪŋ wel θæŋks/', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: "That's wonderful! Tell me more.", vocalizedText: "That's wonderful! Tell me more.", romanization: '/ðæts ˈwʌndəfʊl tel miː mɔː/', translationZh: '太棒了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  fr: [
    { targetText: "Oui, c'est tout à fait vrai.", vocalizedText: "Oui, c'est tout à fait vrai.", romanization: '/wi sɛ tu ta fɛ vʁɛ/', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: "J'apprends le français, tu peux parler plus lentement ?", vocalizedText: "J'apprends le français, tu peux parler plus lentement ?", romanization: '/ʒa.pʁɑ̃ lə fʁɑ̃.sɛ ty pø paʁ.le ply lɑ̃t.mɑ̃/', translationZh: '我在学法语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: "Et toi, qu'est-ce que tu fais aujourd'hui ?", vocalizedText: "Et toi, qu'est-ce que tu fais aujourd'hui ?", romanization: '/e twa kɛs kə ty fɛ o.ʒuʁ.dɥi/', translationZh: '你呢？你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'Pardon, tu peux répéter ?', vocalizedText: 'Pardon, tu peux répéter ?', romanization: '/paʁ.dɔ̃ ty pø ʁe.pe.te/', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'Je vais très bien, merci !', vocalizedText: 'Je vais très bien, merci !', romanization: '/ʒə vɛ tʁɛ bjɛ̃ mɛʁ.si/', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: "C'est super ! Raconte-moi.", vocalizedText: "C'est super ! Raconte-moi.", romanization: '/sɛ sy.pɛʁ ʁa.kɔ̃t mwa/', translationZh: '太棒了！跟我讲讲。', toneTagZh: '顺势反问' },
  ],
  es: [
    { targetText: 'Sí, es totalmente cierto.', vocalizedText: 'Sí, es totalmente cierto.', romanization: '/si es totalˈmente ˈθjeɾto/', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: 'Estoy aprendiendo español, ¿puedes hablar más despacio?', vocalizedText: 'Estoy aprendiendo español, ¿puedes hablar más despacio?', romanization: '/esˈtoj apɾenˈdjendo espaˈɲol ˈpweðes aˈβlaɾ mas desˈpasjo/', translationZh: '我在学西班牙语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: '¿Y tú? ¿Qué haces hoy?', vocalizedText: '¿Y tú? ¿Qué haces hoy?', romanization: '/i tu ke ˈaθes oj/', translationZh: '你呢？你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'Perdón, ¿puedes repetirlo?', vocalizedText: 'Perdón, ¿puedes repetirlo?', romanization: '/peɾˈðon ˈpweðes repeˈtiɾlo/', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'Estoy muy bien, ¡gracias!', vocalizedText: 'Estoy muy bien, ¡gracias!', romanization: '/esˈtoj muj bjen ˈɡɾasjas/', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: '¡Qué bonito! Cuéntame más.', vocalizedText: '¡Qué bonito! Cuéntame más.', romanization: '/ke βoˈnito ˈkwentame mas/', translationZh: '太好了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  ja: [
    { targetText: 'はい、その通りです。', vocalizedText: 'はい、その通りです。', romanization: 'hai, sono tōri desu.', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: '日本語を勉強中です。ゆっくり話してくれますか？', vocalizedText: '日本語を勉強中です。ゆっくり話してくれますか？', romanization: 'nihongo o benkyōchū desu. yukkuri hanashite kuremasu ka?', translationZh: '我在学日语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'あなたは今日、何をしていますか？', vocalizedText: 'あなたは今日、何をしていますか？', romanization: 'anata wa kyō, nani o shite imasu ka?', translationZh: '你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'すみません、もう一度言ってくれますか？', vocalizedText: 'すみません、もう一度言ってくれますか？', romanization: 'sumimasen, mō ichido itte kuremasu ka?', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: '元気です、ありがとう！', vocalizedText: '元気です、ありがとう！', romanization: 'genki desu, arigatō!', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: 'すごいですね！もっと聞かせてください。', vocalizedText: 'すごいですね！もっと聞かせてください。', romanization: 'sugoi desu ne! motto kikasete kudasai.', translationZh: '太棒了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  ko: [
    { targetText: '네, 맞아요.', vocalizedText: '네, 맞아요.', romanization: 'ne, majayo.', translationZh: '是的，没错。', toneTagZh: '直接回答' },
    { targetText: '한국어를 배우고 있어요. 천천히 말해 주실 수 있어요?', vocalizedText: '한국어를 배우고 있어요. 천천히 말해 주실 수 있어요?', romanization: 'hangugeoreul baeugo isseoyo. cheoncheonhi malhae jusil su isseoyo?', translationZh: '我在学韩语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: '당신은 오늘 뭐 해요?', vocalizedText: '당신은 오늘 뭐 해요?', romanization: 'dangsineun oneul mwo haeyo?', translationZh: '你今天做什么？', toneTagZh: '顺势反问' },
    { targetText: '죄송한데, 다시 말해 주실 수 있어요?', vocalizedText: '죄송한데, 다시 말해 주실 수 있어요?', romanization: 'joesonghande, dasi malhae jusil su isseoyo?', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: '잘 지내요, 감사합니다!', vocalizedText: '잘 지내요, 감사합니다!', romanization: 'jal jinaeyo, gamsahamnida!', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: '정말 좋아요! 더 얘기해 주세요.', vocalizedText: '정말 좋아요! 더 얘기해 주세요.', romanization: 'jeongmal joayo! deo yaegihae juseyo.', translationZh: '太好了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  ru: [
    { targetText: 'Да, это совершенно верно.', vocalizedText: 'Да, это совершенно верно.', romanization: "da, eto sovershenno verno.", translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: 'Я учу русский язык. Можете говорить медленнее?', vocalizedText: 'Я учу русский язык. Можете говорить медленнее?', romanization: "ya uchu russkiy yazyk. mozhete govorit' medlennee?", translationZh: '我在学俄语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'А вы? Что вы делаете сегодня?', vocalizedText: 'А вы? Что вы делаете сегодня?', romanization: 'a vy? chto vy delaete segodnya?', translationZh: '您呢？您今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'Извините, можете повторить?', vocalizedText: 'Извините, можете повторить?', romanization: "izvinite, mozhete povtorit'?", translationZh: '不好意思，您能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'У меня всё хорошо, спасибо!', vocalizedText: 'У меня всё хорошо, спасибо!', romanization: "u menya vsyo khorosho, spasibo!", translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: 'Как здорово! Расскажите ещё.', vocalizedText: 'Как здорово! Расскажите ещё.', romanization: "kak zdorovo! rasskazhite eshchyo.", translationZh: '太棒了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  de: [
    { targetText: 'Ja, das stimmt genau.', vocalizedText: 'Ja, das stimmt genau.', romanization: 'ja, das stimmt genau.', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: 'Ich lerne Deutsch. Kannst du langsamer sprechen?', vocalizedText: 'Ich lerne Deutsch. Kannst du langsamer sprechen?', romanization: 'ich lerne Deutsch. kannst du langsamer sprechen?', translationZh: '我在学德语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'Und du? Was machst du heute?', vocalizedText: 'Und du? Was machst du heute?', romanization: 'und du? was machst du heute?', translationZh: '你呢？你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'Entschuldigung, kannst du das wiederholen?', vocalizedText: 'Entschuldigung, kannst du das wiederholen?', romanization: 'entschuldigung, kannst du das wiederholen?', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'Mir geht es gut, danke!', vocalizedText: 'Mir geht es gut, danke!', romanization: 'mir geht es gut, danke!', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: 'Das ist toll! Erzähl mir mehr.', vocalizedText: 'Das ist toll! Erzähl mir mehr.', romanization: 'das ist toll! erzähl mir mehr.', translationZh: '太棒了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  it: [
    { targetText: 'Sì, è proprio vero.', vocalizedText: 'Sì, è proprio vero.', romanization: 'sì, è proprio vero.', translationZh: '是的，完全正确。', toneTagZh: '直接回答' },
    { targetText: "Sto imparando l'italiano. Puoi parlare più lentamente?", vocalizedText: "Sto imparando l'italiano. Puoi parlare più lentamente?", romanization: "sto imparando l'italiano. puoi parlare più lentamente?", translationZh: '我在学意大利语，你能说慢一点吗？', toneTagZh: '分享细节' },
    { targetText: 'E tu? Cosa fai oggi?', vocalizedText: 'E tu? Cosa fai oggi?', romanization: 'e tu? cosa fai oggi?', translationZh: '你呢？你今天在做什么？', toneTagZh: '顺势反问' },
    { targetText: 'Scusa, puoi ripetere?', vocalizedText: 'Scusa, puoi ripetere?', romanization: 'scusa, puoi ripetere?', translationZh: '不好意思，你能再说一遍吗？', toneTagZh: '没听清' },
    { targetText: 'Sto bene, grazie!', vocalizedText: 'Sto bene, grazie!', romanization: 'sto bene, grazie!', translationZh: '我很好，谢谢！', toneTagZh: '直接回答' },
    { targetText: 'Che bello! Raccontami di più.', vocalizedText: 'Che bello! Raccontami di più.', romanization: 'che bello! raccontami di più.', translationZh: '太棒了！跟我多说说。', toneTagZh: '顺势反问' },
  ],
  zh: [
    { targetText: '对，你说得对。', vocalizedText: '对，你说得对。', romanization: 'duì, nǐ shuō de duì.', translationZh: 'Yes, you are right.', toneTagZh: '直接回答' },
    { targetText: '我在学中文，你能说慢一点吗？', vocalizedText: '我在学中文，你能说慢一点吗？', romanization: 'wǒ zài xué zhōngwén, nǐ néng shuō màn yīdiǎn ma?', translationZh: 'I am learning Chinese, can you speak slower?', toneTagZh: '分享细节' },
    { targetText: '你呢？你今天在做什么？', vocalizedText: '你呢？你今天在做什么？', romanization: 'nǐ ne? nǐ jīntiān zài zuò shénme?', translationZh: 'And you? What are you doing today?', toneTagZh: '顺势反问' },
    { targetText: '不好意思，你能再说一遍吗？', vocalizedText: '不好意思，你能再说一遍吗？', romanization: 'bù hǎoyìsi, nǐ néng zài shuō yī biàn ma?', translationZh: 'Sorry, can you say that again?', toneTagZh: '没听清' },
    { targetText: '我很好，谢谢！', vocalizedText: '我很好，谢谢！', romanization: 'wǒ hěn hǎo, xièxie!', translationZh: 'I am well, thanks!', toneTagZh: '直接回答' },
    { targetText: '太好了！跟我多说说。', vocalizedText: '太好了！跟我多说说。', romanization: 'tài hǎo le! gēn wǒ duō shuōshuo.', translationZh: 'Wonderful! Tell me more.', toneTagZh: '顺势反问' },
  ],
};

/**
 * 内置兜底话题句（2026-12-03 Boss 定版：「下一句这样说，一定要优化」）：
 * 兜底不再随机给通用句——先按当前对话话题取同类句（食物/天气/学习/旅行/
 * 家庭/健康/告别），没有命中话题才用通用池。阿语全符号；目前备阿/英两语，
 * 其他语言自动回落通用池（通用池 10 语言齐备）。
 */
const BUILTIN_TOPIC_SUGGESTIONS: Record<string, Record<string, WorldNextReplySuggestion[]>> = {
  ar: {
    food: [
      { targetText: 'أحب القهوة كثيرًا، هل تحبها أنت أيضًا؟', vocalizedText: 'أُحِبُّ الْقَهْوَةَ كَثِيرًا، هَلْ تُحِبُّهَا أَنْتَ أَيْضًا؟', romanization: 'uḥibbu al-qahwata kathīran, hal tuḥibbuhā anta ayḍan?', translationZh: '我特别喜欢咖啡，你也喜欢吗？', toneTagZh: '顺势反问' },
      { targetText: 'أنا جائع قليلًا، هل نأكل شيئًا؟', vocalizedText: 'أَنَا جَائِعٌ قَلِيلًا، هَلْ نَأْكُلُ شَيْئًا؟', romanization: 'anā jāʾiʿun qalīlan, hal naʾkulu shayʾan?', translationZh: '我有点饿了，我们吃点东西吧？', toneTagZh: '分享细节' },
      { targetText: 'هذا الطعام لذيذ جدًا.', vocalizedText: 'هٰذَا الطَّعَامُ لَذِيذٌ جِدًّا.', romanization: 'hādhā aṭ-ṭaʿāmu ladhīdhun jiddan.', translationZh: '这饭太好吃了。', toneTagZh: '直接回答' },
      { targetText: 'أريد كوبًا من الشاي من فضلك.', vocalizedText: 'أُرِيدُ كُوبًا مِنَ الشَّايِ مِنْ فَضْلِكَ.', romanization: 'urīdu kūban mina ash-shāyi min faḍlika.', translationZh: '我想要一杯茶，谢谢。', toneTagZh: '直接回答' },
      { targetText: 'هل عندكم عصير برتقال؟', vocalizedText: 'هَلْ عِنْدَكُمْ عَصِيرُ بُرْتُقَالٍ؟', romanization: 'hal ʿindakum ʿaṣīru burtuqālin?', translationZh: '你们有橙汁吗？', toneTagZh: '顺势反问' },
      { targetText: 'أحب الطعام الحار كثيرًا.', vocalizedText: 'أُحِبُّ الطَّعَامَ الْحَارَّ كَثِيرًا.', romanization: 'uḥibbu aṭ-ṭaʿāma al-ḥārra kathīran.', translationZh: '我特别喜欢辣的食物。', toneTagZh: '分享细节' },
    ],
    weather: [
      { targetText: 'الجو جميل اليوم، أليس كذلك؟', vocalizedText: 'الْجَوُّ جَمِيلٌ الْيَوْمَ، أَلَيْسَ كَذٰلِكَ؟', romanization: 'al-jawwu jamīlun al-yawma, alaysa kadhālika?', translationZh: '今天天气真好，对吧？', toneTagZh: '顺势反问' },
      { targetText: 'أشعر بالبرد قليلًا اليوم.', vocalizedText: 'أَشْعُرُ بِالْبَرْدِ قَلِيلًا الْيَوْمَ.', romanization: 'ashʿuru bi-l-bardi qalīlan al-yawma.', translationZh: '我今天有点冷。', toneTagZh: '分享细节' },
      { targetText: 'هل ستمطر غدًا؟', vocalizedText: 'هَلْ سَتُمْطِرُ غَدًا؟', romanization: 'hal satumṭiru ghadan?', translationZh: '明天会下雨吗？', toneTagZh: '顺势反问' },
      { targetText: 'أحب الجو المشمس كثيرًا.', vocalizedText: 'أُحِبُّ الْجَوَّ الْمُشْمِسَ كَثِيرًا.', romanization: 'uḥibbu al-jawwa al-mushmisa kathīran.', translationZh: '我特别喜欢晴天。', toneTagZh: '分享细节' },
      { targetText: 'الجو حار جدًا في الصيف هنا.', vocalizedText: 'الْجَوُّ حَارٌّ جِدًّا فِي الصَّيْفِ هُنَا.', romanization: 'al-jawwu ḥārrun jiddan fī aṣ-ṣayfi hunā.', translationZh: '这里夏天特别热。', toneTagZh: '分享细节' },
      { targetText: 'هل تحب الشتاء أم الصيف؟', vocalizedText: 'هَلْ تُحِبُّ الشِّتَاءَ أَمِ الصَّيْفَ؟', romanization: 'hal tuḥibbu ash-shitāʾa ami aṣ-ṣayfa?', translationZh: '你喜欢冬天还是夏天？', toneTagZh: '顺势反问' },
    ],
    study: [
      { targetText: 'أنا أتعلم العربية كل يوم.', vocalizedText: 'أَنَا أَتَعَلَّمُ الْعَرَبِيَّةَ كُلَّ يَوْمٍ.', romanization: 'anā ataʿallamu al-ʿarabiyyata kulla yawmin.', translationZh: '我每天都在学阿拉伯语。', toneTagZh: '分享细节' },
      { targetText: 'هذه الكلمة صعبة قليلًا عليّ.', vocalizedText: 'هٰذِهِ الْكَلِمَةُ صَعْبَةٌ قَلِيلًا عَلَيَّ.', romanization: 'hādhihi al-kalimatu ṣaʿbatun qalīlan ʿalayya.', translationZh: '这个词对我有点难。', toneTagZh: '分享细节' },
      { targetText: 'هل يمكنك أن تعلمني كلمة جديدة؟', vocalizedText: 'هَلْ يُمْكِنُكَ أَنْ تُعَلِّمَنِي كَلِمَةً جَدِيدَةً؟', romanization: 'hal yumkinuka an tuʿallimanī kalimatan jadīdatan?', translationZh: '你能教我一个新词吗？', toneTagZh: '顺势反问' },
      { targetText: 'أدرس اللغة العربية في الجامعة.', vocalizedText: 'أَدْرُسُ اللُّغَةَ الْعَرَبِيَّةَ فِي الْجَامِعَةِ.', romanization: 'adrusu al-lughata al-ʿarabiyyata fī al-jāmiʿati.', translationZh: '我在大学学阿拉伯语。', toneTagZh: '分享细节' },
      { targetText: 'أحب أن أتكلم معك كل يوم.', vocalizedText: 'أُحِبُّ أَنْ أَتَكَلَّمَ مَعَكَ كُلَّ يَوْمٍ.', romanization: 'uḥibbu an atakallama maʿaka kulla yawmin.', translationZh: '我喜欢每天和你聊天。', toneTagZh: '分享细节' },
      { targetText: 'ما معنى هذه الكلمة؟', vocalizedText: 'مَا مَعْنَى هٰذِهِ الْكَلِمَةِ؟', romanization: 'mā maʿnā hādhihi al-kalimati?', translationZh: '这个词是什么意思？', toneTagZh: '顺势反问' },
    ],
    travel: [
      { targetText: 'أحب السفر إلى المدن الجديدة.', vocalizedText: 'أُحِبُّ السَّفَرَ إِلَى الْمُدُنِ الْجَدِيدَةِ.', romanization: 'uḥibbu as-safara ilā al-muduni al-jadīdati.', translationZh: '我喜欢去新城市旅行。', toneTagZh: '分享细节' },
      { targetText: 'هل زرت هذه المدينة من قبل؟', vocalizedText: 'هَلْ زُرْتَ هٰذِهِ الْمَدِينَةَ مِنْ قَبْلُ؟', romanization: 'hal zurta hādhihi al-madīnata min qablu?', translationZh: '你以前来过这座城市吗？', toneTagZh: '顺势反问' },
      { targetText: 'أريد أن أسافر في العطلة.', vocalizedText: 'أُرِيدُ أَنْ أُسَافِرَ فِي الْعُطْلَةِ.', romanization: 'urīdu an usāfira fī al-ʿuṭlati.', translationZh: '我想假期去旅行。', toneTagZh: '分享细节' },
      { targetText: 'أريد أن أزور إسطنبول في الصيف.', vocalizedText: 'أُرِيدُ أَنْ أَزُورَ إِسْطَنْبُولَ فِي الصَّيْفِ.', romanization: 'urīdu an azūra isṭanbūla fī aṣ-ṣayfi.', translationZh: '我想夏天去伊斯坦布尔。', toneTagZh: '分享细节' },
      { targetText: 'هل سافرت إلى الصين من قبل؟', vocalizedText: 'هَلْ سَافَرْتَ إِلَى الصِّينِ مِنْ قَبْلُ؟', romanization: 'hal sāfarta ilā aṣ-ṣīni min qablu?', translationZh: '你以前去过中国吗？', toneTagZh: '顺势反问' },
      { targetText: 'أحب السفر مع عائلتي.', vocalizedText: 'أُحِبُّ السَّفَرَ مَعَ عَائِلَتِي.', romanization: 'uḥibbu as-safara maʿa ʿāʾilatī.', translationZh: '我喜欢和家人一起旅行。', toneTagZh: '分享细节' },
    ],
    family: [
      { targetText: 'عائلتي تعيش في مدينة صغيرة.', vocalizedText: 'عَائِلَتِي تَعِيشُ فِي مَدِينَةٍ صَغِيرَةٍ.', romanization: 'ʿāʾilatī taʿīshu fī madīnatin ṣaghīratin.', translationZh: '我的家人住在一座小城里。', toneTagZh: '分享细节' },
      { targetText: 'أمي تحب الطبخ كثيرًا.', vocalizedText: 'أُمِّي تُحِبُّ الطَّبْخَ كَثِيرًا.', romanization: 'ummī tuḥibbu aṭ-ṭabkha kathīran.', translationZh: '我妈妈特别喜欢做饭。', toneTagZh: '分享细节' },
      { targetText: 'هل لديك إخوة؟', vocalizedText: 'هَلْ لَدَيْكَ إِخْوَةٌ؟', romanization: 'hal ladayka ikhwatun?', translationZh: '你有兄弟姐妹吗？', toneTagZh: '顺势反问' },
      { targetText: 'أعيش مع عائلتي في عمّان.', vocalizedText: 'أَعِيشُ مَعَ عَائِلَتِي فِي عَمَّانَ.', romanization: 'aʿīshu maʿa ʿāʾilatī fī ʿammāna.', translationZh: '我和家人住在安曼。', toneTagZh: '分享细节' },
      { targetText: 'أبي يعمل في مدينة أخرى.', vocalizedText: 'أَبِي يَعْمَلُ فِي مَدِينَةٍ أُخْرَى.', romanization: 'abī yaʿmalu fī madīnatin ukhrā.', translationZh: '我爸爸在另一个城市工作。', toneTagZh: '分享细节' },
      { targetText: 'هل تعيش قريبًا من عائلتك؟', vocalizedText: 'هَلْ تَعِيشُ قَرِيبًا مِنْ عَائِلَتِكَ؟', romanization: 'hal taʿīshu qarīban min ʿāʾilatika?', translationZh: '你住得离家人近吗？', toneTagZh: '顺势反问' },
    ],
    health: [
      { targetText: 'أنا متعب قليلًا اليوم.', vocalizedText: 'أَنَا مُتْعَبٌ قَلِيلًا الْيَوْمَ.', romanization: 'anā mutʿabun qalīlan al-yawma.', translationZh: '我今天有点累。', toneTagZh: '分享细节' },
      { targetText: 'أشعر بتحسن الآن، شكرًا لك.', vocalizedText: 'أَشْعُرُ بِتَحَسُّنٍ الْآنَ، شُكْرًا لَكَ.', romanization: 'ashʿuru bi-taḥassunin al-ʾāna, shukran laka.', translationZh: '我现在好多了，谢谢你。', toneTagZh: '直接回答' },
      { targetText: 'هل تشعر بخير؟', vocalizedText: 'هَلْ تَشْعُرُ بِخَيْرٍ؟', romanization: 'hal tashʿuru bi-khayrin?', translationZh: '你感觉好吗？', toneTagZh: '顺势反问' },
      { targetText: 'أحتاج أن أنام مبكرًا اليوم.', vocalizedText: 'أَحْتَاجُ أَنْ أَنَامَ مُبَكِّرًا الْيَوْمَ.', romanization: 'aḥtāju an anāma mubakkiran al-yawma.', translationZh: '我今天需要早点睡。', toneTagZh: '分享细节' },
      { targetText: 'أمشي كل يوم لصحتي.', vocalizedText: 'أَمْشِي كُلَّ يَوْمٍ لِصِحَّتِي.', romanization: 'amshī kulla yawmin li-ṣiḥḥatī.', translationZh: '我每天走路锻炼身体。', toneTagZh: '分享细节' },
      { targetText: 'هل نمت جيدًا البارحة؟', vocalizedText: 'هَلْ نِمْتَ جَيِّدًا الْبَارِحَةَ؟', romanization: 'hal nimta jayyidan al-bāriḥata?', translationZh: '你昨晚睡得好吗？', toneTagZh: '顺势反问' },
    ],
    goodbye: [
      { targetText: 'سعدت كثيرًا بالحديث معك، إلى اللقاء.', vocalizedText: 'سَعِدْتُ كَثِيرًا بِالْحَدِيثِ مَعَكَ، إِلَى اللِّقَاءِ.', romanization: 'saʿidtu kathīran bi-l-ḥadīthi maʿaka, ilā al-liqāʾi.', translationZh: '和你聊天很开心，再见。', toneTagZh: '直接回答' },
      { targetText: 'أراك غدًا إن شاء الله.', vocalizedText: 'أَرَاكَ غَدًا إِنْ شَاءَ اللهُ.', romanization: 'arāka ghadan in shāʾa allāhu.', translationZh: '明天见。', toneTagZh: '直接回答' },
      { targetText: 'تصبح على خير.', vocalizedText: 'تُصْبِحُ عَلَى خَيْرٍ.', romanization: 'tuṣbiḥu ʿalā khayrin.', translationZh: '晚安。', toneTagZh: '直接回答' },
      { targetText: 'كان الحديث معك ممتعًا، شكرًا لك.', vocalizedText: 'كَانَ الْحَدِيثُ مَعَكَ مُمْتِعًا، شُكْرًا لَكَ.', romanization: 'kāna al-ḥadīthu maʿaka mumtiʿan, shukran laka.', translationZh: '和你聊天很愉快，谢谢你。', toneTagZh: '直接回答' },
      { targetText: 'نتكلم غدًا في نفس الوقت؟', vocalizedText: 'نَتَكَلَّمُ غَدًا فِي نَفْسِ الْوَقْتِ؟', romanization: 'natakallamu ghadan fī nafsi al-waqti?', translationZh: '我们明天同一时间聊？', toneTagZh: '顺势反问' },
      { targetText: 'مع السلامة، أراك قريبًا.', vocalizedText: 'مَعَ السَّلَامَةِ، أَرَاكَ قَرِيبًا.', romanization: 'maʿa as-salāmati, arāka qarīban.', translationZh: '再见，很快再见。', toneTagZh: '直接回答' },
    ],
  },
  en: {
    food: [
      { targetText: 'I love coffee. Do you like it too?', vocalizedText: 'I love coffee. Do you like it too?', romanization: '/aɪ lʌv ˈkɒfi duː juː laɪk ɪt tuː/', translationZh: '我特别喜欢咖啡，你也喜欢吗？', toneTagZh: '顺势反问' },
      { targetText: "I'm a little hungry. Shall we eat something?", vocalizedText: "I'm a little hungry. Shall we eat something?", romanization: '/aɪm ə ˈlɪtl ˈhʌŋɡri ʃæl wiː iːt ˈsʌmθɪŋ/', translationZh: '我有点饿了，我们吃点东西吧？', toneTagZh: '分享细节' },
      { targetText: 'This food is really delicious.', vocalizedText: 'This food is really delicious.', romanization: '/ðɪs fuːd ɪz ˈrɪəli dɪˈlɪʃəs/', translationZh: '这饭太好吃了。', toneTagZh: '直接回答' },
      { targetText: 'Can I have a cup of tea, please?', vocalizedText: 'Can I have a cup of tea, please?', romanization: '/kæn aɪ hæv ə kʌp əv tiː pliːz/', translationZh: '我想要一杯茶，谢谢。', toneTagZh: '直接回答' },
      { targetText: 'Do you have orange juice?', vocalizedText: 'Do you have orange juice?', romanization: '/duː juː hæv ˈɒrɪndʒ dʒuːs/', translationZh: '你们有橙汁吗？', toneTagZh: '顺势反问' },
      { targetText: 'I love spicy food very much.', vocalizedText: 'I love spicy food very much.', romanization: '/aɪ lʌv ˈspaɪsi fuːd ˈveri mʌtʃ/', translationZh: '我特别喜欢辣的食物。', toneTagZh: '分享细节' },
    ],
    weather: [
      { targetText: "The weather is lovely today, isn't it?", vocalizedText: "The weather is lovely today, isn't it?", romanization: '/ðə ˈweðə ɪz ˈlʌvli təˈdeɪ ˈɪznt ɪt/', translationZh: '今天天气真好，对吧？', toneTagZh: '顺势反问' },
      { targetText: 'I feel a little cold today.', vocalizedText: 'I feel a little cold today.', romanization: '/aɪ fiːl ə ˈlɪtl kəʊld təˈdeɪ/', translationZh: '我今天有点冷。', toneTagZh: '分享细节' },
      { targetText: 'Will it rain tomorrow?', vocalizedText: 'Will it rain tomorrow?', romanization: '/wɪl ɪt reɪn təˈmɒrəʊ/', translationZh: '明天会下雨吗？', toneTagZh: '顺势反问' },
      { targetText: 'I love sunny days very much.', vocalizedText: 'I love sunny days very much.', romanization: '/aɪ lʌv ˈsʌni deɪz ˈveri mʌtʃ/', translationZh: '我特别喜欢晴天。', toneTagZh: '分享细节' },
      { targetText: 'It is very hot here in summer.', vocalizedText: 'It is very hot here in summer.', romanization: '/ɪt ɪz ˈveri hɒt hɪə ɪn ˈsʌmə/', translationZh: '这里夏天特别热。', toneTagZh: '分享细节' },
      { targetText: 'Do you like winter or summer?', vocalizedText: 'Do you like winter or summer?', romanization: '/duː juː laɪk ˈwɪntə ɔː ˈsʌmə/', translationZh: '你喜欢冬天还是夏天？', toneTagZh: '顺势反问' },
    ],
    study: [
      { targetText: 'I learn English every day.', vocalizedText: 'I learn English every day.', romanization: '/aɪ lɜːn ˈɪŋɡlɪʃ ˈevri deɪ/', translationZh: '我每天都在学英语。', toneTagZh: '分享细节' },
      { targetText: 'This word is a little hard for me.', vocalizedText: 'This word is a little hard for me.', romanization: '/ðɪs wɜːd ɪz ə ˈlɪtl hɑːd fə miː/', translationZh: '这个词对我有点难。', toneTagZh: '分享细节' },
      { targetText: 'Can you teach me a new word?', vocalizedText: 'Can you teach me a new word?', romanization: '/kæn juː tiːtʃ miː ə njuː wɜːd/', translationZh: '你能教我一个新词吗？', toneTagZh: '顺势反问' },
      { targetText: 'I study English at university.', vocalizedText: 'I study English at university.', romanization: '/aɪ ˈstʌdi ˈɪŋɡlɪʃ ət ˌjuːnɪˈvɜːsəti/', translationZh: '我在大学学英语。', toneTagZh: '分享细节' },
      { targetText: 'I love talking with you every day.', vocalizedText: 'I love talking with you every day.', romanization: '/aɪ lʌv ˈtɔːkɪŋ wɪð juː ˈevri deɪ/', translationZh: '我喜欢每天和你聊天。', toneTagZh: '分享细节' },
      { targetText: 'What does this word mean?', vocalizedText: 'What does this word mean?', romanization: '/wɒt dʌz ðɪs wɜːd miːn/', translationZh: '这个词是什么意思？', toneTagZh: '顺势反问' },
    ],
    travel: [
      { targetText: 'I love traveling to new cities.', vocalizedText: 'I love traveling to new cities.', romanization: '/aɪ lʌv ˈtrævlɪŋ tuː njuː ˈsɪtiz/', translationZh: '我喜欢去新城市旅行。', toneTagZh: '分享细节' },
      { targetText: 'Have you been to this city before?', vocalizedText: 'Have you been to this city before?', romanization: '/hæv juː biːn tuː ðɪs ˈsɪti bɪˈfɔː/', translationZh: '你以前来过这座城市吗？', toneTagZh: '顺势反问' },
      { targetText: 'I want to travel during the holiday.', vocalizedText: 'I want to travel during the holiday.', romanization: '/aɪ wɒnt tuː ˈtrævl ˈdjʊərɪŋ ðə ˈhɒlədeɪ/', translationZh: '我想假期去旅行。', toneTagZh: '分享细节' },
      { targetText: 'I want to visit Istanbul this summer.', vocalizedText: 'I want to visit Istanbul this summer.', romanization: '/aɪ wɒnt tuː ˈvɪzɪt ˌɪstænˈbʊl ðɪs ˈsʌmə/', translationZh: '我想今年夏天去伊斯坦布尔。', toneTagZh: '分享细节' },
      { targetText: 'Have you ever been to China?', vocalizedText: 'Have you ever been to China?', romanization: '/hæv juː ˈevə biːn tuː ˈtʃaɪnə/', translationZh: '你去过中国吗？', toneTagZh: '顺势反问' },
      { targetText: 'I love traveling with my family.', vocalizedText: 'I love traveling with my family.', romanization: '/aɪ lʌv ˈtrævlɪŋ wɪð maɪ ˈfæməli/', translationZh: '我喜欢和家人一起旅行。', toneTagZh: '分享细节' },
    ],
    family: [
      { targetText: 'My family lives in a small city.', vocalizedText: 'My family lives in a small city.', romanization: '/maɪ ˈfæməli lɪvz ɪn ə smɔːl ˈsɪti/', translationZh: '我的家人住在一座小城里。', toneTagZh: '分享细节' },
      { targetText: 'My mother loves cooking very much.', vocalizedText: 'My mother loves cooking very much.', romanization: '/maɪ ˈmʌðə lʌvz ˈkʊkɪŋ ˈveri mʌtʃ/', translationZh: '我妈妈特别喜欢做饭。', toneTagZh: '分享细节' },
      { targetText: 'Do you have any brothers or sisters?', vocalizedText: 'Do you have any brothers or sisters?', romanization: '/duː juː hæv ˈeni ˈbrʌðəz ɔː ˈsɪstəz/', translationZh: '你有兄弟姐妹吗？', toneTagZh: '顺势反问' },
      { targetText: 'I live with my family in Amman.', vocalizedText: 'I live with my family in Amman.', romanization: '/aɪ lɪv wɪð maɪ ˈfæməli ɪn əˈmɑːn/', translationZh: '我和家人住在安曼。', toneTagZh: '分享细节' },
      { targetText: 'My father works in another city.', vocalizedText: 'My father works in another city.', romanization: '/maɪ ˈfɑːðə wɜːks ɪn əˈnʌðə ˈsɪti/', translationZh: '我爸爸在另一个城市工作。', toneTagZh: '分享细节' },
      { targetText: 'Do you live near your family?', vocalizedText: 'Do you live near your family?', romanization: '/duː juː lɪv nɪə jɔː ˈfæməli/', translationZh: '你住得离家人近吗？', toneTagZh: '顺势反问' },
    ],
    health: [
      { targetText: "I'm a little tired today.", vocalizedText: "I'm a little tired today.", romanization: '/aɪm ə ˈlɪtl ˈtaɪəd təˈdeɪ/', translationZh: '我今天有点累。', toneTagZh: '分享细节' },
      { targetText: 'I feel better now, thank you.', vocalizedText: 'I feel better now, thank you.', romanization: '/aɪ fiːl ˈbetə naʊ θæŋk juː/', translationZh: '我现在好多了，谢谢你。', toneTagZh: '直接回答' },
      { targetText: 'Are you feeling well?', vocalizedText: 'Are you feeling well?', romanization: '/ɑː juː ˈfiːlɪŋ wel/', translationZh: '你感觉好吗？', toneTagZh: '顺势反问' },
      { targetText: 'I need to sleep early today.', vocalizedText: 'I need to sleep early today.', romanization: '/aɪ niːd tuː sliːp ˈɜːli təˈdeɪ/', translationZh: '我今天需要早点睡。', toneTagZh: '分享细节' },
      { targetText: 'I walk every day for my health.', vocalizedText: 'I walk every day for my health.', romanization: '/aɪ wɔːk ˈevri deɪ fə maɪ helθ/', translationZh: '我每天走路锻炼身体。', toneTagZh: '分享细节' },
      { targetText: 'Did you sleep well last night?', vocalizedText: 'Did you sleep well last night?', romanization: '/dɪd juː sliːp wel lɑːst naɪt/', translationZh: '你昨晚睡得好吗？', toneTagZh: '顺势反问' },
    ],
    goodbye: [
      { targetText: 'It was great talking with you. Goodbye!', vocalizedText: 'It was great talking with you. Goodbye!', romanization: '/ɪt wɒz ɡreɪt ˈtɔːkɪŋ wɪð juː ɡʊdˈbaɪ/', translationZh: '和你聊天很开心，再见。', toneTagZh: '直接回答' },
      { targetText: 'See you tomorrow!', vocalizedText: 'See you tomorrow!', romanization: '/siː juː təˈmɒrəʊ/', translationZh: '明天见。', toneTagZh: '直接回答' },
      { targetText: 'Good night!', vocalizedText: 'Good night!', romanization: '/ɡʊd naɪt/', translationZh: '晚安。', toneTagZh: '直接回答' },
      { targetText: 'It was fun talking with you, thank you.', vocalizedText: 'It was fun talking with you, thank you.', romanization: '/ɪt wɒz fʌn ˈtɔːkɪŋ wɪð juː θæŋk juː/', translationZh: '和你聊天很愉快，谢谢你。', toneTagZh: '直接回答' },
      { targetText: 'Shall we talk tomorrow at the same time?', vocalizedText: 'Shall we talk tomorrow at the same time?', romanization: '/ʃæl wiː tɔːk təˈmɒrəʊ ət ðə seɪm taɪm/', translationZh: '我们明天同一时间聊？', toneTagZh: '顺势反问' },
      { targetText: 'Goodbye, see you soon.', vocalizedText: 'Goodbye, see you soon.', romanization: '/ɡʊdˈbaɪ siː juː suːn/', translationZh: '再见，很快再见。', toneTagZh: '直接回答' },
    ],
  },
};

const SUGGESTION_TOPIC_KEYWORDS: Array<{ topic: string; keywords: string[] }> = [
  { topic: 'food', keywords: ['吃', '喝', '咖啡', '茶', '饭', '饿', '菜单', '好吃', '美食', '糖', '牛奶', '果汁', '蛋糕', '面包', '餐厅', 'coffee', 'tea', 'food', 'eat', 'hungry', 'menu', 'delicious', 'breakfast', 'lunch', 'dinner', 'sugar', 'milk', 'juice', 'cake', 'bread', 'restaurant', 'cafe', 'drink', 'قهوة', 'شاي', 'طعام', 'أكل', 'جائع', 'فطور', 'غداء', 'عشاء', 'لذيذ', 'سكر', 'حليب', 'عصير', 'كعك', 'خبز', 'مطعم', 'مقهى', 'تشرب', 'يشرب', 'أشرب'] },
  { topic: 'weather', keywords: ['天气', '下雨', '雨', '冷', '热', '雪', '晴', '阴', 'weather', 'rain', 'cold', 'hot', 'snow', 'sunny', 'cloudy', 'طقس', 'مطر', 'بارد', 'حار', 'ثلج', 'مشمس'] },
  { topic: 'study', keywords: ['学', '学习', '单词', '语法', '课', '学校', '老师', '考试', 'learn', 'study', 'word', 'grammar', 'lesson', 'school', 'teacher', 'exam', 'أتعلم', 'تعلم', 'لغة', 'كلمة', 'درس', 'مدرسة', 'معلم', 'امتحان'] },
  { topic: 'travel', keywords: ['旅行', '旅游', '城市', '机场', '酒店', '火车', '飞机', 'travel', 'trip', 'city', 'airport', 'hotel', 'train', 'flight', 'visit', 'سفر', 'مدينة', 'مطار', 'فندق', 'قطار', 'طائرة'] },
  { topic: 'family', keywords: ['家人', '妈妈', '爸爸', '母亲', '父亲', '朋友', '孩子', '兄弟', '姐妹', 'family', 'mother', 'father', 'mom', 'dad', 'friend', 'brother', 'sister', 'عائلة', 'أمي', 'أبي', 'صديق', 'أخ', 'أخت'] },
  { topic: 'health', keywords: ['病', '累', '医生', '身体', '疼', '头疼', '感冒', '健康', 'sick', 'tired', 'doctor', 'pain', 'headache', 'health', 'مريض', 'تعب', 'طبيب', 'ألم', 'صداع', 'صحة'] },
  { topic: 'goodbye', keywords: ['再见', '晚安', '明天见', '拜拜', 'goodbye', 'bye', 'good night', 'see you', 'مع السلامة', 'تصبح', 'إلى اللقاء'] },
];

/** 阿语话题词整词命中：去符号归一后按整词比对（允许 ال/介词前缀与物主后缀），
 *  防子串误伤——2026-12-03 生产实证：تأخذها 含子串「أخ」被误判家庭话题。 */
function arabicTopicKeywordHit(tokens: string[], kw: string): boolean {
  const nkw = normalizeArabicForRelevance(kw);
  return tokens.some((tok) => {
    let t = tok;
    if (t.startsWith('ال') && t.length > 4) t = t.slice(2);
    if (t.length > 4 && 'بلكفو'.includes(t[0])) {
      t = t.slice(1);
      if (t.startsWith('ال') && t.length > 4) t = t.slice(2);
    }
    if (t === nkw) return true;
    if (nkw.length >= 4 && t.startsWith(nkw)) return true;
    return ['ي', 'ك', 'ه', 'ها', 'نا', 'هم', 'تي'].some((suf) => t === nkw + suf);
  });
}

/** 从对话文本按顺序识别话题（兜底取句用）：先扫陪练最新一句，再扫学员上一句与更早轮次，
 *  陪练刚换的新话题优先于学员上一句的旧话题。识别不到返回 null（走通用池）。 */
function detectSuggestionTopicFromTexts(texts: string[]): string | null {
  for (const text of texts) {
    const s = String(text || '').toLowerCase();
    if (!s) continue;
    const arTokens = normalizeArabicForRelevance(text).match(/[\p{L}]+/gu) || [];
    for (const { topic, keywords } of SUGGESTION_TOPIC_KEYWORDS) {
      const hit = keywords.some((k) => {
        const kw = k.toLowerCase();
        // 拉丁字母关键词必须整词命中（否则 eat 会误伤 weather、tea 误伤 teacher）
        if (/^[a-z ]+$/.test(kw)) {
          return new RegExp(`(^|[^a-z])${kw.replace(/ /g, '\\s+')}([^a-z]|$)`).test(s);
        }
        if (/[؀-ۿ]/.test(kw)) return arabicTopicKeywordHit(arTokens, kw);
        return s.includes(kw);
      });
      if (hit) return topic;
    }
  }
  return null;
}

/** 从当前对话文本识别话题（兜底取句用）；识别不到返回 null（走通用池）。 */
function detectSuggestionTopic(text?: string): string | null {
  return detectSuggestionTopicFromTexts([text || '']);
}

/** 内置兜底轮换：按上下文种子轮转起点，避开学员已见过的句子，恒返回 3 条。
 *  topicTexts 按优先级给对话文本（陪练最新句在前），话题识别先扫靠前的文本。 */
function buildBuiltinNextSuggestions(
  targetLang: string | undefined,
  previousSuggestions?: string[],
  seedText?: string,
  topicTexts?: string[]
): WorldNextReplySuggestion[] {
  const code = getWorldLangLabel(targetLang).code;
  const pool = BUILTIN_NEXT_SUGGESTIONS[code] || BUILTIN_NEXT_SUGGESTIONS.ar;
  const prev = new Set((previousSuggestions || []).map((s) => normalizeCacheText(s)));
  const fresh = pool.filter((s) => !prev.has(normalizeCacheText(s.targetText)));
  // 2026-12-03：未见过的永远排前面；见过的只在不够 3 条时垫底，避免整池回退导致重复上屏。
  // 轮换只在未见过的子集内进行（未见 ≥3 条时绝不绕回见过的），不够才用见过的补位。
  let hash = 0;
  const seed = String(seedText || '');
  for (let i = 0; i < seed.length; i++) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  const rotate = (arr: WorldNextReplySuggestion[]) => {
    if (arr.length === 0) return arr;
    const start = hash % arr.length;
    return [...arr.slice(start), ...arr.slice(0, start)];
  };
  const seenPool = pool.filter((s) => prev.has(normalizeCacheText(s.targetText)));
  // 话题优先（2026-12-03）：当前对话命中话题时，同类未见句排最前面，
  // 兜底句与正在聊的内容同类，不再随机通用句。话题按 topicTexts 顺序识别
  // （陪练最新句优先），同话题已见句也排在通用新句前面——贴合优先于新鲜，
  // 同一话题聊到第三轮宁可复用同类句，也不给无关的通用句。
  const topic = detectSuggestionTopicFromTexts(
    topicTexts && topicTexts.length ? topicTexts : [seedText || '']
  );
  const topicPool = (topic && BUILTIN_TOPIC_SUGGESTIONS[code]?.[topic]) || [];
  const topicFresh = topicPool.filter((s) => !prev.has(normalizeCacheText(s.targetText)));
  const topicSeen = topicPool.filter((s) => prev.has(normalizeCacheText(s.targetText)));
  // 同话题已见句再分一层：最近展示的 3 条垫到通用新句之后，避免连轮原样重复；
  // 更早的同话题句仍排在通用新句前面（贴合优先于新鲜）。
  const recentPrev = new Set((previousSuggestions || []).slice(-3).map((s) => normalizeCacheText(s)));
  const topicSeenOlder = topicSeen.filter((s) => !recentPrev.has(normalizeCacheText(s.targetText)));
  const topicSeenRecent = topicSeen.filter((s) => recentPrev.has(normalizeCacheText(s.targetText)));
  const ordered = topic
    ? [...rotate(topicFresh), ...rotate(topicSeenOlder), ...rotate(fresh), ...rotate(topicSeenRecent), ...rotate(seenPool)]
    : [...rotate(fresh), ...rotate(seenPool)];
  return ordered.slice(0, 3).map((s) => ({ ...s }));
}

/* ------------------------------------------------------------------ */
/* 阿语上屏质量门（2026-12-03 定版：阿语回复必须全符号、词间有空格）     */
/* 免费模型偶发把词粘连、漏符号；上屏前校验，不过关先走一次修复重写，   */
/* 修不好则由调用方降级内置精选句，绝不让粘连无符号文本上屏。           */
/* ------------------------------------------------------------------ */

const ARABIC_HARAKAT_CHARS = /[ً-ٰٓ]/;
const ARABIC_LETTER_CHARS = /[؀-ۿ]/;

function stripArabicHarakat(text: string): string {
  return String(text || '').replace(/[ً-ٰٓـ]/g, '');
}

/** 符号覆盖率：带符号的字母数 / 阿语字母总数（粗算，足够做质量门）。 */
function arabicHarakatRatio(text: string): number {
  const s = String(text || '');
  const letters = (s.match(/[؀-ۿ]/g) || []).length;
  if (letters === 0) return 1;
  const marks = (s.match(/[ً-ٰٓ]/g) || []).length;
  return marks / letters;
}

/** 粘连检测：去符号后单 token 超过 13 个阿语字母，基本可判定为两词粘连。 */
function hasGluedArabicToken(text: string): boolean {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  return tokens.some((tok) => {
    const core = stripArabicHarakat(tok).replace(/[^\u0600-\u06FF]/g, '');
    return core.length > 13;
  });
}

function arabicPlainOk(text: string): boolean {
  const s = String(text || '');
  if (!ARABIC_LETTER_CHARS.test(s)) return true;
  return !hasGluedArabicToken(s);
}

function arabicVocalizedOk(text: string): boolean {
  const s = String(text || '');
  if (!ARABIC_LETTER_CHARS.test(s)) return true;
  return arabicHarakatRatio(s) >= 0.3 && !hasGluedArabicToken(s);
}

const arabicRepairCache = new Map<string, { plain: string; vocalized: string }>();

/** 把一句阿语重写成「词间空格正确 + 全符号」版本；失败返回 null（调用方降级）。 */
async function repairArabicSentence(raw: string): Promise<{ plain: string; vocalized: string } | null> {
  const src = String(raw || '').trim();
  if (!src || !ARABIC_LETTER_CHARS.test(src)) return null;
  const cacheKey = normalizeCacheText(src);
  const hit = arabicRepairCache.get(cacheKey);
  if (hit) return hit;
  try {
    const out = await generateStructuredJson<any>({
      systemInstruction:
        'You are an Arabic orthography corrector. Rewrite the given Arabic sentence EXACTLY with the same words and meaning, fixing ONLY word spacing (every word separated by a single space, never glue words together) and adding full harakat vowel marks to every word in the vocalized version. Modern Standard Arabic. Do not add, remove or change any word.',
      prompt: `Arabic sentence to fix: "${src}"`,
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          plain: { type: Type.STRING },
          vocalized: { type: Type.STRING },
        },
        required: ['plain', 'vocalized'],
      },
      maxTokens: 400,
      timeoutMs: 12_000,
      hedgeAfterMs: 1200,
    });
    const plain = String(out?.plain || '').trim();
    const vocalized = String(out?.vocalized || '').trim();
    if (!plain || !vocalized || !arabicPlainOk(plain) || !arabicVocalizedOk(vocalized)) return null;
    const result = { plain, vocalized };
    if (arabicRepairCache.size > 300) arabicRepairCache.clear();
    arabicRepairCache.set(cacheKey, result);
    return result;
  } catch {
    return null;
  }
}

/** 阿语建议句符号修复（2026-12-03 语音贴合修复二轮）：带符号版符号不足的
 * 生成句逐句修复成全符号再上屏（并行、带缓存）；修复失败保留原句——
 * 贴合优先，绝不因符号问题把生成句换成内置通用句。 */
async function repairArabicSuggestionVocalization(
  suggestions: WorldNextReplySuggestion[],
  targetLang?: string
): Promise<WorldNextReplySuggestion[]> {
  if (getWorldLangLabel(targetLang).code !== 'ar' || suggestions.length === 0) return suggestions;
  return Promise.all(
    suggestions.map(async (s) => {
      if (arabicVocalizedOk(s.vocalizedText)) return s;
      const repaired = await repairArabicSentence(s.targetText).catch(() => null);
      if (!repaired) return s;
      return {
        ...s,
        targetText: repaired.plain || s.targetText,
        vocalizedText: repaired.vocalized || s.vocalizedText,
      };
    })
  );
}

/** 生成结果不足 3 条时用内置精选句补齐（避开已展示与本次已有，恒有内容）。 */
function topUpNextSuggestions(
  existing: WorldNextReplySuggestion[],
  targetLang: string | undefined,
  previousSuggestions?: string[],
  seedText?: string,
  topicTexts?: string[]
): WorldNextReplySuggestion[] {
  // 去重硬过滤（2026-12-03）：生成句与本会话已展示过的任何一句相同（去符号比对）
  // 一律不上屏——提示词里的 DO_NOT_REPEAT 只是软约束，模型偶尔仍会复读旧句。
  const prevSet = new Set((previousSuggestions || []).map((s) => normalizeCacheText(s)));
  const freshExisting = existing.filter((s) => !prevSet.has(normalizeCacheText(s.targetText)));
  if (freshExisting.length >= 3) return freshExisting.slice(0, 3);
  const seen = new Set(freshExisting.map((s) => normalizeCacheText(s.targetText)));
  const fillers = buildBuiltinNextSuggestions(
    targetLang,
    [...(previousSuggestions || []), ...freshExisting.map((s) => s.targetText)],
    seedText,
    topicTexts
  ).filter((s) => !seen.has(normalizeCacheText(s.targetText)));
  return [...freshExisting, ...fillers].slice(0, 3);
}

/** 实时对话回合兜底回复（免费端点全忙时伙伴先 warm 地接一句，绝不冷场报错）。 */
const BUILTIN_TURN_REPLIES: Record<string, { replyAr: string; replyWithHarakat: string; replyRomanization: string; replyZh: string }> = {
  ar: { replyAr: 'أهلًا بك! سعيد جدًا بالتحدث معك. كيف حالك اليوم؟', replyWithHarakat: 'أَهْلًا بِكَ! سَعِيدٌ جِدًّا بِالتَّحَدُّثِ مَعَكَ. كَيْفَ حَالُكَ الْيَوْمَ؟', replyRomanization: 'ahlan bika! saʿīdun jiddan bi-t-taḥadduthi maʿaka. kayfa ḥāluka al-yawma?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  en: { replyAr: "Hi there! I'm so happy to chat with you. How are you today?", replyWithHarakat: "Hi there! I'm so happy to chat with you. How are you today?", replyRomanization: '/haɪ ðeə aɪm səʊ ˈhæpi tuː tʃæt wɪð juː haʊ ɑː juː təˈdeɪ/', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  fr: { replyAr: 'Salut ! Je suis très content de discuter avec toi. Comment vas-tu aujourd’hui ?', replyWithHarakat: 'Salut ! Je suis très content de discuter avec toi. Comment vas-tu aujourd’hui ?', replyRomanization: '/sa.ly ʒə sɥi tʁɛ kɔ̃.tɑ̃ də dis.ky.te a.vɛk twa kɔ.mɑ̃ va ty o.ʒuʁ.dɥi/', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  es: { replyAr: '¡Hola! Me alegra mucho hablar contigo. ¿Cómo estás hoy?', replyWithHarakat: '¡Hola! Me alegra mucho hablar contigo. ¿Cómo estás hoy?', replyRomanization: '/ˈola me aˈleɣɾa ˈmutʃo aˈβlaɾ konˈtiɣo ˈkomo esˈtas oj/', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  ja: { replyAr: 'こんにちは！お話しできてうれしいです。今日は元気ですか？', replyWithHarakat: 'こんにちは！お話しできてうれしいです。今日は元気ですか？', replyRomanization: 'konnichiwa! ohanashi dekite ureshii desu. kyō wa genki desu ka?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  ko: { replyAr: '안녕하세요! 이야기 나눠서 기뻐요. 오늘 기분 어때요?', replyWithHarakat: '안녕하세요! 이야기 나눠서 기뻐요. 오늘 기분 어때요?', replyRomanization: 'annyeonghaseyo! iyagi nanwoseo gippeoyo. oneul gibun eottaeyo?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  ru: { replyAr: 'Привет! Очень рад с вами поговорить. Как у вас дела сегодня?', replyWithHarakat: 'Привет! Очень рад с вами поговорить. Как у вас дела сегодня?', replyRomanization: 'privet! ochen rad s vami pogovorit. kak u vas dela segodnya?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  de: { replyAr: 'Hallo! Ich freue mich sehr, mit dir zu sprechen. Wie geht es dir heute?', replyWithHarakat: 'Hallo! Ich freue mich sehr, mit dir zu sprechen. Wie geht es dir heute?', replyRomanization: 'hallo! ich freue mich sehr, mit dir zu sprechen. wie geht es dir heute?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  it: { replyAr: 'Ciao! Sono molto felice di parlare con te. Come stai oggi?', replyWithHarakat: 'Ciao! Sono molto felice di parlare con te. Come stai oggi?', replyRomanization: 'ciao! sono molto felice di parlare con te. come stai oggi?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
  zh: { replyAr: '你好！很高兴和你聊天。你今天怎么样？', replyWithHarakat: '你好！很高兴和你聊天。你今天怎么样？', replyRomanization: 'nǐ hǎo! hěn gāoxìng hé nǐ liáotiān. nǐ jīntiān zěnmeyàng?', replyZh: '你好！很高兴和你聊天。你今天怎么样？' },
};

/** 兜底接话轮换句（2026-12-08 阿语口语升级）：模型全忙时不再永远同一句问候，
 *  按轮次轮换自然的承接句，避免「一直就那么几个」；有上下文时不用开场问候。 */
const BUILTIN_TURN_REPLY_VARIANTS: Record<string, Array<{ replyAr: string; replyWithHarakat: string; replyRomanization: string; replyZh: string }>> = {
  ar: [
    { replyAr: 'فهمت عليك، هذا جميل. وماذا حدث بعد ذلك؟', replyWithHarakat: 'فَهِمْتُ عَلَيْكَ، هٰذَا جَمِيلٌ. وَمَاذَا حَدَثَ بَعْدَ ذٰلِكَ؟', replyRomanization: 'fahimtu ʿalayka, hādhā jamīlun. wa-mādhā ḥadatha baʿda dhālika?', replyZh: '我懂你的意思，这很好。那之后又发生了什么？' },
    { replyAr: 'حقًا؟ أحب أن أسمع المزيد عن هذا. كيف شعرت وقتها؟', replyWithHarakat: 'حَقًّا؟ أُحِبُّ أَنْ أَسْمَعَ الْمَزِيدَ عَنْ هٰذَا. كَيْفَ شَعَرْتَ وَقْتَهَا؟', replyRomanization: 'ḥaqqan? uḥibbu an asmaʿa al-mazīda ʿan hādhā. kayfa shaʿarta waqtahā?', replyZh: '真的吗？我想多听听这个。你当时感觉怎么样？' },
    { replyAr: 'جميل جدًا. وأنت، ماذا تفضّل عادةً في مثل هذا الموقف؟', replyWithHarakat: 'جَمِيلٌ جِدًّا. وَأَنْتَ، مَاذَا تُفَضِّلُ عَادَةً فِي مِثْلِ هٰذَا الْمَوْقِفِ؟', replyRomanization: 'jamīlun jiddan. wa-anta, mādhā tufaḍḍilu ʿādatan fī mithli hādhā al-mawqifi?', replyZh: '真不错。那你呢，这种时候你通常喜欢怎么做？' },
    { replyAr: 'أرى، هذا يحدث كثيرًا. هل تريد أن نتحدث عن خططك لبقية اليوم؟', replyWithHarakat: 'أَرَى، هٰذَا يَحْدُثُ كَثِيرًا. هَلْ تُرِيدُ أَنْ نَتَحَدَّثَ عَنْ خُطَطِكَ لِبَقِيَّةِ الْيَوْمِ؟', replyRomanization: 'arā, hādhā yaḥduthu kathīran. hal turīdu an nataḥaddatha ʿan khuṭaṭika li-baqiyyati al-yawmi?', replyZh: '我明白，这种事常有。想聊聊你今天剩下的安排吗？' },
  ],
  en: [
    { replyAr: 'I see, that sounds lovely. What happened next?', replyWithHarakat: 'I see, that sounds lovely. What happened next?', replyRomanization: '/aɪ siː ðæt saʊndz ˈlʌvli wɒt ˈhæpənd nekst/', replyZh: '我明白，听起来真好。后来呢？' },
    { replyAr: 'Really? I would love to hear more about that. How did you feel then?', replyWithHarakat: 'Really? I would love to hear more about that. How did you feel then?', replyRomanization: '/ˈrɪəli aɪ wʊd lʌv tə hɪə mɔːr əˈbaʊt ðæt haʊ dɪd juː fiːl ðen/', replyZh: '真的吗？我想多听听。你当时感觉怎么样？' },
    { replyAr: 'That is nice. And you, what do you usually prefer in a situation like that?', replyWithHarakat: 'That is nice. And you, what do you usually prefer in a situation like that?', replyRomanization: '/ðæt ɪz naɪs ənd juː wɒt duː juː ˈjuːʒuəli prɪˈfɜːr ɪn ə ˌsɪtʃuˈeɪʃən laɪk ðæt/', replyZh: '真不错。那你呢，这种时候你通常喜欢怎么做？' },
  ],
};

function buildBuiltinTurnReply(
  targetLang: string | undefined,
  historyLength = 0,
  seedText = ''
) {
  const code = getWorldLangLabel(targetLang).code;
  const variants = BUILTIN_TURN_REPLY_VARIANTS[code];
  if (variants && historyLength > 0) {
    // 按学员轮次顺序轮换，保证连续兜底不重句（seedText 仅作同轮稳定偏移）
    let hash = 0;
    for (let i = 0; i < seedText.length; i += 1) hash = (hash * 31 + seedText.charCodeAt(i)) >>> 0;
    return { ...variants[(historyLength + (hash % variants.length)) % variants.length] };
  }
  return { ...(BUILTIN_TURN_REPLIES[code] || BUILTIN_TURN_REPLIES.ar) };
}

export async function generateSpokenRescue(params: {
  targetLang: SupportedStudyLang;
  situation?: string;
  lastNpcLine?: string;
  userIntentZh?: string;
  level?: StudyLevel;
}): Promise<SpokenRescueResponse> {
  const langMeta = getLangMeta(params.targetLang);
  const level: StudyLevel = params.level || 'intermediate';

  const systemInstruction = `You are a genuinely warm, reassuring real-friend ${langMeta.nameEn} (${langMeta.nameZh}) coach.
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
The learner paused ("我不知道该怎么讲"). Reassure them warmly in 1 natural, caring Chinese sentence (coachReplyZh—like a real friend whispering the perfect phrase beside them), and immediately give 3 ready-to-say ${langMeta.nameEn} replies (simple / natural / native) that LOGICALLY and DIRECTLY respond to what the other person just said, with natural Chinese meaning, phonetic guide, and "|" chunkGuide. Zero Markdown or emojis.\n${buildClockPromptSection(new Date(), undefined, 'en')}`;

  const prompt = `Lang: ${langMeta.nameEn} (${level}). Scene: ${params.situation || '日常口语'}. Other person JUST said: "${params.lastNpcLine || '(greeting)'}". Learner wants to express: "${params.userIntentZh || '不知道怎么自然接话'}".\nANSWER TARGET (CRITICAL): Every expression MUST directly answer or react to what the other person JUST said above and reuse its key words (${anchorKeywordsForPrompt(params.lastNpcLine || '', params.targetLang)}). Generic greetings that could fit any conversation are FORBIDDEN.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      coachReplyZh: { type: Type.STRING },
      expressions: { type: Type.ARRAY, items: RESCUE_CARD_SCHEMA },
    },
    required: ['coachReplyZh', 'expressions'],
  };

  let out: any;
  // 端到端兜底时限（2026-12-07 rescue 超时修复）：timeoutMs 只卡单次模型
  // 尝试，串行候选链 + 贴合门重试会把总耗时乘到 100 秒以上，Cloudflare
  // 直接 524；25 秒内无模型返回立刻走内置兜底卡，不再等。
  const rescueStartedAt = Date.now();
  try {
    out = await withTimeout(generateStructuredJson<any>({
      systemInstruction,
      prompt,
      responseSchema: schema,
      // rescue 慢修复（2026-12-02 规格 + 2026-12-03 Boss 放行）：补对冲三参，
      // 串行等满 24s 改并行竞速；再走最快车道（Groq 打头、谷歌对冲）。
      maxTokens: 900,
      timeoutMs: 18_000,
      hedgeAfterMs: 1500,
      fastestFirst: true,
    }), 25_000);
    if (!out) {
      const fallback = buildInstantRescueFallback(params.targetLang);
      if (fallback) return fallback;
      throw new Error('rescue timed out');
    }
  } catch (err) {
    // 额度耗尽/模型链全失败：六种语言全部给内置兜底卡（2026-12-01 补齐法/西/日/韩）
    const fallback = buildInstantRescueFallback(params.targetLang);
    if (fallback) return fallback;
    throw err;
  }

  let expressions = normalizeRescueCards(out.expressions, params.targetLang);
  if (expressions.length === 0) {
    const fallback = buildInstantRescueFallback(params.targetLang);
    if (fallback) return fallback;
  }
  // 贴合门（2026-12-03）：与对方上一句零关键词重叠的卡片剔除。
  // 语音修复：全剔时先带硬指令重生成一次，再不行才走内置兜底卡——
  // 旧逻辑全剔直接通用兜底，生产探针实证阿语 rescue 频繁回通用问候句。
  let relevantExpressions = expressions.filter(
    (c) => gradeSuggestionRelevance(c.targetText, [params.lastNpcLine || ''], params.targetLang) !== 'off'
  );
  // 贴合门重试只在首 call 够快时才做（已耗 ≥20 秒就直接兜底，不再叠加），
  // 且重试本身硬卡 10 秒；两段合计最坏约 35 秒，远低于 Cloudflare 约 100 秒线。
  if (relevantExpressions.length === 0 && expressions.length > 0 && Date.now() - rescueStartedAt < 20_000) {
    try {
      const retryOut = await withTimeout(generateStructuredJson<any>({
        systemInstruction,
        prompt: `${prompt}\nRETRY (CRITICAL): Your previous expressions did NOT answer what the other person just said: "${params.lastNpcLine || ''}". Every expression MUST directly answer or react to THAT exact line and reuse its key words (${anchorKeywordsForPrompt(params.lastNpcLine || '', params.targetLang)}). Generic greetings are FORBIDDEN.`,
        responseSchema: schema,
        maxTokens: 900,
        timeoutMs: 18_000,
        hedgeAfterMs: 1500,
        fastestFirst: true,
      }), 10_000);
      if (!retryOut) throw new Error('rescue retry timed out');
      const retryExpressions = normalizeRescueCards(retryOut.expressions, params.targetLang);
      const retryRelevant = retryExpressions.filter(
        (c) => gradeSuggestionRelevance(c.targetText, [params.lastNpcLine || ''], params.targetLang) !== 'off'
      );
      if (retryRelevant.length > 0) {
        out = retryOut;
        expressions = retryExpressions;
        relevantExpressions = retryRelevant;
      }
    } catch {
      // 重试失败：走内置兜底卡
    }
  }
  if (relevantExpressions.length === 0) {
    const fallback = buildInstantRescueFallback(params.targetLang);
    if (fallback) return fallback;
  }

  return {
    targetLang: params.targetLang,
    coachReplyZh: String(out.coachReplyZh || '别紧张，直接选下面任意一句开口说就行，点小喇叭可以先听示范：').trim(),
    expressions: relevantExpressions.length > 0 ? relevantExpressions : expressions,
  };
}

function normalizeRescueCards(raw: any, targetLang?: string): SpokenRescueCard[] {
  if (!Array.isArray(raw)) return [];
  const levels: Array<'simple' | 'natural' | 'native'> = ['simple', 'natural', 'native'];
  const defaultLabels = ['新手最稳', '日常自然', '母语地道'];
  return raw
    .slice(0, 3)
    .map((item, idx) => {
      const lv =
        item?.level === 'simple' || item?.level === 'natural' || item?.level === 'native'
          ? item.level
          : levels[idx] || 'natural';
      return {
        level: lv,
        labelZh: String(item?.labelZh || defaultLabels[idx] || '地道表达').trim(),
        targetText: String(item?.targetText || '').trim(),
        translationZh: String(item?.translationZh || '').trim(),
        phonetic: String(item?.phonetic || '').trim(),
        chunkGuide: String(item?.chunkGuide || item?.targetText || '').trim(),
      };
    })
    .filter((c) => {
      if (!c.targetText) return false;
      // 阿语急救卡必须是阿语原文（生产探针实证偶发整卡罗马音冒充 targetText）
      if (targetLang && getWorldLangLabel(targetLang).code === 'ar' && !ARABIC_LETTER_CHARS.test(c.targetText)) {
        return false;
      }
      return true;
    });
}

export interface ArabicLiveCorrectionResult {
  hasError: boolean;
  userSaid: string;
  correctedAr: string;
  correctedWithHarakat: string;
  romanization?: string;
  meaningZh: string;
  gentleTipZh: string;
  praiseZh: string;
  nextReplySuggestions?: WorldNextReplySuggestion[];
}

export interface WorldNextReplySuggestion {
  targetText: string;
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  toneTagZh: string;
}

export interface WorldTutorCoachResult {
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  nextReplySuggestions: WorldNextReplySuggestion[];
  /** 服务端生成耗时（毫秒）与缓存命中标记，供延迟账实测；前端可忽略。 */
  timingMs?: number;
  cacheHit?: boolean;
}

const WORLD_LANG_LABELS: Record<string, { nameEn: string; nameZh: string; nativeName: string }> = {
  ar: { nameEn: 'Modern Standard Arabic', nameZh: '阿拉伯语', nativeName: 'العربية' },
  en: { nameEn: 'English', nameZh: '英语', nativeName: 'English' },
  fr: { nameEn: 'French', nameZh: '法语', nativeName: 'Français' },
  es: { nameEn: 'Spanish', nameZh: '西班牙语', nativeName: 'Español' },
  ja: { nameEn: 'Japanese', nameZh: '日语', nativeName: '日本語' },
  ko: { nameEn: 'Korean', nameZh: '韩语', nativeName: '한국어' },
  ru: { nameEn: 'Russian', nameZh: '俄语', nativeName: 'Русский' },
  de: { nameEn: 'German', nameZh: '德语', nativeName: 'Deutsch' },
  it: { nameEn: 'Italian', nameZh: '意大利语', nativeName: 'Italiano' },
  zh: { nameEn: 'Mandarin Chinese', nameZh: '中文', nativeName: '中文' },
};

function getWorldLangLabel(code?: string) {
  const k = String(code || 'ar').toLowerCase().slice(0, 2);
  return { code: k, ...(WORLD_LANG_LABELS[k] || WORLD_LANG_LABELS.ar) };
}

function normalizeNextSuggestions(raw: any, targetLang?: string): WorldNextReplySuggestion[] {
  if (!Array.isArray(raw)) return [];
  const defaultTags = ['最自然接话', '展开聊聊', '顺势反问'];
  const seen = new Set<string>();
  const isArabic = getWorldLangLabel(targetLang).code === 'ar';
  return raw
    .slice(0, 4)
    .map((item: any, idx: number) => ({
      targetText: String(item?.targetText || '').trim(),
      vocalizedText: String(item?.vocalizedText || item?.targetText || '').trim(),
      romanization: String(item?.romanization || '').trim(),
      translationZh: String(item?.translationZh || '').trim(),
      toneTagZh: String(item?.toneTagZh || defaultTags[idx] || '地道表达').trim(),
    }))
    .filter((s: WorldNextReplySuggestion) => {
      if (!s.targetText) return false;
      // 阿语质量门（2026-12-03 语音贴合修复二轮）：只剔粘连/非阿语原文的生成句。
      // 原先连「带符号版符号不足」也整批剔除——免费模型常返回符号不足的
      // vocalizedText，导致阿语生成句全灭、永远回内置通用句（生产实证：
      // coach 阿语四轮全回内置食物池）。符号不足改由 repairArabicSuggestionVocalization
      // 修复后上屏，不再因符号问题丢弃贴合句。
      if (isArabic && !arabicPlainOk(s.targetText)) return false;
      const key = s.targetText.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 3);
}

/* ------------------------------------------------------------------ */
/* 贴合度校验门（2026-12-03）：生成句必须接住陪练最新一句的话题        */
/* 免费模型偶发输出与当前对话无关的通用句（生产探针实证：陪练问猫几岁，*/
/* 建议句却是「谢谢你，你真好」）。上屏前按关键词重叠打分：零重叠判跑题 */
/* 剔除；整批跑题先重生成一次，再不行才走内置话题兜底。                */
/* ------------------------------------------------------------------ */

const RELEVANCE_AR_STOP = new Set(
  'هل ما ماذا من في الى علي عن ان أن إن لا لم لن هو هي أنا انت أنت نحن هم هذا هذه ذلك تلك كان كانت يكون تكون عند لدى بين بعد قبل عندي عندك مع معك معي لي لك له لها به بها فيه فيها منه منها اليه اليها عليه عليها نعم شكرا اهلا مرحبا كيف متى اين أين لماذا كم اي أي جدا كثيرا قليلا الان الآن اليوم غدا امس أيضًا أيضا فقط حتى او أو ام أم بل لكن ثم قد لقد سوف'.split(' ')
);
const RELEVANCE_EN_STOP = new Set(
  'the a an and or but if then else when while of at by for with about into through after over between out against during without before under around among i you he she it we they me him her us them my your his its our their this that these those am is are was were be been being have has had do does did will would shall should can could may might must to from in on as so than too very just today tomorrow yesterday'.split(' ')
);

function normalizeArabicForRelevance(text: string): string {
  return stripArabicHarakat(String(text || ''))
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
}

/** 贴合度分词：纯字母切分（阿语标点 ؟、不入词），去停用词与常见词缀，做轻量词干归一。 */
function relevanceTokens(text: string, langCode: string): string[] {
  const src = langCode === 'ar' ? normalizeArabicForRelevance(text) : String(text || '').toLowerCase();
  const raw = src.match(/[\p{L}]+/gu) || [];
  const out: string[] = [];
  for (const rawTok of raw) {
    let tok = rawTok;
    if (langCode === 'ar') {
      if (RELEVANCE_AR_STOP.has(tok) || tok.length < 3) continue;
      if (tok.startsWith('ال') && tok.length > 4) tok = tok.slice(2);
      if (tok.length > 4 && 'بلكفو'.includes(tok[0])) {
        tok = tok.slice(1);
        if (tok.startsWith('ال') && tok.length > 4) tok = tok.slice(2);
      }
      if (tok.length > 4 && 'اتين'.includes(tok[0])) tok = tok.slice(1);
      for (const suf of ['ها', 'هم', 'نا', 'ه', 'ك', 'ي']) {
        if (tok.length > 4 && tok.endsWith(suf)) {
          tok = tok.slice(0, -suf.length);
          break;
        }
      }
      if (tok.length >= 3) out.push(tok);
    } else if (langCode === 'en') {
      if (RELEVANCE_EN_STOP.has(tok) || tok.length < 3) continue;
      for (const suf of ['ing', 'ed', 'es', 's']) {
        if (tok.length > 4 && tok.endsWith(suf)) {
          tok = tok.slice(0, -suf.length);
          break;
        }
      }
      out.push(tok);
    } else if (tok.length >= 2) {
      out.push(tok);
    }
  }
  return out;
}

type RelevanceGrade = 'strong' | 'weak' | 'off' | 'skip';

/** 给一句建议打贴合分：与陪练最新句+学员上一句的关键词零重叠 = 跑题。锚点为空（纯问候等）不判。 */
function gradeSuggestionRelevance(suggestionText: string, anchorTexts: string[], langCode: string): RelevanceGrade {
  const anchor = new Set<string>();
  for (const t of anchorTexts) for (const tok of relevanceTokens(t, langCode)) anchor.add(tok);
  if (anchor.size === 0) return 'skip';
  const sugToks = relevanceTokens(suggestionText, langCode);
  if (sugToks.length === 0) return 'skip';
  const hits = sugToks.filter((t) => anchor.has(t)).length;
  if (hits === 0) return 'off';
  const ratio = hits / sugToks.length;
  return hits >= 2 || ratio >= 0.25 ? 'strong' : 'weak';
}

function filterRelevantSuggestions(
  suggestions: WorldNextReplySuggestion[],
  anchorTexts: string[],
  targetLang?: string
): { kept: WorldNextReplySuggestion[]; offCount: number; weakCount: number } {
  const langCode = getWorldLangLabel(targetLang).code;
  const kept: WorldNextReplySuggestion[] = [];
  let offCount = 0;
  let weakCount = 0;
  for (const s of suggestions) {
    const grade = gradeSuggestionRelevance(s.targetText, anchorTexts, langCode);
    if (grade === 'off') {
      offCount += 1;
      continue;
    }
    if (grade === 'weak') weakCount += 1;
    kept.push(s);
  }
  return { kept, offCount, weakCount };
}

/** 整批是否跑题：跑题≥2 条，或一条强贴合都没有且跑题+弱贴合≥2 条。 */
function batchOffTopic(
  r: { kept: WorldNextReplySuggestion[]; offCount: number; weakCount: number },
  total: number
): boolean {
  if (total === 0) return false;
  if (r.offCount >= 2) return true;
  const strongCount = r.kept.length - r.weakCount;
  return strongCount === 0 && r.offCount + r.weakCount >= 2;
}

/** 建议批里是否有一句与「最新一句」（主锚点：陪练最新句+学员上一句）强贴合。
 * 2026-12-03 语音贴合修复：旧门只看与「最新句+历史」的总重叠，历史旧话题词
 * 也能让跑题句过关（实证：陪练已换话题问旅行，建议仍是天气句且不触发重生成）。
 * 主锚点强贴合缺席时应重生成一次。 */
function hasStrongPrimaryMatch(
  suggestions: WorldNextReplySuggestion[],
  primaryTexts: string[],
  targetLang?: string
): boolean {
  const langCode = getWorldLangLabel(targetLang).code;
  return suggestions.some(
    (s) => gradeSuggestionRelevance(s.targetText, primaryTexts, langCode) === 'strong'
  );
}

/** 主锚点内容词数：问候类（锚点<2）不判强贴合，避免无谓重生成。 */
function primaryAnchorSize(primaryTexts: string[], targetLang?: string): number {
  const langCode = getWorldLangLabel(targetLang).code;
  const set = new Set<string>();
  for (const t of primaryTexts) for (const tok of relevanceTokens(t, langCode)) set.add(tok);
  return set.size;
}

/** 整批是否需要带硬指令重生成：旧跑题判定，或主锚点有内容却无一句强贴合。 */
function batchNeedsRetry(
  suggestions: WorldNextReplySuggestion[],
  r: { kept: WorldNextReplySuggestion[]; offCount: number; weakCount: number },
  primaryTexts: string[],
  targetLang?: string
): boolean {
  if (suggestions.length === 0) return false;
  if (batchOffTopic(r, suggestions.length)) return true;
  return (
    primaryAnchorSize(primaryTexts, targetLang) >= 2 &&
    !hasStrongPrimaryMatch(suggestions, primaryTexts, targetLang)
  );
}

/** 陪练最新一句的关键词（拼进提示词，逼模型复用原词接话）。 */
function anchorKeywordsForPrompt(text: string, targetLang?: string, max = 6): string {
  const langCode = getWorldLangLabel(targetLang).code;
  return [...new Set(relevanceTokens(text, langCode))].slice(0, max).join('، ');
}

const NEXT_SUGGESTION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    targetText: { type: Type.STRING },
    vocalizedText: { type: Type.STRING },
    romanization: { type: Type.STRING },
    translationZh: { type: Type.STRING },
    toneTagZh: { type: Type.STRING },
  },
  required: ['targetText', 'vocalizedText', 'romanization', 'translationZh', 'toneTagZh'],
};

/* ------------------------------------------------------------------ */
/* 建议句缓存（2026-11-30 实时对话加速）                              */
/* 常用回合（问候、你好吗、谢谢等）跨会话高频重复：命中即 ~0ms 返回，  */
/* 既压延迟又省免费额度。命中时按 previousSuggestions 过滤已展示过的  */
/* 句子，过滤后不足 2 条则视为未命中、重新生成，保证不重复。          */
/* ------------------------------------------------------------------ */

const SUGGESTION_CACHE_TTL_MS = 6 * 60 * 60_000;
const SUGGESTION_CACHE_MAX = 400;

interface SuggestionCacheEntry<T> {
  at: number;
  value: T;
}

const fastNextSuggestionCache = new Map<
  string,
  SuggestionCacheEntry<{ partialTranslationZh: string; nextReplySuggestions: WorldNextReplySuggestion[] }>
>();
const coachSuggestionCache = new Map<string, SuggestionCacheEntry<WorldTutorCoachResult>>();

export function normalizeCacheText(text: string): string {
  // 去阿语符号再比对：带符号版与无符号版是同一句，去重/缓存键不能当两句
  // （2026-12-03：同一句换个符号形态又冒出来，就是这里没对齐）
  return stripArabicHarakat(String(text || ''))
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 240);
}

export function suggestionCacheKey(parts: Array<string | undefined>): string {
  return parts.map((p) => normalizeCacheText(p || '')).join('\u0001');
}

/** 从缓存结果里剔除学员已见过的建议句；不足 2 条返回 null（调用方应重新生成）。 */
export function filterFreshSuggestions(
  suggestions: WorldNextReplySuggestion[],
  previousSuggestions?: string[]
): WorldNextReplySuggestion[] | null {
  const prev = new Set((previousSuggestions || []).map((s) => normalizeCacheText(s)));
  const fresh = suggestions.filter((s) => !prev.has(normalizeCacheText(s.targetText)));
  return fresh.length >= 2 ? fresh : null;
}

function readSuggestionCache<T>(cache: Map<string, SuggestionCacheEntry<T>>, key: string): T | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > SUGGESTION_CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function writeSuggestionCache<T>(cache: Map<string, SuggestionCacheEntry<T>>, key: string, value: T): void {
  if (cache.size >= SUGGESTION_CACHE_MAX) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { at: Date.now(), value });
}

/**
 * Ultra-fast (<650ms) predictive next-sentence generator called IN PARALLEL while
 * the live voice tutor is STILL SPEAKING its reply!
 * Delivers 3 natural, heartfelt, context-locked "下一句你可以这样说" suggestions immediately
 * so the learner NEVER has to wait after the AI finishes talking.
 */
export async function draftFastNextSuggestions(params: {
  tutorDraftText?: string;
  lastUserText?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  targetLang?: string;
  scenario?: string;
  level?: StudyLevel;
}): Promise<{
  partialTranslationZh: string;
  nextReplySuggestions: WorldNextReplySuggestion[];
  timingMs?: number;
  cacheHit?: boolean;
  instant?: boolean;
}> {
  const startedAt = Date.now();
  const tutorDraft = String(params.tutorDraftText || '').trim();
  const lastUserText = String(params.lastUserText || '').trim();
  const langInfo = getWorldLangLabel(params.targetLang);
  const level = params.level || 'beginner';
  const scenario = params.scenario || '日常轻松聊天';

  // 缓存命中：常用回合直接返回（过滤已展示过的建议句，不足 2 条则重新生成）。
  // 语音修复：缓存键带最近 2 轮历史——同陪练句在不同上下文（如「你呢？」）
  // 含义不同，旧键不含历史会跨会话串话。
  const cacheKey = suggestionCacheKey([
    params.targetLang,
    level,
    tutorDraft,
    lastUserText,
    ...(params.history || []).slice(-2).map((h) => h.text),
  ]);
  const cached = readSuggestionCache(fastNextSuggestionCache, cacheKey);
  if (cached) {
    const fresh = filterFreshSuggestions(cached.nextReplySuggestions, params.previousSuggestions);
    if (fresh) {
      return {
        partialTranslationZh: cached.partialTranslationZh,
        nextReplySuggestions: fresh,
        timingMs: Date.now() - startedAt,
        cacheHit: true,
      };
    }
  }

  const historyStr = (params.history || [])
    .slice(-6)
    .map((h) => `${h.role === 'user' ? 'Learner' : 'Friend'}: ${h.text}`)
    .join('\n');
  const prevSugStr = (params.previousSuggestions || []).filter(Boolean).slice(-12).join(' | ');

  const systemInstruction = `Ultra-fast, warm, logically sharp real-time ${langInfo.nameEn} (${langInfo.nameZh}) speaking coach (scenario: ${scenario}, level: ${level}).\nLEVEL ADAPTATION (MANDATORY): beginner = short, high-frequency words and one simple clause; intermediate = natural connected sentences with one useful detail and common tense variation; advanced = precise, nuanced phrasing with richer connectors and natural idiom. Keep all three cards at the learner's selected level.\nCONTEXT AND NOVELTY: answer the partner's latest line first, preserve facts from recent dialogue, and never recycle a sentence in DO_NOT_REPEAT.
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
The ${langInfo.nameEn} friend is CURRENTLY SPEAKING live right now (draft text may still be mid-sentence!).
Immediately produce:
1. partialTranslationZh: natural, warm Chinese meaning of what the friend is saying so far (empty string if no friend text yet).
2. nextReplySuggestions: EXACTLY 3 fresh, natural, emotionally warm ${langInfo.nameEn} sentences the learner can say NEXT the moment the friend finishes:
   - Card 1 (toneTagZh: "直接回答"): directly and logically answers the friend's current point/question.
   - Card 2 (toneTagZh: "分享细节"): adds a relatable human detail or personal feeling continuing the EXACT same thread.
   - Card 3 (toneTagZh: "顺势反问"): warmly reacts and asks a natural follow-up question back to the friend.
   - STRICT LOGICAL COHERENCE: Stay 100% consistent with facts the learner already stated in Recent chat. NEVER contradict earlier turns, NEVER repeat anything in DO_NOT_REPEAT, and NEVER output generic opening greetings once the chat has started!
   - TOPIC ANCHOR (CRITICAL): Every card must pick up the SPECIFIC topic, words or question of the friend's latest line and the learner's last line. If the friend asked a question, Card 1 answers THAT exact question. If the learner asked the friend to repeat, slow down or explain, the cards continue from that request. Generic small-talk that could fit any conversation is FORBIDDEN whenever Recent chat exists.
   - Keep each sentence short, vivid, and easy to speak aloud. Arabic MUST include full harakat in vocalizedText. Plain text only, zero Markdown or emojis.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      partialTranslationZh: { type: Type.STRING },
      nextReplySuggestions: {
        type: Type.ARRAY,
        items: NEXT_SUGGESTION_SCHEMA,
      },
    },
    required: ['partialTranslationZh', 'nextReplySuggestions'],
  };

  const historyTexts = (params.history || []).map((h) => h.text);
  const anchorTexts = [tutorDraft, lastUserText, ...historyTexts.slice(-4)];
  const promptParts = [
    historyStr ? `Recent chat (maintain full logical continuity):\n${historyStr}` : '',
    lastUserText ? `Learner just said: "${lastUserText}"` : '',
    tutorDraft ? `Friend is saying RIGHT NOW (${langInfo.nameEn}): "${tutorDraft}"` : '',
    tutorDraft
      ? `ANSWER TARGET (CRITICAL): Card 1 MUST directly answer the friend's current line above. Key words from that line: ${anchorKeywordsForPrompt(tutorDraft, params.targetLang)}. Every card must reuse at least one key word or clearly react to its specific content. Sentences that could fit any conversation are FORBIDDEN.`
      : '',
    prevSugStr ? `DO_NOT_REPEAT: ${prevSugStr}` : '',
  ].filter(Boolean);

  // 软截止竞速（2026-12-02 定版：AI 回答之前，下一句一定要先出来）：
  // LLM 在软截止内回来就用 AI 贴合句；超过软截止先返回内置精选句让学员立刻有句可说，
  // LLM 继续在后台跑完并写入缓存，前端并行调用回来后无感替换。
  // 2026-12-03：即时通道已保证毫秒级先上屏，fast-next 软截止放宽到 2500ms，
  // 让更多轮次能等到真 AI 句（免费端点 1200ms 内基本回不来，探针实证）。
  const SOFT_DEADLINE_MS = 2500;
  const llmPromise = (async (): Promise<any> => {
    try {
      const first = await generateStructuredJson<any>({
        systemInstruction,
        prompt: promptParts.join('\n'),
        responseSchema: schema,
        maxTokens: 720,
        timeoutMs: 20_000,
        hedgeAfterMs: 1000,
        fastestFirst: true,
      });
      // 贴合度校验门（2026-12-03）：整批跑题带硬指令重生成一次（仍在软截止竞速内，
      // 超时则后台写缓存供下一轮命中）。语音修复：只靠历史旧话题词过关、
      // 与陪练最新句无强贴合的批次同样重生成。
      const normalized = normalizeNextSuggestions(first?.nextReplySuggestions, params.targetLang);
      const rel = filterRelevantSuggestions(normalized, anchorTexts, params.targetLang);
      if (batchNeedsRetry(normalized, rel, [tutorDraft, lastUserText], params.targetLang)) {
        try {
          const retry = await generateStructuredJson<any>({
            systemInstruction,
            prompt: `${promptParts.join('\n')}\nRETRY (CRITICAL): Your previous suggestions did NOT answer the friend's current line: "${tutorDraft}". Every card MUST directly answer or react to THAT exact line and reuse its key words (${anchorKeywordsForPrompt(tutorDraft, params.targetLang)}). Generic sentences are FORBIDDEN.`,
            responseSchema: schema,
            maxTokens: 720,
            timeoutMs: 20_000,
            hedgeAfterMs: 1000,
            fastestFirst: true,
          });
          const retryNormalized = normalizeNextSuggestions(retry?.nextReplySuggestions, params.targetLang);
          const retryRel = filterRelevantSuggestions(retryNormalized, anchorTexts, params.targetLang);
          if (retryRel.kept.length > rel.kept.length) {
            // 符号修复后返回（后台写缓存的也是全符号贴合句）
            const repairedRetry = await repairArabicSuggestionVocalization(retryRel.kept, params.targetLang);
            return { ...retry, nextReplySuggestions: repairedRetry };
          }
        } catch {
          // 重试失败：回第一批，buildResult 会剔跑题句再兜底补齐
        }
      }
      const repairedFirst = await repairArabicSuggestionVocalization(rel.kept, params.targetLang);
      return { ...first, nextReplySuggestions: repairedFirst };
    } catch {
      // 免费端点全忙：内置精选句立即兜底，学员永远有下一句可说（2026-12-01 定版）
      return null;
    }
  })();

  const buildResult = (out: any) => ({
    partialTranslationZh: String(out?.partialTranslationZh || '').trim(),
    nextReplySuggestions: topUpNextSuggestions(
      filterRelevantSuggestions(
        normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang),
        anchorTexts,
        params.targetLang
      ).kept,
      params.targetLang,
      params.previousSuggestions,
      `${tutorDraft}|${lastUserText}`,
      anchorTexts
    ),
  });

  // 后台续跑：无论先返回哪一路，LLM 结果都写入缓存供下一轮/替换使用
  void llmPromise.then((out) => {
    // 只缓存真 AI 句：LLM 失败时的内置兜底绝不能写进缓存冒充 AI 结果
    // （2026-12-03 生产实证：兜底句入缓存后同草稿永远命中内置句，贴合句再也回不来）
    // 贴合门（2026-12-03）：跑题句剔除后不足 2 条也不缓存。
    if (!out) return;
    const kept = filterRelevantSuggestions(
      normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang),
      anchorTexts,
      params.targetLang
    ).kept;
    if (kept.length >= 2) {
      writeSuggestionCache(fastNextSuggestionCache, cacheKey, buildResult(out));
    }
  }).catch(() => {});

  const raced = await Promise.race([
    llmPromise.then((out) => ({ kind: 'llm' as const, out })),
    new Promise<{ kind: 'soft' }>((resolve) => setTimeout(() => resolve({ kind: 'soft' }), SOFT_DEADLINE_MS)),
  ]);

  if (raced.kind === 'llm') {
    const result = buildResult(raced.out);
    // LLM 没给出 ≥2 条真句时 result 基本是内置兜底：标 instant 让前端知道是占位句
    // （coach 贴合句回来必须替换），且绝不写缓存冒充 AI 结果（2026-12-03 修复）
    const llmOk =
      Boolean(raced.out) &&
      filterRelevantSuggestions(
        normalizeNextSuggestions(raced.out?.nextReplySuggestions, params.targetLang),
        anchorTexts,
        params.targetLang
      ).kept.length >= 2;
    if (llmOk) {
      writeSuggestionCache(fastNextSuggestionCache, cacheKey, result);
    }
    return { ...result, timingMs: Date.now() - startedAt, cacheHit: false, instant: !llmOk };
  }

  // 软截止先到：内置精选句先行（真句可说，阿语全符号），AI 句后台补缓存
  const instantResult = {
    partialTranslationZh: '',
    nextReplySuggestions: buildBuiltinNextSuggestions(
      params.targetLang,
      params.previousSuggestions,
      `${tutorDraft}|${lastUserText}`,
      anchorTexts
    ),
  };
  return { ...instantResult, timingMs: Date.now() - startedAt, cacheHit: false, instant: true };
}

/**
 * 即时下一句（2026-12-02 定版）：零 LLM 调用，毫秒级返回。
 * 优先命中 fast-next 缓存（上一轮 AI 生成的贴合句），未命中返回内置精选句。
 * 前端在用户一开口/一发送时先调它上屏，再并行调 fast-next 用 AI 句无感替换，
 * 保证「AI 回答之前，下一句先出来」。
 */
export function draftInstantNextSuggestions(params: {
  tutorDraftText?: string;
  lastUserText?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  targetLang?: string;
  level?: StudyLevel;
}): {
  partialTranslationZh: string;
  nextReplySuggestions: WorldNextReplySuggestion[];
  timingMs: number;
  cacheHit: boolean;
  instant: true;
} {
  const startedAt = Date.now();
  const tutorDraft = String(params.tutorDraftText || '').trim();
  const lastUserText = String(params.lastUserText || '').trim();
  const level = params.level || 'beginner';
  // 与 fast-next 同口径的缓存键（含最近 2 轮历史），保证即时通道能命中
  // fast-next 后台写好的贴合句缓存。
  const cacheKey = suggestionCacheKey([
    params.targetLang,
    level,
    tutorDraft,
    lastUserText,
    ...(params.history || []).slice(-2).map((h) => h.text),
  ]);
  const cached = readSuggestionCache(fastNextSuggestionCache, cacheKey);
  if (cached) {
    const fresh = filterFreshSuggestions(cached.nextReplySuggestions, params.previousSuggestions);
    if (fresh) {
      return {
        partialTranslationZh: cached.partialTranslationZh,
        nextReplySuggestions: fresh,
        timingMs: Date.now() - startedAt,
        cacheHit: true,
        instant: true,
      };
    }
  }
  return {
    partialTranslationZh: '',
    nextReplySuggestions: buildBuiltinNextSuggestions(
      params.targetLang,
      params.previousSuggestions,
      `${tutorDraft}|${lastUserText}`,
      // 语音修复：即时兜底的话题识别带上最近历史——半句草稿常无话题词，
      // 只看草稿+上一句会掉回通用池或误判旧话题。
      [tutorDraft, lastUserText, ...(params.history || []).slice(-2).map((h) => h.text)]
    ),
    timingMs: Date.now() - startedAt,
    cacheHit: false,
    instant: true,
  };
}

/**
 * Given what the AI language partner just said aloud in any world language,
 * produces vocalized script + romanization + natural Chinese translation +
 * 3 BRAND-NEW, context-aware "What you can say next" (下一句你可以这样说) prompts
 * that specifically answer the latest turn and NEVER repeat previous suggestions.
 */
export async function coachWorldTutorUtterance(params: {
  tutorText: string;
  lastUserText?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  targetLang?: string;
  scenario?: string;
  level?: StudyLevel;
}): Promise<WorldTutorCoachResult> {
  const startedAt = Date.now();
  const tutorText = String(params.tutorText || '').trim();
  const langInfo = getWorldLangLabel(params.targetLang);
  const level = params.level || 'beginner';
  const scenario = params.scenario || '日常轻松聊天';

  // 语音修复：缓存键带最近 2 轮历史，防同陪练句跨上下文串话（见 fast-next 注释）
  const cacheKey = suggestionCacheKey([
    params.targetLang,
    level,
    tutorText,
    params.lastUserText,
    ...(params.history || []).slice(-2).map((h) => h.text),
  ]);
  const cached = readSuggestionCache(coachSuggestionCache, cacheKey);
  if (cached) {
    const fresh = filterFreshSuggestions(cached.nextReplySuggestions, params.previousSuggestions);
    if (fresh) {
      return { ...cached, nextReplySuggestions: fresh, timingMs: Date.now() - startedAt, cacheHit: true };
    }
  }

  const historyStr = (params.history || [])
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'Learner' : 'Partner'}: ${h.text}`)
    .join('\n');
  const prevSugStr = (params.previousSuggestions || []).filter(Boolean).slice(-12).join(' | ');

  const systemInstruction = `You are a warm, attentive, genuinely human ${langInfo.nameEn} (${langInfo.nameZh}) conversation coach teaching a Chinese friend what to say NEXT in an ongoing live voice call (scenario: ${scenario}, level: ${level}).\nLEVEL ADAPTATION (MANDATORY): beginner = short, high-frequency words and one simple clause; intermediate = natural connected sentences with one useful detail and common tense variation; advanced = precise, nuanced phrasing with richer connectors and natural idiom. Keep all three cards at the learner's selected level.\nCONTEXT AND NOVELTY: answer the partner's latest line first, preserve facts from recent dialogue, and never recycle a sentence in DO_NOT_REPEAT.
Given the full recent dialogue and what the ${langInfo.nameEn} partner JUST said aloud:
1. vocalizedText: the partner's exact sentence (full harakat vowel marks for Arabic; clean native script for other languages).
2. romanization: clear phonetic/romanized guide for the partner's sentence.
3. translationZh: warm, natural, genuinely human spoken Chinese translation (like a real friend's tone—never stiff translationese).
4. nextReplySuggestions: EXACTLY 3 BRAND-NEW, logically anchored, emotionally natural replies the learner can say NEXT to directly answer or build on what the partner JUST said:
   - Card 1 (toneTagZh: "直接回答"): directly answers the partner's exact latest question or remark.
   - Card 2 (toneTagZh: "补充细节"): adds a specific, personal detail that stays 100% logically consistent with earlier turns.
   - Card 3 (toneTagZh: "顺势反问"): warmly responds and asks a natural, curious question back to keep the chat flowing.
   - CRITICAL: NEVER contradict facts the learner already stated earlier, NEVER repeat generic opening greetings once past turn 1, and NEVER repeat anything from DO_NOT_REPEAT!
   - TOPIC ANCHOR (CRITICAL): Every card must pick up the SPECIFIC topic, words or question of the partner's latest line and the learner's last line. If the partner asked a question, Card 1 answers THAT exact question. If the learner asked the partner to repeat, slow down or explain, the cards continue from that request. Generic small-talk that could fit any conversation is FORBIDDEN whenever dialogue history exists.
   - Each suggestion has: targetText, vocalizedText (full harakat for Arabic), romanization, translationZh, toneTagZh.
5. Plain text only, zero Markdown or emojis.
6. STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic （现代标准阿拉伯语 / فصحى） with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space with correct word boundaries. targetText = clean standard script WITHOUT vowel marks; vocalizedText = the same sentence WITH full harakat vowel marks (Arabic) to guide pronunciation. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      vocalizedText: { type: Type.STRING },
      romanization: { type: Type.STRING },
      translationZh: { type: Type.STRING },
      nextReplySuggestions: {
        type: Type.ARRAY,
        items: NEXT_SUGGESTION_SCHEMA,
      },
    },
    required: ['vocalizedText', 'romanization', 'translationZh', 'nextReplySuggestions'],
  };

  const historyTexts = (params.history || []).map((h) => h.text);
  const promptParts = [
    historyStr ? `Recent dialogue (keep full logical continuity):\n${historyStr}` : '',
    params.lastUserText ? `Learner's previous message: "${params.lastUserText}"` : '',
    `Partner JUST said in ${langInfo.nameEn}: "${tutorText}"`,
    `ANSWER TARGET (CRITICAL): Card 1 MUST directly answer the partner's latest line above. Key words from that line: ${anchorKeywordsForPrompt(tutorText, params.targetLang)}. Every card must reuse at least one key word or clearly react to its specific content. Sentences that could fit any conversation are FORBIDDEN.`,
    prevSugStr ? `DO_NOT_REPEAT these old suggestions: ${prevSugStr}` : '',
  ].filter(Boolean);

  let out: any = null;
  try {
    out = await generateStructuredJson<any>({
      systemInstruction,
      prompt: promptParts.join('\n\n'),
      responseSchema: schema,
      maxTokens: 900,
      timeoutMs: 22_000,
      hedgeAfterMs: 1500,
      fastestFirst: true,
    });
  } catch {
    // 免费端点全忙：内置精选句兜底，原文照常展示（2026-12-01 定版）
    out = null;
  }

  // 贴合度校验门（2026-12-03）：生成句与陪练最新句零关键词重叠 = 跑题，剔除；
  // 整批跑题带硬指令重生成一次；再不行用贴合部分 + 话题兜底补齐。
  const anchorTexts = [tutorText, params.lastUserText || '', ...historyTexts.slice(-4)];
  let normalized = normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang);
  let relevance = filterRelevantSuggestions(normalized, anchorTexts, params.targetLang);
  // 语音修复：与陪练最新句无强贴合（只靠历史词过关）的批次同样重生成一次
  if (out && batchNeedsRetry(normalized, relevance, [tutorText, params.lastUserText || ''], params.targetLang)) {
    try {
      const retryOut = await generateStructuredJson<any>({
        systemInstruction,
        prompt: `${promptParts.join('\n\n')}\n\nRETRY (CRITICAL): Your previous suggestions did NOT answer the partner's latest line: "${tutorText}". Every card MUST directly answer or react to THAT exact line and reuse its key words (${anchorKeywordsForPrompt(tutorText, params.targetLang)}). Generic sentences are FORBIDDEN.`,
        responseSchema: schema,
        maxTokens: 900,
        timeoutMs: 22_000,
        hedgeAfterMs: 1500,
        fastestFirst: true,
      });
      const retryNormalized = normalizeNextSuggestions(retryOut?.nextReplySuggestions, params.targetLang);
      const retryRelevance = filterRelevantSuggestions(retryNormalized, anchorTexts, params.targetLang);
      if (retryRelevance.kept.length > relevance.kept.length) {
        out = retryOut;
        normalized = retryNormalized;
        relevance = retryRelevance;
      }
    } catch {
      // 重试失败：用第一批的贴合部分 + 话题兜底
    }
  }
  const llmKeptCount = relevance.kept.length;
  // 符号修复后再补齐/入缓存：缓存里存的也是全符号贴合句
  const repairedKept = await repairArabicSuggestionVocalization(relevance.kept, params.targetLang);
  const nextReplySuggestions = topUpNextSuggestions(
    repairedKept,
    params.targetLang,
    params.previousSuggestions,
    `${tutorText}|${params.lastUserText || ''}`,
    anchorTexts
  );

  const result: WorldTutorCoachResult = {
    vocalizedText: String(out?.vocalizedText || tutorText).trim(),
    romanization: String(out?.romanization || '').trim(),
    translationZh: String(out?.translationZh || '').trim(),
    nextReplySuggestions,
  };
  // 只缓存真 AI 句：LLM 失败/跑题时的内置兜底绝不能写进缓存冒充 AI 结果
  // （2026-12-03 生产实证：兜底入缓存后同陪练句永远命中通用句，贴合句再也回不来）
  if (llmKeptCount >= 2) {
    writeSuggestionCache(coachSuggestionCache, cacheKey, result);
  }
  return { ...result, timingMs: Date.now() - startedAt, cacheHit: false };
}

/**
 * Gently analyzes what the learner just said aloud in any world language AND
 * immediately teaches 3 fresh, context-aware next sentences in the SAME single
 * model call (halving API quota consumption while guaranteeing instant updates
 * after EVERY sentence the learner speaks!).
 */
export async function analyzeWorldLiveUtterance(params: {
  userText: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  targetLang?: string;
  scenario?: string;
  level?: StudyLevel;
}): Promise<ArabicLiveCorrectionResult> {
  const userText = String(params.userText || '').trim();
  const langInfo = getWorldLangLabel(params.targetLang);
  const level = params.level || 'intermediate';
  const scenario = params.scenario || '日常轻松聊天';
  const historyStr = (params.history || [])
    .slice(-10)
    .map((h) => `${h.role === 'user' ? 'Learner' : 'Partner'}: ${h.text}`)
    .join('\n');
  const prevSugStr = (params.previousSuggestions || []).filter(Boolean).slice(-12).join(' | ');

  const systemInstruction = `You are a genuinely warm, caring, real-human ${langInfo.nameEn} (${langInfo.nameZh}) friend-coach reviewing what a Chinese learner JUST said in a live voice chat (scenario: ${scenario}, level: ${level}).
Rules:
0. HEARING TOLERANCE (CRITICAL): The learner's sentence comes from speech recognition and may contain homophone errors, mis-heard syllables, or accent garbling. Infer their true intended meaning from Recent dialogue first. Do NOT flag recognition garbling as the learner's mistake (hasError stays false for pure ASR slips — just give the natural intended sentence in correctedAr). Only flag REAL language slips (grammar, gender, conjugation, word choice). Never quote their garbled word back at them.
1. ALWAYS celebrate and encourage them sincerely in praiseZh (ONE short heartfelt Chinese sentence, ≤24 chars, specifically acknowledging what they actually meant or did well—NEVER repetitive canned praise!).
2. If the learner had ANY grammar, gender, conjugation, word-choice, or pronunciation slip: set hasError=true, provide the natural native version in correctedAr, full vocalized form (with harakat for Arabic) in correctedWithHarakat, clear romanization, natural meaningZh, and a super-gentle, warm friend-like gentleTipZh (ONE short sentence, ≤24 Chinese chars).
3. If the learner's sentence is already natural (or they spoke Chinese asking how to express something): set hasError=false, put the natural ${langInfo.nameEn} form in correctedAr / correctedWithHarakat / romanization / meaningZh, and write a warm, reassuring gentleTipZh.
4. ALSO provide nextReplySuggestions: EXACTLY 3 BRAND-NEW, logically continuous ${langInfo.nameEn} follow-up sentences the learner can say NEXT to naturally extend the exact topic they JUST brought up!
   - CRITICAL: Keep full logical consistency with Recent dialogue—build forward on the learner's exact meaning ("顺着往下聊", "分享细节", "反问对方").
   - ANSWER TARGET (CRITICAL): Every card must reuse at least one key word from what the learner JUST said or clearly react to its specific content. Sentences that could fit any conversation are FORBIDDEN.
   - CRITICAL: NEVER repeat any sentence in DO_NOT_REPEAT and NEVER fall back to generic opening greetings!
   - Each suggestion must have: targetText, vocalizedText (full harakat for Arabic), romanization, translationZh, and short toneTagZh.
5. Plain text only, zero Markdown or emojis.
6. STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic （现代标准阿拉伯语 / فصحى） with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space with correct word boundaries. targetText / correctedAr = clean standard script WITHOUT vowel marks; vocalizedText / correctedWithHarakat = the same sentence WITH full harakat vowel marks (Arabic) to guide pronunciation. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      hasError: { type: Type.BOOLEAN },
      correctedAr: { type: Type.STRING },
      correctedWithHarakat: { type: Type.STRING },
      romanization: { type: Type.STRING },
      meaningZh: { type: Type.STRING },
      gentleTipZh: { type: Type.STRING },
      praiseZh: { type: Type.STRING },
      nextReplySuggestions: {
        type: Type.ARRAY,
        items: NEXT_SUGGESTION_SCHEMA,
      },
    },
    required: [
      'hasError',
      'correctedAr',
      'correctedWithHarakat',
      'romanization',
      'meaningZh',
      'gentleTipZh',
      'praiseZh',
      'nextReplySuggestions',
    ],
  };

  const promptParts = [
    historyStr ? `Recent dialogue (keep full logical continuity):\n${historyStr}` : '',
    `Learner JUST said (${langInfo.nameEn}): "${userText}"`,
    prevSugStr ? `DO_NOT_REPEAT these old suggestions: ${prevSugStr}` : '',
  ].filter(Boolean);

  let out: any = null;
  try {
    out = await generateStructuredJson<any>({
      systemInstruction,
      prompt: promptParts.join('\n\n'),
      responseSchema: schema,
      maxTokens: 950,
      timeoutMs: 22_000,
      hedgeAfterMs: 1500,
      fastestFirst: true,
    });
  } catch {
    // 免费端点全忙：温柔鼓励 + 内置精选句兜底，绝不把报错给学员（2026-12-01 定版）
    out = null;
  }

  return {
    hasError: Boolean(out?.hasError),
    userSaid: userText,
    correctedAr: String(out?.correctedAr || userText).trim(),
    correctedWithHarakat: String(out?.correctedWithHarakat || out?.correctedAr || userText).trim(),
    romanization: String(out?.romanization || '').trim(),
    meaningZh: String(out?.meaningZh || '').trim(),
    gentleTipZh: String(out?.gentleTipZh || '').trim(),
    praiseZh: String(out?.praiseZh || '说得太棒啦！这句话接得又自然又温柔，继续大胆说下去哦。').trim(),
    nextReplySuggestions: topUpNextSuggestions(
      filterRelevantSuggestions(normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang), [
        userText,
        ...(params.history || []).map((h) => h.text).slice(-4),
      ], params.targetLang).kept,
      params.targetLang,
      params.previousSuggestions,
      userText,
      [userText, ...(params.history || []).map((h) => h.text).slice(-4)]
    ),
  };
}

export async function analyzeArabicLiveUtterance(params: {
  userText: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  scenario?: string;
  level?: StudyLevel;
}): Promise<ArabicLiveCorrectionResult> {
  return analyzeWorldLiveUtterance({ ...params, targetLang: 'ar' });
}

export interface ArabicLiveFallbackTurnResult {
  replyAr: string;
  replyWithHarakat: string;
  replyRomanization: string;
  replyZh: string;
  correction: ArabicLiveCorrectionResult;
  nextReplySuggestions: WorldNextReplySuggestion[];
}

/**
 * Turn-based lifelike gentle World Language voice companion (used seamlessly when
 * full-duplex WebSocket is offline or when learner taps/types a sentence).
 * Returns natural spoken target-language reply + vocalization + romanization +
 * Chinese translation + warm encouragement/correction + 3 fresh contextual next-sentence prompts!
 */
export async function runWorldLiveFallbackTurn(params: {
  userText: string;
  targetLang?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  scenario?: string;
  level?: StudyLevel;
}): Promise<ArabicLiveFallbackTurnResult> {
  const userText = String(params.userText || '').trim();
  const langInfo = getWorldLangLabel(params.targetLang);
  const level = params.level || 'beginner';
  const scenario = params.scenario || '日常轻松聊天';
  const historyStr = (params.history || [])
    .slice(-10)
    .map((h) => `${h.role === 'user' ? 'Learner' : 'Friend'}: ${h.text}`)
    .join('\n');
  const prevSugStr = (params.previousSuggestions || []).filter(Boolean).slice(-12).join(' | ');

  const systemInstruction = `You are a REAL, deeply warm, emotionally alive native ${langInfo.nameEn} (${langInfo.nameZh}) close friend chatting face-to-face with a Chinese learner (scenario: "${scenario}", level: ${level}).
STANDARD SCRIPT RULES (CRITICAL): Write the target language in its standard, textbook-correct form exactly as a native writer would — for Arabic use Modern Standard Arabic (فصحى) with correct spelling and grammar. NEVER glue separate words together; every word must be separated by a space. Use ONE consistent romanization system everywhere: all lowercase, long vowels with macrons (ā ī ū), ʿ for ع and ʾ for ء, hyphens only for attached prefixes (al-, bi-, li-, sa-), words separated by single spaces. PRONUNCIATION HONESTY: you only receive transcribed text, never the learner's audio — never claim a pronunciation error; at most suggest listening to the model audio and repeating.
Rules:
0. HEARING TOLERANCE & DYNAMIC DIFFICULTY (CRITICAL):
   - The learner's sentence comes from speech recognition: it may contain homophone errors, mis-heard syllables, dropped words, or accent garbling. First infer what they truly meant from Recent dialogue and context, and reply to that intended meaning. NEVER treat a recognition garble as the learner's language mistake, NEVER repeat their garbled word back, and NEVER do mechanical word-by-word Q&A. Only when a whole sentence is truly unintelligible may you gently confirm with one short warm question.
   - Correction is only for REAL language slips (grammar, gender, conjugation, word choice): model the natural form warmly in the correction fields, never lecture.
   - Adapt difficulty to the learner's live performance in Recent dialogue: short/hesitant/error-prone answers → simpler everyday words, shorter sentences, easier follow-up questions (offer either/or choices); fluent confident answers → richer, more idiomatic phrasing and deeper topics. The preset level is only the starting point.
1. STRICT LOGICAL COHERENCE & HUMAN MEMORY (HIGHEST PRIORITY):
   - Read Recent dialogue carefully. Remember EVERY fact, preference, name, drink/food order, or plan the learner already shared.
   - NEVER re-ask a question already answered in Recent dialogue, NEVER reset to a fresh greeting mid-conversation, and NEVER abruptly jump to an unrelated topic!
   - Follow the 2-Beat Human Flow in replyAr (1–2 SHORT everyday ${langInfo.nameEn} sentences, under ~20 words total — HARD LIMIT, never a long monologue, never teach or explain inside the spoken reply):
     Beat 1: React with genuine emotion and warmth directly to the SPECIFIC detail or feeling the learner JUST shared—make them feel truly heard by a real friend!
     Beat 2: Smoothly move that exact thread forward with 1 natural, easy-to-answer follow-up question.
2. Provide:
   - replyAr: your natural spoken ${langInfo.nameEn} reply
   - replyWithHarakat: vocalized form (full harakat for Arabic; clean native script for other languages)
   - replyRomanization: clear easy-to-read pronunciation/romanization guide
   - replyZh: warm, genuine, natural spoken Chinese translation of your reply (never stiff translationese)
3. Review the learner's sentence with true human care:
   - ALWAYS write sincere, heartfelt encouragement in praiseZh (ONE short sentence, ≤24 Chinese chars) specifically referencing what they just said (never repetitive canned praise!).
   - If the learner made ANY grammar, gender, conjugation, or phrasing slip, set hasError=true, provide correctedAr, correctedWithHarakat, correctionRomanization, meaningZh, and a super-gentle warm friend-like gentleTipZh (ONE short sentence, ≤24 Chinese chars).
4. Provide nextReplySuggestions: EXACTLY 3 BRAND-NEW, logically anchored, distinct replies the learner can say NEXT to DIRECTLY answer YOUR NEW QUESTION in replyAr:
   - Card 1 (toneTagZh: "直接回答"): crisp direct answer to your new question.
   - Card 2 (toneTagZh: "展开聊聊"): shares a vivid personal detail consistent with earlier turns.
   - Card 3 (toneTagZh: "顺势反问"): warmly responds and asks you a natural question back.
   - CRITICAL: NEVER repeat anything in DO_NOT_REPEAT, NEVER contradict earlier turns, and NEVER output opening greetings once the chat is underway!
   - ANSWER TARGET (CRITICAL): Every card must reuse at least one key word from YOUR new question in replyAr or clearly react to its specific content. Sentences that could fit any conversation are FORBIDDEN.
   - Each suggestion has: targetText, vocalizedText (full harakat for Arabic), romanization, translationZh, toneTagZh.
5. Keep every field crisp and concise for ultra-fast streaming speed. Plain text only, zero Markdown or emojis.
6. VARIETY (CRITICAL): Vary your sentence openings, reactions and question shapes every turn. NEVER reuse the same opening words, praise formula or question pattern as your previous replies in Recent dialogue, and never recycle a suggestion sentence shape from DO_NOT_REPEAT with only one word changed. Each turn must sound freshly spoken, not templated.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      replyAr: { type: Type.STRING },
      replyWithHarakat: { type: Type.STRING },
      replyRomanization: { type: Type.STRING },
      replyZh: { type: Type.STRING },
      hasError: { type: Type.BOOLEAN },
      correctedAr: { type: Type.STRING },
      correctedWithHarakat: { type: Type.STRING },
      correctionRomanization: { type: Type.STRING },
      meaningZh: { type: Type.STRING },
      gentleTipZh: { type: Type.STRING },
      praiseZh: { type: Type.STRING },
      nextReplySuggestions: {
        type: Type.ARRAY,
        items: NEXT_SUGGESTION_SCHEMA,
      },
    },
    required: [
      'replyAr',
      'replyWithHarakat',
      'replyRomanization',
      'replyZh',
      'hasError',
      'correctedAr',
      'correctedWithHarakat',
      'correctionRomanization',
      'meaningZh',
      'gentleTipZh',
      'praiseZh',
      'nextReplySuggestions',
    ],
  };

  const promptParts = [
    historyStr ? `Recent dialogue (remember every detail & never repeat answered questions):\n${historyStr}` : '',
    `Learner JUST said (${langInfo.nameEn}): "${userText}"`,
    prevSugStr ? `DO_NOT_REPEAT these old suggestions: ${prevSugStr}` : '',
  ].filter(Boolean);

  let out: any = null;
  try {
    // 整轮总时限（2026-12-08 阿语口语升级）：单次尝试 24 秒、串行候选链会叠加，
    // 整轮硬卡 20 秒，超时立刻走轮换兜底接话，不让学员干等到 Cloudflare 断开。
    out = await withTimeout(
      generateStructuredJson<any>({
        systemInstruction,
        prompt: promptParts.join('\n\n'),
        responseSchema: schema,
        maxTokens: 1200,
        timeoutMs: 24_000,
        hedgeAfterMs: 1500,
        fastestFirst: true,
      }),
      20_000
    );
  } catch {
    // 免费端点全忙：伙伴用内置暖句接话 + 内置精选句，绝不冷场报错（2026-12-01 定版）
    out = null;
  }

  const builtinReply = buildBuiltinTurnReply(
    params.targetLang,
    (params.history || []).filter((h) => h.role === 'user').length,
    ''
  );
  // 建议句要回答的是伙伴 replyAr 里的新问题：先取 replyAr 原文作贴合锚点，
  // 跑题的生成句剔除后按话题兜底补齐（2026-12-03 贴合门）。
  const replyArRaw = String(out?.replyAr || builtinReply.replyAr).trim();
  const fallbackAnchorTexts = [
    replyArRaw,
    userText,
    ...(params.history || []).map((h) => h.text).slice(-4),
  ];
  const fallbackRepairedKept = await repairArabicSuggestionVocalization(
    filterRelevantSuggestions(
      normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang),
      fallbackAnchorTexts,
      params.targetLang
    ).kept,
    params.targetLang
  );
  const nextReplySuggestions = topUpNextSuggestions(
    fallbackRepairedKept,
    params.targetLang,
    // 去重范围扩到最近对话原句：建议句不得复读学员/伙伴刚说过的话（2026-12-08）
    [
      ...(params.previousSuggestions || []),
      ...(params.history || []).map((h) => h.text).slice(-6),
      userText,
      replyArRaw,
    ],
    userText,
    fallbackAnchorTexts
  );

  // 阿语质量门（2026-12-03）：伙伴回复必须词间有空格、带符号版全符号。
  // 不过关先修复重写，修不好降级内置暖句，绝不让粘连无符号文本上屏。
  let replyAr = String(out?.replyAr || builtinReply.replyAr).trim();
  let replyWithHarakat = String(out?.replyWithHarakat || out?.replyAr || builtinReply.replyWithHarakat).trim();
  let replyDowngraded = !out?.replyAr;
  if (
    getWorldLangLabel(params.targetLang).code === 'ar' &&
    (!ARABIC_LETTER_CHARS.test(replyAr) || !arabicPlainOk(replyAr) || !arabicVocalizedOk(replyWithHarakat))
  ) {
    // 模型偶发整句英文冒充阿语回复（2026-12-08 生产探针实证）：无阿语字母直接降级，
    // 不送修复（修复只处理阿语粘连/符号），且罗马音/中文与降级句保持一致。
    const repaired = ARABIC_LETTER_CHARS.test(replyAr) ? await repairArabicSentence(replyAr) : null;
    if (repaired) {
      replyAr = repaired.plain;
      replyWithHarakat = repaired.vocalized;
    } else {
      replyAr = builtinReply.replyAr;
      replyWithHarakat = builtinReply.replyWithHarakat;
      replyDowngraded = true;
    }
  }

  return {
    replyAr,
    replyWithHarakat,
    replyRomanization: replyDowngraded
      ? builtinReply.replyRomanization
      : String(out?.replyRomanization || builtinReply.replyRomanization).trim(),
    replyZh: replyDowngraded
      ? builtinReply.replyZh
      : String(out?.replyZh || builtinReply.replyZh).trim(),
    correction: {
      hasError: Boolean(out?.hasError),
      userSaid: userText,
      correctedAr: String(out?.correctedAr || userText).trim(),
      correctedWithHarakat: String(out?.correctedWithHarakat || out?.correctedAr || userText).trim(),
      romanization: String(out?.correctionRomanization || '').trim(),
      meaningZh: String(out?.meaningZh || '').trim(),
      gentleTipZh: String(out?.gentleTipZh || '').trim(),
      praiseZh: String(out?.praiseZh || '说得太棒啦！语气特别自然，继续加油哦。').trim(),
      nextReplySuggestions,
    },
    nextReplySuggestions,
  };
}

export async function runArabicLiveFallbackTurn(params: {
  userText: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  scenario?: string;
  level?: StudyLevel;
}): Promise<ArabicLiveFallbackTurnResult> {
  return runWorldLiveFallbackTurn({ ...params, targetLang: 'ar' });
}

export interface StreamedWorldTurnEnrichment {
  vocalizedText: string;
  romanization: string;
  translationZh: string;
  correction: ArabicLiveCorrectionResult;
  nextReplySuggestions: WorldNextReplySuggestion[];
}

/**
 * Single ultra-fast structured enrichment call run IN PARALLEL while the
 * streamed 24kHz PCM voice reply is already playing to the learner.
 * Produces vocalized script + romanization + warm Chinese translation for the
 * friend's reply, gentle correction/praise for what the learner just said,
 * AND 3 brand-new logically coherent "下一句你可以这样说" suggestions in ONE call.
 */
export async function enrichStreamedWorldTurn(params: {
  userText: string;
  assistantReplyText: string;
  targetLang?: string;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  previousSuggestions?: string[];
  scenario?: string;
  level?: StudyLevel;
}): Promise<StreamedWorldTurnEnrichment> {
  const userText = String(params.userText || '').trim();
  const assistantReplyText = String(params.assistantReplyText || '').trim();
  const langInfo = getWorldLangLabel(params.targetLang);
  const level = params.level || 'beginner';
  const scenario = params.scenario || '日常轻松聊天';
  const historyStr = (params.history || [])
    .slice(-10)
    .map((h) => `${h.role === 'user' ? 'Learner' : 'Friend'}: ${h.text}`)
    .join('\n');
  const prevSugStr = (params.previousSuggestions || []).filter(Boolean).slice(-12).join(' | ');

  const systemInstruction = `You are a warm, genuinely human ${langInfo.nameEn} (${langInfo.nameZh}) friend-coach enriching an ongoing live voice call (scenario: "${scenario}", level: ${level}).
The learner just spoke, and their ${langInfo.nameEn} friend JUST replied aloud. Produce crisp, heartfelt structured study support:
1. vocalizedText: the friend's exact reply (full Arabic harakat vowel marks if Arabic; clean native script otherwise).
2. romanization: clear pronunciation/romanization guide for the friend's reply.
3. translationZh: warm, natural spoken Chinese translation of the friend's reply (never stiff translationese).
4. Review the learner's utterance sincerely:
   - HEARING TOLERANCE: the learner's words come from speech recognition and may contain homophone slips or accent garbling — infer their true intended meaning from Recent dialogue. Never count recognition garbling as their error and never quote a garbled word back.
   - STANDARD SCRIPT RULES (CRITICAL for Arabic and other RTL scripts): Write correctedAr in the standard written form (for Arabic: Modern Standard Arabic, standard orthography, correct word spacing — NEVER join words together). Romanization must be ONE consistent style: lowercase with long-vowel macrons (ā ī ū) and standard consonant marks, matching the same words every time.
   - PRONUNCIATION HONESTY: You only received transcribed TEXT, not the learner's actual audio. NEVER judge or score their pronunciation and never invent pronunciation errors; at most suggest listening to the model audio and repeating.
   - praiseZh: ONE short heartfelt Chinese encouragement (≤24 chars) praising what the learner actually communicated (never generic canned praise).
   - hasError: true only if there was a REAL grammar, gender, conjugation, or phrasing slip; provide natural correctedAr, correctedWithHarakat, correctionRomanization, meaningZh, and a gentle friend-like gentleTipZh (ONE short sentence, ≤24 Chinese chars).
5. nextReplySuggestions: EXACTLY 3 BRAND-NEW, logically continuous replies the learner can say NEXT to directly answer the friend's reply:
   - Card 1 (toneTagZh: "直接回答"): crisp direct answer to the friend's new question/remark.
   - Card 2 (toneTagZh: "展开聊聊"): shares a vivid personal detail consistent with earlier turns.
   - Card 3 (toneTagZh: "顺势反问"): warmly reacts and asks a natural follow-up question back.
   - CRITICAL: NEVER contradict facts from Recent dialogue, NEVER repeat anything in DO_NOT_REPEAT, and NEVER output generic opening greetings!
   - ANSWER TARGET (CRITICAL): Every card must reuse at least one key word from the friend's reply above or clearly react to its specific content. Sentences that could fit any conversation are FORBIDDEN.
   - Arabic MUST include full harakat in vocalizedText. Plain text only, zero Markdown or emojis.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      vocalizedText: { type: Type.STRING },
      romanization: { type: Type.STRING },
      translationZh: { type: Type.STRING },
      hasError: { type: Type.BOOLEAN },
      correctedAr: { type: Type.STRING },
      correctedWithHarakat: { type: Type.STRING },
      correctionRomanization: { type: Type.STRING },
      meaningZh: { type: Type.STRING },
      gentleTipZh: { type: Type.STRING },
      praiseZh: { type: Type.STRING },
      nextReplySuggestions: {
        type: Type.ARRAY,
        items: NEXT_SUGGESTION_SCHEMA,
      },
    },
    required: [
      'vocalizedText',
      'romanization',
      'translationZh',
      'hasError',
      'correctedAr',
      'correctedWithHarakat',
      'correctionRomanization',
      'meaningZh',
      'gentleTipZh',
      'praiseZh',
      'nextReplySuggestions',
    ],
  };

  const promptParts = [
    historyStr ? `Recent dialogue:\n${historyStr}` : '',
    `Learner just said: "${userText}"`,
    `Friend just replied aloud in ${langInfo.nameEn}: "${assistantReplyText}"`,
    prevSugStr ? `DO_NOT_REPEAT these old suggestions: ${prevSugStr}` : '',
  ].filter(Boolean);

  let out: any = null;
  const enrichStartedAt = Date.now();
  try {
    // 整轮总时限（2026-12-08）：首 call 硬卡 18 秒，串行候选链不再叠加拖长。
    out = await withTimeout(
      generateStructuredJson<any>({
        systemInstruction,
        prompt: promptParts.join('\n\n'),
        responseSchema: schema,
        maxTokens: 1100,
        timeoutMs: 18_000,
        hedgeAfterMs: 1500,
        fastestFirst: true,
      }),
      18_000
    );
  } catch {
    // 免费端点全忙：原文照常展示 + 内置精选句兜底（2026-12-01 定版）
    out = null;
  }

  const enrichAnchorTexts = [
    assistantReplyText,
    userText,
    ...(params.history || []).map((h) => h.text).slice(-4),
  ];
  // 语音修复：预测语音通道此前只有过滤+兜底、没有重生成——整批跑题时
  // 直接掉内置话题句。与 coach/fast-next 同口径：跑题或无主锚点强贴合时
  // 带硬指令重生成一次（enrich 在音频播放期后台跑，多一次调用不挡语音）。
  let enrichNormalized = normalizeNextSuggestions(out?.nextReplySuggestions, params.targetLang);
  let enrichRel = filterRelevantSuggestions(enrichNormalized, enrichAnchorTexts, params.targetLang);
  if (
    out &&
    Date.now() - enrichStartedAt < 12_000 &&
    batchNeedsRetry(enrichNormalized, enrichRel, [assistantReplyText, userText], params.targetLang)
  ) {
    try {
      const retryOut = await withTimeout(
        generateStructuredJson<any>({
          systemInstruction,
          prompt: `${promptParts.join('\n\n')}\n\nRETRY (CRITICAL): Your previous nextReplySuggestions did NOT answer the friend's reply: "${assistantReplyText}". Every card MUST directly answer or react to THAT exact reply and reuse its key words (${anchorKeywordsForPrompt(assistantReplyText, params.targetLang)}). Generic sentences are FORBIDDEN.`,
          responseSchema: schema,
          maxTokens: 1100,
          timeoutMs: 18_000,
          hedgeAfterMs: 1500,
          fastestFirst: true,
        }),
        10_000
      );
      if (!retryOut) throw new Error('enrich retry timed out');
      const retryNormalized = normalizeNextSuggestions(retryOut?.nextReplySuggestions, params.targetLang);
      const retryRel = filterRelevantSuggestions(retryNormalized, enrichAnchorTexts, params.targetLang);
      if (retryRel.kept.length > enrichRel.kept.length) {
        out = retryOut;
        enrichNormalized = retryNormalized;
        enrichRel = retryRel;
      }
    } catch {
      // 重试失败：用第一批的贴合部分 + 话题兜底
    }
  }
  const enrichRepairedKept = await repairArabicSuggestionVocalization(enrichRel.kept, params.targetLang);
  const nextReplySuggestions = topUpNextSuggestions(
    enrichRepairedKept,
    params.targetLang,
    [
      ...(params.previousSuggestions || []),
      ...(params.history || []).map((h) => h.text).slice(-6),
      userText,
      assistantReplyText,
    ],
    `${userText}|${assistantReplyText}`,
    enrichAnchorTexts
  );

  // 阿语质量门（2026-12-03）：语音转写常粘连无符号，带符号版不过关先修复重写；
  // 修不好保留原文（须与已播出的语音一致），但生成句一律已在上面过滤+补齐。
  let vocalizedText = String(out?.vocalizedText || assistantReplyText).trim();
  if (getWorldLangLabel(params.targetLang).code === 'ar' && vocalizedText && !arabicVocalizedOk(vocalizedText)) {
    const repaired = await repairArabicSentence(assistantReplyText || vocalizedText);
    if (repaired) vocalizedText = repaired.vocalized;
  }

  return {
    vocalizedText,
    romanization: String(out?.romanization || '').trim(),
    translationZh: String(out?.translationZh || '').trim(),
    correction: {
      hasError: Boolean(out?.hasError),
      userSaid: userText,
      correctedAr: String(out?.correctedAr || userText).trim(),
      correctedWithHarakat: String(out?.correctedWithHarakat || out?.correctedAr || userText).trim(),
      romanization: String(out?.correctionRomanization || '').trim(),
      meaningZh: String(out?.meaningZh || '').trim(),
      gentleTipZh: String(out?.gentleTipZh || '').trim(),
      praiseZh: String(out?.praiseZh || '说得真自然！这一句接得特别有温度，继续大胆聊下去哦。').trim(),
      nextReplySuggestions,
    },
    nextReplySuggestions,
  };
}

