import Foundation

// MARK: - JARVIS ULTIMATE Section 2: Rebuilt Unified Intent Understanding Engine
// Supports multi-turn persistent task context, anaphora/coreference resolution ("那个东西", "上次讨论的文件"),
// multi-goal decomposition, ZH/EN/AR mixed input, implicit constraints, user preference binding,
// priority, ambiguity scoring, and risk classification.

public enum TaskPriorityLevel: String, Codable, Sendable, Comparable {
    case low = "LOW"
    case normal = "NORMAL"
    case high = "HIGH"
    case critical = "CRITICAL"

    private var rank: Int {
        switch self {
        case .low: return 0
        case .normal: return 1
        case .high: return 2
        case .critical: return 3
        }
    }

    public static func < (lhs: TaskPriorityLevel, rhs: TaskPriorityLevel) -> Bool {
        lhs.rank < rhs.rank
    }
}

public enum IntentRiskLevel: String, Codable, Sendable {
    case safeReadOnly = "SAFE_READ_ONLY"
    case lowLocalAction = "LOW_LOCAL_ACTION"
    case mediumStateMutation = "MEDIUM_STATE_MUTATION"
    case highRequiresConfirmation = "HIGH_REQUIRES_CONFIRMATION"
}

public struct ResolvedCoreference: Codable, Sendable, Equatable {
    public let mention: String
    public let resolvedTarget: String
    public let source: String // "conversation_context" | "episodic_memory" | "project_memory" | "active_desktop"
    public let confidence: Double

    public init(mention: String, resolvedTarget: String, source: String, confidence: Double) {
        self.mention = mention
        self.resolvedTarget = resolvedTarget
        self.source = source
        self.confidence = confidence
    }
}

public struct DecomposedGoalClause: Codable, Sendable, Equatable {
    public let index: Int
    public let rawClause: String
    public let normalizedObjective: String
    public let actionKind: String
    public let requiresConfirmation: Bool

    public init(index: Int, rawClause: String, normalizedObjective: String, actionKind: String, requiresConfirmation: Bool) {
        self.index = index
        self.rawClause = rawClause
        self.normalizedObjective = normalizedObjective
        self.actionKind = actionKind
        self.requiresConfirmation = requiresConfirmation
    }
}

public struct ConversationTurnSnapshot: Codable, Sendable, Equatable {
    public let turnId: String
    public let timestamp: Date
    public let userScope: String
    public let rawUtterance: String
    public let referencedApp: String?
    public let referencedFile: String?
    public let referencedTopic: String?
    public let resolvedSummary: String

    public init(
        turnId: String = UUID().uuidString,
        timestamp: Date = Date(),
        userScope: String = "default",
        rawUtterance: String,
        referencedApp: String? = nil,
        referencedFile: String? = nil,
        referencedTopic: String? = nil,
        resolvedSummary: String = ""
    ) {
        self.turnId = turnId
        self.timestamp = timestamp
        self.userScope = userScope
        self.rawUtterance = rawUtterance
        self.referencedApp = referencedApp
        self.referencedFile = referencedFile
        self.referencedTopic = referencedTopic
        self.resolvedSummary = resolvedSummary
    }
}

public struct UnifiedIntentUnderstanding: Codable, Sendable {
    public let id: String
    public let rawUtterance: String
    public let resolvedUtterance: String
    public let detectedLanguages: [String]
    public let baseIntentCategory: String
    public let isSufficientlyComplete: Bool
    public let isColloquial: Bool
    public let isCorrection: Bool
    public let isContinuation: Bool
    public let coreferences: [ResolvedCoreference]
    public let subgoals: [DecomposedGoalClause]
    public let implicitConstraints: [String]
    public let appliedUserPreferences: [String]
    public let priority: TaskPriorityLevel
    public let ambiguityScore: Double // 0.0 = unambiguous, 1.0 = completely ambiguous
    public let ambiguityReasons: [String]
    public let riskLevel: IntentRiskLevel
    public let requiresUserConfirmation: Bool
    public let confirmationReason: String?
    public let userScope: String
    public let contextTurnCount: Int
    public let analyzedAt: Date

