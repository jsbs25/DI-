/**
 * 独一图书馆内置离线核心词库 + 阿拉伯语形态还原引擎（0ms 零流量直出）。
 *
 * 覆盖：
 * 1. 阿拉伯语经典文献（经注、圣训、教法、语法、修辞、史籍）与现代标准语高频核心词；
 * 2. 学术英语阅读高频核心词；
 * 3. 阿语形态还原器：去元音/叠音/拉长符、统一 Alif/Ya 变体、智能剥离复合冠词/介词前缀
 *    （وال / بال / كال / فال / لل / ال / و / ف / ب / ل / ك / س）与人称/复数后缀
 *    （هما / هم / هن / كم / ها / نا / ون / ين / ات / ه / ك）并支持 ة 还原（如 رحمته → رحمة）。
 *
 * 命中后前端 0ms 直接出卡，不阻塞网络；若存在上下文长句，仅静默补一次轻量本句语境义。
 */

export interface OfflineLexiconHit {
  word: string;
  lemma: string;
  reading: string;
  partOfSpeech: string;
  root?: string;
  meaning: string;
  usage?: string;
  synonyms?: string[];
  wordForms?: string[];
  partial: false;
  fromOfflineLexicon: true;
  sources: string[];
}

/** Compact tuple: [lemmaWithTashkeel, reading, root, pos, meaningZh, meaningEn, usage?] */
type CompactLexRow = readonly [
  lemma: string,
  reading: string,
  root: string,
  pos: string,
  meaningZh: string,
  meaningEn: string,
  usage?: string,
];

