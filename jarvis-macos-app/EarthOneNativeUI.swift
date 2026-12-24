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
        .background(p.canvas)
        .frame(minWidth: 1020, minHeight: 700)
        .preferredColorScheme(store.isDarkMode ? .dark : .light)
    }
}

// MARK: - Left DesktopSidebar (mirrors website DesktopSidebar.tsx)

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

            // Bottom native status pill
            if store.sidebarExpanded {
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 6) {
                        Circle()
                            .fill(state.cloudConnected ? Color.green : Color.orange)
                            .frame(width: 7, height: 7)
                        Text(state.cloudConnected ? "控机台已连接" : "正在连接控机台")
                            .font(.system(size: 11, weight: .medium))
                            .foregroundStyle(p.primaryText)
                    }
                    Text(state.screenActive ? "ScreenCaptureKit 实时中" : "等待屏幕录制权限")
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
            .overlay(
                RoundedRectangle(cornerRadius: 10)
                    .stroke(active ? p.border : Color.clear, lineWidth: 1)
            )
            .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
    }
}

// MARK: - Top Navbar (mirrors website Navbar.tsx)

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
                Text(store.lastSyncText + " · 纯原生 SwiftUI（零 WKWebView）")
                    .font(.system(size: 10.5))
                    .foregroundStyle(p.secondaryText)
            }

            Spacer()

            // Quick status pill
            Button {
                store.selectedTab = .macConsole
            } label: {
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

            // Theme toggle (#141413 dark <-> #F4F3EE warm cream light)
            Button {
                withAnimation(.easeInOut(duration: 0.16)) {
                    store.isDarkMode.toggle()
                }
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
            .help(store.isDarkMode ? "切换到暖米白浅色" : "切换到深色")

            // Language toggle
            Button {
                store.lang = (store.lang == "zh") ? "en" : "zh"
            } label: {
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

            // Sync with cloud backend
            Button {
                Task { await store.refreshAllFromCloud() }
            } label: {
                Image(systemName: "arrow.clockwise")
                    .font(.system(size: 12))
                    .foregroundStyle(p.primaryText)
                    .frame(width: 28, height: 28)
                    .background(p.surface)
                    .overlay(Circle().stroke(p.border, lineWidth: 1))
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .help("与云端网页同步数据")
        }
        .padding(.horizontal, 20)
        .frame(height: 54)
        .background(p.canvas)
    }
}

// MARK: - Home View (mirrors OneHome.tsx)

struct OneHomeNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                // Hero header + Clock & Weather row
                HStack(alignment: .center, spacing: 16) {
                    VStack(alignment: .leading, spacing: 8) {
                        OneBrandMark(palette: p, fontSize: 32, showSubtitle: true)
                        Text(store.isZH ? "你的原生桌面空间 · 与网页版云端实时互通" : "Your native desktop space · synced with web cloud")
                            .font(.system(size: 13))
                            .foregroundStyle(p.secondaryText)
                    }
                    Spacer()
                    // HomeClockWidget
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

                // SpiritCommandBar (mirrors website command bar)
                HStack(spacing: 10) {
                    Image(systemName: "sparkles")
                        .foregroundStyle(p.accent)
                    TextField(
                        store.isZH ? "向 EARTH ONE 或 J.A.R.V.I.S. 发指令（例如：打开照片、检查内存、搜一本书）" : "Ask EARTH ONE or J.A.R.V.I.S. anything...",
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

                // 3-card dashboard row (Daily Study Plaque, Live Mac Console Card, Continue Widget)
                HStack(spacing: 14) {
                    dashboardCard(
                        p: p,
                        icon: "desktopcomputer",
                        title: "J.A.R.V.I.S. 控机台",
                        metric: state.cloudConnected ? "已连接 · 原生控制" : "连接中",
                        subtitle: state.screenActive ? "ScreenCaptureKit 实时流 \(state.frameCount) 帧" : "点击授权屏幕录制与辅助功能",
                        tint: state.cloudConnected ? .green : .orange
                    ) {
                        store.selectedTab = .macConsole
                    }

                    dashboardCard(
                        p: p,
                        icon: "character.book.closed.fill",
                        title: "每日词汇 · 语言中心",
                        metric: "今日复习",
                        subtitle: "阿语 / 英语 / 中文 FSRS 记忆曲线",
                        tint: p.accent
                    ) {
                        store.selectedTab = .arabicLearning
                    }

                    dashboardCard(
                        p: p,
                        icon: "books.vertical.fill",
                        title: "继续阅读 · 图书馆",
                        metric: "\(max(store.articles.count, 3)) 篇馆藏",
                        subtitle: "与网页版书架进度云端同步",
                        tint: .purple
                    ) {
                        store.selectedTab = .library
                    }
                }

                // Bookshelf / Quick modules grid
                VStack(alignment: .leading, spacing: 10) {
                    Text(store.isZH ? "快捷空间" : "Quick Spaces")
                        .font(.system(size: 13.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 155), spacing: 12)], spacing: 12) {
                        ForEach(EarthOneTab.primaryNav.filter { $0 != .globe }) { tab in
                            Button {
                                store.selectedTab = tab
                            } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: tab.icon)
                                        .font(.system(size: 15))
                                        .foregroundStyle(p.accent)
                                        .frame(width: 30, height: 30)
                                        .background(p.accent.opacity(0.14))
                                        .clipShape(RoundedRectangle(cornerRadius: 8))
                                    VStack(alignment: .leading, spacing: 2) {
                                        Text(store.isZH ? tab.titleZH : tab.titleEN)
                                            .font(.system(size: 13, weight: .medium))
                                            .foregroundStyle(p.primaryText)
                                        Text("原生视图")
                                            .font(.system(size: 10))
                                            .foregroundStyle(p.secondaryText)
                                    }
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
                    Image(systemName: icon)
                        .foregroundStyle(tint)
                        .font(.system(size: 15))
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.system(size: 11))
                        .foregroundStyle(p.secondaryText)
                }
                Text(title)
                    .font(.system(size: 12))
                    .foregroundStyle(p.secondaryText)
                Text(metric)
                    .font(.system(size: 18, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Text(subtitle)
                    .font(.system(size: 11))
                    .foregroundStyle(p.secondaryText)
                    .lineLimit(1)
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
        let f = DateFormatter()
        f.dateFormat = "HH:mm"
        return f.string(from: date)
    }

    private func formattedDate(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "M月d日 EEEE"
        f.locale = Locale(identifier: "zh_CN")
        return f.string(from: date)
    }
}

// MARK: - Mac Console View (mirrors MacConsolePage.tsx natively)

struct MacConsoleNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                // Status header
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
                        Text(state.cloudStatus + " · 令牌自动配对（无需手动输入）")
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

                // Permissions row
                HStack(spacing: 12) {
                    permissionTile(
                        p: p,
                        title: "屏幕录制（ScreenCaptureKit）",
                        granted: state.hasScreenPerm,
                        action: { state.openScreenRecordingSettings() }
                    )
                    permissionTile(
                        p: p,
                        title: "辅助功能（鼠键与窗口控制）",
                        granted: state.hasAxPerm,
                        action: { state.openAccessibilitySettings() }
                    )
                }

                // Live ScreenCaptureKit preview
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
                        RoundedRectangle(cornerRadius: 14)
                            .fill(Color.black.opacity(0.9))
                            .frame(height: 290)
                        if let img = state.previewImage {
                            Image(nsImage: img)
                                .resizable()
                                .aspectRatio(contentMode: .fit)
                                .frame(height: 282)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        } else {
                            VStack(spacing: 8) {
                                Image(systemName: "video.slash")
                                    .font(.system(size: 28))
                                    .foregroundStyle(.secondary)
                                Text(state.screenStatus)
                                    .font(.system(size: 12))
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                .padding(16)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                // Quick commands (exact presets from MacConsolePage.tsx)
                VStack(alignment: .leading, spacing: 10) {
                    Text(store.isZH ? "常用控机指令" : "Quick Commands")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.primaryText)

                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 8)], spacing: 8) {
                        ForEach(EarthOneQuickCommand.presets) { preset in
                            Button {
                                state.commandText = preset.cmd
                                state.runCommand()
                            } label: {
                                HStack(spacing: 6) {
                                    Image(systemName: preset.icon)
                                        .font(.system(size: 12))
                                        .foregroundStyle(p.accent)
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
                        TextField("输入任意本机操控指令（如：打开微信、检查电池、看看当前屏幕）", text: $state.commandText)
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
                            Button("停止") { state.stopCommand() }
                                .buttonStyle(.borderedProminent)
                                .tint(.red)
                        } else {
                            Button("执行") { state.runCommand() }
                                .buttonStyle(.borderedProminent)
                                .tint(p.accent)
                        }
                    }
                }
                .padding(16)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 16).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 16))

                // Execution logs
                VStack(alignment: .leading, spacing: 8) {
                    Text("实时执行日志")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    VStack(alignment: .leading, spacing: 4) {
                        ForEach(Array(state.logs.enumerated()), id: \.offset) { _, line in
                            Text(line)
                                .font(.system(size: 11.5, design: .monospaced))
                                .foregroundStyle(p.secondaryText)
                                .frame(maxWidth: .infinity, alignment: .leading)
                        }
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
                    Text(title)
                        .font(.system(size: 12.5, weight: .semibold))
                        .foregroundStyle(p.primaryText)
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

// MARK: - AI Center (native chat)

struct AiHubNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 12) {
                    ForEach(store.aiMessages) { msg in
                        HStack {
                            if msg.isUser { Spacer(minLength: 80) }
                            Text(msg.text)
                                .font(.system(size: 13.5))
                                .foregroundStyle(msg.isUser ? Color.black : p.primaryText)
                                .padding(.horizontal, 14)
                                .padding(.vertical, 10)
                                .background(msg.isUser ? p.accent : p.surfaceElevated)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 14)
                                        .stroke(msg.isUser ? Color.clear : p.border, lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 14))
                            if !msg.isUser { Spacer(minLength: 80) }
                        }
                    }
                }
                .padding(20)
            }

            HStack(spacing: 10) {
                TextField("给 AI 中心 / J.A.R.V.I.S. 发消息...", text: $store.aiInput)
                    .textFieldStyle(.plain)
                    .font(.system(size: 13.5))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(p.surfaceElevated)
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                    .onSubmit { store.sendAIMessage(store.aiInput, jarvisState: state) }

                Button {
                    store.sendAIMessage(store.aiInput, jarvisState: state)
                } label: {
                    Image(systemName: "arrow.up.circle.fill")
                        .font(.system(size: 28))
                        .foregroundStyle(p.accent)
                }
                .buttonStyle(.plain)
            }
            .padding(16)
            .background(p.sidebar)
        }
    }
}

