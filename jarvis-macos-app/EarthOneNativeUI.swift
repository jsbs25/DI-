import SwiftUI
import AppKit

// MARK: - Minimalist ONE · Brand Emblem (matches AppIcon & website sidebar)

struct OneBrandMark: View {
    let palette: EarthOnePalette
    var fontSize: CGFloat = 20
    var showSubtitle: Bool = false

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Text("ONE")
                .font(.system(size: fontSize, weight: .bold, design: .rounded))
                .tracking(3.2)
                .foregroundStyle(palette.primaryText)
            Circle()
                .fill(palette.accent)
                .frame(width: fontSize * 0.28, height: fontSize * 0.28)
                .shadow(color: palette.accent.opacity(0.75), radius: 5)
            if showSubtitle {
                Text("EARTH ONE")
                    .font(.system(size: 10, weight: .medium))
                    .tracking(1.6)
                    .foregroundStyle(palette.secondaryText)
                    .padding(.leading, 4)
            }
        }
    }
}

// MARK: - Root Shell (DesktopSidebar + Navbar + Native Content)

struct EarthOneNativeRootView: View {
    @ObservedObject var state: JarvisAppState
    @StateObject private var store = EarthOneAppStore()

    var body: some View {
        let p = store.palette
        ZStack {
            HStack(spacing: 0) {
                EarthOneDesktopSidebar(store: store, state: state)
                Rectangle().fill(p.border).frame(width: 1)

                VStack(spacing: 0) {
                    EarthOneTopNavbar(store: store, state: state)
                    Rectangle().fill(p.border).frame(height: 1)

                    ZStack {
                        p.canvas.ignoresSafeArea()
                        switch store.selectedTab {
                        case .globe:
                            OneHomeNativeView(store: store, state: state)
                        case .aihub:
                            AiHubNativeView(store: store, state: state)
                        case .macConsole:
                            MacConsoleNativeView(store: store, state: state)
                        case .library:
                            LibraryNativeView(store: store)
                        case .arabicLearning:
                            LanguageCenterNativeView(store: store)
                        case .interpreter:
                            InterpreterNativeView(store: store)
                        case .chat:
                            MessagesNativeView(store: store)
                        case .knowledge:
                            KnowledgeNativeView(store: store)
                        case .oneSearch:
                            SearchNativeView(store: store, state: state)
                        case .call:
                            CallNativeView(store: store, state: state)
                        case .settings:
                            SettingsNativeView(store: store, state: state)
                        case .profile:
                            ProfileNativeView(store: store)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }

            // Native in-app Book/Article Reader overlay
            if let rTitle = store.readerTitle {
                Color.black.opacity(0.55)
                    .ignoresSafeArea()
                    .onTapGesture { store.readerTitle = nil }

                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 3) {
                            Text(rTitle)
                                .font(.system(size: 18, weight: .bold))
                                .foregroundStyle(store.readerWarmPaper ? Color(red: 0.16, green: 0.12, blue: 0.08) : p.primaryText)
                            if !store.readerAuthor.isEmpty {
                                Text(store.readerAuthor)
                                    .font(.system(size: 12))
                                    .foregroundStyle(store.readerWarmPaper ? Color(red: 0.42, green: 0.34, blue: 0.24) : p.secondaryText)
                            }
                        }
                        Spacer()
                        Button("A-") { store.readerFontSize = max(12, store.readerFontSize - 1) }.controlSize(.small)
                        Button("A+") { store.readerFontSize = min(24, store.readerFontSize + 1) }.controlSize(.small)
                        Button(store.readerWarmPaper ? "深色" : "护眼纸") { store.readerWarmPaper.toggle() }.controlSize(.small)
                        Button(store.isSpeaking ? "停止朗读" : "语音诵读") {
                            store.toggleReadAloud(text: store.readerContent.isEmpty ? rTitle : store.readerContent)
                        }
                        .controlSize(.small)
                        Button("AI 解读") {
                            Task { await store.explainReaderWithAI() }
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(Color(red: 0.85, green: 0.52, blue: 0.06))
                        .controlSize(.small)
                        Button {
                            store.stopReadAloud()
                            store.readerAiInsight = ""
                            store.readerTitle = nil
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .font(.system(size: 20))
                                .foregroundStyle(store.readerWarmPaper ? Color(red: 0.4, green: 0.3, blue: 0.2) : p.secondaryText)
                        }
                        .buttonStyle(.plain)
                    }
                    Rectangle().fill(store.readerWarmPaper ? Color.black.opacity(0.1) : p.border).frame(height: 1)
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            if store.readerAiBusy {
                                HStack { ProgressView().controlSize(.small); Text("正在生成 AI 解读...").font(.system(size: 12)) }
                            } else if !store.readerAiInsight.isEmpty {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text("AI 解读").font(.system(size: 12, weight: .bold)).foregroundStyle(Color(red: 0.78, green: 0.46, blue: 0.04))
                                    Text(store.readerAiInsight).font(.system(size: 13)).lineSpacing(4)
                                }
                                .padding(12)
                                .background(Color(red: 0.96, green: 0.62, blue: 0.04).opacity(0.12))
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                            }
                            Text(store.readerContent.isEmpty ? "（正文为空或需登录查看完整章节）" : store.readerContent)
                                .font(.system(size: store.readerFontSize))
                                .lineSpacing(7)
                                .foregroundStyle(store.readerWarmPaper ? Color(red: 0.16, green: 0.12, blue: 0.08) : p.primaryText)
                                .textSelection(.enabled)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
                .padding(24)
                .frame(maxWidth: 780, maxHeight: 600)
                .background(store.readerWarmPaper ? Color(red: 0.965, green: 0.941, blue: 0.890) : p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 20).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 20))
                .shadow(radius: 24)
            }
        }
        .background(p.canvas)
        .frame(minWidth: 1020, minHeight: 700)
        .preferredColorScheme(store.isDarkMode ? .dark : .light)
    }
}

// MARK: - Left DesktopSidebar

