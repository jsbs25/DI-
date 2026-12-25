import SwiftUI
import AppKit

// MARK: - Native Language Center Interactive Studios (Zero WebKit)
// 1. 28 Arabic Letters (Isolated / Initial / Medial / Final) & 26 English Phonics Grid
// 2. Arabic Trilateral Root Bank & MSA vs. Levantine/Jordanian Conjugation Matrix
// 3. Gamified Multi-Language Immersion Challenges (7 Languages · XP · Hearts · Streak)

struct ArabicLetterCard: Identifiable {
    let id: Int
    let nameAr: String
    let nameZh: String
    let isolated: String
    let initial: String
    let medial: String
    let final: String
    let sound: String
    let example: String
    let exampleZh: String

    static let alphabet: [ArabicLetterCard] = [
        .init(id: 1, nameAr: "ألف", nameZh: "Alif", isolated: "ا", initial: "ا", medial: "ـا", final: "ـا", sound: "ā / 喉塞音", example: "أَسَد", exampleZh: "狮子"),
        .init(id: 2, nameAr: "باء", nameZh: "Bāʾ", isolated: "ب", initial: "بـ", medial: "ـبـ", final: "ـب", sound: "b", example: "بَيْت", exampleZh: "家"),
        .init(id: 3, nameAr: "تاء", nameZh: "Tāʾ", isolated: "ت", initial: "تـ", medial: "ـتـ", final: "ـت", sound: "t", example: "تُفَّاح", exampleZh: "苹果"),
        .init(id: 4, nameAr: "ثاء", nameZh: "Thāʾ", isolated: "ث", initial: "ثـ", medial: "ـثـ", final: "ـث", sound: "θ (轻咬舌尖)", example: "ثَلْج", exampleZh: "雪"),
        .init(id: 5, nameAr: "جيم", nameZh: "Jīm", isolated: "ج", initial: "جـ", medial: "ـجـ", final: "ـج", sound: "j / dʒ", example: "جَمَل", exampleZh: "骆驼"),
        .init(id: 6, nameAr: "حاء", nameZh: "Ḥāʾ", isolated: "ح", initial: "حـ", medial: "ـحـ", final: "ـح", sound: "ħ (深咽清擦音)", example: "حَلِيب", exampleZh: "牛奶"),
        .init(id: 7, nameAr: "خاء", nameZh: "Khāʾ", isolated: "خ", initial: "خـ", medial: "ـخـ", final: "ـخ", sound: "x (小舌擦音)", example: "خُبْز", exampleZh: "面包"),
        .init(id: 8, nameAr: "دال", nameZh: "Dāl", isolated: "د", initial: "د", medial: "ـد", final: "ـد", sound: "d", example: "دَرْس", exampleZh: "课程"),
        .init(id: 9, nameAr: "ذال", nameZh: "Dhāl", isolated: "ذ", initial: "ذ", medial: "ـذ", final: "ـذ", sound: "ð (浊咬舌)", example: "ذَهَب", exampleZh: "黄金"),
        .init(id: 10, nameAr: "راء", nameZh: "Rāʾ", isolated: "ر", initial: "ر", medial: "ـر", final: "ـر", sound: "r (弹舌音)", example: "رِحْلَة", exampleZh: "旅程"),
        .init(id: 11, nameAr: "زاي", nameZh: "Zāy", isolated: "ز", initial: "ز", medial: "ـز", final: "ـز", sound: "z", example: "زَهْرَة", exampleZh: "花朵"),
        .init(id: 12, nameAr: "سين", nameZh: "Sīn", isolated: "س", initial: "سـ", medial: "ـسـ", final: "ـس", sound: "s", example: "سَلَام", exampleZh: "和平"),
        .init(id: 13, nameAr: "شين", nameZh: "Shīn", isolated: "ش", initial: "شـ", medial: "ـشـ", final: "ـش", sound: "ʃ (sh)", example: "شَمْس", exampleZh: "太阳"),
        .init(id: 14, nameAr: "صاد", nameZh: "Ṣād", isolated: "ص", initial: "صـ", medial: "ـصـ", final: "ـص", sound: "sˤ (重读顶音 s)", example: "صَبَاح", exampleZh: "早晨"),
        .init(id: 15, nameAr: "ضاد", nameZh: "Ḍād", isolated: "ض", initial: "ضـ", medial: "ـضـ", final: "ـض", sound: "dˤ (重读顶音 d)", example: "ضَوْء", exampleZh: "光线"),
        .init(id: 16, nameAr: "طاء", nameZh: "Ṭāʾ", isolated: "ط", initial: "طـ", medial: "ـطـ", final: "ـط", sound: "tˤ (重读顶音 t)", example: "طَالِب", exampleZh: "学生"),
        .init(id: 17, nameAr: "ظاء", nameZh: "Ẓāʾ", isolated: "ظ", initial: "ظـ", medial: "ـظـ", final: "ـظ", sound: "ðˤ (重读咬舌)", example: "ظِلّ", exampleZh: "影子"),
        .init(id: 18, nameAr: "عين", nameZh: "ʿAyn", isolated: "ع", initial: "عـ", medial: "ـعـ", final: "ـع", sound: "ʕ (深咽浊音)", example: "عِلْم", exampleZh: "知识"),
        .init(id: 19, nameAr: "غين", nameZh: "Ghayn", isolated: "غ", initial: "غـ", medial: "ـغـ", final: "ـغ", sound: "ɣ (小舌浊擦音)", example: "غَيْم", exampleZh: "云朵"),
        .init(id: 20, nameAr: "فاء", nameZh: "Fāʾ", isolated: "ف", initial: "فـ", medial: "ـفـ", final: "ـف", sound: "f", example: "فِكْرَة", exampleZh: "想法"),
        .init(id: 21, nameAr: "قاف", nameZh: "Qāf", isolated: "ق", initial: "قـ", medial: "ـقـ", final: "ـق", sound: "q (深喉爆破)", example: "قَمَر", exampleZh: "月亮"),
        .init(id: 22, nameAr: "كاف", nameZh: "Kāf", isolated: "ك", initial: "كـ", medial: "ـكـ", final: "ـك", sound: "k", example: "كِتَاب", exampleZh: "书本"),
        .init(id: 23, nameAr: "لام", nameZh: "Lām", isolated: "ل", initial: "لـ", medial: "ـلـ", final: "ـل", sound: "l", example: "لَيْل", exampleZh: "夜晚"),
        .init(id: 24, nameAr: "ميم", nameZh: "Mīm", isolated: "م", initial: "مـ", medial: "ـمـ", final: "ـم", sound: "m", example: "مَاء", exampleZh: "水"),
        .init(id: 25, nameAr: "نون", nameZh: "Nūn", isolated: "ن", initial: "نـ", medial: "ـنـ", final: "ـن", sound: "n", example: "نُور", exampleZh: "光明"),
        .init(id: 26, nameAr: "هاء", nameZh: "Hāʾ", isolated: "ه", initial: "هـ", medial: "ـهـ", final: "ـه", sound: "h (轻气音)", example: "هَوَاء", exampleZh: "空气"),
        .init(id: 27, nameAr: "واو", nameZh: "Wāw", isolated: "و", initial: "و", medial: "ـو", final: "ـو", sound: "w / ū", example: "وَرْدَة", exampleZh: "玫瑰"),
        .init(id: 28, nameAr: "ياء", nameZh: "Yāʾ", isolated: "ي", initial: "يـ", medial: "ـيـ", final: "ـي", sound: "j / ī", example: "يَوْم", exampleZh: "白天")
    ]
}

