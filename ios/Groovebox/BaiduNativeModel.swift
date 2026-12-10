import Foundation
import Combine

@MainActor
final class BaiduNativeModel: ObservableObject {
    @Published var appKey = ""
    @Published var secret = ""
    @Published var connected = false
    @Published private(set) var busy = false
    @Published var message: String?
    @Published var grant: BaiduNativeGrant?
    @Published var path = "/"
    @Published var files: [BaiduNativeFile] = []
    @Published var nextOffset: Int?
    private enum OperationKind { case authorization, list, download, disconnect }
    private var operationKind: OperationKind?
    private var owner = UUID()
    private var client: BaiduNativeClient?
    private var operation: Task<Void, Never>?

    init(client: BaiduNativeClient? = nil) {
        do { self.client = try client ?? BaiduNativeClient() }
        catch { message = "无法读取本机安全凭据，可点“断开并清除凭据”后重新连接。" }
    }

    func restore() async {
        guard !busy, let client else { return }
        let expected = owner
        let active = await client.isConnected()
        guard !busy, owner == expected, !Task.isCancelled else { return }
        connected = active
        if active { load(path) }
    }

    // Downloads and directory requests belong to the model, not the tab's visibility.
    // Authorization is cancelled even while its initial device-code request is pending.
    func leave() {
        if operationKind == .authorization { cancel() }
    }

    private func begin(_ kind: OperationKind) -> UUID {
        operation?.cancel()
        owner = UUID(); operationKind = kind; busy = true; grant = nil
        return owner
    }
    private func active(_ id: UUID) -> Bool { owner == id && !Task.isCancelled }
    private func finish(_ id: UUID) {
        guard owner == id else { return }
        operation = nil; operationKind = nil; busy = false
    }
    private func report(_ error: Error, owner id: UUID) {
        guard active(id), !(error is CancellationError) else { return }
        // Never expose Foundation errors containing credential-bearing request URLs.
        message = (error as? BaiduNativeError)?.errorDescription ?? "操作未完成，请稍后重试。"
    }

    func connect() {
        guard let client else { return }
        let id = begin(.authorization); message = nil
        let key = appKey.trimmingCharacters(in: .whitespacesAndNewlines)
        let password = secret.trimmingCharacters(in: .whitespacesAndNewlines)
        operation = Task {
            defer { finish(id) }
            do {
                let started = try await client.beginAuthorization(appKey: key, secret: password)
                guard active(id) else { return }
                appKey = ""; secret = ""; grant = started
                try await client.completeAuthorization(started)
                guard active(id) else { return }
                connected = true; grant = nil
                finish(id)
                load("/")
            } catch {
                report(error, owner: id)
                if active(id) { grant = nil }
            }
        }
    }

    func cancel() {
        owner = UUID()
        operation?.cancel(); operation = nil; operationKind = nil
        busy = false; grant = nil
    }

    func disconnect() {
        let id = begin(.disconnect)
        operation = Task {
            defer { finish(id) }
            do {
                if let client { try await client.disconnect() }
                else { try BaiduKeychainVault().clear(); client = try BaiduNativeClient() }
                guard active(id) else { return }
                connected = false; files = []; nextOffset = nil; path = "/"; message = nil
                appKey = ""; secret = ""
            } catch { report(error, owner: id) }
        }
    }

    func load(_ directory: String, more: Bool = false) {
        guard let client else { return }
        let offset = more ? nextOffset : 0
        guard let offset else { return }
        let id = begin(.list); message = nil
        operation = Task {
            defer { finish(id) }
            do {
                let page = try await client.list(path: directory, offset: offset)
                guard active(id) else { return }
                if more {
                    let existing = Set(files.map(\.id))
                    guard page.files.isEmpty || page.files.contains(where: { !existing.contains($0.id) }) else { throw BaiduNativeError.response }
                    files += page.files.filter { !existing.contains($0.id) }
                } else { files = page.files; path = directory }
                nextOffset = page.nextOffset
            } catch { report(error, owner: id) }
        }
    }

    func download(_ file: BaiduNativeFile, onDownload: @escaping @MainActor (URL, String) async throws -> Void) {
        guard let client else { return }
        let id = begin(.download); message = "正在下载原文件：" + file.name
        operation = Task {
            defer { finish(id) }
            do {
                let url = try await client.download(file)
                defer { BaiduNativeClient.removeTemporaryDownload(url) }
                guard active(id) else { return }
                try await onDownload(url, file.name)
                guard active(id) else { return }
                message = "已保存到本地音乐并开始播放。"
            } catch { report(error, owner: id) }
        }
    }

    var parent: String { let result = (path as NSString).deletingLastPathComponent; return result.isEmpty ? "/" : result }
}
