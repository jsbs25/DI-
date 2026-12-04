import { Book } from '../src/types/index.ts';

export const SEED_BOOKS: Book[] = [
  {
    id: 'book_little_prince',
    title: '小王子 · The Little Prince',
    author: '安托万·德·圣埃克苏佩里 (Antoine de Saint-Exupéry)',
    category: 'literature',
    language: 'zh',
    year: '1943',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-little-prince.webp',
    description: '献给每一个曾经是孩子的大人：一段穿越 B-612 小行星、玫瑰、点灯人与狐狸的温柔寓言，中英双语典藏精读本。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'lp_ch1',
        title: '第一章 · 吞下大象的蟒蛇',
        content: `六岁那年，我在一本描写原始森林的书里，看见过一幅非常精彩的插画：一条大蟒蛇正在吞食一只野兽。书上写着：“蟒蛇把猎物整个吞进肚子里，连嚼都不嚼，随后就动弹不得，要整整睡上六个月来消化。”

那时候，我对丛林里的奇遇想了很久，于是用彩色铅笔画出了我的第一号作品。我把这幅杰作拿给大人们看，问他们看了以后会不会害怕。大人们回答说：“一顶帽子有什么好怕的？”

我画的根本不是帽子，而是一条正在消化大象的蟒蛇。为了能让大人们看懂，我只好又画了蟒蛇肚子的剖面图——大人们总是需要别人一遍又一遍地解释。

大人们劝我把画蟒蛇的精力收一收，不管画的是闭着肚子的还是剖开肚子的，不如多花点心思在地理、历史、算术和语法上。就这样，六岁那年，我放弃了成为伟大画家的辉煌前途。

长大以后，我改行学了开飞机，几乎飞遍了世界各地。每当我遇见一个看起来头脑还算清醒的大人，我就会拿出珍藏着的第一号作品试探他。可无论对方是男是女，回答永远都是：“这是一顶帽子。”于是我就不再跟他们谈论蟒蛇、原始森林或者星星了，只和他们聊桥牌、高尔夫、政治和领带。而他们则会非常高兴，觉得自己结识了一个如此通情达理的人。

"All grown-ups were once children... but only few of them remember it." — 每一个大人都曾经是孩子，只是很少有人还记得。`
      },
      {
        id: 'lp_ch2',
        title: '第二章 · 请给我画一只绵羊',
        content: `就这样，我孤孤单单地生活着，身边一直没有一个真正能够推心置腹交谈的人，直到六年前我在撒哈拉沙漠上空遭遇了一次迫降。我的发动机里有个零件坏了，机舱里既没有机械师，也没有乘客，我只好试着一个人完成那次艰难的修理。对我来说，这几乎是生死攸关的事，因为随身携带的饮用水最多只够维持八天。

第一天夜里，我睡在远离任何有人烟的地方足有一千英里的沙地上，比大海中央木筏上的遇难者还要孤独。所以你可以想象，当破晓时分一个细小而奇特的声音把我唤醒时，我有多么惊讶。

那个声音说：“请你……给我画一只绵羊！”

我像遭了雷击一样猛地站起身，使劲揉了揉眼睛，仔细端详着四周。我看见一个极其不寻常的小家伙，正一本正经地打量着我。在距离一切人烟一千英里的茫茫荒漠里，他既不像迷了路，也不像累坏了、饿坏了、渴坏了或吓坏了。

我画了几只绵羊，他都摇摇头：第一只病恹恹的，第二只长了角是公羊，第三只又太老了。我实在急着去修发动机，便草草画了一只带孔的木箱，对他说：“这就是箱子，你要的绵羊就在里面。”

让我大吃一惊的是，这位小小评判官的脸瞬间亮了起来：“这正是我想要的！你说，这只小羊需要吃很多草吗？”

“为什么这么问？”

“因为我住的地方非常小呀。”

就这样，我认识了小王子。`
      },
      {
        id: 'lp_ch3',
        title: '第三章 · 骄傲而脆弱的玫瑰',
        content: `在小王子的 B-612 号小行星上，本来一直长着一些非常简单的花，只有一层花瓣，不占地方，也不打扰任何人。可是有一天，不知从哪里飘来一颗种子，长出了一株与众不同的嫩芽。小王子一直守着它，它精心打扮了许多个清晨，一片一片仔细挑选着颜色，终于在一个日出时分缓缓绽放。

花朵打着哈欠说：“啊！我刚刚睡醒……真对不起……我的头发还乱蓬蓬的呢。”

小王子情不自禁地赞叹道：“你真美啊！”

花朵柔声回答：“是吗？我和太阳是同时出生的呢……”

其实她并不是一朵谦虚的花，但她却如此动人。她要求小王子每天用喷壶浇水，害怕穿堂风，于是要来一架屏风；到了晚上，还要扣上玻璃罩。小王子那时太年轻，不懂得该如何去爱她，他把她那些微不足道的赌气话当了真，心里渐渐变得非常难过。

后来他对我吐露心声：“我真不该听信她的话。永远不要光听花儿说些什么，要去看她，去闻她的芬芳。我的那朵玫瑰熏香了我的整颗星球，可我当时却不懂得享受这份幸福。我早该透过她那些笨拙的小伎俩，看到她心底的温柔。”

"It is the time you have wasted for your rose that makes your rose so important." — 正是你为你的玫瑰花费的时间，才使你的玫瑰变得如此重要。`
      },
      {
        id: 'lp_ch4',
        title: '第四章 · 星球旅途：点灯人与地理学家',
        content: `离开自己的小行星之后，小王子拜访了邻近的几颗小行星。第一颗星球上住着一位空有权威的国王，第二颗住着渴望掌声的爱慕虚荣者，第三颗住着为忘记羞愧而喝酒的酒鬼，第四颗住着忙于数算星星、声称拥有全宇宙的商人。小王子越发觉得，大人们真是奇怪极了。

第五颗星球最小，仅仅容得下一盏路灯和一个点灯人。那颗星球每分钟自转一圈，于是点灯人每隔一分钟就要点亮路灯、再熄灭路灯，一刻也不得停歇。

小王子肃然起敬：“也许这个人有些荒唐，但他不像国王、虚荣者和商人那样只顾着自己。当他点亮路灯时，仿佛又多生出一颗星星或一朵花；当他熄灭路灯时，又让星星或花朵安然入睡。这是一份很美的差事。既然美，那就真正有用。”

第六颗星球比前一颗大十倍，住着一位撰写巨著的老地理学家。可当小王子问起他的星球上有没有海洋、高山和河流时，老学者却回答：“我不知道，我不是探险家，我只记录永恒的事物——花朵太短暂了，我们从不把短暂的事物写进书里。”

小王子第一次听见“短暂”这个词，心头猛地一沉：他的玫瑰只有四根刺可以保护自己，而他却把她孤零零地留在了自己的星球上。`
      },
      {
        id: 'lp_ch5',
        title: '第五章 · 狐狸与驯养的秘密',
        content: `来到地球之后，小王子走进一座盛开着五千朵玫瑰的花园，他伤心极了——他以为自己拥有宇宙中独一无二的一朵花，却发现她不过是一朵再普通不过的玫瑰。他躺在草地上哭了起来。

就在这时，一只狐狸出现在苹果树下。

“你好，”狐狸说，“来和我一起玩吧，我心里好难过。”

“我不能和你玩，”小王子说，“我还没有被驯养呢。”

“‘驯养’是什么意思？”小王子问。

“这是一个早已被人遗忘的词，”狐狸轻声解释，“它的意思是‘建立羁绊’。对我来说，你现在不过是个和十万个小男孩一模一样的小男孩，我不需要你，你也不需要我。可如果你驯养了我，我们就彼此需要了。对我来说，你就是这世界上独一无二的；对你来说，我也是这世界上独一无二的。”

狐狸继续说道：“你看那边那片麦田了吗？我不吃面包，麦子对我一点用处也没有。但你有着金黄色的头发。一旦你驯养了我，那该有多美好啊！金色的麦浪会让我立刻想起你，我甚至会爱上风吹过麦田时的沙沙声。”

临别的时候，狐狸把自己的秘密送给了小王子：“只有用心去看，才能看清事物的本质；真正重要的东西，用眼睛是看不见的。你要永远对你所驯养的一切负责，你要对你的玫瑰负责。”

"One sees clearly only with the heart. Anything essential is invisible to the eyes."`
      },
      {
        id: 'lp_ch6',
        title: '第六章 · 沙漠深处的星光与水井',
        content: `我在沙漠里熬到了第八天，最后一口水也喝完了。小王子却对我说：“我也渴了……我们去找一口井吧。”

我们在寂静的月光下走了很久。沙丘在银色的光辉中微微起伏。小王子望着满天繁星说：“沙漠之所以美丽，是因为它在某个角落里藏着一口井。”

我忽然明白了沙漠神秘光泽的来源。不管是房子、星星，还是沙漠，让它们散发出动人光芒的，都是眼睛看不见的东西。当小王子走累了在我怀里睡着时，我觉得自己抱着一件无比珍贵、又无比易碎的宝物。

天色微明时，我们真的找到了一口井。那口井不像撒哈拉常见的沙坑，倒像是村庄里的古井，井台上竟然备着滑轮、水桶和绳索。辘轳在风里吱呀作响，像一面久睡初醒的风向标。小王子亲手拉起沉甸甸的水桶，我把水送到他唇边，他闭着眼睛喝了起来。那水比寻常的饮水甘甜得多——它诞生于星光下的跋涉、滑轮的吟唱与双手的劳作，是一份献给心灵的礼物。

临行前，小王子仰望夜空微笑着对我说：“当你夜晚仰望星空的时候，因为我住在其中的一颗星星上，因为我会在那颗星星上笑着，所以对你而言，就仿佛满天的星星都在微笑。你将拥有会笑的星星。”

如果你有一天旅行到非洲的沙漠，在星空下遇见一个金发、爱笑、对所有提问从不肯放弃的小男孩，请你一定要温柔地告诉我：他回来了。`
      }
    ]
  },
  {
    id: 'book_walden',
    title: '瓦尔登湖 · Walden',
    author: '亨利·戴维·梭罗 (Henry David Thoreau)',
    category: 'literature',
    language: 'zh',
    year: '1854',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-walden.webp',
    description: '在瓦尔登湖畔自建木屋独居两年零两个月，梭罗用清澈如湖水的文字记录下极简生活、阅读、自然观察与灵魂自由。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'wl_ch1',
        title: '第一章 · 我为何走进森林',
        content: `我独自居住在马萨诸塞州康科德城外的森林里，离任何邻居都有一英里远，住在一间我亲手建造在瓦尔登湖畔的小木屋中，完全靠双手的劳作谋生。

我之所以走进森林，是因为我希望审慎地生活，只去面对生命中最本质的事实，看看我是否能够领悟生活所要教给我的真谛，免得在我临终之际，才发现自己根本没有真正活过。

我不想去过那种并非真正生活的生活，生命是如此珍贵；我也不愿草率地顺从辞世，除非万不得已。我要深深地生活，把生命的全部精髓都吸吮出来；我要过得笃定而简朴，把一切不属于生命本身的东西统统驱逐出去，划出宽阔的边界，贴近地面仔细收割，把生活逼到墙角，将其简化到最纯粹的形态。

我们的生命总是被琐碎的细节一点点耗尽。简化，再简化！让你的事务缩减到两三件，而不是几百上千件；不要去数到一百万，数到六就够了，账目记在你的大拇指指甲盖上就绰绰有余。

"I went to the woods because I wished to live deliberately, to front only the essential facts of life."`
      },
      {
        id: 'wl_ch2',
        title: '第二章 · 清晨与万物苏醒',
        content: `每一个清晨都是一次愉悦的邀请，邀我让自己的生命与大自然本身一样质朴，我想也可以说，一样纯真。我像古希腊人一样虔诚地迎候黎明。我起得很早，在湖中沐浴——那是一种宗教仪式，也是我一天中所做的最美好的事之一。

早晨把英雄时代重新带回人间。当蚊虫在清晨的空气里嗡嗡作响，在房间里穿梭往来时，那声音对我的触动不亚于任何号角，它宣示着这片宇宙无穷的活力与生机。

清晨是一天中最令人难忘的时刻，是一切清醒的开端。唯有真正醒着的时候，黎明才会降临。未来还有更多的日子等待破晓，太阳不过是一颗晨星。

我们在白昼的喧嚣里往往陷入半梦半醒的惯性，把钟表的滴答声误认作生命的脉搏。然而当我坐在松木门槛上，听见松鼠在树梢轻跃，看见薄雾像白色的纱幔一样从湖面缓缓升起，我便感到一种超越时间的宁静。`
      },
      {
        id: 'wl_ch3',
        title: '第三章 · 阅读与人类永恒的经典',
        content: `在我的木屋书桌上，整个夏天都摊开着荷马的《伊利亚特》。真正的阅读需要我们像运动员一样全神贯注，把最清醒的晨光献给那些最值得反复咀嚼的著作。

书籍是世界珍藏的财富，是一代代人类与各个民族最值得继承的遗产。古典著作之所以能够穿越世纪而不朽，是因为它们记录了人类在最澄澈时刻发出的声音。

我们常常满足于浏览转瞬即逝的新闻碎片，却任由货架上最伟大的思想积满灰尘。有多少人曾因读到一本书而开启了生命的新纪元？真正的好书不是消遣的工具，而是一面明镜，照见我们内心尚未被唤醒的广阔天地。

"Books are the treasured wealth of the world and the fit inheritance of generations and nations."`
      },
      {
        id: 'wl_ch4',
        title: '第四章 · 独处与湖畔声响',
        content: `这是一个令人愉快的黄昏，整个身体仿佛化作单一的感官，每一寸毛孔都在呼吸着喜悦。我以奇异的自由穿梭于自然之中，成为她的一部分。

我从未找到过比独处更好的伴侣。大多数时候，当我们置身人群之中，反而比独自待在房间里还要孤独。思想或劳作的人，无论身在何处，始终都是独自一人的。孤独不能以人与人之间相隔多少英里来衡量。

夜色渐深时，湖面像一面深蓝色的琉璃镜，把天上的星群完整地收入怀中。偶尔有远处火车的汽笛声掠过树林，提醒着我现代工业的节奏；但很快，树影重新合拢，夜莺的清啼与湖水轻拍鹅卵石的节拍又成为天地间唯一的主角。

大自然最慷慨之处在于，她从不向倾听者收取门票。只要你肯放慢脚步，微风、松涛、雨滴与日光，都是免费而丰盛的盛宴。`
      },
      {
        id: 'wl_ch5',
        title: '第五章 · 冰封之湖与深沉丈量',
        content: `严冬降临时，人们纷纷议论瓦尔登湖深不见底。可我没有轻信传言，而是带着一根拴着铅锤的钓鱼线，在结冰的湖面上凿开冰洞，一尺一尺地测量湖水的深度。

我发现最深处恰恰位于湖面最大长度与最大宽度的交汇点——一百零二英尺。人们习惯于相信传说而不愿亲手丈量，就像我们在面对人生的恐惧与宏大命题时，往往在尚未试探之前就先望而却步。

我庆幸瓦尔登湖既有可以测量的清晰湖底，又始终保留着令人敬畏的幽深。只要人心中还存有对未知的好奇与亲身求证的勇气，严寒的冬日也能成为思想最清朗的季节。`
      },
      {
        id: 'wl_ch6',
        title: '第六章 · 春日解冻与结束语',
        content: `春天最先在铁路沿线的沙坡上显露踪迹。融化的沙土与冰雪顺着斜坡流淌下来，勾勒出类似树叶、藤蔓、血管与河流三角洲的纹路。大自然仿佛在用湿润的泥土向我们展示她创造万物时的草图——大地并非死寂的矿石，而是一首活生生、正在呼吸的诗歌。

当瓦尔登湖厚重的冰层发出雷鸣般的爆裂声，湛蓝的湖水重新拥抱阳光，冬日所有的沉重都在顷刻间化作轻盈的涟漪。

如果一个人没有与同伴保持同样的步调，也许是因为他听见了另一位鼓手的节拍。让他随着自己听见的乐声前进吧，无论那节拍是急促还是遥远。一个人如果自信地朝着自己梦想的方向迈进，努力去过自己想象中的生活，他就会在不经意间遇见意想不到的成功。

我离开森林，正如我当初走进森林一样有着同样充分的理由。也许我觉得自己还有好几种别样的人生要去体验，不能把全部时间都只用来过这一种。`
      }
    ]
  },
  {
    id: 'book_pride',
    title: '傲慢与偏见 · Pride and Prejudice',
    author: '简·奥斯汀 (Jane Austen)',
    category: 'literature',
    language: 'en',
    year: '1813',
    source: 'Project Gutenberg',
    formatType: 'text',
    coverImage: '/assets/library/cover-pride-prejudice.webp',
    description: '简·奥斯汀最具锋芒与温情的经典小说，围绕伊丽莎白与达西的误解与醒悟，细腻刻画人性、尊严与真挚爱情（英中精读版）。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'pp_ch1',
        title: 'Chapter 1 · A Truth Universally Acknowledged',
        content: `It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.

However little known the feelings or views of such a man may be on his first entering a neighbourhood, this truth is so well fixed in the minds of the surrounding families, that he is considered the rightful property of some one or other of their daughters.

"My dear Mr. Bennet," said his lady to him one day, "have you heard that Netherfield Park is let at last?"

Mr. Bennet replied that he had not.

"But it is," returned she; "for Mrs. Long has just been here, and she told me all about it."

Mr. Bennet made no answer.

"Do you not want to know who has taken it?" cried his wife impatiently.

"You want to tell me, and I have no objection to hearing it." This was invitation enough.

【中文导读】
凡是有财产的单身汉，必定需要娶位太太，这已经成了一条举世公认的真理。奥斯汀用轻快反讽的开篇，瞬间勾勒出朗伯恩镇的乡绅风情与班纳特夫妇鲜明有趣的性格反差。`
      },
      {
        id: 'pp_ch2',
        title: 'Chapter 3 · The Meryton Assembly',
        content: `Mr. Bingley had soon made himself acquainted with all the principal people in the room; he was lively and unreserved, danced every dance, was angry that the ball closed so early, and talked of giving one himself at Netherfield.

What a contrast did he present to his friend Mr. Darcy! Mr. Darcy soon drew the attention of the room by his fine, tall person, handsome features, noble mien, and the report which was in general circulation within five minutes after his entrance, of his having ten thousand a year.

The gentlemen pronounced him to be a fine figure of a man, the ladies declared he was much handsomer than Mr. Bingley, and he was looked at with great admiration for about half the evening, till his manners gave a disgust which turned the tide of his popularity; for he was discovered to be proud, to be above his company, and above being pleased.

Elizabeth Bennet had been obliged, by the scarcity of gentlemen, to sit down for two dances; and during part of that time, Mr. Darcy had been standing near enough for her to hear a conversation between him and Mr. Bingley, in which Darcy remarked that she was "tolerable, but not handsome enough to tempt me." Elizabeth remained with no very cordial feelings toward him, yet told the story with great spirit among her friends—for she had a lively, playful disposition, which delighted in anything ridiculous.`
      },
      {
        id: 'pp_ch3',
        title: 'Chapter 11 · Wit, Conversation, and Hidden Admiration',
        content: `"Your defect is a propensity to hate everybody," said Elizabeth with a quiet smile during an evening at Netherfield.

"And yours," replied Darcy with a steady gaze, "is wilfully to misunderstand them."

Beneath the sharp repartee, Darcy found himself increasingly captivated by the fine eyes and fearless intelligence of a woman who refused to flatter his rank or fortune. Unlike the polite conformity of London drawing rooms, Elizabeth met every remark with candour, irony, and quiet moral independence.`
      },
      {
        id: 'pp_ch4',
        title: 'Chapter 34 · The First Proposal at Hunsford',
        content: `"In vain I have struggled. It will not do. My feelings will not be repressed. You must allow me to tell you how ardently I admire and love you."

Elizabeth's astonishment was beyond expression. Yet as Darcy spoke more of his sense of her family's inferiority than of tenderness, pride clashed directly against wounded dignity. Elizabeth rejected him with unflinching honesty, accusing him of ruining her sister's happiness and acting without gentlemanly grace.

Both left the parlour shaken—each forced, for the first time, to confront the mirror held up by an equal mind.`
      },
      {
        id: 'pp_ch5',
        title: 'Chapter 36 · The Awakening of Understanding',
        content: `When Elizabeth read Mr. Darcy's letter for the second time, her astonishment gave way to reflection. Every line forced her to re-examine impressions she had once considered beyond doubt.

"How despicably have I acted!" she cried. "I, who have prided myself on my discernment! I, who have valued myself on my abilities! How humiliating is this discovery! Yet, how just a humiliation! Till this moment, I never knew myself."

True clarity often arrives not when we prove ourselves right, but when we find the courage to admit where our own pride and prejudice blinded us. From that quiet afternoon in the lane, both Darcy and Elizabeth began the honest work of seeing each other as they truly were.`
      },
      {
        id: 'pp_ch6',
        title: 'Chapter 58 · Walking Together Beyond Pride',
        content: `"You taught me a lesson, hard indeed at first, but most advantageous," said Mr. Darcy as they walked along the quiet country lane. "By you, I was properly humbled. I came to you without a doubt of my reception. You showed me how insufficient were all my pretensions to please a woman worthy of being pleased."

Elizabeth smiled gently and replied that they had both grown wiser through their mistakes—he in laying aside aloofness, and she in tempering hasty judgment.

The morning air was crisp, the hills stretched bright beneath an open sky, and what had begun in sharp wit and misunderstanding matured into an enduring partnership built on mutual respect.`
      }
    ]
  },
  {
    id: 'book_shakespeare_selected',
    title: '莎士比亚十四行诗与经典独白 · Shakespeare Selected',
    author: '威廉·莎士比亚 (William Shakespeare)',
    category: 'literature',
    language: 'en',
    year: '1609',
    source: 'Project Gutenberg',
    formatType: 'text',
    description: '收录《十四行诗》最脍炙人口的诗篇与《哈姆雷特》《皆大欢喜》《暴风雨》经典独白，英汉对照精读，感受文艺复兴语言的永恒光芒。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'shk_ch1',
        title: 'Sonnet 18 · Shall I Compare Thee to a Summer’s Day?',
        content: `Shall I compare thee to a summer’s day?
Thou art more lovely and more temperate:
Rough winds do shake the darling buds of May,
And summer’s lease hath all too short a date:
Sometime too hot the eye of heaven shines,
And often is his gold complexion dimm’d;
And every fair from fair sometime declines,
By chance, or nature’s changing course untrimm’d;
But thy eternal summer shall not fade,
Nor lose possession of that fair thou ow’st;
Nor shall death brag thou wander’st in his shade,
When in eternal lines to time thou grow’st:
So long as men can breathe, or eyes can see,
So long lives this, and this gives life to thee.

【文学精读】
莎士比亚以“夏日”起兴，却逐一拆解夏日的短暂与无常：五月狂风摇落嫩蕾，烈日灼热又易被云翳遮蔽。直到第九行笔锋一转（Volta）——“但你永恒的夏天永不凋零”。诗歌本身成为对抗时间流逝的方舟：只要世上还有人呼吸、还有眼睛凝望，诗行便赋予所爱之人不朽的生命。`
      },
      {
        id: 'shk_ch2',
        title: 'Sonnet 116 · Let Me Not to the Marriage of True Minds',
        content: `Let me not to the marriage of true minds
Admit impediments. Love is not love
Which alters when it alteration finds,
Or bends with the remover to remove:
O no! it is an ever-fixed mark
That looks on tempests and is never shaken;
It is the star to every wandering bark,
Whose worth’s unknown, although his height be taken.
Love’s not Time’s fool, though rosy lips and cheeks
Within his bending sickle’s compass come:
Love alters not with his brief hours and weeks,
But bears it out even to the edge of doom.

【文学精读】
“爱不是随变化而改变的爱，也不是随离弃而动摇的爱。”莎士比亚将真挚的爱比作暴风雨中巍然不动的灯塔与指引航船的北极星：人可以测量星辰的仰角，却永远无法穷尽它的价值。纵使时间挥舞镰刀带走青春容颜，真正的灵魂契合仍能经受岁月的考验。`
      },
      {
        id: 'shk_ch3',
        title: 'Hamlet · To Be, or Not to Be (Act III, Scene I)',
        content: `To be, or not to be, that is the question:
Whether ’tis nobler in the mind to suffer
The slings and arrows of outrageous fortune,
Or to take arms against a sea of troubles,
And by opposing end them. To die—to sleep,
No more; and by a sleep to say we end
The heart-ache and the thousand natural shocks
That flesh is heir to: ’tis a consummation
Devoutly to be wish’d. To die, to sleep;
To sleep, perchance to dream—ay, there’s the rub:
For in that sleep of death what dreams may come,
When we have shuffled off this mortal coil,
Must give us pause.

【文学精读】
这段世界戏剧史上最著名的独白，之所以震撼跨越四百年的读者，并不在于单纯的悲观，而在于它诚实袒露了人类在行动与犹豫、苦难与尊严之间的深层思索。哈姆雷特用密集的隐喻（命运的弹石箭矢、烦恼的沧海、尘世的躯壳）展现了理性意识觉醒时的壮阔与重负。`
      },
      {
        id: 'shk_ch4',
        title: 'As You Like It · All the World’s a Stage',
        content: `All the world’s a stage,
And all the men and women merely players;
They have their exits and their entrances,
And one man in his time plays many parts,
His acts being seven ages. At first, the infant,
Mewling and puking in the nurse’s arms.
Then the whining schoolboy, with his satchel
And shining morning face, creeping like snail
Unwillingly to school. And then the lover,
Sighing like furnace, with a woeful ballad
Made to his mistress’ eyebrow.

【文学精读】
在《皆大欢喜》的亚登森林里，忧郁的哲人雅克将人生比作七幕戏剧：从啼哭的婴孩、背着书包的少年、炽热的恋人、追逐荣誉的战士、沉稳的法官，直至返璞归真的暮年。这并非消极看破红尘，而是邀请读者带着一点超然的幽默感，认真演好当下的每一幕。`
      }
    ]
  },
  {
    id: 'book_daodejing',
    title: '道德经 · Dao De Jing',
    author: '老子 (Laozi)',
    category: 'philosophy',
    language: 'zh',
    year: 'c. 4th Century BC',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-daodejing.webp',
    description: '东方哲学的源头活水，五千言纵论天道自然、上善若水、致虚守静、反者道之动与无为而治，附现代白话精读与哲学洞察。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'ddj_ch1',
        title: '第一章 · 道可道，非常道',
        content: `道可道，非常道；名可名，非常名。
无名，天地之始；有名，万物之母。
故常无欲，以观其妙；常有欲，以观其徼。
此两者，同出而异名，同谓之玄。玄之又玄，众妙之门。

【现代精读】
能够用固定语言完全框定的规律，就不再是生生不息、永恒流转的终极之道；能够用有限概念封存的名称，也不再是涵盖万象的永恒之名。在尚未被切割命名之前，世界是浑然一体的本源；当人类赋予万物名字，千姿百态的秩序由此展开。

放下执念与功利之心，才能体会天地隐微的奥妙；带着好奇与关切去观察，才能看见万物运行的边界。有与无本是一体两面，深邃幽远，正是一切智慧与创造力的入口。`
      },
      {
        id: 'ddj_ch2',
        title: '第八章 · 上善若水',
        content: `上善若水。水善利万物而不争，处众人之所恶，故几于道。
居善地，心善渊，与善仁，言善信，政善治，事善能，动善时。
夫唯不争，故无尤。

【现代精读】
最高境界的善，就像自然界的水一样。水润泽万物，让草木生发、江河奔流，却从不与万物争抢功名，甘于流向人们往往忽视的低洼之处，因此最接近“道”的品格。

在生活与处世中，像水一样：选址顺应自然，心境像深潭般沉静澄澈，待人温和仁善，言语诚实守信，治理井井有条，做事发挥专长，行动把握恰当时机。正因为不陷入无谓的争斗与内耗，才能从容无怨、行稳致远。`
      },
      {
        id: 'ddj_ch3',
        title: '第十一章 · 有之以为利，无之以为用',
        content: `三十辐共一毂，当其无，有车之用。
埏埴以为器，当其无，有器之用。
凿户牖以为室，当其无，有室之用。
故有之以为利，无之以为用。

【现代精读】
三十根车辐汇聚在一个车毂上，正因为车毂中间留有空隙，车轮才得以转动；揉捏陶土制成器皿，正因为中间虚空，器皿才能盛放清水；开凿门窗建造房屋，正因为室内留白，人才得以居住。

实体的“有”提供结构与便利，而虚空的“无”才是真正发挥功用的空间。无论是建筑设计、艺术创作还是人生节奏，懂得“留白”，才能容纳呼吸与新的可能。`
      },
      {
        id: 'ddj_ch4',
        title: '第十六章 · 致虚极，守静笃',
        content: `致虚极，守静笃。万物并作，吾以观复。
夫物芸芸，各复归其根。归根曰静，静曰复命。复命曰常，知常曰明。
不知常，妄作凶。知常容，容乃公，公乃全，全乃天，天乃道，道乃久，没身不殆。

【现代精读】
让心灵达到极致的清澈虚明，让心神安住于深沉的宁静之中。看世间万物蓬勃生长、往来起伏，我们静观它们循环往复的节奏。纷繁喧嚣的万物，最终都会回归各自的根本；回归根本就是宁静，宁静就是回到生命的本真状态。

懂得恒常的规律，内心就拥有清明与包容；能包容，便能公正坦荡；公正坦荡，才能圆融周全、长久安宁。`
      },
      {
        id: 'ddj_ch5',
        title: '第三十三章 · 知人者智，自知者明',
        content: `知人者智，自知者明。
胜人者有力，自胜者强。
知足者富，强行者有志。
不失其所者久，死而不亡者寿。

【现代精读】
能够洞察他人的人是聪明的，能够真正看清自己的人才是通透光明的。能战胜对手的人拥有力量，能克制并超越自我弱点的人才是真正的强者。

懂得珍惜当下、内心知足的人才是真正富足的；坚定不移、持续践行理想的人才是真正有志气的。守住内心的安身立命之所，就能长久稳固；精神与价值能被后人铭记，便是真正的长寿。`
      },
      {
        id: 'ddj_ch6',
        title: '第四十章 · 反者道之动，弱者道之用',
        content: `反者道之动，弱者道之用。
天下万物生于有，有生于无。

【现代精读】
老子仅用短短二十一字，揭示了宇宙演化的核心辩证法：事物发展到极致必然向相反方向转化，顺应周期、懂得回返与平衡，正是道的运行方式；而看似柔弱、谦逊、不逞强斗狠的力量，恰恰是最持久、最具穿透力的作用方式。`
      },
      {
        id: 'ddj_ch7',
        title: '第六十四章 · 千里之行，始于足下',
        content: `其安易持，其未兆易谋；其脆易泮，其微易散。为之于未有，治之于未乱。
合抱之木，生于毫末；九层之台，起于累土；千里之行，始于足下。
民之从事，常于几成而败之。慎终如始，则无败事。

【现代精读】
局势安稳时容易维持，问题尚未显露苗头时最容易化解。参天大树是从细小的嫩芽长成的，九层高台是从一筐筐泥土筑起的，千里的远行是从脚下第一步开始的。

人们做事，往往在快要成功的时候因为松懈而功亏一篑。如果结尾的时候也能像刚开始那样专注审慎，便没有做不成的事。`
      }
    ]
  },
  {
    id: 'book_meditations',
    title: '沉思录 · Meditations',
    author: '马可·奥勒留 (Marcus Aurelius)',
    category: 'philosophy',
    language: 'zh',
    year: 'c. 170–180 AD',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-meditations.webp',
    description: '罗马皇帝在军帐灯火下写给自己的十二卷心灵日记，斯多葛哲学最澄澈的力量之源：掌控内心，安住当下，与宇宙秩序和谐共生。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'md_ch1',
        title: '卷二 · 清晨对自己的提醒',
        content: `清晨醒来时，先对自己说：今天我将遇到爱管闲事的人、忘恩负义的人、傲慢的人、狡诈的人、嫉妒的人和不合群的人。他们之所以如此，是因为他们分辨不清什么是真正的善与恶。

而我既然已经领悟了善的本质在于美，恶的本质在于丑，也明白了犯错的人在本性上与我同源——并非因为相同的血脉，而是因为我们共享同一种理性与神圣的火花——那么他们中的任何人都无法真正伤害我，因为没有人能把丑恶强加在我的灵魂之上。

你无法控制外界的风浪，但你永远拥有对自己心灵的绝对主权。认识到这一点，你便找到了真正的力量。

"You have power over your mind — not outside events. Realize this, and you will find strength."`
      },
      {
        id: 'md_ch2',
        title: '卷四 · 内心的城堡',
        content: `人们常常在乡间别墅、海滨或深山之中寻找隐居之所，你也曾同样渴望这样的去处。然而这其实是最寻常的误解，因为你随时随地都可以退回到你自己的心灵之中。

没有什么地方比一个人自己的灵魂更宁静、更少纷扰——尤其是当他内心蕴藏着清明而正确的信念，只要凝神一望，立刻就能恢复彻底的安宁。所谓安宁，无非就是心灵秩序的井然。

请时常赐予自己片刻这样的退隐，在那里更新自己。让你的原则简明而根本，只要想起它们，就能立刻洗去一切烦忧，让你平静地回到眼前的责任之中。

抹去多余的臆测，你就抹去了“我受了伤害”的念头；抹去了“我受了伤害”的念头，伤害本身也就随之消散了。`
      },
      {
        id: 'md_ch3',
        title: '卷五 · 成为顺应天性的行动者',
        content: `清晨当你赖在温暖的被窝里不想起身时，请随时准备好这样的念头：“我是为了履行一个人的天职而醒来的。既然我生来就是为了完成这些工作，为什么还要心生抱怨呢？难道我来到世上，只是为了躲在被子里取暖吗？”

看看那些小鸟、蚂蚁、蜘蛛与蜜蜂吧，它们各自勤勉地编织着属于自己的宇宙秩序。而你，竟不愿去做一个人类该做的事吗？

妨碍行动的障碍，本身会推进你的行动；横亘在道路上的阻碍，最终将成为道路本身。

"The impediment to action advances action. What stands in the way becomes the way."`
      },
      {
        id: 'md_ch4',
        title: '卷六 · 共同体与蜂群之善',
        content: `对整个蜂群无益的事，对单只蜜蜂也不会有益。我们生来是为了彼此协作，就像双手、双足、上下眼睑以及上下两排牙齿一样。互相倾轧违背了人类的天性。

如果有人能以事实和理性向我证明我的想法或做法有误，我将欣然改正。因为我所追寻的是真理，真理从未伤害过任何人；真正伤害人的，是对错误与无知的固执不放。

每天清晨与夜晚，不妨问自己：我今天所做的事，是为了满足一时的虚荣，还是真正增进了共同体的善意与清明？`
      },
      {
        id: 'md_ch5',
        title: '卷七 · 凝视群星与当下',
        content: `你的生命之光，取决于你思想的品质。不要再空谈一个好人应该是什么样子，直接去成为那样的人。

仰望星辰运转的轨迹吧，想象自己正与它们一同周行不息，并时常思索元素之间彼此流转的变化。这样的观照能够洗去尘世琐屑的尘埃。

不要把注意力浪费在已经流逝的昨天，也不要被尚未到来的明天搅乱心神。任何人所能失去的，永远只有“当下”这一刻——因为你无法失去你尚未拥有的未来，也无法失去早已逝去的过去。把眼前的这一刻做好，以正直、清明与善意度过它，这便足够圆满。`
      }
    ]
  },
  {
    id: 'book_zhuangzi',
    title: '庄子 · 逍遥游与秋水',
    author: '庄周 (Zhuangzi)',
    category: 'philosophy',
    language: 'zh',
    year: 'c. 3rd Century BC',
    source: 'Open Access',
    formatType: 'text',
    description: '中国文学与哲学中最瑰丽自由的想象篇章：北冥鲲鹏、庖丁解牛、河伯望洋、庄周梦蝶，带你飞出局促，拥抱浩瀚天地。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'zz_ch1',
        title: '内篇 · 逍遥游（北冥有鱼）',
        content: `北冥有鱼，其名为鲲。鲲之大，不知其几千里也；化而为鸟，其名为鹏。鹏之背，不知其几千里也；怒而飞，其翼若垂天之云。是鸟也，海运则将徙于南冥——南冥者，天池也。

《齐谐》者，志怪者也。《谐》之言曰：“鹏之徙于南冥也，水击三千里，抟扶摇而上者九万里，去以六月息者也。”野马也，尘埃也，生物之以息相吹也。天之苍苍，其正色邪？其远而无所至极邪？其视下也，亦若是则已矣。

【赏析】
庄子开篇便推开了一扇通向宇宙尺度的巨窗。大鹏振翅击水三千里、乘风直上九万里，从高空俯瞰人间，便如同我们在地面仰望苍茫青天。境界越开阔，越不会被眼前的得失与狭隘的评判所束缚——这便是“逍遥”的起点。`
      },
      {
        id: 'zz_ch2',
        title: '内篇 · 齐物论（庄周梦蝶）',
        content: `昔者庄周梦为胡蝶，栩栩然胡蝶也，自喻适志与！不知周也。俄然觉，则蘧蘧然周也。不知周之梦为胡蝶与，胡蝶之梦为周与？周与胡蝶，则必有分矣。此之谓物化。

【赏析】
这一段短短几十个字，成为了东方美学最具诗意的意象之一。当庄周梦见自己化作一只翩翩起舞的蝴蝶，轻盈自在、忘却尘俗烦恼；忽然醒来，又惊讶地发现自己仍是庄周。究竟是庄周在梦中变成了蝴蝶，还是蝴蝶在梦里变成了庄周？

庄子用轻灵的蝴蝶提醒我们：放下僵硬的我执，学会以更柔和、更开放的眼光看待世界与自我，你便能感受到万物相融的自由。`
      },
      {
        id: 'zz_ch3',
        title: '内篇 · 养生主（庖丁解牛）',
        content: `庖丁为文惠君解牛，手之所触，肩之所倚，足之所履，膝之所踦，砉然向然，奏刀騞然，莫不中音。合于《桑林》之舞，乃中《经首》之会。

庖丁释刀对曰：“臣之所好者道也，进乎技矣。始臣之解牛之时，所见无非牛者。三年之后，未尝见全牛也。方今之时，臣以神遇而不以目视，官知止而神欲行。依乎天理，批大郤，导大窾，因其固然……以无厚入有间，恢恢乎其于游刃必有余地矣！”

【赏析】
“以无厚入有间，游刃有余。”真正的大师不是靠蛮力硬劈，而是通过长期观察与体悟，彻底洞察事物内在的纹理与空隙，将技艺升华为艺术与心流。这既是养生的智慧，也是成事的至理。`
      },
      {
        id: 'zz_ch4',
        title: '外篇 · 秋水（望洋兴叹）',
        content: `秋水时至，百川灌河。泾流之大，两涘渚崖之间，不辩牛马。于是焉，河伯欣然自喜，以天下之美为尽在己。顺流而东行，至于北海。东面而视，不见水端。于是焉，河伯始旋其面目，望洋向若而叹。

北海若曰：“井蛙不可以语于海者，拘于虚也；夏虫不可以语于冰者，笃于时也；曲士不可以语于道者，束于教也。今尔出于崖涘，观于大海，乃知尔丑，尔将可与语大理矣。”

【赏析】
真正的成长，往往始于走出熟悉的河岸、亲眼看见更广阔的大海。承认自己的局限并非软弱，恰恰是走向真正大格局与真智慧的开始。`
      },
      {
        id: 'zz_ch5',
        title: '外篇 · 濠梁之辩（子非鱼）',
        content: `庄子与惠子游于濠梁之上。庄子曰：“鲦鱼出游从容，是鱼之乐也。”

惠子曰：“子非鱼，安知鱼之乐？”

庄子曰：“子非我，安知我不知鱼之乐？”

惠子曰：“我非子，固不知子矣；子固非鱼也，子之不知鱼之乐，全矣。”

庄子曰：“请循其本。子曰‘汝安知鱼乐’云者，既已知吾知之而问我，我知之濠上也。”

【赏析】
惠子讲求严密的逻辑推演，而庄子则以一颗敏锐喜悦的心与自然共鸣。当你站在阳光温暖的桥上，看着清澈溪水中的游鱼自在穿梭，内心涌起的欢喜不需要繁复的证明——你就在濠水之上，亲身感受到了这份快乐。`
      }
    ]
  },
  {
    id: 'book_republic',
    title: '理想国 · The Republic',
    author: '柏拉图 (Plato)',
    category: 'philosophy',
    language: 'en',
    year: 'c. 375 BC',
    source: 'Project Gutenberg',
    formatType: 'text',
    description: '西方哲学的奠基对话录：苏格拉底与友人深入探讨正义的本质、城邦治理、灵魂三元结构以及震撼千年的“洞穴之喻”。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'rep_ch1',
        title: 'Book I · The Nature of Justice',
        content: `I went down yesterday to the Piraeus with Glaucon the son of Ariston, that I might offer up my prayers to the goddess; and also because I wanted to see in what manner they would celebrate the festival, which was a new thing.

Socrates is challenged by Cephalus, Polemarchus, and Thrasymachus on what justice truly constitutes. Thrasymachus aggressively argues that "justice is nothing else than the interest of the stronger."

Socrates proceeds with patient dialectic inquiry: Does a true physician prescribe medicine for his own private gain or for the bodily well-being of the patient? Does a true captain steer the ship for himself, or for the safety of every voyager aboard? In like manner, no ruler or craftsman, insofar as he exercises his craft rightly, considers his own advantage alone, but the flourishing of those in his care. Justice is therefore not the tyranny of might, but the inner harmony of wisdom, courage, and moderation.`
      },
      {
        id: 'rep_ch2',
        title: 'Book IV · The Harmony of the Soul',
        content: `Socrates proposes that a city is simply the human soul writ large. Just as a healthy community balances wise counsel, steadfast guardianship, and productive craft, each individual soul contains three forces: reason (logos), spirit (thymos), and appetite (epithymia).

Justice within a person is not merely external compliance with law; it is an inward musical harmony where reason guides with foresight, spirit lends quiet courage, and desires are tempered rather than tyrannical. When these three elements work in concord, a human being becomes truly self-mastered and at peace.`
      },
      {
        id: 'rep_ch3',
        title: 'Book VII · The Allegory of the Cave',
        content: `And now, I said, let me show in a figure how far our nature is enlightened or unenlightened: Behold! human beings living in an underground den, which has a mouth open towards the light and reaching all along the den; here they have been from their childhood, and have their legs and necks chained so that they cannot move, and can only see before them.

Above and behind them a fire is blazing at a distance, and between the fire and the prisoners there is a raised way; and you will see, if you look, a low wall built along the way, like the screen which marionette players have in front of them, over which they show the puppets.

The prisoners see only their own shadows, or the shadows of one another, which the fire throws on the opposite wall of the cave. To them, the truth would be literally nothing but the shadows of the images.

When one prisoner is liberated and guided up the steep ascent into the open daylight, his eyes are dazzled at first; yet gradually he discerns reflections in water, then trees and mountains, then the night sky, and at last the Sun itself—the Form of the Good, the ultimate source of light, beauty, and truth.`
      },
      {
        id: 'rep_ch4',
        title: 'Book VII · Turning the Soul Toward Light',
        content: `Education, then, is not what some professors declare it to be—they say they can put knowledge into a soul which was not there before, as if putting sight into blind eyes.

Our inquiry shows rather that the power and capacity of learning already exists within the soul. Just as the eye cannot turn from darkness to light without turning the whole body, so the instrument of knowledge must be turned away from fleeting appearances until the soul is able to endure the contemplation of enduring truth.

Thus education is the art of turning the mind in the right direction—awakening curiosity, clarity, and responsibility for the common good.`
      }
    ]
  },
  {
    id: 'book_art_of_war',
    title: '孙子兵法 · The Art of War',
    author: '孙武 (Sun Tzu)',
    category: 'history',
    language: 'zh',
    year: 'c. 5th Century BC',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-art-of-war.webp',
    description: '世界兵学与战略思维的巅峰典籍：从“未战先算”“不战而屈人之兵”到“避实击虚、兵形象水”，蕴含跨越两千五百年的系统决策智慧。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'aow_ch1',
        title: '始计第一 · 五事七计，庙算先胜',
        content: `孙子曰：兵者，国之大事，死生之地，存亡之道，不可不察也。

故经之以五事，校之以计，而索其情：一曰道，二曰天，三曰地，四曰将，五曰法。道者，令民与上同意也，故可以与之死，可以与之生，而不畏危。天者，阴阳、寒暑、时制也。地者，远近、险易、广狭、死生也。将者，智、信、仁、勇、严也。法者，曲制、官道、主用也。

夫未战而庙算胜者，得算多也；未战而庙算不胜者，得算少也。多算胜，少算不胜，而况于无算乎！吾以此观之，胜负见矣。

【战略启示】
真正的胜算往往早在行动开始之前就已决定。在开启任何重要事业之前，冷静盘点愿景共识（道）、时代趋势（天）、环境条件（地）、核心领导力（将）与组织制度（法），胜负格局自然清晰可见。`
      },
      {
        id: 'aow_ch2',
        title: '作战第二 · 兵贵胜，不贵久',
        content: `孙子曰：凡用兵之法，驰车千驷，革车千乘，带甲十万，千里馈粮，则内外之费，宾客之用，胶漆之材，车甲之奉，日费千金，然后十万之师举矣。

其用战也贵胜，久则钝兵挫锐，攻城则力屈，久暴师则国用不足。夫钝兵挫锐，屈力殚货，则诸侯乘其弊而起，虽有智者，不能善其后矣。故兵闻拙速，未睹巧之久也。夫兵久而国利者，未之有也。

【战略启示】
任何长期消耗战都会悄然侵蚀士气与资源。卓越的决策者懂得计算隐性成本与时间窗口，用清晰果断的节奏赢得先机，而非陷入无休止的拉锯内耗。`
      },
      {
        id: 'aow_ch3',
        title: '谋攻第三 · 不战而屈人之兵',
        content: `夫用兵之法，全国为上，破国次之；全军为上，破军次之。是故百战百胜，非善之善者也；不战而屈人之兵，善之善者也。

故上兵伐谋，其次伐交，其次伐兵，其下攻城。攻城之法，为不得已。

故曰：知彼知己，百战不殆；不知彼而知己，一胜一负；不知彼，不知己，每战必殆。

【战略启示】
最高明的智慧不是硬碰硬地消耗彼此，而是通过洞见全局、建立合作与精准谋划，以最小代价达成最圆满的结果。既看清外部格局，也诚实了解自身边界，才能立于不败之地。`
      },
      {
        id: 'aow_ch4',
        title: '军形第四 · 先为不可胜',
        content: `孙子曰：昔之善战者，先为不可胜，以待敌之可胜。不可胜在己，可胜在敌。故善战者，能为不可胜，不能使敌之必可胜。故曰：胜可知，而不可为。

善战者之胜也，无智名，无勇功。故其战胜不忒。不忒者，其所措必胜，胜已败者也。故善战者，立于不败之地，而不失敌之败也。

【战略启示】
先把自己的根基打牢，做到稳健、扎实、无懈可击（不可胜在己），然后耐心等待最佳时机到来。真正的高手追求的不是惊险翻盘，而是步步为营、水到渠成的确定性。`
      },
      {
        id: 'aow_ch5',
        title: '兵势第五 · 奇正相生，如转圆石',
        content: `凡战者，以正合，以奇胜。故善出奇者，无穷如天地，不竭如江河。终而复始，日月是也。死而复生，四时是也。

激水之疾，至于漂石者，势也；鸷鸟之疾，至于毁折者，节也。是故善战者，其势险，其节短。势如扩弩，节如发机。

故善战人之势，如转圆石于千仞之山者，势也。

【战略启示】
以稳健常规建立基本盘（正），以出人意料的创新打开突破口（奇）。借势而为、把握节奏，就能以小博大，如圆石自千仞高山顺势滚落，势不可挡。`
      },
      {
        id: 'aow_ch6',
        title: '虚实第六 · 兵形象水，因敌变化',
        content: `夫兵形象水，水之形，避高而趋下；兵之形，避实而击虚。水因地而制流，兵因敌而制胜。

故兵无常势，水无常形，能因敌变化而取胜者，谓之神。故五行无常胜，四时无常位，日有短长，月有死生。

【战略启示】
世界与市场永远在流动变化，没有一成不变的固定招式。像水流顺应山川地形一样，根据真实形势灵活调整策略，把精力聚焦在最关键的突破口上，便是活用的最高境界。`
      }
    ]
  },
  {
    id: 'book_shiji_selected',
    title: '史记 · 人物列传与太史公自序',
    author: '司马迁 (Sima Qian)',
    category: 'history',
    language: 'zh',
    year: 'c. 94 BC',
    source: 'Open Access',
    formatType: 'text',
    description: '“史家之绝唱，无韵之离骚。”精选《管晏列传》《廉颇蔺相如列传》《太史公自序》，在风云人物的抉择中感受“究天人之际，通古今之变”的史学气象。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'sj_ch1',
        title: '管晏列传 · 生我者父母，知我者鲍子',
        content: `管仲夷吾者，颍上人也。少时常与鲍叔牙游，鲍叔知其贤。管仲贫困，常欺鲍叔，鲍叔终善遇之，不以为言。已而鲍叔事齐公子小白，管仲事公子纠。及小白立为桓公，公子纠死，管仲囚焉。鲍叔遂进管仲。管仲既用，任政于齐，齐桓公以霸，九合诸侯，一匡天下，管仲之谋也。

管仲曰：“吾始困时，尝与鲍叔贾，分财利多自与，鲍叔不以我为贪，知我贫也。吾尝为鲍叔谋事而更穷困，鲍叔不以我为愚，知时有利不利也……生我者父母，知我者鲍子也。”

【史学精读】
司马迁写管仲，并不只炫耀其治国霸业，反而将最动人的笔墨留给“管鲍之交”。真正的知己不是锦上添花的附和，而是在你落魄、受挫、不被世人理解时，依然看穿你内在的志向与格局。`
      },
      {
        id: 'sj_ch2',
        title: '廉颇蔺相如列传 · 完璧归赵与将相和',
        content: `相如每朝时，常称病，不欲与廉颇争列。已而相如出，望见廉颇，相如引车避匿。于是舍人相与谏曰：“臣所以去亲戚而事君者，徒慕君之高义也……且庸人尚羞之，况于将相乎！臣等不肖，请辞去。”

蔺相如固止之，曰：“公之视廉将军孰与秦王？”曰：“不若也。”相如曰：“夫以秦王之威，而相如廷叱之，辱其群臣。相如虽驽，独畏廉将军哉？顾吾念之，强秦之所以不敢加兵于赵者，徒以吾两人在也。今两虎共斗，其势不俱生。吾所以为此者，以先国家之急而后私仇也。”

廉颇闻之，肉袒负荆，因宾客至蔺相如门谢罪，曰：“鄙贱之人，不知将军宽之至此也！”卒相与欢，为刎颈之交。

【史学精读】
蔺相如的勇气既体现在秦廷之上的毫不退让，更体现在同僚面前的克制退让；廉颇的伟大则在于听闻真相后毫不掩饰地负荆请罪。知大局、肯担当、能认错，方为真正的一代将相气度。`
      },
      {
        id: 'sj_ch3',
        title: '太史公自序 · 究天人之际，通古今之变',
        content: `夫《诗》《书》隐约者，欲遂其志之思也。昔西伯拘羑里，演《周易》；孔子戹陈蔡，作《春秋》；屈原放逐，著《离骚》；左丘失明，厥有《国语》；孙子膑脚，而论兵法；不韦迁蜀，世传《吕览》；韩非囚秦，《说难》《孤愤》；《诗》三百篇，大抵贤圣发愤之所为作也。

仆窃不逊，近自托于无能之辞，网罗天下放失旧闻，考之行事，稽其成败兴坏之理，凡百三十篇，亦欲以究天人之际，通古今之变，成一家之言。

【史学精读】
司马迁在遭受奇耻大辱之后选择隐忍苟活，以一己孤灯写就五十二万言通史。他告诉后世每一个身处低谷的人：命运可以剥夺外在的体面，却无法熄灭一颗立志为文明留存真相的心。`
      }
    ]
  },
  {
    id: 'book_copernicus',
    title: '天体运行论与星空史话 · De Revolutionibus',
    author: '尼古拉·哥白尼 (Nicolaus Copernicus)',
    category: 'science',
    language: 'en',
    year: '1543',
    source: 'Internet Archive',
    formatType: 'text',
    coverImage: '/assets/library/cover-cosmos.webp',
    description: '现代天文学的黎明之作：哥白尼以优雅而勇敢的几何洞察，重新描绘地球与群星绕日而行的壮丽宇宙图景（英中精读版）。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'cop_ch1',
        title: 'Book I · The Universe is Spherical',
        content: `In the first place, we must observe that the universe is spherical; either because that form is the most perfect of all, requiring no join, but being a self-contained whole; or because it is the most spacious form, the most suitable for containing and preserving all things.

We witness this same love of spherical harmony everywhere in nature—in the Sun, the Moon, the planets, and even in a single drop of morning dew striving to bound itself into a luminous sphere.`
      },
      {
        id: 'cop_ch2',
        title: 'Book I · The Motion of the Earth',
        content: `Why do we hesitate to grant the earth that power of movement which belongs to its spherical form, rather than disturb the whole cosmos, whose boundaries are unknown and unknowable?

Whenever a ship glides gently away from harbor across calm water, every shoreline house and distant hill appears to sail backward while the vessel feels motionless. So too, as the Earth turns quietly upon its axis each day and traces its grand annual orbit, the starry heavens seem to wheel around us in solemn majesty.`
      },
      {
        id: 'cop_ch3',
        title: 'Book I · The Sun Enthroned at the Center',
        content: `In the center of all rests the Sun. For who would place this lamp of a most beautiful temple in another or better place than this, wherefrom it can illuminate the whole at the same time?

As on a royal throne, the Sun governs the family of worlds revolving about it. In this arrangement we discover a marvelous symmetry of the universe and a definite harmonious linkage between the motion of the spheres and their size—an elegance that invites humanity to keep looking upward with wonder.`
      },
      {
        id: 'cop_ch4',
        title: 'Epilogue · Scientific Courage and Perspective',
        content: `Copernicus hesitated for nearly three decades before publishing his calculations, knowing how fiercely settled dogma resists a shift in viewpoint. Yet once humanity realized that Earth is not the immobile center of creation, science gained a deeper humility and a far wider horizon.

Every scientific revolution begins in the same quiet way: by questioning an assumption so familiar that nobody noticed it was merely a perspective.`
      }
    ]
  },
  {
    id: 'book_origin_species',
    title: '物种起源精读 · On the Origin of Species',
    author: '查尔斯·达尔文 (Charles Darwin)',
    category: 'science',
    language: 'en',
    year: '1859',
    source: 'Project Gutenberg',
    formatType: 'text',
    description: '重塑人类对生命世界认知的科学丰碑：从加拉帕戈斯群岛的博物观察到自然选择、生命之树与“无尽至美的形态”。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'dos_ch1',
        title: 'Chapter III · Struggle for Existence',
        content: `Nothing is easier than to admit in words the truth of the universal struggle for life, or more difficult—at least I have found it so—than constantly to bear this conclusion in mind.

Yet unless it be thoroughly engrained in the mind, the whole economy of nature, with every fact on distribution, rarity, abundance, extinction, and variation, will be dimly seen or quite misunderstood. We behold the face of nature bright with gladness; we often see superabundance of food; we do not see, or we forget, that the birds which are idly singing round us mostly live on insects or seeds, and are thus constantly destroying life.

【科学导读】
达尔文所说的“生存斗争”并非狭义的弱肉强食，而是一种宏大而精密的生态依存网络：一株荒漠边缘的植物与干旱抗争，也依赖传粉昆虫与鸟类繁衍后代。万物在竞争与协作的张力中彼此塑造。`
      },
      {
        id: 'dos_ch2',
        title: 'Chapter IV · Natural Selection and the Tree of Life',
        content: `It may metaphorically be said that natural selection is daily and hourly scrutinising, throughout the world, the slightest variations; rejecting those that are bad, preserving and adding up all that are good; silently and insensibly working, whenever and wherever opportunity offers, at the improvement of each organic being in relation to its organic and inorganic conditions of life.

The affinities of all the beings of the same class have sometimes been represented by a great tree. The green and budding twigs may represent existing species; and those produced during each former year may represent the long succession of extinct species.

【科学导读】
自然选择没有预设的终点，却在漫长地质岁月中凭借微小变异的累积，雕刻出珊瑚礁、飞鸟之翼与人类大脑。生命之树的隐喻揭示了一个震撼而温暖的事实：地球上所有生灵，在深层血脉里本是一家。`
      },
      {
        id: 'dos_ch3',
        title: 'Chapter XIV · Endless Forms Most Beautiful',
        content: `It is interesting to contemplate an entangled bank, clothed with many plants of many kinds, with birds singing on the bushes, with various insects flitting about, and with worms crawling through the damp earth, and to reflect that these elaborately constructed forms, so different from each other, and dependent on each other in so complex a manner, have all been produced by laws acting around us.

There is grandeur in this view of life, with its several powers, having been originally breathed into a few forms or into one; and that, whilst this planet has gone cycling on according to the fixed law of gravity, from so simple a beginning endless forms most beautiful and most wonderful have been, and are being, evolved.`
      }
    ]
  },
  {
    id: 'book_analects',
    title: '论语 · The Analects',
    author: '孔子及其弟子 (Confucius)',
    category: 'religion',
    language: 'zh',
    year: 'c. 5th Century BC',
    source: 'Open Access',
    formatType: 'text',
    description: '儒家修身、仁爱、礼乐与君子人格的核心典籍：精选《学而》《为政》《里仁》《述而》《卫灵公》名章，附白话阐释与英译对照。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'anl_ch1',
        title: '学而第一 · 悦学、交友与君子之风',
        content: `子曰：“学而时习之，不亦说乎？有朋自远方来，不亦乐乎？人不知而不愠，不亦君子乎？”

曾子曰：“吾日三省吾身：为人谋而不忠乎？与朋友交而不信乎？传不习乎？”

子曰：“弟子入则孝，出则弟，谨而信，泛爱众，而亲仁。行有余力，则以学文。”

【精读阐释】
《论语》开篇便定下了温和明亮的生命基调：学习并时常实践体会是一种发自内心的喜悦；志同道合的朋友远道而来是莫大的快乐；即使别人暂时不了解自己，内心也不生怨怼，这便是独立沉稳的君子气象。

"Is it not a pleasure, having learned something, to try it out at due intervals? Is it not a joy to have friends come from afar?"`
      },
      {
        id: 'anl_ch2',
        title: '为政第二 · 人生境界与学思并重',
        content: `子曰：“吾十有五而志于学，三十而立，四十而不惑，五十而知天命，六十而耳顺，七十而从心所欲，不逾矩。”

子曰：“温故而知新，可以为师矣。”

子曰：“学而不思则罔，思而不学则殆。”

子曰：“由，诲女知之乎！知之为知之，不知为不知，是知也。”

【精读阐释】
孔子回顾自己一生精神成长的阶梯，从立志求学到内心自由与分寸合而为一。而“学而不思则罔，思而不学则殆”道出了治学永恒的双翼：只背诵不思考会迷茫盲从，只空想不求证会陷入偏执危机。`
      },
      {
        id: 'anl_ch3',
        title: '里仁与述而 · 仁者不忧与择善而从',
        content: `子曰：“见贤思齐焉，见不贤而内自省也。”

子曰：“德不孤，必有邻。”

子曰：“三人行，必有我师焉。择其善者而从之，其不善者而改之。”

子曰：“知者不惑，仁者不忧，勇者不惧。”

子曰：“己所不欲，勿施于人。”

【精读阐释】
“己所不欲，勿施于人”跨越文化与时代，成为全人类共同珍视的伦理黄金律。有智慧的人看清事理而不迷惑，有仁爱之心的人宽广平和而不忧惧，有担当的人笃定前行而不畏缩。`
      },
      {
        id: 'anl_ch4',
        title: '子罕与卫灵公 · 逝者如斯与君子和而不同',
        content: `子在川上曰：“逝者如斯夫，不舍昼夜。”

子曰：“三军可夺帅也，匹夫不可夺志也。”

子曰：“岁寒，然后知松柏之后凋也。”

子曰：“君子和而不同，小人同而不和。”

【精读阐释】
站在奔流不息的河岸，孔子感叹光阴流转，提醒人们珍惜当下、奋发有为。而“和而不同”更是多元文明相处的最高智慧：尊重彼此差异而能和谐共创，远胜于表面盲从却内心疏离的雷同。`
      }
    ]
  },
  {
    id: 'book_arabian_nights',
    title: '一千零一夜 · ألف ليلة وليلة',
    author: '中东与阿拉伯民间古典文学经典',
    category: 'islamic_studies',
    language: 'ar',
    year: 'c. 9th–14th Century',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-arabian-nights.webp',
    description: '巴格达星夜下的智慧与勇气：山鲁佐德用一千零一个故事点亮黎明，收录辛巴达航海与智慧寓言，中阿双语精读。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'an_ch1',
        title: 'الليلة الأولى · 第一夜：山鲁佐德的星夜故事',
        content: `في قديم الزمان وسالف العصر والأوان، كانت شهرزاد فتاةً حكيمةً قد قرأت الكتب والتواريخ وسير الملوك المتقدمين وأخبار الأمم الماضين.

在遥远的古代，巴格达的星空下，有一位博学而勇敢的女子名叫山鲁佐德。她熟读历代典籍、诗歌、医学与诸国史话，深知唯有故事中的善意、好奇与想象力，才能融化冰冷的恐惧。

每当夜幕降临，宫廷的琉璃灯次第亮起，她便以平静清亮的声音讲述大海彼岸的航船、沙漠深处的绿洲、会说话的飞鸟与恪守诺言的旅人。而每到故事最扣人心弦的转折处，东方恰好泛起第一缕晨光，于是国王屏息等待着下一个夜晚。

就这样，一夜又一夜，智慧战胜了偏执，语言成为了连接不同灵魂的桥梁。`
      },
      {
        id: 'an_ch2',
        title: 'رحلة السندباد الأولى · 辛巴达的第一次航海',
        content: `اعلموا يا سادة يا كرام أنني كنت في شبابي شغوفاً بالسفر واكتشاف الجزر البعيدة والبحار الواسعة.

各位尊贵的听众啊，我年轻时便热爱扬帆远航，渴望亲眼见识海天相接之处的岛屿与城邦。我带着来自巴格达的香料、丝绸与细瓷，同商队的伙伴们从巴士拉港启航，乘着和煦的季风驶向蔚蓝的印度洋。

航行了许多个昼夜之后，我们在海面上望见一座绿草如茵、开满野花的小岛。船长下锚停泊，众人欢呼着登上岛屿生火做饭。谁知那座“岛屿”竟然是一头沉睡百年的巨鲸背脊，因为长期静止不动，风沙与种子在它背上长成了草坪！火焰的温度惊醒了巨鲸，它缓缓沉入波涛之中。

危急关头，我抱住一块随浪漂来的大木桶，在星空与潮汐的护佑下漂流了一天一夜，最终被海浪温柔地推上一座繁华岛屿的海岸。那里的国王欣赏我的见识与诚实，任命我掌管港口事务。直到后来，我原来的商船再次驶入港湾，我认出了自己箱笼上的徽记，带着双倍的财富与更开阔的胸怀，平安回到了巴格达。`
      },
      {
        id: 'an_ch3',
        title: 'حكاية الصياد والكنز · 渔夫与星辰的智慧',
        content: `خرج صيادٌ فقيرٌ عند الفجر إلى شاطئ البحر، وألقى شبكته ثلاث مرات وهو يثق بأن الصبر مفتاح الفرج.

清晨微凉，一位年迈而诚实的渔夫来到海边。他每天只撒四次网，从不贪多。前三次拉网，网里只有碎石、海藻与泥沙；到了第四次，他默念着感恩与耐心撒下渔网，竟然捞起一只镌刻着古老星象花纹的黄铜宝瓶。

打开铜瓶之后，故事里的考验接踵而至——面对庞大而骄傲的精灵，渔夫没有惊慌失措，也没有屈服，而是用冷静的提问与巧妙的机智化解了危局。

这个流传千年的故事告诉我们：真正的力量从来不在于身躯是否高大，而在于危机降临时，你能否保持一颗沉静、清明、善于思考的心。`
      },
      {
        id: 'an_ch4',
        title: 'بوابة بغداد والنجوم · 巴格达的灯火与智慧之城',
        content: `وفي ليالي بغداد الهادئة، كانت المكتبات والأسواق تزدهر بالعلم والشعر والموسيقى من كل أنحاء الأرض.

在宁静的巴格达之夜，智慧宫的书灯彻夜未眠。来自波斯、印度、希腊与丝绸之路东方的学者们围坐在拱廊下，共同翻译天文学典籍、讨论几何与星图、品尝带着豆蔻香气的咖啡。

《一千零一夜》之所以跨越千年仍被全世界传颂，正是因为它把不同文明的善意、勇气与好奇心编织在了一起：只要你还愿意倾听一个新的故事，黑夜终将迎来温柔的黎明。`
      }
    ]
  },
  {
    id: 'book_muqaddimah',
    title: '历史绪论选读 · المقدمة لابن خلدون',
    author: '伊本·赫勒敦 (Ibn Khaldun)',
    category: 'islamic_studies',
    language: 'ar',
    year: '1377',
    source: 'Open Access',
    formatType: 'text',
    description: '阿拉伯古典学术皇冠上的明珠，现代社会学、历史哲学与经济学的先驱巨著：探讨人类社会合作、凝聚力（العصبية）与文明兴衰规律，阿汉对照精读。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'mq_ch1',
        title: 'في فضل علم التاريخ · 论历史学的真正使命',
        content: `اعلم أن فن التاريخ فن عزيز المذهب، جم الفوائد، شريف الغاية؛ إذ هو يوقفنا على أحوال الماضين من الأمم في أخلاقهم، والأنبياء في سيرهم، والملوك في دولهم وسياستهم.

须知历史学是一门旨趣高远、裨益无穷的学问。在表层，它记述岁月更迭与朝代兴替；但在深层，历史是对事物成因与本源的审慎考察，是对事件演化规律的深刻洞察。因此，历史学深深植根于智慧与哲学之中。

伊本·赫勒敦在十四世纪便提出：治史者不可轻信浮夸传闻，而必须以社会现实的规律、地理环境与人性常理为标尺，去伪存真。`
      },
      {
        id: 'mq_ch2',
        title: 'الاجتماع الإنساني ضروري · 人类社会的必然协作',
        content: `إن الاجتماع الإنساني ضروري، ويعبر الحكماء عن هذا بقولهم: الإنسان مدني بالطبع، أي لا بد له من الاجتماع الذي هو المدينة في اصطلاحهم، وهو معنى العمران.

人类无法孤立存活。单凭一个人的双手，连满足每日粮食与遮风避雨的居所都极其困难；唯有通过分工与协作——耕种、冶炼、织布、建屋与守护——人类才能共同繁衍生息。

这正是“文明”（العمران / Umran）诞生的原点：社会并非外在强加的枷锁，而是人类彼此守望、共同创造繁荣的自然归宿。`
      },
      {
        id: 'mq_ch3',
        title: 'في العصبية وأطوار العمران · 群体凝聚力与文明周期',
        content: `إن الدول لها أعمار طبيعية كما للأشخاص؛ تبدأ بالتعاون والتقشف وقوة العصبية، ثم تبلغ ذروة الاستقرار والازدهار العلمي والعمراني، فإذا استسلمت للترف والتفكك تراجعت قوتها.

正如生命有兴盛与衰老，城邦与王朝的兴衰也取决于内在的凝聚力（العصبية / Asabiyyah）。当一个共同体心怀使命、勤勉互助、重视公正与学术，城市便充满生机、百业兴旺；一旦陷入奢靡怠惰与相互猜忌，即便城墙高筑，也难以长久。

伊本·赫勒敦进一步指出：轻税薄赋与保护商业信用能激发全社会的创造力，而过度盘剥只会让市场枯竭——这一洞见领先近代经济学数百年。`
      },
      {
        id: 'mq_ch4',
        title: 'في العلوم والتعليم · 论学术繁荣与教育之道',
        content: `إن التعليم للعلم من جملة الصنائع، وإنما تنمو العلوم حيث يكثر العمران وتستقر الحضارة، ويجب على المعلم أن يتدرج بالمتعلم شيئاً فشيئاً بالرفق والبيان.

学术与技艺只有在安宁兴盛的文明中才能枝繁叶茂。在教育方法上，伊本·赫勒敦坚决反对严苛强压与死记硬背，主张循序渐进、由浅入深，通过对话讨论激发学习者的独立思辨，让知识真正化为心灵的习惯与创造力。`
      }
    ]
  },
  {
    id: 'book_art_of_learning',
    title: '劝学与治学之道 · The Art of Learning',
    author: '荀子 · 弗朗西斯·培根 (Xunzi & Francis Bacon)',
    category: 'education',
    language: 'zh',
    year: 'Classical – 1625',
    source: 'Open Access',
    formatType: 'text',
    description: '跨越东西方两千年的治学与深度阅读经典合集：收录荀子《劝学》、培根《论读书 Of Studies》及现代深度阅读方法论。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'aol_ch1',
        title: '第一篇 · 荀子《劝学》（学不可以已）',
        content: `君子曰：学不可以已。青，取之于蓝，而青于蓝；冰，水为之，而寒于水。

吾尝终日而思矣，不如须臾之所学也；吾尝跂而望矣，不如登高之博见也。登高而招，臂非加长也，而见者远；顺风而呼，声非加疾也，而闻者彰。假舆马者，非利足也，而致千里；假舟楫者，非能水也，而绝江河。君子生非异也，善假于物也。

积土成山，风雨兴焉；积水成渊，蛟龙生焉；积善成德，而神明自得，圣心备焉。故不积跬步，无以至千里；不积小流，无以成江海。锲而舍之，朽木不折；锲而不舍，金石可镂。

【治学精读】
荀子一针见血地指出：学习不是一时的冲动，而是终生的习惯；优秀的人未必天生异禀，而是懂得“善假于物”——善用好书、良师与先进工具，并以日积月累的定力把微小的进步沉淀为真正的实力。`
      },
      {
        id: 'aol_ch2',
        title: '第二篇 · 弗朗西斯·培根《论读书 Of Studies》',
        content: `Studies serve for delight, for ornament, and for ability. Their chief use for delight, is in privateness and retiring; for ornament, is in discourse; and for ability, is in the judgment and disposition of business.

Read not to contradict and confute; nor to believe and take for granted; nor to find talk and discourse; but to weigh and consider. Some books are to be tasted, others to be swallowed, and some few to be chewed and digested.

Reading maketh a full man; conference a ready man; and writing an exact man.

【中文精译与导读】
读书足以怡情，足以傅彩，足以长才。读书时不可存心诘难作者，不可尽信书上所言，亦不可只为寻章摘句，而应推敲细思。书有可浅尝者，有可吞食者，少数则须咀嚼消化。

读书使人充实，讨论使人机智，写作使人精确。把阅读、对话与批注写作结合起来，知识才真正属于你。`
      },
      {
        id: 'aol_ch3',
        title: '第三篇 · 深度阅读与主动建构法',
        content: `如何从“读过一本书”走向“真正读透一本书”？古典学者与现代认知科学不约而同地指向四个步骤：

一、带着问题进入文本。在翻开第一章之前，先看目录与书名，写下你最想知道的两个问题，让大脑进入主动探索状态。

二、与作者展开对话。遇到触动心弦的句子或存疑的论点，停下来做批注、提追问，尝试用自己的话复述作者的论证链条。

三、跨书对照与联想。把新读到的思想与你过去读过的经典联系起来——例如将老子的“不争”与马可·奥勒留的“内心主权”并置思考，理解会立刻立体起来。

四、以教促学（费曼法）。合上书后，试着在三分钟内向一位朋友清晰讲出这一章的核心逻辑；凡是讲不清楚的地方，正是值得重读深究的黄金节点。`
      }
    ]
  },
  {
    id: 'book_turing_intelligence',
    title: '计算机器与智能 · Computing Machinery and Intelligence',
    author: '艾伦·图灵 (Alan M. Turing)',
    category: 'computer_science',
    language: 'en',
    year: '1950',
    source: 'Open Access',
    formatType: 'text',
    coverImage: '/assets/library/cover-ai-computing.webp',
    description: '人工智能时代的奠基宣言：图灵以“模仿游戏”重新定义智能问题，系统回应九大哲学与工程质疑，并前瞻性地提出“学习机器”蓝图（英中双语精读）。',
    readProgress: 0,
    textAvailability: 'full_text',
    chapters: [
      {
        id: 'tur_ch1',
        title: 'Section 1 · The Imitation Game',
        content: `I propose to consider the question, "Can machines think?" This should begin with definitions of the meaning of the terms "machine" and "think." Yet because everyday usage of these words is ambiguous, I shall replace the question by another, which is closely related to it and is expressed in relatively unambiguous words.

The new form of the problem can be described in terms of a game which we call the "imitation game." An interrogator communicates solely through text with two hidden respondents—one human and one machine—and attempts through open-ended conversation, reasoning, and wit to determine which is which.

【精读导览】
1950 年，图灵在哲学期刊《Mind》发表此文。他敏锐地绕开了纠缠不清的语义争论，将“机器能否思考”转化为一个可观察、可检验的交互实验——这便是日后闻名世界的“图灵测试”。`
      },
      {
        id: 'tur_ch2',
        title: 'Section 4 · Digital Computers and Universality',
        content: `The idea behind digital computers may be explained by saying that these machines are intended to carry out any operations which could be done by a human computer. A digital computer may usually be regarded as consisting of three parts: a Store (memory), an Executive Unit (processor), and a Control unit.

This special property of digital computers, that they can mimic any discrete-state machine, is described by saying that they are universal machines. The existence of machines with this property has the important consequence that it is unnecessary to design various new machines to do various computing processes; they can all be done with one digital computer, suitably programmed for each case.

【精读导览】
“通用图灵机”的伟大之处在于硬件与软件的解耦：同一台物理机器，只需更换程序与符号规则，就能化身为计算器、翻译官、作曲家乃至知识图书馆。`
      },
      {
        id: 'tur_ch3',
        title: 'Section 6 · Lady Lovelace’s Objection and Creativity',
        content: `Our most detailed information of Babbage's Analytical Engine comes from a memoir by Lady Lovelace. In it she states, "The Analytical Engine has no pretensions to originate anything. It can do whatever we know how to order it to perform."

Turing responds with memorable subtlety: machines frequently take us by surprise! Because human minds cannot instantly trace all consequences of complex rules and rich learning data, a system built on simple principles can produce insights, patterns, and creative syntheses that astonish even its own creators.

【精读导览】
面对“机器永远只能照指令行事、无法真正创造”的经典质疑，图灵指出：即便是人类自身的创造力，也是在吸收前人经验与环境反馈后涌现的新组合。`
      },
      {
        id: 'tur_ch4',
        title: 'Section 7 · Learning Machines and the Road Ahead',
        content: `Instead of trying to produce a programme to simulate the adult mind, why not rather try to produce one which simulates the child's? If this were then subjected to an appropriate course of education one would obtain the adult brain.

We may hope that machines will eventually compete with men in all purely intellectual fields. But which are the best ones to start with? Many people think that a very abstract activity, like the playing of chess, would be best. It can also be maintained that it is best to provide the machine with the best sense organs that money can buy, and then teach it to understand and speak English.

We can only see a short distance ahead, but we can see plenty there that needs to be done.

【精读导览】
文章结尾这句“我们只能看到前方不远之处，但那里已有无数值得去做的事”，成为了整部计算机与人工智能历史上最动人的宣言。从 1950 年的“学习机器”设想到今天的多模态智能体，人机协同的旅程仍在继续。`
      }
    ]
  }
];