@MainActor
final class EarthOneLanguageExtrasState: ObservableObject {
    static let shared = EarthOneLanguageExtrasState()
    @Published var selectedArabicLetter: ArabicLetterCard = ArabicLetterCard.alphabet[0]
    @Published var selectedRootId: String = "ktb"
    @Published var gamifiedLang: String = "ar"
    @Published var xp: Int = UserDefaults.standard.integer(forKey: "one_lang_gamified_xp")
    @Published var hearts: Int = 5
    @Published var streak: Int = max(1, UserDefaults.standard.integer(forKey: "one_lang_gamified_streak"))
    @Published var currentIdx: Int = 0
    @Published var selectedOption: Int? = nil
    @Published var feedbackText: String = ""
    @Published var feedbackCorrect: Bool = false
    private init() {}
}

struct InteractiveArabicAlphabetView: View {
    let palette: EarthOnePalette
    let onSpeak: (String) -> Void
    @ObservedObject private var ui = EarthOneLanguageExtrasState.shared

    var body: some View {
        let selected = ui.selectedArabicLetter
        VStack(alignment: .leading, spacing: 14) {
            // Selected Letter Showcase
            HStack(spacing: 16) {
                Text(selected.isolated)
                    .font(.system(size: 52, weight: .bold))
                    .frame(width: 84, height: 84)
                    .background(palette.accent.opacity(0.14), in: RoundedRectangle(cornerRadius: 16))
                    .foregroundStyle(palette.accent)
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 8) {
                        Text("\(selected.nameAr) · \(selected.nameZh)")
                            .font(.system(size: 16, weight: .bold))
                        Text("发音：\(selected.sound)")
                            .font(.system(size: 12))
                            .foregroundStyle(palette.secondaryText)
                    }
                    HStack(spacing: 14) {
                        Text("独立 \(selected.isolated)")
                        Text("词首 \(selected.initial)")
                        Text("词中 \(selected.medial)")
                        Text("词尾 \(selected.final)")
                    }
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(palette.primaryText)
                    HStack(spacing: 8) {
                        Text("例词：\(selected.example)（\(selected.exampleZh)）")
                            .font(.system(size: 13))
                            .foregroundStyle(palette.secondaryText)
                        Button("朗读字母与例词") { onSpeak("\(selected.nameAr) ، \(selected.example)") }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                    }
                }
                Spacer()
            }
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 0.8))

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 74), spacing: 8)], spacing: 8) {
                ForEach(ArabicLetterCard.alphabet) { card in
                    let active = card.id == selected.id
                    Button {
                        ui.selectedArabicLetter = card
                        onSpeak(card.example)
                    } label: {
                        VStack(spacing: 2) {
                            Text(card.isolated).font(.system(size: 24, weight: .bold))
                            Text(card.nameZh).font(.system(size: 10)).foregroundStyle(active ? .white.opacity(0.9) : palette.secondaryText)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 8)
                        .background(active ? palette.accent : palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                        .foregroundStyle(active ? .white : palette.primaryText)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: active ? 0 : 0.6))
                    }
                    .buttonStyle(.plain)
                }
            }
        }
    }
}

