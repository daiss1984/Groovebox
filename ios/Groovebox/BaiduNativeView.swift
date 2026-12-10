import SwiftUI

@MainActor
private final class BaiduNativeModel: ObservableObject {
    @Published var appKey = ""
    @Published var secret = ""
    @Published var connected = false
    @Published var busy = false
    @Published var message: String?
    @Published var grant: BaiduNativeGrant?
    @Published var path = "/"
    @Published var files: [BaiduNativeFile] = []
    @Published var nextOffset: Int?
    private var client: BaiduNativeClient?
    private var operation: Task<Void, Never>?

    init() {
        do { client = try BaiduNativeClient() }
        catch { message = "无法读取本机安全凭据，可点“断开并清除凭据”后重新连接。" }
    }
    func restore() async {
        guard let client else { return }
        connected = await client.isConnected()
        if connected { load("/") }
    }
    private func report(_ error: Error) {
        guard !Task.isCancelled, !(error is CancellationError) else { return }
        // Never forward Foundation errors that can contain an access-token URL.
        message = (error as? BaiduNativeError)?.errorDescription ?? "操作未完成，请稍后重试。"
    }
    func connect() {
        guard let client else { return }
        operation?.cancel(); busy = true; message = nil
        let key = appKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let password = secret.trimmingCharacters(in: .whitespacesAndNewlines)
        operation = Task {
            defer { if !Task.isCancelled { busy = false } }
            do {
                let started = try await client.beginAuthorization(appKey: key, secret: password)
                try Task.checkCancellation()
                appKey = ""; secret = ""; grant = started
                try await client.completeAuthorization(started)
                try Task.checkCancellation()
                connected = true; grant = nil; busy = false
                load("/")
            } catch { report(error); if !Task.isCancelled { grant = nil } }
        }
    }
    func cancel() {
        operation?.cancel(); operation = nil; busy = false; grant = nil
    }
    func disconnect() {
        cancel()
        operation = Task {
            do {
                if let client { try await client.disconnect() }
                else { try BaiduKeychainVault().clear(); client = try BaiduNativeClient() }
                try Task.checkCancellation()
                connected = false; files = []; nextOffset = nil; path = "/"; message = nil
                appKey = ""; secret = ""
            } catch { report(error) }
        }
    }
    func load(_ directory: String, more: Bool = false) {
        guard let client else { return }
        let offset = more ? nextOffset : 0
        guard let offset else { return }
        operation?.cancel(); busy = true; message = nil
        operation = Task {
            defer { if !Task.isCancelled { busy = false } }
            do {
                let page = try await client.list(path: directory, offset: offset)
                try Task.checkCancellation()
                if more {
                    let existing = Set(files.map(\.id))
                    // A repeated full page must not create an endless "load more" loop.
                    guard page.files.isEmpty || page.files.contains(where: { !existing.contains($0.id) }) else { throw BaiduNativeError.response }
                    files += page.files.filter { !existing.contains($0.id) }
                } else { files = page.files; path = directory }
                nextOffset = page.nextOffset
            } catch { report(error) }
        }
    }
    func download(_ file: BaiduNativeFile, onDownload: @escaping @MainActor (URL, String) async throws -> Void) {
        guard let client else { return }
        operation?.cancel(); busy = true; message = "正在下载原文件：" + file.name
        operation = Task {
            defer { if !Task.isCancelled { busy = false } }
            do {
                let url = try await client.download(file)
                defer { BaiduNativeClient.removeTemporaryDownload(url) }
                try Task.checkCancellation()
                try await onDownload(url, file.name)
                try Task.checkCancellation()
                message = "已保存到本地音乐并开始播放。"
            } catch { report(error) }
        }
    }
    var parent: String { let result = (path as NSString).deletingLastPathComponent; return result.isEmpty ? "/" : result }
}

struct BaiduNativeView: View {
    let onDownload: @MainActor (URL, String) async throws -> Void
    @StateObject private var model = BaiduNativeModel()
    @Environment(\.openURL) private var openURL
    @State private var confirmDisconnect = false

    var body: some View {
        NavigationStack {
            List {
                if !model.connected {
                    Section("连接百度网盘") {
                        Text("直接连接百度官方服务，无需自建服务器。请使用自己的网盘开放平台应用；凭据仅保存在此设备的钥匙串。")
                        TextField("AppKey", text: $model.appKey)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("baidu-app-key")
                        SecureField("SecretKey", text: $model.secret)
                            .textInputAutocapitalization(.never).autocorrectionDisabled()
                            .accessibilityIdentifier("baidu-app-secret")
                        Button("获取设备授权码") { model.connect() }
                            .disabled(model.busy || model.appKey.isEmpty || model.secret.isEmpty)
                    }
                }
                if let grant = model.grant {
                    Section("完成设备授权") {
                        Text("设备码：" + grant.userCode).font(.title2.monospaced()).textSelection(.enabled)
                        Button("打开百度官方授权页面") { openURL(grant.verificationURL) }
                        Text("在百度页面输入设备码并同意授权，然后返回此 App。会按百度规定的间隔自动检查；授权码过期后请重新获取。")
                        Button("取消授权", role: .cancel) { model.cancel() }
                    }
                }
                if model.connected {
                    Section {
                        Text(model.path).font(.caption).textSelection(.enabled)
                        if model.path != "/" { Button("返回上一级") { model.load(model.parent) }.disabled(model.busy) }
                        Button("刷新目录") { model.load(model.path) }.disabled(model.busy)
                    }
                    Section("网盘目录与音乐") {
                        ForEach(model.files.filter { $0.isDirectory || $0.isAudio }) { file in
                            if file.isDirectory {
                                Button { model.load(file.path) } label: { Label(file.name, systemImage: "folder") }
                                    .disabled(model.busy)
                            } else {
                                VStack(alignment: .leading, spacing: 6) {
                                    Text(file.name).lineLimit(3)
                                    Text(ByteCountFormatter.string(fromByteCount: Int64(clamping: file.size), countStyle: .file))
                                        .font(.caption).foregroundStyle(.secondary)
                                    Button("下载并播放") { model.download(file, onDownload: onDownload) }.disabled(model.busy)
                                }
                            }
                        }
                        if model.files.isEmpty && !model.busy { Text("此目录为空。") }
                        if model.nextOffset != nil { Button("加载更多") { model.load(model.path, more: true) }.disabled(model.busy) }
                    }
                }
                if model.busy { Section { ProgressView(model.grant == nil ? "正在处理…" : "等待百度授权…") } }
                if let message = model.message { Section { Text(message).textSelection(.enabled) } }
                Section {
                    Text("下载保留原文件，不转码。下载速度由百度网盘和网络决定；部分音乐格式可能不受 iOS 支持。下载期间请保持 App 在前台。")
                        .font(.footnote).foregroundStyle(.secondary)
                    Button("断开并清除凭据", role: .destructive) { confirmDisconnect = true }
                    if model.busy && model.grant == nil { Button("取消当前操作", role: .cancel) { model.cancel() } }
                }
            }
            .navigationTitle("百度网盘")
            .task { await model.restore() }
            .onDisappear { model.cancel() }
            .confirmationDialog("断开百度网盘并清除本机应用凭据？已导入的本地音乐会保留。", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("断开并清除凭据", role: .destructive) { model.disconnect() }
                Button("取消", role: .cancel) {}
            }
        }
    }
}