    public init(
        id: String = UUID().uuidString,
        rawUtterance: String,
        resolvedUtterance: String,
        detectedLanguages: [String],
        baseIntentCategory: String,
        isSufficientlyComplete: Bool,
        isColloquial: Bool,
        isCorrection: Bool,
        isContinuation: Bool,
        coreferences: [ResolvedCoreference],
        subgoals: [DecomposedGoalClause],
        implicitConstraints: [String],
        appliedUserPreferences: [String],
        priority: TaskPriorityLevel,
        ambiguityScore: Double,
        ambiguityReasons: [String],
        riskLevel: IntentRiskLevel,
        requiresUserConfirmation: Bool,
        confirmationReason: String?,
        userScope: String,
        contextTurnCount: Int,
        analyzedAt: Date = Date()
    ) {
        self.id = id
        self.rawUtterance = rawUtterance
        self.resolvedUtterance = resolvedUtterance
        self.detectedLanguages = detectedLanguages
        self.baseIntentCategory = baseIntentCategory
        self.isSufficientlyComplete = isSufficientlyComplete
        self.isColloquial = isColloquial
        self.isCorrection = isCorrection
        self.isContinuation = isContinuation
        self.coreferences = coreferences
        self.subgoals = subgoals
        self.implicitConstraints = implicitConstraints
        self.appliedUserPreferences = appliedUserPreferences
        self.priority = priority
        self.ambiguityScore = ambiguityScore
        self.ambiguityReasons = ambiguityReasons
        self.riskLevel = riskLevel
        self.requiresUserConfirmation = requiresUserConfirmation
        self.confirmationReason = confirmationReason
        self.userScope = userScope
        self.contextTurnCount = contextTurnCount
        self.analyzedAt = analyzedAt
    }
}

/// Persistent multi-turn task context + coreference & intent understanding engine.
/// Never starts from zero across turns; strictly isolates context per userScope (including 夫妻001 / 夫妻002).
public final class IntentUnderstandingEngine: @unchecked Sendable {
    public static let shared = IntentUnderstandingEngine()

    private let lock = NSLock()
    private var turnsByScope: [String: [ConversationTurnSnapshot]] = [:]
    private var lastAppByScope: [String: String] = [:]
    private var lastFileByScope: [String: String] = [:]
    private var lastTopicByScope: [String: String] = [:]
    private let maxTurnsPerScope = 40

    private init() {}

    /// Seeds or records a conversation context anchor explicitly (e.g., when a prior turn opened an app or discussed a file).
    public func recordContextAnchor(
        userScope: String = "default",
        utterance: String,
        app: String? = nil,
        file: String? = nil,
        topic: String? = nil,
        summary: String = ""
    ) {
        let scope = normalizedScope(userScope)
        lock.withLock {
            if let a = app, !a.isEmpty { lastAppByScope[scope] = a }
            if let f = file, !f.isEmpty { lastFileByScope[scope] = f }
            if let t = topic, !t.isEmpty { lastTopicByScope[scope] = t }
            var list = turnsByScope[scope] ?? []
            list.append(ConversationTurnSnapshot(
                userScope: scope,
                rawUtterance: utterance,
                referencedApp: app,
                referencedFile: file,
                referencedTopic: topic,
                resolvedSummary: summary
            ))
            if list.count > maxTurnsPerScope {
                list.removeFirst(list.count - maxTurnsPerScope)
            }
            turnsByScope[scope] = list
        }
    }

    public func clearContext(forScope userScope: String) {
        let scope = normalizedScope(userScope)
        lock.withLock {
            turnsByScope.removeValue(forKey: scope)
            lastAppByScope.removeValue(forKey: scope)
            lastFileByScope.removeValue(forKey: scope)
            lastTopicByScope.removeValue(forKey: scope)
        }
    }