struct EarthOneDesktopSidebar: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        let width: CGFloat = store.sidebarExpanded ? 232 : 70

        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        store.selectedTab = .globe
                    }
                } label: {
                    if store.sidebarExpanded {
                        OneBrandMark(palette: p, fontSize: 19)
                    } else {
                        Circle()
                            .fill(p.accent)
                            .frame(width: 12, height: 12)
                            .shadow(color: p.accent.opacity(0.8), radius: 5)
                            .frame(maxWidth: .infinity)
                    }
                }
                .buttonStyle(.plain)

                if store.sidebarExpanded {
                    Spacer()
                    Button {
                        withAnimation(.easeInOut(duration: 0.18)) {
                            store.sidebarExpanded.toggle()
                        }
                    } label: {
                        Image(systemName: "sidebar.left")
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.horizontal, store.sidebarExpanded ? 16 : 8)
            .padding(.top, 16)
            .padding(.bottom, 6)

            if !store.sidebarExpanded {
                Button {
                    withAnimation(.easeInOut(duration: 0.18)) {
                        store.sidebarExpanded.toggle()
                    }
                } label: {
                    Image(systemName: "sidebar.left")
                        .font(.system(size: 13))
                        .foregroundStyle(p.secondaryText)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                }
                .buttonStyle(.plain)
            }

            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 4) {
                    ForEach(EarthOneTab.primaryNav) { tab in
                        sidebarItem(tab, p: p, badge: tab == .macConsole ? (state.cloudConnected ? "LIVE" : nil) : nil)
                    }
                }
                .padding(.horizontal, 10)
            }

            Spacer()

            if store.sidebarExpanded {
                VStack(alignment: .leading, spacing: 5) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(state.cloudConnected ? Color.green : Color.orange)
                            .frame(width: 7, height: 7)
                        Text(state.cloudConnected ? "控机台已连接" : "正在连接控机台")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(p.primaryText)
                    }
                    Text(state.screenActive ? "ScreenCaptureKit 实时中" : "点击授权屏幕录制")
                        .font(.system(size: 10))
                        .foregroundStyle(p.secondaryText)
                }
                .padding(10)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
                .padding(.horizontal, 12)
                .onTapGesture { store.selectedTab = .macConsole }
            }

            VStack(spacing: 4) {
                sidebarItem(.settings, p: p)
                sidebarItem(.profile, p: p)
            }
            .padding(.horizontal, 10)
            .padding(.bottom, 14)
        }
        .frame(width: width)
        .background(p.sidebar)
    }

    private func sidebarItem(_ tab: EarthOneTab, p: EarthOnePalette, badge: String? = nil) -> some View {
        let active = store.selectedTab == tab
        return Button {
            store.selectedTab = tab
        } label: {
            HStack(spacing: 11) {
                Image(systemName: tab.icon)
                    .font(.system(size: 13.5, weight: active ? .semibold : .regular))
                    .foregroundStyle(active ? p.accent : p.secondaryText)
                    .frame(width: 20)
                if store.sidebarExpanded {
                    Text(store.isZH ? tab.titleZH : tab.titleEN)
                        .font(.system(size: 13, weight: active ? .semibold : .regular))
                        .foregroundStyle(active ? p.primaryText : p.secondaryText)
                    Spacer()
                    if let badge {
                        Text(badge)
                            .font(.system(size: 9, weight: .bold))
                            .foregroundStyle(.black)
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(Color.green)
                            .clipShape(Capsule())
                    }
                }
            }
            .padding(.horizontal, store.sidebarExpanded ? 11 : 0)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, alignment: store.sidebarExpanded ? .leading : .center)
            .background(active ? p.surfaceElevated : Color.clear)
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(active ? p.border : Color.clear, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Top Navbar

struct EarthOneTopNavbar: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 1) {
                Text(store.isZH ? store.selectedTab.titleZH : store.selectedTab.titleEN)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Text(store.lastSyncText + " · v8.0.0 纯原生 SwiftUI")
                    .font(.system(size: 10.5))
                    .foregroundStyle(p.secondaryText)
            }

            Spacer()

            if let u = store.currentUser {
                Button { store.selectedTab = .profile } label: {
                    Text(u.displayName ?? u.username ?? "已登录")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.accent)
                        .padding(.horizontal, 10)
                        .padding(.vertical, 5)
                        .background(p.surface)
                        .overlay(Capsule().stroke(p.border, lineWidth: 1))
                        .clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }

            Button { store.selectedTab = .macConsole } label: {
                HStack(spacing: 6) {
                    Circle()
                        .fill(state.cloudConnected && state.screenActive ? Color.green : Color.orange)
                        .frame(width: 7, height: 7)
                    Text(state.cloudConnected ? "J.A.R.V.I.S. 在线" : "控机台连接中")
                        .font(.system(size: 11.5, weight: .medium))
                        .foregroundStyle(p.primaryText)
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 5)
                .background(p.surface)
                .overlay(Capsule().stroke(p.border, lineWidth: 1))
                .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button {
                withAnimation(.easeInOut(duration: 0.16)) { store.isDarkMode.toggle() }
            } label: {
                Image(systemName: store.isDarkMode ? "sun.max.fill" : "moon.fill")
                    .font(.system(size: 12.5))
                    .foregroundStyle(p.primaryText)
                    .frame(width: 28, height: 28)
                    .background(p.surface)
                    .overlay(Circle().stroke(p.border, lineWidth: 1))
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)

            Button { store.lang = (store.lang == "zh") ? "en" : "zh" } label: {
                Text(store.lang == "zh" ? "中文" : "EN")
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 9)
                    .frame(height: 28)
                    .background(p.surface)
                    .overlay(Capsule().stroke(p.border, lineWidth: 1))
                    .clipShape(Capsule())
            }
            .buttonStyle(.plain)

            Button { Task { await store.refreshAllFromCloud() } } label: {
                if store.isSyncing {
                    ProgressView().controlSize(.small).frame(width: 28, height: 28)
                } else {
                    Image(systemName: "arrow.clockwise")
                        .font(.system(size: 12))
                        .foregroundStyle(p.primaryText)
                        .frame(width: 28, height: 28)
                        .background(p.surface)
                        .overlay(Circle().stroke(p.border, lineWidth: 1))
                        .clipShape(Circle())
                }
            }
            .buttonStyle(.plain)
            .help("立即同步云端数据")
        }
        .padding(.horizontal, 20)
        .frame(height: 54)
        .background(p.canvas)
    }
}

// MARK: - Home View

