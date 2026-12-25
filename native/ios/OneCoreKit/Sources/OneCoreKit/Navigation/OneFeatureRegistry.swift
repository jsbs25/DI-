import Foundation

public enum OneMigrationStatus: String, Sendable, CaseIterable {
    case nativeVerified
    case apiConnectedPartial
    case foundationReady
    case notMigrated
}

public struct OneModuleDescriptor: Sendable, Equatable, Identifiable {
    public let id: String
    public let title: String
    public let apiPrefix: String
    public let phase: Int
    public let status: OneMigrationStatus

    public init(id: String, title: String, apiPrefix: String, phase: Int, status: OneMigrationStatus) {
        self.id = id
        self.title = title
        self.apiPrefix = apiPrefix
        self.phase = phase
        self.status = status
    }
}

public enum OneFeatureRegistry {
    public static let allModules: [OneModuleDescriptor] = [
        OneModuleDescriptor(id: "core-foundation", title: "基础架构（网络/SSE/认证/隐私隔离）", apiPrefix: "/api/auth", phase: 1, status: .foundationReady),
        OneModuleDescriptor(id: "vpn-wireguard", title: "ONE 系统级 VPN (Mode B)", apiPrefix: "/api/network", phase: 4, status: .apiConnectedPartial),
        OneModuleDescriptor(id: "calls-callkit", title: "CallKit + PushKit 后台来电", apiPrefix: "/api/calls", phase: 4, status: .apiConnectedPartial),
        OneModuleDescriptor(id: "ai-hub", title: "ONE AI 中心 & Sovereign Hub", apiPrefix: "/api/ai", phase: 2, status: .notMigrated),
        OneModuleDescriptor(id: "digital-library", title: "数字图书馆 & EPUB/PDF 阅读器", apiPrefix: "/api/library", phase: 3, status: .notMigrated),
        OneModuleDescriptor(id: "messenger", title: "即时通讯 & 情侣私密空间", apiPrefix: "/api/messenger", phase: 4, status: .notMigrated),
        OneModuleDescriptor(id: "interpreter", title: "同声传译 & 实时字幕", apiPrefix: "/api/ai", phase: 5, status: .notMigrated),
        OneModuleDescriptor(id: "language-intel", title: "语言智能学习中心 (阿语/英语/SRS)", apiPrefix: "/api/learning", phase: 5, status: .notMigrated),
        OneModuleDescriptor(id: "search-media", title: "全网搜索 & 影音媒体中心", apiPrefix: "/api/media", phase: 6, status: .notMigrated),
        OneModuleDescriptor(id: "spatial-boss", title: "3D 地球/乐园/知识星图/Boss后台", apiPrefix: "/api/boss", phase: 6, status: .notMigrated),
    ]
}