    public func recentTurns(forScope userScope: String = "default", limit: Int = 8) -> [ConversationTurnSnapshot] {
        let scope = normalizedScope(userScope)
        return lock.withLock {
            Array((turnsByScope[scope] ?? []).suffix(limit))
        }
    }

    /// Deep multi-dimensional intent analysis with coreference resolution, multi-goal decomposition,
    /// implicit constraints, user preferences, priority, ambiguity & risk classification.
    public func understand(
        _ rawUtterance: String,
        userScope: String = "default",
        memoryService: MemoryService = MemoryService.shared,
        recordTurn: Bool = true
    ) -> UnifiedIntentUnderstanding {
        let trimmed = rawUtterance.trimmingCharacters(in: .whitespacesAndNewlines)
        let lower = trimmed.lowercased()
        let scope = normalizedScope(userScope)
        let baseParsed = IntentEngine.shared.parse(trimmed)

        // 1. Language detection (ZH / EN / AR / Mixed)
        let languages = detectLanguages(trimmed)

        // 2. Snapshot current scope context (strictly isolated — never crosses 夫妻001 <-> 夫妻002!)
        let (priorTurns, lastApp, lastFile, lastTopic): ([ConversationTurnSnapshot], String?, String?, String?) = lock.withLock {
            (turnsByScope[scope] ?? [], lastAppByScope[scope], lastFileByScope[scope], lastTopicByScope[scope])
        }

        // 3. Coreference resolution ("那个东西", "那个应用", "它", "that app", "上次讨论的文件", "the file we discussed", "الملف السابق")
        var corefs: [ResolvedCoreference] = []
        var resolvedText = trimmed
        var ambiguityReasons: [String] = []

        let appPronouns = ["那个东西", "那个软件", "那个应用", "刚才那个", "that app", "that thing", "the app", "التطبيق السابق", "ذلك التطبيق"]
        for mention in appPronouns where lower.contains(mention) {
            if let app = lastApp, !app.isEmpty {
                corefs.append(ResolvedCoreference(mention: mention, resolvedTarget: app, source: "conversation_context", confidence: 0.91))
                resolvedText = resolvedText.replacingOccurrences(of: mention, with: app, options: .caseInsensitive)
            } else if let memApp = memoryService.queryCognitive(query: "app", userScope: scope).first ?? memoryService.queryCognitive(query: "应用", userScope: scope).first {
                corefs.append(ResolvedCoreference(mention: mention, resolvedTarget: memApp.value, source: "episodic_memory", confidence: 0.72))
                resolvedText = resolvedText.replacingOccurrences(of: mention, with: memApp.value, options: .caseInsensitive)
            } else {
                ambiguityReasons.append("Unresolved demonstrative reference '\(mention)' with no prior app context")
            }
            break
        }

        let filePronouns = [
            "上次我们讨论的文件", "上次讨论的文件", "那个文件", "那个文档", "之前的文档",
            "the file we discussed", "last discussed file", "that document", "that file",
            "الملف الذي ناقشناه", "الملف السابق"
        ]
        for mention in filePronouns where lower.contains(mention) {
            if let file = lastFile, !file.isEmpty {
                corefs.append(ResolvedCoreference(mention: mention, resolvedTarget: file, source: "conversation_context", confidence: 0.93))
                resolvedText = resolvedText.replacingOccurrences(of: mention, with: file, options: .caseInsensitive)
            } else if let memFile = memoryService.queryCognitive(query: "file", userScope: scope).first ?? memoryService.queryCognitive(query: "文件", userScope: scope).first {
                corefs.append(ResolvedCoreference(mention: mention, resolvedTarget: memFile.value, source: "project_memory", confidence: 0.84))
                resolvedText = resolvedText.replacingOccurrences(of: mention, with: memFile.value, options: .caseInsensitive)
            } else {
                ambiguityReasons.append("Referenced prior file '\(mention)' not yet found in context or memory")
            }
            break
        }

        // 4. Detect explicit app/file mentions in this utterance to update context for future turns
        let newlyMentionedApp = extractExplicitApp(from: trimmed) ?? baseParsed.targetApp
        let newlyMentionedFile = extractExplicitFilename(from: trimmed)

        // 5. Colloquial, correction, and continuation detection
        let colloquialMarkers = ["弄一下", "搞一下", "帮我看看", "那个", "顺便", "sort of", "kinda", "just grab", "帮我整"]
        let isColloquial = colloquialMarkers.contains(where: { lower.contains($0) })
        let continuationPrefixes = ["还有", "顺便", "另外", "再帮我", "接着", "also ", "and also ", "plus ", "then ", "وأيضا", "ثم "]
        let isContinuation = continuationPrefixes.contains(where: { lower.hasPrefix($0) }) || (!priorTurns.isEmpty && !corefs.isEmpty)

        // 6. Multi-goal clause decomposition
        let subgoals = decomposeSubgoals(from: resolvedText)

        // 7. Implicit constraints & long-term user preferences
        var constraints: [String] = []
        if lower.contains("整理") || lower.contains("覆盖") || lower.contains("overwrite") || lower.contains("organize") || lower.contains("rewrite") {
            constraints.append("Confirm before overwriting or mutating existing user files")
        }
        if lower.contains("有没有更新") || lower.contains("compare") || lower.contains("diff") || lower.contains("是否更新") || lower.contains("updated") {
            constraints.append("Perform real version/mtime comparison before claiming whether updates exist")
        }
        if lower.contains("本地") || lower.contains("local") || lower.contains("隐私") || lower.contains("private") || scope == "夫妻001" || scope == "夫妻002" {
            constraints.append("Keep processing strictly local & isolated to scope '\(scope)'")
        }
        constraints.append("Enforce ONE_PAID_SERVICES_ALLOWED=false (zero paid APIs)")

        let prefItems = memoryService.queryCognitive(category: .personalContext, userScope: scope)
        var seenPref: Set<String> = []
        let appliedPrefs: [String] = prefItems.compactMap { item -> String? in
            let k = "\(item.key)=\(item.value)"
            guard !seenPref.contains(k) else { return nil }
            seenPref.insert(k)
            return k
        }.prefix(5).map { $0 }

        // 8. Priority classification
        let priority: TaskPriorityLevel
        if lower.contains("紧急") || lower.contains("立刻") || lower.contains("马上") || lower.contains("urgent") || lower.contains("immediately") || lower.contains("asap") || lower.contains("فورا") {
            priority = .critical
        } else if lower.contains("优先") || lower.contains("重要") || lower.contains("priority") || lower.contains("important") || lower.contains("مهم") {
            priority = .high
        } else if lower.contains("有空") || lower.contains("慢慢") || lower.contains("later") || lower.contains("background") || lower.contains("low priority") {
            priority = .low
        } else {
            priority = .normal
        }

        // 9. Risk classification & confirmation gating
        let (riskLevel, requiresConfirm, confirmReason) = classifyRisk(lower: lower, subgoals: subgoals)

        // 10. Ambiguity score calculation
        var ambiguity: Double = 0.0
        if !baseParsed.isSufficientlyComplete {
            ambiguity = max(ambiguity, 0.85)
            ambiguityReasons.append("Utterance appears incomplete or truncated")
        }
        if !ambiguityReasons.isEmpty && baseParsed.isSufficientlyComplete {
            ambiguity = min(1.0, Double(ambiguityReasons.count) * 0.35)
        }
        if trimmed.count < 6 && subgoals.isEmpty {
            ambiguity = max(ambiguity, 0.70)
        }

        // Persist updated turn anchor for subsequent multi-turn continuity
        if recordTurn && !trimmed.isEmpty {
            let effectiveApp = newlyMentionedApp ?? corefs.first(where: { $0.source == "conversation_context" || $0.source == "episodic_memory" })?.resolvedTarget ?? lastApp
            let effectiveFile = newlyMentionedFile ?? corefs.first(where: { $0.source == "project_memory" || $0.mention.contains("文件") || $0.mention.contains("file") })?.resolvedTarget ?? lastFile
            let effectiveTopic = String(resolvedText.prefix(80))
            recordContextAnchor(
                userScope: scope,
                utterance: trimmed,
                app: effectiveApp,
                file: effectiveFile,
                topic: effectiveTopic.isEmpty ? lastTopic : effectiveTopic,
                summary: "\(subgoals.count) subgoal(s), risk=\(riskLevel.rawValue)"
            )
        }

        let turnCount = lock.withLock { turnsByScope[scope]?.count ?? 0 }

        return UnifiedIntentUnderstanding(
            rawUtterance: trimmed,
            resolvedUtterance: resolvedText,
            detectedLanguages: languages,
            baseIntentCategory: baseParsed.category.rawValue,
            isSufficientlyComplete: baseParsed.isSufficientlyComplete,
            isColloquial: isColloquial,
            isCorrection: baseParsed.isCorrection,
            isContinuation: isContinuation,
            coreferences: corefs,
            subgoals: subgoals,
            implicitConstraints: constraints,
            appliedUserPreferences: appliedPrefs,
            priority: priority,
            ambiguityScore: (ambiguity * 100).rounded() / 100.0,
            ambiguityReasons: ambiguityReasons,
            riskLevel: riskLevel,
            requiresUserConfirmation: requiresConfirm,
            confirmationReason: confirmReason,
            userScope: scope,
            contextTurnCount: turnCount
        )
    }