// MARK: - Library Native View

struct LibraryNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("图书馆（与网页版实时同步）")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    Spacer()
                    Button("浏览器打开完整阅读器") { store.openInBrowser(path: "/?tab=library") }
                        .controlSize(.small)
                }

                if store.articles.isEmpty {
                    emptyCloudCard(p: p, icon: "books.vertical", title: "当前暂无云端文章缓存", subtitle: "点击右上角刷新同步，或登录账号后查看你的完整书架。")
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 240), spacing: 12)], spacing: 12) {
                        ForEach(store.articles) { art in
                            VStack(alignment: .leading, spacing: 6) {
                                Text(art.category ?? "精选")
                                    .font(.system(size: 10, weight: .semibold))
                                    .foregroundStyle(p.accent)
                                Text(art.title ?? "未命名文章")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(p.primaryText)
                                Text(art.summary ?? "与网页版图书馆内容同步")
                                    .font(.system(size: 12))
                                    .foregroundStyle(p.secondaryText)
                                    .lineLimit(2)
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
            .padding(22)
        }
    }
}

// MARK: - Language Center Native View

struct LanguageCenterNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    private let sampleWords = [
        ("سلام", "Salām", "和平 / 你好"),
        ("نور", "Nūr", "光亮 / 灯"),
        ("كتاب", "Kitāb", "书本"),
        ("رحلة", "Riḥla", "旅程")
    ]

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("语言中心 · 每日词汇")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 200), spacing: 12)], spacing: 12) {
                    ForEach(sampleWords, id: \.0) { word in
                        VStack(alignment: .leading, spacing: 6) {
                            Text(word.0)
                                .font(.system(size: 26, weight: .semibold))
                                .foregroundStyle(p.primaryText)
                            Text(word.1)
                                .font(.system(size: 12, weight: .medium))
                                .foregroundStyle(p.accent)
                            Text(word.2)
                                .font(.system(size: 12.5))
                                .foregroundStyle(p.secondaryText)
                        }
                        .padding(16)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(p.surface)
                        .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                        .clipShape(RoundedRectangle(cornerRadius: 14))
                    }
                }
            }
            .padding(22)
        }
    }
}

