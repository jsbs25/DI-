import Foundation
import SwiftUI
import AppKit
import PDFKit
import CoreText

// MARK: - EARTH ONE TRILINGUAL WHOLE-BOOK ESSENCE ENGINE & EXECUTIVE PDF PUBLISHER
// Preserves the complete Page-by-Page Granular Commentary PDF 100%, while adding:
//   1. WholeBookEssenceReport — Concise, curated, publishing-grade distillation of:
//        • What the whole book is about (整本书到底讲了什么)
//        • Core values embodied across the book (整本书体现的核心价值观)
//        • Author's central philosophy & intended message (作者最想表达的思想与读者收获)
//        • Curated essential highlights & exam must-knows (全书精选重点与必考点)
//        • Key conceptual contrasts (全书贯穿的核心对比)
//        • Timeless quotes & lasting takeaways (经典原句与启发)
//   2. Full native generation & CoreGraphics/CoreText PDF export in ALL 3 languages:
//        • 中文 (zh) — Songti SC classical Chinese publishing layout
//        • العربية (ar) — Full native RTL right-aligned layout + DiwanMishafiGold royal Arabic calligraphy
//        • English (en) — Baskerville classic Oxford/Cambridge editorial layout

struct WholeBookEssenceReport: Codable, Sendable {
    let bookId: String
    let bookTitle: String
    let author: String
    let language: String           // "zh" | "ar" | "en"
    let generatedAt: Date
    let coverageNote: String
    let whatBookIsAbout: String
    let coreValues: String
    let authorPhilosophy: String
    let essentialHighlights: String
    let keyContrasts: String
    let timelessQuotes: String
    let fullText: String
    let modelUsed: String
}

final class LibraryTrilingualEssenceEngine: @unchecked Sendable {
    static let shared = LibraryTrilingualEssenceEngine()

    private let lock = NSLock()
    private var cache: [String: WholeBookEssenceReport] = [:]
    private let storeDir: URL

    private init() {
        let base = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-wholebook-guides", isDirectory: true)
        try? FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        self.storeDir = base
    }

    private func normalizedLang(_ raw: String) -> String {
        let low = raw.lowercased()
        if low.hasPrefix("ar") { return "ar" }
        if low.hasPrefix("en") { return "en" }
        return "zh"
    }

    private func cacheKey(bookId: String, lang: String) -> String {
        "\(bookId)::\(normalizedLang(lang))"
    }

    private func fileURL(bookId: String, lang: String) -> URL {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        let safe = bookId.unicodeScalars.map { allowed.contains($0) ? String($0) : "_" }.joined().prefix(80)
        return storeDir.appendingPathComponent("essence_\(safe)_\(normalizedLang(lang)).json")
    }

    func loadEssence(bookId: String, language: String) -> WholeBookEssenceReport? {
        let key = cacheKey(bookId: bookId, lang: language)
        if let mem = lock.withLock({ cache[key] }) { return mem }
        let url = fileURL(bookId: bookId, lang: language)
        guard let data = try? Data(contentsOf: url) else { return nil }
        let dec = JSONDecoder()
        dec.dateDecodingStrategy = .iso8601
        if let decoded = try? dec.decode(WholeBookEssenceReport.self, from: data),
           !decoded.whatBookIsAbout.isEmpty {
            lock.withLock { cache[key] = decoded }
            return decoded
        }
        return nil
    }

    func saveEssence(_ report: WholeBookEssenceReport) {
        let key = cacheKey(bookId: report.bookId, lang: report.language)
        lock.withLock { cache[key] = report }
        let enc = JSONEncoder()
        enc.outputFormatting = [.prettyPrinted]
        enc.dateEncodingStrategy = .iso8601
        if let data = try? enc.encode(report) {
            try? data.write(to: fileURL(bookId: report.bookId, lang: report.language), options: .atomic)
        }
    }