export const SEED_CRAWLER_TASKS = [
  {
    id: 'task_nasa',
    name: 'NASA Earth Observatory 卫星环境快报',
    targetDomain: 'earthobservatory.nasa.gov',
    startUrl: 'https://earthobservatory.nasa.gov',
    maxPages: 30,
    status: 'idle' as const,
    lastRunAt: new Date(Date.now() - 3600000 * 4).toISOString(),
    pagesCrawled: 12,
    respectsRobotsTxt: true
  },
  {
    id: 'task_gutenberg',
    name: 'Project Gutenberg 开放文献索引',
    targetDomain: 'gutenberg.org',
    startUrl: 'https://www.gutenberg.org',
    maxPages: 50,
    status: 'idle' as const,
    lastRunAt: new Date(Date.now() - 3600000 * 12).toISOString(),
    pagesCrawled: 28,
    respectsRobotsTxt: true
  }
];

export const SEED_CRAWLED_PAGES = [
  {
    id: 'page_nasa_01',
    taskId: 'task_nasa',
    url: 'https://earthobservatory.nasa.gov/images/151240/chlorophyll-bloom-in-north-atlantic',
    title: 'North Atlantic Phytoplankton Spring Bloom Measured from Space',
    author: 'NASA Ocean Biology Processing Group',
    cleanContent: `Every spring, the waters of the North Atlantic erupt into a massive bloom of microscopic plant-like organisms called phytoplankton. Satellite sensors like MODIS aboard Aqua capture chlorophyll concentrations exceeding 10 mg/m³, providing crucial biological carbon sequestration for Earth's global biosphere.`,
    crawledAt: new Date().toISOString(),
    status: 'pending_review' as const
  }
];