struct InteractiveEnglishAlphabetView: View {
    let palette: EarthOnePalette
    let onSpeak: (String) -> Void
    private let letters: [(String, String, String)] = [
        ("A a", "/eɪ/", "Apple"), ("B b", "/biː/", "Book"), ("C c", "/siː/", "Coffee"), ("D d", "/diː/", "Day"),
        ("E e", "/iː/", "Earth"), ("F f", "/ef/", "Friend"), ("G g", "/dʒiː/", "Garden"), ("H h", "/eɪtʃ/", "Home"),
        ("I i", "/aɪ/", "Idea"), ("J j", "/dʒeɪ/", "Journey"), ("K k", "/keɪ/", "Knowledge"), ("L l", "/el/", "Light"),
        ("M m", "/em/", "Morning"), ("N n", "/en/", "Nature"), ("O o", "/oʊ/", "Ocean"), ("P p", "/piː/", "Peace"),
        ("Q q", "/kjuː/", "Question"), ("R r", "/ɑːr/", "River"), ("S s", "/es/", "Star"), ("T t", "/tiː/", "Time"),
        ("U u", "/juː/", "Universe"), ("V v", "/viː/", "Voice"), ("W w", "/ˈdʌb.əl.juː/", "World"), ("X x", "/eks/", "Xylophone"),
        ("Y y", "/waɪ/", "Year"), ("Z z", "/ziː/", "Zero")
    ]

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 112), spacing: 8)], spacing: 8) {
            ForEach(letters, id: \.0) { item in
                Button { onSpeak(item.2) } label: {
                    VStack(spacing: 3) {
                        Text(item.0).font(.system(size: 18, weight: .bold)).foregroundStyle(palette.primaryText)
                        Text(item.1).font(.system(size: 10.5, design: .monospaced)).foregroundStyle(palette.accent)
                        Text(item.2).font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                    }
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, 10)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 0.7))
                }
                .buttonStyle(.plain)
            }
        }
    }
}