    /// Collects a balanced, representative whole-book digest from either existing granular commentaries OR evenly sampled pages/chapters across the entire book!
    private func buildWholeBookSourceMaterial(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        baseURL: String,
        authToken: String
    ) async -> (material: String, coverageNote: String) {
        let scholar = LibraryWholeBookScholarEngine.shared
        if let existing = scholar.loadGuide(for: book.id) {
            let valid = existing.pageCommentaries.filter { $0.modelUsed != "offline-fallback" && !$0.isFillerPage }
            if valid.count >= 3 {
                let budget = max(160, min(480, 9500 / valid.count))
                let digest = valid.map { c in
                    let block = "[\(c.unitLabel)] \(c.whatItSays) | 核心重点：\(c.keyPoints.prefix(2).joined(separator: "；")) | 价值观：\(c.coreValues)"
                    return String(block.prefix(budget))
                }.joined(separator: "\n")
                let unitWord = existing.isPDFBook ? "页" : "章"
                return (digest, "基于已精讲的 \(valid.count) / \(max(1, existing.totalUnits)) \(unitWord)精华提炼")
            }
        }

        // Otherwise sample up to 8 evenly-spaced units from opening -> middle -> finale across the ENTIRE book!
        let (total, isPDF) = scholar.totalUnits(for: book, pdfDocument: pdfDocument)
        let sampleCount = min(total, 8)
        var indices: [Int] = []
        if total <= sampleCount {
            indices = Array(1...max(1, total))
        } else {
            for i in 0..<sampleCount {
                let ratio = Double(i) / Double(max(1, sampleCount - 1))
                let u = max(1, min(total, 1 + Int(round(ratio * Double(total - 1)))))
                if !indices.contains(u) { indices.append(u) }
            }
        }

        var parts: [String] = []
        for u in indices {
            let (label, text) = await scholar.extractUnitText(
                book: book,
                pdfDocument: pdfDocument,
                unitIndex: u,
                baseURL: baseURL,
                authToken: authToken
            )
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.count >= 20 {
                parts.append("【\(label)】\n\(String(trimmed.prefix(1200)))")
            }
        }

        if parts.isEmpty && !book.summary.isEmpty {
            parts.append("【全书简介】\n\(book.summary)")
        }
        let unitWord = isPDF ? "页" : "章"
        return (parts.joined(separator: "\n\n"), "全书 \(total) \(unitWord)均匀通读采样（覆盖开篇、中段与终章，共 \(parts.count) 个核心切片）")
    }

    /// Generates a curated, concise, publishing-grade Whole-Book Essence in Chinese ("zh"), Arabic ("ar"), or English ("en").
    func generateWholeBookEssence(
        book: LibBookItem,
        pdfDocument: PDFDocument?,
        language rawLang: String,
        baseURL: String,
        authToken: String,
        forceRegenerate: Bool = false
    ) async -> WholeBookEssenceReport? {
        let lang = normalizedLang(rawLang)
        if !forceRegenerate, let cached = loadEssence(bookId: book.id, language: lang) {
            return cached
        }

        let (material, coverageNote) = await buildWholeBookSourceMaterial(
            book: book,
            pdfDocument: pdfDocument,
            baseURL: baseURL,
            authToken: authToken
        )
        guard !material.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return nil }