struct OneHomeNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                HStack(alignment: .center, spacing: 16) {
                    VStack(alignment: .leading, spacing: 8) {
                        OneBrandMark(palette: p, fontSize: 32, showSubtitle: true)
                        Text(store.isZH ? "纯原生桌面空间 · 所有模块直连云端实时互通" : "Pure native desktop space · synced live with cloud")
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                    }
                    Spacer()
                    VStack(alignment: .trailing, spacing: 2) {
                        Text(formattedTime(store.now))
                            .font(.system(size: 30, weight: .semibold, design: .rounded))
                            .monospacedDigit()
                            .foregroundStyle(p.primaryText)
                        Text(formattedDate(store.now))
                            .font(.system(size: 11.5))
                            .foregroundStyle(p.secondaryText)
                    }
                    .padding(.horizontal, 18)
                    .padding(.vertical, 12)
                    .background(p.surface)
                    .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 16))
                }

                // SpiritCommandBar
                HStack(spacing: 10) {
                    Image(systemName: "sparkles").foregroundStyle(p.accent)
                    TextField(
                        store.isZH ? "向 AI 或 J.A.R.V.I.S. 发指令（普通对话走云端 AI，说「打开照片 / 检查内存」直接控机）" : "Ask AI or control your Mac...",
                        text: $store.spiritPrompt
                    )
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .foregroundStyle(p.primaryText)
                    .onSubmit { submitSpirit() }

                    Button(action: submitSpirit) {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.system(size: 24))
                            .foregroundStyle(p.accent)
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .background(p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                // 3-card dashboard row
                HStack(spacing: 14) {
                    dashboardCard(
                        p: p, icon: "desktopcomputer", title: "J.A.R.V.I.S. 控机台",
                        metric: state.cloudConnected ? "已连接 · 原生控制" : "连接中",
                        subtitle: state.screenActive ? "实时画面 \(state.frameCount) 帧" : "点击授权屏幕录制与辅助功能",
                        tint: state.cloudConnected ? .green : .orange
                    ) { store.selectedTab = .macConsole }

                    dashboardCard(
                        p: p, icon: "character.book.closed.fill", title: "每日词汇 · 语言中心",
                        metric: "已掌握 \(store.masteredWordIDs.count)/\(DailyVocabCard.deck.count)",
                        subtitle: "点击进入阿语/中/英互动翻转卡片",
                        tint: p.accent
                    ) { store.selectedTab = .arabicLearning }

                    dashboardCard(
                        p: p, icon: "books.vertical.fill", title: "继续阅读 · 图书馆",
                        metric: "\(store.books.count) 本书 · \(store.articles.count) 篇",
                        subtitle: "内置原生阅读器 · 实时检索云端书库",
                        tint: .purple
                    ) { store.selectedTab = .library }
                }

                // Quick spaces grid
                VStack(alignment: .leading, spacing: 10) {
                    Text(store.isZH ? "全部空间" : "All Spaces")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 155), spacing: 12)], spacing: 12) {
                        ForEach(EarthOneTab.primaryNav.filter { $0 != .globe }) { tab in
                            Button { store.selectedTab = tab } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: tab.icon)
                                        .font(.system(size: 15))
                                        .foregroundStyle(p.accent)
                                        .frame(width: 30, height: 30)
                                        .background(p.accent.opacity(0.14))
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                    Text(store.isZH ? tab.titleZH : tab.titleEN)
                                        .font(.system(size: 13, weight: .medium))
                                        .foregroundStyle(p.primaryText)
                                    Spacer()
                                }
                                .padding(12)
                                .background(p.surface)
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Recent Cloud Posts Feed
                if !store.posts.isEmpty {
                    VStack(alignment: .leading, spacing: 10) {
                        Text(store.isZH ? "云端最新动态" : "Latest Cloud Feed")
                            .font(.system(size: 13.5, weight: .semibold))
                            .foregroundStyle(p.primaryText)
                        ForEach(store.posts.prefix(4)) { post in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(post.title ?? post.authorName ?? "动态")
                                    .font(.system(size: 13.5, weight: .semibold))
                                    .foregroundStyle(p.primaryText)
                                if let c = post.content, !c.isEmpty {
                                    Text(c)
                                        .font(.system(size: 12))
                                        .foregroundStyle(p.secondaryText)
                                        .lineLimit(2)
                                }
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surface)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }
            }
            .padding(24)
        }
    }

    private func submitSpirit() {
        let q = store.spiritPrompt.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty else { return }
        store.spiritPrompt = ""
        store.selectedTab = .aihub
        store.sendAIMessage(q, jarvisState: state)
    }

    private func dashboardCard(p: EarthOnePalette, icon: String, title: String, metric: String, subtitle: String, tint: Color, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Image(systemName: icon).foregroundStyle(tint).font(.system(size: 15))
                    Spacer()
                    Image(systemName: "chevron.right").font(.system(size: 11)).foregroundStyle(p.secondaryText)
                }
                Text(title).font(.system(size: 12)).foregroundStyle(p.secondaryText)
                Text(metric).font(.system(size: 17, weight: .semibold)).foregroundStyle(p.primaryText)
                Text(subtitle).font(.system(size: 11)).foregroundStyle(p.secondaryText).lineLimit(1)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(p.surface)
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 16))
        }
        .buttonStyle(.plain)
    }

    private func formattedTime(_ date: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "HH:mm"; return f.string(from: date)
    }

    private func formattedDate(_ date: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "M月d日 EEEE"; f.locale = Locale(identifier: "zh_CN"); return f.string(from: date)
    }
}

// MARK: - AI Center (Real /api/ai/chat + Model Picker + Mac Command Router)

