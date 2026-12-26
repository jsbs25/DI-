import SwiftUI
import AppKit
import AVFoundation
import Speech

// MARK: - Pure Native Rich Markdown Renderer (Zero WebKit)
// Supports: Fenced Code Blocks (Copy + Save to Canvas), Headings H1-H4, GFM Pipe Tables,
// Blockquotes, Bullet/Ordered Lists, and Clickable [1] Citation Pills.

struct AIHubMarkdownBlock: Identifiable {
    enum Kind {
        case heading(level: Int, text: String)
        case code(language: String, code: String)
        case math(formula: String)
        case table(headers: [String], rows: [[String]])
        case quote(text: String)
        case listItem(prefix: String, text: String)
        case divider
        case paragraph(text: String)
    }
    let id: Int
    let kind: Kind
}

enum AIHubSyntaxHighlighter {
    private static let keywords: Set<String> = [
        "func", "let", "var", "struct", "class", "enum", "protocol", "import", "return", "if", "else", "switch", "case",
        "for", "while", "guard", "async", "await", "try", "catch", "throw", "private", "public", "static", "final", "self",
        "def", "from", "as", "with", "yield", "lambda", "None", "True", "False", "and", "or", "not", "in", "is", "pass", "break", "continue",
        "const", "function", "export", "default", "interface", "type", "new", "null", "undefined", "true", "false", "extends", "implements",
        "SELECT", "FROM", "WHERE", "JOIN", "GROUP", "ORDER", "BY", "INSERT", "INTO", "VALUES", "UPDATE", "DELETE", "CREATE", "TABLE"
    ]

    static func highlight(code: String, language: String, isDark: Bool) -> AttributedString {
        var attributed = AttributedString(code)
        let kwColor = isDark ? Color(red: 0.78, green: 0.54, blue: 0.98) : Color(red: 0.56, green: 0.14, blue: 0.68)
        let strColor = isDark ? Color(red: 0.96, green: 0.58, blue: 0.44) : Color(red: 0.74, green: 0.22, blue: 0.12)
        let numColor = isDark ? Color(red: 0.50, green: 0.78, blue: 0.98) : Color(red: 0.10, green: 0.36, blue: 0.74)
        let commentColor = isDark ? Color.white.opacity(0.42) : Color.black.opacity(0.42)
        let typeColor = isDark ? Color(red: 0.44, green: 0.86, blue: 0.76) : Color(red: 0.06, green: 0.48, blue: 0.44)

        func applyRegex(_ pattern: String, color: Color, bold: Bool = false) {
            guard let rx = try? NSRegularExpression(pattern: pattern, options: []) else { return }
            let ns = code as NSString
            let matches = rx.matches(in: code, range: NSRange(location: 0, length: ns.length))
            for m in matches {
                if let range = Range(m.range, in: code),
                   let attrRange = Range(range, in: attributed) {
                    attributed[attrRange].foregroundColor = color
                    if bold {
                        attributed[attrRange].font = .system(size: 12, weight: .semibold, design: .monospaced)
                    }
                }
            }
        }

        // Numbers
        applyRegex("\\b\\d+(?:\\.\\d+)?\\b", color: numColor)
        // Capitalized Types / Classes
        applyRegex("\\b[A-Z][A-Za-z0-9_]{1,32}\\b", color: typeColor)
        // Keywords
        if let wordRx = try? NSRegularExpression(pattern: "\\b[A-Za-z_][A-Za-z0-9_]*\\b", options: []) {
            let ns = code as NSString
            for m in wordRx.matches(in: code, range: NSRange(location: 0, length: ns.length)) {
                let word = ns.substring(with: m.range)
                if keywords.contains(word),
                   let range = Range(m.range, in: code),
                   let attrRange = Range(range, in: attributed) {
                    attributed[attrRange].foregroundColor = kwColor
                    attributed[attrRange].font = .system(size: 12, weight: .semibold, design: .monospaced)
                }
            }
        }
        // Strings
        applyRegex("\"([^\"\\\\]|\\\\.)*\"|'([^'\\\\]|\\\\.)*'", color: strColor)
        // Line Comments (# or //)
        let l = language.lowercased()
        if l == "python" || l == "py" || l == "bash" || l == "sh" || l == "zsh" || l == "yaml" {
            applyRegex("#[^\\n]*", color: commentColor)
        } else {
            applyRegex("//[^\\n]*", color: commentColor)
        }
        return attributed
    }