    // MARK: - Helpers

    private func normalizedScope(_ raw: String) -> String {
        let s = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        return s.isEmpty ? "default" : s
    }

    private func detectLanguages(_ text: String) -> [String] {
        var langs: [String] = []
        var hasZH = false, hasAR = false, hasEN = false
        for scalar in text.unicodeScalars {
            let v = scalar.value
            if (0x4E00...0x9FFF).contains(v) { hasZH = true }
            else if (0x0600...0x06FF).contains(v) { hasAR = true }
            else if (0x0041...0x005A).contains(v) || (0x0061...0x007A).contains(v) { hasEN = true }
        }
        if hasZH { langs.append("zh") }
        if hasEN { langs.append("en") }
        if hasAR { langs.append("ar") }
        return langs.isEmpty ? ["unknown"] : langs
    }

    private func extractExplicitApp(from text: String) -> String? {
        let knownApps: [(String, String)] = [
            ("google chrome", "Google Chrome"), ("chrome", "Google Chrome"), ("谷歌浏览器", "Google Chrome"),
            ("safari", "Safari"), ("vs code", "Visual Studio Code"), ("vscode", "Visual Studio Code"),
            ("xcode", "Xcode"), ("finder", "Finder"), ("访达", "Finder"),
            ("terminal", "Terminal"), ("终端", "Terminal"), ("textedit", "TextEdit"), ("文本编辑", "TextEdit"),
            ("system settings", "System Settings"), ("系统设置", "System Settings"),
            ("earth one", "EARTH ONE"), ("music", "Music"), ("音乐", "Music"),
            ("notes", "Notes"), ("备忘录", "Notes"), ("calendar", "Calendar"), ("日历", "Calendar")
        ]
        let low = text.lowercased()
        for (needle, canonical) in knownApps where low.contains(needle) {
            return canonical
        }
        return nil
    }