const ARABIC_CORE_ROWS: readonly CompactLexRow[] = [
  // ===== 虚词、连词、介词与古典论述衔接词 =====
  ['فِي', 'fī', '', '介词', '在……之中；关于；依照', 'in; within; regarding', 'في ذلك：在这件事上'],
  ['مِنْ', 'min', '', '介词', '从；出于；属于；……中的一部分', 'from; of; out of; some of', 'من أهل العلم：属于学者之列'],
  ['إِلَى', 'ilā', '', '介词', '向；到；直到；归于', 'to; toward; until', 'ذهب إليه：主张/倾向于该观点'],
  ['عَلَى', 'ʿalā', '', '介词', '在……之上；依据；对……负有义务', 'on; upon; according to; incumbent upon', 'على الصحيح：依正确观点'],
  ['عَنْ', 'ʿan', '', '介词', '传自（圣训传述）；关于；离开', 'from; on the authority of; about', 'روي عن النبي：传自先知'],
  ['مَعَ', 'maʿa', '', '介词', '与……一起；尽管；伴随', 'with; alongside; despite', 'مع ذلك：尽管如此'],
  ['بَيْنَ', 'bayna', 'ب-ي-ن', '方位介词', '在……之间', 'between; among', 'بين يدي：在……之前'],
  ['عِنْدَ', 'ʿinda', 'ع-ن-د', '方位介词', '在……那里；在……看来（某学派观点）；当……时', 'at; near; according to (a scholar)', 'عند الجمهور：依大多数学者'],
  ['بَعْدَ', 'baʿda', 'ب-ع-د', '时间介词', '在……之后', 'after; following', 'أما بعد：言归正传'],
  ['قَبْلَ', 'qabla', 'ق-ب-ل', '时间介词', '在……之前', 'before; prior to', 'من قبل：从前；此前'],
  ['حَتَّى', 'ḥattā', '', '介词/连词', '直到；甚至；以至于', 'until; even; so that'],
  ['ثُمَّ', 'thumma', '', '连词', '然后；继而；再者', 'then; thereafter; furthermore'],
  ['أَوْ', 'aw', '', '连词', '或者；否则', 'or; otherwise'],
  ['أَمْ', 'am', '', '连词', '还是（用于选择疑问）', 'or (in questions)'],
  ['بَلْ', 'bal', '', '连词', '而是；不仅如此，甚至', 'rather; nay; on the contrary'],
  ['لٰكِنَّ', 'lākinna', '', '连词', '但是；然而', 'but; however'],
  ['لٰكِنْ', 'lākin', '', '连词', '但是；不过', 'but; yet'],
  ['إِنَّ', 'inna', '', '强调虚词', '诚然；的确；确实（引导名词句）', 'indeed; verily; truly'],
  ['أَنَّ', 'anna', '', '连词', '……这一事实；表明……', 'that (introducing a clause)'],
  ['إِنَّمَا', 'innamā', '', '限定虚词', '仅仅；只；无非是（强调限定）', 'only; solely; merely', 'إنما الأعمال بالنيات：一切善功唯凭举意'],
  ['إِذَا', 'idhā', '', '条件连词', '如果；当……的时候', 'when; if; whenever'],
  ['إِذْ', 'idh', '', '时间/原因词', '当……时；因为；既然', 'when; since; because'],
  ['لَمَّا', 'lammā', '', '连词', '当……时；尚未', 'when; not yet'],
  ['أَمَّا', 'ammā', '', '话题词', '至于……', 'as for; regarding', 'أما بعد：至于正文（言归正传）'],
  ['قَدْ', 'qad', '', '虚词', '已经（接过去式表强调）；有时/或许（接现在式）', 'already; indeed; may/sometimes'],
  ['لَقَدْ', 'la-qad', '', '强调虚词', '确已；诚然已经', 'certainly; indeed'],
  ['لَمْ', 'lam', '', '否定虚词', '没有；未曾（使现在式动词变为过去否定）', 'did not; has not'],
  ['لَنْ', 'lan', '', '否定虚词', '绝不；将来不会', 'will never; shall not'],
  ['لَا', 'lā', '', '否定词', '不；没有；禁止', 'no; not; do not'],
  ['مَا', 'mā', '', '代词/否定词', '所……的；什么；不/没有', 'what; that which; not'],
  ['مَنْ', 'man', '', '关系/疑问代词', '凡是……的人；谁', 'who; whoever'],
  ['هٰذَا', 'hādhā', '', '指示代词', '这；这个（阳性单数）', 'this (masc.)'],
  ['هٰذِهِ', 'hādhihi', '', '指示代词', '这；这个（阴性单数/非理性复数）', 'this (fem.)'],
  ['ذٰلِكَ', 'dhālika', '', '指示代词', '那；那个；上述内容', 'that; the aforementioned'],
  ['تِلْكَ', 'tilka', '', '指示代词', '那；那个（阴性）', 'that (fem.)'],
  ['أُولٰئِكَ', 'ulāʾika', '', '指示代词', '那些人', 'those (people)'],
  ['هٰؤُلَاءِ', 'hāʾulāʾi', '', '指示代词', '这些人', 'these (people)'],
  ['الَّذِي', 'alladhī', '', '关系代词', '……的那个（阳性单数）', 'who; which; that which'],
  ['الَّتِي', 'allatī', '', '关系代词', '……的那个（阴性单数）', 'who; which (fem.)'],
  ['الَّذِينَ', 'alladhīna', '', '关系代词', '……的那些人', 'who; those who'],
  ['هُوَ', 'huwa', '', '人称代词', '他；它', 'he; it'],
  ['هِيَ', 'hiya', '', '人称代词', '她；它', 'she; it'],
  ['هُمْ', 'hum', '', '人称代词', '他们', 'they (masc.)'],
  ['نَحْنُ', 'naḥnu', '', '人称代词', '我们', 'we'],
  ['أَنَا', 'anā', '', '人称代词', '我', 'I'],
  ['أَنْتَ', 'anta', '', '人称代词', '你（阳性）', 'you (masc. sg.)'],
  ['كُلُّ', 'kull', 'ك-ل-ل', '名词', '全部；每一个；一切', 'all; every; each', 'كل شيء：万物'],
  ['بَعْضُ', 'baʿḍ', 'ب-ع-ض', '名词', '部分；某些', 'some; part of', 'بعض العلماء：部分学者'],
  ['غَيْرُ', 'ghayr', 'غ-ي-ر', '名词', '非；除……之外；其他', 'other than; non-; without', 'غير ذلك：除此之外'],
  ['سِوَى', 'siwā', 'س-و-ي', '名词', '除了……以外', 'except; other than'],
  ['مِثْلُ', 'mithl', 'م-ث-ل', '名词', '如同；类似；等同物', 'like; similar to; equivalent', 'مثل ذلك：诸如此类'],
  ['نَحْوُ', 'naḥw', 'ن-ح-و', '名词', '大约；例如；方向；语法学（句法）', 'like; approximately; syntax (grammar)', 'نحو قوله：如其所言'],
  ['حَيْثُ', 'ḥaythu', '', '副词', '在……之处；就……而言；鉴于', 'where; whereas; inasmuch as', 'من حيث：就……而言'],
  ['كَيْفَ', 'kayfa', '', '疑问副词', '如何；怎样', 'how'],
  ['مَتَى', 'matā', '', '疑问副词', '何时；每当', 'when; whenever'],
  ['أَيْنَ', 'ayna', '', '疑问副词', '在哪里', 'where'],
  ['أَيُّ', 'ayy', '', '疑问/条件词', '哪一个；任何', 'which; whichever; any'],
  ['أَيْ', 'ay', '', '解释虚词', '即；也就是说（古典注疏常用）', 'i.e.; that is to say'],
  ['يَعْنِي', 'yaʿnī', 'ع-ن-ي', '动词', '意指；也就是说', 'meaning; that is'],
  ['كَمَا', 'kamā', '', '连词', '正如；同样地', 'just as; as well as'],
  ['لِأَنَّ', 'li-anna', '', '连词', '因为；由于', 'because; for the reason that'],
  ['إِلَّا', 'illā', '', '除外词', '除了……之外；除非', 'except; unless; only'],
  ['أَيْضًا', 'ayḍan', 'أ-ي-ض', '副词', '也；同样', 'also; likewise'],
  ['جِدًّا', 'jiddan', 'ج-د-د', '副词', '非常；极其', 'very; greatly'],
  ['فَقَطْ', 'faqaṭ', '', '副词', '仅仅；而已', 'only; solely'],
  ['دُونَ', 'dūna', 'د-و-ن', '介词', '没有；低于；而非；在……之下', 'without; less than; rather than', 'دون غيره：唯独它而不涉其他'],
  ['فَوْقَ', 'fawqa', 'ف-و-ق', '方位介词', '在……之上；超过', 'above; over; beyond'],
  ['تَحْتَ', 'taḥta', 'ت-ح-ت', '方位介词', '在……之下；隶属于', 'under; beneath'],
  ['أَمَامَ', 'amāma', 'أ-م-م', '方位介词', '在……面前', 'in front of; before'],
  ['خَلْفَ', 'khalfa', 'خ-ل-ف', '方位介词', '在……后面', 'behind'],
  ['حَوْلَ', 'ḥawla', 'ح-و-ل', '方位介词', '围绕；关于', 'around; concerning'],
  ['خِلَالَ', 'khilāla', 'خ-ل-ل', '介词', '在……期间；通过', 'during; through'],
  ['ضِدَّ', 'ḍidda', 'ض-د-د', '名词/介词', '反对；与……相反', 'against; opposite of'],
  ['نَعَمْ', 'naʿam', '', '应答词', '是的；诚然', 'yes; indeed'],

  // ===== 信仰、经典、经注与伦理核心词 =====
  ['اللّٰهُ', 'Allāh', 'أ-ل-ه', '专有名词', '真主；独一造物主', 'Allah; God'],
  ['رَبّ', 'rabb', 'ر-ب-ب', '名词', '养主；主宰；拥有者', 'Lord; Sustainer; Master', 'رب العالمين：众世界之主'],
  ['إِلٰه', 'ilāh', 'أ-ل-ه', '名词', '受崇拜者；神明', 'deity; god'],
  ['قُرْآن', 'qurʾān', 'ق-ر-أ', '专有名词', '《古兰经》；诵读', 'the Qurʾān; recitation'],
  ['آيَة', 'āyah', 'أ-ي-ي', '名词', '经文（节）；迹象；奇迹', 'verse (of the Qurʾān); sign', 'آيات بينات：明证的经文'],
  ['سُورَة', 'sūrah', 'س-و-ر', '名词', '《古兰经》的章', 'chapter (sūrah) of the Qurʾān'],
  ['وَحْي', 'waḥy', 'و-ح-ي', '名词', '启示；默示', 'divine revelation; inspiration'],
  ['تَنْزِيل', 'tanzīl', 'ن-ز-ل', '名词', '降示（经典）；颁降', 'revelation; sending down'],
  ['تَفْسِير', 'tafsīr', 'ف-س-ر', '名词', '经注；注释；阐释', 'exegesis; commentary; interpretation', 'علم التفسير：古兰经注学'],
  ['تَأْوِيل', 'taʾwīl', 'أ-و-ل', '名词', '深层阐释；隐义解读；归宿', 'hermeneutical interpretation; ultimate outcome'],
  ['مُحْكَم', 'muḥkam', 'ح-ك-م', '形容词', '明确无误的（经文）；严谨牢固的', 'clear; unambiguous; firmly established'],
  ['مُتَشَابِه', 'mutashābih', 'ش-ب-ه', '形容词', '隐晦多义的；相似的', 'allegorical; ambiguous; similar'],
  ['نَاسِخ', 'nāsikh', 'ن-س-خ', '名词/形容词', '废止者（经文/律例）；抄写者', 'abrogating (verse/ruling); scribe'],
  ['مَنْسُوخ', 'mansūkh', 'ن-س-خ', '形容词', '被废止的（律例）', 'abrogated'],
  ['هُدًى', 'hudan', 'ه-د-ي', '名词', '正道；指引；引导', 'guidance; right path'],
  ['هِدَايَة', 'hidāyah', 'ه-د-ي', '名词', '引导；正道；指引', 'guidance'],
  ['ضَلَال', 'ḍalāl', 'ض-ل-ل', '名词', '迷误；偏离正道', 'misguidance; straying; error'],
  ['نُور', 'nūr', 'ن-و-ر', '名词', '光明；光辉', 'light; illumination'],
  ['ظُلُمَات', 'ẓulumāt', 'ظ-ل-م', '名词(复)', '黑暗；愚昧无知', 'darkness; gloom'],
  ['حَقّ', 'ḥaqq', 'ح-ق-ق', '名词', '真理；真实；权利；应尽义务', 'truth; right; reality; due', 'في حقه：就他而言 / 他的权利'],
  ['بَاطِل', 'bāṭil', 'ب-ط-ل', '名词/形容词', '虚妄；无效的；作废的', 'falsehood; invalid; void'],
  ['صِدْق', 'ṣidq', 'ص-د-ق', '名词', '诚实；真实；忠实', 'truthfulness; sincerity'],
  ['كَذِب', 'kadhib', 'ك-ذ-ب', '名词', '谎言；虚假', 'lying; falsehood'],
  ['إِيمَان', 'īmān', 'أ-م-ن', '名词', '信仰；坚信', 'faith; belief'],
  ['إِسْلَام', 'islām', 'س-ل-م', '名词', '伊斯兰；顺从；归顺真主', 'Islam; submission to God'],
  ['إِحْسَان', 'iḥsān', 'ح-س-ن', '名词', '至善；行善；精益求精', 'excellence; benevolence; doing good'],
  ['تَقْوَى', 'taqwā', 'و-ق-ي', '名词', '敬畏；虔诚自守', 'piety; God-consciousness'],
  ['تَوْحِيد', 'tawḥīd', 'و-ح-د', '名词', '认主独一；统一', 'monotheism; oneness of God'],
  ['شِرْك', 'shirk', 'ش-ر-ك', '名词', '举伴；多神崇拜', 'associating partners with God; polytheism'],
  ['كُفْر', 'kufr', 'ك-ف-ر', '名词', '不信；否认；忘恩', 'disbelief; ingratitude'],
  ['نِفَاق', 'nifāq', 'ن-ف-ق', '名词', '伪信；虚伪', 'hypocrisy'],
  ['إِخْلَاص', 'ikhlāṣ', 'خ-ل-ص', '名词', '虔诚；纯粹无私', 'sincerity; pure devotion'],
  ['تَوَكُّل', 'tawakkul', 'و-ك-ل', '名词', '托靠；信赖真主', 'trust and reliance upon God'],
  ['صَبْر', 'ṣabr', 'ص-ب-ر', '名词', '忍耐；坚忍不拔', 'patience; perseverance'],
  ['شُكْر', 'shukr', 'ش-ك-ر', '名词', '感恩；感谢', 'gratitude; thankfulness'],
  ['رَحْمَة', 'raḥmah', 'ر-ح-م', '名词', '慈悯；仁慈；怜悯', 'mercy; compassion'],
  ['مَغْفِرَة', 'maghfirah', 'غ-ف-ر', '名词', '宽恕；饶恕', 'forgiveness; pardon'],
  ['تَوْبَة', 'tawbah', 'ت-و-ب', '名词', '忏悔；悔过归正', 'repentance'],
  ['ذَنْب', 'dhanb', 'ذ-ن-ب', '名词', '罪过；过错', 'sin; offense'],
  ['مَعْصِيَة', 'maʿṣiyah', 'ع-ص-ي', '名词', '违抗；罪行', 'disobedience; sin'],
  ['طَاعَة', 'ṭāʿah', 'ط-و-ع', '名词', '服从；顺从', 'obedience; devotion'],
  ['عِبَادَة', 'ʿibādah', 'ع-ب-د', '名词', '崇拜；功修', 'worship; servitude'],
  ['عَبْد', 'ʿabd', 'ع-ب-د', '名词', '仆人；奴仆', 'servant; slave; worshiper'],
  ['نَبِيّ', 'nabiyy', 'ن-ب-أ', '名词', '先知', 'prophet'],
  ['رَسُول', 'rasūl', 'ر-س-ل', '名词', '使者', 'messenger; apostle'],
  ['رِسَالَة', 'risālah', 'ر-س-ل', '名词', '使命；书信；论文', 'message; epistle; treatise'],
  ['مَلَك', 'malak', 'ل-أ-ك', '名词', '天使', 'angel'],
  ['مَلَائِكَة', 'malāʾikah', 'ل-أ-ك', '名词(复)', '众天使', 'angels'],
  ['جَنَّة', 'jannah', 'ج-ن-ن', '名词', '乐园；花园', 'Paradise; garden'],
  ['نَار', 'nār', 'ن-و-ر', '名词', '火狱；火', 'Hellfire; fire'],
  ['دُنْيَا', 'dunyā', 'د-ن-و', '名词', '今世；现世', 'this world; worldly life'],
  ['آخِرَة', 'ākhirah', 'أ-خ-ر', '名词', '后世；来世', 'the Hereafter'],
  ['قِيَامَة', 'qiyāmah', 'ق-و-م', '名词', '复活日；末日', 'Resurrection; Day of Judgment'],
  ['حِسَاب', 'ḥisāb', 'ح-س-ب', '名词', '清算；计算；账目', 'reckoning; accounting; calculation'],
  ['ثَوَاب', 'thawāb', 'ث-و-ب', '名词', '回赐；报酬', 'reward; recompense'],
  ['عِقَاب', 'ʿiqāb', 'ع-ق-ب', '名词', '惩罚；刑罚', 'punishment; penalty'],
  ['عَذَاب', 'ʿadhāb', 'ع-ذ-ب', '名词', '刑罚；苦难', 'torment; chastisement'],
  ['نِعْمَة', 'niʿmah', 'ن-ع-م', '名词', '恩典；福分', 'blessing; grace; favor'],
  ['فَضْل', 'faḍl', 'ف-ض-ل', '名词', '恩惠；美德；优越', 'grace; virtue; merit'],
  ['بَرَكَة', 'barakah', 'ب-ر-ك', '名词', '吉庆；赐福', 'blessing; abundance'],
  ['حِكْمَة', 'ḥikmah', 'ح-ك-م', '名词', '智慧；哲理；立法旨意', 'wisdom; rationale; maxim'],
  ['عَقِيدَة', 'ʿaqīdah', 'ع-ق-د', '名词', '信仰学；信条；信念', 'creed; theology; belief'],
  ['شَرِيعَة', 'sharīʿah', 'ش-ر-ع', '名词', '教法；沙里亚法；大道', 'Islamic law; Sharīʿah; path'],
  ['دِين', 'dīn', 'د-ي-ن', '名词', '宗教；信仰；报应', 'religion; faith; creed'],
  ['مِلَّة', 'millah', 'م-ل-ل', '名词', '宗教道统；教派', 'religious community; creed'],
  ['خُلُق', 'khuluq', 'خ-ل-ق', '名词', '品德；道德修养', 'character; morality; ethics'],
  ['أَدَب', 'adab', 'أ-د-ب', '名词', '礼仪；修养；文学', 'etiquette; manners; literature'],

  // ===== 教法学（Fiqh & Usul al-Fiqh）高频术语 =====
  ['فِقْه', 'fiqh', 'ف-ق-ه', '名词', '教法学；深刻领悟', 'Islamic jurisprudence; deep understanding'],
  ['فَقِيه', 'faqīh', 'ف-ق-ه', '名词', '教法学家', 'jurist; legal scholar'],
  ['أَصْل', 'aṣl', 'أ-ص-ل', '名词', '根本；原则；根源；教法渊源', 'origin; fundamental principle; legal source', 'الأصل في الأشياء الإباحة：事物的原判为允许'],
  ['أُصُول', 'uṣūl', 'أ-ص-ل', '名词(复)', '原理；根基；教法原理学', 'principles; fundamentals; jurisprudence theory'],
  ['فَرْع', 'farʿ', 'ف-ر-ع', '名词', '分支；具体细则（教法分则）', 'branch; subsidiary ruling'],
  ['حُكْم', 'ḥukm', 'ح-ك-م', '名词', '律例；裁决；统治；判断', 'ruling; judgment; governance', 'حكم شرعي：教法律例'],
  ['أَحْكَام', 'aḥkām', 'ح-ك-م', '名词(复)', '各项律例；法规', 'rulings; legal provisions'],
  ['فَرْض', 'farḍ', 'ف-ر-ض', '名词', '主命；必须履行的义务；假设', 'obligatory duty; assumption', 'فرض عين / فرض كفاية：个人主命/副主命'],
  ['وَاجِب', 'wājib', 'و-ج-ب', '形容词/名词', '必须的；义务；当然', 'obligatory; necessary; duty'],
  ['مُسْتَحَبّ', 'mustaḥabb', 'ح-ب-ب', '形容词', '嘉许的；可嘉的；推荐的', 'recommended; desirable'],
  ['مَنْدُوب', 'mandūb', 'ن-د-ب', '形容词', '受嘉许的；鼓励做的', 'recommended; supererogatory'],
  ['سُنَّة', 'sunnah', 'س-ن-ن', '名词', '圣行；传统；规律', 'prophetic tradition; Sunnah; norm'],
  ['مُبَاح', 'mubāḥ', 'ب-و-ح', '形容词', '允许的；可行的（中性）', 'permissible; neutral'],
  ['مَكْرُوه', 'makrūh', 'ك-ر-ه', '形容词', '受憎恶的；不提倡的', 'disliked; discouraged'],
  ['حَرَام', 'ḥarām', 'ح-ر-م', '形容词/名词', '非法的；禁止的；神圣禁地', 'forbidden; unlawful; sacred'],
  ['حَلَال', 'ḥalāl', 'ح-ل-ل', '形容词/名词', '合法的；允许的', 'lawful; permissible'],
  ['شَرْط', 'sharṭ', 'ش-ر-ط', '名词', '条件；前提', 'condition; prerequisite'],
  ['رُكْن', 'rukn', 'ر-ك-ن', '名词', '支柱；核心要素', 'pillar; essential element'],
  ['سَبَب', 'sabab', 'س-ب-ب', '名词', '原因；缘由；法定起因', 'cause; reason; legal trigger'],
  ['مَانِع', 'māniʿ', 'م-ن-ع', '名词', '障碍；阻却事由', 'impediment; preventive factor'],
  ['صِحَّة', 'ṣiḥḥah', 'ص-ح-ح', '名词', '有效；正确；真实性；健康', 'validity; authenticity; soundness'],
  ['بُطْلَان', 'buṭlān', 'ب-ط-ل', '名词', '无效；作废；虚妄', 'invalidity; nullity'],
  ['فَسَاد', 'fasād', 'ف-س-د', '名词', '败坏；瑕疵无效；腐败', 'corruption; defectiveness; voidability'],
  ['إِجْمَاع', 'ijmāʿ', 'ج-م-ع', '名词', '公议；共识', 'scholarly consensus'],
  ['قِيَاس', 'qiyās', 'ق-ي-س', '名词', '类比推理；尺度', 'analogical reasoning; measurement'],
  ['اجْتِهَاد', 'ijtihād', 'ج-ه-د', '名词', '创制；独立教法推演；竭力钻研', 'independent legal reasoning; diligence'],
  ['تَقْلِيد', 'taqlīd', 'ق-ل-د', '名词', '遵循前贤；模仿；传统', 'following precedent; imitation'],
  ['فَتْوَى', 'fatwā', 'ف-ت-ي', '名词', '教法判令；法特瓦', 'legal opinion; juristic ruling'],
  ['قَضَاء', 'qaḍāʾ', 'ق-ض-ي', '名词', '司法判决；补做（功修）；前定', 'judiciary; making up missed worship; decree'],
  ['دَلِيل', 'dalīl', 'د-ل-ل', '名词', '证据；依据；指南', 'evidence; proof; guide'],
  ['بُرْهَان', 'burhān', 'ب-ر-ه-ن', '名词', '确凿论证；明证', 'demonstrative proof; evidence'],
  ['حُجَّة', 'ḥujjah', 'ح-ج-ج', '名词', '论据；权威凭证；理由', 'argument; authoritative proof'],
  ['عِلَّة', 'ʿillah', 'ع-ل-ل', '名词', '立法理据（有效因）；隐疾/缺陷', 'effective legal cause; hidden defect'],
  ['مَصْلَحَة', 'maṣlaḥah', 'ص-ل-ح', '名词', '公共利益；益处', 'public interest; benefit; welfare'],
  ['مَفْسَدَة', 'mafsadah', 'ف-س-د', '名词', '危害；弊端', 'harm; mischief; evil'],
  ['مَذْهَب', 'madhhab', 'ذ-ه-ب', '名词', '教法学派；主张；观点', 'school of law; doctrine; view'],
  ['جُمْهُور', 'jumhūr', 'ج-م-ه-ر', '名词', '大多数学者；公众', 'majority (of scholars); public'],
  ['خِلَاف', 'khilāf', 'خ-ل-ف', '名词', '分歧；异议；相反', 'disagreement; scholarly difference', 'بلا خلاف：毫无分歧'],
  ['نَصّ', 'naṣṣ', 'ن-ص-ص', '名词', '明文；原文；经训条文', 'explicit text; scripture'],
  ['ظَاهِر', 'ẓāhir', 'ظ-ه-ر', '形容词/名词', '字面的；显而易见的；外表', 'apparent; literal; manifest'],
  ['عَامّ', 'ʿāmm', 'ع-م-م', '形容词', '普遍的；泛指的；公共的', 'general; universal; public'],
  ['خَاصّ', 'khāṣṣ', 'خ-ص-ص', '形容词', '特定的；专指的；私人的', 'specific; particular; private'],
  ['مُطْلَق', 'muṭlaq', 'ط-ل-ق', '形容词', '无限制的；绝对的', 'unrestricted; absolute'],
  ['مُقَيَّد', 'muqayyad', 'ق-ي-د', '形容词', '受限制的；附条件的', 'qualified; restricted'],
  ['مُجْمَل', 'mujmal', 'ج-م-ل', '形容词', '概括的；尚待阐明的', 'concise; unelaborated; summary'],
  ['مُبَيَّن', 'mubayyan', 'ب-ي-ن', '形容词', '已阐明的；清晰的', 'clarified; explained'],
  ['رُخْصَة', 'rukhṣah', 'ر-خ-ص', '名词', '宽免；特许便利', 'dispensation; concession'],
  ['عَزِيمَة', 'ʿazīmah', 'ع-ز-م', '名词', '常规严格律例；坚定决心', 'strict original ruling; resolve'],
  ['مُكَلَّف', 'mukallaf', 'ك-ل-ف', '名词/形容词', '负有教法责任者（成年理智者）', 'legally accountable person'],
  ['تَكْلِيف', 'taklīf', 'ك-ل-ف', '名词', '教法责任；委托', 'legal obligation; accountability'],
  ['عُرْف', 'ʿurf', 'ع-ر-ف', '名词', '习惯；习俗惯例', 'custom; prevailing convention'],
  ['ضَرُورَة', 'ḍarūrah', 'ض-ر-ر', '名词', '紧急必需；迫不得已', 'necessity; exigency'],
  ['حَاجَة', 'ḥājah', 'ح-و-ج', '名词', '需要；需求', 'need; requirement'],
  ['قَاعِدَة', 'qāʿidah', 'ق-ع-د', '名词', '准则；规则；基础', 'maxim; rule; foundation'],

  // ===== 圣训学与传述系统（Hadith & Rijal） =====
  ['حَدِيث', 'ḥadīth', 'ح-د-ث', '名词/形容词', '圣训；谈话；现代的/新的', 'Hadith; speech; modern/new'],
  ['سَنَد', 'sanad', 'س-ن-د', '名词', '传述链；凭据；依靠', 'chain of transmission; support'],
  ['إِسْنَاد', 'isnād', 'س-ن-د', '名词', '传述系统；归属', 'chain of narrators; attribution'],
  ['مَتْن', 'matn', 'م-ت-ن', '名词', '圣训正文；原著正文（相对于注释）', 'main text (of hadith or treatise)'],
  ['رَاوٍ', 'rāwin', 'ر-و-ي', '名词', '传述者；叙述者', 'narrator; transmitter'],
  ['رِوَايَة', 'riwāyah', 'ر-و-ي', '名词', '传述；版本；小说', 'narration; transmission; novel'],
  ['صَحِيح', 'ṣaḥīḥ', 'ص-ح-ح', '形容词', '健全的（圣训）；正确的；真实的', 'authentic (ṣaḥīḥ); sound; correct'],
  ['حَسَن', 'ḥasan', 'ح-س-ن', '形容词', '优良的（圣训）；美好的', 'good (ḥasan); fair; fine'],
  ['ضَعِيف', 'ḍaʿīf', 'ض-ع-ف', '形容词', '薄弱的（圣训）；微弱的', 'weak (ḍaʿīf); feeble'],
  ['مَوْضُوع', 'mawḍūʿ', 'و-ض-ع', '形容词/名词', '伪造的（圣训）；主题；课题', 'fabricated (hadith); topic; subject'],
  ['مُتَوَاتِر', 'mutawātir', 'و-ت-ر', '形容词', '众传的（多人连续传述，绝无作伪可能）', 'mass-transmitted; recurrent'],
  ['آحَاد', 'āḥād', 'أ-ح-د', '名词(复)', '单传圣训；个位数', 'solitary reports (non-mutawātir)'],
  ['مُرْسَل', 'mursal', 'ر-س-ل', '形容词', '断层传述的（再传弟子直述先知）；被派遣的', 'incompletely transmitted (mursal); sent'],
  ['مُنْقَطِع', 'munqaṭiʿ', 'ق-ط-ع', '形容词', '中断的（传述链）', 'interrupted; broken chain'],
  ['مُتَّصِل', 'muttaṣil', 'و-ص-ل', '形容词', '连续不断的（传述链）；相连的', 'uninterrupted; connected'],
  ['مَرْفُوع', 'marfūʿ', 'ر-ف-ع', '形容词', '直溯先知的（圣训）；主格的（语法）', 'elevated to the Prophet; nominative'],
  ['مَوْقُوف', 'mawqūf', 'و-ق-ف', '形容词', '止于圣门弟子的（传述）；暂停的', 'attributed to a Companion; paused'],
  ['صَحَابِيّ', 'ṣaḥābiyy', 'ص-ح-ب', '名词', '圣门弟子', 'Companion of the Prophet'],
  ['صَحَابَة', 'ṣaḥābah', 'ص-ح-ب', '名词(复)', '众圣门弟子', 'the Companions'],
  ['تَابِعِيّ', 'tābiʿiyy', 'ت-ب-ع', '名词', '再传弟子（圣门弟子的学生）', 'Successor (Tābiʿī)'],
  ['إِمَام', 'imām', 'أ-م-م', '名词', '伊玛目；领拜人；大学者/权威领袖', 'Imam; leader; master scholar'],
  ['شَيْخ', 'shaykh', 'ش-ي-خ', '名词', '谢赫；长老；导师', 'scholar; master; elder'],
  ['حَافِظ', 'ḥāfiẓ', 'ح-ف-ظ', '名词', '哈菲兹（精通圣训或背诵全经的学者）；守护者', 'master hadith scholar; memorizer'],
  ['مُحَدِّث', 'muḥaddith', 'ح-د-ث', '名词', '圣训学家', 'hadith scholar'],
  ['ثِقَة', 'thiqah', 'و-ث-ق', '名词/形容词', '可靠的（传述者）；信任', 'trustworthy; reliable; confidence'],
  ['عَدَالَة', 'ʿadālah', 'ع-د-ل', '名词', '公正；品行端正', 'justice; uprightness; integrity'],
  ['ضَبْط', 'ḍabṭ', 'ض-ب-ط', '名词', '精准记忆与校勘；控制；标音校定', 'precision; accuracy; control'],
  ['مُتَّفَق', 'muttafaq', 'و-ف-ق', '形容词', '一致同意的；两圣训集共录的', 'agreed upon', 'متفق عليه：布哈里与穆斯林共录'],

  // ===== 功修与民事交易（Ibadat & Mu'amalat） =====
  ['طَهَارَة', 'ṭahārah', 'ط-ه-ر', '名词', '洁净；净礼', 'ritual purity; cleanliness'],
  ['وُضُوء', 'wuḍūʾ', 'و-ض-أ', '名词', '小净', 'ablution (wuḍūʾ)'],
  ['غُسْل', 'ghusl', 'غ-س-ل', '名词', '大净；沐浴', 'full ritual bath (ghusl)'],
  ['تَيَمُّم', 'tayammum', 'ي-م-م', '名词', '土净', 'dry ablution'],
  ['نَجَاسَة', 'najāsah', 'ن-ج-س', '名词', '污秽；不洁物', 'ritual impurity; filth'],
  ['صَلَاة', 'ṣalāh', 'ص-ل-و', '名词', '礼拜；祝福/祈祷', 'prayer (ṣalāh); blessing'],
  ['رَكْعَة', 'rakʿah', 'ر-ك-ع', '名词', '一拜（礼拜单元）', 'unit of prayer (rakʿah)'],
  ['سُجُود', 'sujūd', 'س-ج-د', '名词', '叩头；俯伏', 'prostration'],
  ['رُكُوع', 'rukūʿ', 'ر-ك-ع', '名词', '鞠躬', 'bowing (in prayer)'],
  ['قِيَام', 'qiyām', 'ق-و-م', '名词', '站立；立站礼拜；履行', 'standing; performing; night vigil'],
  ['خُشُوع', 'khushūʿ', 'خ-ش-ع', '名词', '谦恭专注；虔诚敬畏', 'humility; reverent focus'],
  ['أَذَان', 'adhān', 'أ-ذ-ن', '名词', '宣礼（唤礼）', 'call to prayer'],
  ['جَمَاعَة', 'jamāʿah', 'ج-م-ع', '名词', '集体；大众；群体', 'congregation; community; group'],
  ['جُمُعَة', 'jumuʿah', 'ج-م-ع', '名词', '聚礼日；星期五', 'Friday; congregational Friday prayer'],
  ['زَكَاة', 'zakāh', 'ز-ك-و', '名词', '天课；纯洁与增长', 'obligatory charity (zakāh); purity'],
  ['صَدَقَة', 'ṣadaqah', 'ص-د-ق', '名词', '施舍；慈善', 'voluntary charity; alms'],
  ['صَوْم', 'ṣawm', 'ص-و-م', '名词', '斋戒；克制', 'fasting; abstention'],
  ['صِيَام', 'ṣiyām', 'ص-و-م', '名词', '斋戒', 'fasting'],
  ['حَجّ', 'ḥajj', 'ح-ج-ج', '名词', '朝觐', 'pilgrimage (Ḥajj)'],
  ['عُمْرَة', 'ʿumrah', 'ع-م-ر', '名词', '副朝', 'lesser pilgrimage (ʿUmrah)'],
  ['طَوَاف', 'ṭawāf', 'ط-و-ف', '名词', '绕行（天房）', 'circumambulation'],
  ['نِيَّة', 'niyyah', 'ن-و-ي', '名词', '举意；动机；意图', 'intention; purpose'],
  ['دُعَاء', 'duʿāʾ', 'د-ع-و', '名词', '祈祷；祈求；呼唤', 'supplication; prayer; call'],
  ['ذِكْر', 'dhikr', 'ذ-ك-ر', '名词', '记念；赞念；提及', 'remembrance; mention'],
  ['مَسْجِد', 'masjid', 'س-ج-د', '名词', '清真寺', 'mosque'],
  ['بَيْع', 'bayʿ', 'ب-ي-ع', '名词', '买卖；交易', 'sale; trade; commerce'],
  ['شِرَاء', 'shirāʾ', 'ش-ر-ي', '名词', '购买', 'purchase; buying'],
  ['رِبَا', 'ribā', 'ر-ب-و', '名词', '高利贷；利息', 'usury; interest'],
  ['دَيْن', 'dayn', 'د-ي-ن', '名词', '债务', 'debt; loan'],
  ['قَرْض', 'qarḍ', 'ق-ر-ض', '名词', '借款；借贷', 'loan'],
  ['وَقْف', 'waqf', 'و-ق-ف', '名词', '瓦克夫（宗教慈善基金）；停顿', 'endowment; pause'],
  ['مِيرَاث', 'mīrāth', 'و-ر-ث', '名词', '遗产；继承', 'inheritance; legacy'],
  ['وَصِيَّة', 'waṣiyyah', 'و-ص-ي', '名词', '遗嘱；叮嘱', 'will; bequest; advice'],
  ['نِكَاح', 'nikāḥ', 'ن-ك-ح', '名词', '婚姻；婚约', 'marriage; matrimony'],
  ['طَلَاق', 'ṭalāq', 'ط-ل-ق', '名词', '离婚', 'divorce'],
  ['عَقْد', 'ʿaqd', 'ع-ق-د', '名词', '契约；合同；缔结', 'contract; agreement; decade'],
  ['شَهَادَة', 'shahādah', 'ش-ه-د', '名词', '作证；证词；殉道；证书', 'testimony; witness; martyrdom; degree'],
  ['مَال', 'māl', 'م-و-ل', '名词', '财产；金钱；资产', 'wealth; property; money'],
  ['مِلْك', 'milk', 'م-ل-ك', '名词', '所有权；财产', 'ownership; possession'],

  // ===== 著述结构、学术、语言与语法（Nahw/Sarf/Balaghah） =====
  ['كِتَاب', 'kitāb', 'ك-ت-ب', '名词', '书；经典；卷；书信', 'book; scripture; letter'],
  ['كُتُب', 'kutub', 'ك-ت-ب', '名词(复)', '书籍；典籍', 'books'],
  ['بَاب', 'bāb', 'ب-و-ب', '名词', '章；门类；大门', 'chapter; category; gate', 'باب في كذا：论某某之章'],
  ['فَصْل', 'faṣl', 'ف-ص-ل', '名词', '节；段落；区分；季节', 'section; distinction; season'],
  ['مَسْأَلَة', 'masʾalah', 'س-أ-ل', '名词', '问题；教法议题；课题', 'issue; question; legal case'],
  ['مَسَائِل', 'masāʾil', 'س-أ-ل', '名词(复)', '诸问题；议题集', 'issues; questions'],
  ['بَحْث', 'baḥth', 'ب-ح-ث', '名词', '研究；探讨；检索', 'research; discussion; search'],
  ['شَرْح', 'sharḥ', 'ش-ر-ح', '名词', '注释；讲解；阐明', 'commentary; explanation'],
  ['حَاشِيَة', 'ḥāshiyah', 'ح-ش-و', '名词', '旁注；复注；页边注', 'gloss; marginalia; supercommentary'],
  ['مُقَدِّمَة', 'muqaddimah', 'ق-د-م', '名词', '序言；导论；前提', 'introduction; preface; premise'],
  ['خَاتِمَة', 'khātimah', 'خ-ت-م', '名词', '结语；跋；结局', 'conclusion; epilogue; end'],
  ['فِهْرِس', 'fihris', '', '名词', '目录；索引', 'index; table of contents'],
  ['صَفْحَة', 'ṣafḥah', 'ص-ف-ح', '名词', '页；面', 'page'],
  ['مُجَلَّد', 'mujallad', 'ج-ل-د', '名词', '卷；册', 'volume; tome'],
  ['جُزْء', 'juzʾ', 'ج-ز-أ', '名词', '部分；卷/册；《古兰经》一卷', 'part; section; volume'],
  ['تَحْقِيق', 'taḥqīq', 'ح-ق-ق', '名词', '校勘；考证；实现', 'critical edition; verification; realization'],
  ['مُؤَلِّف', 'muʾallif', 'أ-ل-ف', '名词', '作者；著述者', 'author; compiler'],
  ['تَأْلِيف', 'taʾlīf', 'أ-ل-ف', '名词', '著作；编写', 'authorship; composition'],
  ['عِلْم', 'ʿilm', 'ع-ل-م', '名词', '知识；学问；科学', 'knowledge; science; scholarship', 'طلب العلم：求知'],
  ['عُلُوم', 'ʿulūm', 'ع-ل-م', '名词(复)', '各门学科；诸学问', 'sciences; branches of knowledge'],
  ['عَالِم', 'ʿālim', 'ع-ل-م', '名词', '学者；全知的', 'scholar; learned; all-knowing'],
  ['عُلَمَاء', 'ʿulamāʾ', 'ع-ل-م', '名词(复)', '众学者', 'scholars'],
  ['طَالِب', 'ṭālib', 'ط-ل-ب', '名词', '学生；求学者', 'student; seeker'],
  ['مُعَلِّم', 'muʿallim', 'ع-ل-م', '名词', '教师；传道授业者', 'teacher; instructor'],
  ['أُسْتَاذ', 'ustādh', '', '名词', '教授；导师；先生', 'professor; master; teacher'],
  ['تَعْلِيم', 'taʿlīm', 'ع-ل-م', '名词', '教育；教导', 'education; teaching'],
  ['مَعْرِفَة', 'maʿrifah', 'ع-ر-ف', '名词', '认识；认知；确指（语法）', 'knowledge; cognition; definite noun'],
  ['فَهْم', 'fahm', 'ف-ه-م', '名词', '理解；领悟', 'understanding; comprehension'],
  ['إِدْرَاك', 'idrāk', 'د-ر-ك', '名词', '感知；领会；觉察', 'perception; realization'],
  ['عَقْل', 'ʿaql', 'ع-ق-ل', '名词', '理智；理性；头脑', 'intellect; reason; mind'],
  ['فِكْر', 'fikr', 'ف-ك-ر', '名词', '思想；思考', 'thought; reflection'],
  ['نَظَر', 'naẓar', 'ن-ظ-ر', '名词', '审视；思辨考察；目光；有待商榷', 'reflection; examination; gaze', 'فيه نظر：此说有待商榷'],
  ['تَأَمُّل', 'taʾammul', 'أ-م-ل', '名词', '沉思；细察', 'contemplation; careful thought'],
  ['اسْتِنْبَاط', 'istinbāṭ', 'ن-ب-ط', '名词', '推演；提炼（律例或义理）', 'deduction; extraction of rulings'],
  ['مَعْنًى', 'maʿnan', 'ع-ن-ي', '名词', '含义；意义；概念', 'meaning; sense; concept'],
  ['مَعَانٍ', 'maʿānin', 'ع-ن-ي', '名词(复)', '诸含义；修辞语义学', 'meanings; semantics'],
  ['لَفْظ', 'lafẓ', 'ل-ف-ظ', '名词', '词语；措辞；字句', 'word; wording; expression'],
  ['كَلِمَة', 'kalimah', 'ك-ل-م', '名词', '词；话语；言辞', 'word; speech'],
  ['كَلَام', 'kalām', 'ك-ل-م', '名词', '言谈；话语；教义哲学（凯拉姆学）', 'speech; discourse; theology'],
  ['قَوْل', 'qawl', 'ق-و-ل', '名词', '言论；观点；说法', 'statement; saying; opinion', 'قوله تعالى：至高真主说'],
  ['عِبَارَة', 'ʿibārah', 'ع-ب-ر', '名词', '表达；语句；措辞', 'phrase; expression'],
  ['جُمْلَة', 'jumlah', 'ج-م-ل', '名词', '句子；总数', 'sentence; total', 'في الجملة：总体而言'],
  ['لُغَة', 'lughah', 'ل-غ-و', '名词', '语言；词源字面义', 'language; lexical meaning', 'لغة واصطلاحا：字面义与术语义'],
  ['اصْطِلَاح', 'iṣṭilāḥ', 'ص-ل-ح', '名词', '专业术语；约定俗成义', 'technical terminology; convention'],
  ['صَرْف', 'ṣarf', 'ص-ر-ف', '名词', '词法学（形态学）；花费；转向', 'morphology; spending; turning away'],
  ['بَلَاغَة', 'balāghah', 'ب-ل-غ', '名词', '修辞学；雄辩', 'rhetoric; eloquence'],
  ['بَيَان', 'bayān', 'ب-ي-ن', '名词', '阐明；声明；修辞明晰学', 'clarification; eloquence; statement'],
  ['اسْم', 'ism', 'س-م-و', '名词', '名词；名称；名字', 'noun; name'],
  ['فِعْل', 'fiʿl', 'ف-ع-ل', '名词', '动词；行为；动作', 'verb; action; deed'],
  ['حَرْف', 'ḥarf', 'ح-ر-ف', '名词', '字母；虚词；边缘', 'letter; particle; edge'],
  ['مُبْتَدَأ', 'mubtadaʾ', 'ب-د-أ', '名词', '起语（名词句主语）；开端', 'subject (of nominal sentence); beginning'],
  ['خَبَر', 'khabar', 'خ-ب-ر', '名词', '述语（谓语）；消息；传闻', 'predicate; news; report'],
  ['فَاعِل', 'fāʿil', 'ف-ع-ل', '名词', '主语（动作施事者）；行为者', 'subject (doer); agent'],
  ['مَفْعُول', 'mafʿūl', 'ف-ع-ل', '名词', '宾语（受事者）；效力', 'object; effect'],
  ['إِعْرَاب', 'iʿrāb', 'ع-ر-ب', '名词', '词尾语法变化；语法分析', 'grammatical inflection; parsing'],
  ['مُفْرَد', 'mufrad', 'ف-ر-د', '形容词/名词', '单数；单个词', 'singular; single word'],
  ['جَمْع', 'jamʿ', 'ج-م-ع', '名词', '复数；汇集；调和', 'plural; collection; reconciliation'],
  ['مُذَكَّر', 'mudhakkar', 'ذ-ك-ر', '形容词', '阳性的（语法）', 'masculine'],
  ['مُؤَنَّث', 'muʾannath', 'أ-ن-ث', '形容词', '阴性的（语法）', 'feminine'],
  ['مَصْدَر', 'maṣdar', 'ص-د-ر', '名词', '词根名词（动名词）；来源', 'verbal noun; source'],
  ['مِثَال', 'mithāl', 'م-ث-ل', '名词', '例子；榜样', 'example; model'],
  ['تَعْرِيف', 'taʿrīf', 'ع-ر-ف', '名词', '定义；介绍；确指', 'definition; identification'],
  ['تَقْسِيم', 'taqsīm', 'ق-س-م', '名词', '分类；划分', 'division; classification'],
  ['قِسْم', 'qism', 'ق-س-م', '名词', '类别；部分；部门', 'category; part; division'],
  ['نَوْع', 'nawʿ', 'ن-و-ع', '名词', '种类；类型', 'kind; type; species'],
  ['صِنْف', 'ṣinf', 'ص-ن-ف', '名词', '类别；品级', 'class; category; sort'],
  ['صِفَة', 'ṣifah', 'و-ص-ف', '名词', '属性；特征；定语形容词', 'attribute; quality; adjective'],
  ['حَال', 'ḥāl', 'ح-و-ل', '名词', '状态；情况；状语（语法）', 'state; condition; circumstantial clause'],
  ['شَأْن', 'shaʾn', 'ش-أ-ن', '名词', '事务；地位；情况', 'matter; affair; status'],
  ['أَمْر', 'amr', 'أ-م-ر', '名词', '事情；命令；权威', 'matter; command; affair', 'أولي الأمر：当权者/学者'],
  ['شَيْء', 'shayʾ', 'ش-ي-أ', '名词', '事物；东西', 'thing; something'],
  ['أَشْيَاء', 'ashyāʾ', 'ش-ي-أ', '名词(复)', '诸事物', 'things'],

  // ===== 高频经典动词（含常见过去式/现在式） =====
  ['قَالَ', 'qāla', 'ق-و-ل', '动词', '说；主张；认为', 'said; stated; held the view'],
  ['يَقُولُ', 'yaqūlu', 'ق-و-ل', '动词', '说；主张', 'says; states'],
  ['رَوَى', 'rawā', 'ر-و-ي', '动词', '传述；叙述', 'narrated; transmitted'],
  ['يَرْوِي', 'yarwī', 'ر-و-ي', '动词', '传述；叙述', 'narrates; transmits'],
  ['حَدَّثَ', 'ḥaddatha', 'ح-د-ث', '动词', '讲述；面授传述（圣训用语）', 'narrated; told directly'],
  ['أَخْبَرَ', 'akhbara', 'خ-ب-ر', '动词', '告知；传报（圣训用语）', 'informed; reported'],
  ['ذَكَرَ', 'dhakara', 'ذ-ك-ر', '动词', '提及；记念；陈述', 'mentioned; remembered; cited'],
  ['يَذْكُرُ', 'yadhkuru', 'ذ-ك-ر', '动词', '提及；记念', 'mentions; remembers'],
  ['بَيَّنَ', 'bayyana', 'ب-ي-ن', '动词', '阐明；说明；澄清', 'clarified; explained'],
  ['شَرَحَ', 'sharaḥa', 'ش-ر-ح', '动词', '解释；注释；使舒畅', 'explained; commented on'],
  ['فَسَّرَ', 'fassara', 'ف-س-ر', '动词', '注解；阐释', 'interpreted; explicated'],
  ['عَلِمَ', 'ʿalima', 'ع-ل-م', '动词', '知道；得知；通晓', 'knew; learned'],
  ['يَعْلَمُ', 'yaʿlamu', 'ع-ل-م', '动词', '知道；通晓', 'knows'],
  ['عَرَفَ', 'ʿarafa', 'ع-ر-ف', '动词', '认识；了解；知晓', 'knew; recognized'],
  ['يَعْرِفُ', 'yaʿrifu', 'ع-ر-ف', '动词', '认识；了解', 'knows; recognizes'],
  ['فَهِمَ', 'fahima', 'ف-ه-م', '动词', '理解；明白', 'understood'],
  ['أَرَادَ', 'arāda', 'ر-و-د', '动词', '想要；意图；意指', 'wanted; intended; meant'],
  ['يُرِيدُ', 'yurīdu', 'ر-و-د', '动词', '想要；意指', 'wants; intends'],
  ['شَاءَ', 'shāʾa', 'ش-ي-أ', '动词', '意欲；愿意', 'willed; wished', 'إن شاء الله：若真主意欲'],
  ['أَمَرَ', 'amara', 'أ-م-ر', '动词', '命令；嘱咐', 'commanded; ordered'],
  ['نَهَى', 'nahā', 'ن-ه-ي', '动词', '禁止；劝阻', 'forbade; prohibited'],
  ['وَجَبَ', 'wajaba', 'و-ج-ب', '动词', '成为必须；应当', 'became obligatory; must'],
  ['يَجِبُ', 'yajibu', 'و-ج-ب', '动词', '必须；应当', 'must; is obligatory'],
  ['جَازَ', 'jāza', 'ج-و-ز', '动词', '允许；合法；经过', 'was permissible; passed'],
  ['يَجُوزُ', 'yajūzu', 'ج-و-ز', '动词', '允许；可以', 'is permissible; may'],
  ['حَرُمَ', 'ḥaruma', 'ح-ر-م', '动词', '被禁止；非法', 'was forbidden; became unlawful'],
  ['صَحَّ', 'ṣaḥḥa', 'ص-ح-ح', '动词', '有效；成立；属实', 'was valid; proved authentic'],
  ['بَطَلَ', 'baṭala', 'ب-ط-ل', '动词', '无效；作废', 'became void; was invalidated'],
  ['ثَبَتَ', 'thabata', 'ث-ب-ت', '动词', '确凿证实；稳固成立', 'was established; proved authentic'],
  ['يَثْبُتُ', 'yathbutu', 'ث-ب-ت', '动词', '成立；证实', 'is established; stands firm'],
  ['دَلَّ', 'dalla', 'د-ل-ل', '动词', '表明；证明；指引', 'indicated; proved; guided'],
  ['يَدُلُّ', 'yadullu', 'د-ل-ل', '动词', '表明；指向；证明', 'indicates; proves'],
  ['أَجْمَعَ', 'ajmaʿa', 'ج-م-ع', '动词', '一致同意；达成公议', 'agreed unanimously; reached consensus'],
  ['اخْتَلَفَ', 'ikhtalafa', 'خ-ل-ف', '动词', '有分歧；不同', 'differed; disagreed'],
  ['اتَّفَقَ', 'ittafaqa', 'و-ف-ق', '动词', '达成一致；契合', 'agreed; concurred'],
  ['ذَهَبَ', 'dhahaba', 'ذ-ه-ب', '动词', '主张（某观点）；去；消失', 'held the view; went; departed'],
  ['يَذْهَبُ', 'yadhhabu', 'ذ-ه-ب', '动词', '主张；前去', 'holds the view; goes'],
  ['رَأَى', 'raʾā', 'ر-أ-ي', '动词', '看见；认为；主张', 'saw; opined; considered'],
  ['يَرَى', 'yarā', 'ر-أ-ي', '动词', '看见；认为', 'sees; considers'],
  ['ظَنَّ', 'ẓanna', 'ظ-ن-ن', '动词', '推测；以为；确信', 'thought; supposed; presumed'],
  ['عَمِلَ', 'ʿamila', 'ع-م-ل', '动词', '做；实践；遵行', 'worked; acted; practiced'],
  ['يَعْمَلُ', 'yaʿmalu', 'ع-م-ل', '动词', '做；实践', 'works; acts'],
  ['فَعَلَ', 'faʿala', 'ف-ع-ل', '动词', '做；实施', 'did; performed'],
  ['تَرَكَ', 'taraka', 'ت-ر-ك', '动词', '放弃；留下；不做', 'left; abandoned; omitted'],
  ['أَخَذَ', 'akhadha', 'أ-خ-ذ', '动词', '取；采纳；开始', 'took; adopted; began'],
  ['أَعْطَى', 'aʿṭā', 'ع-ط-و', '动词', '给予；赐予', 'gave; granted'],
  ['جَاءَ', 'jāʾa', 'ج-ي-أ', '动词', '来；记载有；出现', 'came; arrived; appeared (in text)'],
  ['أَتَى', 'atā', 'أ-ت-ي', '动词', '来到；带来；实施', 'came; brought; committed'],
  ['دَخَلَ', 'dakhala', 'د-خ-ل', '动词', '进入；归入（某范畴）', 'entered; fell under'],
  ['خَرَجَ', 'kharaja', 'خ-ر-ج', '动词', '出去；除外；脱离', 'went out; was excluded'],
  ['نَظَرَ', 'naẓara', 'ن-ظ-ر', '动词', '看；考察；审理', 'looked; examined; considered'],
  ['سَمِعَ', 'samiʿa', 'س-م-ع', '动词', '听见；聆听（受学）', 'heard; listened'],
  ['قَرَأَ', 'qaraʾa', 'ق-ر-أ', '动词', '阅读；诵读', 'read; recited'],
  ['كَتَبَ', 'kataba', 'ك-ت-ب', '动词', '写；规定；注定', 'wrote; prescribed; ordained'],
  ['حَفِظَ', 'ḥafiẓa', 'ح-ف-ظ', '动词', '背诵；保护；谨守', 'memorized; preserved; guarded'],
  ['طَلَبَ', 'ṭalaba', 'ط-ل-ب', '动词', '寻求；请求；要求', 'sought; requested; demanded'],
  ['سَأَلَ', 'saʾala', 'س-أ-ل', '动词', '询问；请求', 'asked; inquired'],
  ['أَجَابَ', 'ajāba', 'ج-و-ب', '动词', '回答；应答', 'answered; responded'],
  ['بَلَغَ', 'balagha', 'ب-ل-غ', '动词', '达到；传达；成年', 'reached; attained; came of age'],
  ['وَصَلَ', 'waṣala', 'و-ص-ل', '动词', '到达；连接；维系', 'arrived; connected; maintained'],
  ['رَجَعَ', 'rajaʿa', 'ر-ج-ع', '动词', '返回；归回；撤回观点', 'returned; reverted; referred back'],
  ['كَانَ', 'kāna', 'ك-و-ن', '残缺动词', '是；曾经；存在', 'was; existed; became'],
  ['يَكُونُ', 'yakūnu', 'ك-و-ن', '残缺动词', '是；成为', 'is; becomes'],
  ['صَارَ', 'ṣāra', 'ص-ي-ر', '残缺动词', '变成；成为', 'became; turned into'],
  ['لَيْسَ', 'laysa', '', '否定动词', '不是；没有', 'is not'],
  ['أَصْبَحَ', 'aṣbaḥa', 'ص-ب-ح', '残缺动词', '成为；到了早晨', 'became; entered morning'],
  ['جَعَلَ', 'jaʿala', 'ج-ع-ل', '动词', '使成为；置放；开始', 'made; placed; began'],
  ['وَجَدَ', 'wajada', 'و-ج-د', '动词', '找到；发现；存在', 'found; discovered; existed'],
  ['وُجِدَ', 'wujida', 'و-ج-د', '被动动词', '存在；被发现', 'existed; was found'],
  ['اسْتَدَلَّ', 'istadalla', 'د-ل-ل', '动词', '援引为证；举证论证', 'cited as evidence; deduced'],
  ['احْتَجَّ', 'iḥtajja', 'ح-ج-ج', '动词', '据以论证；抗议', 'argued using; cited as proof'],
  ['اعْتَمَدَ', 'iʿtamada', 'ع-م-د', '动词', '依据；采用；信赖', 'relied on; adopted'],
  ['اشْتَمَلَ', 'ishtamala', 'ش-م-ل', '动词', '包含；涵盖', 'included; comprised'],
  ['انْتَهَى', 'intahā', 'ن-ه-ي', '动词', '结束；引文至此结束（古典注疏常用 اهـ）', 'ended; concluded; end of quote'],
  ['ابْتَدَأَ', 'ibtadaʾa', 'ب-د-أ', '动词', '开始；起首', 'began; started'],
  ['خَلَقَ', 'khalaqa', 'خ-ل-ق', '动词', '创造', 'created'],
  ['أَنْزَلَ', 'anzala', 'ن-ز-ل', '动词', '降示；使下降', 'revealed; sent down'],
  ['أَرْسَلَ', 'arsala', 'ر-س-ل', '动词', '派遣；寄出', 'sent; dispatched'],
  ['هَدَى', 'hadā', 'ه-د-ي', '动词', '引导；指引正道', 'guided'],
  ['غَفَرَ', 'ghafara', 'غ-ف-ر', '动词', '宽恕；饶恕', 'forgave; pardoned'],
  ['رَحِمَ', 'raḥima', 'ر-ح-م', '动词', '慈悯；怜悯', 'had mercy on', 'رحمه الله：愿真主慈悯他'],
  ['رَضِيَ', 'raḍiya', 'ر-ض-و', '动词', '喜悦；满意', 'was pleased with', 'رضي الله عنه：愿真主喜悦他'],
  ['صَلَّى', 'ṣallā', 'ص-ل-و', '动词', '礼拜；赐福', 'prayed; sent blessings'],
  ['سَلَّمَ', 'sallama', 'س-ل-م', '动词', '致安；交出；承认接受', 'greeted with peace; handed over; conceded'],
  ['تَعَالَى', 'taʿālā', 'ع-ل-و', '动词', '至高无上（尊称真主）', 'Exalted is He'],

  // ===== 核心人物、身心、时空、社会与高频形容词 =====
  ['إِنْسَان', 'insān', 'أ-ن-س', '名词', '人；人类', 'human being; person'],
  ['نَاس', 'nās', 'أ-ن-س', '名词(复)', '人们；民众', 'people; mankind'],
  ['بَشَر', 'bashar', 'ب-ش-ر', '名词', '人类；凡人', 'humanity; mortals'],
  ['نَفْس', 'nafs', 'ن-ف-س', '名词', '自我；灵魂；生命；本人', 'self; soul; person', 'في نفسه：就其本身而言'],
  ['رُوح', 'rūḥ', 'ر-و-ح', '名词', '灵魂；精神', 'spirit; soul'],
  ['قَلْب', 'qalb', 'ق-ل-ب', '名词', '心；心灵；核心', 'heart; mind; core'],
  ['لِسَان', 'lisān', 'ل-س-ن', '名词', '舌头；语言', 'tongue; language'],
  ['عَيْن', 'ʿayn', 'ع-ي-ن', '名词', '眼睛；泉水；实体/本身', 'eye; spring; essence/itself', 'بعينه：正是它本身'],
  ['يَد', 'yad', 'ي-د-ي', '名词', '手；力量；控制权', 'hand; power; possession'],
  ['وَجْه', 'wajh', 'و-ج-ه', '名词', '面容；方面；理由；观点', 'face; aspect; manner; view', 'من وجهين：从两个方面'],
  ['رَأْس', 'raʾs', 'ر-أ-س', '名词', '头；首领；开端', 'head; chief; top'],
  ['رَجُل', 'rajul', 'ر-ج-ل', '名词', '男人；男子', 'man'],
  ['امْرَأَة', 'imraʾah', 'م-ر-أ', '名词', '女人；妻子', 'woman; wife'],
  ['وَلَد', 'walad', 'و-ل-د', '名词', '孩子；儿子；后代', 'child; son; offspring'],
  ['أَب', 'ab', 'أ-ب-و', '名词', '父亲；祖先', 'father; ancestor'],
  ['أُمّ', 'umm', 'أ-م-م', '名词', '母亲；根源', 'mother; source'],
  ['أَخ', 'akh', 'أ-خ-و', '名词', '兄弟；同胞', 'brother'],
  ['أُخْت', 'ukht', 'أ-خ-و', '名词', '姐妹', 'sister'],
  ['أَهْل', 'ahl', 'أ-ه-ل', '名词', '家属；成员；具备资格者', 'family; people of; worthy of', 'أهل العلم：学者们'],
  ['قَوْم', 'qawm', 'ق-و-م', '名词', '民族；群体；民众', 'people; nation; folk'],
  ['أُمَّة', 'ummah', 'أ-م-م', '名词', '民族；社群（乌玛）', 'community; nation (ummah)'],
  ['دَوْلَة', 'dawlah', 'د-و-ل', '名词', '国家；王朝', 'state; dynasty'],
  ['مَدِينَة', 'madīnah', 'م-د-ن', '名词', '城市；麦地那', 'city; Medina'],
  ['بَلَد', 'balad', 'ب-ل-د', '名词', '国家；乡土；城镇', 'country; town; land'],
  ['أَرْض', 'arḍ', 'أ-ر-ض', '名词', '大地；土地；地球', 'earth; land; ground'],
  ['سَمَاء', 'samāʾ', 'س-م-و', '名词', '天空；诸天', 'sky; heaven'],
  ['شَمْس', 'shams', 'ش-م-س', '名词', '太阳', 'sun'],
  ['قَمَر', 'qamar', 'ق-م-ر', '名词', '月亮', 'moon'],
  ['مَاء', 'māʾ', 'م-و-ه', '名词', '水', 'water'],
  ['لَيْل', 'layl', 'ل-ي-ل', '名词', '夜晚', 'night'],
  ['نَهَار', 'nahār', 'ن-ه-ر', '名词', '白昼；白天', 'daytime'],
  ['يَوْم', 'yawm', 'ي-و-م', '名词', '一天；日子；时代', 'day; era'],
  ['شَهْر', 'shahr', 'ش-ه-ر', '名词', '月；月份', 'month'],
  ['سَنَة', 'sanah', 'س-ن-و', '名词', '年；年份', 'year'],
  ['عَام', 'ʿām', 'ع-و-م', '名词', '年；岁', 'year'],
  ['زَمَان', 'zamān', 'ز-م-ن', '名词', '时间；时代', 'time; age; epoch'],
  ['وَقْت', 'waqt', 'و-ق-ت', '名词', '时间；时刻', 'time; period'],
  ['حِين', 'ḥīn', 'ح-ي-ن', '名词', '时候；时机', 'time; moment', 'حينئذ：届时；在那种情况下'],
  ['عُمْر', 'ʿumr', 'ع-م-ر', '名词', '寿命；年龄；一生', 'life; lifespan; age'],
  ['حَيَاة', 'ḥayāh', 'ح-ي-ي', '名词', '生命；生活', 'life'],
  ['مَوْت', 'mawt', 'م-و-ت', '名词', '死亡', 'death'],
  ['تَارِيخ', 'tārīkh', 'أ-ر-خ', '名词', '历史；日期', 'history; date'],
  ['عَدْل', 'ʿadl', 'ع-د-ل', '名词', '公正；正义', 'justice; fairness'],
  ['ظُلْم', 'ẓulm', 'ظ-ل-م', '名词', '不义；压迫；冤屈', 'injustice; oppression; wrongdoing'],
  ['خَيْر', 'khayr', 'خ-ي-ر', '名词/形容词', '善；好处；更好的', 'good; goodness; better'],
  ['شَرّ', 'sharr', 'ش-ر-ر', '名词/形容词', '恶；害处；更坏的', 'evil; harm; worse'],
  ['سَلَام', 'salām', 'س-ل-م', '名词', '和平；平安；问候', 'peace; safety; greeting'],
  ['أَمْن', 'amn', 'أ-م-ن', '名词', '安全；安宁', 'security; safety; peace'],
  ['قُوَّة', 'quwwah', 'ق-و-ي', '名词', '力量；能力；效力', 'strength; power; force'],
  ['عَمَل', 'ʿamal', 'ع-م-ل', '名词', '行为；工作；功修', 'deed; work; action'],
  ['طَرِيق', 'ṭarīq', 'ط-ر-ق', '名词', '道路；途径；传述途径', 'way; road; chain/path'],
  ['سَبِيل', 'sabīl', 'س-ب-ل', '名词', '道路；方式', 'path; way; cause', 'على سبيل المثال：举例而言'],
  ['غَايَة', 'ghāyah', 'غ-ي-ي', '名词', '目的；极致；终点', 'goal; ultimate limit'],
  ['نِهَايَة', 'nihāyah', 'ن-ه-ي', '名词', '终点；结局；极点', 'end; limit'],
  ['بِدَايَة', 'bidāyah', 'ب-د-أ', '名词', '开端；起始', 'beginning; start'],
  ['وُجُود', 'wujūd', 'و-ج-د', '名词', '存在；有', 'existence; presence'],
  ['عَدَم', 'ʿadam', 'ع-د-م', '名词', '不存在；缺乏；无', 'non-existence; absence; lack'],
  ['حَقِيقَة', 'ḥaqīqah', 'ح-ق-ق', '名词', '真相；本质；本义（非比喻）', 'truth; reality; literal sense'],
  ['مَجَاز', 'majāz', 'ج-و-ز', '名词', '比喻义；修辞转义', 'metaphor; figurative meaning'],
  ['كَبِير', 'kabīr', 'ك-ب-ر', '形容词', '大的；重大的；年长的', 'big; great; major'],
  ['صَغِير', 'ṣaghīr', 'ص-غ-ر', '形容词', '小的；年幼的；次要的', 'small; young; minor'],
  ['كَثِير', 'kathīr', 'ك-ث-ر', '形容词', '许多的；丰富的', 'many; much; numerous'],
  ['قَلِيل', 'qalīl', 'ق-ل-ل', '形容词', '少的；微小的', 'few; little; scarce'],
  ['عَظِيم', 'ʿaẓīm', 'ع-ظ-م', '形容词', '伟大的；巨大的；庄严的', 'great; mighty; immense'],
  ['جَلِيل', 'jalīl', 'ج-ل-ل', '形容词', '崇高的；尊贵的；显赫的', 'majestic; eminent; noble'],
  ['كَرِيم', 'karīm', 'ك-ر-م', '形容词', '尊贵的；慷慨的', 'noble; generous; honorable'],
  ['شَرِيف', 'sharīf', 'ش-ر-ف', '形容词', '高贵的；尊崇的', 'noble; honorable'],
  ['عَزِيز', 'ʿazīz', 'ع-ز-ز', '形容词', '尊严的；强大的；珍贵的', 'mighty; dear; precious'],
  ['حَكِيم', 'ḥakīm', 'ح-ك-م', '形容词', '至睿的；明智的；哲人', 'wise; sage'],
  ['قَدِير', 'qadīr', 'ق-د-ر', '形容词', '全能的；有能力的', 'all-powerful; capable'],
  ['رَحِيم', 'raḥīm', 'ر-ح-م', '形容词', '特慈的；仁慈的', 'merciful; compassionate'],
  ['غَفُور', 'ghafūr', 'غ-ف-ر', '形容词', '至赦的；宽容的', 'all-forgiving'],
  ['شَدِيد', 'shadīd', 'ش-د-د', '形容词', '严厉的；强烈的；坚固的', 'severe; intense; strong'],
  ['قَرِيب', 'qarīb', 'ق-ر-ب', '形容词', '近的；亲近的；相近的', 'near; close; akin'],
  ['بَعِيد', 'baʿīd', 'ب-ع-د', '形容词', '远的；牵强的（解释）', 'far; distant; far-fetched'],
  ['أَوَّل', 'awwal', 'أ-و-ل', '形容词/名词', '第一；最初的；先前的', 'first; initial; former'],
  ['آخِر', 'ākhir', 'أ-خ-ر', '形容词/名词', '最后的；末尾', 'last; final; end'],
  ['آخَر', 'ākhar', 'أ-خ-ر', '形容词', '另一个；其他的', 'other; another'],
  ['قَدِيم', 'qadīm', 'ق-د-م', '形容词', '古老的；原有的；永恒的', 'ancient; old; eternal'],
  ['جَدِيد', 'jadīd', 'ج-د-د', '形容词', '新的；近代的', 'new; recent'],
  ['كَامِل', 'kāmil', 'ك-م-ل', '形容词', '完整的；完美的', 'complete; perfect'],
  ['تَامّ', 'tāmm', 'ت-م-م', '形容词', '完备的；完全的', 'complete; full'],
  ['نَاقِص', 'nāqiṣ', 'ن-ق-ص', '形容词', '残缺的；不足的', 'incomplete; deficient'],
  ['وَاضِح', 'wāḍiḥ', 'و-ض-ح', '形容词', '清晰的；显明的', 'clear; evident'],
  ['بَيِّن', 'bayyin', 'ب-ي-ن', '形容词', '明显的；清楚的', 'clear; manifest'],
  ['خَفِيّ', 'khafiyy', 'خ-ف-ي', '形容词', '隐微的；暗藏的', 'hidden; subtle'],
  ['سَهْل', 'sahl', 'س-ه-ل', '形容词', '容易的；平缓的', 'easy; simple'],
  ['صَعْب', 'ṣaʿb', 'ص-ع-ب', '形容词', '困难的；艰深的', 'difficult; hard'],
  ['قَوِيّ', 'qawiyy', 'ق-و-ي', '形容词', '强有力的；确凿的', 'strong; forceful'],
  ['طَوِيل', 'ṭawīl', 'ط-و-ل', '形容词', '长的；久远的', 'long; lengthy'],
  ['قَصِير', 'qaṣīr', 'ق-ص-ر', '形容词', '短的；简短的', 'short; brief'],
  ['وَاسِع', 'wāsiʿ', 'و-س-ع', '形容词', '宽广的；博大的', 'wide; vast; expansive'],
  ['ضَيِّق', 'ḍayyiq', 'ض-ي-ق', '形容词', '狭窄的；紧迫的', 'narrow; tight'],
  ['قَطْعِيّ', 'qaṭʿiyy', 'ق-ط-ع', '形容词', '确定无疑的；绝对确证的', 'definitive; decisive; certain'],
  ['ظَنِّيّ', 'ẓanniyy', 'ظ-ن-ن', '形容词', '推定的；或然的（教法证据等级）', 'speculative; probabilistic'],
  ['ضَرُورِيّ', 'ḍarūriyy', 'ض-ر-ر', '形容词', '必然的；必需的；不证自明的', 'necessary; essential; self-evident'],
  ['مُمْكِن', 'mumkin', 'م-ك-ن', '形容词', '可能的；可行的', 'possible; feasible'],
  ['مُسْتَحِيل', 'mustaḥīl', 'ح-و-ل', '形容词', '不可能的；荒谬的', 'impossible'],
  ['مَشْهُور', 'mashhūr', 'ش-ه-ر', '形容词', '著名的；广传的（圣训/学派主流观点）', 'famous; well-known; prevalent view'],
  ['رَاجِح', 'rājiḥ', 'ر-ج-ح', '形容词', '占优的；最确凿可取的观点', 'preponderant; stronger opinion'],
  ['مَرْجُوح', 'marjūḥ', 'ر-ج-ح', '形容词', '较弱的；非主流观点', 'outweighed; weaker view'],
  ['مُعْتَبَر', 'muʿtabar', 'ع-ب-ر', '形容词', '被认可的；权威有效的', 'recognized; authoritative; valid'],
  ['وَاحِد', 'wāḥid', 'و-ح-د', '数词', '一；独一的', 'one; single'],
  ['اثْنَانِ', 'ithnāni', 'ث-ن-ي', '数词', '二；两个', 'two'],
  ['ثَلَاثَة', 'thalāthah', 'ث-ل-ث', '数词', '三', 'three'],
  ['أَرْبَعَة', 'arbaʿah', 'ر-ب-ع', '数词', '四', 'four'],
  ['خَمْسَة', 'khamsah', 'خ-م-س', '数词', '五', 'five'],
  ['سِتَّة', 'sittah', 'س-د-س', '数词', '六', 'six'],
  ['سَبْعَة', 'sabʿah', 'س-ب-ع', '数词', '七', 'seven'],
  ['ثَمَانِيَة', 'thamāniyah', 'ث-م-ن', '数词', '八', 'eight'],
  ['تِسْعَة', 'tisʿah', 'ت-س-ع', '数词', '九', 'nine'],
  ['عَشَرَة', 'ʿasharah', 'ع-ش-ر', '数词', '十', 'ten'],
  ['مِائَة', 'miʾah', 'م-أ-ي', '数词', '一百', 'one hundred'],
  ['أَلْف', 'alf', 'أ-ل-ف', '数词', '一千', 'one thousand'],
];