    static func prettifyMath(_ raw: String) -> String {
        var s = raw
        let subs: [(String, String)] = [
            ("\\alpha", "α"), ("\\beta", "β"), ("\\gamma", "γ"), ("\\delta", "δ"),
            ("\\theta", "θ"), ("\\lambda", "λ"), ("\\mu", "μ"), ("\\pi", "π"),
            ("\\sigma", "σ"), ("\\omega", "ω"), ("\\Omega", "Ω"), ("\\Delta", "Δ"),
            ("\\Sigma", "Σ"), ("\\sum", "∑"), ("\\prod", "∏"), ("\\int", "∫"),
            ("\\infty", "∞"), ("\\approx", "≈"), ("\\neq", "≠"), ("\\le", "≤"), ("\\ge", "≥"),
            ("\\times", "×"), ("\\cdot", "·"), ("\\pm", "±"), ("\\sqrt", "√"),
            ("\\rightarrow", "→"), ("\\to", "→"), ("\\Rightarrow", "⇒"), ("\\leftarrow", "←"),
            ("\\in", "∈"), ("\\forall", "∀"), ("\\exists", "∃"), ("\\partial", "∂"),
            ("^2", "²"), ("^3", "³")
        ]
        for (k, v) in subs {
            s = s.replacingOccurrences(of: k, with: v)
        }
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

enum AIHubMarkdownParser {
    static func parse(_ raw: String) -> [AIHubMarkdownBlock] {
        let lines = raw.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        var blocks: [AIHubMarkdownBlock] = []
        var i = 0
        var nextId = 0

        func push(_ kind: AIHubMarkdownBlock.Kind) {
            blocks.append(AIHubMarkdownBlock(id: nextId, kind: kind))
            nextId += 1
        }

        while i < lines.count {
            let line = lines[i]
            let trimmed = line.trimmingCharacters(in: .whitespaces)

            if trimmed.isEmpty {
                i += 1
                continue
            }

            // Display Math Block ($$ ... $$)
            if trimmed.hasPrefix("$$") {
                if trimmed.count > 4 && trimmed.hasSuffix("$$") {
                    let inner = String(trimmed.dropFirst(2).dropLast(2))
                    push(.math(formula: AIHubSyntaxHighlighter.prettifyMath(inner)))
                    i += 1
                    continue
                }
                var mathLines: [String] = []
                let firstRest = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
                if !firstRest.isEmpty { mathLines.append(firstRest) }
                i += 1
                while i < lines.count {
                    let lt = lines[i].trimmingCharacters(in: .whitespaces)
                    if lt.hasSuffix("$$") {
                        let before = String(lt.dropLast(2)).trimmingCharacters(in: .whitespaces)
                        if !before.isEmpty { mathLines.append(before) }
                        i += 1
                        break
                    }
                    mathLines.append(lines[i])
                    i += 1
                }
                push(.math(formula: AIHubSyntaxHighlighter.prettifyMath(mathLines.joined(separator: "\n"))))
                continue
            }

            // Fenced code block
            if trimmed.hasPrefix("```") {
                let lang = String(trimmed.dropFirst(3)).trimmingCharacters(in: .whitespaces)
                var codeLines: [String] = []
                i += 1
                while i < lines.count {
                    if lines[i].trimmingCharacters(in: .whitespaces).hasPrefix("```") {
                        i += 1
                        break
                    }
                    codeLines.append(lines[i])
                    i += 1
                }
                push(.code(language: lang.isEmpty ? "text" : lang, code: codeLines.joined(separator: "\n")))
                continue
            }

            // Horizontal rule
            if trimmed == "---" || trimmed == "***" || trimmed == "___" {
                push(.divider)
                i += 1
                continue
            }

            // Headings H1 - H4
            if trimmed.hasPrefix("#") {
                let hashes = trimmed.prefix { $0 == "#" }
                let level = min(4, hashes.count)
                let rest = String(trimmed.dropFirst(hashes.count)).trimmingCharacters(in: .whitespaces)
                if !rest.isEmpty && trimmed.dropFirst(hashes.count).first == " " {
                    push(.heading(level: level, text: rest))
                    i += 1
                    continue
                }
            }

            // GFM Table (header row + separator row containing --- and |)
            if trimmed.contains("|"), i + 1 < lines.count {
                let nextTrim = lines[i + 1].trimmingCharacters(in: .whitespaces)
                if nextTrim.contains("|") && nextTrim.contains("-") &&
                   nextTrim.allSatisfy({ $0 == "|" || $0 == "-" || $0 == ":" || $0 == " " }) {
                    let headers = splitPipeRow(trimmed)
                    i += 2
                    var rows: [[String]] = []
                    while i < lines.count {
                        let r = lines[i].trimmingCharacters(in: .whitespaces)
                        if r.isEmpty || !r.contains("|") { break }
                        rows.append(splitPipeRow(r))
                        i += 1
                    }
                    if !headers.isEmpty {
                        push(.table(headers: headers, rows: rows))
                        continue
                    }
                }
            }

            // Blockquote
            if trimmed.hasPrefix(">") {
                var quoteLines: [String] = []
                while i < lines.count {
                    let qt = lines[i].trimmingCharacters(in: .whitespaces)
                    guard qt.hasPrefix(">") else { break }
                    let body = String(qt.dropFirst()).trimmingCharacters(in: .whitespaces)
                    quoteLines.append(body)
                    i += 1
                }
                push(.quote(text: quoteLines.joined(separator: "\n")))
                continue
            }

            // Bullet list item
            if trimmed.hasPrefix("- ") || trimmed.hasPrefix("* ") || trimmed.hasPrefix("• ") {
                let body = String(trimmed.dropFirst(2)).trimmingCharacters(in: .whitespaces)
                push(.listItem(prefix: "•", text: body))
                i += 1
                continue
            }

            // Ordered list item (e.g., "1. foo")
            if let dotIdx = trimmed.firstIndex(of: "."),
               dotIdx > trimmed.startIndex,
               trimmed[..<dotIdx].allSatisfy(\.isNumber),
               trimmed.index(after: dotIdx) < trimmed.endIndex,
               trimmed[trimmed.index(after: dotIdx)] == " " {
                let num = String(trimmed[...dotIdx])
                let body = String(trimmed[trimmed.index(dotIdx, offsetBy: 2)...]).trimmingCharacters(in: .whitespaces)
                push(.listItem(prefix: num, text: body))
                i += 1
                continue
            }

            // Paragraph accumulation
            var paraLines: [String] = [line]
            i += 1
            while i < lines.count {
                let nt = lines[i].trimmingCharacters(in: .whitespaces)
                if nt.isEmpty || nt.hasPrefix("```") || nt.hasPrefix("#") || nt.hasPrefix(">") ||
                   nt.hasPrefix("- ") || nt.hasPrefix("* ") || nt == "---" ||
                   (nt.contains("|") && i + 1 < lines.count && lines[i + 1].contains("---")) {
                    break
                }
                paraLines.append(lines[i])
                i += 1
            }
            push(.paragraph(text: paraLines.joined(separator: "\n")))
        }

        return blocks
    }

    private static func splitPipeRow(_ row: String) -> [String] {
        var s = row
        if s.hasPrefix("|") { s.removeFirst() }
        if s.hasSuffix("|") { s.removeLast() }
        return s.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
    }
}

@MainActor
final class AIHubMarkdownCopyState: ObservableObject {
    static let shared = AIHubMarkdownCopyState()
    @Published var copiedKey: String? = nil
    private init() {}
}

struct AIHubRichMarkdownView: View {
    let text: String
    let sources: [AIHubSourceCitation]
    let palette: EarthOnePalette
    var onSaveCodeToCanvas: ((String, String) -> Void)? = nil
    var onFixCodeError: ((String, String, String) -> Void)? = nil

    @ObservedObject private var copyState = AIHubMarkdownCopyState.shared
    @ObservedObject private var codeRunner = EarthOneCodeInterpreter.shared

    var body: some View {
        let blocks = AIHubMarkdownParser.parse(text)
        VStack(alignment: .leading, spacing: 10) {
            ForEach(blocks) { block in
                switch block.kind {
                case .heading(let level, let title):
                    let size: CGFloat = level == 1 ? 20 : (level == 2 ? 17 : (level == 3 ? 15.5 : 14.5))
                    Text(LocalizedStringKey(title))
                        .font(.system(size: size, weight: .bold))
                        .foregroundStyle(palette.primaryText)
                        .textSelection(.enabled)
                        .padding(.top, level <= 2 ? 6 : 3)

                case .math(let formula):
                    HStack {
                        Spacer(minLength: 0)
                        Text(formula)
                            .font(.system(size: 15, weight: .medium, design: .serif))
                            .italic()
                            .foregroundStyle(palette.primaryText)
                            .textSelection(.enabled)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 10, style: .continuous).stroke(palette.border.opacity(0.85), lineWidth: 0.8))

                case .code(let lang, let code):
                    let blockKey = "\(block.id)_\(lang)_\(code.hashValue)"
                    let runnable = EarthOneCodeInterpreter.isRunnable(language: lang)
                    let isRunningThis = codeRunner.runningKey == blockKey
                    let runResult = codeRunner.resultsByKey[blockKey]

                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 10) {
                            HStack(spacing: 5) {
                                Circle().fill(palette.accent.opacity(0.7)).frame(width: 6, height: 6)
                                Text(lang.uppercased())
                                    .font(.system(size: 10, weight: .bold, design: .monospaced))
                                    .foregroundStyle(palette.secondaryText)
                            }
                            Spacer()
                            if runnable {
                                Button {
                                    Task { _ = await codeRunner.execute(key: blockKey, language: lang, code: code) }
                                } label: {
                                    HStack(spacing: 4) {
                                        if isRunningThis {
                                            ProgressView().controlSize(.mini)
                                        } else {
                                            Image(systemName: "play.fill").font(.system(size: 9))
                                        }
                                        Text(isRunningThis ? "运行中…" : "本机运行")
                                            .font(.system(size: 10.5, weight: .semibold))
                                    }
                                    .foregroundStyle(palette.inkButtonText)
                                    .padding(.horizontal, 8)
                                    .padding(.vertical, 3)
                                    .background(palette.inkButton, in: Capsule())
                                }
                                .buttonStyle(.plain)
                                .disabled(isRunningThis)
                                .help("在本地安全沙盒直接运行代码并查看输出结果与图表")
                            }
                            if let onSave = onSaveCodeToCanvas {
                                Button {
                                    onSave(lang, code)
                                } label: {
                                    Label("送入画布", systemImage: "rectangle.stack.badge.plus")
                                        .font(.system(size: 10.5, weight: .medium))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                .buttonStyle(.plain)
                            }
                            let copyKey = "\(block.id)_\(code.count)"
                            Button {
                                NSPasteboard.general.clearContents()
                                NSPasteboard.general.setString(code, forType: .string)
                                copyState.copiedKey = copyKey
                                DispatchQueue.main.asyncAfter(deadline: .now() + 1.8) {
                                    if copyState.copiedKey == copyKey { copyState.copiedKey = nil }
                                }
                            } label: {
                                Label(copyState.copiedKey == copyKey ? "已复制" : "复制", systemImage: copyState.copiedKey == copyKey ? "checkmark" : "doc.on.doc")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(copyState.copiedKey == copyKey ? Color.green : palette.secondaryText)
                            }
                            .buttonStyle(.plain)
                        }
                        .padding(.horizontal, 12)
                        .padding(.vertical, 7)
                        .background(palette.surface)

                        ScrollView(.horizontal, showsIndicators: true) {
                            Text(AIHubSyntaxHighlighter.highlight(code: code, language: lang, isDark: palette.isDark))
                                .font(.system(size: 12, design: .monospaced))
                                .lineSpacing(3.5)
                                .foregroundStyle(palette.primaryText)
                                .textSelection(.enabled)
                                .padding(12)
                        }
                        .background(palette.surfaceElevated)

                        // Native Code Interpreter Live Output Console
                        if let res = runResult {
                            Divider().overlay(palette.border.opacity(0.7))
                            VStack(alignment: .leading, spacing: 6) {
                                HStack(spacing: 6) {
                                    Image(systemName: res.succeeded ? "checkmark.circle.fill" : "exclamationmark.triangle.fill")
                                        .font(.system(size: 10.5))
                                        .foregroundStyle(res.succeeded ? .green : .orange)
                                    Text(res.succeeded ? "运行成功 · \(res.durationMs)ms" : "退出码 \(res.exitCode) · \(res.durationMs)ms")
                                        .font(.system(size: 10.5, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(res.succeeded ? .green : .orange)
                                    Spacer()
                                    if !res.succeeded, let onFix = onFixCodeError {
                                        Button {
                                            onFix(lang, code, res.stderr.isEmpty ? res.stdout : res.stderr)
                                        } label: {
                                            Label("AI 自动修复", systemImage: "wand.and.stars")
                                                .font(.system(size: 10.5, weight: .semibold))
                                                .foregroundStyle(palette.accent)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                                if !res.stdout.isEmpty {
                                    Text(res.stdout)
                                        .font(.system(size: 11.5, design: .monospaced))
                                        .foregroundStyle(palette.primaryText)
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                if !res.stderr.isEmpty {
                                    Text(res.stderr)
                                        .font(.system(size: 11.5, design: .monospaced))
                                        .foregroundStyle(.orange)
                                        .textSelection(.enabled)
                                        .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                if res.stdout.isEmpty && res.stderr.isEmpty && res.generatedImagePaths.isEmpty {
                                    Text("（执行完成，无控制台输出）")
                                        .font(.system(size: 11))
                                        .foregroundStyle(palette.secondaryText)
                                }
                                ForEach(res.generatedImagePaths, id: \.self) { path in
                                    if let nsImg = NSImage(contentsOfFile: path) {
                                        Image(nsImage: nsImg)
                                            .resizable()
                                            .scaledToFit()
                                            .frame(maxWidth: 420, maxHeight: 320)
                                            .clipShape(RoundedRectangle(cornerRadius: 8))
                                            .overlay(RoundedRectangle(cornerRadius: 8).stroke(palette.border, lineWidth: 0.7))
                                    }
                                }
                            }
                            .padding(11)
                            .background(palette.canvas.opacity(0.65))
                        }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: 11))
                    .overlay(RoundedRectangle(cornerRadius: 11).stroke(palette.border, lineWidth: 0.9))

                case .table(let headers, let rows):
                    ScrollView(.horizontal, showsIndicators: true) {
                        VStack(alignment: .leading, spacing: 0) {
                            HStack(spacing: 0) {
                                ForEach(Array(headers.enumerated()), id: \.offset) { _, h in
                                    Text(LocalizedStringKey(h))
                                        .font(.system(size: 12, weight: .semibold))
                                        .foregroundStyle(palette.primaryText)
                                        .padding(.horizontal, 10)
                                        .padding(.vertical, 7)
                                        .frame(minWidth: 110, alignment: .leading)
                                }
                            }
                            .background(palette.surface)

                            ForEach(Array(rows.enumerated()), id: \.offset) { rIdx, row in
                                Divider().overlay(palette.border.opacity(0.6))
                                HStack(spacing: 0) {
                                    ForEach(0..<headers.count, id: \.self) { cIdx in
                                        let cell = cIdx < row.count ? row[cIdx] : ""
                                        Text(LocalizedStringKey(cell))
                                            .font(.system(size: 12))
                                            .foregroundStyle(palette.primaryText)
                                            .textSelection(.enabled)
                                            .padding(.horizontal, 10)
                                            .padding(.vertical, 6)
                                            .frame(minWidth: 110, alignment: .leading)
                                    }
                                }
                                .background(rIdx % 2 == 0 ? palette.surfaceElevated : palette.surface.opacity(0.35))
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(palette.border, lineWidth: 0.8))
                    }

                case .quote(let body):
                    HStack(alignment: .top, spacing: 10) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(palette.accent.opacity(0.75))
                            .frame(width: 3)
                        Text(LocalizedStringKey(body))
                            .font(.system(size: 13.5))
                            .foregroundStyle(palette.secondaryText)
                            .lineSpacing(5)
                            .textSelection(.enabled)
                    }
                    .padding(.vertical, 4)
                    .padding(.horizontal, 8)
                    .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 8))

                case .listItem(let prefix, let body):
                    HStack(alignment: .top, spacing: 8) {
                        Text(prefix)
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(palette.accent)
                            .frame(minWidth: 16, alignment: .trailing)
                        inlineRichText(body)
                    }

                case .divider:
                    Divider().overlay(palette.border).padding(.vertical, 4)

                case .paragraph(let body):
                    inlineRichText(body)
                }
            }
        }
    }

    @ViewBuilder
    private func inlineRichText(_ raw: String) -> some View {
        let citedIndices = extractCitationIndices(raw)
        VStack(alignment: .leading, spacing: 5) {
            Text(LocalizedStringKey(raw))
                .font(.system(size: 14.5))
                .lineSpacing(6)
                .foregroundStyle(palette.primaryText)
                .textSelection(.enabled)

            if !citedIndices.isEmpty && !sources.isEmpty {
                HStack(spacing: 6) {
                    ForEach(citedIndices, id: \.self) { idx in
                        if idx >= 1 && idx <= sources.count {
                            let src = sources[idx - 1]
                            Button {
                                if let u = URL(string: src.url) { NSWorkspace.shared.open(u) }
                            } label: {
                                Text("[\(idx)] \(String(src.title.prefix(18)))")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(palette.accent)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 3)
                                    .background(palette.accent.opacity(0.10), in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .help(src.url)
                        }
                    }
                }
            }
        }
    }

    private func extractCitationIndices(_ text: String) -> [Int] {
        guard !sources.isEmpty,
              let regex = try? NSRegularExpression(pattern: "\\[(\\d{1,2})\\]") else { return [] }
        let ns = text as NSString
        let matches = regex.matches(in: text, range: NSRange(location: 0, length: ns.length))
        var seen: Set<Int> = []
        var out: [Int] = []
        for m in matches {
            if let num = Int(ns.substring(with: m.range(at: 1))), num >= 1, num <= sources.count, !seen.contains(num) {
                seen.insert(num)
                out.append(num)
            }
        }
        return Array(out.prefix(5))
    }
}

// MARK: - AI Hub Full-Duplex Live Voice Session (/ws/ai-live, Pure Native AVAudioEngine)

final class AIHubLiveVoiceAudioState: @unchecked Sendable {
    private let lock = NSLock()
    private var _muted = false
    private var _liveReady = false
    private var _speaking = false

    var isMuted: Bool {
        get { lock.withLock { _muted } }
        set { lock.withLock { _muted = newValue } }
    }
    var isLiveReady: Bool {
        get { lock.withLock { _liveReady } }
        set { lock.withLock { _liveReady = newValue } }
    }
    var isSpeaking: Bool {
        get { lock.withLock { _speaking } }
        set { lock.withLock { _speaking = newValue } }
    }
}

struct AIHubLiveVoiceTurn: Identifiable {
    let id = UUID()
    let role: String // "user" | "assistant"
    var text: String
    let timestamp: String
}

@MainActor
final class AIHubFullDuplexLiveVoiceSession: ObservableObject {
    static let shared = AIHubFullDuplexLiveVoiceSession()

    static let studioVoices: [(id: String, label: String)] = [
        ("Kore", "Kore · 温润女声"),
        ("Aoede", "Aoede · 清澈女声"),
        ("Zephyr", "Zephyr · 自然中性"),
        ("Charon", "Charon · 沉稳男声"),
        ("Puck", "Puck · 活力男声"),
        ("Fenrir", "Fenrir · 磁性低音")
    ]

    @Published var isPresented: Bool = false
    @Published var isConnected: Bool = false
    @Published var isMuted: Bool = false {
        didSet { audioState.isMuted = isMuted }
    }
    @Published var isAssistantSpeaking: Bool = false {
        didSet { audioState.isSpeaking = isAssistantSpeaking }
    }
    @Published var selectedVoice: String = UserDefaults.standard.string(forKey: "one_ai_live_voice") ?? "Kore" {
        didSet { UserDefaults.standard.set(selectedVoice, forKey: "one_ai_live_voice") }
    }
    @Published var statusText: String = "准备连接全双工语音通道…"
    @Published var micLevel: Float = 0
    @Published var turns: [AIHubLiveVoiceTurn] = []
    @Published var liveDraft: String = ""
    @Published var fallbackTextInput: String = ""
    @Published var isScreenSharing: Bool = false
    @Published var screenShareStatus: String = "未共享屏幕"
    @Published var latestSharedScreenPreview: NSImage? = nil

    private let audioState = AIHubLiveVoiceAudioState()
    private var wsTask: URLSessionWebSocketTask? = nil
    private var receiveTask: Task<Void, Never>? = nil
    private var screenShareTimer: Timer? = nil
    private var audioEngine: AVAudioEngine? = nil
    private var playerNode: AVAudioPlayerNode? = nil
    private var pcm24kFormat: AVAudioFormat? = nil
    private var pendingAssistantBuffer: String = ""

    private init() {}

    func openAndConnect() {
        isPresented = true
        connect()
    }

    func connect() {
        disconnect(syncToHub: false)
        let hub = EarthOneAIHubStore.shared
        let base = hub.baseURL
            .replacingOccurrences(of: "https://", with: "wss://")
            .replacingOccurrences(of: "http://", with: "ws://")
        guard let url = URL(string: "\(base)/ws/ai-live") else {
            statusText = "无效的实时语音地址"
            return
        }

        statusText = "正在建立全双工 /ws/ai-live 连接…"
        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        req.setValue(hub.baseURL, forHTTPHeaderField: "Origin")
        if !hub.authToken.isEmpty {
            req.setValue("Bearer \(hub.authToken)", forHTTPHeaderField: "Authorization")
        }

        let task = URLSession.shared.webSocketTask(with: req)
        wsTask = task
        task.resume()

        let initPayload: [String: Any] = [
            "type": "session.init",
            "sessionMode": "hub",
            "voiceName": selectedVoice,
            "voice": selectedVoice,
            "lang": "zh",
            "sessionId": hub.currentSessionId ?? ""
        ]
        sendJSON(initPayload)
        startAudioEngine()

        receiveTask = Task { [weak self] in
            guard let self else { return }
            while !Task.isCancelled {
                do {
                    let msg = try await task.receive()
                    await self.handleMessage(msg)
                } catch {
                    await MainActor.run {
                        self.isConnected = false
                        self.audioState.isLiveReady = false
                        self.statusText = "实时语音通道已断开（可点重连或直接语音/文字兜底）"
                    }
                    break
                }
            }
        }
    }

    func interruptAssistant() {
        sendJSON(["type": "interrupt"])
        playerNode?.stop()
        playerNode?.play()
        EarthOneHumanVoiceEngine.shared.stop()
        isAssistantSpeaking = false
        statusText = "已打断，请继续说…"
    }

    func toggleScreenSharing() {
        if isScreenSharing {
            stopScreenShareRelay()
        } else {
            startScreenShareRelay()
        }
    }

    func startScreenShareRelay() {
        isScreenSharing = true
        screenShareStatus = "正在启动屏幕共享…"
        JarvisScreenObservationCoordinator.shared.ensureActiveObservation()
        screenShareTimer?.invalidate()
        sendLatestScreenFrameNow()
        screenShareTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.sendLatestScreenFrameNow()
            }
        }
    }

    func stopScreenShareRelay() {
        screenShareTimer?.invalidate()
        screenShareTimer = nil
        isScreenSharing = false
        screenShareStatus = "已停止共享"
    }

    private func sendLatestScreenFrameNow() {
        guard isScreenSharing else { return }
        if let snap = NativeScreenEyes.shared.latestAvailableFrame() {
            latestSharedScreenPreview = snap.previewImage
            screenShareStatus = "正在共享屏幕 (\(snap.width)×\(snap.height))"
            if isConnected {
                sendJSON([
                    "type": "vision_frame",
                    "mimeType": snap.mimeType,
                    "data": snap.base64
                ])
            }
        } else if !CGPreflightScreenCaptureAccess() {
            screenShareStatus = "未获录屏权限：请前往系统设置 → 录屏与系统录音勾选 EARTH ONE"
        } else {
            screenShareStatus = "等待屏幕帧…"
        }
    }

    func sendTextFallback() {
        let q = fallbackTextInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        fallbackTextInput = ""
        appendTurn(role: "user", text: q)
        if isConnected {
            if isScreenSharing { sendLatestScreenFrameNow() }
            sendJSON(["type": "text", "text": q])
            statusText = "ONE AI 正在回应…"
        } else {
            statusText = "离线/直连模式回应中…"
            var enrichedPrompt = q
            var imageURLs: [String] = []
            if isScreenSharing, let snap = NativeScreenEyes.shared.latestAvailableFrame() {
                latestSharedScreenPreview = snap.previewImage
                imageURLs.append("data:\(snap.mimeType);base64,\(snap.base64)")
                let ctx = NativeScreenEyes.shared.extractGroundedScreenContext(from: snap.previewImage)
                if !ctx.isEmpty {
                    enrichedPrompt += "\n\n【当前共享的 Mac 屏幕实况】\n" + ctx
                }
            }
            Task {
                var accumulated = ""
                if let streamRes = await EarthOneDirectFreeAIRouter.shared.streamDirectFree(
                    prompt: enrichedPrompt,
                    history: [],
                    systemPrompt: "你是 ONE AI 实时语音助手，请用简洁自然的口语中文回复。",
                    imageDataURLs: imageURLs,
                    onThoughtDelta: { _ in },
                    onTextDelta: { delta in accumulated += delta }
                ) {
                    let reply = streamRes.fullText.isEmpty ? accumulated : streamRes.fullText
                    appendTurn(role: "assistant", text: reply)
                    EarthOneHumanVoiceEngine.shared.speak(text: reply, languageCode: "zh", rate: 0.48, apiOrigin: EarthOneAIHubStore.shared.baseURL, authToken: EarthOneAIHubStore.shared.authToken)
                    statusText = "已通过免 Key 路由回复（\(streamRes.engineLabel)）"
                } else {
                    statusText = "当前无可用语音或文本引擎"
                }
            }
        }
    }

    func disconnect(syncToHub: Bool = true) {
        stopScreenShareRelay()
        receiveTask?.cancel()
        receiveTask = nil
        wsTask?.cancel(with: .normalClosure, reason: nil)
        wsTask = nil
        audioState.isLiveReady = false
        isConnected = false
        isAssistantSpeaking = false
        stopAudioEngine()

        if syncToHub && !turns.isEmpty {
            let hub = EarthOneAIHubStore.shared
            for t in turns {
                hub.messages.append(AIHubChatMessage(
                    id: UUID().uuidString,
                    role: t.role,
                    content: t.text,
                    model: t.role == "assistant" ? "ONE Live (\(selectedVoice))" : "语音",
                    timestamp: t.timestamp,
                    tokens: nil,
                    attachmentCount: 0
                ))
            }
            turns.removeAll()
        }
    }

    private func appendTurn(role: String, text: String) {
        let df = DateFormatter(); df.dateFormat = "HH:mm"
        turns.append(AIHubLiveVoiceTurn(role: role, text: text, timestamp: df.string(from: Date())))
    }

    private func sendJSON(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj),
              let str = String(data: data, encoding: .utf8) else { return }
        wsTask?.send(.string(str)) { _ in }
    }

    private func handleMessage(_ msg: URLSessionWebSocketTask.Message) async {
        switch msg {
        case .data(let raw):
            playPCM24k(raw)
        case .string(let text):
            guard let data = text.data(using: .utf8),
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
            let type = (json["type"] as? String) ?? ""
            switch type {
            case "ready", "session.ready", "live_ready":
                isConnected = true
                audioState.isLiveReady = true
                statusText = "全双工语音已连通 · 直接开口说话（随时可打断）"
            case "audio", "audio_chunk":
                if let b64 = (json["data"] as? String) ?? (json["audio"] as? String),
                   let raw = Data(base64Encoded: b64) {
                    playPCM24k(raw)
                }
            case "user_transcript", "input_transcript":
                let t = (json["text"] as? String) ?? ""
                if !t.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    appendTurn(role: "user", text: t)
                }
            case "text_delta", "assistant_delta", "delta":
                let chunk = (json["text"] as? String) ?? (json["delta"] as? String) ?? ""
                if !chunk.isEmpty {
                    pendingAssistantBuffer += chunk
                    liveDraft = pendingAssistantBuffer
                }
            case "turn_complete", "assistant_done", "response_done":
                let finalText = ((json["text"] as? String) ?? pendingAssistantBuffer).trimmingCharacters(in: .whitespacesAndNewlines)
                if !finalText.isEmpty {
                    appendTurn(role: "assistant", text: finalText)
                }
                pendingAssistantBuffer = ""
                liveDraft = ""
                isAssistantSpeaking = false
                statusText = "聆听中… 直接开口对话"
            case "error":
                let err = (json["message"] as? String) ?? (json["error"] as? String) ?? "实时通道异常"
                statusText = "通道提示：\(err)"
            default:
                break
            }
        @unknown default:
            break
        }
    }

    private func startAudioEngine() {
        stopAudioEngine()
        let engine = AVAudioEngine()
        let player = AVAudioPlayerNode()
        guard let fmt24 = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 24000, channels: 1, interleaved: true),
              let fmt16 = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16000, channels: 1, interleaved: true) else { return }
        pcm24kFormat = fmt24
        engine.attach(player)
        engine.connect(player, to: engine.mainMixerNode, format: fmt24)

