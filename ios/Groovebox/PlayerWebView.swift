import SwiftUI
import WebKit
import UIKit

@MainActor
final class BrowserSession: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    @Published private(set) var server: ServerAddress?
    @Published private(set) var generation = UUID()
    @Published private(set) var loading = false
    @Published var pageError: String?
    @Published var downloadNotice: String?
    @Published private(set) var files: [URL] = []
    private(set) var webView: WKWebView?
    private var destinations: [ObjectIdentifier: URL] = [:]
    private var mainNavigation: WKNavigation?
    private var loadGeneration = UUID()
    private var loadTimeout: Task<Void, Never>?
    private let settingsKey = "groovebox.ios.server.v1"
    private var downloadDirectory: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Downloads", isDirectory: true)
    }

    override init() {
        super.init()
        if let saved = UserDefaults.standard.string(forKey: settingsKey), let address = try? ServerAddress(saved) {
            open(address)
        }
    }

    func connect(_ input: String) throws {
        let address = try ServerAddress(input)
        UserDefaults.standard.set(address.url.absoluteString, forKey: settingsKey)
        open(address)
    }

    private func open(_ address: ServerAddress) {
        // Replacing the view stops the previous server. Website storage persists
        // per origin using WebKit's default store, never a non-persistent store.
        endMainLoad()
        webView?.stopLoading()
        webView?.navigationDelegate = nil
        webView?.uiDelegate = nil
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .default()
        configuration.allowsInlineMediaPlayback = true
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        view.allowsBackForwardNavigationGestures = true
        webView = view
        server = address
        generation = UUID()
        retry()
    }

    deinit { loadTimeout?.cancel() }

    func retry() {
        guard let server, let webView else { return }
        endMainLoad()
        webView.stopLoading()
        pageError = nil
        loading = true
        let request = URLRequest(url: server.url, timeoutInterval: 20)
        if let navigation = webView.load(request) {
            beginMainLoad(navigation, in: webView)
        } else {
            loading = false
            pageError = "无法启动连接，请重试或更换服务器地址。"
        }
    }

    private func beginMainLoad(_ navigation: WKNavigation, in view: WKWebView) {
        loadTimeout?.cancel()
        let token = UUID()
        loadGeneration = token
        mainNavigation = navigation
        loading = true
        pageError = nil
        loadTimeout = Task { @MainActor [weak self, weak view] in
            do { try await Task.sleep(nanoseconds: 20_000_000_000) }
            catch { return }
            guard !Task.isCancelled, let self, let view,
                  self.webView === view, self.loadGeneration == token, self.loading else { return }
            self.endMainLoad()
            self.pageError = "连接超时，请检查服务器是否可达，或更换服务器地址后重试。"
            view.stopLoading()
            #if DEBUG
            print("[GrooveboxServer] main-load timeout")
            #endif
        }
    }

    private func endMainLoad() {
        loadTimeout?.cancel()
        loadTimeout = nil
        loadGeneration = UUID()
        mainNavigation = nil
        loading = false
    }

    private func isCurrent(_ view: WKWebView, navigation: WKNavigation?) -> Bool {
        guard webView === view, let navigation, let mainNavigation else { return false }
        return navigation === mainNavigation
    }

    private func external(_ url: URL) {
        guard ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.user == nil, url.password == nil else { return }
        UIApplication.shared.open(url)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard self.webView === webView, let url = action.request.url, let server else { decisionHandler(.cancel); return }
        if server.containsBlob(url) {
            // WebKit supports synthesized blob WKDownloads. No base64 bridge,
            // injected script or native access to the page's credentials.
            decisionHandler(.download)
        } else if server.contains(url) {
            if action.shouldPerformDownload { decisionHandler(.download) }
            else if action.targetFrame == nil {
                webView.load(action.request)
                decisionHandler(.cancel)
            } else { decisionHandler(.allow) }
        } else if action.targetFrame?.isMainFrame == false,
                  url.scheme?.lowercased() == "https", url.user == nil, url.password == nil {
            // Embedded HTTPS media (for example YouTube) stays a subframe.
            decisionHandler(.allow)
        } else {
            if action.targetFrame?.isMainFrame != false { external(url) }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard self.webView === webView, let url = response.response.url, let server else { decisionHandler(.cancel); return }
        if !response.isForMainFrame, url.scheme?.lowercased() == "https", url.user == nil, url.password == nil {
            decisionHandler(response.canShowMIMEType ? .allow : .cancel)
            return
        }
        guard server.contains(url) || server.containsBlob(url) else { decisionHandler(.cancel); return }
        if response.isForMainFrame, let http = response.response as? HTTPURLResponse, http.statusCode >= 400 {
            endMainLoad()
            pageError = "服务器返回 HTTP \(http.statusCode)。请检查部署或更换服务器地址。"
            decisionHandler(.cancel)
        } else {
            let attachment = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
            decisionHandler(!response.canShowMIMEType || attachment ? .download : .allow)
        }
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard self.webView === webView, let navigation else { return }
        if !isCurrent(webView, navigation: navigation) { beginMainLoad(navigation, in: webView) }
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard isCurrent(webView, navigation: navigation) else { return }
        endMainLoad()
        pageError = nil
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error, in: webView, navigation: navigation)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error, in: webView, navigation: navigation)
    }
    private func failed(_ error: Error, in view: WKWebView, navigation: WKNavigation?) {
        guard isCurrent(view, navigation: navigation) else { return }
        let failure = error as NSError
        #if DEBUG
        print("[GrooveboxServer] main-load error: \(failure.domain) \(failure.code)")
        #endif
        // A replaced navigation may be normally cancelled. An unexpected cancel
        // leaves its bounded timer active, so it cannot spin indefinitely.
        guard !(failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled) else { return }
        endMainLoad()
        pageError = error.localizedDescription
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard self.webView === webView else { return }
        endMainLoad()
        pageError = "播放器进程已停止，请点击重试。"
    }
    // Default TLS validation is retained. No certificate bypass or ATS exception.
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        guard self.webView === webView else { return }
        download.delegate = self
        endMainLoad()
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        guard self.webView === webView else { return }
        download.delegate = self
        endMainLoad()
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        do {
            try FileManager.default.createDirectory(at: downloadDirectory, withIntermediateDirectories: true)
            let destination = downloadDirectory.appendingPathComponent(DownloadFilename.make(suggestedFilename))
            destinations[ObjectIdentifier(download)] = destination
            completionHandler(destination)
        } catch { downloadNotice = error.localizedDescription; completionHandler(nil) }
    }
    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        // Remote downloads must remain on the configured secure server origin.
        let allowed = request.url.map { server?.contains($0) == true } ?? false
        decisionHandler(allowed ? .allow : .cancel)
        if !allowed { downloadNotice = "下载重定向到外部地址，已停止。请从浏览器处理该外部下载。" }
    }
    func downloadDidFinish(_ download: WKDownload) {
        guard let url = destinations.removeValue(forKey: ObjectIdentifier(download)) else { return }
        refreshFiles()
        downloadNotice = "已保存“\(url.lastPathComponent)”。请打开顶部“本地下载”，分享并保存到“文件”。"
    }
    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        if let url = destinations.removeValue(forKey: ObjectIdentifier(download)) { try? FileManager.default.removeItem(at: url) }
        downloadNotice = "下载失败：" + error.localizedDescription
        refreshFiles()
    }
    private func present(_ alert: UIAlertController) {
        let scene = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first { $0.activationState == .foregroundActive }
        var controller = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController
        while let presented = controller?.presentedViewController { controller = presented }
        controller?.present(alert, animated: true)
    }
    private func trusted(_ frame: WKFrameInfo) -> Bool {
        frame.request.url.map { server?.contains($0) == true } ?? false
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard trusted(frame) else { completionHandler(); return }
        let alert = UIAlertController(title: "Groovebox", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        present(alert)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard trusted(frame) else { completionHandler(false); return }
        let alert = UIAlertController(title: "Groovebox", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        present(alert)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        guard trusted(frame) else { completionHandler(nil); return }
        let alert = UIAlertController(title: "Groovebox", message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        present(alert)
    }

    func refreshFiles() {
        files = ((try? FileManager.default.contentsOfDirectory(at: downloadDirectory, includingPropertiesForKeys: nil)) ?? [])
            .filter { !destinations.values.contains($0) }.sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
}

struct PlayerWebView: UIViewRepresentable {
    @ObservedObject var session: BrowserSession
    func makeUIView(context: Context) -> WKWebView { session.webView! }
    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