struct AiHubNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Picker("模型", selection: $store.selectedModelId) {
                    ForEach(store.aiModels) { m in
                        Text(m.name).tag(m.id)
                    }
                }
                .frame(width: 220)
                if store.aiBusy {
                    ProgressView().controlSize(.small)
                    Text("云端 AI 思考中...")
                        .font(.system(size: 11.5))
                        .foregroundStyle(p.secondaryText)
                }
                Spacer()
                Button("清空对话") {
                    store.aiMessages = [NativeChatMessage(isUser: false, text: "已开启新对话，随时发消息或下控机指令。")]
                }
                .controlSize(.small)
            }
            .padding(.horizontal, 18)
            .padding(.vertical, 10)
            .background(p.sidebar)

            Rectangle().fill(p.border).frame(height: 1)

            ScrollView {
                VStack(spacing: 14) {
                    if store.aiMessages.count <= 1 {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 10)], spacing: 10) {
                            ForEach([
                                ("跨学科深度探究", "宇宙演化、地球科学、文明史与宏观哲学", "sparkles"),
                                ("全栈软件工程", "架构设计、代码编写与调试", "chevron.left.forwardslash.chevron.right"),
                                ("高保真多语种翻译", "跨越八十亿人类的文化语境与思想沟通", "globe"),
                                ("深度内容创作", "学术长文、演讲稿、现代散文与诗歌", "doc.text.fill")
                            ], id: \.0) { item in
                                Button {
                                    store.sendAIMessage("请帮我开始【\(item.0)】：\(item.1)", jarvisState: state)
                                } label: {
                                    HStack(alignment: .top, spacing: 10) {
                                        Image(systemName: item.2).font(.system(size: 14)).foregroundStyle(p.accent)
                                        VStack(alignment: .leading, spacing: 3) {
                                            Text(item.0).font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                                            Text(item.1).font(.system(size: 11)).foregroundStyle(p.secondaryText).lineLimit(2)
                                        }
                                        Spacer()
                                    }
                                    .padding(12)
                                    .background(p.surface)
                                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.accent.opacity(0.28), lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 12))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                    ForEach(store.aiMessages) { msg in
                        HStack(alignment: .bottom, spacing: 8) {
                            if msg.isUser { Spacer(minLength: 80) }
                            VStack(alignment: msg.isUser ? .trailing : .leading, spacing: 4) {
                                Text(msg.text)
                                    .font(.system(size: 13.5))
                                    .lineSpacing(4)
                                    .textSelection(.enabled)
                                    .foregroundStyle(msg.isUser ? Color.black : p.primaryText)
                                    .padding(.horizontal, 14)
                                    .padding(.vertical, 10)
                                    .background(msg.isUser ? p.accent : p.surfaceElevated)
                                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(msg.isUser ? Color.clear : p.border, lineWidth: 1))
                                    .clipShape(RoundedRectangle(cornerRadius: 14))
                                if !msg.isUser {
                                    Button("复制") {
                                        NSPasteboard.general.clearContents()
                                        NSPasteboard.general.setString(msg.text, forType: .string)
                                    }
                                    .font(.system(size: 10))
                                    .foregroundStyle(p.secondaryText)
                                    .buttonStyle(.plain)
                                }
                            }
                            if !msg.isUser { Spacer(minLength: 80) }
                        }
                    }
                }
                .padding(20)
            }

            HStack(spacing: 10) {
                TextField("问云端 AI 任何问题，或直接输入「打开照片 / 检查内存 / 看看屏幕」...", text: $store.aiInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .onSubmit { store.sendAIMessage(store.aiInput, jarvisState: state) }

                Button { store.sendAIMessage(store.aiInput, jarvisState: state) } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 28))
                        .foregroundStyle(store.aiBusy ? p.secondaryText : p.accent)
                }
                .buttonStyle(.plain)
                .disabled(store.aiBusy)
            }
            .padding(16)
            .background(p.sidebar)
        }
    }
}

// MARK: - Mac Console View

struct MacConsoleNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                HStack(spacing: 12) {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            Circle()
                                .fill(state.cloudConnected ? Color.green : Color.orange)
                                .frame(width: 9, height: 9)
                            Text(state.cloudConnected ? "控机台已连接 · 本机原生控制就绪" : "正在连接云端控机台...")
                                .font(.system(size: 16, weight: .semibold))
                                .foregroundStyle(p.primaryText)
                        }
                        Text(state.cloudStatus + " · 令牌自动配对")
                            .font(.system(size: 12))
                            .foregroundStyle(p.secondaryText)
                    }
                    Spacer()
                    Button(action: { state.restartLiveEyes() }) {
                        Label("刷新并重连", systemImage: "arrow.clockwise")
                            .font(.system(size: 12, weight: .medium))
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(p.accent)
                }
                .padding(16)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                HStack(spacing: 12) {
                    permissionTile(p: p, title: "屏幕录制（ScreenCaptureKit）", granted: state.hasScreenPerm, action: { state.openScreenRecordingSettings() })
                    permissionTile(p: p, title: "辅助功能（鼠键与窗口控制）", granted: state.hasAxPerm, action: { state.openAccessibilitySettings() })
                }

                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text("实时屏幕画面（Apple 原生 ScreenCaptureKit）")
                            .font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(p.primaryText)
                        Spacer()
                        Text(state.screenActive ? "LIVE · \(state.frameCount) 帧" : "未启动")
                            .font(.system(size: 10.5, weight: .bold))
                            .foregroundStyle(.white)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(state.screenActive ? Color.green : Color.orange)
                            .clipShape(Capsule())
                    }

                    ZStack {
                        RoundedRectangle(cornerRadius: 14).fill(Color.black.opacity(0.9)).frame(height: 290)
                        if let img = state.previewImage {
                            Image(nsImage: img).resizable().aspectRatio(contentMode: .fit).frame(height: 282).clipShape(RoundedRectangle(cornerRadius: 10))
                        } else {
                            VStack(spacing: 8) {
                                Image(systemName: "video.slash").font(.system(size: 28)).foregroundStyle(.secondary)
                                Text(state.screenStatus).font(.system(size: 12)).foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .padding(16)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                VStack(alignment: .leading, spacing: 10) {
                    Text("常用控机指令")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.primaryText)

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 8)], spacing: 8) {
                        ForEach(EarthOneQuickCommand.presets) { preset in
                            Button {
                                state.commandText = preset.cmd
                                state.runCommand()
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: preset.icon).font(.system(size: 12)).foregroundStyle(p.accent)
                                    Text(store.isZH ? preset.labelZH : preset.labelEN)
                                        .font(.system(size: 12, weight: .medium))
                                        .foregroundStyle(p.primaryText)
                                    Spacer()
                                }
                                .padding(.horizontal, 12)
                                .padding(.vertical, 9)
                                .background(p.surfaceElevated)
                                .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                            .buttonStyle(.plain)
                        }
                    }

                    HStack(spacing: 8) {
                        TextField("输入任意本机操控指令...", text: $state.commandText)
                            .textFieldStyle(.plain)
                            .font(.system(size: 13.5))
                            .foregroundStyle(p.primaryText)
                            .padding(.horizontal, 12)
                            .padding(.vertical, 10)
                            .background(p.surfaceElevated)
                            .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                            .onSubmit { state.runCommand() }

                        if state.isExecuting {
                            Button("停止") { state.stopCommand() }.buttonStyle(.borderedProminent).tint(.red)
                        } else {
                            Button("执行") { state.runCommand() }.buttonStyle(.borderedProminent).tint(p.accent)
                        }
                    }
                }
                .padding(16)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                VStack(alignment: .leading, spacing: 8) {
                    Text("实时执行日志").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                    ForEach(Array(state.logs.enumerated()), id: \.offset) { _, line in
                        Text(line).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(p.secondaryText).frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(14)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
            .padding(22)
        }
    }

    private func permissionTile(p: EarthOnePalette, title: String, granted: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 10) {
                Image(systemName: granted ? "checkmark.shield.fill" : "exclamationmark.triangle.fill")
                    .font(.system(size: 18))
                    .foregroundStyle(granted ? .green : .orange)
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 12.5, weight: .semibold)).foregroundStyle(p.primaryText)
                    Text(granted ? "已授权" : "点击前往系统设置勾选 EARTH ONE")
                        .font(.system(size: 11))
                        .foregroundStyle(granted ? .green : .orange)
                }
                Spacer()
            }
            .padding(14)
            .background(p.surface)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Library Native View (Authentic DigitalLibrary.tsx Amber/Gold UI)