        let input = engine.inputNode
        let hwFormat = input.outputFormat(forBus: 0)
        guard hwFormat.sampleRate > 0, let converter = AVAudioConverter(from: hwFormat, to: fmt16) else { return }

        let stateRef = self.audioState
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: hwFormat) { [weak self] buffer, _ in
            guard let self else { return }
            var rms: Float = 0
            if let ch = buffer.floatChannelData?[0] {
                let count = Int(buffer.frameLength)
                var sum: Float = 0
                for i in 0..<count { sum += ch[i] * ch[i] }
                rms = sqrt(sum / Float(max(1, count)))
            }
            DispatchQueue.main.async { self.micLevel = min(1.0, rms * 14.0) }

            guard !stateRef.isMuted, stateRef.isLiveReady else { return }
            // Local VAD barge-in if user speaks loudly while assistant is talking
            if stateRef.isSpeaking && rms > 0.065 {
                DispatchQueue.main.async { self.interruptAssistant() }
            }

            let ratio = 16000.0 / hwFormat.sampleRate
            let outFrames = AVAudioFrameCount(Double(buffer.frameLength) * ratio + 32)
            guard let outBuf = AVAudioPCMBuffer(pcmFormat: fmt16, frameCapacity: outFrames) else { return }
            var err: NSError?
            var consumed = false
            converter.convert(to: outBuf, error: &err) { _, status in
                if consumed { status.pointee = .noDataNow; return nil }
                consumed = true
                status.pointee = .haveData
                return buffer
            }
            if err == nil, outBuf.frameLength > 0, let ptr = outBuf.int16ChannelData?[0] {
                let pcm = Data(bytes: ptr, count: Int(outBuf.frameLength) * 2)
                let b64 = pcm.base64EncodedString()
                let payload: [String: Any] = ["type": "audio", "mimeType": "audio/pcm;rate=16000", "data": b64]
                if let d = try? JSONSerialization.data(withJSONObject: payload),
                   let s = String(data: d, encoding: .utf8) {
                    self.wsTask?.send(.string(s)) { _ in }
                }
            }
        }

        do {
            try engine.start()
            player.play()
            audioEngine = engine
            playerNode = player
        } catch {
            statusText = "麦克风启动失败：\(error.localizedDescription)"
        }
    }

    private func playPCM24k(_ data: Data) {
        guard let fmt = pcm24kFormat, let player = playerNode, data.count >= 2 else { return }
        let frameCount = AVAudioFrameCount(data.count / 2)
        guard let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: frameCount) else { return }
        buf.frameLength = frameCount
        data.withUnsafeBytes { raw in
            if let dst = buf.int16ChannelData?[0], let src = raw.baseAddress {
                memcpy(dst, src, Int(frameCount) * 2)
            }
        }
        isAssistantSpeaking = true
        player.scheduleBuffer(buf, completionHandler: nil)
    }

    private func stopAudioEngine() {
        audioEngine?.inputNode.removeTap(onBus: 0)
        playerNode?.stop()
        audioEngine?.stop()
        audioEngine = nil
        playerNode = nil
    }
}

