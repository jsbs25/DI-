import SwiftUI
import AppKit
import PDFKit
import Vision
import Foundation

// MARK: - 1. BookTextCleaner & Arabic Normalizer (1:1 Native Port of GitHub DI- bookTextCleaner.ts + arabicTextNormalize.ts + CleanReadingProse.tsx)

enum LibraryProseBlockKind: String, Codable, Hashable {
    case h1
    case h2
    case paragraph
    case footnote
    case listItem
    case figure
}

struct LibraryProseBlock: Identifiable, Codable, Hashable {
    let id: String
    let kind: LibraryProseBlockKind
    let text: String
    var imagePath: String? = nil
    var caption: String? = nil
}

enum BookTextCleaner {
    static func containsArabic(_ text: String) -> Bool {
        text.unicodeScalars.contains { scalar in
            let v = scalar.value
            return (0x0600...0x06FF).contains(v) || (0x0750...0x077F).contains(v)
                || (0x08A0...0x08FF).contains(v) || (0xFB50...0xFDFF).contains(v)
                || (0xFE70...0xFEFF).contains(v)
        }
    }

    static func isArabicHeavyText(_ text: String) -> Bool {
        var arCount = 0
        var otherCount = 0
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x0600...0x06FF).contains(v) || (0x0750...0x077F).contains(v)
                || (0x08A0...0x08FF).contains(v) || (0xFB50...0xFDFF).contains(v)
                || (0xFE70...0xFEFF).contains(v) {
                arCount += 1
            } else if (0x0041...0x007A).contains(v) || (0x4E00...0x9FFF).contains(v) {
                otherCount += 1
            }
        }
        return arCount >= 6 && Double(arCount) >= Double(otherCount) * 0.4
    }

    static func stripArabicDiacritics(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        for s in text.unicodeScalars {
            let v = s.value
            let isMark = (0x0610...0x061A).contains(v) || (0x064B...0x065F).contains(v)
                || v == 0x0670 || (0x06D6...0x06ED).contains(v)
                || (0x08D3...0x08FF).contains(v) || v == 0x0640
            if !isMark { out.append(s) }
        }
        return String(out)
    }

    /// Detects broken Word / Acrobat / Shamela / PDFKit Arabic text layers:
    /// 1) Reversed ligatures (الله -> هللا, الإسلام -> اإلسالم, السلام -> السالم, الحمد لله -> الحمد هلل)
    /// 2) Shattered single-letter & detached-harakat runs (e.g. "ُ ِم ْ ل س المُ َ َ ة قيد ِ إ ِ ع َ داد")
    /// 3) Visually reversed LTR Arabic words ("يف", "نم", "ىلع", "باتك")
    /// 4) Enclosing boxes / PUA / custom font glyph leakage
    /// When true, raw PDFKit text MUST NOT be trusted — trigger Server Arabic OCR + Vision OCR instead!
    static func detectArabicPdfLigatureCorruption(_ text: String) -> Bool {
        guard containsArabic(text) else { return false }
        let nfkc = text.precomposedStringWithCompatibilityMapping
        let plain = stripArabicDiacritics(nfkc)

        // 1. Definite reversed-ligature artifacts
        let definitePatterns = [
            "هللا", "اإل", "األ", "اآل", "إال", "أال", "آال", "بأال", "فأال",
            "اإلسالم", "اإليمان", "اإلمام", "اإلنسان", "الحمد هلل", "فالحمد هلل",
            "سبحان هلل", "الشكر هلل", "ورحمة هللا", "وصلى هللا", "بسم هللا",
            "السالم عليكم", "عليه السالم", "وعليكم السالم"
        ]
        if definitePatterns.contains(where: { plain.contains($0) }) {
            return true
        }
        let suspectWords = ["هلل", "فال", "وال", "كالم", "خالف", "صالة", "المية", "إعالم", "أعالم", "تالميذ", "مالحظ", "عالمات"]
        let tokens = plain.components(separatedBy: CharacterSet.whitespacesAndNewlines.union(.punctuationCharacters)).filter { !$0.isEmpty }
        if suspectWords.filter({ tokens.contains($0) }).count >= 2 {
            return true
        }

        // 2. Visually reversed Arabic words (LTR-encoded Arabic PDFs)
        let reversedWords: Set<String> = ["يف", "نم", "ىلع", "ىلإ", "نع", "لاق", "اذه", "يتلا", "يذلا", "ناك", "باتك", "مسب", "نمحرلا", "ميحرلا", "هيلع", "ملسو"]
        if tokens.filter({ reversedWords.contains($0) }).count >= 2 {
            return true
        }

        // 3. Shattered Arabic letters & detached Harakat/Tashkeel (e.g. "الم َم ْ ل َك َ ة ِ" or "إ ِ ع َ داد")
        let detachedHarakatMatches = nfkc.matchesCount(of: "\\s+[\\u{064B}-\\u{065F}\\u{0670}]")
        if detachedHarakatMatches >= 3 {
            return true
        }
        let validSingleArabic: Set<String> = ["و", "ف", "ب", "ل", "ك", "أ", "م", "ه", "ص", "ج"]
        let arabicTokens = tokens.filter { containsArabic($0) }
        if arabicTokens.count >= 8 {
            let shatteredCount = arabicTokens.filter { tok in
                let stripped = stripArabicDiacritics(tok)
                if stripped.isEmpty { return true }
                if stripped.count == 1 && !validSingleArabic.contains(stripped) { return true }
                return false
            }.count
            if Double(shatteredCount) / Double(arabicTokens.count) >= 0.22 {
                return true
            }
        }

        // 4. Enclosing boxes / PUA / object replacement leakage from broken custom Arabic fonts
        let badScalars = text.unicodeScalars.contains { s in
            (0x20DD...0x20E0).contains(s.value) || s.value == 0xFFFC || (0xF000...0xF0FF).contains(s.value)
        }
        return badScalars
    }

    static func encodeFigureToken(imagePath: String, alt: String = "", caption: String = "") -> String {
        var dict: [String: String] = ["src": imagePath]
        let cleanAlt = alt.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        let cleanCap = caption.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        if !cleanAlt.isEmpty { dict["alt"] = String(cleanAlt.prefix(200)) }
        if !cleanCap.isEmpty { dict["caption"] = String(cleanCap.prefix(280)) }
        if let data = try? JSONSerialization.data(withJSONObject: dict, options: []),
           let json = String(data: data, encoding: .utf8) {
            return "[[ONE_FIG:\(json)]]"
        }
        return ""
    }

    static func parseFigureToken(_ line: String) -> (src: String, caption: String)? {
        let t = line.trimmingCharacters(in: .whitespacesAndNewlines)
        guard t.hasPrefix("[[ONE_FIG:"), t.hasSuffix("]]") else { return nil }
        let jsonStr = String(t.dropFirst(10).dropLast(2))
        guard let data = jsonStr.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let src = obj["src"] as? String, !src.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            return nil
        }
        let caption = ((obj["caption"] as? String) ?? (obj["alt"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return (src.trimmingCharacters(in: .whitespacesAndNewlines), caption)
    }

    /// Normalizes Arabic Presentation Forms-A/B & re-attaches detached Harakat cleanly.
    static func normalizeArabicProse(_ raw: String) -> String {
        guard containsArabic(raw) else { return raw }
        var text = raw.precomposedStringWithCompatibilityMapping
        // Strip enclosing boxes / PUA glyphs & zero-width direction noise
        text = text.replacingOccurrences(of: "[\\u{20DD}-\\u{20E0}\\u{FFFC}\\u{F000}-\\u{F0FF}\\u{200E}\\u{200F}\\u{202A}-\\u{202E}\\u{FEFF}]", with: "", options: .regularExpression)
        // Re-attach stray spaces before Arabic diacritics
        text = text.replacingOccurrences(of: "\\s+([\\u{064B}-\\u{065F}\\u{0670}])", with: "$1", options: .regularExpression)
        // Fix unambiguous ligature typos in metadata / OCR output
        let fixes: [(String, String)] = [
            ("هللا", "الله"), ("اإلسالم", "الإسلام"), ("الإسالم", "الإسلام"),
            ("اإل", "الإ"), ("األ", "الأ"), ("اآل", "الآ"), ("إال", "إلا")
        ]
        for (bad, good) in fixes {
            text = text.replacingOccurrences(of: bad, with: good)
        }
        return text.replacingOccurrences(of: "[ \\t]{2,}", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Anti-refusal guard (aligned with GitHub pdfEbookExtractor.ts isLikelyOcrRefusal):
    /// NEVER accept vision-model refusal prose as real book text!
    static func isLikelyOcrRefusal(_ text: String) -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.isEmpty { return true }
        let patterns = [
            "no image (or|was|has been) (provided|received|attached|supplied)",
            "no (scanned )?(page|image) (was )?(provided|received)",
            "please (upload|provide|attach).{0,50}(image|page|scan|photo)",
            "i (cannot|can't|can not|am unable to|'m unable to) (see|view|read|process|access).{0,40}(image|page|scan|photo|file)",
            "as an ai (language )?model",
            "没有(提供|收到|附上).{0,16}(图片|图像|页面|扫描)",
            "请(上传|提供|附上).{0,24}(图片|图像|扫描|页面|照片)",
            "无法(识别|读取|查看|处理).{0,16}(图片|图像|页面)",
            "未(收到|提供).{0,12}(图片|图像|页面)"
        ]
        for pat in patterns {
            if t.range(of: pat, options: [.regularExpression, .caseInsensitive]) != nil {
                return true
            }
        }
        return false
    }

    /// Shared book text cleaner (1:1 port of GitHub bookTextCleaner.ts):
    /// Strips broken cid tokens, PDF dingbats/boxes, markdown tokens, standalone page numbers,
    /// TOC dot leaders, and footnote citation brackets while keeping clean headings & prose intact.
    static func sanitizeImportedBookText(_ raw: String, preserveHeadings: Bool = true) -> String {
        guard !raw.isEmpty else { return "" }
        // Preserve inline EPUB figure tokens [[ONE_FIG:...]] untouched (aligned with GitHub bookTextCleaner.ts!)
        var preservedFigures: [String] = []
        var text = raw.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
        if text.contains("[[ONE_FIG:") {
            if let rx = try? NSRegularExpression(pattern: "\\[\\[ONE_FIG:[^\\n]+?\\]\\]") {
                let ns = text as NSString
                let matches = rx.matches(in: text, range: NSRange(location: 0, length: ns.length))
                var rebuilt = text
                for m in matches.reversed() {
                    let token = ns.substring(with: m.range)
                    let idx = preservedFigures.count
                    preservedFigures.append(token)
                    if let r = Range(m.range, in: rebuilt) {
                        rebuilt.replaceSubrange(r, with: "\n\nONEFIGPLACEHOLDER\(idx)END\n\n")
                    }
                }
                text = rebuilt
            }
        }
        text = text
            .replacingOccurrences(of: "\u{0000}", with: "")
            .replacingOccurrences(of: "\\(cid:\\d+\\)", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "\\bcid:\\d+\\b", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "[\\u{FFFD}\\u{FFFC}\\u{20DD}-\\u{20E0}\\u{200E}\\u{200F}\\u{202A}-\\u{202E}\\u{2066}-\\u{2069}\\u{FEFF}\\u{E000}-\\u{F8FF}]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "[\\u{2500}-\\u{25FF}\\u{2600}-\\u{27BF}\\u{2B00}-\\u{2BFF}]", with: " ", options: .regularExpression)
            .replacingOccurrences(of: "[•‣◦⁃∙⋅※†‡§¶◊■□◆◇▪▫●○★☆❖❥❦❧→←↑↓↔]", with: " ", options: .regularExpression)

        // Strip inline markdown wrappers & inline footnote numbers hugging Arabic/CJK/Latin words (e.g. بصيرة(1))
        text = text
            .replacingOccurrences(of: "\\*\\*\\*([^\\*\\n]+)\\*\\*\\*", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "\\*\\*([^\\*\\n]+)\\*\\*", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "__([^_\\n]+)__", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "`([^`\\n]+)`", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "\\[(edit|编辑|تعديل|citation needed|note\\s*\\d*|ref\\s*\\d*|注\\s*\\d*|p\\.?\\s*\\d+)\\]", with: " ", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "\\[[\\d٠-٩]{1,4}\\]", with: "", options: .regularExpression)
            .replacingOccurrences(of: "([\\p{L}.,;:!?。，、；：！？،؛؟])\\(\\s*[\\d٠-٩]{1,3}\\s*\\)", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "[¹²³⁴⁵⁶⁷⁸⁹⁰₀₁₂₃₄₅₆₇₈₉⁽⁾]+", with: "", options: .regularExpression)

        var cleanedLines: [String] = []
        for rawLine in text.components(separatedBy: "\n") {
            var line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty {
                cleanedLines.append("")
                continue
            }

            // Keep intentional OCR/ebook heading markers "## " / "### " when preserveHeadings is true
            var headingPrefix = ""
            if preserveHeadings {
                if line.hasPrefix("### ") {
                    headingPrefix = "### "
                    line = String(line.dropFirst(4)).trimmingCharacters(in: .whitespaces)
                } else if line.hasPrefix("## ") {
                    headingPrefix = "## "
                    line = String(line.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                } else if line.hasPrefix("# ") {
                    headingPrefix = "## "
                    line = String(line.dropFirst(2)).trimmingCharacters(in: .whitespaces)
                }
            } else {
                line = line.replacingOccurrences(of: "^#{1,6}\\s+", with: "", options: .regularExpression)
            }
            line = line.replacingOccurrences(of: "^>\\s?", with: "", options: .regularExpression)

            // Drop pure separator/ornament lines (---, ===, ***, ___)
            if line.range(of: "^[-=*_~·•.\\s\\\\/|+]{3,}$", options: .regularExpression) != nil {
                continue
            }

            // Drop standalone page number / folio lines (第 12 页 / Page 12 / صفحة ١٢ / 12 / xiv)
            if line.range(
                of: "^[-–—()\\[\\]\\s]*(?:第\\s*[\\d一二三四五六七八九十百千万]+\\s*页|page\\s*\\d+|p\\.?\\s*\\d+|صفحة\\s*[\\d٠-٩]+|ص\\s*[:.]?\\s*[\\d٠-٩]+|[\\d٠-٩]{1,4}|[ivxlcdm]{2,6})[-–—()\\[\\]\\s]*$",
                options: [.regularExpression, .caseInsensitive]
            ) != nil {
                continue
            }

            // Strip TOC dot leaders ("Chapter 1 ...... 14" -> "Chapter 1")
            line = line.replacingOccurrences(
                of: "\\s*(?:\\.{3,}|·{3,}|…{2,}|-{4,}|_{3,})\\s*[\\d٠-٩ivxlcdmIVXLCDM]{1,5}\\s*$",
                with: "",
                options: .regularExpression
            )
            // Strip wide-spaced margin page numbers
            if line.range(of: "[A-Za-z\\u{0621}-\\u{064A}\\u{4E00}-\\u{9FFF}]", options: .regularExpression) != nil {
                line = line
                    .replacingOccurrences(of: "(?:\\t|\\s{3,})[\\d٠-٩]{1,4}\\s*$", with: "", options: .regularExpression)
                    .replacingOccurrences(of: "^[\\d٠-٩]{1,4}(?:\\t|\\s{3,})", with: "", options: .regularExpression)
            }

            line = line
                .replacingOccurrences(of: "!{2,}", with: "!", options: .regularExpression)
                .replacingOccurrences(of: "\\?{2,}", with: "?", options: .regularExpression)
                .replacingOccurrences(of: "\\.{4,}", with: "...", options: .regularExpression)
                .replacingOccurrences(of: "-{3,}", with: "—", options: .regularExpression)
                .replacingOccurrences(of: "[ \\t]{2,}", with: " ", options: .regularExpression)
                .trimmingCharacters(in: .whitespaces)

            if containsArabic(line) {
                line = normalizeArabicProse(line)
            }

            if !line.isEmpty {
                cleanedLines.append(headingPrefix + line)
            }
        }

        // Reflow hard-wrapped PDF lines cleanly into proper book paragraphs, then restore EPUB figure tokens!
        var reflowed = reflowHardWrappedLines(cleanedLines)
        for (idx, figToken) in preservedFigures.enumerated() {
            reflowed = reflowed.replacingOccurrences(of: "ONEFIGPLACEHOLDER\(idx)END", with: "\n\n\(figToken)\n\n")
        }
        return reflowed.replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Joins artificial hard line-breaks inside a PDF paragraph while keeping headings,
    /// footnotes, list items, and real paragraph boundaries crisp and clean.
    private static func reflowHardWrappedLines(_ lines: [String]) -> String {
        var paragraphs: [String] = []
        var buffer: [String] = []

        func isCJK(_ ch: Character?) -> Bool {
            guard let scalar = ch?.unicodeScalars.first else { return false }
            return (0x4E00...0x9FFF).contains(scalar.value) || (0x3000...0x303F).contains(scalar.value) || (0xFF00...0xFFEF).contains(scalar.value)
        }

        func flushBuffer() {
            guard !buffer.isEmpty else { return }
            var joined = ""
            for part in buffer {
                if joined.isEmpty {
                    joined = part
                    continue
                }
                let lastCh = joined.last
                let firstCh = part.first
                if lastCh == "-", let fc = firstCh, fc.isASCII && fc.isLowercase {
                    joined.removeLast()
                    joined += part
                } else if isCJK(lastCh) && isCJK(firstCh) {
                    joined += part
                } else {
                    joined += " " + part
                }
            }
            let clean = joined.replacingOccurrences(of: "[ \\t]{2,}", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
            if !clean.isEmpty { paragraphs.append(clean) }
            buffer.removeAll()
        }

        let headingRegex = "^(第[一二三四五六七八九十百千万\\d]+[章节回篇部卷节]|Chapter\\s+\\d+|Part\\s+\\d+|Section\\s+\\d+|الباب\\s+|الفصل\\s+|المبحث\\s+|الدرس\\s+|المقدمة|الخاتمة)"
        for line in lines {
            if line.isEmpty {
                flushBuffer()
                continue
            }
            if line.hasPrefix("## ") || line.hasPrefix("### ") || line.hasPrefix("[脚注]") || line.hasPrefix("[Footnote]") || line.hasPrefix("ONEFIGPLACEHOLDER") {
                flushBuffer()
                paragraphs.append(line)
                continue
            }
            if line.count <= 34 && line.range(of: headingRegex, options: [.regularExpression, .caseInsensitive]) != nil {
                flushBuffer()
                paragraphs.append("## " + line)
                continue
            }
            if line.range(of: "^(?:[-*•]|\\d{1,2}[.、)）])\\s+", options: .regularExpression) != nil {
                flushBuffer()
                paragraphs.append(line)
                continue
            }
            buffer.append(line)
            // End-of-paragraph heuristic: sentence-ending punctuation on a noticeably short line
            if let last = line.last, "。！？.!؟".contains(last), line.count < 36 {
                flushBuffer()
            }
        }
        flushBuffer()
        return paragraphs.joined(separator: "\n\n")
    }

    /// Parses cleaned book / OCR text into structured editorial blocks (h1, h2, footnote, listItem, paragraph).
    static func parseBookBlocks(_ raw: String, pageTag: String = "p") -> [LibraryProseBlock] {
        let cleaned = sanitizeImportedBookText(raw, preserveHeadings: true)
        guard !cleaned.isEmpty else { return [] }
        let sections = cleaned.components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
        var blocks: [LibraryProseBlock] = []
        for (idx, sec) in sections.enumerated() {
            if let fig = parseFigureToken(sec) {
                blocks.append(.init(id: "\(pageTag)_fig_\(idx)", kind: .figure, text: fig.caption, imagePath: fig.src, caption: fig.caption))
            } else if sec.hasPrefix("### ") {
                blocks.append(.init(id: "\(pageTag)_\(idx)", kind: .h2, text: String(sec.dropFirst(4)).trimmingCharacters(in: .whitespaces)))
            } else if sec.hasPrefix("## ") {
                blocks.append(.init(id: "\(pageTag)_\(idx)", kind: .h1, text: String(sec.dropFirst(3)).trimmingCharacters(in: .whitespaces)))
            } else if sec.hasPrefix("[脚注]") {
                blocks.append(.init(id: "\(pageTag)_\(idx)", kind: .footnote, text: String(sec.dropFirst(4)).trimmingCharacters(in: .whitespaces)))
            } else if sec.hasPrefix("[Footnote]") {
                blocks.append(.init(id: "\(pageTag)_\(idx)", kind: .footnote, text: String(sec.dropFirst(10)).trimmingCharacters(in: .whitespaces)))
            } else {
                blocks.append(.init(id: "\(pageTag)_\(idx)", kind: .paragraph, text: sec.replacingOccurrences(of: "\n", with: " ")))
            }
        }
        return blocks
    }

    /// Strips raw Markdown symbols from AI 精讲 replies (1:1 port of GitHub CleanReadingProse.tsx).
    static func parseCleanAIProse(_ raw: String) -> [LibraryProseBlock] {
        let text = raw
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "```[\\w-]*\\n?", with: "", options: .regularExpression)
            .replacingOccurrences(of: "```", with: "")
            .replacingOccurrences(of: "(?m)^\\s*([-*_═─—=])\\1{2,}\\s*$", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\\*\\*(.+?)\\*\\*", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "__(.+?)__", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "`([^`\\n]+)`", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "~~(.+?)~~", with: "$1", options: .regularExpression)
            .replacingOccurrences(of: "(?m)^\\s*#{1,6}\\s*", with: "", options: .regularExpression)
            .replacingOccurrences(of: "(?m)^\\s*>\\s?", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\n{3,}", with: "\n\n", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)

        guard !text.isEmpty else { return [] }
        let editorialHeadings = [
            "核心大意", "核心主旨", "核心观点", "重点词句", "关键词汇", "深度剖析", "难点剖析",
            "句子结构", "延伸启发", "阅读建议", "背景语境", "要点提炼", "总结", "语法分析",
            "词根解析", "语境释义", "Core Meaning", "Key Vocabulary", "Deeper Analysis", "Summary"
        ]

        var blocks: [LibraryProseBlock] = []
        var paraBuf: [String] = []
        var idx = 0

        func flush() {
            if !paraBuf.isEmpty {
                blocks.append(.init(id: "ai_\(idx)", kind: .paragraph, text: paraBuf.joined(separator: " ")))
                idx += 1
                paraBuf.removeAll()
            }
        }

        for rawLine in text.components(separatedBy: "\n") {
            let line = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty {
                flush()
                continue
            }
            // Bracketed heading 【核心大意】
            if let first = line.first, first == "【" || first == "[",
               let closeIdx = line.firstIndex(where: { $0 == "】" || $0 == "]" }) {
                let heading = String(line[line.index(after: line.startIndex)..<closeIdx]).trimmingCharacters(in: .whitespaces)
                if heading.count >= 2 && heading.count <= 24 {
                    flush()
                    blocks.append(.init(id: "ai_\(idx)", kind: .h2, text: heading))
                    idx += 1
                    let rest = String(line[line.index(after: closeIdx)...]).trimmingCharacters(in: CharacterSet(charactersIn: "：: "))
                    if !rest.isEmpty { paraBuf.append(rest) }
                    continue
                }
            }
            // Editorial heading followed by colon
            if let hit = editorialHeadings.first(where: { line.hasPrefix($0 + "：") || line.hasPrefix($0 + ":") || line == $0 }) {
                flush()
                blocks.append(.init(id: "ai_\(idx)", kind: .h2, text: hit))
                idx += 1
                let rest = String(line.dropFirst(hit.count)).trimmingCharacters(in: CharacterSet(charactersIn: "：: "))
                if !rest.isEmpty { paraBuf.append(rest) }
                continue
            }
            // List item (- / * / • / 1. / 1、)
            if let range = line.range(of: "^(?:[-*•·▪▫◦]|\\d{1,2}[.、)）])\\s+", options: .regularExpression) {
                flush()
                let itemText = String(line[range.upperBound...]).replacingOccurrences(of: "**", with: "").trimmingCharacters(in: .whitespaces)
                if !itemText.isEmpty {
                    blocks.append(.init(id: "ai_\(idx)", kind: .listItem, text: itemText))
                    idx += 1
                }
                continue
            }
            paraBuf.append(line.replacingOccurrences(of: "**", with: ""))
        }
        flush()
        return blocks
    }

    static func cleanTappedWord(_ raw: String) -> String {
        let trimChars = CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "\"'“”‘’()[]{}<>.,;:!?،؛؟—–-•·«»「」『』《》【】"))
        return String(raw.trimmingCharacters(in: trimChars).prefix(80))
    }

    static func extractContextSentence(in fullText: String, around word: String) -> String {
        let cleanFull = fullText.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespacesAndNewlines)
        let target = cleanTappedWord(word)
        guard !cleanFull.isEmpty else { return target }
        guard !target.isEmpty, let range = cleanFull.range(of: target, options: .caseInsensitive) else {
            return String(cleanFull.prefix(260))
        }
        let breaks = CharacterSet(charactersIn: ".!?。！？؛\n")
        var start = range.lowerBound
        var steps = 0
        while start > cleanFull.startIndex && steps < 140 {
            let prev = cleanFull.index(before: start)
            if cleanFull[prev].unicodeScalars.allSatisfy({ breaks.contains($0) }) { break }
            start = prev
            steps += 1
        }
        var end = range.upperBound
        steps = 0
        while end < cleanFull.endIndex && steps < 180 {
            let ch = cleanFull[end]
            end = cleanFull.index(after: end)
            if ch.unicodeScalars.allSatisfy({ breaks.contains($0) }) { break }
            steps += 1
        }
        return String(cleanFull[start..<end]).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    static func meaningfulCharCount(_ text: String) -> Int {
        text.unicodeScalars.filter { s in
            let v = s.value
            return (0x0041...0x007A).contains(v) || (0x4E00...0x9FFF).contains(v)
                || (0x0600...0x06FF).contains(v) || (0x0750...0x077F).contains(v)
        }.count
    }
}

// MARK: - 2. CleanReadingProseView (Refined Editorial Book Typography for AI 精讲 Replies)

struct CleanReadingProseView: View {
    let text: String
    let themeInk: Color
    let themeMuted: Color
    var accentColor: Color = Color(red: 0.61, green: 0.36, blue: 0.18)
    var compact: Bool = false

    var body: some View {
        let blocks = BookTextCleaner.parseCleanAIProse(text)
        VStack(alignment: .leading, spacing: compact ? 6 : 9) {
            ForEach(blocks) { block in
                switch block.kind {
                case .h1, .h2:
                    Text(block.text)
                        .font(.system(size: compact ? 12 : 12.8, weight: .semibold, design: .serif))
                        .foregroundStyle(accentColor)
                        .padding(.top, compact ? 2 : 4)
                        .textSelection(.enabled)
                case .listItem:
                    HStack(alignment: .top, spacing: 7) {
                        Circle()
                            .fill(accentColor.opacity(0.65))
                            .frame(width: 4.5, height: 4.5)
                            .padding(.top, 6.5)
                        Text(block.text)
                            .font(.system(size: compact ? 11.8 : 12.4))
                            .lineSpacing(compact ? 3.2 : 4.2)
                            .foregroundStyle(themeInk)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                    }
                case .footnote:
                    Text(block.text)
                        .font(.system(size: 11))
                        .foregroundStyle(themeMuted)
                        .padding(.leading, 8)
                        .overlay(alignment: .leading) {
                            Rectangle().fill(themeMuted.opacity(0.35)).frame(width: 2)
                        }
                        .textSelection(.enabled)
                case .paragraph, .figure:
                    Text(block.text)
                        .font(.system(size: compact ? 11.8 : 12.4))
                        .lineSpacing(compact ? 3.4 : 4.5)
                        .foregroundStyle(themeInk)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .textSelection(.enabled)
                }
            }
        }
    }
}

// MARK: - 3. LibraryPdfToTextEngine (Native PDFKit + Arabic Guard + Server /api/library/ai/ocr-page + Apple Vision Offline OCR + Disk Cache)

struct PdfPageTextResult: Sendable {
    let pageNumber: Int
    let text: String
    let blocks: [LibraryProseBlock]
    let isRTL: Bool
    let source: String // "disk-cache" | "native-extract" | "server-ocr" | "apple-vision-ocr" | "empty"
    let ocrApplied: Bool
    let errorMessage: String?
}

final class LibraryPdfToTextEngine: @unchecked Sendable {
    static let shared = LibraryPdfToTextEngine()

    private let cacheRootDir: URL
    private let lock = NSLock()
    private var memoryCache: [String: String] = [:]
    private var prefetchingKeys: Set<String> = []

    private init() {
        let dir = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent(".one-jarvis/library-ocr-cache", isDirectory: true)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        self.cacheRootDir = dir
    }

    private func safeId(_ raw: String) -> String {
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-_"))
        return raw.unicodeScalars.map { allowed.contains($0) ? String($0) : "_" }.joined().prefix(80).description
    }

    private func cacheFileURL(bookId: String, pageNumber: Int) -> URL {
        let bookDir = cacheRootDir.appendingPathComponent(safeId(bookId), isDirectory: true)
        try? FileManager.default.createDirectory(at: bookDir, withIntermediateDirectories: true)
        return bookDir.appendingPathComponent("page_\(pageNumber).txt")
    }

    func cachedText(bookId: String, pageNumber: Int) -> String? {
        let key = "\(bookId)::\(pageNumber)"
        if let mem = lock.withLock({ memoryCache[key] }), !mem.isEmpty {
            return mem
        }
        let url = cacheFileURL(bookId: bookId, pageNumber: pageNumber)
        if let disk = try? String(contentsOf: url, encoding: .utf8), !disk.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            lock.withLock { memoryCache[key] = disk }
            return disk
        }
        return nil
    }

    func saveCache(bookId: String, pageNumber: Int, text: String) {
        let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return }
        let key = "\(bookId)::\(pageNumber)"
        lock.withLock { memoryCache[key] = clean }
        let url = cacheFileURL(bookId: bookId, pageNumber: pageNumber)
        try? clean.write(to: url, atomically: true, encoding: .utf8)
    }

    /// Renders a PDFPage to a crisp 1480px JPEG Data (sharp enough for tiny Arabic Harakat/Tashkeel & footnotes!).
    static func renderPageJPEG(page: PDFPage, maxEdge: CGFloat = 1480) -> (jpegData: Data, cgImage: CGImage)? {
        let mediaBox = page.bounds(for: .mediaBox)
        guard mediaBox.width > 10, mediaBox.height > 10 else { return nil }
        let scale = min(2.8, maxEdge / max(mediaBox.width, mediaBox.height))
        let targetW = max(120, Int((mediaBox.width * scale).rounded()))
        let targetH = max(120, Int((mediaBox.height * scale).rounded()))

        let colorSpace = CGColorSpaceCreateDeviceRGB()
        guard let ctx = CGContext(
            data: nil,
            width: targetW,
            height: targetH,
            bitsPerComponent: 8,
            bytesPerRow: 0,
            space: colorSpace,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ) else { return nil }

        ctx.setFillColor(NSColor.white.cgColor)
        ctx.fill(CGRect(x: 0, y: 0, width: targetW, height: targetH))
        ctx.interpolationQuality = .high
        ctx.scaleBy(x: CGFloat(targetW) / mediaBox.width, y: CGFloat(targetH) / mediaBox.height)
        ctx.translateBy(x: -mediaBox.origin.x, y: -mediaBox.origin.y)
        page.draw(with: .mediaBox, to: ctx)

        guard let cgImg = ctx.makeImage() else { return nil }
        let rep = NSBitmapImageRep(cgImage: cgImg)
        guard let jpeg = rep.representation(using: .jpeg, properties: [.compressionFactor: 0.88]) else { return nil }
        return (jpeg, cgImg)
    }

    /// Detects the true document language ("ar" / "zh" / "en" / "auto") so local Arabic PDFs
    /// ALWAYS explicitly send language="ar" to /api/library/ai/ocr-page (unlocking VPS Tesseract ara + Arabic Vision OCR!).
    static func detectEffectiveLanguage(hint: String, bookTitle: String, document: PDFDocument, pageNumber: Int) -> String {
        let low = hint.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !low.isEmpty && low != "auto" { return low }
        if BookTextCleaner.containsArabic(bookTitle) { return "ar" }
        // Probe current page & first few pages for Arabic script
        let probeIndices = Array(Set([max(0, pageNumber - 1), 0, min(1, max(0, document.pageCount - 1)), min(3, max(0, document.pageCount - 1)), min(5, max(0, document.pageCount - 1))]))
        var sample = ""
        for idx in probeIndices where idx < document.pageCount {
            if let s = document.page(at: idx)?.string {
                sample += " " + String(s.prefix(400))
            }
        }
        if BookTextCleaner.containsArabic(sample) { return "ar" }
        if sample.unicodeScalars.contains(where: { (0x4E00...0x9FFF).contains($0.value) }) { return "zh" }
        return "auto"
    }

    /// On-device Apple Vision OCR fallback (0-cost, offline, hardware-accelerated on Apple Silicon).
    static func runAppleVisionOCR(cgImage: CGImage, languageHint: String = "") -> String {
        var recognizedLines: [String] = []
        let request = VNRecognizeTextRequest { req, _ in
            guard let observations = req.results as? [VNRecognizedTextObservation] else { return }
            // Sort top-to-bottom (Vision coordinates have origin at bottom-left)
            let sorted = observations.sorted { a, b in
                let yDiff = b.boundingBox.midY - a.boundingBox.midY
                if abs(yDiff) > 0.015 { return yDiff < 0 }
                return a.boundingBox.minX < b.boundingBox.minX
            }
            for obs in sorted {
                if let top = obs.topCandidates(1).first {
                    let s = top.string.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !s.isEmpty { recognizedLines.append(s) }
                }
            }
        }
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        if #available(macOS 13.0, *) {
            request.automaticallyDetectsLanguage = true
            let supported = (try? request.supportedRecognitionLanguages()) ?? []
            var preferred: [String] = []
            if languageHint.lowercased().contains("ar") {
                preferred.append(contentsOf: ["ar-SA", "ars-SA", "en-US", "zh-Hans"])
            } else {
                preferred.append(contentsOf: ["zh-Hans", "zh-Hant", "en-US", "ar-SA"])
            }
            let filtered = preferred.filter { supported.contains($0) }
            if !filtered.isEmpty { request.recognitionLanguages = filtered }
        } else {
            request.recognitionLanguages = ["zh-Hans", "en-US"]
        }

        let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
        try? handler.perform([request])
        return recognizedLines.joined(separator: "\n")
    }

    /// Server OCR via GitHub DI- endpoint POST /api/library/ai/ocr-page (VPS Tesseract + Free Vision OCR Race).
    static func runServerOCR(
        jpegData: Data,
        bookId: String,
        bookTitle: String,
        pageNumber: Int,
        language: String,
        pdfUrl: String?,
        baseURL: String,
        authToken: String
    ) async -> String? {
        guard let url = URL(string: "\(baseURL)/api/library/ai/ocr-page") else { return nil }
        let dataUrl = "data:image/jpeg;base64,\(jpegData.base64EncodedString())"
        var body: [String: Any] = [
            "pageImageBase64": dataUrl,
            "pageNumber": pageNumber,
            "bookTitle": bookTitle,
            "language": language.isEmpty ? "auto" : language,
            "bookId": bookId
        ]
        if let pdfUrl, !pdfUrl.isEmpty { body["pdfUrl"] = pdfUrl }

        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 26
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if !authToken.isEmpty {
            req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization")
        }
        req.httpBody = try? JSONSerialization.data(withJSONObject: body)

        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              (json["success"] as? Bool) == true,
              let rawText = json["text"] as? String else {
            return nil
        }
        let cleaned = BookTextCleaner.sanitizeImportedBookText(rawText, preserveHeadings: true)
        guard !BookTextCleaner.isLikelyOcrRefusal(cleaned), BookTextCleaner.meaningfulCharCount(cleaned) >= 6 else {
            return nil
        }
        return cleaned
    }

    /// Master PDF-to-Clean-Text pipeline for a single page:
    /// 1. Persistent Disk Cache (0ms) -> 2. Native PDFKit Extract + Arabic Corruption Check ->
    /// 3. Server AI OCR (/api/library/ai/ocr-page) + Apple Vision Hardware OCR Fallback -> Disk Cache!
    func extractOrOcrPage(
        bookId: String,
        bookTitle: String,
        language: String,
        pdfUrl: String?,
        document: PDFDocument,
        pageNumber: Int,
        baseURL: String,
        authToken: String,
        forceOCR: Bool = false
    ) async -> PdfPageTextResult {
        if !forceOCR, let cached = cachedText(bookId: bookId, pageNumber: pageNumber) {
            // Auto-invalidate any old broken/shattered Arabic cached page so it cleanly re-runs Arabic AI 识字!
            if !BookTextCleaner.detectArabicPdfLigatureCorruption(cached) {
                let blocks = BookTextCleaner.parseBookBlocks(cached, pageTag: "p\(pageNumber)")
                return PdfPageTextResult(
                    pageNumber: pageNumber,
                    text: cached,
                    blocks: blocks,
                    isRTL: BookTextCleaner.isArabicHeavyText(cached),
                    source: "disk-cache",
                    ocrApplied: false,
                    errorMessage: nil
                )
            }
        }

        let zeroIdx = max(0, min(document.pageCount - 1, pageNumber - 1))
        guard let page = document.page(at: zeroIdx) else {
            return PdfPageTextResult(pageNumber: pageNumber, text: "", blocks: [], isRTL: false, source: "empty", ocrApplied: false, errorMessage: "未找到第 \(pageNumber) 页")
        }

        let effectiveLang = Self.detectEffectiveLanguage(hint: language, bookTitle: bookTitle, document: document, pageNumber: pageNumber)

        // Step 1: Fast native PDFKit text layer extraction + STRICT Arabic shattered-glyph & ligature corruption guard
        if !forceOCR {
            let rawNative = page.string ?? ""
            let corruptedArabic = BookTextCleaner.detectArabicPdfLigatureCorruption(rawNative)
            if !corruptedArabic {
                let cleaned = BookTextCleaner.sanitizeImportedBookText(rawNative, preserveHeadings: true)
                if !BookTextCleaner.detectArabicPdfLigatureCorruption(cleaned),
                   BookTextCleaner.meaningfulCharCount(cleaned) >= 24 {
                    saveCache(bookId: bookId, pageNumber: pageNumber, text: cleaned)
                    let blocks = BookTextCleaner.parseBookBlocks(cleaned, pageTag: "p\(pageNumber)")
                    return PdfPageTextResult(
                        pageNumber: pageNumber,
                        text: cleaned,
                        blocks: blocks,
                        isRTL: BookTextCleaner.isArabicHeavyText(cleaned),
                        source: "native-extract",
                        ocrApplied: false,
                        errorMessage: nil
                    )
                }
            }
        }

        // Step 2: Scanned / image / shattered-Arabic page -> render crisp 1480px JPEG & run Arabic/Multilingual AI 识字 OCR!
        guard let rendered = Self.renderPageJPEG(page: page, maxEdge: 1480) else {
            return PdfPageTextResult(pageNumber: pageNumber, text: "", blocks: [], isRTL: false, source: "empty", ocrApplied: false, errorMessage: "无法渲染第 \(pageNumber) 页图像")
        }

        // 2a. Primary: Server OCR (VPS Tesseract ara+eng + Free Arabic/Multilingual Vision OCR parallel race!)
        if let serverText = await Self.runServerOCR(
            jpegData: rendered.jpegData,
            bookId: bookId,
            bookTitle: bookTitle,
            pageNumber: pageNumber,
            language: effectiveLang,
            pdfUrl: pdfUrl,
            baseURL: baseURL,
            authToken: authToken
        ) {
            saveCache(bookId: bookId, pageNumber: pageNumber, text: serverText)
            let blocks = BookTextCleaner.parseBookBlocks(serverText, pageTag: "p\(pageNumber)")
            return PdfPageTextResult(
                pageNumber: pageNumber,
                text: serverText,
                blocks: blocks,
                isRTL: BookTextCleaner.isArabicHeavyText(serverText),
                source: "server-ocr",
                ocrApplied: true,
                errorMessage: nil
            )
        }

        // 2b. Offline Apple Silicon Hardware Vision OCR fallback
        let visionRaw = await Task.detached(priority: .userInitiated) {
            Self.runAppleVisionOCR(cgImage: rendered.cgImage, languageHint: effectiveLang)
        }.value
        let visionClean = BookTextCleaner.sanitizeImportedBookText(visionRaw, preserveHeadings: true)
        if BookTextCleaner.meaningfulCharCount(visionClean) >= 6 {
            saveCache(bookId: bookId, pageNumber: pageNumber, text: visionClean)
            let blocks = BookTextCleaner.parseBookBlocks(visionClean, pageTag: "p\(pageNumber)")
            return PdfPageTextResult(
                pageNumber: pageNumber,
                text: visionClean,
                blocks: blocks,
                isRTL: BookTextCleaner.isArabicHeavyText(visionClean),
                source: "apple-vision-ocr",
                ocrApplied: true,
                errorMessage: nil
            )
        }

        return PdfPageTextResult(
            pageNumber: pageNumber,
            text: "",
            blocks: [],
            isRTL: false,
            source: "empty",
            ocrApplied: true,
            errorMessage: "本页暂未识别出清晰文字（可能为纯插图或封面），可点击「重新识字」或切到「原版 PDF」查看。"
        )
    }

    /// Background prefetch for next 2 pages (N+1, N+2) so page turns in 「规整文字」 mode feel 0ms like a printed book!
    func prefetchNextPage(
        bookId: String,
        bookTitle: String,
        language: String,
        pdfUrl: String?,
        document: PDFDocument,
        currentPage: Int,
        baseURL: String,
        authToken: String
    ) {
        let targets = [currentPage + 1, currentPage + 2].filter { $0 >= 1 && $0 <= document.pageCount }
        for targetPage in targets {
            if cachedText(bookId: bookId, pageNumber: targetPage) != nil { continue }
            let key = "\(bookId)::\(targetPage)"
            let shouldStart = lock.withLock { () -> Bool in
                if prefetchingKeys.contains(key) { return false }
                prefetchingKeys.insert(key)
                return true
            }
            guard shouldStart else { continue }
            Task.detached(priority: .utility) { [weak self] in
                defer { _ = self?.lock.withLock { self?.prefetchingKeys.remove(key) } }
                _ = await self?.extractOrOcrPage(
                    bookId: bookId,
                    bookTitle: bookTitle,
                    language: language,
                    pdfUrl: pdfUrl,
                    document: document,
                    pageNumber: targetPage,
                    baseURL: baseURL,
                    authToken: authToken,
                    forceOCR: false
                )
            }
        }
    }
}

// MARK: - 4. Instant AI Word Lookup Engine (Aligned with GitHub /api/library/ai/lookup-word + Local Dictionary + Arabic Morphology + Ollama)

struct InstantWordLookupResult: Identifiable, Sendable {
    let id = UUID()
    let word: String
    let lemma: String
    let reading: String
    let partOfSpeech: String
    let root: String
    let meaning: String
    let contextMeaning: String
    let usage: String
    let example: String
    let synonyms: [String]
    let sourceLabel: String
    let isArabic: Bool
    let isPartial: Bool
}

enum LibraryInstantWordLookupEngine {
    static func instantLocalLookup(word rawWord: String, replyLang: String = "zh") -> InstantWordLookupResult? {
        let word = BookTextCleaner.cleanTappedWord(rawWord)
        guard !word.isEmpty else { return nil }
        // L0 + L1: <1ms Built-in 799-word Classical Arabic/English Core Lexicon + Batch-Prewarmed LRU Cache!
        if let instantHit = OfflineCoreLexiconEngine.shared.lookupOfflineInstant(word: word, replyLang: replyLang) {
            return instantHit
        }
        let isArabic = BookTextCleaner.containsArabic(word)
        if let local = LibrarySmartDictionaryEngine.shared.lookupLocal(word) {
            return InstantWordLookupResult(
                word: word,
                lemma: local.morphology?.normalized ?? word,
                reading: local.phonetic,
                partOfSpeech: local.partOfSpeech,
                root: local.morphology?.estimatedRoot ?? "",
                meaning: local.definitions.joined(separator: "；"),
                contextMeaning: "",
                usage: local.morphology?.formExplanation ?? "",
                example: "",
                synonyms: local.synonyms,
                sourceLabel: "⚡ " + local.source.label,
                isArabic: isArabic,
                isPartial: false
            )
        }
        if isArabic {
            let morph = LibrarySmartDictionaryEngine.shared.analyzeArabicMorphology(word)
            return InstantWordLookupResult(
                word: word,
                lemma: morph.normalized,
                reading: morph.normalized,
                partOfSpeech: morph.verbForm ?? "阿语词汇",
                root: morph.estimatedRoot ?? "",
                meaning: "正在秒速获取精准中文释义与本句语境解析…",
                contextMeaning: "",
                usage: morph.formExplanation ?? "",
                example: "",
                synonyms: [],
                sourceLabel: "本地阿语词形预解析",
                isArabic: true,
                isPartial: true
            )
        }
        return nil
    }

    static func lookupWithAI(
        word rawWord: String,
        contextSentence: String,
        bookId: String,
        bookTitle: String,
        replyLanguage: String,
        baseURL: String,
        authToken: String
    ) async -> InstantWordLookupResult {
        let word = BookTextCleaner.cleanTappedWord(rawWord)
        let isArabic = BookTextCleaner.containsArabic(word)
        let morph = isArabic ? LibrarySmartDictionaryEngine.shared.analyzeArabicMorphology(word) : nil

        // 1. Primary: GitHub DI- ultra-fast single-lane endpoint POST /api/library/ai/lookup-word
        if let url = URL(string: "\(baseURL)/api/library/ai/lookup-word") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 16
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            if !authToken.isEmpty { req.setValue("Bearer \(authToken)", forHTTPHeaderField: "Authorization") }
            let payload: [String: Any] = [
                "word": word,
                "contextSentence": contextSentence,
                "bookTitle": bookTitle,
                "lang": replyLanguage.hasPrefix("ar") ? "ar" : (replyLanguage.hasPrefix("en") ? "en" : "zh")
            ]
            req.httpBody = try? JSONSerialization.data(withJSONObject: payload)
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode),
               let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
               (json["success"] as? Bool) == true,
               let entry = json["entry"] as? [String: Any],
               let meaning = entry["meaning"] as? String, !meaning.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                let res = InstantWordLookupResult(
                    word: (entry["word"] as? String) ?? word,
                    lemma: (entry["lemma"] as? String) ?? morph?.normalized ?? word,
                    reading: (entry["reading"] as? String) ?? "",
                    partOfSpeech: (entry["partOfSpeech"] as? String) ?? morph?.verbForm ?? "",
                    root: (entry["root"] as? String) ?? morph?.estimatedRoot ?? "",
                    meaning: meaning.trimmingCharacters(in: .whitespacesAndNewlines),
                    contextMeaning: ((entry["contextMeaning"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                    usage: ((entry["usage"] as? String) ?? (morph?.formExplanation ?? "")).trimmingCharacters(in: .whitespacesAndNewlines),
                    example: ((entry["example"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines),
                    synonyms: (entry["synonyms"] as? [String]) ?? [],
                    sourceLabel: "ONE AI 词典",
                    isArabic: isArabic,
                    isPartial: false
                )
                cacheIntoSmartDict(res, morph: morph)
                return res
            }
        }

        // 2. Fallback: Free official English dictionary for English terms
        if !isArabic && word.unicodeScalars.allSatisfy({ $0.isASCII }) {
            if let official = await LibrarySmartDictionaryEngine.shared.lookupOfficialFast(word) {
                return InstantWordLookupResult(
                    word: word,
                    lemma: word,
                    reading: official.phonetic,
                    partOfSpeech: official.partOfSpeech,
                    root: "",
                    meaning: official.definitions.joined(separator: "；"),
                    contextMeaning: "",
                    usage: "",
                    example: "",
                    synonyms: official.synonyms,
                    sourceLabel: official.source.rawValue,
                    isArabic: false,
                    isPartial: false
                )
            }
        }

        // 3. Fallback: Free AI Router / Local Ollama (ZERO paid services!)
        let prompt = """
        请用简洁清晰的中文解释词汇「\(word)」：
        \(contextSentence.isEmpty ? "" : "原句语境：\(contextSentence)\n")
        请严格按以下 4 行纯文本输出（不要 Markdown 符号）：
        释义：<核心释义>
        词性/词根：<词性\(isArabic ? " + 阿语三母词根与词形" : "")>
        语境义：<在本句中的准确含义>
        例句：<1 个简短地道例句及译文>
        """
        if let ai = await EarthOneDirectFreeAIRouter.shared.chatDirectFree(
            prompt: prompt,
            history: [],
            systemPrompt: "你是中英阿权威词典与语言学家，回答精准简洁，绝不使用 Markdown 星号或井号。",
            timeout: 18
        ) {
            let reply = ai.reply.trimmingCharacters(in: .whitespacesAndNewlines)
            if !reply.isEmpty {
                let meaning = extractLine(prefix: "释义", from: reply) ?? reply
                let posRoot = extractLine(prefix: "词性/词根", from: reply) ?? (morph?.verbForm ?? "")
                let ctx = extractLine(prefix: "语境义", from: reply) ?? ""
                let ex = extractLine(prefix: "例句", from: reply) ?? ""
                let res = InstantWordLookupResult(
                    word: word,
                    lemma: morph?.normalized ?? word,
                    reading: "",
                    partOfSpeech: posRoot,
                    root: morph?.estimatedRoot ?? "",
                    meaning: meaning,
                    contextMeaning: ctx,
                    usage: morph?.formExplanation ?? "",
                    example: ex,
                    synonyms: [],
                    sourceLabel: "AI 语境查词（\(ai.model)）",
                    isArabic: isArabic,
                    isPartial: false
                )
                cacheIntoSmartDict(res, morph: morph)
                return res
            }
        }

        // 4. Final offline fallback: Apple Dictionary / Arabic Morphology
        if let local = instantLocalLookup(word: word) {
            return InstantWordLookupResult(
                word: local.word, lemma: local.lemma, reading: local.reading,
                partOfSpeech: local.partOfSpeech, root: local.root,
                meaning: local.meaning.contains("正在联网") ? "当前离线，已展示本地词形分析；联网或启动本机 Ollama 后可获取完整 AI 释义。" : local.meaning,
                contextMeaning: local.contextMeaning, usage: local.usage, example: local.example,
                synonyms: local.synonyms, sourceLabel: local.sourceLabel, isArabic: isArabic, isPartial: false
            )
        }
        return InstantWordLookupResult(
            word: word, lemma: word, reading: "", partOfSpeech: "", root: morph?.estimatedRoot ?? "",
            meaning: "暂未查到该词词条，可点击下方「AI 深度精讲」结合整页语境解析。",
            contextMeaning: "", usage: morph?.formExplanation ?? "", example: "", synonyms: [],
            sourceLabel: "离线兜底", isArabic: isArabic, isPartial: false
        )
    }

    private static func extractLine(prefix: String, from text: String) -> String? {
        for raw in text.components(separatedBy: "\n") {
            let line = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            if line.hasPrefix(prefix + "：") || line.hasPrefix(prefix + ":") {
                let val = String(line.dropFirst(prefix.count + 1)).trimmingCharacters(in: .whitespaces)
                if !val.isEmpty { return val }
            }
        }
        return nil
    }

    private static func cacheIntoSmartDict(_ res: InstantWordLookupResult, morph: ArabicMorphologyInfo?) {
        let entry = LibraryDictionaryEntry(
            term: res.word,
            language: res.isArabic ? "ar" : "auto",
            partOfSpeech: res.partOfSpeech.isEmpty ? "词汇" : res.partOfSpeech,
            phonetic: res.reading,
            definitions: [res.meaning, res.contextMeaning].filter { !$0.isEmpty },
            synonyms: res.synonyms,
            antonyms: [],
            collocations: res.example.isEmpty ? [] : [res.example],
            morphology: morph,
            source: .aiContextualAnalysis,
            durationMs: 0
        )
        LibrarySmartDictionaryEngine.shared.storeCache(entry)
        OfflineCoreLexiconEngine.shared.storeInCache(res)
    }
}

// MARK: - 5. Native Interactive Book Text View (CoreText NSTextView: Click ANY Word -> AI 查单词, Drag Select -> AI 精讲, ZERO WebKit!)

final class ClickableBookNSTextView: NSTextView {
    var onWordTapped: ((String, String) -> Void)?
    var onSelectionChanged: ((String, String) -> Void)?
    var onFigureTapped: ((String, String) -> Void)?
    var figureMapByCharIndex: [Int: (path: String, caption: String)] = [:]
    private var mouseDownPoint: NSPoint = .zero
    private var highlightedRange: NSRange? = nil

    override func mouseDown(with event: NSEvent) {
        mouseDownPoint = convert(event.locationInWindow, from: nil)
        super.mouseDown(with: event)

        let upPoint = convert(window?.mouseLocationOutsideOfEventStream ?? event.locationInWindow, from: nil)
        let movedDist = hypot(upPoint.x - mouseDownPoint.x, upPoint.y - mouseDownPoint.y)

        let selRange = selectedRange()
        let fullStr = string as NSString
        if selRange.length >= 2 && movedDist >= 5 {
            let selected = fullStr.substring(with: selRange).trimmingCharacters(in: .whitespacesAndNewlines)
            if !selected.isEmpty {
                let paraRange = fullStr.paragraphRange(for: selRange)
                let paraText = fullStr.substring(with: paraRange).trimmingCharacters(in: .whitespacesAndNewlines)
                onSelectionChanged?(selected, paraText)
                return
            }
        }

        // Single click -> EXACT CoreText RTL/LTR glyph hit-testing!
        guard movedDist < 6, fullStr.length > 0 else { return }
        let charIdx: Int = {
            if let lm = layoutManager, let tc = textContainer {
                let origin = textContainerOrigin
                let pt = NSPoint(x: mouseDownPoint.x - origin.x, y: mouseDownPoint.y - origin.y)
                var frac: CGFloat = 0
                let glyphIdx = lm.glyphIndex(for: pt, in: tc, fractionOfDistanceThroughGlyph: &frac)
                let idx = lm.characterIndexForGlyph(at: glyphIdx)
                if idx < fullStr.length { return idx }
            }
            return characterIndexForInsertion(at: mouseDownPoint)
        }()
        guard charIdx < fullStr.length else { return }

        // Check if user clicked an inline EPUB figure attachment -> open native Lightbox!
        if let fig = figureMapByCharIndex[charIdx] ?? figureMapByCharIndex[max(0, charIdx - 1)] {
            if fullStr.character(at: charIdx) == 0xFFFC || (charIdx > 0 && fullStr.character(at: charIdx - 1) == 0xFFFC) {
                onFigureTapped?(fig.path, fig.caption)
                return
            }
        }

        if let (word, wordRange, paraText) = extractWord(at: charIdx, in: fullStr) {
            applyWordHighlight(range: wordRange)
            let ctx = BookTextCleaner.extractContextSentence(in: paraText, around: word)
            onWordTapped?(word, ctx)
        }
    }

    private func applyWordHighlight(range: NSRange) {
        guard let storage = textStorage else { return }
        if let prev = highlightedRange, NSMaxRange(prev) <= storage.length {
            storage.removeAttribute(.backgroundColor, range: prev)
        }
        if NSMaxRange(range) <= storage.length {
            storage.addAttribute(
                .backgroundColor,
                value: NSColor(red: 0.61, green: 0.36, blue: 0.18, alpha: 0.24),
                range: range
            )
            highlightedRange = range
        }
    }

    private func extractWord(at index: Int, in nsStr: NSString) -> (String, NSRange, String)? {
        let len = nsStr.length
        guard len > 0 else { return nil }
        var idx = min(index, len - 1)
        let u = nsStr.character(at: idx)
        if isWhitespaceOrPunct(u) {
            if idx > 0 && !isWhitespaceOrPunct(nsStr.character(at: idx - 1)) {
                idx -= 1
            } else {
                return nil
            }
        }
        let ch = nsStr.character(at: idx)
        let paraRange = nsStr.paragraphRange(for: NSRange(location: idx, length: 1))
        let paraText = nsStr.substring(with: paraRange).trimmingCharacters(in: .whitespacesAndNewlines)

        // CJK: grab compact 2-char Chinese word cleanly (or use Apple NLTokenizer-style word range)
        if (0x4E00...0x9FFF).contains(ch) {
            let fullSwift = nsStr as String
            if let swiftIdx = Range(NSRange(location: idx, length: 1), in: fullSwift)?.lowerBound {
                var tokenRange: Range<String.Index>?
                fullSwift.enumerateSubstrings(in: fullSwift.startIndex..<fullSwift.endIndex, options: .byWords) { _, r, _, stop in
                    if r.contains(swiftIdx) {
                        tokenRange = r
                        stop = true
                    }
                }
                if let r = tokenRange {
                    let word = BookTextCleaner.cleanTappedWord(String(fullSwift[r]))
                    if !word.isEmpty {
                        return (word, NSRange(r, in: fullSwift), paraText)
                    }
                }
            }
            let end = min(len, idx + 2)
            let rng = NSRange(location: idx, length: max(1, end - idx))
            let word = BookTextCleaner.cleanTappedWord(nsStr.substring(with: rng))
            return word.isEmpty ? nil : (word, rng, paraText)
        }

        // Arabic / Latin / Multilingual word boundaries (preserves Arabic harakat & English apostrophes/hyphens)
        var start = idx
        while start > 0 && !isWhitespaceOrPunct(nsStr.character(at: start - 1)) {
            start -= 1
        }
        var end = idx + 1
        while end < len && !isWhitespaceOrPunct(nsStr.character(at: end)) {
            end += 1
        }
        let rng = NSRange(location: start, length: max(1, end - start))
        let raw = nsStr.substring(with: rng)
        let word = BookTextCleaner.cleanTappedWord(raw)
        guard !word.isEmpty else { return nil }
        return (word, rng, paraText)
    }

    private func isWhitespaceOrPunct(_ codeUnit: unichar) -> Bool {
        if codeUnit == 0xFFFC { return true }
        if let scalar = UnicodeScalar(codeUnit) {
            if CharacterSet.whitespacesAndNewlines.contains(scalar) { return true }
            let punct = CharacterSet(charactersIn: "\"'“”‘’()[]{}<>.,;:!?،؛؟—–•·«»﴿﴾۞۩۝「」『』《》【】/\\|")
            if punct.contains(scalar) { return true }
        }
        return false
    }
}

struct InteractiveBookTextView: NSViewRepresentable {
    let blocks: [LibraryProseBlock]
    let chapterTitle: String?
    let fontSize: CGFloat
    let lineSpacing: CGFloat
    let fontDesign: Int // 0 serif, 1 sans, 2 mono
    var arabicFontFamily: String = "Mishafi Gold"
    var chineseFontFamily: String = "Songti SC"
    var englishFontFamily: String = "Baskerville"
    let isDark: Bool
    let inkColor: NSColor
    let mutedColor: NSColor
    let accentColor: NSColor
    let isRTL: Bool
    let onTapWord: (String, String) -> Void
    let onSelectSnippet: (String, String) -> Void
    var onTapFigure: ((String, String) -> Void)? = nil

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.hasHorizontalScroller = false
        scroll.autohidesScrollers = true
        scroll.borderType = .noBorder

        let tv = ClickableBookNSTextView()
        tv.drawsBackground = false
        tv.isEditable = false
        tv.isSelectable = true
        tv.isRichText = true
        tv.allowsUndo = false
        tv.usesFindBar = true
        tv.textContainerInset = NSSize(width: 22, height: 18)
        tv.textContainer?.widthTracksTextView = true
        tv.textContainer?.lineFragmentPadding = 4
        tv.isHorizontallyResizable = false
        tv.isVerticallyResizable = true
        tv.autoresizingMask = [.width]
        tv.onWordTapped = onTapWord
        tv.onSelectionChanged = onSelectSnippet
        tv.onFigureTapped = onTapFigure
        scroll.documentView = tv
        updateAttributedText(on: tv)
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let tv = scroll.documentView as? ClickableBookNSTextView else { return }
        tv.onWordTapped = onTapWord
        tv.onSelectionChanged = onSelectSnippet
        tv.onFigureTapped = onTapFigure
        updateAttributedText(on: tv)
    }

    private func bodyFont(size: CGFloat, bold: Bool, arabic: Bool, textSample: String = "") -> NSFont {
        if arabic {
            // Royal Classical Arabic Font (Mishafi Gold / Mishafi / DecoType Naskh / Diwan Thuluth / Damascus / Baghdad / Geeza Pro)
            let bump: CGFloat = (arabicFontFamily == "Mishafi Gold" || arabicFontFamily == "Mishafi" || arabicFontFamily == "Diwan Thuluth") ? 4.5 : 2.5
            let chosen = LibraryRoyalFontCatalog.resolveNSFont(family: arabicFontFamily, size: size + bump, bold: bold)
            return chosen
        }
        let hasCJK = textSample.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
        if !hasCJK && !textSample.isEmpty && fontDesign == 0 {
            return LibraryRoyalFontCatalog.resolveNSFont(family: englishFontFamily, size: size, bold: bold)
        }
        switch fontDesign {
        case 1:
            return NSFont.systemFont(ofSize: size, weight: bold ? .semibold : .regular)
        case 2:
            return NSFont.monospacedSystemFont(ofSize: size - 1, weight: bold ? .semibold : .regular)
        default:
            return LibraryRoyalFontCatalog.resolveNSFont(family: chineseFontFamily, size: size, bold: bold)
        }
    }

    private func updateAttributedText(on tv: ClickableBookNSTextView) {
        let attr = NSMutableAttributedString()
        let baseDir: NSWritingDirection = isRTL ? .rightToLeft : .natural

        if let title = chapterTitle, !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            let pStyle = NSMutableParagraphStyle()
            pStyle.baseWritingDirection = baseDir
            pStyle.alignment = isRTL ? .right : .natural
            pStyle.paragraphSpacing = 18
            pStyle.lineSpacing = 4
            let titleArabic = BookTextCleaner.containsArabic(title)
            attr.append(NSAttributedString(string: title + "\n", attributes: [
                .font: bodyFont(size: fontSize + 5, bold: true, arabic: titleArabic),
                .foregroundColor: inkColor,
                .paragraphStyle: pStyle
            ]))
        }

        var figureMap: [Int: (path: String, caption: String)] = [:]

        for (i, block) in blocks.enumerated() {
            if block.kind == .figure, let imgPath = block.imagePath, FileManager.default.fileExists(atPath: imgPath),
               let rawImg = NSImage(contentsOfFile: imgPath) {
                let maxW: CGFloat = 540
                let maxH: CGFloat = 460
                let orig = rawImg.size
                if orig.width > 4 && orig.height > 4 {
                    let ratio = min(1.0, min(maxW / orig.width, maxH / orig.height))
                    let targetSize = NSSize(width: max(48, (orig.width * ratio).rounded()), height: max(48, (orig.height * ratio).rounded()))
                    let scaled = NSImage(size: targetSize)
                    scaled.lockFocus()
                    NSGraphicsContext.current?.imageInterpolation = .high
                    rawImg.draw(in: NSRect(origin: .zero, size: targetSize), from: NSRect(origin: .zero, size: orig), operation: .copy, fraction: 1.0)
                    scaled.unlockFocus()

                    let attachment = NSTextAttachment()
                    let cell = NSTextAttachmentCell(imageCell: scaled)
                    attachment.attachmentCell = cell
                    let figCharIdx = attr.length
                    figureMap[figCharIdx] = (imgPath, block.caption ?? "")

                    let figPara = NSMutableParagraphStyle()
                    figPara.alignment = .center
                    figPara.paragraphSpacingBefore = 12
                    figPara.paragraphSpacing = (block.caption?.isEmpty == false) ? 6 : 18
                    let attStr = NSMutableAttributedString(attributedString: NSAttributedString(attachment: attachment))
                    attStr.addAttribute(.paragraphStyle, value: figPara, range: NSRange(location: 0, length: attStr.length))
                    attr.append(attStr)
                    attr.append(NSAttributedString(string: "\n", attributes: [.paragraphStyle: figPara]))

                    if let cap = block.caption, !cap.isEmpty {
                        let capPara = NSMutableParagraphStyle()
                        capPara.alignment = .center
                        capPara.paragraphSpacing = 18
                        attr.append(NSAttributedString(string: cap + "\n", attributes: [
                            .font: bodyFont(size: max(11.5, fontSize - 3), bold: false, arabic: BookTextCleaner.containsArabic(cap)),
                            .foregroundColor: mutedColor,
                            .paragraphStyle: capPara
                        ]))
                    }
                }
                continue
            }

            let blockArabic = isRTL || BookTextCleaner.isArabicHeavyText(block.text)
            let isCJKPara = !blockArabic && block.text.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }
            let pStyle = NSMutableParagraphStyle()
            pStyle.baseWritingDirection = blockArabic ? .rightToLeft : .natural
            pStyle.alignment = blockArabic ? .right : (isCJKPara && block.kind == .paragraph ? .justified : .natural)
            pStyle.lineSpacing = blockArabic ? max(lineSpacing + 5, 12) : max(lineSpacing, 8)
            pStyle.paragraphSpacing = (i == blocks.count - 1) ? 24 : (block.kind == .h1 || block.kind == .h2 ? 12 : 14)
            if block.kind == .paragraph && isCJKPara && block.text.count >= 24 {
                pStyle.firstLineHeadIndent = fontSize * 2.0 // Classic Chinese EPUB 2-char paragraph indent!
            }
            if block.kind == .h1 || block.kind == .h2 {
                pStyle.paragraphSpacingBefore = i == 0 ? 4 : 16
            }
            if block.kind == .footnote {
                pStyle.headIndent = 14
                pStyle.firstLineHeadIndent = 14
            }

            let font: NSFont
            let color: NSColor
            switch block.kind {
            case .h1:
                font = bodyFont(size: fontSize + 4, bold: true, arabic: blockArabic, textSample: block.text)
                color = inkColor
            case .h2:
                font = bodyFont(size: fontSize + 2, bold: true, arabic: blockArabic, textSample: block.text)
                color = accentColor
            case .footnote:
                font = bodyFont(size: max(12, fontSize - 2.5), bold: false, arabic: blockArabic, textSample: block.text)
                color = mutedColor
            case .listItem, .paragraph, .figure:
                font = bodyFont(size: fontSize, bold: false, arabic: blockArabic, textSample: block.text)
                color = inkColor
            }

            let suffix = (i == blocks.count - 1) ? "" : "\n"
            attr.append(NSAttributedString(string: block.text + suffix, attributes: [
                .font: font,
                .foregroundColor: color,
                .paragraphStyle: pStyle
            ]))
        }

        tv.figureMapByCharIndex = figureMap
        if tv.attributedString() != attr {
            tv.textStorage?.setAttributedString(attr)
        }
    }
}

private extension String {
    func matchesCount(of pattern: String) -> Int {
        guard let rx = try? NSRegularExpression(pattern: pattern, options: []) else { return 0 }
        return rx.numberOfMatches(in: self, range: NSRange(location: 0, length: (self as NSString).length))
    }
}

// MARK: - 6. Instant Word Card Popover (1:1 Native Port of GitHub InstantWordCard.tsx)

struct InstantWordCardOverlay: View {
    let word: String
    let contextSentence: String
    let result: InstantWordLookupResult?
    let isLoading: Bool
    let isDark: Bool
    let themeInk: Color
    let themeMuted: Color
    let isFavorited: Bool
    let onSpeak: (String, String) -> Void
    let onDeepExplain: (String, String) -> Void
    let onTranslateSentence: (String) -> Void
    let onToggleFavorite: (String) -> Void
    let onClose: () -> Void

    private let accent = Color(red: 0.61, green: 0.36, blue: 0.18)

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            // Header: Word + Pronunciation + Favorite + Close
            HStack(alignment: .center, spacing: 8) {
                Text(word)
                    .font(.system(size: 19, weight: .bold, design: .serif))
                    .foregroundStyle(themeInk)
                    .textSelection(.enabled)

                if let reading = result?.reading, !reading.isEmpty {
                    Text(reading)
                        .font(.system(size: 11.5))
                        .foregroundStyle(themeMuted)
                }

                Spacer()

                Button {
                    let lang = BookTextCleaner.containsArabic(word) ? "ar-SA" : (word.unicodeScalars.allSatisfy({ $0.isASCII }) ? "en-US" : "zh-CN")
                    onSpeak(word, lang)
                } label: {
                    Image(systemName: "speaker.wave.2.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(accent)
                        .frame(width: 26, height: 26)
                        .background(accent.opacity(0.12))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .help("朗读发音")

                Button {
                    onToggleFavorite(word)
                } label: {
                    Image(systemName: isFavorited ? "star.fill" : "star")
                        .font(.system(size: 12))
                        .foregroundStyle(isFavorited ? .orange : themeMuted)
                        .frame(width: 26, height: 26)
                        .background(themeInk.opacity(0.06))
                        .clipShape(Circle())
                }
                .buttonStyle(.plain)
                .help("收藏生词")

                Button(action: onClose) {
                    Image(systemName: "xmark")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(themeMuted)
                        .frame(width: 24, height: 24)
                }
                .buttonStyle(.plain)
            }

            // Metadata Badges (POS + Arabic Root + Source)
            if let r = result {
                HStack(spacing: 6) {
                    if !r.partOfSpeech.isEmpty {
                        Text(r.partOfSpeech)
                            .font(.system(size: 10.5, weight: .medium))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(accent.opacity(0.14))
                            .foregroundStyle(accent)
                            .clipShape(Capsule())
                    }
                    if !r.root.isEmpty {
                        Text("词根：\(r.root)")
                            .font(.system(size: 10.5, weight: .medium))
                            .padding(.horizontal, 7)
                            .padding(.vertical, 2)
                            .background(Color.blue.opacity(0.12))
                            .foregroundStyle(isDark ? Color.cyan : Color.blue)
                            .clipShape(Capsule())
                    }
                    Spacer()
                    Text(r.sourceLabel)
                        .font(.system(size: 9.5))
                        .foregroundStyle(themeMuted.opacity(0.8))
                }
            }

            Divider().opacity(0.35)

            // Main Meaning + Contextual Meaning + Example
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    if let r = result {
                        Text(r.meaning)
                            .font(.system(size: 13))
                            .lineSpacing(4)
                            .foregroundStyle(themeInk)
                            .textSelection(.enabled)

                        if !r.contextMeaning.isEmpty {
                            VStack(alignment: .leading, spacing: 3) {
                                Text("本句语境义")
                                    .font(.system(size: 10, weight: .bold))
                                    .foregroundStyle(accent)
                                Text(r.contextMeaning)
                                    .font(.system(size: 12.2))
                                    .lineSpacing(3.5)
                                    .foregroundStyle(themeInk)
                                    .textSelection(.enabled)
                            }
                            .padding(8)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(accent.opacity(isDark ? 0.14 : 0.08))
                            .clipShape(RoundedRectangle(cornerRadius: 8))
                        }

                        if !r.usage.isEmpty {
                            Text(r.usage)
                                .font(.system(size: 11.5))
                                .foregroundStyle(themeMuted)
                                .textSelection(.enabled)
                        }

                        if !r.example.isEmpty {
                            Text("例句：\(r.example)")
                                .font(.system(size: 11.5))
                                .foregroundStyle(themeMuted)
                                .textSelection(.enabled)
                        }

                        if !r.synonyms.isEmpty {
                            Text("近义词：\(r.synonyms.prefix(6).joined(separator: " · "))")
                                .font(.system(size: 11))
                                .foregroundStyle(themeMuted)
                        }
                    }

                    if isLoading {
                        HStack(spacing: 6) {
                            ProgressView().controlSize(.small)
                            Text("AI 正在结合本句语境精解词义…")
                                .font(.system(size: 11))
                                .foregroundStyle(themeMuted)
                        }
                        .padding(.top, 2)
                    }
                }
            }
            .frame(maxHeight: 200)

            // Action Footer: AI 深度精讲 + 翻译整句
            HStack(spacing: 8) {
                Button {
                    onDeepExplain(word, contextSentence)
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "sparkles").font(.system(size: 11))
                        Text("AI 深度精讲").font(.system(size: 11.5, weight: .semibold))
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .background(accent)
                    .foregroundStyle(.white)
                    .clipShape(RoundedRectangle(cornerRadius: 8))
                }
                .buttonStyle(.plain)

                if !contextSentence.isEmpty {
                    Button {
                        onTranslateSentence(contextSentence)
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "character.book.closed").font(.system(size: 11))
                            Text("极速译句").font(.system(size: 11.5, weight: .medium))
                        }
                        .padding(.horizontal, 10)
                        .padding(.vertical, 6)
                        .background(themeInk.opacity(0.08))
                        .foregroundStyle(themeInk)
                        .clipShape(RoundedRectangle(cornerRadius: 8))
                    }
                    .buttonStyle(.plain)
                }

                Spacer()
            }
        }
        .padding(14)
        .frame(width: 356)
        .background(isDark ? Color(red: 0.12, green: 0.12, blue: 0.13) : Color(red: 0.99, green: 0.98, blue: 0.95))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(themeInk.opacity(0.14), lineWidth: 1))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(isDark ? 0.55 : 0.18), radius: 22, y: 8)
    }
}
