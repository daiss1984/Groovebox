import SwiftUI

struct BaiduNativeView: View {
    let onDownload: @MainActor (URL, String) async throws -> Void
    let onSave: @MainActor (URL, String) async throws -> Void
    @StateObject private var model = BaiduNativeModel()
    @Environment(\.openURL) private var openURL
    @State private var confirmDisconnect = false
    @State private var selected = Set<String>()

    private var audioFiles: [BaiduNativeFile] { model.files.filter(\.isAudio) }
    private var selectedFiles: [BaiduNativeFile] { audioFiles.filter { selected.contains($0.id) } }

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
                        if !audioFiles.isEmpty {
                            HStack {
                                Button("全选音乐") { selected = Set(audioFiles.map(\.id)) }
                                Spacer()
                                Button("清空选择") { selected.removeAll() }.disabled(selected.isEmpty)
                            }.disabled(model.busy)
                            Button("下载所选 \(selectedFiles.count) 首到本机") {
                                model.downloadFiles(selectedFiles, onSave: onSave)
                            }
                            .disabled(model.busy || selectedFiles.isEmpty)
                            .accessibilityIdentifier("baidu-download-selected")
                        }
                        ForEach(model.files.filter { $0.isDirectory || $0.isAudio }) { file in
                            if file.isDirectory {
                                Button { model.load(file.path) } label: { Label(file.name, systemImage: "folder") }
                                    .disabled(model.busy)
                            } else {
                                VStack(alignment: .leading, spacing: 6) {
                                    Button {
                                        if selected.contains(file.id) { selected.remove(file.id) }
                                        else { selected.insert(file.id) }
                                    } label: {
                                        Label(file.name, systemImage: selected.contains(file.id) ? "checkmark.circle.fill" : "circle")
                                            .lineLimit(3)
                                    }
                                    .buttonStyle(.plain).disabled(model.busy)
                                    .accessibilityValue(selected.contains(file.id) ? "已选择" : "未选择")
                                    .accessibilityIdentifier("baidu-select-" + file.id)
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
                if !model.downloads.isEmpty {
                    Section("下载到本机：已保存 \(model.savedCount) / \(model.downloads.count)，失败 \(model.failedCount)") {
                        ForEach(model.downloads) { task in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(task.name).lineLimit(2)
                                Text(task.state.rawValue).font(.caption).foregroundStyle(.secondary)
                                if let detail = task.detail { Text(detail).font(.caption).foregroundStyle(.red) }
                            }
                        }
                        Text("已保存的歌曲在底部“本机音乐”中，可搜索、播放或删除。批量下载不会切换当前播放的歌曲。")
                            .font(.footnote).foregroundStyle(.secondary)
                    }.accessibilityIdentifier("baidu-download-status")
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
            .onChange(of: model.path) { _, _ in selected.removeAll() }
            .onChange(of: model.files.map(\.id)) { _, ids in selected.formIntersection(ids) }
            .confirmationDialog("断开百度网盘并清除本机应用凭据？已导入的本地音乐会保留。", isPresented: $confirmDisconnect, titleVisibility: .visible) {
                Button("断开并清除凭据", role: .destructive) { model.disconnect() }
                Button("取消", role: .cancel) {}
            }
        }
    }
}