        let (systemPrompt, userPrompt): (String, String) = {
            switch lang {
            case "ar":
                let sys = "أنت ناقد أدبي ومفكر أكاديمي رفيع المستوى. اكتب خلاصة شاملة ومنتقاة للكتاب بأسلوب عربي فصيح بليغ وواضح، مع الالتزام التام بالعناوين الستة المحددة دون أي رموز Markdown مثل ** أو ###."
                let usr = """
                أمامك خلاصة ومقتطفات شاملة من كتاب «\(book.title)» (المؤلف: \(book.author)).
                المطلوب: إعداد **ملخص تنفيذي منتقى ومركز للكتاب بالكامل** (وليس شرحاً صفحة بصفحة)، يُبرز جوهر الكتاب وقيمه وفكر مؤلفه بأسلوب عربي فصيح راقٍ.
                التزم حرفياً بالعناوين الستة التالية (احتفظ بالأقواس 【】 دون ** أو ###):

                【ملخص الكتاب الشامل】
                فقرتان إلى ثلاث فقرات تشرح بوضوح وعمق عمَّ يتحدث هذا الكتاب وما هي قضيته المركزية وخطه العام من البداية إلى النهاية.

                【القيم الجوهرية والمبادئ الأساسية】
                استخلص أهم القيم الأخلاقية والفكرية والإنسانية التي يجسدها الكتاب (في 4–6 نقاط تبدأ كل نقطة بـ "- ").

                【فكر المؤلف وما يريد إيصاله للقارئ】
                اشرح بعمق: ما هي الفكرة الجوهرية التي أراد المؤلف ترسيخها؟ وما الأثر الذي يريد أن يخرج به القارئ بعد إتمام الكتاب؟

                【أهم المحاور ونقاط الامتحان الجوهرية】
                لخِّص أبرز 5–7 نقاط ومعارف لا غنى عنها لفهم الكتاب أو الإجابة عن أسئلة الامتحانات فيه (تبدأ كل نقطة بـ "- ").

                【أبرز المقارنات والتمايزات الفكرية】
                استعرض أهم المقارنات والمقابلات الفكرية التي يبني عليها الكتاب حججه (مثل الحق مقابل الباطل، العلم مقابل التقليد، النظرية مقابل العمل).

                【أبرز الاقتباسات والثمار العملية】
                اختر أهم 3–5 مصطلحات أو عبارات جوهرية في الكتاب مع أثرها العملي في حياة القارئ.

                【مادة الكتاب】
                \(String(material.prefix(8800)))
                """
                return (sys, usr)

            case "en":
                let sys = "You are an eminent literary critic and academic editor. Write a refined, curated Executive Whole-Book Essence in crisp, eloquent English. Strictly follow the 6 bracketed headings below with ZERO Markdown symbols (** or ###)."
                let usr = """
                Below is representative source material from "\(book.title)" (Author: \(book.author)).
                Create a **curated, high-signal Executive Whole-Book Essence** (NOT a page-by-page breakdown) capturing what the book truly conveys, its core values, and the author's central philosophy.
                Strictly use these 6 exact headings (keep the 【】 brackets, no ** or ###):

                【What This Book Is About】
                2–3 crisp, authoritative paragraphs explaining the book's overarching narrative, core thesis, and intellectual arc from beginning to end.

                【Core Values & Foundational Principles】
                Distill the 4–6 deepest moral, philosophical, or intellectual values embodied across the entire book (start each bullet with "- ").

                【Author's Central Philosophy & Message】
                Explain deeply: what central worldview or idea is the author determined to express, and what transformation does the author hope the reader walks away with?

                【Essential Takeaways & Exam Highlights】
                List the 5–7 indispensable concepts, definitions, and must-know points across the whole book (start each bullet with "- ").

                【Key Contrasts & Conceptual Distinctions】
                Illuminate the defining contrasts running through the book (e.g., opposing schools of thought, surface vs. essence, theory vs. practice).

                【Memorable Quotes & Lasting Reader Takeaways】
                Highlight 3–5 pivotal terms/quotes (preserving original Arabic/foreign key terms where relevant) and their practical resonance today.

                【Book Material】
                \(String(material.prefix(8800)))
                """
                return (sys, usr)

            default:
                let sys = "你是顶级人文与学术出版总编。请撰写一份凝练、深刻、精选级的「整书精华总览」（不是一页一页流水账），用优美精准的简体中文讲透整本书讲了什么、体现的核心价值观、作者最想表达的思想。严格使用以下 6 个【】标题，禁用 ** 或 ###。"
                let usr = """
                以下是《\(book.title)》（作者：\(book.author)）的全书核心采样与精讲材料。
                请撰写一份**特别精选、高度凝练、可直接出版收藏的「整书精华总览」**（不是一页一页罗列，而是站在整本书的高度俯瞰全局）：
                严格按以下 6 个固定标题输出（保留【】标题，不要用 ** 或 ###）：

                【整本书到底讲了什么】
                用 2–3 段极其透彻凝练的话，讲清整本书的主题、核心脉络、全书如何层层展开并收束。

                【整本书体现的核心价值观】
                系统提炼整本书最根本的 4–6 条核心价值观、道德立场与精神底色（每条以 "- " 开头，深入浅出）。

                【作者最想表达的思想与写书初衷】
                直击灵魂地回答：作者写这本书最想传递什么核心思想？反对什么、倡导什么？最希望读者读完带走什么？

                【全书精选核心重点与必考点】
                精选全书最不可遗漏的 5–7 个关键知识点与考试必考核心（每条以 "- " 开头，简明精准）。

                【全书贯穿的核心对比与辨析】
                提炼全书最重要的几组思想对比（例如正反立场、易混概念辨析、知与行的对比等）。

                【经典原词金句与现实启发】
                精选全书最有分量的 3–5 个关键原词/金句（如原书含阿语/英语则保留原词配中文释义）以及对当代读者的长远启发。

                【全书素材】
                \(String(material.prefix(8800)))
                """
                return (sys, usr)
            }
        }()