struct LibraryNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    private let amber = Color(red: 0.96, green: 0.62, blue: 0.04)

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    HStack {
                        Image(systemName: "magnifyingglass").foregroundStyle(amber)
                        TextField("搜索书名、作者或 DOI...", text: $store.libraryQuery)
                            .textFieldStyle(.plain)
                            .foregroundStyle(p.primaryText)
                            .onSubmit { Task { await store.searchLibrary() } }
                    }
                    .padding(.horizontal, 12)
                    .padding(.vertical, 9)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(amber.opacity(0.35), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                    Button("搜索全球馆藏") { Task { await store.searchLibrary() } }
                        .buttonStyle(.borderedProminent)
                        .tint(amber)
                }

                // 5 exact shelf status tabs
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneAppStore.libraryShelfTabs, id: \.self) { tab in
                            let active = store.libraryShelfFilter == tab
                            Button { store.libraryShelfFilter = tab } label: {
                                Text(tab)
                                    .font(.system(size: 12, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? .black : p.primaryText)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(active ? amber : p.surface)
                                    .overlay(Capsule().stroke(active ? amber : p.border, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // 8 exact subject category chips
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneAppStore.libraryCategories, id: \.self) { cat in
                            let active = store.libraryCategory == cat
                            Button { store.libraryCategory = cat } label: {
                                Text(cat)
                                    .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? amber : p.secondaryText)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 5)
                                    .background(active ? amber.opacity(0.16) : p.surface)
                                    .overlay(Capsule().stroke(active ? amber.opacity(0.55) : p.border, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                if !store.filteredBooks.isEmpty {
                    Text("馆藏书籍（\(store.filteredBooks.count) 本 · 点击封面阅读）")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 225), spacing: 12)], spacing: 12) {
                        ForEach(store.filteredBooks) { book in
                            let curStatus = store.bookShelfStatus[book.id]
                            VStack(alignment: .leading, spacing: 8) {
                                Button {
                                    store.readerTitle = book.title
                                    store.readerAuthor = book.author
                                    store.readerContent = book.content.isEmpty ? book.summary : book.content
                                    store.readerAiInsight = ""
                                } label: {
                                    VStack(alignment: .leading, spacing: 6) {
                                        HStack {
                                            Text(book.category).font(.system(size: 10, weight: .semibold)).foregroundStyle(amber)
                                            Spacer()
                                            if let st = curStatus {
                                                Text(st).font(.system(size: 9.5, weight: .bold)).foregroundStyle(.black).padding(.horizontal, 6).padding(.vertical, 2).background(amber).clipShape(Capsule())
                                            }
                                        }
                                        Text(book.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText).lineLimit(2)
                                        Text(book.author).font(.system(size: 11)).foregroundStyle(p.secondaryText)
                                        if !book.summary.isEmpty {
                                            Text(book.summary).font(.system(size: 11.5)).foregroundStyle(p.secondaryText).lineLimit(2)
                                        }
                                    }
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                }
                                .buttonStyle(.plain)

                                HStack(spacing: 6) {
                                    ForEach(["正在阅读", "想读", "已读完", "收藏"], id: \.self) { st in
                                        let on = curStatus == st
                                        Button(st) { store.setShelfStatus(bookId: book.id, status: st) }
                                            .font(.system(size: 9.5, weight: on ? .bold : .regular))
                                            .foregroundStyle(on ? amber : p.secondaryText)
                                            .padding(.horizontal, 6)
                                            .padding(.vertical, 3)
                                            .background(on ? amber.opacity(0.16) : Color.clear)
                                            .overlay(Capsule().stroke(on ? amber.opacity(0.5) : p.border, lineWidth: 1))
                                            .clipShape(Capsule())
                                            .buttonStyle(.plain)
                                    }
                                }
                            }
                            .padding(14)
                            .background(p.surface)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(amber.opacity(0.22), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }

                if !store.articles.isEmpty {
                    Text("精选文章")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), spacing: 12)], spacing: 12) {
                        ForEach(store.articles) { art in
                            Button {
                                store.readerTitle = art.title
                                store.readerAuthor = art.authorName
                                store.readerContent = art.content.isEmpty ? art.summary : art.content
                                store.readerAiInsight = ""
                            } label: {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(art.category).font(.system(size: 10, weight: .semibold)).foregroundStyle(amber)
                                    Text(art.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText).lineLimit(2)
                                    Text(art.summary).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(2)
                                }
                                .padding(14)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(p.surface)
                                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                if store.filteredBooks.isEmpty && store.articles.isEmpty {
                    emptyCloudCard(p: p, icon: "books.vertical", title: "未找到匹配的全球馆藏", subtitle: "请尝试其他书名、作者、DOI，或切换上方分类与书架状态。")
                }
            }
            .padding(22)
        }
    }
}

// MARK: - Language Center (Interactive Flip Cards + Mastered Tracking)