const ENGLISH_CORE_ROWS: readonly CompactLexRow[] = [
  ['abstract', '/ˈæb.strækt/', 'L. abstrahere', 'n./adj.', '摘要；抽象的', 'summary; conceptual'],
  ['academic', '/ˌæk.əˈdem.ɪk/', 'Gk. akademia', 'adj.', '学术的；学院的', 'scholarly; educational'],
  ['according', '/əˈkɔːr.dɪŋ/', '', 'prep.', '根据；按照', 'as stated by; in proportion to'],
  ['account', '/əˈkaʊnt/', '', 'n./v.', '叙述；解释；账目；占（比例）', 'narrative; explanation; consider'],
  ['accurate', '/ˈæk.jər.ət/', 'L. accuratus', 'adj.', '准确的；精确的', 'exact; free from error'],
  ['achieve', '/əˈtʃiːv/', '', 'v.', '实现；达到；完成', 'accomplish; attain'],
  ['acknowledge', '/əkˈnɒl.ɪdʒ/', '', 'v.', '承认；致谢；确认', 'admit; recognize'],
  ['acquire', '/əˈkwaɪər/', 'L. acquirere', 'v.', '获得；习得', 'obtain; gain'],
  ['adequate', '/ˈæd.ɪ.kwət/', 'L. adaequatus', 'adj.', '充分的；足够的', 'sufficient; satisfactory'],
  ['affect', '/əˈfekt/', 'L. afficere', 'v.', '影响；打动', 'influence; impact'],
  ['affirm', '/əˈfɜːrm/', 'L. affirmare', 'v.', '肯定；断言；证实', 'declare positively; confirm'],
  ['allegory', '/ˈæl.ɪ.ɡər.i/', 'Gk. allegoria', 'n.', '寓言；讽喻', 'symbolic narrative'],
  ['ambiguous', '/æmˈbɪɡ.ju.əs/', 'L. ambiguus', 'adj.', '含糊不清的；多义的', 'open to multiple interpretations'],
  ['analogy', '/əˈnæl.ə.dʒi/', 'Gk. analogia', 'n.', '类比；类推', 'comparison for explanation'],
  ['analysis', '/əˈnæl.ə.sɪs/', 'Gk. analysis', 'n.', '分析；解析', 'detailed examination'],
  ['ancient', '/ˈeɪn.ʃənt/', 'L. ante', 'adj.', '古代的；古老的', 'very old; antique'],
  ['approach', '/əˈprəʊtʃ/', '', 'n./v.', '方法；途径；接近', 'method; move closer to'],
  ['appropriate', '/əˈprəʊ.pri.ət/', 'L. appropriare', 'adj.', '恰当的；合适的', 'suitable; proper'],
  ['argument', '/ˈɑːr.ɡju.mənt/', 'L. argumentum', 'n.', '论点；论证；争论', 'reasoning; case; dispute'],
  ['aspect', '/ˈæs.pekt/', 'L. aspectus', 'n.', '方面；面貌', 'facet; feature'],
  ['assert', '/əˈsɜːrt/', 'L. asserere', 'v.', '断言；主张；维护', 'state firmly; maintain'],
  ['assess', '/əˈses/', 'L. assidere', 'v.', '评估；评价', 'evaluate; estimate'],
  ['assume', '/əˈsjuːm/', 'L. assumere', 'v.', '假定；承担', 'suppose; take on'],
  ['authentic', '/ɔːˈθen.tɪk/', 'Gk. authentikos', 'adj.', '真实的；可靠的；正统的', 'genuine; reliable'],
  ['authority', '/ɔːˈθɒr.ə.ti/', 'L. auctoritas', 'n.', '权威；依据；官方机构', 'power; authoritative source'],
  ['attribute', '/ˈæt.rɪ.bjuːt/', 'L. attribuere', 'n./v.', '属性；归因于', 'characteristic; ascribe to'],
  ['benefit', '/ˈben.ɪ.fɪt/', 'L. benefactum', 'n./v.', '益处；利益；受益', 'advantage; profit'],
  ['capacity', '/kəˈpæs.ə.ti/', 'L. capacitas', 'n.', '能力；容量；身份', 'ability; volume; role'],
  ['category', '/ˈkæt.ə.ɡər.i/', 'Gk. kategoria', 'n.', '类别；范畴', 'class; division'],
  ['cause', '/kɔːz/', 'L. causa', 'n./v.', '原因；事业；引起', 'reason; bring about'],
  ['certain', '/ˈsɜːr.tən/', 'L. certus', 'adj.', '确定的；某些', 'sure; specific'],
  ['chapter', '/ˈtʃæp.tər/', 'L. capitulum', 'n.', '章；回；时期', 'main division of a book'],
  ['chronicle', '/ˈkrɒn.ɪ.kəl/', 'Gk. khronos', 'n./v.', '编年史；记录', 'historical record'],
  ['cite', '/saɪt/', 'L. citare', 'v.', '引用；援引', 'quote; refer to as evidence'],
  ['clarify', '/ˈklær.ɪ.faɪ/', 'L. clarus', 'v.', '阐明；澄清', 'make clear'],
  ['classical', '/ˈklæs.ɪ.kəl/', 'L. classicus', 'adj.', '古典的；经典的', 'traditional; authoritative'],
  ['coherent', '/kəʊˈhɪə.rənt/', 'L. cohaerere', 'adj.', '连贯的；条理清晰的', 'logical; consistent'],
  ['commentary', '/ˈkɒm.ən.tər.i/', 'L. commentarius', 'n.', '注释；评论；经注', 'explanatory notes; exegesis'],
  ['community', '/kəˈmjuː.nə.ti/', 'L. communitas', 'n.', '社群；共同体；社区', 'group sharing common heritage'],
  ['compare', '/kəmˈpeər/', 'L. comparare', 'v.', '比较；对照', 'examine similarities and differences'],
  ['compile', '/kəmˈpaɪl/', 'L. compilare', 'v.', '汇编；编纂', 'assemble into a collection'],
  ['complex', '/ˈkɒm.pleks/', 'L. complexus', 'adj.', '复杂的；综合的', 'intricate; complicated'],
  ['comprehend', '/ˌkɒm.prɪˈhend/', 'L. comprehendere', 'v.', '理解；涵盖', 'grasp; understand'],
  ['concept', '/ˈkɒn.sept/', 'L. conceptum', 'n.', '概念；观念', 'abstract idea; notion'],
  ['conclude', '/kənˈkluːd/', 'L. concludere', 'v.', '得出结论；结束', 'infer; bring to an end'],
  ['condition', '/kənˈdɪʃ.ən/', 'L. condicio', 'n.', '条件；状况', 'prerequisite; state'],
  ['conduct', '/ˈkɒn.dʌkt/', 'L. conducere', 'n./v.', '行为；品行；进行', 'behavior; carry out'],
  ['confirm', '/kənˈfɜːrm/', 'L. confirmare', 'v.', '证实；确认', 'verify; establish truth'],
  ['conflict', '/ˈkɒn.flɪkt/', 'L. conflictus', 'n./v.', '冲突；分歧；抵触', 'clash; disagreement'],
  ['consensus', '/kənˈsen.səs/', 'L. consensus', 'n.', '共识；公议', 'general agreement'],
  ['consequence', '/ˈkɒn.sɪ.kwəns/', 'L. consequentia', 'n.', '后果；推论；重要性', 'result; outcome'],
  ['consider', '/kənˈsɪd.ər/', 'L. considerare', 'v.', '考虑；认为', 'think carefully about; regard'],
  ['consistent', '/kənˈsɪs.tənt/', 'L. consistere', 'adj.', '一致的；连贯的', 'compatible; steady'],
  ['constitute', '/ˈkɒn.stɪ.tjuːt/', 'L. constituere', 'v.', '构成；组成；制定', 'form; make up'],
  ['contemporary', '/kənˈtem.pər.ər.i/', 'L. con + tempus', 'adj./n.', '当代的；同时代的人', 'modern; living at the same time'],
  ['context', '/ˈkɒn.tekst/', 'L. contextus', 'n.', '上下文；语境；背景', 'surrounding text; setting'],
  ['contradict', '/ˌkɒn.trəˈdɪkt/', 'L. contra + dicere', 'v.', '反驳；与……矛盾', 'deny; be inconsistent with'],
  ['contrast', '/ˈkɒn.trɑːst/', 'L. contra + stare', 'n./v.', '对比；差异', 'marked difference'],
  ['contribute', '/kənˈtrɪb.juːt/', 'L. contribuere', 'v.', '贡献；促成；投稿', 'add to; help cause'],
  ['convention', '/kənˈven.ʃən/', 'L. conventio', 'n.', '惯例；习俗；公约', 'custom; accepted practice'],
  ['convey', '/kənˈveɪ/', '', 'v.', '传达；表达', 'communicate; express'],
  ['correspond', '/ˌkɒr.ɪˈspɒnd/', '', 'v.', '对应；符合；通信', 'match; be equivalent to'],
  ['criterion', '/kraɪˈtɪə.ri.ən/', 'Gk. kriterion', 'n.', '标准；准则', 'standard for judging'],
  ['critical', '/ˈkrɪt.ɪ.kəl/', 'Gk. kritikos', 'adj.', '关键的；批判性的；校勘的', 'crucial; analytical'],
  ['culture', '/ˈkʌl.tʃər/', 'L. cultura', 'n.', '文化；修养', 'arts, customs, and institutions'],
  ['custom', '/ˈkʌs.təm/', 'L. consuetudo', 'n.', '习俗；惯例', 'traditional practice'],
  ['debate', '/dɪˈbeɪt/', '', 'n./v.', '辩论；探讨', 'formal discussion; argue'],
  ['deduce', '/dɪˈdjuːs/', 'L. deducere', 'v.', '演绎；推论', 'infer logically'],
  ['define', '/dɪˈfaɪn/', 'L. definire', 'v.', '定义；界定', 'state the exact meaning'],
  ['demonstrate', '/ˈdem.ən.streɪt/', 'L. demonstrare', 'v.', '证明；论证；展示', 'prove clearly; show'],
  ['derive', '/dɪˈraɪv/', 'L. derivare', 'v.', '源于；推导；派生', 'originate from; obtain'],
  ['describe', '/dɪˈskraɪb/', 'L. describere', 'v.', '描述；刻画', 'depict in words'],
  ['determine', '/dɪˈtɜːr.mɪn/', 'L. determinare', 'v.', '决定；确定；查明', 'decide; ascertain'],
  ['develop', '/dɪˈvel.əp/', '', 'v.', '发展；展开；阐述', 'grow; elaborate'],
  ['devotion', '/dɪˈvəʊ.ʃən/', 'L. devotio', 'n.', '虔诚；奉献；挚爱', 'piety; deep dedication'],
  ['dialectic', '/ˌdaɪ.əˈlek.tɪk/', 'Gk. dialektike', 'n./adj.', '辩证法；思辨的', 'logical inquiry through dialogue'],
  ['dimension', '/daɪˈmen.ʃən/', 'L. dimensio', 'n.', '维度；方面；规模', 'aspect; measurable extent'],
  ['discourse', '/ˈdɪs.kɔːrs/', 'L. discursus', 'n.', '论述；话语；论文', 'written or spoken exposition'],
  ['distinction', '/dɪˈstɪŋk.ʃən/', 'L. distinctio', 'n.', '区分；差别；卓越', 'difference; eminence'],
  ['distinguish', '/dɪˈstɪŋ.ɡwɪʃ/', 'L. distinguere', 'v.', '区分；辨别', 'differentiate; recognize'],
  ['diverse', '/daɪˈvɜːrs/', 'L. diversus', 'adj.', '多样的；不同的', 'varied; distinct'],
  ['divine', '/dɪˈvaɪn/', 'L. divinus', 'adj.', '神圣的；天启的', 'of or relating to God'],
  ['doctrine', '/ˈdɒk.trɪn/', 'L. doctrina', 'n.', '教义；学说；原则', 'body of teachings; tenet'],
  ['document', '/ˈdɒk.ju.mənt/', 'L. documentum', 'n./v.', '文献；文件；记录', 'written record; substantiate'],
  ['domain', '/dəʊˈmeɪn/', 'L. dominium', 'n.', '领域；范围', 'sphere of knowledge or authority'],
  ['edition', '/ɪˈdɪʃ.ən/', 'L. editio', 'n.', '版本；校勘本', 'published version of a text'],
  ['element', '/ˈel.ɪ.mənt/', 'L. elementum', 'n.', '要素；成分', 'essential part; component'],
  ['elaborate', '/ɪˈlæb.ər.ət/', 'L. elaborare', 'v./adj.', '详述；精致复杂的', 'explain in detail; intricate'],
  ['emerge', '/ɪˈmɜːrdʒ/', 'L. emergere', 'v.', '出现；显现；兴起', 'come forth; become apparent'],
  ['emphasis', '/ˈem.fə.sɪs/', 'Gk. emphasis', 'n.', '强调；重点', 'special importance or stress'],
  ['empirical', '/ɪmˈpɪr.ɪ.kəl/', 'Gk. empeiria', 'adj.', '经验的；实证的', 'based on observation or experience'],
  ['encompass', '/ɪnˈkʌm.pəs/', '', 'v.', '包含；涵盖', 'include comprehensively'],
  ['ensure', '/ɪnˈʃʊər/', '', 'v.', '确保；保证', 'make certain'],
  ['entity', '/ˈen.tə.ti/', 'L. ens', 'n.', '实体；存在物', 'distinct independent being'],
  ['epistle', '/ɪˈpɪs.əl/', 'Gk. epistole', 'n.', '书信；论著体书信', 'formal letter or treatise'],
  ['equivalent', '/ɪˈkwɪv.əl.ənt/', 'L. aequus + valere', 'adj./n.', '等价的；对应物', 'equal in value or meaning'],
  ['essence', '/ˈes.əns/', 'L. essentia', 'n.', '本质；精髓', 'intrinsic nature; core'],
  ['establish', '/ɪˈstæb.lɪʃ/', 'L. stabilire', 'v.', '确立；建立；证实', 'set up; prove beyond doubt'],
  ['ethics', '/ˈeθ.ɪks/', 'Gk. ethikos', 'n.', '伦理学；道德准则', 'moral principles'],
  ['evaluate', '/ɪˈvæl.ju.eɪt/', '', 'v.', '评价；评估', 'assess value or validity'],
  ['evidence', '/ˈev.ɪ.dəns/', 'L. evidentia', 'n.', '证据；依据', 'proof; grounds for belief'],
  ['evident', '/ˈev.ɪ.dənt/', 'L. evidens', 'adj.', '明显的；显而易见的', 'plain; obvious'],
  ['examine', '/ɪɡˈzæm.ɪn/', 'L. examinare', 'v.', '审视；考察；检验', 'inspect closely; analyze'],
  ['exception', '/ɪkˈsep.ʃən/', 'L. exceptio', 'n.', '例外；除外', 'case not conforming to a rule'],
  ['exegesis', '/ˌek.sɪˈdʒiː.sɪs/', 'Gk. exegesis', 'n.', '经文注释；释经学', 'critical explanation of scripture'],
  ['explicit', '/ɪkˈsplɪs.ɪt/', 'L. explicitus', 'adj.', '明确的；明文的', 'stated clearly and plainly'],
  ['expression', '/ɪkˈspreʃ.ən/', 'L. expressio', 'n.', '表达；措辞；短语', 'phrasing; conveying of thought'],
  ['factor', '/ˈfæk.tər/', 'L. factor', 'n.', '因素；要素', 'contributing circumstance'],
  ['faith', '/feɪθ/', 'L. fides', 'n.', '信仰；信任；忠信', 'belief; trust; creed'],
  ['feature', '/ˈfiː.tʃər/', '', 'n./v.', '特征；特点；以……为特色', 'distinctive attribute'],
  ['framework', '/ˈfreɪm.wɜːrk/', '', 'n.', '框架；体系结构', 'supporting conceptual structure'],
  ['function', '/ˈfʌŋk.ʃən/', 'L. functio', 'n./v.', '功能；作用；运转', 'purpose; role; operate'],
  ['fundamental', '/ˌfʌn.dəˈmen.təl/', 'L. fundamentum', 'adj.', '根本的；基础的', 'basic; essential; primary'],
  ['general', '/ˈdʒen.ər.əl/', 'L. generalis', 'adj.', '普遍的；一般的；总体的', 'broad; universal; common'],
  ['genuine', '/ˈdʒen.ju.ɪn/', 'L. genuinus', 'adj.', '真正的；真诚的；真本的', 'authentic; sincere'],
  ['grammar', '/ˈɡræm.ər/', 'Gk. grammatike', 'n.', '语法；文法', 'structure of a language'],
  ['guidance', '/ˈɡaɪ.dəns/', '', 'n.', '引导；指导', 'direction; counsel'],
  ['heritage', '/ˈher.ɪ.tɪdʒ/', 'L. heres', 'n.', '遗产；传统', 'inherited cultural legacy'],
  ['historical', '/hɪˈstɒr.ɪ.kəl/', 'Gk. historia', 'adj.', '历史的；史学的', 'relating to past events'],
  ['hypothesis', '/haɪˈpɒθ.ə.sɪs/', 'Gk. hypothesis', 'n.', '假说；假设', 'proposed explanation'],
  ['identify', '/aɪˈden.tɪ.faɪ/', 'L. idem', 'v.', '识别；确认；认同', 'recognize; establish identity'],
  ['illustrate', '/ˈɪl.ə.streɪt/', 'L. illustrare', 'v.', '举例说明；阐明', 'clarify with examples'],
  ['impact', '/ˈɪm.pækt/', 'L. impactus', 'n./v.', '影响；冲击', 'strong effect'],
  ['implicit', '/ɪmˈplɪs.ɪt/', 'L. implicitus', 'adj.', '含蓄的；隐含的', 'implied though not directly stated'],
  ['imply', '/ɪmˈplaɪ/', 'L. implicare', 'v.', '暗示；意味着', 'suggest indirectly; entail'],
  ['indicate', '/ˈɪn.dɪ.keɪt/', 'L. indicare', 'v.', '表明；指出', 'point out; show'],
  ['individual', '/ˌɪn.dɪˈvɪdʒ.u.əl/', 'L. individuus', 'n./adj.', '个人；个体的', 'single person; separate'],
  ['infer', '/ɪnˈfɜːr/', 'L. inferre', 'v.', '推断；推论', 'deduce from evidence'],
  ['influence', '/ˈɪn.flu.əns/', 'L. influentia', 'n./v.', '影响；影响力', 'capacity to affect'],
  ['inherent', '/ɪnˈhɪə.rənt/', 'L. inhaerere', 'adj.', '固有的；内在的', 'intrinsic; built-in'],
  ['inquiry', '/ɪnˈkwaɪə.ri/', 'L. inquirere', 'n.', '探究；调查；质询', 'investigation; scholarly search'],
  ['instance', '/ˈɪn.stəns/', 'L. instantia', 'n.', '例子；事例', 'example; particular case'],
  ['intellect', '/ˈɪn.təl.ekt/', 'L. intellectus', 'n.', '理智；智力', 'faculty of reasoning'],
  ['intention', '/ɪnˈten.ʃən/', 'L. intentio', 'n.', '意图；举意；目的', 'aim; purpose'],
  ['interpret', '/ɪnˈtɜːr.prɪt/', 'L. interpretari', 'v.', '解释；阐释；口译', 'explain the meaning of'],
  ['issue', '/ˈɪʃ.uː/', '', 'n./v.', '议题；问题；颁布', 'topic of debate; publish'],
  ['judgment', '/ˈdʒʌdʒ.mənt/', 'L. judicare', 'n.', '判断；裁决；鉴赏力', 'decision; discernment'],
  ['jurisprudence', '/ˌdʒʊə.rɪsˈpruː.dəns/', 'L. jurisprudentia', 'n.', '法理学；教法学', 'philosophy and science of law'],
  ['justice', '/ˈdʒʌs.tɪs/', 'L. justitia', 'n.', '正义；公正；司法', 'fairness; righteousness'],
  ['justify', '/ˈdʒʌs.tɪ.faɪ/', 'L. justificare', 'v.', '证明正当；辩护', 'show to be right or reasonable'],
  ['knowledge', '/ˈnɒl.ɪdʒ/', '', 'n.', '知识；学问；认知', 'awareness; understanding; learning'],
  ['legacy', '/ˈleɡ.ə.si/', 'L. legatus', 'n.', '遗产；历史传承', 'something handed down'],
  ['legal', '/ˈliː.ɡəl/', 'L. legalis', 'adj.', '法律的；教法上的；合法的', 'relating to law; lawful'],
  ['legitimate', '/lɪˈdʒɪt.ɪ.mət/', 'L. legitimare', 'adj.', '合法的；正当的；合理的', 'lawful; justifiable'],
  ['literal', '/ˈlɪt.ər.əl/', 'L. litteralis', 'adj.', '字面的；逐字的', 'taking words in their basic sense'],
  ['literature', '/ˈlɪt.rə.tʃər/', 'L. litteratura', 'n.', '文学；文献资料', 'written works; scholarly writings'],
  ['logic', '/ˈlɒdʒ.ɪk/', 'Gk. logike', 'n.', '逻辑；推理方法', 'science of valid reasoning'],
  ['maintain', '/meɪnˈteɪn/', 'L. manu tenere', 'v.', '维持；主张；坚称', 'preserve; assert'],
  ['major', '/ˈmeɪ.dʒər/', 'L. major', 'adj.', '主要的；重大的', 'important; primary'],
  ['manifest', '/ˈmæn.ɪ.fest/', 'L. manifestus', 'adj./v.', '明显的；显现；表明', 'clear; display'],
  ['manuscript', '/ˈmæn.ju.skrɪpt/', 'L. manu scriptus', 'n.', '手稿；抄本', 'handwritten book or text'],
  ['maxim', '/ˈmæk.sɪm/', 'L. maxima', 'n.', '格言；教法准则', 'concise rule or principle'],
  ['meaning', '/ˈmiː.nɪŋ/', '', 'n.', '意义；含义；旨意', 'what is meant by a word or text'],
  ['mercy', '/ˈmɜːr.si/', 'L. merces', 'n.', '慈悯；仁慈；宽恕', 'compassion; clemency'],
  ['metaphor', '/ˈmet.ə.fər/', 'Gk. metaphora', 'n.', '隐喻；比喻', 'figurative expression'],
  ['method', '/ˈmeθ.əd/', 'Gk. methodos', 'n.', '方法；方法论', 'systematic procedure'],
  ['moral', '/ˈmɒr.əl/', 'L. moralis', 'adj./n.', '道德的；寓意', 'ethical; principle of right'],
  ['narrative', '/ˈnær.ə.tɪv/', 'L. narrare', 'n./adj.', '叙述；传述；故事', 'spoken or written account'],
  ['nature', '/ˈneɪ.tʃər/', 'L. natura', 'n.', '本质；本性；自然', 'inherent character; physical world'],
  ['necessary', '/ˈnes.ə.ser.i/', 'L. necessarius', 'adj.', '必要的；必然的', 'essential; indispensable'],
  ['notion', '/ˈnəʊ.ʃən/', 'L. notio', 'n.', '概念；观念；看法', 'conception; belief'],
  ['objective', '/əbˈdʒek.tɪv/', 'L. objectus', 'adj./n.', '客观的；目标', 'unbiased; aim'],
  ['obligation', '/ˌɒb.lɪˈɡeɪ.ʃən/', 'L. obligatio', 'n.', '义务；责任', 'moral or legal duty'],
  ['observe', '/əbˈzɜːrv/', 'L. observare', 'v.', '观察；遵守；评论', 'notice; adhere to; remark'],
  ['obtain', '/əbˈteɪn/', 'L. obtinere', 'v.', '获得；取得', 'acquire; get'],
  ['obvious', '/ˈɒb.vi.əs/', 'L. obvius', 'adj.', '显然的；显而易见的', 'easily perceived; clear'],
  ['occur', '/əˈkɜːr/', 'L. occurrere', 'v.', '发生；出现', 'happen; take place'],
  ['opinion', '/əˈpɪn.jən/', 'L. opinio', 'n.', '观点；意见；主张', 'view; judgment'],
  ['origin', '/ˈɒr.ɪ.dʒɪn/', 'L. origo', 'n.', '起源；由来；词源', 'beginning; source'],
  ['paradigm', '/ˈpær.ə.daɪm/', 'Gk. paradeigma', 'n.', '范式；典范', 'typical pattern or model'],
  ['particular', '/pəˈtɪk.jʊ.lər/', 'L. particularis', 'adj.', '特定的；具体的；特别的', 'specific; individual'],
  ['passage', '/ˈpæs.ɪdʒ/', '', 'n.', '段落；节选；通道', 'short extract from a text'],
  ['perceive', '/pərˈsiːv/', 'L. percipere', 'v.', '感知；理解；察觉', 'become aware of; discern'],
  ['period', '/ˈpɪə.ri.əd/', 'Gk. periodos', 'n.', '时期；时代；句号', 'span of time; era'],
  ['perspective', '/pərˈspek.tɪv/', 'L. perspicere', 'n.', '视角；观点；透视', 'point of view'],
  ['phenomenon', '/fɪˈnɒm.ɪ.nən/', 'Gk. phainomenon', 'n.', '现象；奇观', 'observable fact or event'],
  ['philosophy', '/fɪˈlɒs.ə.fi/', 'Gk. philosophia', 'n.', '哲学；思想体系', 'study of fundamental truth'],
  ['phrase', '/freɪz/', 'Gk. phrasis', 'n.', '短语；措辞', 'small group of words'],
  ['piety', '/ˈpaɪ.ə.ti/', 'L. pietas', 'n.', '虔诚；敬畏', 'devoutness; reverence'],
  ['potential', '/pəˈten.ʃəl/', 'L. potentia', 'adj./n.', '潜在的；潜力', 'latent capacity; possible'],
  ['practice', '/ˈpræk.tɪs/', 'Gk. praktike', 'n./v.', '实践；惯例；修行', 'actual application; custom'],
  ['precedent', '/ˈpres.ɪ.dənt/', 'L. praecedere', 'n.', '先例；前例', 'earlier example or ruling'],
  ['precise', '/prɪˈsaɪs/', 'L. praecisus', 'adj.', '精确的；严谨的', 'exact; accurate'],
  ['preface', '/ˈpref.əs/', 'L. praefatio', 'n.', '序言；前言', 'introductory statement'],
  ['premise', '/ˈprem.ɪs/', 'L. praemissa', 'n.', '前提；论据', 'previous statement serving as basis'],
  ['preserve', '/prɪˈzɜːrv/', 'L. praeservare', 'v.', '保存；保护；维护', 'keep intact; safeguard'],
  ['primary', '/ˈpraɪ.mər.i/', 'L. primarius', 'adj.', '首要的；原始的；第一手的', 'chief; original; fundamental'],
  ['principle', '/ˈprɪn.sə.pəl/', 'L. principium', 'n.', '原则；原理；准则', 'fundamental truth or rule'],
  ['prior', '/ˈpraɪ.ər/', 'L. prior', 'adj.', '先前的；优先的', 'earlier; preceding'],
  ['process', '/ˈprəʊ.ses/', 'L. processus', 'n.', '过程；流程', 'series of actions'],
  ['prohibit', '/prəˈhɪb.ɪt/', 'L. prohibere', 'v.', '禁止；阻止', 'forbid formally'],
  ['proof', '/pruːf/', 'L. probare', 'n.', '证明；证据', 'evidence establishing truth'],
  ['proper', '/ˈprɒp.ər/', 'L. proprius', 'adj.', '恰当的；正确的；固有的', 'appropriate; genuine'],
  ['proportion', '/prəˈpɔːr.ʃən/', 'L. proportio', 'n.', '比例；均衡', 'comparative relation'],
  ['propose', '/prəˈpəʊz/', 'L. proponere', 'v.', '提议；提出', 'put forward for consideration'],
  ['prophet', '/ˈprɒf.ɪt/', 'Gk. prophetes', 'n.', '先知', 'inspired messenger'],
  ['purpose', '/ˈpɜːr.pəs/', 'L. proponere', 'n.', '目的；意图；宗旨', 'intended aim or goal'],
  ['quality', '/ˈkwɒl.ə.ti/', 'L. qualitas', 'n.', '品质；属性；质量', 'distinctive attribute; standard'],
  ['rational', '/ˈræʃ.ən.əl/', 'L. rationalis', 'adj.', '理性的；合理的', 'based on reason'],
  ['reality', '/riˈæl.ə.ti/', 'L. realis', 'n.', '现实；真实；实相', 'state of things as they exist'],
  ['reason', '/ˈriː.zən/', 'L. ratio', 'n./v.', '理性；理由；推理', 'intellect; cause; think logically'],
  ['recognize', '/ˈrek.əɡ.naɪz/', 'L. recognoscere', 'v.', '认出；承认；认可', 'identify; acknowledge'],
  ['refer', '/rɪˈfɜːr/', 'L. referre', 'v.', '提及；指向；参考', 'mention; direct attention to'],
  ['reflect', '/rɪˈflekt/', 'L. reflectere', 'v.', '反映；反思；思考', 'mirror; meditate upon'],
  ['regard', '/rɪˈɡɑːrd/', '', 'v./n.', '看待；认为；敬重', 'consider; esteem'],
  ['reject', '/rɪˈdʒekt/', 'L. reicere', 'v.', '拒绝；驳斥', 'dismiss; refuse to accept'],
  ['relate', '/rɪˈleɪt/', 'L. relatus', 'v.', '联系；叙述；传述', 'connect; narrate'],
  ['relevant', '/ˈrel.ə.vənt/', 'L. relevare', 'adj.', '相关的；切题的', 'closely connected'],
  ['reliable', '/rɪˈlaɪ.ə.bəl/', '', 'adj.', '可靠的；可信赖的', 'trustworthy; dependable'],
  ['religion', '/rɪˈlɪdʒ.ən/', 'L. religio', 'n.', '宗教；信仰', 'system of faith and worship'],
  ['remain', '/rɪˈmeɪn/', 'L. remanere', 'v.', '保持；仍然；剩余', 'continue to be; stay'],
  ['remark', '/rɪˈmɑːrk/', '', 'n./v.', '评论；论述；注意到', 'comment; notice'],
  ['represent', '/ˌrep.rɪˈzent/', 'L. repraesentare', 'v.', '代表；象征；描绘', 'stand for; depict'],
  ['require', '/rɪˈkwaɪər/', 'L. requirere', 'v.', '需要；要求', 'need; demand'],
  ['research', '/rɪˈsɜːrtʃ/', '', 'n./v.', '研究；考证', 'systematic investigation'],
  ['resolve', '/rɪˈzɒlv/', 'L. resolvere', 'v./n.', '解决；决意；消解', 'settle; determination'],
  ['restrict', '/rɪˈstrɪkt/', 'L. restringere', 'v.', '限制；限定', 'limit; confine'],
  ['revelation', '/ˌrev.əˈleɪ.ʃən/', 'L. revelatio', 'n.', '启示；揭示', 'divine disclosure'],
  ['rhetoric', '/ˈret.ər.ɪk/', 'Gk. rhetorike', 'n.', '修辞学；雄辩术', 'art of effective expression'],
  ['ruling', '/ˈruː.lɪŋ/', '', 'n.', '裁决；教法律例', 'authoritative decision'],
  ['sacred', '/ˈseɪ.krɪd/', 'L. sacrare', 'adj.', '神圣的；庄严的', 'holy; revered'],
  ['scholar', '/ˈskɒl.ər/', 'Gk. skhole', 'n.', '学者；博学之士', 'learned specialist'],
  ['scripture', '/ˈskrɪp.tʃər/', 'L. scriptura', 'n.', '经典；圣典', 'sacred writings'],
  ['section', '/ˈsek.ʃən/', 'L. sectio', 'n.', '节；部分；章节', 'distinct part of a text'],
  ['semantic', '/sɪˈmæn.tɪk/', 'Gk. semantikos', 'adj.', '语义的', 'relating to meaning in language'],
  ['sense', '/sens/', 'L. sensus', 'n.', '意义；感官；意识', 'meaning; perception'],
  ['sequence', '/ˈsiː.kwəns/', 'L. sequentia', 'n.', '顺序；序列', 'ordered succession'],
  ['significant', '/sɪɡˈnɪf.ɪ.kənt/', 'L. significare', 'adj.', '重要的；意义重大的', 'noteworthy; meaningful'],
  ['similar', '/ˈsɪm.ɪ.lər/', 'L. similis', 'adj.', '相似的；类似的', 'resembling; alike'],
  ['source', '/sɔːrs/', 'L. surgere', 'n.', '来源；典籍出处；渊源', 'origin; primary text'],
  ['specific', '/spəˈsɪf.ɪk/', 'L. specificus', 'adj.', '具体的；特定的', 'clearly defined; particular'],
  ['spiritual', '/ˈspɪr.ɪ.tʃu.əl/', 'L. spiritus', 'adj.', '精神的；心灵的', 'of the soul or spirit'],
  ['standard', '/ˈstæn.dərd/', '', 'n./adj.', '标准；规范的', 'accepted benchmark'],
  ['statement', '/ˈsteɪt.mənt/', '', 'n.', '陈述；声明；论断', 'clear expression of a view'],
  ['status', '/ˈsteɪ.təs/', 'L. status', 'n.', '地位；状态；等级', 'standing; condition'],
  ['structure', '/ˈstrʌk.tʃər/', 'L. structura', 'n.', '结构；构造；体系', 'arrangement of parts'],
  ['subject', '/ˈsʌb.dʒekt/', 'L. subjectus', 'n./adj.', '主题；主语；学科', 'topic; grammatical subject'],
  ['subsequent', '/ˈsʌb.sɪ.kwənt/', 'L. subsequi', 'adj.', '随后的；后来的', 'following in time or order'],
  ['substance', '/ˈsʌb.stəns/', 'L. substantia', 'n.', '实质；本体；物质', 'essential matter; core'],
  ['sufficient', '/səˈfɪʃ.ənt/', 'L. sufficere', 'adj.', '足够的；充分的', 'enough; adequate'],
  ['summary', '/ˈsʌm.ər.i/', 'L. summa', 'n./adj.', '摘要；总结；简明的', 'brief statement of main points'],
  ['syntax', '/ˈsɪn.tæks/', 'Gk. syntaxis', 'n.', '句法；语法结构', 'arrangement of words in sentences'],
  ['system', '/ˈsɪs.təm/', 'Gk. systema', 'n.', '体系；系统；制度', 'organized whole'],
  ['term', '/tɜːrm/', 'L. terminus', 'n.', '术语；词语；期限', 'technical word; period'],
  ['testimony', '/ˈtes.tɪ.mə.ni/', 'L. testimonium', 'n.', '证词；见证', 'formal attestation'],
  ['text', '/tekst/', 'L. textus', 'n.', '文本；原文；正文', 'written work; original wording'],
  ['theology', '/θiˈɒl.ə.dʒi/', 'Gk. theologia', 'n.', '神学；教义学', 'study of the divine and creed'],
  ['theory', '/ˈθɪə.ri/', 'Gk. theoria', 'n.', '理论；学说', 'system of explanatory principles'],
  ['tradition', '/trəˈdɪʃ.ən/', 'L. traditio', 'n.', '传统；圣训传述', 'inherited custom or report'],
  ['translate', '/trænzˈleɪt/', 'L. transferre', 'v.', '翻译；转化', 'render into another language'],
  ['transmission', '/trænzˈmɪʃ.ən/', 'L. transmittere', 'n.', '传述；传播；传递', 'passing down of texts or reports'],
  ['treatise', '/ˈtriː.tɪs/', 'L. tractatus', 'n.', '专著；论文', 'formal systematic written work'],
  ['truth', '/truːθ/', '', 'n.', '真理；事实；真实', 'accordance with fact or reality'],
  ['ultimate', '/ˈʌl.tɪ.mət/', 'L. ultimus', 'adj.', '终极的；最终的', 'final; fundamental'],
  ['underlying', '/ˌʌn.dəˈlaɪ.ɪŋ/', '', 'adj.', '潜在的；根本的', 'fundamental; implicit'],
  ['universal', '/ˌjuː.nɪˈvɜːr.səl/', 'L. universalis', 'adj.', '普遍的；普世的', 'applicable everywhere'],
  ['valid', '/ˈvæl.ɪd/', 'L. validus', 'adj.', '有效的；成立的；确凿的', 'legally or logically sound'],
  ['value', '/ˈvæl.juː/', 'L. valere', 'n./v.', '价值；重视', 'worth; importance'],
  ['various', '/ˈveə.ri.əs/', 'L. varius', 'adj.', '各种各样的；不同的', 'diverse; several'],
  ['verify', '/ˈver.ɪ.faɪ/', 'L. verus + facere', 'v.', '核实；验证；考证', 'confirm truth or accuracy'],
  ['verse', '/vɜːrs/', 'L. versus', 'n.', '经文（节）；诗句', 'numbered line of scripture or poetry'],
  ['version', '/ˈvɜːr.ʃən/', 'L. versio', 'n.', '版本；传述异文', 'particular form or edition'],
  ['virtue', '/ˈvɜːr.tʃuː/', 'L. virtus', 'n.', '美德；德行；效力', 'moral excellence'],
  ['volume', '/ˈvɒl.juːm/', 'L. volumen', 'n.', '卷；册；体积', 'book forming part of a series'],
  ['wisdom', '/ˈwɪz.dəm/', '', 'n.', '智慧；哲理', 'sound judgment and insight'],
  ['witness', '/ˈwɪt.nəs/', '', 'n./v.', '见证人；目击；作证', 'observer; attest'],
];