        guard let ai = await LibraryWholeBookScholarEngine.shared.callResilientScholarAI(
            prompt: userPrompt,
            systemPrompt: systemPrompt,
            baseURL: baseURL,
            authToken: authToken,
            timeout: 45,
            preferLocalFirst: false
        ) else {
            return nil
        }

        let reply = ai.reply.trimmingCharacters(in: .whitespacesAndNewlines)
        guard reply.count >= 80 else { return nil }

        let (about, values, philosophy, highlights, contrasts, quotes): (String, String, String, String, String, String) = {
            switch lang {
            case "ar":
                let allK = ["ملخص الكتاب الشامل", "القيم الجوهرية", "فكر المؤلف", "أهم المحاور", "نقاط الامتحان", "المقارنات والتمايزات", "الاقتباسات والثمار"]
                let s1 = Self.extractLocalizedSection(targets: ["ملخص الكتاب الشامل", "ملخص الكتاب"], allHeadings: allK, from: reply) ?? String(reply.prefix(700))
                let s2 = Self.extractLocalizedSection(targets: ["القيم الجوهرية", "المبادئ الأساسية"], allHeadings: allK, from: reply) ?? ""
                let s3 = Self.extractLocalizedSection(targets: ["فكر المؤلف", "ما يريد إيصاله"], allHeadings: allK, from: reply) ?? ""
                let s4 = Self.extractLocalizedSection(targets: ["أهم المحاور", "نقاط الامتحان"], allHeadings: allK, from: reply) ?? ""
                let s5 = Self.extractLocalizedSection(targets: ["المقارنات والتمايزات", "المقارنات"], allHeadings: allK, from: reply) ?? ""
                let s6 = Self.extractLocalizedSection(targets: ["الاقتباسات والثمار", "الاقتباسات"], allHeadings: allK, from: reply) ?? ""
                return (s1, s2, s3, s4, s5, s6)
            case "en":
                let allK = ["What This Book Is About", "Core Values", "Author's Central Philosophy", "Author’s Central Philosophy", "Essential Takeaways", "Exam Highlights", "Key Contrasts", "Memorable Quotes"]
                let s1 = Self.extractLocalizedSection(targets: ["What This Book Is About", "Overview"], allHeadings: allK, from: reply) ?? String(reply.prefix(700))
                let s2 = Self.extractLocalizedSection(targets: ["Core Values", "Foundational Principles"], allHeadings: allK, from: reply) ?? ""
                let s3 = Self.extractLocalizedSection(targets: ["Author's Central Philosophy", "Author’s Central Philosophy", "Message"], allHeadings: allK, from: reply) ?? ""
                let s4 = Self.extractLocalizedSection(targets: ["Essential Takeaways", "Exam Highlights"], allHeadings: allK, from: reply) ?? ""
                let s5 = Self.extractLocalizedSection(targets: ["Key Contrasts", "Conceptual Distinctions"], allHeadings: allK, from: reply) ?? ""
                let s6 = Self.extractLocalizedSection(targets: ["Memorable Quotes", "Reader Takeaways"], allHeadings: allK, from: reply) ?? ""
                return (s1, s2, s3, s4, s5, s6)
            default:
                let allK = ["整本书到底讲了什么", "整本书讲了什么", "整本书体现的核心价值观", "核心价值观", "作者最想表达的思想", "写书初衷", "全书精选核心重点", "必考点", "全书贯穿的核心对比", "核心对比", "经典原词金句", "现实启发"]
                let s1 = Self.extractLocalizedSection(targets: ["整本书到底讲了什么", "整本书讲了什么"], allHeadings: allK, from: reply) ?? String(reply.prefix(700))
                let s2 = Self.extractLocalizedSection(targets: ["整本书体现的核心价值观", "核心价值观"], allHeadings: allK, from: reply) ?? ""
                let s3 = Self.extractLocalizedSection(targets: ["作者最想表达的思想", "写书初衷"], allHeadings: allK, from: reply) ?? ""
                let s4 = Self.extractLocalizedSection(targets: ["全书精选核心重点", "必考点"], allHeadings: allK, from: reply) ?? ""
                let s5 = Self.extractLocalizedSection(targets: ["全书贯穿的核心对比", "核心对比"], allHeadings: allK, from: reply) ?? ""
                let s6 = Self.extractLocalizedSection(targets: ["经典原词金句", "现实启发"], allHeadings: allK, from: reply) ?? ""
                return (s1, s2, s3, s4, s5, s6)
            }
        }()

