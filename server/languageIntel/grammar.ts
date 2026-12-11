/**
 * ONE LANGUAGE INTELLIGENCE · 语法系统（grammar.ts）
 *
 * 结构化语法主题库（阿拉伯语专项 12 题 + 英语/中文通用组）、
 * 主题讲解（AI 个性化，失败降级静态主题内容并如实标 source='static'）、
 * 练习生成与本地判分（判分口径与 languageExam 一致：归一化精确匹配满分、
 * 近似答案半分），成绩写入 lang_grammar_progress。
 *
 * 阿拉伯语主题每题含 MSA 说明（msaNoteZh）与方言差异标注（dialectNote），
 * MSA 与方言严格区分，方言形式不得冒充 MSA。
 */
import { Type } from '@google/genai';
import { getLangMeta, normalizeStudyLang, type SupportedStudyLang } from '../languageCoach.ts';
import { getLanguageDb, nowIso } from './db.ts';
import { getOrCreateProfile, isGuestSubject, logError, logStudyEvent, updateSkillScores } from './profile.ts';
import { callLanguageAiJson, invalidInput, newId, type AiFail } from './aiJson.ts';
import { normalizeDictationText } from './listening.ts';

export interface GrammarTopicExample {
  targetText: string;
  translit: string;
  translationZh: string;
}

export interface GrammarTopic {
  id: string;
  lang: SupportedStudyLang;
  titleZh: string;
  titleTarget: string;
  /** ONE 内部分级（A1–C1 参考映射，非官方考试等级） */
  level: string;
  summaryZh: string;
  /** 阿拉伯语专用：MSA 规范说明；非阿语为空字符串 */
  msaNoteZh: string;
  /** 方言差异标注（阿语）；无差异或非阿语为空字符串 */
  dialectNote: string;
  keyPointsZh: string[];
  examples: GrammarTopicExample[];
}

/**
 * 语法主题库（静态数据）。
 * 阿拉伯语专项：名词句与动词句、名词格变化、动词变位、时态、人称变化、
 * 性数一致、主谓关系、宾语、附属结构、前置词、虚词、词形变化。
 */
