import Foundation
import SwiftUI
import WebKit
import AppKit

final class EarthOneWebModel: ObservableObject {
    @Published var isLoading: Bool = false
    @Published var canGoBack: Bool = false
    @Published var canGoForward: Bool = false
    @Published var currentURL: String = ""
    @Published var pageTitle: String = "EARTH ONE"
    @Published var selectedTab: Int = 0

    weak var webView: WKWebView?

    func goBack() { webView?.goBack() }
    func goForward() { webView?.goForward() }
    func reload() { webView?.reload() }
    func loadHome(host: String) {
        if let url = URL(string: "https://\(host)") {
            webView?.load(URLRequest(url: url))
        }
    }
    func openInBrowser() {
        if let raw = webView?.url?.absoluteString, let url = URL(string: raw) {
            NSWorkspace.shared.open(url)
        }
    }
}

struct EarthOneWebView: NSViewRepresentable {
    let urlString: String
    @ObservedObject var model: EarthOneWebModel

    func makeCoordinator() -> Coordinator {
        Coordinator(model: model)
    }

    func makeNSView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.preferences.javaScriptCanOpenWindowsAutomatically = true
        config.mediaTypesRequiringUserActionForPlayback = []

        let prefs = WKWebpagePreferences()
        prefs.allowsContentJavaScript = true
        config.defaultWebpagePreferences = prefs

        // Auto-pair the embedded 控机台 (Control Console) with this Mac's live bridge token before page scripts run!
        let token = JarvisConfig.loadOrCreateBridgeToken()
        if token.count >= 16,
           let escaped = try? JSONSerialization.data(withJSONObject: [token]),
           let arrStr = String(data: escaped, encoding: .utf8) {
            let js = "try{const t=(\(arrStr))[0];if(t&&window.localStorage){window.localStorage.setItem('one_jarvis_bridge_token',t);}}catch(e){}"
            let script = WKUserScript(source: js, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            config.userContentController.addUserScript(script)
        }

        let wv = WKWebView(frame: .zero, configuration: config)
        wv.navigationDelegate = context.coordinator
        wv.uiDelegate = context.coordinator
        wv.allowsBackForwardNavigationGestures = true
        wv.customUserAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15 EarthOneNative/6.1"

        model.webView = wv
        if let url = URL(string: urlString) {
            wv.load(URLRequest(url: url))
        }
        return wv
    }

    func updateNSView(_ nsView: WKWebView, context: Context) {
        // Navigation is managed by the model methods so SwiftUI re-renders do not reset the page.
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate {
        let model: EarthOneWebModel

        init(model: EarthOneWebModel) {
            self.model = model
        }

        private func syncState(_ webView: WKWebView) {
            DispatchQueue.main.async {
                self.model.isLoading = webView.isLoading
                self.model.canGoBack = webView.canGoBack
                self.model.canGoForward = webView.canGoForward
                self.model.currentURL = webView.url?.absoluteString ?? ""
                if let t = webView.title, !t.isEmpty {
                    self.model.pageTitle = t
                }
            }
        }

        func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
            syncState(webView)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            syncState(webView)
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            syncState(webView)
        }

        func webView(
            _ webView: WKWebView,
            createWebViewWith configuration: WKWebViewConfiguration,
            for navigationAction: WKNavigationAction,
            windowFeatures: WKWindowFeatures
        ) -> WKWebView? {
            if let url = navigationAction.request.url {
                if navigationAction.targetFrame == nil {
                    webView.load(URLRequest(url: url))
                }
            }
            return nil
        }

        @available(macOS 12.0, *)
        func webView(
            _ webView: WKWebView,
            requestMediaCapturePermissionFor origin: WKSecurityOrigin,
            initiatedByFrame frame: WKFrameInfo,
            type: WKMediaCaptureType,
            decisionHandler: @escaping (WKPermissionDecision) -> Void
        ) {
            decisionHandler(.grant)
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptAlertPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping () -> Void
        ) {
            let alert = NSAlert()
            alert.messageText = "EARTH ONE"
            alert.informativeText = message
            alert.addButton(withTitle: "确定")
            alert.runModal()
            completionHandler()
        }

        func webView(
            _ webView: WKWebView,
            runJavaScriptConfirmPanelWithMessage message: String,
            initiatedByFrame frame: WKFrameInfo,
            completionHandler: @escaping (Bool) -> Void
        ) {
            let alert = NSAlert()
            alert.messageText = "EARTH ONE"
            alert.informativeText = message
            alert.addButton(withTitle: "确定")
            alert.addButton(withTitle: "取消")
            completionHandler(alert.runModal() == .alertFirstButtonReturn)
        }
    }
}