struct LanguageCenterNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        let deck = DailyVocabCard.deck
        let card = deck[store.vocabIndex % deck.count]
        let mastered = store.masteredWordIDs.contains(card.id)

        VStack(spacing: 20) {
            HStack {
                Text("语言中心 · 每日词汇")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Text("已掌握 \(store.masteredWordIDs.count) / \(deck.count)")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(p.accent)
            }

            ProgressView(value: Double(store.masteredWordIDs.count), total: Double(deck.count))
                .tint(p.accent)

            Spacer()

            // Flip Card
            Button {
                withAnimation(.easeInOut(duration: 0.2)) { store.vocabFlipped.toggle() }
            } label: {
                VStack(spacing: 14) {
                    Text(card.arabic)
                        .font(.system(size: 52, weight: .bold))
                        .foregroundStyle(p.primaryText)
                    Text(card.translit)
                        .font(.system(size: 18, weight: .medium))
                        .foregroundStyle(p.accent)
                    if store.vocabFlipped {
                        Rectangle().fill(p.border).frame(width: 120, height: 1)
                        Text(card.zh)
                            .font(.system(size: 22, weight: .semibold))
                            .foregroundStyle(p.primaryText)
                        Text(card.en)
                            .font(.system(size: 14))
                            .foregroundStyle(p.secondaryText)
                        Text(card.example)
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                            .padding(.top, 4)
                    } else {
                        Text("点击卡片查看释义与例句")
                            .font(.system(size: 12))
                            .foregroundStyle(p.secondaryText)
                    }
                }
                .padding(36)
                .frame(maxWidth: 520, minHeight: 280)
                .background(p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 22).stroke(mastered ? Color.green : p.border, lineWidth: mastered ? 2 : 1))
                .clipShape(RoundedRectangle(cornerRadius: 22))
            }
            .buttonStyle(.plain)

            HStack(spacing: 14) {
                Button("上一个") {
                    store.vocabFlipped = false
                    store.vocabIndex = (store.vocabIndex - 1 + deck.count) % deck.count
                }
                .buttonStyle(.bordered)

                Button(mastered ? "✓ 已掌握（点击取消）" : "标记已掌握") {
                    store.toggleMastered(card.id)
                }
                .buttonStyle(.borderedProminent)
                .tint(mastered ? .green : p.accent)

                Button("下一个") {
                    store.vocabFlipped = false
                    store.vocabIndex = (store.vocabIndex + 1) % deck.count
                }
                .buttonStyle(.bordered)
            }

            Spacer()
        }
        .padding(26)
    }
}

// MARK: - Live Translate (Real /api/ai/translate)

struct InterpreterNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    private let targets = ["Arabic", "English", "Chinese", "Spanish", "French", "Russian"]

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 12) {
                Text("实时翻译（云端 AI）")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Picker("目标语言", selection: $store.translateTargetLang) {
                    ForEach(targets, id: \.self) { t in Text(t).tag(t) }
                }
                .frame(width: 170)

                Button {
                    Task { await store.runTranslate() }
                } label: {
                    if store.translateBusy {
                        ProgressView().controlSize(.small)
                    } else {
                        Label("立即翻译", systemImage: "sparkles")
                    }
                }
                .buttonStyle(.borderedProminent)
                .tint(p.accent)
                .disabled(store.translateBusy)
            }

            HStack(spacing: 14) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("原文").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                    TextEditor(text: $store.translateSource)
                        .font(.system(size: 14))
                        .padding(8)
                        .background(p.surface)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                }

                VStack(alignment: .leading, spacing: 6) {
                    HStack {
                        Text("译文（\(store.translateTargetLang)）").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                        Spacer()
                        if !store.translateResult.isEmpty {
                            Button("复制译文") {
                                NSPasteboard.general.clearContents()
                                NSPasteboard.general.setString(store.translateResult, forType: .string)
                            }
                            .font(.system(size: 11))
                            .buttonStyle(.plain)
                            .foregroundStyle(p.accent)
                        }
                    }
                    ScrollView {
                        Text(store.translateResult.isEmpty ? "输入原文后点击右上角「立即翻译」" : store.translateResult)
                            .font(.system(size: 14.5))
                            .textSelection(.enabled)
                            .foregroundStyle(store.translateResult.isEmpty ? p.secondaryText : p.primaryText)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .padding(14)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                }
            }
        }
        .padding(22)
    }
}

// MARK: - Messages Native View (Real conversations + live send)

struct MessagesNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    Text("会话列表")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    Spacer()
                    Button(action: { Task { await store.refreshAllFromCloud() } }) {
                        Image(systemName: "arrow.clockwise").font(.system(size: 11))
                    }
                    .buttonStyle(.plain)
                }
                .padding(.horizontal, 14)
                .padding(.top, 14)

                if store.conversations.isEmpty {
                    Text(store.currentUser == nil ? "请先在「个人主页」登录以同步会话" : "暂无会话")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                        .padding(14)
                    Spacer()
                } else {
                    ScrollView {
                        VStack(spacing: 4) {
                            ForEach(store.conversations) { conv in
                                let active = conv.id == store.selectedConversationId
                                Button {
                                    Task { await store.loadThread(conversationId: conv.id) }
                                } label: {
                                    VStack(alignment: .leading, spacing: 3) {
                                        HStack {
                                            Text(conv.name)
                                                .font(.system(size: 13, weight: active ? .semibold : .medium))
                                                .foregroundStyle(p.primaryText)
                                            Spacer()
                                            if conv.unreadCount > 0 {
                                                Text("\(conv.unreadCount)")
                                                    .font(.system(size: 9.5, weight: .bold))
                                                    .foregroundStyle(.black)
                                                    .padding(.horizontal, 6)
                                                    .padding(.vertical, 2)
                                                    .background(p.accent)
                                                    .clipShape(Capsule())
                                            }
                                        }
                                        Text(conv.lastMessage.isEmpty ? "点击查看消息" : conv.lastMessage)
                                            .font(.system(size: 11))
                                            .foregroundStyle(p.secondaryText)
                                            .lineLimit(1)
                                    }
                                    .padding(10)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(active ? p.surfaceElevated : Color.clear)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        .padding(.horizontal, 8)
                    }
                }
            }
            .frame(width: 260)
            .background(p.sidebar)

            Rectangle().fill(p.border).frame(width: 1)

            VStack(spacing: 0) {
                ScrollView {
                    VStack(spacing: 10) {
                        if store.threadMessages.isEmpty {
                            emptyCloudCard(p: p, icon: "message.fill", title: "选择左侧会话", subtitle: "消息与网页版实时共用云端 /api/conversations")
                                .padding(.top, 80)
                        } else {
                            ForEach(store.threadMessages) { m in
                                HStack {
                                    if m.isSelf { Spacer(minLength: 60) }
                                    VStack(alignment: m.isSelf ? .trailing : .leading, spacing: 2) {
                                        if !m.isSelf {
                                            Text(m.senderName).font(.system(size: 10)).foregroundStyle(p.secondaryText)
                                        }
                                        Text(m.content)
                                            .font(.system(size: 13.5))
                                            .foregroundStyle(m.isSelf ? Color.black : p.primaryText)
                                            .padding(.horizontal, 12)
                                            .padding(.vertical, 8)
                                            .background(m.isSelf ? p.accent : p.surfaceElevated)
                                            .clipShape(RoundedRectangle(cornerRadius: 12))
                                    }
                                    if !m.isSelf { Spacer(minLength: 60) }
                                }
                            }
                        }
                    }
                    .padding(18)
                }

                HStack(spacing: 10) {
                    TextField("输入消息发送...", text: $store.composerText)
                        .textFieldStyle(.plain)
                        .foregroundStyle(p.primaryText)
                        .padding(.horizontal, 12)
                        .padding(.vertical, 9)
                        .background(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .onSubmit { Task { await store.sendThreadMessage() } }

                    Button("发送") { Task { await store.sendThreadMessage() } }
                        .buttonStyle(.borderedProminent)
                        .tint(p.accent)
                        .disabled(store.selectedConversationId == nil || store.chatBusy)
                }
                .padding(14)
                .background(p.sidebar)
            }
        }
    }
}