// MARK: - Live Translate Native View

struct InterpreterNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 14) {
            HStack {
                Text("实时翻译")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                Spacer()
                Text(store.translateDirection)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(p.accent)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(p.surface)
                    .clipShape(Capsule())
            }
            HStack(spacing: 14) {
                TextEditor(text: $store.translateSource)
                    .font(.system(size: 14))
                    .padding(10)
                    .background(p.surface)
                    .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                    .clipShape(RoundedRectangle(cornerRadius: 14))
                VStack(alignment: .leading) {
                    Text(store.translateResult.isEmpty ? "翻译结果将在此实时显示" : store.translateResult)
                        .font(.system(size: 14))
                        .foregroundStyle(p.secondaryText)
                    Spacer()
                }
                .padding(14)
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                .background(p.surfaceElevated)
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 14))
            }
        }
        .padding(22)
    }
}

// MARK: - Messages Native View (mirrors GlobalMessenger)

struct MessagesNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                Text("会话列表")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                    .padding(.horizontal, 14)
                    .padding(.top, 14)

                if store.conversations.isEmpty {
                    Text("暂无会话（登录云端后自动同步网页版消息）")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                        .padding(14)
                    Spacer()
                } else {
                    List(store.conversations, selection: $store.selectedConversationId) { conv in
                        VStack(alignment: .leading, spacing: 2) {
                            Text(conv.name ?? "会话")
                                .font(.system(size: 13, weight: .medium))
                            Text(conv.lastMessage ?? "暂无消息")
                                .font(.system(size: 11))
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                        .padding(.vertical, 4)
                    }
                    .listStyle(.plain)
                }
            }
            .frame(width: 260)
            .background(p.sidebar)

            Rectangle().fill(p.border).frame(width: 1)

            VStack {
                Spacer()
                emptyCloudCard(p: p, icon: "message.fill", title: "原生通讯中心", subtitle: "与网页版共用 /api/conversations 实时接口")
                Spacer()
            }
            .padding(24)
            .frame(maxWidth: .infinity)
        }
    }
}

