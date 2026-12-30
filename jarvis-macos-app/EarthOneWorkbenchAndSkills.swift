import Foundation
import SwiftUI
import AppKit

// MARK: - Sovereign Artifact Workbench, Personal Skills & MCP Models

struct AIHubArtifactItem: Identifiable, Hashable {
    let id: String
    let title: String
    let language: String // "html" | "swift" | "python" | "typescript" | "markdown" | "code"
    var content: String
    let version: Int
    let createdAt: String

    var fileExtension: String {
        switch language.lowercased() {
        case "html", "htm": return "html"
        case "swift": return "swift"
        case "python", "py": return "py"
        case "typescript", "ts", "tsx": return "ts"
        case "javascript", "js", "jsx": return "js"
        case "json": return "json"
        case "css": return "css"
        case "bash", "sh", "zsh": return "sh"
        case "svg": return "svg"
        case "markdown", "md": return "md"
        default: return "txt"
        }
    }

    var isWebPreviewable: Bool {
        let l = language.lowercased()
        return l == "html" || l == "htm" || l == "svg"
    }
}

struct SovereignSkillItem: Identifiable, Hashable {
    let id: String
    let slug: String
    let name: String
    let description: String
    let systemDirective: String
    var enabled: Bool
    let isBuiltin: Bool
}

struct SovereignMcpServerItem: Identifiable, Hashable {
    let id: String
    let name: String
    let url: String
    var enabled: Bool
    let toolCount: Int
}

struct AIHubSlashSuggestion: Identifiable, Hashable {
    let id: String
    let command: String
    let title: String
    let subtitle: String
    let icon: String
}

enum AIHubArtifactExtractor {
    /// Extracts fenced code blocks (HTML, Swift, Python, TS, SVG, etc.) from assistant Markdown replies.
    static func extract(from text: String, existingCount: Int) -> [AIHubArtifactItem] {
        let pattern = "```([a-zA-Z0-9_+-]*)\\n([\\s\\S]*?)```"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: []) else { return [] }
        let ns = text as NSString
        let matches = regex.matches(in: text, options: [], range: NSRange(location: 0, length: ns.length))
        guard !matches.isEmpty else { return [] }

        let df = DateFormatter()
        df.dateFormat = "HH:mm"
        let now = df.string(from: Date())

        var items: [AIHubArtifactItem] = []
        for (idx, m) in matches.enumerated() {
            let langRaw = m.numberOfRanges > 1 ? ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines) : ""
            let body = m.numberOfRanges > 2 ? ns.substring(with: m.range(at: 2)).trimmingCharacters(in: .whitespacesAndNewlines) : ""
            guard body.count >= 45 else { continue }
            let lang = langRaw.isEmpty ? "code" : langRaw.lowercased()
            let title: String = {
                switch lang {
                case "html", "htm": return "交互网页作品"
                case "svg": return "矢量图形作品"
                case "swift": return "Swift 代码模块"
                case "python", "py": return "Python 脚本"
                case "tsx", "jsx", "typescript", "ts", "javascript", "js": return "前端组件代码"
                case "json": return "结构化数据"
                default: return "代码作品 (\(lang.uppercased()))"
                }
            }()
            items.append(AIHubArtifactItem(
                id: UUID().uuidString,
                title: title,
                language: lang,
                content: body,
                version: existingCount + idx + 1,
                createdAt: now
            ))
        }
        return items
    }
}

// MARK: - Native Interactive Canvas & Code Interpreter Workbench (ChatGPT Canvas + Claude Artifacts Benchmark, Zero WebKit)

struct EarthOneArtifactWorkbenchDrawer: View {
    @ObservedObject var hub: EarthOneAIHubStore
    @ObservedObject private var codeRunner = EarthOneCodeInterpreter.shared
    let palette: EarthOnePalette

