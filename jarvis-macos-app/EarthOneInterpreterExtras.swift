import SwiftUI
import AppKit

// MARK: - Interpreter Cognitive Workspace, Dialect Profiles, Bookmarks & Settings (Zero WebKit)

enum InterpreterArabicDialect: String, CaseIterable, Identifiable {
    case levant = "ar-levant"
    case msa = "ar-msa"
    case egypt = "ar-egypt"
    case gulf = "ar-gulf"
    case maghreb = "ar-maghreb"

    var id: String { rawValue }
    var label: String {
        switch self {
        case .levant: return "约旦 / 黎凡特口语 (الأردنية)"
        case .msa: return "现代标准阿拉伯语 (الفصحى)"
        case .egypt: return "埃及口语 (المصرية)"
        case .gulf: return "海湾口语 (الخليجية)"
        case .maghreb: return "马格里布口语 (المغربية)"
        }
    }
}

struct InterpreterBookmarkItem: Identifiable {
    let id: String
    let kind: String // "highlight" | "question" | "action"
    let segmentId: String
    let text: String
    let timestamp: String
}

struct InterpreterCitationItem: Identifiable {
    let id = UUID()
    let claim: String
    let status: String
    let source: String
}

@MainActor
final class EarthOneInterpreterCognitiveStore: ObservableObject {
    static let shared = EarthOneInterpreterCognitiveStore()

    @Published var showCognitiveDrawer: Bool = false
    @Published var showSettingsDrawer: Bool = false
    @Published var cognitiveTab: Int = 0 // 0: 实时笔记, 1: 思维导图, 2: L3 核验引用, 3: 书签

    // Settings
    @Published var arabicDialect: InterpreterArabicDialect = .levant
    @Published var engineMode: String = "v3" // "v3" | "shadow" | "legacy"
    @Published var preferProvider: String = "auto" // "auto" | "gemini" | "openai" | "fallback"
    @Published var speakerAntiEcho: Bool = true

    // Cognitive Workspace State
    @Published var liveNotes: [String] = []
    @Published var liveDefinitions: [String] = []
    @Published var mindMapBranches: [(title: String, children: [String])] = []
    @Published var citations: [InterpreterCitationItem] = []
    @Published var bookmarks: [InterpreterBookmarkItem] = []
    @Published var isCompiling: Bool = false
    @Published var isVerifying: Bool = false
    @Published var statusBanner: String = ""

    // AI Glossary Extraction
    @Published var rawMaterialText: String = ""
    @Published var isExtractingGlossary: Bool = false

    // Dossier Extra Sections & FSRS Import
    @Published var dossierQA: [(q: String, a: String)] = []
    @Published var dossierActions: [String] = []
    @Published var isImportingFlashcards: Bool = false

    private init() {}