// MARK: - Knowledge Star Map (Authentic KnowledgeUniverse.tsx Amber UI)

struct KnowledgeNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    private let amber = Color(red: 0.96, green: 0.62, blue: 0.04)

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("探索人类知识的网络").font(.system(size: 17, weight: .bold)).foregroundStyle(p.primaryText)
                    Text("沿着文明、语言与思想之间的真实联系").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                }

                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneAppStore.knowledgeTypes, id: \.self) { t in
                            let active = store.knowledgeTypeFilter == t
                            Button { store.knowledgeTypeFilter = t } label: {
                                Text(t)
                                    .font(.system(size: 11.5, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? .black : p.primaryText)
                                    .padding(.horizontal, 11)
                                    .padding(.vertical, 5)
                                    .background(active ? amber : p.surface)
                                    .overlay(Capsule().stroke(active ? amber : p.border, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                if !store.filteredKnowledgeNodes.isEmpty {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 225), spacing: 12)], spacing: 12) {
                        ForEach(store.filteredKnowledgeNodes) { node in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(node.category).font(.system(size: 10, weight: .semibold)).foregroundStyle(amber)
                                Text(node.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(p.primaryText)
                                if !node.summary.isEmpty {
                                    Text(node.summary).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(3)
                                }
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surface)
                            .overlay(RoundedRectangle(cornerRadius: 14).stroke(amber.opacity(0.28), lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 14))
                        }
                    }
                }

                Text("全球星图分布")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                if store.countryStats.isEmpty {
                    emptyCloudCard(p: p, icon: "point.3.connected.trianglepath.dotted", title: "点击右上角刷新同步星图数据", subtitle: "数据源：/api/knowledge/nodes 与 /api/globe/countries")
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 155), spacing: 10)], spacing: 10) {
                        ForEach(store.countryStats) { stat in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(stat.name ?? "节点").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                                Text("\(stat.count ?? 0) 条记录").font(.system(size: 11)).foregroundStyle(amber)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surface)
                            .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                    }
                }
            }
            .padding(22)
        }
    }
}

// MARK: - Global Search (Authentic MercurySearch.tsx UI)

struct SearchNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 3) {
                    Text("水星生态空间 · 全球搜索").font(.system(size: 11.5, weight: .semibold)).foregroundStyle(p.accent)
                    Text("搜索整个 EARTH ONE 中有权限访问的内容").font(.system(size: 13)).foregroundStyle(p.secondaryText)
                }

                HStack(spacing: 10) {
                    HStack {
                        Image(systemName: "magnifyingglass").foregroundStyle(p.accent)
                        TextField("输入关键词搜索整个数字宇宙...", text: $store.searchQuery)
                            .textFieldStyle(.plain)
                            .font(.system(size: 14))
                            .foregroundStyle(p.primaryText)
                            .onSubmit { Task { await store.runGlobalSearch() } }
                    }
                    .padding(12)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.accent.opacity(0.35), lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                    Button("搜索") { Task { await store.runGlobalSearch() } }
                        .buttonStyle(.borderedProminent)
                        .tint(p.accent)
                }

                // 8 exact MercurySearch tabs
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        ForEach(EarthOneAppStore.searchTabs, id: \.self) { t in
                            let active = store.searchTab == t
                            Button { store.searchTab = t } label: {
                                Text(t)
                                    .font(.system(size: 12, weight: active ? .semibold : .regular))
                                    .foregroundStyle(active ? .black : p.primaryText)
                                    .padding(.horizontal, 12)
                                    .padding(.vertical, 6)
                                    .background(active ? p.accent : p.surface)
                                    .overlay(Capsule().stroke(active ? p.accent : p.border, lineWidth: 1))
                                    .clipShape(Capsule())
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Persistent search history
                if !store.searchHistory.isEmpty {
                    HStack {
                        Text("搜索历史").font(.system(size: 12, weight: .semibold)).foregroundStyle(p.secondaryText)
                        Spacer()
                        Button("清除") { store.clearSearchHistory() }
                            .font(.system(size: 11)).foregroundStyle(p.secondaryText).buttonStyle(.plain)
                    }
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            ForEach(store.searchHistory, id: \.self) { h in
                                Button {
                                    store.searchQuery = h
                                    Task { await store.runGlobalSearch() }
                                } label: {
                                    Text(h).font(.system(size: 11.5)).foregroundStyle(p.primaryText)
                                        .padding(.horizontal, 10).padding(.vertical, 5)
                                        .background(p.surface)
                                        .overlay(Capsule().stroke(p.border, lineWidth: 1))
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }

                if store.searchBusy { ProgressView() }

                if !store.searchUserHits.isEmpty && (store.searchTab == "全部" || store.searchTab == "用户") {
                    Text("用户").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                    HStack {
                        ForEach(store.searchUserHits, id: \.self) { name in
                            Text(name).font(.system(size: 12)).padding(.horizontal, 10).padding(.vertical, 6).background(p.surface).clipShape(Capsule())
                        }
                    }
                }

                if !store.searchBookHits.isEmpty && (store.searchTab == "全部" || store.searchTab == "书籍" || store.searchTab == "文章") {
                    Text("书籍 / 文章").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                    ForEach(store.searchBookHits) { book in
                        Button {
                            store.readerTitle = book.title
                            store.readerAuthor = book.author
                            store.readerContent = book.content.isEmpty ? book.summary : book.content
                            store.readerAiInsight = ""
                        } label: {
                            VStack(alignment: .leading, spacing: 4) {
                                Text(book.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                                Text(book.summary).font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(2)
                            }
                            .padding(12)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(p.surface)
                            .clipShape(RoundedRectangle(cornerRadius: 12))
                        }
                        .buttonStyle(.plain)
                    }
                }

                if !store.searchPostHits.isEmpty && (store.searchTab == "全部" || store.searchTab == "动态") {
                    Text("动态").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                    ForEach(store.searchPostHits) { post in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(post.title ?? post.authorName ?? "动态").font(.system(size: 13.5, weight: .semibold)).foregroundStyle(p.primaryText)
                            Text(post.content ?? "").font(.system(size: 12)).foregroundStyle(p.secondaryText).lineLimit(2)
                        }
                        .padding(12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surface)
                        .clipShape(RoundedRectangle(cornerRadius: 12))
                    }
                }
            }
            .padding(22)
        }
    }
}