    var activeArtifact: AIHubArtifactItem? {
        if let aid = hub.selectedArtifactId, let found = hub.artifacts.first(where: { $0.id == aid }) {
            return found
        }
        return hub.artifacts.last
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Image(systemName: "rectangle.stack.fill")
                    .font(.system(size: 13))
                    .foregroundStyle(palette.primaryText)
                Text("互动作品画布")
                    .font(.system(size: 13.5, weight: .semibold))
                    .foregroundStyle(palette.primaryText)
                if !hub.artifacts.isEmpty {
                    Text("\(hub.artifacts.count)")
                        .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .background(palette.surfaceElevated, in: Capsule())
                        .foregroundStyle(palette.secondaryText)
                }
                Spacer()
                if activeArtifact != nil {
                    Button {
                        hub.workbenchEditMode.toggle()
                    } label: {
                        Label(hub.workbenchEditMode ? "阅读高亮" : "直接编辑", systemImage: hub.workbenchEditMode ? "eye" : "pencil")
                            .font(.system(size: 11, weight: .medium))
                            .padding(.horizontal, 8).padding(.vertical, 4)
                            .background(hub.workbenchEditMode ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                            .foregroundStyle(hub.workbenchEditMode ? palette.inkButtonText : palette.primaryText)
                    }
                    .buttonStyle(.plain)
                }
                Button {
                    withAnimation(.easeInOut(duration: 0.2)) { hub.showWorkbenchDrawer = false }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(palette.secondaryText)
                        .padding(6)
                }
                .buttonStyle(.plain)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 11)

            Divider().overlay(palette.border.opacity(0.6))

            if hub.artifacts.isEmpty {
                VStack(spacing: 10) {
                    Spacer()
                    Image(systemName: "sparkles.rectangle.stack")
                        .font(.system(size: 28))
                        .foregroundStyle(palette.secondaryText.opacity(0.6))
                    Text("互动作品画布待命")
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                    Text("让 AI 写网页、Python 数据分析、Swift/JS 代码或长篇方案时，会自动归档到这里；支持在线编辑、一键本机沙盒运行与图表直出。")
                        .font(.system(size: 12))
                        .foregroundStyle(palette.secondaryText)
                        .multilineTextAlignment(.center)
                        .padding(.horizontal, 24)
                    Spacer()
                }
                .frame(maxWidth: .infinity)
            } else {
                // Version / Artifact Selector Strip
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(hub.artifacts) { art in
                            let selected = art.id == activeArtifact?.id
                            Button {
                                hub.selectedArtifactId = art.id
                            } label: {
                                Text("v\(art.version) · \(art.title)")
                                    .font(.system(size: 11, weight: selected ? .semibold : .regular))
                                    .padding(.horizontal, 10).padding(.vertical, 5)
                                    .background(selected ? palette.inkButton : palette.surfaceElevated, in: Capsule())
                                    .foregroundStyle(selected ? palette.inkButtonText : palette.secondaryText)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                }

                Divider().overlay(palette.border.opacity(0.5))

                if let art = activeArtifact {
                    let runKey = "canvas_\(art.id)"
                    let runnable = EarthOneCodeInterpreter.isRunnable(language: art.language)
                    let isRunning = codeRunner.runningKey == runKey
                    let runResult = codeRunner.resultsByKey[runKey]

                    // Action Toolbar
                    HStack(spacing: 7) {
                        Text(art.language.uppercased())
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(palette.surfaceElevated, in: Capsule())
                            .foregroundStyle(palette.secondaryText)

                        Spacer()

                        if runnable {
                            Button {
                                Task { _ = await codeRunner.execute(key: runKey, language: art.language, code: art.content) }
                            } label: {
                                Label(isRunning ? "运行中" : "运行", systemImage: "play.fill").font(.system(size: 11, weight: .semibold))
                            }
                            .buttonStyle(.borderedProminent).controlSize(.small)
                            .disabled(isRunning)
                        }

                        if art.isWebPreviewable {
                            Button { hub.previewArtifactInSafari(art) } label: {
                                Label("预览", systemImage: "safari").font(.system(size: 11))
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }

                        Button {
                            let brand = EarthOneSovereignVault.shared.effectiveBrandName
                            if let url = EarthOneDeliverableExporter.exportMarkdownToDesktopPDF(title: art.title, body: art.content, brandName: brand) {
                                hub.workbenchBanner = "已导出出版级 PDF：\(url.lastPathComponent)"
                                DispatchQueue.main.asyncAfter(deadline: .now() + 3.0) { hub.workbenchBanner = "" }
                            }
                        } label: {
                            Label("PDF", systemImage: "doc.richtext").font(.system(size: 11))
                        }
                        .buttonStyle(.bordered).controlSize(.small)
                        .help("导出为出版级 A4 矢量 PDF 交付物")

                        Button {
                            hub.triggerSendPrompt("请对以下「\(art.title)」进行深度重构与全面优化（提升代码健壮性、性能与可读性），直接输出完整改进版 ```\(art.language)``` 代码：\n\n```\(art.language)\n\(String(art.content.prefix(8000)))\n```", overrideMode: .build)
                        } label: {
                            Label("AI 优化", systemImage: "wand.and.stars").font(.system(size: 11))
                        }
                        .buttonStyle(.bordered).controlSize(.small)
                        .help("让 AI 直接重构升级当前画布作品")

                        Button { hub.copyArtifact(art) } label: {
                            Label("复制", systemImage: "doc.on.doc").font(.system(size: 11))
                        }
                        .buttonStyle(.bordered).controlSize(.small)

                        Button { hub.exportArtifactToDesktop(art) } label: {
                            Label("导出", systemImage: "square.and.arrow.down").font(.system(size: 11))
                        }
                        .buttonStyle(.bordered).controlSize(.small)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 8)

                    if !hub.workbenchBanner.isEmpty {
                        Text(hub.workbenchBanner)
                            .font(.system(size: 11))
                            .foregroundStyle(.green)
                            .padding(.horizontal, 14)
                            .padding(.bottom, 6)
                    }

                    // Main Canvas Body: Live Editor OR Rich Markdown Preview (for docs) OR Syntax-Highlighted Code
                    if hub.workbenchEditMode {
                        TextEditor(text: Binding(
                            get: { art.content },
                            set: { newVal in hub.updateArtifactContent(id: art.id, newContent: newVal) }
                        ))
                        .font(.system(size: 12, design: .monospaced))
                        .scrollContentBackground(.hidden)
                        .padding(10)
                        .background(palette.surfaceElevated.opacity(0.6))
                    } else if art.language.lowercased() == "markdown" || art.language.lowercased() == "md" {
                        ScrollView {
                            AIHubRichMarkdownView(text: art.content, sources: [], palette: palette)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(16)
                        }
                        .background(palette.surfaceElevated.opacity(0.55))
                    } else {
                        ScrollView {
                            Text(AIHubSyntaxHighlighter.highlight(code: art.content, language: art.language, isDark: palette.isDark))
                                .font(.system(size: 12, design: .monospaced))
                                .lineSpacing(4)
                                .textSelection(.enabled)
                                .foregroundStyle(palette.primaryText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(14)
                        }
                        .background(palette.surfaceElevated.opacity(0.55))
                    }

                    // Live Sandbox Output Console inside Workbench
                    if let res = runResult {
                        Divider().overlay(palette.border.opacity(0.6))
                        ScrollView {
                            VStack(alignment: .leading, spacing: 6) {
                                HStack {
                                    Label(res.succeeded ? "沙盒输出 · \(res.durationMs)ms" : "运行出错 (\(res.exitCode))", systemImage: res.succeeded ? "terminal.fill" : "exclamationmark.triangle.fill")
                                        .font(.system(size: 11, weight: .semibold, design: .monospaced))
                                        .foregroundStyle(res.succeeded ? .green : .orange)
                                    Spacer()
                                    if !res.succeeded {
                                        Button("让 AI 修复") {
                                            hub.triggerSendPrompt("请修复画布 v\(art.version)「\(art.title)」运行时的错误并输出完整修正代码：\n错误信息：\n\(res.stderr.isEmpty ? res.stdout : res.stderr)")
                                        }
                                        .buttonStyle(.bordered).controlSize(.mini)
                                    }
                                }
                                if !res.stdout.isEmpty {
                                    Text(res.stdout).font(.system(size: 11, design: .monospaced)).textSelection(.enabled)
                                }
                                if !res.stderr.isEmpty {
                                    Text(res.stderr).font(.system(size: 11, design: .monospaced)).foregroundStyle(.orange).textSelection(.enabled)
                                }
                                ForEach(res.generatedImagePaths, id: \.self) { p in
                                    if let img = NSImage(contentsOfFile: p) {
                                        Image(nsImage: img).resizable().scaledToFit().frame(maxHeight: 220).clipShape(RoundedRectangle(cornerRadius: 8))
                                    }
                                }
                            }
                            .padding(12)
                        }
                        .frame(maxHeight: 190)
                        .background(palette.canvas.opacity(0.85))
                    }

                    Divider().overlay(palette.border.opacity(0.5))

                    // ChatGPT Canvas-style 1-Click Quick Transform Pills
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 6) {
                            canvasQuickAction("优化重构", icon: "wand.and.stars") {
                                hub.triggerSendPrompt("请对当前画布 v\(art.version)「\(art.title)」进行深度重构与性能优化，直接输出完整升级版代码。")
                            }
                            canvasQuickAction("排查 Bug", icon: "ladybug") {
                                hub.triggerSendPrompt("请逐行审计画布 v\(art.version)「\(art.title)」的边界缺陷与潜在 Bug，给出修复后的完整版本。")
                            }
                            canvasQuickAction("添加注释", icon: "text.bubble") {
                                hub.triggerSendPrompt("请为画布 v\(art.version)「\(art.title)」补充清晰简洁的中文工程注释，保持代码完整可运行。")
                            }
                            canvasQuickAction("精简润色", icon: "sparkles") {
                                hub.triggerSendPrompt("请将画布 v\(art.version)「\(art.title)」打磨得更优雅、精炼、专业。")
                            }
                        }
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                    }
                }
            }
        }
        .background(palette.canvas)
    }