export const GRAMMAR_TOPICS: GrammarTopic[] = [
  // ---------------- 阿拉伯语专项 ----------------
  {
    id: 'ar_nominal_verbal_sentence',
    lang: 'ar',
    titleZh: '名词句与动词句',
    titleTarget: 'الجملة الاسمية والجملة الفعلية',
    level: 'A1',
    summaryZh: '阿拉伯语句子分两类：名词句以名词/代词开头（主语+表语，如「学生是勤奋的」），动词句以动词开头（动词+主语+宾语）。判断句子类型先看第一个词。',
    msaNoteZh: 'MSA 中名词句表语用主格，动词句动词与主语在性上一致、数上用单数形式（主语在后时）。',
    dialectNote: '方言口语里两种句型都用，但动词句的词序更自由，名词句更常带系词（如黎凡特方言的「كان」日常用法不同），正式书写仍以 MSA 规则为准。',
    keyPointsZh: ['名词句 = 主语（مبتدأ）+ 表语（خبر），表语主格', '动词句 = 动词 + 主语（فاعل）+ 宾语', '动词在前时只与主语的性一致，不随复数变复数'],
    examples: [
      { targetText: 'الطالبُ مجتهدٌ.', translit: 'aṭ-ṭālibu mujtahidun', translationZh: '这个学生很勤奋。（名词句）' },
      { targetText: 'يكتبُ الطالبُ الدرسَ.', translit: 'yaktubu aṭ-ṭālibu ad-darsa', translationZh: '学生写功课。（动词句）' },
    ],
  },
  {
    id: 'ar_case_endings',
    lang: 'ar',
    titleZh: '名词格变化',
    titleTarget: 'الإعراب: الرفع والنصب والجر',
    level: 'A2',
    summaryZh: '名词在句中位置决定格：主格（-u，主语/表语）、宾格（-a，宾语/状语）、属格（-i，介词后/附属结构第二词）。格尾在正式朗读中读出，日常口语省略。',
    msaNoteZh: 'MSA 书面语与正式朗读保留格尾；不定指加 tanwīn（-un/-an/-in），定指不加。',
    dialectNote: '所有方言口语都不读格尾，靠词序和语境理解；学日常口语时不要硬加格尾，但读 MSA 文本时要能认出。',
    keyPointsZh: ['主格 -u：主语、名词句表语', '宾格 -a：宾语、كان 的表语、حال 状语', '属格 -i：介词之后、附属结构第二词'],
    examples: [
      { targetText: 'قرأتُ الكتابَ.', translit: 'qaraʾtu al-kitāba', translationZh: '我读了这本书。（宾格）' },
      { targetText: 'ذهبتُ إلى الجامعةِ.', translit: 'dhahabtu ilā al-jāmiʿati', translationZh: '我去了大学。（介词后属格）' },
    ],
  },
  {
    id: 'ar_verb_conjugation',
    lang: 'ar',
    titleZh: '动词变位（过去时与现在时）',
    titleTarget: 'تصريف الفعل: الماضي والمضارع',
    level: 'A1',
    summaryZh: '过去时在词尾加后缀（كتبتُ 我写了），现在时加前缀（أكتبُ 我写）。人称、性、数都体现在变位上，代词常可省略。',
    msaNoteZh: 'MSA 现在时词尾有直陈式 -u、虚拟式 -a、切格（静音）三种语气，由前面的虚词决定（见虚词主题）。',
    dialectNote: '方言现在时常加前缀：埃及方言 بـ（بيكتب）、黎凡特方言 عمـ 表进行时；MSA 不用这些前缀。',
    keyPointsZh: ['过去时：词根 + 人称后缀（-tu/-ta/-ti/-na…）', '现在时：人称前缀（أ/ت/ي/ن）+ 词干', '「我们」用 نـ 前缀，「我」用 أـ 前缀'],
    examples: [
      { targetText: 'كتبتُ الرسالةَ أمسِ.', translit: 'katabtu ar-risālata amsi', translationZh: '我昨天写了信。（过去时）' },
      { targetText: 'نكتبُ الدرسَ كلَّ يومٍ.', translit: 'naktubu ad-darsa kulla yawmin', translationZh: '我们每天写功课。（现在时）' },
    ],
  },
  {
    id: 'ar_tense_future_past',
    lang: 'ar',
    titleZh: '时态：将来时与 كان 过去状态',
    titleTarget: 'المستقبل وكان',
    level: 'A2',
    summaryZh: '将来时用 سـ 或 سوف + 现在时；كان + 现在时表过去持续/习惯（「曾经常常」），كان + 形容词表过去状态，كان 的表语用宾格。',
    msaNoteZh: 'MSA 中 سـ 紧贴动词（سأذهب），سوف 分开写、语气更正式；كان 的主语主格、表语宾格。',
    dialectNote: '方言将来时常用 حـ/رح（黎凡特）或 هـ（埃及，如 هروح 我将去），MSA 只用 سـ/سوف。',
    keyPointsZh: ['将来时：سـ/سوف + 现在时', 'كان + 形容词（宾格）：过去状态', 'كان + 现在时：过去习惯/持续'],
    examples: [
      { targetText: 'سأزورُ البتراءَ غدًا.', translit: 'sa-azūru al-Batrāʾa ghadan', translationZh: '我明天将参观佩特拉。' },
      { targetText: 'كانَ الدرسُ صعبًا.', translit: 'kāna ad-darsu ṣaʿban', translationZh: '这节课很难。（过去状态）' },
    ],
  },
  {
    id: 'ar_person_pronouns',
    lang: 'ar',
    titleZh: '人称变化：代词与动词人称',
    titleTarget: 'الضمائر وتصريف الأشخاص',
    level: 'A1',
    summaryZh: '独立代词：أنا 我、أنتَ/أنتِ 你（阳/阴）、هو/هي 他/她、نحن 我们、هم/هنّ 他们/她们。动词变位本身带人称，独立代词多用于强调。',
    msaNoteZh: 'MSA 有双数人称（أنتما 你们两个、هما 他们两个）和阴性复数（أنتنّ/هنّ），正式文本要区分。',
    dialectNote: '多数方言不用双数代词、阴性复数也常并入阳性复数；MSA 考试与正式文本仍要求区分。',
    keyPointsZh: ['独立代词可省略，动词变位已含人称', '第二人称分阳性 أنتَ 与阴性 أنتِ', '双数：أنتما / هما'],
    examples: [
      { targetText: 'أنا أدرسُ العربيةَ.', translit: 'anā adrusu al-ʿarabiyyata', translationZh: '我学阿拉伯语。' },
      { targetText: 'هي تكتبُ رسالةً.', translit: 'hiya taktubu risālatan', translationZh: '她写一封信。' },
    ],
  },
  {
    id: 'ar_gender_number_agreement',
    lang: 'ar',
    titleZh: '性数一致：阴阳性、双数与复数',
    titleTarget: 'التذكير والتأنيث والمثنى والجمع',
    level: 'A2',
    summaryZh: '名词分阳/阴性（阴性多以 ة 结尾）；形容词跟随名词的性、数、定指状态。双数词尾 -ān/-ayn；复数分规则复数（-ūn/-āt）与破碎复数（词形内部变化）。',
    msaNoteZh: 'MSA 中非人复数按阴性单数处理（الكتبُ مفيدةٌ 这些书有用）；破碎复数须逐词记。',
    dialectNote: '方言双数只在名词上保留部分用法，动词/形容词双数基本不用；非人复数按阴性单数的规则方言也保留。',
    keyPointsZh: ['阴性标志：ة / اء / ى', '形容词四一致：性、数、定指、格', '双数 -ān（主格）/ -ayn（宾格属格）', '非人复数 → 阴性单数形容词'],
    examples: [
      { targetText: 'هذه مدينةٌ جميلةٌ.', translit: 'hādhihi madīnatun jamīlatun', translationZh: '这是一座美丽的城市。（阴性一致）' },
      { targetText: 'الكتبُ الجديدةُ مفيدةٌ.', translit: 'al-kutubu al-jadīdatu mufīdatun', translationZh: '这些新书很有用。（非人复数按阴性单数）' },
    ],
  },
  {
    id: 'ar_subject_predicate',
    lang: 'ar',
    titleZh: '主谓关系：动词与主语的一致',
    titleTarget: 'الفاعل والفعل',
    level: 'A2',
    summaryZh: '动词在主语之前时，动词只随主语的性变化、保持单数（كتبَ الطلابُ 学生们写了）；主语在动词之前时，动词要性数全一致（الطلابُ كتبوا）。',
    msaNoteZh: '这是 MSA 的硬规则，动词句与名词句的动词一致方式不同，考试常考。',
    dialectNote: '方言口语里动词在前也常随复数（尤其黎凡特/埃及日常说法），正式书写与考试按 MSA 规则。',
    keyPointsZh: ['动词在前：只一致性，不一致数', '主语在前：性数全一致', '主语（فاعل）永远主格'],
    examples: [
      { targetText: 'كتبَ الطلابُ الدرسَ.', translit: 'kataba aṭ-ṭullābu ad-darsa', translationZh: '学生们写了功课。（动词在前用单数）' },
      { targetText: 'الطلابُ كتبوا الدرسَ.', translit: 'aṭ-ṭullābu katabū ad-darsa', translationZh: '学生们写了功课。（主语在前动词复数）' },
    ],
  },
  {
    id: 'ar_object_pronouns',
    lang: 'ar',
    titleZh: '宾语与宾语代词后缀',
    titleTarget: 'المفعول به وضمائر النصب المتصلة',
    level: 'A2',
    summaryZh: '宾语用宾格；宾语代词以后缀形式贴在动词后（كتبتُهُ 我写了它）。介词后的人称后缀是属格形式（معي 和我一起、عنده 在他那里）。',
    msaNoteZh: 'MSA 中宾语后缀与属格后缀形式基本相同（-hu/-hā/-nī…），靠所贴的词（动词/名词/介词）区分功能。',
    dialectNote: '方言后缀形式略有差异（如埃及方言「-ه」读 -u 的情况），但贴附逻辑与 MSA 一致。',
    keyPointsZh: ['宾语 = 宾格（-a/-an）', '动词 + 后缀 = 宾语代词（-hu 他/它、-hā 她/它、-nī 我）', '名词 + 后缀 = 所有格（كتابي 我的书）'],
    examples: [
      { targetText: 'قرأتُ الكتابَ وكتبتُهُ.', translit: 'qaraʾtu al-kitāba wa-katabtuhu', translationZh: '我读了这本书并（把笔记）写了下来。' },
      { targetText: 'هذا كتابي.', translit: 'hādhā kitābī', translationZh: '这是我的书。' },
    ],
  },
  {
    id: 'ar_idafa',
    lang: 'ar',
    titleZh: '附属结构（iḍāfa）',
    titleTarget: 'الإضافة',
    level: 'A2',
    summaryZh: '两个名词相连表所属：「老师的书」= كتابُ المدرّسِ。第一词不带定冠词、不带 tanwīn，第二词定指且属格；形容词跟在整个结构之后。',
    msaNoteZh: 'MSA 中附属结构第一词的格由它在句中的位置决定，第二词恒为属格；链式附属可多层（بابُ بيتِ المدرّسِ）。',
    dialectNote: '方言口语常用 بتاع/تبع 等词表所属（如埃及方言 الكتاب بتاع المدرس），MSA 正式表达用附属结构。',
    keyPointsZh: ['第一词：无定冠词、无 tanwīn', '第二词：定指 + 属格', '形容词放在整个结构之后并与被修饰词一致'],
    examples: [
      { targetText: 'كتابُ المدرّسِ على الطاولةِ.', translit: 'kitābu al-mudarrisi ʿalā aṭ-ṭāwilati', translationZh: '老师的书在桌子上。' },
      { targetText: 'بابُ البيتِ كبيرٌ.', translit: 'bābu al-bayti kabīrun', translationZh: '房子的门很大。' },
    ],
  },
  {
    id: 'ar_prepositions',
    lang: 'ar',
    titleZh: '前置词（介词）',
    titleTarget: 'حروف الجر',
    level: 'A1',
    summaryZh: '常用介词：في 在…里、على 在…上、إلى 到、من 从、عن 关于/离开、مع 和…一起、لـ 给/为了、بـ 用/以。介词后的名词一律属格。',
    msaNoteZh: 'MSA 中介词与人称后缀连写（فيه 在它里面、معي 和我）；إلى/على 带后缀时 ي 变 ا（إليه 到他那里）。',
    dialectNote: '方言介词大体相同，但「给」在方言里常说 لـ 的变体或用动词表达；正式文本按 MSA。',
    keyPointsZh: ['介词后名词 = 属格', 'ذهب إلى 去往；سكن في 住在；كتب بـ 用…写', 'لـ + 名词表所属/目的'],
    examples: [
      { targetText: 'أذهبُ إلى الجامعةِ بالحافلةِ.', translit: 'adhhabu ilā al-jāmiʿati bi-l-ḥāfilati', translationZh: '我坐公交去大学。' },
      { targetText: 'أسكنُ في مدينةِ عمّانَ.', translit: 'askunu fī madīnati ʿAmmāna', translationZh: '我住在安曼市。' },
    ],
  },
  {
    id: 'ar_particles',
    lang: 'ar',
    titleZh: '虚词：أن / لن / لم / إنّ / لا',
    titleTarget: 'النواصب والجوازم وإنّ',
    level: 'B1',
    summaryZh: 'أن + 虚拟式（-a）表目的/宾语从句；لن + 虚拟式表将来否定；لم + 切格表过去否定；إنّ + 宾格主语表强调；لا + 切格表禁止。',
    msaNoteZh: 'MSA 中虚词决定后面动词/名词的语气与格，是中高级语法核心，考试高频。',
    dialectNote: '方言口语基本不用 أن/لن/لم 这套语气系统，否定多用 ما/مش；学 MSA 阅读与写作必须掌握这套。',
    keyPointsZh: ['أن أذهبَ：想去（虚拟式）', 'لن أذهبَ：不会去（将来否定）', 'لم أذهبْ：没去（过去否定，切格）', 'إنَّ اللغةَ صعبةٌ：主语宾格、表语主格'],
    examples: [
      { targetText: 'أريدُ أن أتعلّمَ العربيةَ.', translit: 'urīdu an ataʿallama al-ʿarabiyyata', translationZh: '我想学阿拉伯语。' },
      { targetText: 'لم ينجحِ الطالبُ.', translit: 'lam yanjaḥi aṭ-ṭālibu', translationZh: '这个学生没通过。' },
    ],
  },
  {
    id: 'ar_morphology',
    lang: 'ar',
    titleZh: '词形变化：词根与派生',
    titleTarget: 'الصرف: الجذر والمشتقات',
    level: 'B1',
    summaryZh: '阿拉伯语词多由三字母词根派生：ك-ت-ب → كتبَ 写、كاتب 作家、مكتوب 被写的、مكتبة 图书馆、كتاب 书。认词根能成串记单词；主动分词 فاعل、被动分词 مفعول、动词派生式（II–X 式）改变词义。',
    msaNoteZh: 'MSA 词形系统完整：分词、动名词（مصدر）、比较级 أفعل 都是正式文本常用形式。',
    dialectNote: '方言派生词大体保留词根逻辑，但部分派生式用法减少；词根识别在 MSA 与方言里都适用。',
    keyPointsZh: ['词根三字母决定核心语义', 'فاعل 主动分词 / مفعول 被动分词', '比较级 أفعل：أكبر 更大、أفضل 更好', 'مصدر 动名词：كتابة 写作、قراءة 阅读'],
    examples: [
      { targetText: 'الكاتبُ مشهورٌ.', translit: 'al-kātibu mashhūrun', translationZh: '这位作家很有名。（ك-ت-ب 派生）' },
      { targetText: 'عمّانُ أكبرُ من العقبةِ.', translit: 'ʿAmmānu akbaru min al-ʿAqabati', translationZh: '安曼比亚喀巴大。（比较级）' },
    ],
  },
  // ---------------- 英语通用组 ----------------
  {
    id: 'en_tenses_overview',
    lang: 'en',
    titleZh: '时态总览：现在/过去/将来/完成',
    titleTarget: 'English Tenses Overview',
    level: 'A2',
    summaryZh: '英语时态 = 时间（现在/过去/将来）× 状态（一般/进行/完成/完成进行）。先掌握一般现在、一般过去、现在进行、现在完成四个高频时态。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['一般现在：习惯与事实（I study every day）', '现在进行：正在发生（I am studying now）', '现在完成：过去发生、影响现在（I have studied it）', '一般过去：过去某时完成（I studied yesterday）'],
    examples: [
      { targetText: 'I have lived in Amman for three years.', translit: '', translationZh: '我在安曼住了三年了。（现在完成）' },
      { targetText: 'She was reading when I called.', translit: '', translationZh: '我打电话时她正在读书。（过去进行）' },
    ],
  },
  {
    id: 'en_subject_verb_agreement',
    lang: 'en',
    titleZh: '主谓一致',
    titleTarget: 'Subject-Verb Agreement',
    level: 'A1',
    summaryZh: '动词随主语的数变化：第三人称单数现在时加 -s/-es；be 动词 am/is/are、was/were；集合名词与不定代词（everyone）按单数处理。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['he/she/it + 动词 -s', 'everyone / each / nobody → 单数动词', 'there is + 单数 / there are + 复数'],
    examples: [
      { targetText: 'Everyone in the class speaks English.', translit: '', translationZh: '班里每个人都说英语。' },
      { targetText: 'The books on the table are mine.', translit: '', translationZh: '桌上的书是我的。（主语 books 复数）' },
    ],
  },
  {
    id: 'en_articles',
    lang: 'en',
    titleZh: '冠词 a / an / the',
    titleTarget: 'Articles: a, an, the',
    level: 'A1',
    summaryZh: 'a/an 表泛指「一个」（an 用于元音音素开头）；the 表特指双方都知道的那个；抽象名词、学科、球类运动前通常不用冠词。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['第一次提到用 a/an，再次提到用 the', '独一无二的事物用 the（the sun）', 'play football / study English 不加冠词'],
    examples: [
      { targetText: 'I saw a film last night. The film was great.', translit: '', translationZh: '我昨晚看了一部电影，那部电影很棒。' },
      { targetText: 'She is an honest teacher.', translit: '', translationZh: '她是一位诚实的老师。（honest 元音音素开头用 an）' },
    ],
  },
  {
    id: 'en_passive_voice',
    lang: 'en',
    titleZh: '被动语态',
    titleTarget: 'Passive Voice',
    level: 'B1',
    summaryZh: '被动语态 = be + 过去分词，强调动作承受者或动作本身；动作发出者用 by 引出，可省略。时态变化体现在 be 上。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['现在被动：is/are + done', '过去被动：was/were + done', '将来被动：will be + done'],
    examples: [
      { targetText: 'The bridge was built two hundred years ago.', translit: '', translationZh: '这座桥是两百年前建的。' },
      { targetText: 'English is spoken in many countries.', translit: '', translationZh: '许多国家说英语。' },
    ],
  },
  {
    id: 'en_conditionals',
    lang: 'en',
    titleZh: '条件句（零/一/二/三类）',
    titleTarget: 'Conditionals',
    level: 'B1',
    summaryZh: '零类讲普遍真理，一类讲真实将来，二类讲与现在事实相反的假设，三类讲与过去事实相反的假设。if 从句与主句时态要配对。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['一类：If it rains, I will stay home', '二类：If I had time, I would travel', '三类：If I had studied, I would have passed'],
    examples: [
      { targetText: 'If you practice every day, you will improve fast.', translit: '', translationZh: '如果你每天练习，你会进步很快。（一类）' },
      { targetText: 'If I were you, I would rest today.', translit: '', translationZh: '如果我是你，我今天就休息。（二类）' },
    ],
  },
  {
    id: 'en_clauses',
    lang: 'en',
    titleZh: '从句：定语/宾语/状语',
    titleTarget: 'Clauses: Relative, Object, Adverbial',
    level: 'B2',
    summaryZh: '定语从句用 who/which/that 修饰名词；宾语从句用 that/if/疑问词引导、注意语序用陈述序；状语从句表时间/原因/条件。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['who 指人、which 指物、that 都可', '宾语从句用陈述语序（where he lives）', 'because/since 表原因，although 表让步'],
    examples: [
      { targetText: 'The student who studies daily improves fastest.', translit: '', translationZh: '每天学习的学生进步最快。（定语从句）' },
      { targetText: 'I don\'t know where he lives.', translit: '', translationZh: '我不知道他住在哪里。（宾语从句陈述语序）' },
    ],
  },
  {
    id: 'en_comparatives',
    lang: 'en',
    titleZh: '比较级与最高级',
    titleTarget: 'Comparatives & Superlatives',
    level: 'A2',
    summaryZh: '短词加 -er/-est，长词用 more/most；不规则：good→better→best。比较结构：A is bigger than B；最高级前加 the。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['bigger than / the biggest', 'more useful / the most useful', 'as ... as ... 表同级比较'],
    examples: [
      { targetText: 'Amman is bigger than Aqaba.', translit: '', translationZh: '安曼比亚喀巴大。' },
      { targetText: 'Practice is as important as grammar.', translit: '', translationZh: '练习和语法一样重要。' },
    ],
  },
  {
    id: 'en_modals',
    lang: 'en',
    titleZh: '情态动词 can / must / should / may',
    titleTarget: 'Modal Verbs',
    level: 'A2',
    summaryZh: '情态动词后接动词原形、无人称变化：can 表能力/许可，must 表必须，should 表建议，may/might 表可能。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['can swim / must study / should rest', 'must not = 禁止；don\'t have to = 不必', 'may I ...? 礼貌请求'],
    examples: [
      { targetText: 'You should review the words every day.', translit: '', translationZh: '你应该每天复习单词。' },
      { targetText: 'May I ask a question?', translit: '', translationZh: '我可以问个问题吗？' },
    ],
  },
  // ---------------- 中文通用组 ----------------
  {
    id: 'zh_measure_words',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '量词',
    titleTarget: '量词',
    level: 'A1',
    summaryZh: '中文数词与名词之间要加量词：一个人、一本书、一杯水。量词与名词搭配相对固定，要成组记。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['个：最通用（一个人、一个问题）', '本：书本类；杯：饮品；件：衣服/事情', '这/那 + 量词 + 名词'],
    examples: [
      { targetText: '我有三本书。', translit: 'wǒ yǒu sān běn shū', translationZh: '我有三本书。（量词「本」）' },
      { targetText: '请给我一杯水。', translit: 'qǐng gěi wǒ yì bēi shuǐ', translationZh: '请给我一杯水。（量词「杯」）' },
    ],
  },
  {
    id: 'zh_ba_sentence',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '「把」字句',
    titleTarget: '把字句',
    level: 'B1',
    summaryZh: '把字句把宾语提前到动词前，强调对宾语的处置与结果：我把书放在桌子上了。动词后通常要有补语或「了」，不能光秃秃。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['结构：主语 + 把 + 宾语 + 动词 + 其他成分', '宾语须是确指的（这本书、那杯水）', '动词不能单独收尾，要带结果/趋向/了'],
    examples: [
      { targetText: '请把门关上。', translit: 'qǐng bǎ mén guān shàng', translationZh: '请把门关上。' },
      { targetText: '他把作业写完了。', translit: 'tā bǎ zuòyè xiě wán le', translationZh: '他把作业写完了。' },
    ],
  },
  {
    id: 'zh_bei_sentence',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '「被」字句（被动）',
    titleTarget: '被字句',
    level: 'B1',
    summaryZh: '被字句表被动：书被他拿走了。主语是动作承受者，「被」后可带动作发出者也可省略，动词后同样要有其他成分。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['结构：承受者 + 被 + (发出者) + 动词 + 其他', '多用于不如意的事，但中性用法也常见', '口语也用「叫/让」表被动'],
    examples: [
      { targetText: '窗户被风吹开了。', translit: 'chuānghu bèi fēng chuī kāi le', translationZh: '窗户被风吹开了。' },
      { targetText: '我的书被同学借走了。', translit: 'wǒ de shū bèi tóngxué jiè zǒu le', translationZh: '我的书被同学借走了。' },
    ],
  },
  {
    id: 'zh_aspect_particles',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '动态助词「了 / 过 / 着」',
    titleTarget: '了、过、着',
    level: 'A2',
    summaryZh: '「了」表动作完成或变化出现；「过」表曾经经历；「着」表状态持续。三者都贴在动词后，不是时态标记，靠语境理解时间。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['吃了饭 = 吃完；去过北京 = 曾经去过', '门开着 = 状态持续', '句尾「了」常表新情况出现（下雨了）'],
    examples: [
      { targetText: '我去过安曼。', translit: 'wǒ qù guo Ānmàn', translationZh: '我去过安曼。（经历）' },
      { targetText: '他笑着说。', translit: 'tā xiào zhe shuō', translationZh: '他笑着说。（状态持续）' },
    ],
  },
  {
    id: 'zh_directional_complement',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '趋向补语',
    titleTarget: '趋向补语',
    level: 'B1',
    summaryZh: '动词后加「来/去、上/下、进/出、回、过、起」等表方向：走进来、拿出去。复合趋向如「走上去」「跑回来」，宾语位置有讲究。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['来 = 朝说话人， 去 = 离开说话人', '走进教室来 / 拿出一本书来', '引申义：想起来、看下去'],
    examples: [
      { targetText: '他从外面走进来。', translit: 'tā cóng wàimian zǒu jìn lái', translationZh: '他从外面走进来。' },
      { targetText: '我想起来了。', translit: 'wǒ xiǎng qǐ lái le', translationZh: '我想起来了。（引申义）' },
    ],
  },
  {
    id: 'zh_modal_particles',
    lang: 'zh' as SupportedStudyLang,
    titleZh: '语气词「吗 / 呢 / 吧 / 啊」',
    titleTarget: '语气词',
    level: 'A1',
    summaryZh: '句尾语气词决定语气：吗表疑问，呢表追问/持续，吧表商量/建议，啊表感叹/缓和。口语里非常高频。',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: ['你去吗？（疑问）', '我们走吧。（建议）', '他正吃饭呢。（持续）'],
    examples: [
      { targetText: '我们一起学习吧。', translit: 'wǒmen yìqǐ xuéxí ba', translationZh: '我们一起学习吧。（建议）' },
      { targetText: '你吃饭了吗？', translit: 'nǐ chī fàn le ma', translationZh: '你吃饭了吗？（疑问）' },
    ],
  },
];