// MARK: - Arabic Trilateral Root & MSA vs. Levantine Conjugation Matrix

struct ArabicRootFamily: Identifiable {
    let id: String
    let root: String
    let coreMeaning: String
    let derivatives: [(word: String, translit: String, meaning: String)]
    let conjugation: [(pronoun: String, msa: String, levant: String, zh: String)]

    static let bank: [ArabicRootFamily] = [
        .init(
            id: "ktb", root: "ك - ت - ب", coreMeaning: "书写 / 记录",
            derivatives: [
                ("كِتَاب", "kitāb", "书本"),
                ("مَكْتَبَة", "maktaba", "图书馆 / 书店"),
                ("كَاتِب", "kātib", "作家"),
                ("مَكْتُوب", "maktūb", "写好的 / 命运")
            ],
            conjugation: [
                ("أَنَا (我)", "أَكْتُبُ", "بَكْتُب", "我写"),
                ("أَنْتَ (你·男)", "تَكْتُبُ", "بِتْكْتُب", "你写"),
                ("هُوَ (他)", "يَكْتُبُ", "بِكْتُب", "他写"),
                ("نَحْنُ (我们)", "نَكْتُبُ", "مْنِكْتُب", "我们写")
            ]
        ),
        .init(
            id: "alm", root: "ع - ل - م", coreMeaning: "知识 / 学习",
            derivatives: [
                ("عِلْم", "ʿilm", "知识 / 科学"),
                ("مُعَلِّم", "muʿallim", "老师"),
                ("تَعْلِيم", "taʿlīm", "教育"),
                ("عَالَم", "ʿālam", "世界")
            ],
            conjugation: [
                ("أَنَا (我)", "أَتَعَلَّمُ", "بَتْعَلَّم", "我学习"),
                ("أَنْتَ (你·男)", "تَتَعَلَّمُ", "بْتِتْعَلَّم", "你学习"),
                ("هُوَ (他)", "يَتَعَلَّمُ", "بِتْعَلَّم", "他学习"),
                ("نَحْنُ (我们)", "نَتَعَلَّمُ", "مْنِتْعَلَّم", "我们学习")
            ]
        ),
        .init(
            id: "qra", root: "ق - ر - أ", coreMeaning: "阅读 / 诵读",
            derivatives: [
                ("قِرَاءَة", "qirāʾa", "阅读"),
                ("قَارِئ", "qāriʾ", "读者"),
                ("قُرْآن", "Qurʾān", "古兰经 / 诵读经典"),
                ("مَقْرُوء", "maqrūʾ", "可读的")
            ],
            conjugation: [
                ("أَنَا (我)", "أَقْرَأُ", "بَقْرَأ", "我读"),
                ("أَنْتَ (你·男)", "تَقْرَأُ", "بْتِقْرَأ", "你读"),
                ("هُوَ (他)", "يَقْرَأُ", "بِقْرَأ", "他读"),
                ("نَحْنُ (我们)", "نَقْرَأُ", "مْنِقْرَأ", "我们读")
            ]
        ),
        .init(
            id: "fhm", root: "ف - ه - م", coreMeaning: "理解 / 领悟",
            derivatives: [
                ("فَهْم", "fahm", "理解"),
                ("مَفْهُوم", "mafhūm", "概念 / 明白"),
                ("تَفَاهُم", "tafāhum", "互相谅解"),
                ("فَاهِم", "fāhim", "明白的")
            ],
            conjugation: [
                ("أَنَا (我)", "أَفْهَمُ", "بَفْهَم", "我明白"),
                ("أَنْتَ (你·男)", "تَفْهَمُ", "بْتِفْهَم", "你明白"),
                ("هُوَ (他)", "يَفْهَمُ", "بِفْهَم", "他明白"),
                ("نَحْنُ (我们)", "نَفْهَمُ", "مْنِفْهَم", "我们明白")
            ]
        )
    ]
}