        let report = WholeBookEssenceReport(
            bookId: book.id,
            bookTitle: book.title,
            author: book.author,
            language: lang,
            generatedAt: Date(),
            coverageNote: coverageNote,
            whatBookIsAbout: about,
            coreValues: values,
            authorPhilosophy: philosophy,
            essentialHighlights: highlights,
            keyContrasts: contrasts,
            timelessQuotes: quotes,
            fullText: reply,
            modelUsed: ai.model
        )
        saveEssence(report)
        return report
    }

    private static func extractLocalizedSection(targets: [String], allHeadings: [String], from text: String) -> String? {
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        func isAnyHeading(_ raw: String) -> Bool {
            let t = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !t.isEmpty, t.count <= 68 else { return false }
            let clean = t
                .replacingOccurrences(of: "^[\\s#*【\\[\\(（0-9.、\\-]+", with: "", options: .regularExpression)
                .replacingOccurrences(of: "[\\*】\\]\\)）:：\\s]+$", with: "", options: .regularExpression)
            return allHeadings.contains(where: { clean.localizedCaseInsensitiveContains($0) })
        }
        var capturing = false
        var out: [String] = []
        for line in lines {
            let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
            if isAnyHeading(trimmed) {
                if targets.contains(where: { trimmed.localizedCaseInsensitiveContains($0) }) {
                    capturing = true
                    continue
                } else if capturing {
                    break
                }
            } else if capturing {
                out.append(line)
            }
        }
        let joined = out.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        return joined.isEmpty ? nil : joined
    }
}

// MARK: - Dedicated Trilingual Executive Whole-Book Essence PDF Publisher (ZH / AR RTL / EN — ZERO WebKit!)