/** 按语言列出主题（lang 不传返回全部；'zh' 不在 SupportedStudyLang 时按字符串匹配） */
export function listGrammarTopics(lang?: string): GrammarTopic[] {
  if (!lang) return GRAMMAR_TOPICS;
  const code = String(lang).toLowerCase();
  return GRAMMAR_TOPICS.filter((t) => t.lang === (code as SupportedStudyLang));
}

export function getGrammarTopic(topicId: string): GrammarTopic | null {
  return GRAMMAR_TOPICS.find((t) => t.id === topicId) || null;
}

/**
 * 按 id / 中文标题 / 目标语标题解析主题（路由层可能传 topicId，也可能传自由文本主题）。
 * allowAdhoc=true 时找不到就合成一个临时主题（自由语法点讲解），不冒充主题库条目。
 */
export function resolveGrammarTopic(topicIdOrText: string, lang?: string, allowAdhoc = false): GrammarTopic | null {
  const raw = String(topicIdOrText || '').trim();
  if (!raw) return null;
  const byId = getGrammarTopic(raw);
  if (byId) return byId;
  const byTitle = GRAMMAR_TOPICS.find((t) => t.titleZh === raw || t.titleTarget === raw);
  if (byTitle) return byTitle;
  const fuzzy = GRAMMAR_TOPICS.find((t) => t.titleZh.includes(raw) || raw.includes(t.titleZh));
  if (fuzzy) return fuzzy;
  if (!allowAdhoc) return null;
  return {
    id: 'adhoc',
    lang: normalizeStudyLang(lang),
    titleZh: raw.slice(0, 80),
    titleTarget: '',
    level: 'A2',
    summaryZh: '',
    msaNoteZh: '',
    dialectNote: '',
    keyPointsZh: [],
    examples: [],
  };
}