struct ArabicRootMatrixCardView: View {
    let palette: EarthOnePalette
    let onSpeak: (String) -> Void
    @ObservedObject private var ui = EarthOneLanguageExtrasState.shared

    var body: some View {
        let fam = ArabicRootFamily.bank.first(where: { $0.id == ui.selectedRootId }) ?? ArabicRootFamily.bank[0]
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Text("三辅音词根家族 & 标准语/约旦口语变位对照")
                    .font(.system(size: 14, weight: .semibold))
                Spacer()
                ForEach(ArabicRootFamily.bank) { item in
                    Button(item.root) { ui.selectedRootId = item.id }
                        .font(.system(size: 12, weight: ui.selectedRootId == item.id ? .bold : .regular))
                        .padding(.horizontal, 10).padding(.vertical, 5)
                        .background(ui.selectedRootId == item.id ? palette.accent : palette.surfaceElevated, in: Capsule())
                        .foregroundStyle(ui.selectedRootId == item.id ? .white : palette.primaryText)
                        .buttonStyle(.plain)
                }
            }

            Text("核心词义：\(fam.coreMeaning)")
                .font(.system(size: 12.5)).foregroundStyle(palette.secondaryText)

            LazyVGrid(columns: [GridItem(.adaptive(minimum: 150), spacing: 8)], spacing: 8) {
                ForEach(fam.derivatives, id: \.word) { d in
                    Button { onSpeak(d.word) } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(d.word).font(.system(size: 18, weight: .bold)).foregroundStyle(palette.primaryText)
                            Text("\(d.translit) · \(d.meaning)").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                        }
                        .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                        .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 0.7))
                    }
                    .buttonStyle(.plain)
                }
            }

            VStack(spacing: 0) {
                HStack {
                    Text("人称").frame(maxWidth: .infinity, alignment: .leading)
                    Text("标准语 (MSA)").frame(maxWidth: .infinity, alignment: .leading)
                    Text("约旦/黎凡特口语").frame(maxWidth: .infinity, alignment: .leading)
                    Text("中文").frame(width: 70, alignment: .leading)
                }
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(palette.secondaryText)
                .padding(8)
                .background(palette.surface)

                ForEach(fam.conjugation, id: \.pronoun) { row in
                    Divider().opacity(0.4)
                    HStack {
                        Text(row.pronoun).frame(maxWidth: .infinity, alignment: .leading)
                        Button(row.msa) { onSpeak(row.msa) }.buttonStyle(.plain).foregroundStyle(palette.primaryText).frame(maxWidth: .infinity, alignment: .leading)
                        Button(row.levant) { onSpeak(row.levant) }.buttonStyle(.plain).foregroundStyle(palette.accent).frame(maxWidth: .infinity, alignment: .leading)
                        Text(row.zh).frame(width: 70, alignment: .leading).foregroundStyle(palette.secondaryText)
                    }
                    .font(.system(size: 13))
                    .padding(8)
                    .background(palette.surfaceElevated)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 0.7))
        }
    }
}

// MARK: - Interactive Gamified Multi-Language Immersion Challenges (7 Languages)

struct GamifiedLangChallenge: Identifiable {
    let id: String
    let langCode: String
    let promptZh: String
    let targetSentence: String
    let phonetic: String
    let options: [String]
    let correctIndex: Int
}

struct NativeGamifiedCourseView: View {
    let palette: EarthOnePalette
    let onSpeak: (String, String) -> Void

