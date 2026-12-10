import SwiftUI

@main
struct GrooveboxApp: App {
    @StateObject private var music = NativeMusicModel()
    @State private var tab: MusicTab = .local
    private enum MusicTab: Hashable { case local, baidu, server }

    var body: some Scene {
        WindowGroup {
            TabView(selection: $tab) {
                NativeMusicView(model: music)
                    .tabItem { Label("本机音乐", systemImage: "music.note.house") }.tag(MusicTab.local)
                BaiduNativeView(onDownload: { url, name in
                    let track = try await music.importDownloadedFile(url, originalName: name)
                    // A completed storage commit remains saved if cancellation
                    // arrives with its receipt, but must not start playback.
                    guard !Task.isCancelled else { return }
                    tab = .local
                    music.setRemotePlaybackEnabled(true)
                    music.play(track)
                }, onSave: { url, name in
                    _ = try await music.importDownloadedFile(url, originalName: name)
                })
                .tabItem { Label("百度网盘", systemImage: "cloud") }.tag(MusicTab.baidu)
                Group {
                    // A saved server must not be contacted on a native-only launch.
                    if tab == .server { OptionalServerTab() }
                    else { Color.clear }
                }
                .tabItem { Label("服务器", systemImage: "server.rack") }.tag(MusicTab.server)
            }
            .onChange(of: tab) { _, newValue in
                music.setRemotePlaybackEnabled(newValue != .server)
            }
        }
    }
}

private struct OptionalServerTab: View {
    @StateObject private var session = BrowserSession()
    var body: some View {
        PlayerScreen(session: session)
            .onDisappear { session.webView?.pauseAllMediaPlayback(completionHandler: nil) }
    }
}

struct PlayerScreen: View {
    @ObservedObject var session: BrowserSession
    @State private var settings = false
    @State private var downloads = false

    var body: some View {
        VStack(spacing: 0) {
            if session.server != nil {
                HStack {
                    Button { settings = true } label: { Label("服务器", systemImage: "server.rack") }
                    Spacer()
                    if session.loading { ProgressView().controlSize(.small) }
                    Button { downloads = true } label: { Label("本地下载", systemImage: "folder") }
                }
                .font(.subheadline).padding(.horizontal).frame(minHeight: 44)
                Divider()
                ZStack {
                    PlayerWebView(session: session).id(session.generation)
                    if let error = session.pageError {
                        ContentUnavailableView {
                            Label("无法连接播放器", systemImage: "wifi.exclamationmark")
                                .accessibilityElement(children: .combine)
                                .accessibilityLabel("无法连接播放器")
                                .accessibilityIdentifier("server-error-title")
                        } description: {
                            Text(error)
                        } actions: {
                            Button("重试") { session.retry() }.buttonStyle(.borderedProminent)
                            Button("更换服务器地址") { settings = true }
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                        .background(Color(uiColor: .systemBackground))
                    }
                }
            } else {
                ServerSettings(session: session)
            }
        }
        // The WebView stays within native safe areas, including the home indicator.
        .sheet(isPresented: $settings) { ServerSettings(session: session) }
        .sheet(isPresented: $downloads) { DownloadList(session: session) }
        .alert("下载提示", isPresented: Binding(get: { session.downloadNotice != nil }, set: { if !$0 { session.downloadNotice = nil } })) {
            Button("知道了", role: .cancel) { session.downloadNotice = nil }
        } message: { Text(session.downloadNotice ?? "") }
    }
}

struct ServerSettings: View {
    @ObservedObject var session: BrowserSession
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var validation: String?
    var body: some View {
        NavigationStack {
            Form {
                Section("Groovebox 服务器") {
                    TextField("https://music.example.com/", text: $address)
                        .textContentType(.URL).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    if let validation { Text(validation).foregroundStyle(.red) }
                    Button("连接") {
                        do { try session.connect(address); dismiss() }
                        catch { validation = error.localizedDescription }
                    }
                }
                Section {
                    Text("这是可选的网页播放器入口。本机音乐和百度网盘可以独立使用，无需设置服务器。若要连接已有 Groovebox 网页服务，请填写手机可访问的 HTTPS 地址；电脑上的 localhost 无法供手机访问。")
                    Text("账号在播放器中连接。服务器地址不应包含任何账号或密码。外部网页会交给系统浏览器打开；常规浏览器跳转 OAuth 尚未打通，因 Safari 与本 App 的授权 Cookie 隔离；设备码、二维码或手动凭证方式需分别真机验证。")
                    Text("下载完成后可通过系统分享保存到“文件”。后台播放、离线容量及文件格式兼容性受 iOS 和 WebKit 限制，需要真机验证。")
                }
                if session.server != nil {
                    Section { Button("取消", role: .cancel) { dismiss() } }
                }
            }
            .navigationTitle("设置服务器")
            .onAppear { address = session.server?.url.absoluteString ?? "" }
        }
    }
}

struct DownloadList: View {
    @ObservedObject var session: BrowserSession
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Group {
                if session.files.isEmpty {
                    ContentUnavailableView("尚无本地下载", systemImage: "folder", description: Text("从网页下载的文件完成后会列在这里，可分享保存到“文件”。"))
                } else {
                    List(session.files, id: \.self) { url in
                        ShareLink(item: url) { Label(url.lastPathComponent, systemImage: "square.and.arrow.up") }
                    }
                }
            }
            .navigationTitle("本地下载")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("完成") { dismiss() } } }
            .onAppear { session.refreshFiles() }
        }
    }
}