/** 语言名解析：'zh' 不在 SupportedStudyLang 内（normalizeStudyLang 会落到 en），中文主题单独给名，避免串语 */
function langNameOf(lang: SupportedStudyLang): { nameEn: string; nameZh: string } {
  if ((lang as string) === 'zh') return { nameEn: 'Chinese', nameZh: '中文' };
  const meta = getLangMeta(normalizeStudyLang(lang));
  return { nameEn: meta.nameEn, nameZh: meta.nameZh };
}

export interface ExplainGrammarOk {
  ok: true;
  topic: GrammarTopic;
  explanationZh: string;
  examples: GrammarTopicExample[];
  practiceTipZh: string;
  /** ai = AI 个性化讲解；static = AI 不可用时降级静态主题内容（诚实标注） */
  source: 'ai' | 'static';
}

async function safeProfileWrite(fn: () => unknown): Promise<void> {
  try {
    await fn();
  } catch (err) {
    console.warn('[LanguageIntel:grammar] profile write failed:', String((err as any)?.message || err).slice(0, 180));
  }
}

/**
 * 讲解一个语法主题：优先 AI 按学员分级个性化讲解；
 * AI 不可用时降级返回静态主题内容（summary + keyPoints + examples），source='static'。
 */
export async function explainGrammarTopic(
  userId: string,
  lang: string,
  topicId: string
): Promise<ExplainGrammarOk | AiFail> {
  if (!userId) return invalidInput('未登录，不能使用语法讲解。');
  // topicId 可能是主题 id，也可能是自由文本语法点（路由层传 topic 文本）：先解析主题库，找不到按自由语法点讲解
  const topic = resolveGrammarTopic(String(topicId || ''), lang, true);
  if (!topic) return invalidInput('要讲的语法点不能为空。');
  // lang 参数与主题语言不一致时以主题为准（主题自带语言），避免串语
  const targetLang = topic.lang;

  let internalLevel = '';
  try {
    const profile: any = await getOrCreateProfile(userId, targetLang);
    internalLevel = String(profile?.internal_level ?? profile?.internalLevel ?? '').trim();
  } catch {
    internalLevel = '';
  }

  const meta = langNameOf(targetLang);
  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) grammar teacher. Explain the grammar topic "${topic.titleZh} (${topic.titleTarget})" to a Chinese-speaking learner at ONE internal level ${internalLevel || topic.level}. Build on this topic brief: ${topic.summaryZh} Key points: ${topic.keyPointsZh.join('; ')}. ${topic.msaNoteZh ? `MSA note: ${topic.msaNoteZh}` : ''} ${topic.dialectNote ? `Dialect note (label dialect forms explicitly, never present them as MSA): ${topic.dialectNote}` : ''} Give 3 fresh examples.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      explanationZh: { type: Type.STRING, description: 'Step-by-step explanation in Chinese' },
      examples: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            targetText: { type: Type.STRING },
            translit: { type: Type.STRING },
            translationZh: { type: Type.STRING },
          },
          required: ['targetText', 'translit', 'translationZh'],
        },
      },
      practiceTipZh: { type: Type.STRING, description: 'One concrete practice tip in Chinese' },
    },
    required: ['explanationZh', 'examples', 'practiceTipZh'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Explain the grammar topic: ${topic.titleZh} (${topic.titleTarget})`,
    responseSchema: schema,
    timeoutMs: 24000,
  });

  let out: ExplainGrammarOk;
  if (result && String(result.explanationZh || '').trim()) {
    const examples: GrammarTopicExample[] = Array.isArray(result.examples)
      ? result.examples
          .map((e: any) => ({
            targetText: String(e?.targetText || '').trim(),
            translit: String(e?.translit || '').trim(),
            translationZh: String(e?.translationZh || '').trim(),
          }))
          .filter((e: any) => e.targetText && e.translationZh)
          .slice(0, 4)
      : [];
    out = {
      ok: true,
      topic,
      explanationZh: String(result.explanationZh).trim(),
      examples: examples.length ? examples : topic.examples,
      practiceTipZh: String(result.practiceTipZh || '').trim(),
      source: 'ai',
    };
  } else if (topic.id === 'adhoc') {
    // 自由语法点没有静态内容可降级：诚实报错，不编造讲解
    return { ok: false, reason: 'ai_unavailable', messageZh: 'ONE AI 这会儿有点忙，这个语法点没讲成，你再点一次试试。' };
  } else {
    // 降级：静态主题内容本身就是真内容，如实标注来源
    out = {
      ok: true,
      topic,
      explanationZh: `${topic.summaryZh}\n要点：${topic.keyPointsZh.join('；')}。${topic.msaNoteZh ? `\nMSA 说明：${topic.msaNoteZh}` : ''}${topic.dialectNote ? `\n方言差异：${topic.dialectNote}` : ''}`,
      examples: topic.examples,
      practiceTipZh: '先把上面的例句朗读三遍，再自己造一个同样的句子。',
      source: 'static',
    };
  }

  await safeProfileWrite(() =>
    logStudyEvent({ userId, targetLang, kind: 'grammar_explain', summary: `语法讲解：${topic.titleZh}（${out.source}）` })
  );
  return out;
}

export interface GrammarExercise {
  id: string;
  type: 'choice' | 'fill' | 'correction';
  promptZh: string;
  promptTarget: string;
  options: string[];
  answerIndex: number;
  answerText: string;
  acceptedAnswers: string[];
  explanationZh: string;
}

export interface GenerateGrammarExerciseOk {
  ok: true;
  topicId: string;
  lang: SupportedStudyLang;
  exercises: GrammarExercise[];
}

/**
 * 生成一个主题的语法练习（choice/fill/correction 混合）。
 * 注意：返回值含标准答案（answerIndex/answerText），是服务端对象；
 * 路由层下发前端前必须剥掉答案字段，交卷时再用 gradeGrammarExercise 判分。
 */
export async function generateGrammarExercise(
  userId: string,
  lang: string,
  topicId: string,
  count = 5
): Promise<GenerateGrammarExerciseOk | AiFail> {
  if (!userId) return invalidInput('未登录，不能生成语法练习。');
  const topic = resolveGrammarTopic(String(topicId || ''), lang, false);
  if (!topic) return invalidInput('语法主题不存在。');
  const n = Math.max(3, Math.min(10, Math.round(Number(count) || 5)));
  const targetLang = topic.lang;
  const meta = langNameOf(targetLang);

  const systemInstruction = `You are ONE AI, a ${meta.nameEn} (${meta.nameZh}) grammar teacher. Create exactly ${n} original exercises ONLY about the topic "${topic.titleZh} (${topic.titleTarget})" at ONE internal level ${topic.level}. Mix types: choice (4 options, exactly one correct), fill (fill in the blank), correction (fix the wrong sentence). Topic brief: ${topic.summaryZh} Key points: ${topic.keyPointsZh.join('; ')}. Every exercise needs a Chinese explanation.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      exercises: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING, description: 'One of: choice, fill, correction' },
            promptZh: { type: Type.STRING, description: 'Question in Chinese' },
            promptTarget: { type: Type.STRING, description: 'Sentence in target language (with ___ for fill, wrong sentence for correction); empty if none' },
            options: { type: Type.ARRAY, items: { type: Type.STRING }, description: '4 options for choice; empty array otherwise' },
            answerIndex: { type: Type.INTEGER, description: 'Correct option index for choice; -1 otherwise' },
            answerText: { type: Type.STRING, description: 'Reference answer for fill/correction; empty for choice' },
            acceptedAnswers: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Other acceptable answers for fill/correction' },
            explanationZh: { type: Type.STRING, description: 'Explanation in Chinese' },
          },
          required: ['type', 'promptZh', 'promptTarget', 'options', 'answerIndex', 'answerText', 'acceptedAnswers', 'explanationZh'],
        },
      },
    },
    required: ['exercises'],
  };

  const result = await callLanguageAiJson<any>({
    systemInstruction,
    prompt: `Create ${n} exercises about: ${topic.titleZh} (${topic.titleTarget})`,
    responseSchema: schema,
    timeoutMs: 28000,
    maxTokens: 2200,
  });

  const validTypes = new Set(['choice', 'fill', 'correction']);
  const exercises: GrammarExercise[] = (Array.isArray(result?.exercises) ? result.exercises : [])
    .map((e: any, idx: number) => ({
      id: newId(`gex${idx}`),
      type: (validTypes.has(String(e?.type)) ? String(e.type) : 'choice') as GrammarExercise['type'],
      promptZh: String(e?.promptZh || '').trim(),
      promptTarget: String(e?.promptTarget || '').trim(),
      options: Array.isArray(e?.options) ? e.options.map((o: any) => String(o).trim()).filter(Boolean) : [],
      answerIndex: Number.isInteger(e?.answerIndex) ? Number(e.answerIndex) : -1,
      answerText: String(e?.answerText || '').trim(),
      acceptedAnswers: Array.isArray(e?.acceptedAnswers) ? e.acceptedAnswers.map((a: any) => String(a).trim()).filter(Boolean) : [],
      explanationZh: String(e?.explanationZh || '').trim(),
    }))
    .filter((e: any) => {
      if (!e.promptZh || !e.explanationZh) return false;
      if (e.type === 'choice') return e.options.length >= 2 && e.answerIndex >= 0 && e.answerIndex < e.options.length;
      return Boolean(e.answerText);
    })
    .slice(0, n);

  if (exercises.length < 3) {
    return { ok: false, reason: 'ai_unavailable', messageZh: 'ONE AI 这会儿有点忙，语法练习没生成出来，你再点一次试试。' };
  }

  await safeProfileWrite(() =>
    logStudyEvent({ userId, targetLang, kind: 'grammar_exercise_generate', summary: `生成语法练习：${topic.titleZh}（${exercises.length} 题）` })
  );
  return { ok: true, topicId: topic.id, lang: targetLang, exercises };
}