    private func extractExplicitFilename(from text: String) -> String? {
        let pattern = #"[A-Za-z0-9_\-\u4e00-\u9fa5]+\.(md|txt|swift|ts|tsx|js|json|pdf|docx|csv|py|sh|yml|yaml)"#
        if let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive),
           let m = regex.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
           let r = Range(m.range, in: text) {
            return String(text[r])
        }
        return nil
    }

    private func decomposeSubgoals(from text: String) -> [DecomposedGoalClause] {
        // Split multi-goal compound instructions cleanly across ZH / EN / AR delimiters
        var normalized = text
        let separators = [
            "，然后", ", 然后", "然后", "，再", "，并", "并且", "，如果", "如果有就", "如果有则", "，看看", "看看",
            ", and then ", " and then ", ", then ", " then ", ", and ", "; ", "；", " ثم ", " وبعدها "
        ]
        for sep in separators {
            normalized = normalized.replacingOccurrences(of: sep, with: " ||| ", options: .caseInsensitive)
        }
        let rawParts = normalized
            .components(separatedBy: "|||")
            .map { $0.trimmingCharacters(in: CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn: "，,。."))) }
            .filter { $0.count >= 2 }

        let parts = rawParts.isEmpty ? [text] : rawParts
        return parts.enumerated().map { idx, clause in
            let l = clause.lowercased()
            let kind: String
            if l.contains("打开") || l.contains("open") || l.contains("launch") || l.contains("افتح") {
                kind = "open_or_activate"
            } else if l.contains("找到") || l.contains("查找") || l.contains("find") || l.contains("locate") || l.contains("搜索") || l.contains("search") || l.contains("ابحث") {
                kind = "locate_or_search"
            } else if l.contains("更新") || l.contains("对比") || l.contains("compare") || l.contains("diff") || l.contains("check") || l.contains("有没有") {
                kind = "inspect_and_compare"
            } else if l.contains("整理") || l.contains("总结") || l.contains("organize") || l.contains("summarize") || l.contains("refactor") || l.contains("لخص") {
                kind = "synthesize_or_organize"
            } else if l.contains("运行") || l.contains("测试") || l.contains("run") || l.contains("build") || l.contains("test") {
                kind = "execute_and_verify"
            } else {
                kind = "general_autonomous_step"
            }
            let needsConf = l.contains("删除") || l.contains("覆盖") || l.contains("overwrite") || l.contains("delete") || l.contains("发送") || l.contains("send") || l.contains("转账") || l.contains("支付") || l.contains("pay") || l.contains("整理")
            return DecomposedGoalClause(
                index: idx + 1,
                rawClause: clause,
                normalizedObjective: clause,
                actionKind: kind,
                requiresConfirmation: needsConf
            )
        }
    }

    private func classifyRisk(lower: String, subgoals: [DecomposedGoalClause]) -> (IntentRiskLevel, Bool, String?) {
        let highKeywords: [(String, String)] = [
            ("删除", "File/data deletion requires explicit user confirmation"),
            ("delete", "File/data deletion requires explicit user confirmation"),
            ("rm -rf", "Destructive shell deletion requires explicit user confirmation"),
            ("转账", "Financial transaction requires explicit user confirmation"),
            ("付款", "Financial transaction requires explicit user confirmation"),
            ("pay", "Financial transaction requires explicit user confirmation"),
            ("发送邮件", "External message dispatch requires explicit user confirmation"),
            ("send message", "External message dispatch requires explicit user confirmation"),
            ("send email", "External message dispatch requires explicit user confirmation"),
            ("发布生产", "Production deployment requires explicit user confirmation"),
            ("deploy to production", "Production deployment requires explicit user confirmation"),
            ("upload", "Uploading private data requires explicit user confirmation"),
            ("上传", "Uploading private data requires explicit user confirmation"),
            ("覆盖", "Overwriting existing file requires explicit user confirmation"),
            ("overwrite", "Overwriting existing file requires explicit user confirmation")
        ]
        for (kw, reason) in highKeywords where lower.contains(kw) {
            return (.highRequiresConfirmation, true, reason)
        }
        if lower.contains("整理") || lower.contains("organize") || lower.contains("modify") || lower.contains("修改") {
            return (.mediumStateMutation, true, "Organizing/mutating user files requires confirmation before overwriting")
        }
        if subgoals.contains(where: { $0.actionKind == "open_or_activate" || $0.actionKind == "execute_and_verify" }) {
            return (.lowLocalAction, false, nil)
        }
        return (.safeReadOnly, false, nil)
    }
}