// MARK: - Knowledge Native View

struct KnowledgeNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text("知识星图 · 全球节点")
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(p.primaryText)
                if store.countryStats.isEmpty {
                    emptyCloudCard(p: p, icon: "point.3.connected.trianglepath.dotted", title: "正在等待云端星图统计", subtitle: "点击右上角刷新同步 /api/globe/countries")
                } else {
                    LazyVGrid(columns: [GridItem(.adaptive(minimum: 160), spacing: 10)], spacing: 10) {
                        ForEach(store.countryStats) { stat in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(stat.name ?? "节点")
                                    .font(.system(size: 13, weight: .semibold))
                                    .foregroundStyle(p.primaryText)
                                Text("\(stat.count ?? 0) 个活跃记录")
                                    .font(.system(size: 11))
                                    .foregroundStyle(p.accent)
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

// MARK: - Search Native View

struct SearchNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack(alignment: .leading, spacing: 16) {
            Text("统一搜索中心")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(p.primaryText)
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(p.secondaryText)
                TextField("搜索文章、功能、或直接输入 Mac 指令...", text: $store.searchQuery)
                    .textFieldStyle(.plain)
                    .font(.system(size: 14))
                    .foregroundStyle(p.primaryText)
                    .onSubmit {
                        if !store.searchQuery.isEmpty {
                            store.selectedTab = .aihub
                            store.sendAIMessage(store.searchQuery, jarvisState: state)
                        }
                    }
            }
            .padding(14)
            .background(p.surfaceElevated)
            .overlay(RoundedRectangle(cornerRadius: 14).stroke(p.border, lineWidth: 1))
            .clipShape(RoundedRectangle(cornerRadius: 14))
            Spacer()
        }
        .padding(22)
    }
}