struct AIHubLiveVoiceOverlaySheet: View {
    @ObservedObject var live = AIHubFullDuplexLiveVoiceSession.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(spacing: 16) {
            HStack {
                HStack(spacing: 8) {
                    Circle()
                        .fill(live.isConnected ? Color.green : Color.orange)
                        .frame(width: 9, height: 9)
                    Text("ONE AI 全双工实时语音")
                        .font(.system(size: 16, weight: .bold))
                        .foregroundStyle(palette.primaryText)
                }
                Spacer()
                Picker("音色", selection: $live.selectedVoice) {
                    ForEach(AIHubFullDuplexLiveVoiceSession.studioVoices, id: \.id) { v in
                        Text(v.label).tag(v.id)
                    }
                }
                .frame(width: 170)
                Button("重新连接") { live.connect() }
                    .buttonStyle(.bordered)
                    .controlSize(.small)
                Button("结束并同步对话") {
                    live.disconnect(syncToHub: true)
                    live.isPresented = false
                }
                .buttonStyle(.borderedProminent)
                .controlSize(.small)
            }

            // Breathing Orb + Mic RMS Level
            HStack(spacing: 16) {
                ZStack {
                    Circle()
                        .fill(
                            RadialGradient(
                                colors: [
                                    palette.accent.opacity(0.45 + Double(live.micLevel) * 0.45),
                                    palette.accent.opacity(0.08)
                                ],
                                center: .center,
                                startRadius: 8,
                                endRadius: 36 + CGFloat(live.micLevel * 18)
                            )
                        )
                        .frame(width: 68, height: 68)
                    Image(systemName: live.isMuted ? "mic.slash.fill" : (live.isAssistantSpeaking ? "waveform" : "mic.fill"))
                        .font(.system(size: 22, weight: .semibold))
                        .foregroundStyle(palette.accent)
                }

                VStack(alignment: .leading, spacing: 6) {
                    Text(live.statusText)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                    if live.isScreenSharing || live.screenShareStatus.contains("权限") {
                        Text(live.screenShareStatus)
                            .font(.system(size: 11))
                            .foregroundStyle(live.screenShareStatus.contains("权限") ? Color.orange : palette.secondaryText)
                            .lineLimit(1)
                    }
                    HStack(spacing: 8) {
                        Button(live.isMuted ? "取消静音" : "静音麦克风") {
                            live.isMuted.toggle()
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)

                        Button(live.isScreenSharing ? "停止共享" : "共享屏幕") {
                            live.toggleScreenSharing()
                        }
                        .buttonStyle(.bordered)
                        .tint(live.isScreenSharing ? .green : nil)
                        .controlSize(.small)

                        Button("立即打断") {
                            live.interruptAssistant()
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .disabled(!live.isAssistantSpeaking)
                    }
                }
                Spacer()
                if live.isScreenSharing, let thumb = live.latestSharedScreenPreview {
                    Image(nsImage: thumb)
                        .resizable()
                        .aspectRatio(contentMode: .fill)
                        .frame(width: 96, height: 60)
                        .clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                        .overlay(RoundedRectangle(cornerRadius: 8, style: .continuous).stroke(Color.green.opacity(0.75), lineWidth: 1.2))
                }
            }
            .padding(14)
            .background(palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(palette.border, lineWidth: 0.8))

            // Live Transcript Stream
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 10) {
                    ForEach(live.turns) { t in
                        HStack {
                            if t.role == "user" { Spacer() }
                            VStack(alignment: t.role == "user" ? .trailing : .leading, spacing: 3) {
                                Text(t.role == "user" ? "我 · \(t.timestamp)" : "ONE AI · \(t.timestamp)")
                                    .font(.system(size: 10.5))
                                    .foregroundStyle(palette.secondaryText)
                                Text(t.text)
                                    .font(.system(size: 13))
                                    .foregroundStyle(t.role == "user" ? palette.inkButtonText : palette.primaryText)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 8)
                                    .background(t.role == "user" ? palette.inkButton : palette.surfaceElevated, in: RoundedRectangle(cornerRadius: 12))
                            }
                            if t.role != "user" { Spacer() }
                        }
                    }
                    if !live.liveDraft.isEmpty {
                        Text(live.liveDraft)
                            .font(.system(size: 13))
                            .foregroundStyle(palette.secondaryText)
                            .padding(10)
                            .background(palette.surface, in: RoundedRectangle(cornerRadius: 10))
                    }
                }
                .padding(8)
            }
            .frame(maxHeight: .infinity)
            .background(palette.surface.opacity(0.45), in: RoundedRectangle(cornerRadius: 12))

            // Quick Text Input Inside Voice Session
            HStack(spacing: 8) {
                TextField("也可以在通话中补充文字指令…", text: $live.fallbackTextInput)
                    .textFieldStyle(.roundedBorder)
                    .onSubmit { live.sendTextFallback() }
                Button("发送") { live.sendTextFallback() }
                    .buttonStyle(.borderedProminent)
            }
        }
        .padding(20)
        .frame(width: 640, height: 520)
        .background(palette.canvas)
    }
}

