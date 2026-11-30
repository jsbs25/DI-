// 主页每日单词卡数据（Boss 2026-11-30 23:03 定版）：
// - 每天 20 个单词按「系列主题」成组出，主题每天轮换（今天家具、明天旅行……），
//   当天 20 词全属同一系列；词不要太简单（中级实用词）。
// - 每个主题另配 5 个简单对话式句子，句子只用当天这一系列的词来组，帮记词。
// - 阿拉伯语单词与句子全部标全符号（تشكيل），现代标准阿语、词距规范；
//   英语模式句子对应英语，符号要求只针对阿语。中文翻译全保留。
// 句子为内置精选（非运行时 AI 生成）：零调用、离线可用、符号可控；
// 将来要 AI 扩句可在此结构上加服务端生成+缓存，接口不变。

export type DailyWordLang = 'ar' | 'en';

export interface DailyWord {
  word: string;
  zh: string;
}

export interface DailyThemeWord {
  ar: string;
  en: string;
  zh: string;
}

export interface DailyThemeSentence {
  ar: string;
  en: string;
  zh: string;
}

export interface DailyTheme {
  id: string;
  titleZh: string;
  titleAr: string;
  titleEn: string;
  words: DailyThemeWord[];
  sentences: DailyThemeSentence[];
}