// MARK: - Calls Native View

struct CallNativeView: View {
    @ObservedObject var store: EarthOneAppStore
    @ObservedObject var state: JarvisAppState

    var body: some View {
        let p = store.palette
        VStack {
            Spacer()
            emptyCloudCard(
                p: p,
                icon: "phone.fill",
                title: "实时通话",
                subtitle: state.cloudConnected ? "控机台与实时语音通道已就绪，随时可连接。" : "正在连接云端信令服务..."
            )
            Spacer()
        }
        .padding(24)
    }
}

// MARK: - Settings & Profile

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

                VStack(alignment: .leading, spacing: 6) {
                    Text("客户端架构")
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(p.primaryText)
                    Text("EARTH ONE v7.0.0 · 100% 纯原生 SwiftUI（已移除 WebKit / WKWebView 套壳）")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                    Text("云端接口：https://\(JarvisConfig.loadCloudHost())")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                    Text("本机控机令牌：已自动生成并保存在 ~/.one-jarvis/bridge-token.txt")
                        .font(.system(size: 12))
                        .foregroundStyle(p.secondaryText)
                }
                .padding(14)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(p.surface)
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(p.border, lineWidth: 1))
                .clipShape(RoundedRectangle(cornerRadius: 12))
            }
            .padding(22)
        }
    }
}

struct ProfileNativeView: View {
    @ObservedObject var store: EarthOneAppStore

    var body: some View {
        let p = store.palette
        VStack(spacing: 14) {
            Spacer()
            OneBrandMark(palette: p, fontSize: 28)
            Text(store.currentUser?.displayName ?? store.currentUser?.username ?? "EARTH ONE 访客")
                .font(.system(size: 18, weight: .semibold))
                .foregroundStyle(p.primaryText)
            Text(store.authMessage)
                .font(.system(size: 12.5))
                .foregroundStyle(p.secondaryText)
            Button("与云端同步状态") {
                Task { await store.refreshAllFromCloud() }
            }
            .buttonStyle(.borderedProminent)
            .tint(p.accent)
            Spacer()
        }
        .frame(maxWidth: .infinity)
    }
}

private func emptyCloudCard(p: EarthOnePalette, icon: String, title: String, subtitle: String) -> some View {
    VStack(spacing: 10) {
        Image(systemName: icon)
            .font(.system(size: 28))
            .foregroundStyle(p.accent)
        Text(title)
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(p.primaryText)
        Text(subtitle)
            .font(.system(size: 12.5))
            .foregroundStyle(p.secondaryText)
            .multilineTextAlignment(.center)
    }
    .padding(28)
    .frame(maxWidth: 460)
    .background(p.surface)
    .overlay(RoundedRectangle(cornerRadius: 18).stroke(p.border, lineWidth: 1))
    .clipShape(RoundedRectangle(cornerRadius: 18))
}