// MARK: - Studio Observability (Traces, Runtime Health, Token Refinery, Memory Graph, MCP CRUD)

struct AIHubTraceRecord: Identifiable {
    let id: String
    let mode: String
    let model: String
    let status: String
    let durationMs: Int
    let promptPreview: String
    let createdAt: String
}

struct AIHubMemoryGraphNode: Identifiable {
    let id: String
    let label: String
    let category: String
    let weight: Int
}

@MainActor
final class AIHubObservabilityStore: ObservableObject {
    static let shared = AIHubObservabilityStore()

    @Published var traces: [AIHubTraceRecord] = []
    @Published var runtimeSummary: String = "点击刷新检测云端与本机引擎"
    @Published var runtimeBrowserPool: String = "—"
    @Published var runtimeP50Ms: Int = 0
    @Published var runtimeP95Ms: Int = 0
    @Published var refineryStatus: String = "未拉取"
    @Published var societySummary: String = "未拉取"
    @Published var memoryGraphNodes: [AIHubMemoryGraphNode] = []
    @Published var toolSearchQuery: String = ""
    @Published var newMcpName: String = ""
    @Published var newMcpUrl: String = ""
    @Published var actionNotice: String = ""

    private init() {}

    private func authReq(_ path: String, method: String = "GET") -> URLRequest? {
        let hub = EarthOneAIHubStore.shared
        guard let url = URL(string: "\(hub.baseURL)\(path)") else { return nil }
        var req = URLRequest(url: url)
        req.httpMethod = method
        req.timeoutInterval = 20
        req.setValue(hub.baseURL, forHTTPHeaderField: "Origin")
        req.setValue(hub.persistentProfileKey, forHTTPHeaderField: "X-One-Profile-Key")
        if !hub.authToken.isEmpty {
            req.setValue("Bearer \(hub.authToken)", forHTTPHeaderField: "Authorization")
        }
        return req
    }

