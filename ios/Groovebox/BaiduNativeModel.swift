import Foundation
import Combine

struct BaiduNativeDownload: Identifiable {
    enum State: String { case pending = "等待下载", downloading = "正在下载", saved = "已保存", failed = "失败", cancelled = "已取消" }
    let id: String
    let name: String
    var state: State
    var detail: String?
}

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
    @Published private(set) var downloads: [BaiduNativeDownload] = []
    var savedCount: Int { downloads.filter { $0.state == .saved }.count }
    var failedCount: Int { downloads.filter { $0.state == .failed }.count }
    private enum OperationKind { case authorization, list, download, disconnect }
    private var operationKind: OperationKind?
    private var owner = UUID()
    // A cancelled transfer may have won the library commit just before its
    // receipt reaches MainActor. Keep its result tied to its original queue.
    private var downloadBatchID: UUID?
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
        cancelPendingDownloads()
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
        let wasDownload = operationKind == .download
        cancelPendingDownloads()
        owner = UUID()
        operation?.cancel(); operation = nil; operationKind = nil
        busy = false; grant = nil
        if wasDownload { message = "已取消未完成任务，已保存的歌曲会保留在本机音乐。" }
    }

    private func cancelPendingDownloads() {
        guard operationKind == .download else { return }
        for index in downloads.indices where downloads[index].state == .pending || downloads[index].state == .downloading {
            downloads[index].state = .cancelled
        }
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
        startDownloads([file], playAfterImport: true, onSave: onDownload)
    }

    func downloadFiles(_ files: [BaiduNativeFile], onSave: @escaping @MainActor (URL, String) async throws -> Void) {
        startDownloads(files, playAfterImport: false, onSave: onSave)
    }

    private func startDownloads(_ files: [BaiduNativeFile], playAfterImport: Bool, onSave: @escaping @MainActor (URL, String) async throws -> Void) {
        guard let client else { return }
        var seen = Set<String>()
        let queue = files.filter { $0.isAudio && seen.insert($0.id).inserted }
        guard !queue.isEmpty else { message = "请先选择音乐文件。"; return }
        let id = begin(.download)
        downloadBatchID = id
        downloads = queue.map { BaiduNativeDownload(id: $0.id, name: $0.name, state: .pending) }
        message = "正在依次下载原文件，完成后可在“本机音乐”打开。"
        operation = Task {
            defer { finish(id) }
            for (index, file) in queue.enumerated() {
                guard active(id) else { return }
                downloads[index].state = .downloading
                do {
                    let url = try await client.download(file)
                    defer { BaiduNativeClient.removeTemporaryDownload(url) }
                    guard active(id) else { return }
                    try await onSave(url, file.name)
                    if downloadBatchID == id, downloads.indices.contains(index), downloads[index].id == file.id {
                        // A successful save callback acknowledges a committed
                        // local copy even if cancellation arrived after commit.
                        downloads[index].state = .saved
                    }
                    guard active(id) else { return }
                } catch {
                    guard active(id) else { return }
                    downloads[index].state = .failed
                    downloads[index].detail = (error as? BaiduNativeError)?.errorDescription ?? "无法保存此音乐，请稍后重试。"
                }
                guard active(id) else { return }
            }
            if playAfterImport && savedCount == 1 {
                message = "已保存到本地音乐并开始播放。"
            } else {
                message = "下载完成：已保存 \(savedCount) 首，失败 \(failedCount) 首。请在“本机音乐”打开；已保存的原文件可离线播放。"
            }
        }
    }

    var parent: String { let result = (path as NSString).deletingLastPathComponent; return result.isEmpty ? "/" : result }
}
