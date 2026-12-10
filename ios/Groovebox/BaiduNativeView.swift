import SwiftUI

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
            .onDisappear { model.leave() }
            .confirmationDialog("断开百度网盘并清除本机应用凭据？已导入的本地音乐会保留。", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("断开并清除凭据", role: .destructive) { model.disconnect() }
                Button("取消", role: .cancel) {}
            }
        }
    }
}