    func fetchTraces() async {
        guard let req = authReq("/api/ai/traces?limit=25") else { return }
        if let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (json["traces"] as? [[String: Any]]) ?? (json["items"] as? [[String: Any]]) {
            traces = list.compactMap { t in
                let id = (t["traceId"] as? String) ?? (t["id"] as? String) ?? UUID().uuidString
                return AIHubTraceRecord(
                    id: id,
                    mode: (t["mode"] as? String) ?? "auto",
                    model: (t["model"] as? String) ?? (t["provider"] as? String) ?? "one-ai",
                    status: (t["status"] as? String) ?? "ok",
                    durationMs: (t["durationMs"] as? Int) ?? (t["latencyMs"] as? Int) ?? 0,
                    promptPreview: (t["promptPreview"] as? String) ?? (t["prompt"] as? String) ?? id,
                    createdAt: (t["createdAt"] as? String) ?? ""
                )
            }
        }
    }

    func fetchRuntimeHealth() async {
        guard let req = authReq("/api/ai/runtime/health") else { return }
        if let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let status = (json["status"] as? String) ?? ((json["ok"] as? Bool) == true ? "healthy" : "degraded")
            runtimeSummary = "云端运行时状态：\(status.uppercased())"
            if let bp = json["browserPool"] as? [String: Any] {
                let active = (bp["active"] as? Int) ?? 0
                let maxP = (bp["max"] as? Int) ?? 0
                runtimeBrowserPool = "\(active)/\(maxP)"
            }
            if let cmd = json["commandRunner"] as? [String: Any] {
                runtimeP50Ms = (cmd["p50Ms"] as? Int) ?? 0
                runtimeP95Ms = (cmd["p95Ms"] as? Int) ?? 0
            }
        }
    }

    func fetchRefineryAndGraph() async {
        if let req = authReq("/api/ai/refinery/overview"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let activeLane = (json["activeLane"] as? String) ?? (json["mode"] as? String) ?? "standard"
            let dnaCount = (json["dnaCount"] as? Int) ?? ((json["dna"] as? [[String: Any]])?.count ?? 0)
            refineryStatus = "通道：\(activeLane) · DNA 模板：\(dnaCount) 组"
        }
        if let req = authReq("/api/ai/society/status"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let citizens = (json["citizens"] as? [[String: Any]])?.count ?? (json["activeCount"] as? Int) ?? 0
            let truce = (json["truceActive"] as? Bool) == true ? "休战中" : "活跃协作"
            societySummary = "智核公民：\(citizens) 位 · 状态：\(truce)"
        }
        if let req = authReq("/api/ai/memory/graph"),
           let (data, _) = try? await URLSession.shared.data(for: req),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let nodes = json["nodes"] as? [[String: Any]] {
            memoryGraphNodes = nodes.prefix(16).compactMap { n in
                guard let label = (n["label"] as? String) ?? (n["title"] as? String) else { return nil }
                return AIHubMemoryGraphNode(
                    id: (n["id"] as? String) ?? UUID().uuidString,
                    label: label,
                    category: (n["category"] as? String) ?? "memory",
                    weight: (n["weight"] as? Int) ?? 5
                )
            }
        }
    }

    func toggleSkill(_ skill: SovereignSkillItem) async {
        guard let encoded = skill.id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              var req = authReq("/api/sovereign-ai/skills/\(encoded)", method: "PATCH") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["enabled": !skill.enabled])
        _ = try? await URLSession.shared.data(for: req)
        await EarthOneAIHubStore.shared.fetchSovereignSkillsAndMcp()
    }

    func deleteSkill(_ skillId: String) async {
        guard let encoded = skillId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let req = authReq("/api/sovereign-ai/skills/\(encoded)", method: "DELETE") else { return }
        _ = try? await URLSession.shared.data(for: req)
        await EarthOneAIHubStore.shared.fetchSovereignSkillsAndMcp()
    }

    func addMcpServer() async {
        let name = newMcpName.trimmingCharacters(in: .whitespacesAndNewlines)
        let endpoint = newMcpUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty, !endpoint.isEmpty,
              var req = authReq("/api/sovereign-ai/mcp", method: "POST") else { return }
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.httpBody = try? JSONSerialization.data(withJSONObject: ["name": name, "url": endpoint, "transport": "http"])
        if let (_, resp) = try? await URLSession.shared.data(for: req),
           let http = resp as? HTTPURLResponse, (200...299).contains(http.statusCode) {
            newMcpName = ""
            newMcpUrl = ""
            actionNotice = "已添加 MCP 节点：\(name)"
            await EarthOneAIHubStore.shared.fetchSovereignSkillsAndMcp()
        } else {
            actionNotice = "添加 MCP 节点失败（请先登录或检查地址）"
        }
    }

    func discoverMcpServer(_ mcpId: String) async {
        guard let encoded = mcpId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let req = authReq("/api/sovereign-ai/mcp/\(encoded)/discover", method: "POST") else { return }
        _ = try? await URLSession.shared.data(for: req)
        actionNotice = "已触发 MCP 工具发现"
        await EarthOneAIHubStore.shared.fetchSovereignSkillsAndMcp()
    }

    func deleteMcpServer(_ mcpId: String) async {
        guard let encoded = mcpId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let req = authReq("/api/sovereign-ai/mcp/\(encoded)", method: "DELETE") else { return }
        _ = try? await URLSession.shared.data(for: req)
        await EarthOneAIHubStore.shared.fetchSovereignSkillsAndMcp()
    }

    func clearAllMemories() async {
        guard let req = authReq("/api/ai/memory", method: "DELETE") else { return }
        _ = try? await URLSession.shared.data(for: req)
        EarthOneAIHubStore.shared.memories = []
        actionNotice = "已清空长期记忆"
    }
}