const ARABIC_DIACRITICS_RE = /[\u064B-\u065F\u0670\u0640]/g;
const ARABIC_LETTER_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

function normalizeArabicKey(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^[\s"'`“”‘’«»()[\]{}<>,.;:!?؟،؛…—–-]+|[\s"'`“”‘’«»()[\]{}<>,.;:!?؟،؛…—–-]+$/g, '')
    .replace(ARABIC_DIACRITICS_RE, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ');
}

function normalizeEnglishKey(raw: string): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[^a-z]+|[^a-z'-]+$/g, '');
}

let arabicMap: Map<string, CompactLexRow> | null = null;
let englishMap: Map<string, CompactLexRow> | null = null;

function ensureMaps(): void {
  if (arabicMap && englishMap) return;
  arabicMap = new Map();
  for (const row of ARABIC_CORE_ROWS) {
    const key = normalizeArabicKey(row[0]);
    if (key && !arabicMap.has(key)) arabicMap.set(key, row);
    // Also index ة -> ه variant for classical OCR tolerance
    if (key.endsWith('ة')) {
      const alt = `${key.slice(0, -1)}ه`;
      if (!arabicMap.has(alt)) arabicMap.set(alt, row);
    }
  }
  englishMap = new Map();
  for (const row of ENGLISH_CORE_ROWS) {
    const key = normalizeEnglishKey(row[0]);
    if (key && !englishMap.has(key)) englishMap.set(key, row);
  }
}

/**
 * Generates ordered Arabic stem candidates by stripping compound proclitics & enclitics
 * while preserving stem integrity (min 2 letters for particles, 3 for derived nouns/verbs).
 */
export function generateArabicStemCandidates(rawWord: string): string[] {
  const base = normalizeArabicKey(rawWord);
  if (!base || !ARABIC_LETTER_RE.test(base)) return [];
  const out = new Set<string>([base]);

  const prefixes = [
    'وبال', 'وكال', 'وفال', 'ولل', 'فلل', 'وال', 'بال', 'كال', 'فال', 'لل', 'ال',
    'ول', 'وب', 'وك', 'فل', 'فب', 'فك', 'وس', 'فس', 'و', 'ف', 'ب', 'ل', 'ك', 'س',
  ];
  const suffixes = [
    'هما', 'هم', 'هن', 'كم', 'كن', 'ها', 'نا', 'ني', 'ات', 'ون', 'ين', 'ان', 'يه', 'ه', 'ك', 'ي',
  ];

  const prefixVariants = new Set<string>([base]);
  for (const p of prefixes) {
    if (base.startsWith(p)) {
      const rest = base.slice(p.length);
      if (rest.length >= 2) {
        prefixVariants.add(rest);
        out.add(rest);
        // Handle لل + word starting with ل (e.g., للغة -> لغة)
        if (p === 'لل' || p === 'ولل' || p === 'فلل') {
          const withLam = `ل${rest}`;
          prefixVariants.add(withLam);
          out.add(withLam);
        }
      }
    }
  }

  for (const variant of Array.from(prefixVariants)) {
    for (const s of suffixes) {
      if (variant.endsWith(s)) {
        const stem = variant.slice(0, -s.length);
        if (stem.length >= 3) {
          out.add(stem);
          // Classical Arabic construct/possessive ت -> ة restoration (e.g., رحمته -> رحمة, كتابته -> كتابة, صلاته -> صلاة)
          if (stem.endsWith('ت') && stem.length >= 4) {
            out.add(`${stem.slice(0, -1)}ة`);
          }
          // Restore ة when suffix dropped it (e.g., آيات -> آية)
          if (s === 'ات' && stem.length >= 2) {
            out.add(`${stem}ة`);
          }
        }
      }
    }
    // Single trailing ت (feminine/construct) -> ة
    if (variant.endsWith('ت') && variant.length >= 4) {
      out.add(`${variant.slice(0, -1)}ة`);
    }
  }

  return Array.from(out);
}

function generateEnglishStemCandidates(rawWord: string): string[] {
  const base = normalizeEnglishKey(rawWord);
  if (!base || base.length < 3) return [];
  const out = new Set<string>([base]);
  if (base.endsWith('ies') && base.length > 4) out.add(`${base.slice(0, -3)}y`);
  if (base.endsWith('es') && base.length > 4) out.add(base.slice(0, -2));
  if (base.endsWith('s') && !base.endsWith('ss') && base.length > 3) out.add(base.slice(0, -1));
  if (base.endsWith('ied') && base.length > 4) out.add(`${base.slice(0, -3)}y`);
  if (base.endsWith('ed') && base.length > 4) {
    out.add(base.slice(0, -2));
    out.add(base.slice(0, -1));
  }
  if (base.endsWith('ing') && base.length > 5) {
    out.add(base.slice(0, -3));
    out.add(`${base.slice(0, -3)}e`);
  }
  if (base.endsWith('ly') && base.length > 5) out.add(base.slice(0, -2));
  return Array.from(out);
}

/**
 * 0ms 纯本地核心词库查找（完全不走网络）。
 * 命中后立即返回包含标音/音标、词根、词性、中英释义与典型用法的完整词条。
 */
export function lookupOfflineCoreLexicon(rawWord: string, locale = 'zh'): OfflineLexiconHit | null {
  const clean = String(rawWord || '').trim();
  if (!clean) return null;
  ensureMaps();

  let row: CompactLexRow | undefined;
  if (ARABIC_LETTER_RE.test(clean)) {
    const candidates = generateArabicStemCandidates(clean);
    for (const c of candidates) {
      const hit = arabicMap!.get(c);
      if (hit) {
        row = hit;
        break;
      }
    }
  } else if (/^[A-Za-z][A-Za-z'-]{2,}$/.test(clean)) {
    const candidates = generateEnglishStemCandidates(clean);
    for (const c of candidates) {
      const hit = englishMap!.get(c);
      if (hit) {
        row = hit;
        break;
      }
    }
  }

  if (!row) return null;
  const [lemma, reading, root, pos, meaningZh, meaningEn, usage] = row;
  const meaning =
    locale === 'en'
      ? meaningEn || meaningZh
      : meaningEn
        ? `${meaningZh}（${meaningEn}）`
        : meaningZh;

  return {
    word: clean,
    lemma,
    reading,
    partOfSpeech: pos,
    root: root || undefined,
    meaning,
    usage: usage || undefined,
    partial: false,
    fromOfflineLexicon: true,
    sources: ['独一内置核心词库'],
  };
}

/** Fast check used by page prewarming so offline-covered words skip network requests completely. */
export function hasOfflineCoreLexiconEntry(rawWord: string): boolean {
  return lookupOfflineCoreLexicon(rawWord) !== null;
}