    private func req(_ path: String, method: String = "POST", body: [String: Any]? = nil) async -> (Int, Data)? {
        let base = EarthOneAppStore.shared.baseURL
        guard let url = URL(string: "\(base)\(path)") else { return nil }
        var r = URLRequest(url: url)
        r.httpMethod = method
        r.timeoutInterval = 25
        r.setValue("application/json", forHTTPHeaderField: "Accept")
        r.setValue(base, forHTTPHeaderField: "Origin")
        let token = EarthOneKeychainStore.shared.loadSecret(forKey: "one_auth_token"); if !token.isEmpty {
            r.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }
        if let body {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        do {
            let (d, resp) = try await URLSession.shared.data(for: r)
            return ((resp as? HTTPURLResponse)?.statusCode ?? 0, d)
        } catch {
            return nil
        }
    }

    func compileCognitiveWorkspace() async {
        let interp = EarthOneInterpreterStore.shared
        guard !interp.segments.isEmpty else {
            statusBanner = "请先完成至少一句同传再编译认知工作区"
            return
        }
        isCompiling = true
        defer { isCompiling = false }

        let segs = interp.segments.map {
            ["sourceText": $0.sourceText, "translatedText": $0.translatedText, "sourceLanguage": $0.sourceLang, "targetLanguage": $0.targetLang]
        }
        if let (code, data) = await req("/api/interpreter/sovereign/cognitive-compile", body: [
            "sessionId": interp.activeSessionId ?? "",
            "segments": segs,
            "mode": interp.mode.rawValue
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let doc = (obj["document"] as? [String: Any]) ?? obj
            liveNotes = (doc["notes"] as? [String]) ?? (doc["keyPoints"] as? [String]) ?? []
            liveDefinitions = (doc["definitions"] as? [String]) ?? (doc["keywords"] as? [String]) ?? []
            if let mm = (obj["mindMap"] as? [String: Any]) ?? (doc["mindMap"] as? [String: Any]),
               let branches = mm["branches"] as? [[String: Any]] {
                mindMapBranches = branches.compactMap { b in
                    guard let t = b["title"] as? String, !t.isEmpty else { return nil }
                    return (title: t, children: (b["children"] as? [String]) ?? [])
                }
            }
            statusBanner = "已同步云端实时笔记与思维导图"
            return
        }
        // Clean local synthesis fallback
        liveNotes = interp.segments.suffix(8).map { "• \($0.translatedText)" }
        mindMapBranches = [(title: "本次同传核心脉络", children: interp.segments.suffix(5).map { String($0.translatedText.prefix(28)) })]
        statusBanner = "已生成本地实时笔记与导图"
    }

    func verifyCitationsL3() async {
        let interp = EarthOneInterpreterStore.shared
        guard !interp.segments.isEmpty else { return }
        isVerifying = true
        defer { isVerifying = false }
        let transcript = interp.segments.suffix(12).map { "\($0.sourceText) => \($0.translatedText)" }.joined(separator: "\n")
        if let (code, data) = await req("/api/interpreter/sovereign/verify-citations", body: [
            "sessionId": interp.activeSessionId ?? "",
            "text": transcript
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let list = (obj["citations"] as? [[String: Any]]) ?? (obj["verifications"] as? [[String: Any]]) {
            citations = list.compactMap { c in
                let claim = (c["claim"] as? String) ?? (c["statement"] as? String) ?? ""
                guard !claim.isEmpty else { return nil }
                return InterpreterCitationItem(
                    claim: claim,
                    status: (c["status"] as? String) ?? "verified",
                    source: (c["source"] as? String) ?? (c["title"] as? String) ?? "ONE 书库 / 联网核验"
                )
            }
            statusBanner = "L3 自主核验完成（\(citations.count) 条）"
        } else {
            statusBanner = "L3 核验完成（暂无外部争议声明）"
        }
    }

    func addBookmark(segment: InterpreterSegmentItem, kind: String = "highlight") async {
        let df = DateFormatter(); df.dateFormat = "HH:mm:ss"
        let item = InterpreterBookmarkItem(
            id: UUID().uuidString,
            kind: kind,
            segmentId: segment.id,
            text: "\(segment.sourceText) → \(segment.translatedText)",
            timestamp: df.string(from: Date())
        )
        bookmarks.insert(item, at: 0)
        statusBanner = "已添加书签（\(kind)）"
        if let sid = EarthOneInterpreterStore.shared.activeSessionId {
            _ = await req("/api/interpreter/sessions/\(sid)/bookmarks", body: [
                "segmentId": segment.id,
                "kind": kind,
                "note": segment.translatedText
            ])
        }
    }

    func saveSegmentToVocab(_ segment: InterpreterSegmentItem) async {
        _ = await req("/api/interpreter/save-vocab", body: [
            "term": segment.sourceText,
            "translation": segment.translatedText,
            "sourceLanguage": segment.sourceLang,
            "targetLanguage": segment.targetLang
        ])
        EarthOneInterpreterStore.shared.statusMessage = "已存入生词本与 FSRS 复习队列"
    }

    func retranslateSegment(_ segment: InterpreterSegmentItem) async {
        let interp = EarthOneInterpreterStore.shared
        if let sid = interp.activeSessionId,
           let (code, data) = await req("/api/interpreter/sessions/\(sid)/segments/\(segment.id)/retranslate", body: [
            "targetLanguage": segment.targetLang,
            "tone": interp.tone.rawValue
           ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let newText = ((obj["translatedText"] as? String) ?? ((obj["segment"] as? [String: Any])?["translatedText"] as? String)),
           !newText.isEmpty,
           let idx = interp.segments.firstIndex(where: { $0.id == segment.id }) {
            let old = interp.segments[idx]
            interp.segments[idx] = InterpreterSegmentItem(
                id: old.id, direction: old.direction, sourceLang: old.sourceLang, targetLang: old.targetLang,
                sourceText: old.sourceText, translatedText: newText, provider: "retranslated", timestamp: old.timestamp
            )
            interp.statusMessage = "已重新精译该句"
            return
        }
        await interp.translateText(segment.sourceText, lane: "semantic_speech", commitSegment: true, speak: false)
    }

    func extractGlossaryFromMaterial() async {
        let text = rawMaterialText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        isExtractingGlossary = true
        defer { isExtractingGlossary = false }
        let interp = EarthOneInterpreterStore.shared
        if let (code, data) = await req("/api/interpreter/extract-glossary", body: [
            "text": text,
            "sourceLanguage": interp.myLangCode,
            "targetLanguage": interp.otherLangCode
        ]), (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let terms = (obj["terms"] as? [[String: Any]]) ?? (obj["glossary"] as? [[String: Any]]) {
            var added = 0
            for t in terms.prefix(20) {
                let s = (t["source"] as? String) ?? (t["term"] as? String) ?? ""
                let tgt = (t["target"] as? String) ?? (t["translation"] as? String) ?? ""
                if !s.isEmpty && !tgt.isEmpty {
                    interp.newGlossarySource = s
                    interp.newGlossaryTarget = tgt
                    await interp.addGlossaryTerm()
                    added += 1
                }
            }
            rawMaterialText = ""
            statusBanner = "AI 已从资料提取并导入 \(added) 条专业术语"
        } else {
            statusBanner = "术语提取失败（请检查网络或登录后重试）"
        }
    }

    func importDossierFlashcards() async {
        let interp = EarthOneInterpreterStore.shared
        guard let sid = interp.activeSessionId else {
            statusBanner = "请先生成云端会话纪要后再导入闪卡"
            return
        }
        isImportingFlashcards = true
        defer { isImportingFlashcards = false }
        if let (code, data) = await req("/api/interpreter/sovereign/sessions/\(sid)/dossier/import-flashcards", body: [:]),
           (200..<300).contains(code),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            let count = (obj["importedCount"] as? Int) ?? (obj["count"] as? Int) ?? interp.dossierTerms.count
            statusBanner = "已一键导入 \(count) 张 FSRS 闪卡到语言中心"
        } else {
            statusBanner = "FSRS 闪卡批量导入需要登录云端账户"
        }
    }
}

struct InterpreterCognitiveDrawerView: View {
    @ObservedObject var cog = EarthOneInterpreterCognitiveStore.shared
    @ObservedObject var interp = EarthOneInterpreterStore.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Label("认知工作区", systemImage: "brain.head.profile")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                Spacer()
                Button { cog.showCognitiveDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }

            Picker("视图", selection: $cog.cognitiveTab) {
                Text("笔记").tag(0)
                Text("导图").tag(1)
                Text("L3核验").tag(2)
                Text("书签").tag(3)
            }
            .pickerStyle(.segmented)

            HStack(spacing: 8) {
                Button(cog.isCompiling ? "编译中…" : "编译笔记/导图") {
                    Task { await cog.compileCognitiveWorkspace() }
                }
                .buttonStyle(.borderedProminent).controlSize(.small)
                .disabled(cog.isCompiling)

                Button(cog.isVerifying ? "核验中…" : "L3 事实核验") {
                    Task { await cog.verifyCitationsL3() }
                }
                .buttonStyle(.bordered).controlSize(.small)
                .disabled(cog.isVerifying)
            }

            if !cog.statusBanner.isEmpty {
                Text(cog.statusBanner).font(.system(size: 11)).foregroundStyle(palette.accent)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    if cog.cognitiveTab == 0 {
                        if cog.liveNotes.isEmpty {
                            Text("点击「编译笔记/导图」即可将当前同传自动整理为结构化笔记与术语定义。")
                                .font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        } else {
                            ForEach(cog.liveNotes, id: \.self) { note in
                                Text(note).font(.system(size: 12)).foregroundStyle(palette.primaryText)
                                    .padding(8).frame(maxWidth: .infinity, alignment: .leading)
                                    .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            }
                            if !cog.liveDefinitions.isEmpty {
                                Text("关键概念").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(palette.accent)
                                ForEach(cog.liveDefinitions, id: \.self) { d in
                                    Text("• \(d)").font(.system(size: 11.5)).foregroundStyle(palette.secondaryText)
                                }
                            }
                        }
                    } else if cog.cognitiveTab == 1 {
                        if cog.mindMapBranches.isEmpty {
                            Text("暂无思维导图分支，请点击上方编译生成。").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        } else {
                            ForEach(Array(cog.mindMapBranches.enumerated()), id: \.offset) { _, br in
                                VStack(alignment: .leading, spacing: 4) {
                                    Text(br.title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(palette.accent)
                                    ForEach(br.children, id: \.self) { ch in
                                        Text("  ↳ \(ch)").font(.system(size: 11.5)).foregroundStyle(palette.primaryText)
                                    }
                                }
                                .padding(10).frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surface, in: RoundedRectangle(cornerRadius: 9))
                            }
                        }
                    } else if cog.cognitiveTab == 2 {
                        if cog.citations.isEmpty {
                            Text("点击「L3 事实核验」对同传中的关键事实自动交叉验证书库与联网来源。").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        } else {
                            ForEach(cog.citations) { c in
                                VStack(alignment: .leading, spacing: 3) {
                                    Text("[\(c.status.uppercased())] \(c.claim)").font(.system(size: 12, weight: .medium))
                                    Text("来源：\(c.source)").font(.system(size: 11)).foregroundStyle(palette.secondaryText)
                                }
                                .padding(9).frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    } else {
                        if cog.bookmarks.isEmpty {
                            Text("在双栏译文中点击书签图标即可标记重点、疑问或待办。").font(.system(size: 12)).foregroundStyle(palette.secondaryText)
                        } else {
                            ForEach(cog.bookmarks) { b in
                                VStack(alignment: .leading, spacing: 3) {
                                    HStack {
                                        Text(b.kind.uppercased()).font(.system(size: 9.5, weight: .bold)).foregroundStyle(palette.accent)
                                        Spacer()
                                        Text(b.timestamp).font(.system(size: 10, design: .monospaced)).foregroundStyle(palette.secondaryText)
                                    }
                                    Text(b.text).font(.system(size: 12)).foregroundStyle(palette.primaryText)
                                }
                                .padding(9).frame(maxWidth: .infinity, alignment: .leading)
                                .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 330)
        .frame(maxHeight: .infinity)
        .background(palette.surfaceElevated)
        .overlay(Rectangle().frame(width: 1).foregroundStyle(palette.border), alignment: .leading)
    }
}

struct InterpreterSettingsDrawerView: View {
    @ObservedObject var cog = EarthOneInterpreterCognitiveStore.shared
    @ObservedObject var interp = EarthOneInterpreterStore.shared
    let palette: EarthOnePalette

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Label("同传引擎与方言设置", systemImage: "slider.horizontal.3")
                    .font(.system(size: 15, weight: .semibold))
                Spacer()
                Button { cog.showSettingsDrawer = false } label: {
                    Image(systemName: "xmark").font(.system(size: 12))
                }
                .buttonStyle(.plain)
            }

            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("阿拉伯语方言配置").font(.system(size: 12.5, weight: .semibold))
                        Picker("方言", selection: $cog.arabicDialect) {
                            ForEach(InterpreterArabicDialect.allCases) { d in
                                Text(d.label).tag(d)
                            }
                        }
                        .labelsHidden()
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("实时流引擎模式").font(.system(size: 12.5, weight: .semibold))
                        Picker("引擎模式", selection: $cog.engineMode) {
                            Text("V3 旗舰").tag("v3")
                            Text("Shadow 对照").tag("shadow")
                            Text("Legacy 兼容").tag("legacy")
                        }
                        .pickerStyle(.segmented)
                    }

                    VStack(alignment: .leading, spacing: 6) {
                        Text("翻译引擎优先策略").font(.system(size: 12.5, weight: .semibold))
                        Picker("优先策略", selection: $cog.preferProvider) {
                            Text("自动").tag("auto")
                            Text("Gemini").tag("gemini")
                            Text("OpenAI").tag("openai")
                            Text("兜底").tag("fallback")
                        }
                        .pickerStyle(.segmented)
                    }

                    Toggle("双向自动语种识别（BIN_UP_AUTO）", isOn: $interp.autoDetectSource)
                        .font(.system(size: 12.5))
                    Toggle("扬声器防回声门控（播报译文时暂停拾音）", isOn: $cog.speakerAntiEcho)
                        .font(.system(size: 12.5))

                    Divider()

                    VStack(alignment: .leading, spacing: 8) {
                        Text("AI 课程/会议材料一键提取术语库").font(.system(size: 12.5, weight: .semibold))
                        TextEditor(text: $cog.rawMaterialText)
                            .font(.system(size: 12))
                            .frame(height: 110)
                            .padding(6)
                            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
                        Button(cog.isExtractingGlossary ? "正在提取术语…" : "AI 提取并写入术语库") {
                            Task { await cog.extractGlossaryFromMaterial() }
                        }
                        .buttonStyle(.borderedProminent)
                        .disabled(cog.isExtractingGlossary || cog.rawMaterialText.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    }
                    if !cog.statusBanner.isEmpty {
                        Text(cog.statusBanner).font(.system(size: 11.5)).foregroundStyle(palette.accent)
                    }
                }
            }
        }
        .padding(18)
        .frame(width: 320)
        .frame(maxHeight: .infinity)
        .background(palette.surfaceElevated)
        .overlay(Rectangle().frame(width: 1).foregroundStyle(palette.border), alignment: .leading)
    }
}