    private func canvasQuickAction(_ title: String, icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 4) {
                Image(systemName: icon).font(.system(size: 10))
                Text(title).font(.system(size: 11, weight: .medium))
            }
            .padding(.horizontal, 9).padding(.vertical, 5)
            .background(palette.surfaceElevated, in: Capsule())
            .overlay(Capsule().stroke(palette.border.opacity(0.7), lineWidth: 0.7))
            .foregroundStyle(palette.primaryText)
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Fullscreen Artwork Gallery Lightbox

struct EarthOneImageLightboxSheet: View {
    let imageItem: AIHubGeneratedImage
    @ObservedObject var hub: EarthOneAIHubStore

    var body: some View {
        VStack(spacing: 14) {
            HStack {
                VStack(alignment: .leading, spacing: 2) {
                    Text(imageItem.caption)
                        .font(.system(size: 14, weight: .semibold))
                        .lineLimit(1)
                    Text("\(imageItem.engineLabel) · \(imageItem.aspectRatio)")
                        .font(.system(size: 11.5))
                        .foregroundStyle(.secondary)
                }
                Spacer()
                Button { hub.saveGeneratedImageToDesktop(imageItem) } label: {
                    Label("保存到桌面", systemImage: "square.and.arrow.down")
                }
                .buttonStyle(.borderedProminent)
                Button { hub.copyGeneratedImage(imageItem) } label: {
                    Label("复制", systemImage: "doc.on.doc")
                }
                .buttonStyle(.bordered)
                Button("关闭") { hub.lightboxImage = nil }
                    .buttonStyle(.plain)
                    .padding(.leading, 6)
            }

            Group {
                if let fileURL = URL(string: imageItem.url), fileURL.isFileURL,
                   let nsImg = NSImage(contentsOf: fileURL) {
                    Image(nsImage: nsImg)
                        .resizable()
                        .scaledToFit()
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                } else {
                    AsyncImage(url: URL(string: imageItem.url)) { phase in
                        switch phase {
                        case .success(let img):
                            img.resizable().scaledToFit()
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                        case .empty:
                            ProgressView("正在加载高清原图…").frame(maxWidth: .infinity, maxHeight: .infinity)
                        default:
                            Text("图片加载失败").foregroundStyle(.secondary)
                        }
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)

            if !hub.imageSaveBanner.isEmpty {
                Text(hub.imageSaveBanner).font(.system(size: 12)).foregroundStyle(.green)
            }
        }
        .padding(20)
        .frame(width: 820, height: 640)
    }
}