    @ObservedObject private var ui = EarthOneLanguageExtrasState.shared

    private let languages: [(code: String, label: String, locale: String)] = [
        ("ar", "阿拉伯语", "ar-SA"),
        ("en", "英语", "en-US"),
        ("ja", "日语", "ja-JP"),
        ("ko", "韩语", "ko-KR"),
        ("fr", "法语", "fr-FR"),
        ("es", "西班牙语", "es-ES"),
        ("zh", "中文精修", "zh-CN")
    ]

    private let challenges: [GamifiedLangChallenge] = [
        .init(id: "ar1", langCode: "ar", promptZh: "选择最地道的约旦口语“辛苦了 / 愿你安康”", targetSentence: "يعطيك العافية", phonetic: "ya'teek il-'aafye", options: ["يعطيك العافية", "مع السلامة", "كيف الطقس", "أين المطار"], correctIndex: 0),
        .init(id: "ar2", langCode: "ar", promptZh: "选出“我想去图书馆”的约旦表达", targetSentence: "بدي أروح على المكتبة", phonetic: "biddi aroo7 'ala il-maktaba", options: ["كم الساعة الآن؟", "بدي أروح على المكتبة", "الحساب من فضلك", "القهوة ساخنة"], correctIndex: 1),
        .init(id: "en1", langCode: "en", promptZh: "选出最自然的商务表达“我们直奔主题吧”", targetSentence: "Let's cut to the chase.", phonetic: "/lets kʌt tuː ðə tʃeɪs/", options: ["Let's cut to the chase.", "Let's sleep on the table.", "Let's walk to the wall.", "Let's paint the clock."], correctIndex: 0),
        .init(id: "en2", langCode: "en", promptZh: "选出“这个方案非常务实”的地道表达", targetSentence: "This is a pragmatic approach.", phonetic: "/præɡˈmæt.ɪk/", options: ["This is a loud chair.", "This is a pragmatic approach.", "This is an empty rain.", "This is a blue rumor."], correctIndex: 1),
        .init(id: "ja1", langCode: "ja", promptZh: "选出“请多多关照”的正确日语表达", targetSentence: "よろしくお願いします", phonetic: "yoroshiku onegaishimasu", options: ["おやすみなさい", "よろしくお願いします", "さようなら", "いただきます"], correctIndex: 1),
        .init(id: "ko1", langCode: "ko", promptZh: "选出“辛苦了”的礼貌韩语表达", targetSentence: "수고하셨습니다", phonetic: "sugo hasyeosseumnida", options: ["수고하셨습니다", "안녕히 주무세요", "얼마예요", "어디예요"], correctIndex: 0),
        .init(id: "fr1", langCode: "fr", promptZh: "选出“很高兴认识你”的法语表达", targetSentence: "Enchanté de faire votre connaissance.", phonetic: "ɑ̃.ʃɑ̃.te", options: ["Où est la gare ?", "Enchanté de faire votre connaissance.", "Il pleut aujourd'hui.", "L'addition, s'il vous plaît."], correctIndex: 1),
        .init(id: "es1", langCode: "es", promptZh: "选出“请问多少钱？”的西班牙语表达", targetSentence: "¿Cuánto cuesta esto?", phonetic: "KWAN-toh KWES-tah", options: ["¿Cuánto cuesta esto?", "Buenos días", "Mucho gusto", "Hasta mañana"], correctIndex: 0),
        .init(id: "zh1", langCode: "zh", promptZh: "选出表示“恰到好处、不过度”的成语", targetSentence: "恰如其分", phonetic: "qià rú qí fèn", options: ["画蛇添足", "恰如其分", "南辕北辙", "掩耳盗铃"], correctIndex: 1)
    ]