function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[n];
}

/** 近似答案判定（与 languageExam 同口径：差一两个字母给半分） */
function nearMiss(userAnswer: string, candidates: string[]): boolean {
  const normUser = normalizeDictationText(userAnswer);
  if (!normUser || normUser.length < 3) return false;
  return candidates.some((c) => {
    const normC = normalizeDictationText(c);
    if (!normC) return false;
    const dist = editDistance(normUser, normC);
    const maxLen = Math.max(normUser.length, normC.length);
    return (dist === 1 && maxLen <= 6) || 1 - dist / maxLen >= 0.8;
  });
}

export interface GrammarGradeItem {
  exerciseId: string;
  correct: boolean;
  /** 本题得分 0 / 0.5 / 1（近似答案半分） */
  points: number;
  userAnswer: string;
  correctAnswer: string;
  explanationZh: string;
}

export interface GradeGrammarOk {
  ok: true;
  topicId: string;
  lang: SupportedStudyLang;
  /** 总分 0–100 */
  score: number;
  items: GrammarGradeItem[];
}

/**
 * 判分语法练习并写入 lang_grammar_progress。
 * 判分在服务端本地完成（不调 AI）：choice 按下标，fill/correction 归一化匹配，
 * 近似答案半分。progress 表存最高分（进步不回退），score>=80 记 completed。
 */
