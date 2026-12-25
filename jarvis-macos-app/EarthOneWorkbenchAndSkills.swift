import Foundation
import SwiftUI
import AppKit

// MARK: - Sovereign Artifact Workbench, Personal Skills & MCP Models

struct AIHubArtifactItem: Identifiable, Hashable {
    let id: String
    let title: String
    let language: String // "html" | "swift" | "python" | "typescript" | "markdown" | "code"
    let content: String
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

// MARK: - Native Editorial Artifact Workbench Drawer (Zero WebKit, Safari Preview for HTML)

struct EarthOneArtifactWorkbenchDrawer: View {
    @ObservedObject var hub: EarthOneAIHubStore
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
                Text("作品工作台")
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
                    Text("暂无生成作品")
                        .font(.system(size: 13.5, weight: .medium))
                        .foregroundStyle(palette.primaryText)
                    Text("让 ONE AI 写网页、脚本、Swift/Python 代码时，会自动归档到这里并支持一键导出与迭代。")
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
                    // Action Toolbar
                    HStack(spacing: 8) {
                        Text(art.language.uppercased())
                            .font(.system(size: 10, weight: .bold, design: .monospaced))
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(palette.surfaceElevated, in: Capsule())
                            .foregroundStyle(palette.secondaryText)

                        Spacer()

                        if art.isWebPreviewable {
                            Button { hub.previewArtifactInSafari(art) } label: {
                                Label("浏览器预览", systemImage: "safari").font(.system(size: 11))
                            }
                            .buttonStyle(.bordered).controlSize(.small)
                        }

                        Button { hub.copyArtifact(art) } label: {
                            Label("复制", systemImage: "doc.on.doc").font(.system(size: 11))
                        }
                        .buttonStyle(.bordered).controlSize(.small)

                        Button { hub.exportArtifactToDesktop(art) } label: {
                            Label("存桌面", systemImage: "square.and.arrow.down").font(.system(size: 11))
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

                    ScrollView {
                        Text(art.content)
                            .font(.system(size: 12, design: .monospaced))
                            .lineSpacing(4)
                            .textSelection(.enabled)
                            .foregroundStyle(palette.primaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .padding(14)
                    }
                    .background(palette.surfaceElevated.opacity(0.55))

                    Divider().overlay(palette.border.opacity(0.5))

                    HStack {
                        Button {
                            hub.promptInput = "请基于刚才的 v\(art.version)「\(art.title)」继续优化："
                        } label: {
                            Label("继续迭代此作品", systemImage: "wand.and.stars")
                                .font(.system(size: 12, weight: .medium))
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(palette.primaryText)
                        Spacer()
                        Text(art.createdAt)
                            .font(.system(size: 10.5))
                            .foregroundStyle(palette.secondaryText)
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                }
            }
        }
        .background(palette.canvas)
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