struct AIHubObservabilityTabView: View {
    @ObservedObject var obs = AIHubObservabilityStore.shared
    @ObservedObject var freeRouter = EarthOneDirectFreeAIRouter.shared
    @ObservedObject var ollama = EarthOneOllamaClient.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // 5-Engine Real-Time Connectivity Prober + Local Ollama
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Label("5 引擎连通性实时探针（云端 + Ollama + 3 级免 Key 直连）", systemImage: "antenna.radiowaves.left.and.right")
                        .font(.system(size: 13, weight: .semibold))
                    Spacer()
                    Button(freeRouter.isProbing ? "探测中…" : "立即探测") {
                        Task {
                            _ = await freeRouter.probeAllEngines(cloudBaseURL: EarthOneAIHubStore.shared.baseURL, authToken: EarthOneAIHubStore.shared.authToken)
                            await obs.fetchRuntimeHealth()
                            await obs.fetchTraces()
                            await obs.fetchRefineryAndGraph()
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .controlSize(.small)
                    .disabled(freeRouter.isProbing)
                }

                Text(freeRouter.activeEngineSummary)
                    .font(.system(size: 11.5))
                    .foregroundStyle(.secondary)

                ForEach(freeRouter.probeResults) { r in
                    HStack(spacing: 8) {
                        Circle().fill(r.isReachable ? Color.green : Color.orange).frame(width: 7, height: 7)
                        Text(r.name).font(.system(size: 12, weight: .medium))
                        Text(r.tier).font(.system(size: 10)).foregroundStyle(.secondary)
                        Spacer()
                        Text("\(r.latencyMs)ms · \(r.detail)")
                            .font(.system(size: 11, design: .monospaced))
                            .foregroundStyle(.secondary)
                    }
                    .padding(7)
                    .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
                }

                HStack(spacing: 10) {
                    Toggle("优先使用本机 Ollama 离线模型", isOn: $ollama.preferLocalOllama)
                        .font(.system(size: 12))
                    Spacer()
                    Text(ollama.isAvailable ? "Ollama 在线 (\(ollama.selectedModel))" : "Ollama 未启动")
                        .font(.system(size: 11))
                        .foregroundStyle(ollama.isAvailable ? .green : .secondary)
                }
            }