export async function gradeGrammarExercise(
  userId: string,
  lang: string,
  topicId: string,
  exercises: GrammarExercise[],
  answers: Record<string, string>
): Promise<GradeGrammarOk | AiFail> {
  if (!userId) return invalidInput('未登录，不能提交语法练习。');
  const topic = resolveGrammarTopic(String(topicId || ''), lang, false);
  if (!topic) return invalidInput('语法主题不存在。');
  if (!Array.isArray(exercises) || exercises.length === 0) return invalidInput('练习题目为空，无法判分。');
  const targetLang = topic.lang;

  const items: GrammarGradeItem[] = exercises.map((ex) => {
    const userAnswer = String(answers?.[ex.id] ?? '').trim();
    let points = 0;
    let correctAnswer = '';
    if (ex.type === 'choice') {
      correctAnswer = ex.options[ex.answerIndex] || '';
      points = Number(userAnswer) === ex.answerIndex ? 1 : 0;
    } else {
      correctAnswer = ex.answerText;
      const candidates = [ex.answerText, ...(ex.acceptedAnswers || [])].filter(Boolean);
      const normUser = normalizeDictationText(userAnswer);
      if (normUser && candidates.some((c) => normalizeDictationText(c) === normUser)) {
        points = 1;
      } else if (nearMiss(userAnswer, candidates)) {
        points = 0.5;
      }
    }
    return {
      exerciseId: ex.id,
      correct: points === 1,
      points,
      userAnswer,
      correctAnswer,
      explanationZh: ex.explanationZh,
    };
  });

  const score = Math.round((items.reduce((s, i) => s + i.points, 0) / items.length) * 100);

  // 写 lang_grammar_progress：存最高分，>=80 记 completed
  // 2026-12-11 AI 全开放：游客不写库，只出分、不存进度。
  if (!isGuestSubject(userId)) {
    const db = getLanguageDb();
    const existing = db
      .prepare('SELECT score FROM lang_grammar_progress WHERE user_id = ? AND target_lang = ? AND topic_id = ?')
      .get(userId, targetLang, topic.id) as { score: number } | undefined;
    const bestScore = Math.max(score, Number(existing?.score) || 0);
    // 状态枚举与建表 CHECK 一致：not_started / learning / mastered
    const status = bestScore >= 80 ? 'mastered' : 'learning';
    db.prepare(
      `INSERT INTO lang_grammar_progress (user_id, target_lang, topic_id, status, score, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, target_lang, topic_id) DO UPDATE SET status = excluded.status, score = excluded.score, updated_at = excluded.updated_at`
    ).run(userId, targetLang, topic.id, status, bestScore, nowIso());
  }

  // 错题入错误日志（skill=grammar）
  for (const item of items.filter((i) => i.points < 1).slice(0, 8)) {
    const ex = exercises.find((e) => e.id === item.exerciseId);
    await safeProfileWrite(() =>
      logError({
        userId,
        targetLang,
        skill: 'grammar',
        original: item.userAnswer || ex?.promptTarget || ex?.promptZh || '',
        corrected: item.correctAnswer,
        explanation: item.explanationZh,
        category: topic.id,
      })
    );
  }
  await safeProfileWrite(() =>
    logStudyEvent({ userId, targetLang, kind: 'grammar_exercise_grade', summary: `语法练习：${topic.titleZh}，得分 ${score} 分` })
  );
  await safeProfileWrite(() => updateSkillScores(userId, targetLang, { grammar: score }));

  return { ok: true, topicId: topic.id, lang: targetLang, score, items };
}