    var body: some View {
        let pool = challenges.filter { $0.langCode == ui.gamifiedLang }
        let q = pool[ui.currentIdx % max(1, pool.count)]
        let locale = languages.first(where: { $0.code == ui.gamifiedLang })?.locale ?? "en-US"

        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Label("XP \(ui.xp)", systemImage: "flame.fill").foregroundStyle(.orange).font(.system(size: 13, weight: .bold))
                Label("红心 \(ui.hearts)/5", systemImage: "heart.fill").foregroundStyle(.red).font(.system(size: 13, weight: .bold))
                Label("连胜 \(ui.streak) 天", systemImage: "bolt.fill").foregroundStyle(.blue).font(.system(size: 13, weight: .bold))
                Spacer()
                if ui.hearts < 5 {
                    Button("恢复红心") { ui.hearts = 5 }.buttonStyle(.bordered).controlSize(.small)
                }
            }
            .padding(12)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))

            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 6) {
                    ForEach(languages, id: \.code) { l in
                        Button(l.label) {
                            ui.gamifiedLang = l.code
                            ui.currentIdx = 0
                            ui.selectedOption = nil
                            ui.feedbackText = ""
                        }
                        .font(.system(size: 12, weight: ui.gamifiedLang == l.code ? .semibold : .regular))
                        .padding(.horizontal, 11).padding(.vertical, 6)
                        .background(ui.gamifiedLang == l.code ? palette.accent : palette.surfaceElevated, in: Capsule())
                        .foregroundStyle(ui.gamifiedLang == l.code ? .white : palette.primaryText)
                        .buttonStyle(.plain)
                    }
                }
            }

            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text(q.promptZh).font(.system(size: 15, weight: .bold)).foregroundStyle(palette.primaryText)
                    Spacer()
                    Button { onSpeak(q.targetSentence, locale) } label: {
                        Label("听原声提示", systemImage: "speaker.wave.2.fill")
                    }
                    .buttonStyle(.bordered).controlSize(.small)
                }

                ForEach(Array(q.options.enumerated()), id: \.offset) { idx, opt in
                    let isPicked = ui.selectedOption == idx
                    Button {
                        ui.selectedOption = idx
                        if idx == q.correctIndex {
                            ui.feedbackCorrect = true
                            ui.feedbackText = "答对啦！+15 XP · 读音：\(q.phonetic)"
                            ui.xp += 15
                            UserDefaults.standard.set(ui.xp, forKey: "one_lang_gamified_xp")
                            UserDefaults.standard.set(ui.streak, forKey: "one_lang_gamified_streak")
                            onSpeak(q.targetSentence, locale)
                        } else {
                            ui.feedbackCorrect = false
                            ui.hearts = max(0, ui.hearts - 1)
                            ui.feedbackText = "再试一次！正确答案是：\(q.targetSentence)（\(q.phonetic)）"
                        }
                    } label: {
                        HStack {
                            Text("\(idx + 1).")
                                .font(.system(size: 12, weight: .bold, design: .monospaced))
                                .foregroundStyle(palette.secondaryText)
                            Text(opt).font(.system(size: 15, weight: .medium)).foregroundStyle(palette.primaryText)
                            Spacer()
                            if isPicked {
                                Image(systemName: idx == q.correctIndex ? "checkmark.circle.fill" : "xmark.circle.fill")
                                    .foregroundStyle(idx == q.correctIndex ? .green : .red)
                            }
                        }
                        .padding(11)
                        .background(palette.surface, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(isPicked ? (idx == q.correctIndex ? Color.green : Color.red) : palette.border, lineWidth: 1))
                    }
                    .buttonStyle(.plain)
                }

                if !ui.feedbackText.isEmpty {
                    HStack {
                        Text(ui.feedbackText)
                            .font(.system(size: 12.5, weight: .medium))
                            .foregroundStyle(ui.feedbackCorrect ? .green : .orange)
                        Spacer()
                        Button("下一关 →") {
                            ui.currentIdx += 1
                            ui.selectedOption = nil
                            ui.feedbackText = ""
                        }
                        .buttonStyle(.borderedProminent).controlSize(.small)
                    }
                    .padding(.top, 4)
                }
            }
            .padding(16)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 0.8))
        }
    }
}