// MARK: - Calls

struct CallNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack(spacing: 16) {
            Spacer()
            emptyCloudCard(
                p: p,
                icon: "phone.fill",
                title: "实时通话与语音控机",
                subtitle: state.cloudConnected ? "云端控机信令已连接，可随时打开网页语音通话或通过控机台执行实时屏幕互动。" : "正在连接云端信令..."
            )
            HStack(spacing: 12) {
                Button("前往控机台") { store.selectedTab = .macConsole }
                    .buttonStyle(.borderedProminent)
                    .tint(p.accent)
                Button("网页版语音通话") { store.openInBrowser(path: "/?tab=call") }
                    .buttonStyle(.bordered)
            }
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

// MARK: - Settings

struct SettingsNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("设置与安全")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)

                Toggle("深色主题（#141413）/ 暖米白浅色（#F4F3EE）", isOn: $store.isDarkMode)
                    .padding(14)
                    .background(p.surface)
                    .clipShape(RoundedRectangle(cornerRadius: 12))

                HStack {
                    Text("默认 AI 模型").font(.system(size: 13))
                    Spacer()
                    Picker("", selection: $store.selectedModelId) {
                        ForEach(store.aiModels) { m in Text(m.name).tag(m.id) }
                    }
                    .frame(width: 220)
                }
                .padding(14)
                .background(p.surface)
                .clipShape(RoundedRectangle(cornerRadius: 12))

                VStack(alignment: .leading, spacing: 6) {
                    Text("客户端架构与连接").font(.system(size: 13, weight: .semibold)).foregroundStyle(p.primaryText)
                    Text("EARTH ONE v8.0.0 · 100% 纯原生 SwiftUI（零 WKWebView / 零 WebKit）").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                    Text("云端后端：\(store.baseURL)").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                    Text("本机控机令牌：已自动配对（~/.one-jarvis/bridge-token.txt）").font(.system(size: 12)).foregroundStyle(p.secondaryText)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))

                if store.currentUser != nil {
                    Button("退出当前账号") {
                        Task { await store.logout() }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(.red)
                }
            }
            .padding(22)
        }
    }
}

// MARK: - Profile & Native Login Form

struct ProfileNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        VStack(spacing: 16) {
            Spacer()
            OneBrandMark(palette: p, fontSize: 28)

            if let u = store.currentUser {
                VStack(spacing: 8) {
                    Text(u.displayName ?? u.username ?? "EARTH ONE 成员")
                        .font(.system(size: 20, weight: .bold))
                        .foregroundStyle(p.primaryText)
                    if let num = u.memberNumber {
                        Text("成员编号 #\(num)")
                            .font(.system(size: 12.5))
                            .foregroundStyle(p.accent)
                    }
                    Text(store.authMessage)
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                    HStack(spacing: 12) {
                        Button("立即同步") { Task { await store.refreshAllFromCloud() } }
                            .buttonStyle(.borderedProminent).tint(p.accent)
                        Button("退出登录") { Task { await store.logout() } }
                            .buttonStyle(.bordered)
                    }
                    .padding(.top, 6)
                }
                .padding(28)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 18))
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text("登录 EARTH ONE 账号")
                        .font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    Text("登录后与浏览器端实时同步消息、书架与个人信息。")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)

                    TextField("邮箱或用户名", text: $store.loginIdentifier)
                        .textFieldStyle(.plain)
                        .padding(10)
                        .background(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 10))

                    SecureField("密码", text: $store.loginPassword)
                        .textFieldStyle(.plain)
                        .padding(10)
                        .background(p.surfaceElevated)
                        .overlay(RoundedRectangle(cornerRadius: 10).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 10))
                        .onSubmit { Task { await store.login() } }

                    if !store.authError.isEmpty {
                        Text(store.authError)
                            .font(.system(size: 12))
                            .foregroundStyle(.red)
                    }

                    Button {
                        Task { await store.login() }
                    } label: {
                        if store.authBusy {
                            ProgressView().controlSize(.small).frame(maxWidth: .infinity)
                        } else {
                            Text("登录并同步云端").frame(maxWidth: .infinity)
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(p.accent)
                    .disabled(store.authBusy)
                }
                .padding(26)
                .frame(width: 360)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 18))
            }

            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

private func emptyCloudCard(p: EarthOnePalette, icon: String, title: String, subtitle: String) -> some View {
    VStack(spacing: 10) {
        Image(systemName: icon).font(.system(size: 28)).foregroundStyle(p.accent)
        Text(title).font(.system(size: 15, weight: .semibold)).foregroundStyle(p.primaryText)
        Text(subtitle).font(.system(size: 12.5)).foregroundStyle(p.secondaryText).multilineTextAlignment(.center)
    }
    .padding(28)
    .frame(maxWidth: 460)
    .background(p.surface)
    .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 18))
}