            Divider()

            // Cloud Runtime Health + Token Refinery & Cognitive Memory Graph
            VStack(alignment: .leading, spacing: 6) {
                Text("云端运行时 · Token Refinery · 记忆星图").font(.system(size: 13, weight: .semibold))
                Text("\(obs.runtimeSummary) · 浏览器池 \(obs.runtimeBrowserPool) · P50 \(obs.runtimeP50Ms)ms / P95 \(obs.runtimeP95Ms)ms")
                    .font(.system(size: 11.5)).foregroundStyle(.secondary)
                Text("Refinery：\(obs.refineryStatus) | 智核社会：\(obs.societySummary)")
                    .font(.system(size: 11.5)).foregroundStyle(.secondary)

                if !obs.memoryGraphNodes.isEmpty {
                    Canvas { ctx, size in
                        let center = CGPoint(x: size.width / 2, y: size.height / 2)
                        let radius = min(size.width, size.height) * 0.36
                        let nodes = obs.memoryGraphNodes
                        for (i, node) in nodes.enumerated() {
                            let angle = (Double(i) / Double(max(1, nodes.count))) * Double.pi * 2.0
                            let pt = CGPoint(x: center.x + CGFloat(cos(angle)) * radius, y: center.y + CGFloat(sin(angle)) * radius)
                            var p = Path(); p.move(to: center); p.addLine(to: pt)
                            ctx.stroke(p, with: .color(Color.blue.opacity(0.28)), lineWidth: 1)
                            ctx.fill(Path(ellipseIn: CGRect(x: pt.x - 5, y: pt.y - 5, width: 10, height: 10)), with: .color(.blue))
                            ctx.draw(Text(String(node.label.prefix(10))).font(.system(size: 10)), at: CGPoint(x: pt.x, y: pt.y + 13))
                        }
                        ctx.fill(Path(ellipseIn: CGRect(x: center.x - 7, y: center.y - 7, width: 14, height: 14)), with: .color(.primary))
                    }
                    .frame(height: 150)
                    .background(Color.secondary.opacity(0.05), in: RoundedRectangle(cornerRadius: 10))
                }
            }

            Divider()

            // Execution Traces
            VStack(alignment: .leading, spacing: 6) {
                Text("最近执行轨迹（Execution Traces）").font(.system(size: 13, weight: .semibold))
                if obs.traces.isEmpty {
                    Text("暂无云端轨迹记录（点上方「立即探测」同步）。").font(.system(size: 11.5)).foregroundStyle(.secondary)
                } else {
                    ForEach(obs.traces.prefix(12)) { t in
                        HStack(spacing: 8) {
                            Text(t.mode.uppercased())
                                .font(.system(size: 9.5, weight: .bold, design: .monospaced))
                                .padding(.horizontal, 6).padding(.vertical, 2)
                                .background(Color.secondary.opacity(0.14), in: Capsule())
                            Text(t.promptPreview).font(.system(size: 11.5)).lineLimit(1)
                            Spacer()
                            Text("\(t.model) · \(t.durationMs)ms")
                                .font(.system(size: 10.5, design: .monospaced))
                                .foregroundStyle(.secondary)
                        }
                        .padding(6)
                        .background(Color.secondary.opacity(0.05), in: RoundedRectangle(cornerRadius: 7))
                    }
                }
            }
        }
    }
}