export const DAILY_THEMES: DailyTheme[] = [
  {
    id: 'furniture',
    titleZh: '家具与家居',
    titleAr: 'الْأَثَاثُ وَالْمَنْزِلُ',
    titleEn: 'Furniture & Home',
    words: [
      { ar: 'أَرِيكَة', en: 'sofa', zh: '沙发' },
      { ar: 'طَاوِلَة', en: 'table', zh: '桌子' },
      { ar: 'كُرْسِيّ', en: 'chair', zh: '椅子' },
      { ar: 'سَرِير', en: 'bed', zh: '床' },
      { ar: 'خِزَانَة', en: 'wardrobe', zh: '衣柜' },
      { ar: 'مِرْآة', en: 'mirror', zh: '镜子' },
      { ar: 'مِصْبَاح', en: 'lamp', zh: '灯' },
      { ar: 'سَجَّادَة', en: 'carpet', zh: '地毯' },
      { ar: 'سِتَارَة', en: 'curtain', zh: '窗帘' },
      { ar: 'رَفّ', en: 'shelf', zh: '架子' },
      { ar: 'دُرْج', en: 'drawer', zh: '抽屉' },
      { ar: 'مِفْتَاح', en: 'key', zh: '钥匙' },
      { ar: 'بَاب', en: 'door', zh: '门' },
      { ar: 'نَافِذَة', en: 'window', zh: '窗户' },
      { ar: 'مَطْبَخ', en: 'kitchen', zh: '厨房' },
      { ar: 'حَمَّام', en: 'bathroom', zh: '浴室' },
      { ar: 'غُرْفَة', en: 'room', zh: '房间' },
      { ar: 'شُرْفَة', en: 'balcony', zh: '阳台' },
      { ar: 'مَكْتَب', en: 'desk', zh: '书桌' },
      { ar: 'صُنْدُوق', en: 'box', zh: '箱子' },
    ],
    sentences: [
      { ar: 'أَيْنَ الْمِفْتَاحُ؟ إِنَّهُ فِي الدُّرْجِ بِجَانِبِ السَّرِيرِ.', en: 'Where is the key? It is in the drawer beside the bed.', zh: '钥匙在哪？在床边的抽屉里。' },
      { ar: 'هَذِهِ الْأَرِيكَةُ جَدِيدَةٌ، وَالسَّجَّادَةُ تَحْتَ الطَّاوِلَةِ.', en: 'This sofa is new, and the carpet is under the table.', zh: '这张沙发是新的，地毯在桌子下面。' },
      { ar: 'افْتَحِ النَّافِذَةَ وَأَغْلِقِ الْبَابَ، فَالْغُرْفَةُ حَارَّةٌ.', en: 'Open the window and close the door; the room is hot.', zh: '打开窗户、关上门，房间里太热了。' },
      { ar: 'الْمِصْبَاحُ عَلَى الْمَكْتَبِ، وَالْمِرْآةُ عَلَى الْخِزَانَةِ.', en: 'The lamp is on the desk, and the mirror is on the wardrobe.', zh: '灯在书桌上，镜子在衣柜上。' },
      { ar: 'هَلْ تَرَى الشُّرْفَةَ؟ السِّتَارَةُ هُنَاكَ بِجَانِبِ الْكُرْسِيِّ.', en: 'Do you see the balcony? The curtain is there beside the chair.', zh: '你看见阳台了吗？窗帘在那儿的椅子旁边。' },
    ],
  },
  {
    id: 'kitchen',
    titleZh: '厨房与饮食',
    titleAr: 'الْمَطْبَخُ وَالطَّعَامُ',
    titleEn: 'Kitchen & Food',
    words: [
      { ar: 'مِلْعَقَة', en: 'spoon', zh: '勺子' },
      { ar: 'شَوْكَة', en: 'fork', zh: '叉子' },
      { ar: 'سِكِّين', en: 'knife', zh: '刀' },
      { ar: 'صَحْن', en: 'plate', zh: '盘子' },
      { ar: 'كُوب', en: 'cup', zh: '杯子' },
      { ar: 'قِدْر', en: 'pot', zh: '锅' },
      { ar: 'فُرْن', en: 'oven', zh: '烤箱' },
      { ar: 'ثَلَّاجَة', en: 'fridge', zh: '冰箱' },
      { ar: 'خُبْز', en: 'bread', zh: '面包' },
      { ar: 'أَرُزّ', en: 'rice', zh: '米饭' },
      { ar: 'لَحْم', en: 'meat', zh: '肉' },
      { ar: 'دَجَاج', en: 'chicken', zh: '鸡肉' },
      { ar: 'سَمَك', en: 'fish', zh: '鱼' },
      { ar: 'خُضَار', en: 'vegetables', zh: '蔬菜' },
      { ar: 'فَاكِهَة', en: 'fruit', zh: '水果' },
      { ar: 'مِلْح', en: 'salt', zh: '盐' },
      { ar: 'سُكَّر', en: 'sugar', zh: '糖' },
      { ar: 'زَيْت', en: 'oil', zh: '油' },
      { ar: 'قَهْوَة', en: 'coffee', zh: '咖啡' },
      { ar: 'شَاي', en: 'tea', zh: '茶' },
    ],
    sentences: [
      { ar: 'ضَعِ الْمِلْحَ وَالزَّيْتَ فِي الْقِدْرِ، ثُمَّ أَضِفِ الْأَرُزَّ.', en: 'Put the salt and oil in the pot, then add the rice.', zh: '把盐和油放进锅里，然后加米。' },
      { ar: 'هَلْ تُرِيدُ قَهْوَةً أَمْ شَايًا؟ أُرِيدُ قَهْوَةً بِدُونِ سُكَّرٍ.', en: 'Do you want coffee or tea? I want coffee without sugar.', zh: '你要咖啡还是茶？我要不加糖的咖啡。' },
      { ar: 'الْخُبْزُ فِي الْفُرْنِ، وَالدَّجَاجُ فِي الثَّلَّاجَةِ.', en: 'The bread is in the oven, and the chicken is in the fridge.', zh: '面包在烤箱里，鸡肉在冰箱里。' },
      { ar: 'أَعْطِنِي الشَّوْكَةَ وَالسِّكِّينَ، وَضَعِ السَّمَكَ فِي الصَّحْنِ.', en: 'Give me the fork and the knife, and put the fish on the plate.', zh: '把叉子和刀给我，把鱼放在盘子里。' },
      { ar: 'الْخُضَارُ طَازَجَةٌ، وَالْفَاكِهَةُ بِجَانِبِ الْكُوبِ.', en: 'The vegetables are fresh, and the fruit is beside the cup.', zh: '蔬菜很新鲜，水果在杯子旁边。' },
    ],
  },
  {
    id: 'travel',
    titleZh: '旅行与交通',
    titleAr: 'السَّفَرُ وَالْمُوَاصَلَاتُ',
    titleEn: 'Travel & Transport',
    words: [
      { ar: 'سَيَّارَة', en: 'car', zh: '汽车' },
      { ar: 'قِطَار', en: 'train', zh: '火车' },
      { ar: 'طَائِرَة', en: 'plane', zh: '飞机' },
      { ar: 'مَطَار', en: 'airport', zh: '机场' },
      { ar: 'مَحَطَّة', en: 'station', zh: '车站' },
      { ar: 'تَذْكِرَة', en: 'ticket', zh: '票' },
      { ar: 'جَوَازُ سَفَر', en: 'passport', zh: '护照' },
      { ar: 'حَقِيبَة', en: 'suitcase', zh: '行李箱' },
      { ar: 'خَرِيطَة', en: 'map', zh: '地图' },
      { ar: 'طَرِيق', en: 'road', zh: '路' },
      { ar: 'جِسْر', en: 'bridge', zh: '桥' },
      { ar: 'مِينَاء', en: 'port', zh: '港口' },
      { ar: 'سَفِينَة', en: 'ship', zh: '船' },
      { ar: 'دَرَّاجَة', en: 'bicycle', zh: '自行车' },
      { ar: 'سَائِق', en: 'driver', zh: '司机' },
      { ar: 'رَاكِب', en: 'passenger', zh: '乘客' },
      { ar: 'رِحْلَة', en: 'trip', zh: '旅程' },
      { ar: 'مَدِينَة', en: 'city', zh: '城市' },
      { ar: 'قَرْيَة', en: 'village', zh: '村庄' },
      { ar: 'حُدُود', en: 'border', zh: '边境' },
    ],
    sentences: [
      { ar: 'أَيْنَ التَّذْكِرَةُ؟ إِنَّهَا مَعَ جَوَازِ السَّفَرِ فِي الْحَقِيبَةِ.', en: 'Where is the ticket? It is with the passport in the suitcase.', zh: '票在哪？和护照一起在行李箱里。' },
      { ar: 'الْقِطَارُ يَصِلُ إِلَى الْمَحَطَّةِ بَعْدَ سَاعَةٍ.', en: 'The train arrives at the station in an hour.', zh: '火车一小时后到达车站。' },
      { ar: 'هَلِ الطَّرِيقُ إِلَى الْمَطَارِ طَوِيلٌ؟ لَا، إِنَّهُ قَرِيبٌ مِنَ الْجِسْرِ.', en: 'Is the road to the airport long? No, it is near the bridge.', zh: '去机场的路长吗？不长，离桥很近。' },
      { ar: 'السَّائِقُ يَنْتَظِرُ الرُّكَّابَ بِجَانِبِ السَّيَّارَةِ.', en: 'The driver is waiting for the passengers beside the car.', zh: '司机在汽车旁等乘客。' },
      { ar: 'رِحْلَتُنَا إِلَى الْمَدِينَةِ تَبْدَأُ مِنَ الْمِينَاءِ بِالسَّفِينَةِ.', en: 'Our trip to the city starts from the port by ship.', zh: '我们去城市的旅程从港口乘船开始。' },
    ],
  },
  {
    id: 'school',
    titleZh: '学校与学习',
    titleAr: 'الْمَدْرَسَةُ وَالدِّرَاسَةُ',
    titleEn: 'School & Study',
    words: [
      { ar: 'مُعَلِّم', en: 'teacher', zh: '老师' },
      { ar: 'طَالِب', en: 'student', zh: '学生' },
      { ar: 'دَرْس', en: 'lesson', zh: '课' },
      { ar: 'وَاجِب', en: 'homework', zh: '作业' },
      { ar: 'امْتِحَان', en: 'exam', zh: '考试' },
      { ar: 'سُؤَال', en: 'question', zh: '问题' },
      { ar: 'جَوَاب', en: 'answer', zh: '答案' },
      { ar: 'قَلَم', en: 'pen', zh: '笔' },
      { ar: 'دَفْتَر', en: 'notebook', zh: '本子' },
      { ar: 'سَبُّورَة', en: 'blackboard', zh: '黑板' },
      { ar: 'مَكْتَبَة', en: 'library', zh: '图书馆' },
      { ar: 'قَامُوس', en: 'dictionary', zh: '词典' },
      { ar: 'لُغَة', en: 'language', zh: '语言' },
      { ar: 'كَلِمَة', en: 'word', zh: '单词' },
      { ar: 'جُمْلَة', en: 'sentence', zh: '句子' },
      { ar: 'قِرَاءَة', en: 'reading', zh: '阅读' },
      { ar: 'كِتَابَة', en: 'writing', zh: '写作' },
      { ar: 'تَرْجَمَة', en: 'translation', zh: '翻译' },
      { ar: 'نَجَاح', en: 'success', zh: '成功' },
      { ar: 'شَهَادَة', en: 'certificate', zh: '证书' },
    ],
    sentences: [
      { ar: 'الْمُعَلِّمُ يَشْرَحُ الدَّرْسَ، وَالطَّالِبُ يَكْتُبُ فِي الدَّفْتَرِ.', en: 'The teacher explains the lesson, and the student writes in the notebook.', zh: '老师讲课，学生在本子上写。' },
      { ar: 'هَلْ عِنْدَكَ سُؤَالٌ؟ نَعَمْ، مَا مَعْنَى هَذِهِ الْكَلِمَةِ فِي الْقَامُوسِ؟', en: 'Do you have a question? Yes — what does this word mean in the dictionary?', zh: '你有问题吗？有，这个词在词典里是什么意思？' },
      { ar: 'الْوَاجِبُ صَعْبٌ، لَكِنَّ الْجَوَابَ فِي هَذِهِ الْجُمْلَةِ.', en: 'The homework is hard, but the answer is in this sentence.', zh: '作业很难，但答案就在这个句子里。' },
      { ar: 'أُحِبُّ الْقِرَاءَةَ وَالْكِتَابَةَ، وَأَتَعَلَّمُ لُغَةً جَدِيدَةً كُلَّ يَوْمٍ.', en: 'I love reading and writing, and I learn a new language every day.', zh: '我喜欢阅读和写作，每天学一门新语言。' },
      { ar: 'الِامْتِحَانُ غَدًا، وَالنَّجَاحُ يَحْتَاجُ إِلَى تَرْجَمَةٍ صَحِيحَةٍ.', en: 'The exam is tomorrow, and success needs a correct translation.', zh: '明天考试，成功需要正确的翻译。' },
    ],
  },
  {
    id: 'health',
    titleZh: '身体与健康',
    titleAr: 'الْجِسْمُ وَالصِّحَّةُ',
    titleEn: 'Body & Health',
    words: [
      { ar: 'رَأْس', en: 'head', zh: '头' },
      { ar: 'عَيْن', en: 'eye', zh: '眼睛' },
      { ar: 'أُذُن', en: 'ear', zh: '耳朵' },
      { ar: 'أَنْف', en: 'nose', zh: '鼻子' },
      { ar: 'فَم', en: 'mouth', zh: '嘴' },
      { ar: 'يَد', en: 'hand', zh: '手' },
      { ar: 'قَدَم', en: 'foot', zh: '脚' },
      { ar: 'قَلْب', en: 'heart', zh: '心脏' },
      { ar: 'ظَهْر', en: 'back', zh: '背' },
      { ar: 'بَطْن', en: 'stomach', zh: '肚子' },
      { ar: 'طَبِيب', en: 'doctor', zh: '医生' },
      { ar: 'مَرِيض', en: 'patient', zh: '病人' },
      { ar: 'دَوَاء', en: 'medicine', zh: '药' },
      { ar: 'أَلَم', en: 'pain', zh: '疼痛' },
      { ar: 'حُمَّى', en: 'fever', zh: '发烧' },
      { ar: 'صِحَّة', en: 'health', zh: '健康' },
      { ar: 'رِيَاضَة', en: 'sport', zh: '运动' },
      { ar: 'نَوْم', en: 'sleep', zh: '睡眠' },
      { ar: 'طَعَام', en: 'food', zh: '食物' },
      { ar: 'مَاء', en: 'water', zh: '水' },
    ],
    sentences: [
      { ar: 'عِنْدِي أَلَمٌ فِي ظَهْرِي، وَأَحْتَاجُ إِلَى طَبِيبٍ.', en: 'I have pain in my back, and I need a doctor.', zh: '我背疼，需要看医生。' },
      { ar: 'الْمَرِيضُ عِنْدَهُ حُمَّى، وَيَشْرَبُ الدَّوَاءَ مَعَ الْمَاءِ.', en: 'The patient has a fever and takes the medicine with water.', zh: '病人发烧了，正用水服药。' },
      { ar: 'الرِّيَاضَةُ وَالنَّوْمُ مُهِمَّانِ لِلصِّحَّةِ.', en: 'Sport and sleep are important for health.', zh: '运动和睡眠对健康很重要。' },
      { ar: 'قَلْبِي يَنْبِضُ بِسُرْعَةٍ بَعْدَ الرِّيَاضَةِ.', en: 'My heart beats fast after sport.', zh: '运动后我的心跳得很快。' },
      { ar: 'اغْسِلْ يَدَيْكَ قَبْلَ الطَّعَامِ، فَالصِّحَّةُ أَهَمُّ شَيْءٍ.', en: 'Wash your hands before food; health is the most important thing.', zh: '吃饭前洗手，健康是最重要的。' },
    ],
  },
  {
    id: 'nature',
    titleZh: '自然与天气',
    titleAr: 'الطَّبِيعَةُ وَالطَّقْسُ',
    titleEn: 'Nature & Weather',
    words: [
      { ar: 'شَمْس', en: 'sun', zh: '太阳' },
      { ar: 'قَمَر', en: 'moon', zh: '月亮' },
      { ar: 'نَجْم', en: 'star', zh: '星星' },
      { ar: 'سَمَاء', en: 'sky', zh: '天空' },
      { ar: 'سَحَاب', en: 'cloud', zh: '云' },
      { ar: 'مَطَر', en: 'rain', zh: '雨' },
      { ar: 'ثَلْج', en: 'snow', zh: '雪' },
      { ar: 'رِيح', en: 'wind', zh: '风' },
      { ar: 'بَحْر', en: 'sea', zh: '海' },
      { ar: 'نَهْر', en: 'river', zh: '河' },
      { ar: 'جَبَل', en: 'mountain', zh: '山' },
      { ar: 'شَجَرَة', en: 'tree', zh: '树' },
      { ar: 'زَهْرَة', en: 'flower', zh: '花' },
      { ar: 'أَرْض', en: 'land', zh: '土地' },
      { ar: 'صَحْرَاء', en: 'desert', zh: '沙漠' },
      { ar: 'غَابَة', en: 'forest', zh: '森林' },
      { ar: 'بُحَيْرَة', en: 'lake', zh: '湖' },
      { ar: 'جَزِيرَة', en: 'island', zh: '岛' },
      { ar: 'رَبِيع', en: 'spring', zh: '春天' },
      { ar: 'شِتَاء', en: 'winter', zh: '冬天' },
    ],
    sentences: [
      { ar: 'الشَّمْسُ تَشْرُقُ فَوْقَ الْجَبَلِ، وَالسَّحَابُ فِي السَّمَاءِ.', en: 'The sun rises over the mountain, and the clouds are in the sky.', zh: '太阳从山上升起，云在天上。' },
      { ar: 'الْمَطَرُ يَنْزِلُ عَلَى الْأَرْضِ، وَالزَّهْرَةُ تَكْبَرُ فِي الرَّبِيعِ.', en: 'Rain falls on the land, and the flower grows in spring.', zh: '雨落在土地上，花在春天长大。' },
      { ar: 'الْقَمَرُ وَالنُّجُومُ تَظْهَرُ فَوْقَ الْبَحْرِ.', en: 'The moon and the stars appear over the sea.', zh: '月亮和星星出现在海上。' },
      { ar: 'النَّهْرُ يَجْرِي بَيْنَ الْغَابَةِ وَالْبُحَيْرَةِ.', en: 'The river flows between the forest and the lake.', zh: '河在森林和湖之间流淌。' },
      { ar: 'فِي الشِّتَاءِ يَنْزِلُ الثَّلْجُ، وَالرِّيحُ قَوِيَّةٌ فِي الصَّحْرَاءِ.', en: 'In winter snow falls, and the wind is strong in the desert.', zh: '冬天会下雪，沙漠里的风很强。' },
    ],
  },
];

/** 当日主题：按「年内第几天」在主题池里轮换，同一天恒定，次日换下一系列。 */
export function dailyThemeFor(date: Date): DailyTheme {
  const start = new Date(date.getFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start.getTime()) / 86400000);
  return DAILY_THEMES[((dayOfYear % DAILY_THEMES.length) + DAILY_THEMES.length) % DAILY_THEMES.length];
}

/** 兼容旧接口：当日主题的 20 词（按语言投影）。 */
export function dailyWordsFor(lang: DailyWordLang, date: Date, count = 20): DailyWord[] {
  const theme = dailyThemeFor(date);
  return theme.words.slice(0, Math.min(count, theme.words.length)).map((w) => ({
    word: lang === 'ar' ? w.ar : w.en,
    zh: w.zh,
  }));
}