/** 某语言的语法进度列表（带 user_id 隔离） */
export function getGrammarProgress(
  userId: string,
  lang: string
): Array<{ topicId: string; status: string; score: number; updatedAt: string }> {
  const targetLang = normalizeStudyLang(lang);
  const db = getLanguageDb();
  const rows = db
    .prepare('SELECT topic_id, status, score, updated_at FROM lang_grammar_progress WHERE user_id = ? AND target_lang = ? ORDER BY updated_at DESC')
    .all(userId, targetLang) as Array<{ topic_id: string; status: string; score: number; updated_at: string }>;
  return rows.map((r) => ({
    topicId: String(r.topic_id),
    status: String(r.status || ''),
    score: Number(r.score) || 0,
    updatedAt: String(r.updated_at || ''),
  }));
}

/**
 * 路由层合并入口（POST /grammar/exercise 生成/批改共用）：
 * - action 缺省或 'generate'：生成练习（answers 可带 {count}）；
 * - action='grade'/'submit'：批改，answers 须为 { exercises, answers } 形状
 *   （exercises 为生成时返回的题目对象数组，answers 为 {题目id: 答案}）。
 * 批改缺 exercises 时诚实报错，不猜题。
 */
export async function grammarExercise(
  userId: string,
  lang: string,
  topicId: string,
  action?: string,
  answers?: unknown
): Promise<GenerateGrammarExerciseOk | GradeGrammarOk | AiFail> {
  const act = String(action || '').trim().toLowerCase();
  if (act === 'grade' || act === 'submit' || act === 'check') {
    const payload = (answers && typeof answers === 'object' ? answers : {}) as {
      exercises?: GrammarExercise[];
      answers?: Record<string, string>;
    };
    if (!Array.isArray(payload.exercises) || payload.exercises.length === 0) {
      return invalidInput('批改需要带上生成时的题目（exercises），否则无法判分。');
    }
    return gradeGrammarExercise(userId, lang, topicId, payload.exercises, payload.answers || {});
  }
  const countRaw = (answers && typeof answers === 'object' ? (answers as { count?: unknown }).count : undefined) as unknown;
  return generateGrammarExercise(userId, lang, topicId, Number(countRaw) || 5);
}