extension LibraryStudyGuidePDFExporter {
    static func exportWholeBookEssencePDF(
        book: LibBookItem,
        essence: WholeBookEssenceReport,
        destinationURL: URL
    ) -> ExportOutcome {
        let lang = essence.language.lowercased()
        let isArabic = lang.hasPrefix("ar")
        let isEnglish = lang.hasPrefix("en")

        let pageRect = CGRect(x: 0, y: 0, width: 595.28, height: 841.89) // A4
        let marginX: CGFloat = 56
        let marginTop: CGFloat = 60
        let marginBottom: CGFloat = 56
        let contentWidth = pageRect.width - marginX * 2
        let contentHeight = pageRect.height - marginTop - marginBottom

        let inkColor = NSColor(calibratedRed: 0.13, green: 0.11, blue: 0.09, alpha: 1.0)
        let mutedColor = NSColor(calibratedRed: 0.43, green: 0.39, blue: 0.34, alpha: 1.0)
        let accentColor = NSColor(calibratedRed: 0.61, green: 0.36, blue: 0.18, alpha: 1.0)
        let goldAccent = NSColor(calibratedRed: 0.18, green: 0.42, blue: 0.66, alpha: 1.0)

        func bodyFont(_ size: CGFloat, bold: Bool = false) -> NSFont {
            if isArabic {
                return LibraryRoyalFontCatalog.resolveNSFont(family: bold ? "Geeza Pro" : "Mishafi Gold", size: bold ? size : size + 2.5, bold: bold)
            } else if isEnglish {
                return LibraryRoyalFontCatalog.resolveNSFont(family: "Baskerville", size: size + 0.5, bold: bold)
            } else {
                return LibraryRoyalFontCatalog.resolveNSFont(family: "Songti SC", size: size, bold: bold)
            }
        }

        let body = NSMutableAttributedString()

        func appendSectionHeading(_ title: String, color: NSColor = accentColor) {
            let p = NSMutableParagraphStyle()
            p.baseWritingDirection = isArabic ? .rightToLeft : .leftToRight
            p.alignment = isArabic ? .right : .left
            p.paragraphSpacingBefore = 18
            p.paragraphSpacing = 7
            body.append(NSAttributedString(string: "\(title)\n", attributes: [
                .font: bodyFont(isArabic ? 14.5 : 13.8, bold: true),
                .foregroundColor: color,
                .paragraphStyle: p
            ]))
        }

        func appendBodyText(_ raw: String) {
            let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return }
            let lines = trimmed.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
            for rawLine in lines {
                let clean = rawLine
                    .replacingOccurrences(of: "**", with: "")
                    .replacingOccurrences(of: "###", with: "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                guard !clean.isEmpty else { continue }
                let isBullet = clean.hasPrefix("- ") || clean.hasPrefix("• ") || clean.hasPrefix("* ")
                let text = isBullet ? "•  " + String(clean.dropFirst(2)).trimmingCharacters(in: .whitespaces) : clean
                let lineRTL = isArabic || BookTextCleaner.isArabicHeavyText(text)
                let p = NSMutableParagraphStyle()
                p.baseWritingDirection = lineRTL ? .rightToLeft : .leftToRight
                p.alignment = lineRTL ? .right : .natural
                p.lineSpacing = isArabic ? 6.5 : 5.5
                p.paragraphSpacing = isBullet ? 5.5 : 8.5
                if isBullet {
                    p.headIndent = 14
                    p.firstLineHeadIndent = 4
                } else if !isArabic && !isEnglish {
                    p.firstLineHeadIndent = 22
                }
                body.append(NSAttributedString(string: text + "\n", attributes: [
                    .font: bodyFont(11.3, bold: false),
                    .foregroundColor: inkColor,
                    .paragraphStyle: p
                ]))
            }
        }

        let headings: (String, String, String, String, String, String) = {
            if isArabic {
                return (
                    "أولاً · ملخص الكتاب الشامل: عمَّ يتحدث الكتاب",
                    "ثانياً · القيم الجوهرية والمبادئ الأساسية",
                    "ثالثاً · فكر المؤلف وما يريد إيصاله للقارئ",
                    "رابعاً · أهم المحاور ونقاط الامتحان الجوهرية",
                    "خامساً · أبرز المقارنات والتمايزات الفكرية",
                    "سادساً · أبرز الاقتباسات والثمار العملية"
                )
            } else if isEnglish {
                return (
                    "I. Executive Overview — What This Book Is About",
                    "II. Core Values & Foundational Principles",
                    "III. Author's Central Philosophy & Message to Readers",
                    "IV. Essential Takeaways & Exam Highlights",
                    "V. Key Contrasts & Conceptual Distinctions",
                    "VI. Memorable Quotes & Lasting Reader Takeaways"
                )
            } else {
                return (
                    "一、整本书到底讲了什么（精选总览）",
                    "二、整本书体现的核心价值观",
                    "三、作者最想表达的核心思想与写书初衷",
                    "四、全书精选核心重点与考试必考点",
                    "五、全书贯穿的核心对比与概念辨析",
                    "六、经典原词金句与读完带走的启发"
                )
            }
        }()

        if !essence.whatBookIsAbout.isEmpty { appendSectionHeading(headings.0, color: accentColor); appendBodyText(essence.whatBookIsAbout) }
        if !essence.coreValues.isEmpty { appendSectionHeading(headings.1, color: accentColor); appendBodyText(essence.coreValues) }
        if !essence.authorPhilosophy.isEmpty { appendSectionHeading(headings.2, color: goldAccent); appendBodyText(essence.authorPhilosophy) }
        if !essence.essentialHighlights.isEmpty { appendSectionHeading(headings.3, color: NSColor(calibratedRed: 0.72, green: 0.16, blue: 0.14, alpha: 1.0)); appendBodyText(essence.essentialHighlights) }
        if !essence.keyContrasts.isEmpty { appendSectionHeading(headings.4, color: goldAccent); appendBodyText(essence.keyContrasts) }
        if !essence.timelessQuotes.isEmpty { appendSectionHeading(headings.5, color: mutedColor); appendBodyText(essence.timelessQuotes) }

        if body.length == 0 {
            appendBodyText(essence.fullText)
        }

        let framesetter = CTFramesetterCreateWithAttributedString(body as CFAttributedString)
        var pageRanges: [CFRange] = []
        var loc = 0
        let totalLen = body.length
        while loc < totalLen {
            let path = CGPath(rect: CGRect(x: 0, y: 0, width: contentWidth, height: contentHeight), transform: nil)
            let frame = CTFramesetterCreateFrame(framesetter, CFRange(location: loc, length: 0), path, nil)
            let vis = CTFrameGetVisibleStringRange(frame)
            guard vis.length > 0 else { break }
            pageRanges.append(vis)
            loc += vis.length
        }

        let totalPages = 1 + pageRanges.count
        var mediaBox = pageRect
        guard let ctx = CGContext(destinationURL as CFURL, mediaBox: &mediaBox, nil) else {
            return ExportOutcome(ok: false, url: nil, pageCount: 0, fileSizeBytes: 0, summary: "无法创建精华 PDF：\(destinationURL.path)")
        }

        let df = DateFormatter()
        df.dateFormat = "yyyy-MM-dd HH:mm"
        let dateStr = df.string(from: Date())

        // Page 1: Museum-Grade Localized Executive Cover Page (Right-edge royal spine bar for Arabic RTL!)
        ctx.beginPDFPage(nil)
        ctx.setFillColor(NSColor(calibratedRed: 0.988, green: 0.980, blue: 0.962, alpha: 1.0).cgColor)
        ctx.fill(pageRect)
        ctx.setFillColor(accentColor.cgColor)
        let spineX: CGFloat = isArabic ? (pageRect.width - 46.5) : 42.0
        ctx.fill(CGRect(x: spineX, y: 86, width: 4.5, height: pageRect.height - 172))

        let nsCoverCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = nsCoverCtx

        let coverPara = NSMutableParagraphStyle()
        coverPara.baseWritingDirection = isArabic ? .rightToLeft : .leftToRight
        coverPara.alignment = isArabic ? .right : .left
        coverPara.lineSpacing = 8

        let coverTag = isArabic
            ? "EARTH ONE · الخلاصة التنفيذية المنتقاة للكتاب بالكامل"
            : (isEnglish ? "EARTH ONE · EXECUTIVE WHOLE-BOOK ESSENCE EDITION" : "EARTH ONE · 整书精华总览典藏版（核心价值观与作者思想精选）")
        let coverSubtitle = isArabic
            ? "عمَّ يتحدث الكتاب · القيم الجوهرية · فكر المؤلف · أهم المحاور والمقارنات"
            : (isEnglish ? "What the Book Is About · Core Values · Author's Philosophy · Key Takeaways" : "整本书讲了什么 · 核心价值观 · 作者思想 · 精选重点与深度对比")
        let coverTitleStr = isArabic ? "«\(book.title)»" : (isEnglish ? book.title : "《\(book.title)》")

        (coverTag as NSString).draw(
            in: NSRect(x: 68, y: pageRect.height - 156, width: pageRect.width - 136, height: 34),
            withAttributes: [.font: bodyFont(12.0, bold: true), .foregroundColor: accentColor, .paragraphStyle: coverPara]
        )
        (coverTitleStr as NSString).draw(
            in: NSRect(x: 68, y: pageRect.height - 336, width: pageRect.width - 136, height: 155),
            withAttributes: [.font: bodyFont(26.0, bold: true), .foregroundColor: inkColor, .paragraphStyle: coverPara]
        )
        (coverSubtitle as NSString).draw(
            in: NSRect(x: 68, y: pageRect.height - 392, width: pageRect.width - 136, height: 46),
            withAttributes: [.font: bodyFont(12.8, bold: false), .foregroundColor: mutedColor, .paragraphStyle: coverPara]
        )

        let metaLines: [String] = isArabic ? [
            "المؤلف: \(book.author)",
            "اللغة: العربية الفصحى (إصدار الخلاصة التنفيذية)",
            "تاريخ التصدير: \(dateStr)",
            "إجمالي الصفحات: \(totalPages) صفحات"
        ] : (isEnglish ? [
            "Author: \(book.author)",
            "Edition: Executive Whole-Book Essence (English)",
            "Exported: \(dateStr)",
            "Total Pages: \(totalPages) pages"
        ] : [
            "作者：\(book.author)",
            "版本：整书精华总览版（简体中文 · 非逐页流水版）",
            "生成时间：\(dateStr)",
            "共 \(totalPages) 页 · 完整逐页精讲版仍独立保留"
        ])

        var metaY: CGFloat = 218
        for line in metaLines {
            (line as NSString).draw(
                in: NSRect(x: 68, y: metaY, width: pageRect.width - 136, height: 24),
                withAttributes: [.font: bodyFont(10.8, bold: false), .foregroundColor: mutedColor, .paragraphStyle: coverPara]
            )
            metaY -= 22
        }
        NSGraphicsContext.restoreGraphicsState()
        ctx.endPDFPage()

        // Content Pages
        for (idx, range) in pageRanges.enumerated() {
            ctx.beginPDFPage(nil)
            ctx.setFillColor(NSColor.white.cgColor)
            ctx.fill(pageRect)

            let nsPageCtx = NSGraphicsContext(cgContext: ctx, flipped: false)
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = nsPageCtx

            let hdrPara = NSMutableParagraphStyle()
            hdrPara.baseWritingDirection = isArabic ? .rightToLeft : .leftToRight
            hdrPara.alignment = isArabic ? .right : .left
            let hdrText = isArabic
                ? "«\(book.title)» · الخلاصة التنفيذية"
                : (isEnglish ? "\(book.title) · Executive Essence" : "《\(book.title)》 · 整书精华总览")
            (hdrText as NSString).draw(
                in: NSRect(x: marginX, y: pageRect.height - 38, width: contentWidth, height: 18),
                withAttributes: [.font: bodyFont(9.0, bold: false), .foregroundColor: mutedColor, .paragraphStyle: hdrPara]
            )

            ctx.setStrokeColor(NSColor(calibratedWhite: 0.88, alpha: 1.0).cgColor)
            ctx.setLineWidth(0.5)
            ctx.move(to: CGPoint(x: marginX, y: pageRect.height - 44))
            ctx.addLine(to: CGPoint(x: pageRect.width - marginX, y: pageRect.height - 44))
            ctx.strokePath()

            let pageNumStr = isArabic ? "صفحة \(idx + 2) من \(totalPages)" : (isEnglish ? "Page \(idx + 2) of \(totalPages)" : "第 \(idx + 2) / \(totalPages) 页")
            (pageNumStr as NSString).draw(
                at: NSPoint(x: pageRect.width / 2 - 36, y: 26),
                withAttributes: [.font: bodyFont(9.0, bold: false), .foregroundColor: mutedColor]
            )
            NSGraphicsContext.restoreGraphicsState()

            ctx.saveGState()
            let textPath = CGPath(rect: CGRect(x: marginX, y: marginBottom, width: contentWidth, height: contentHeight), transform: nil)
            let frame = CTFramesetterCreateFrame(framesetter, range, textPath, nil)
            CTFrameDraw(frame, ctx)
            ctx.restoreGState()
            ctx.endPDFPage()
        }

        ctx.closePDF()
        let size = (try? FileManager.default.attributesOfItem(atPath: destinationURL.path)[.size] as? Int) ?? 0
        return ExportOutcome(
            ok: size > 1024,
            url: destinationURL,
            pageCount: totalPages,
            fileSizeBytes: size,
            summary: "已导出整书精华总览 PDF（\(isArabic ? "العربية" : (isEnglish ? "English" : "中文"))，共 \(totalPages) 页，\(max(1, size / 1024)) KB）"
        )
    }
}
