import Foundation

private final class LifecycleVault: BaiduNativeVault, @unchecked Sendable {
    private let lock = NSLock()
    private var bytes: Data?
    func load() throws -> Data? { lock.lock(); defer { lock.unlock() }; return bytes }
    func save(_ data: Data) throws { lock.lock(); defer { lock.unlock() }; bytes = data }
    func clear() throws { lock.lock(); defer { lock.unlock() }; bytes = nil }
}

private final class LifecycleRouter: @unchecked Sendable {
    private let lock = NSLock()
    private var held: [String: [LifecycleProtocol]] = [:]
    private var holds: Set<String> = []
    private var requests: [String: Int] = [:]
    private var cancellations: [String: Int] = [:]
    private var lastPath = ""
    private var metadataIDs: [String] = []
    private var failingMetadata = Set<String>()
    func reset() {
        lock.lock(); defer { lock.unlock() }
        held = [:]; holds = []; requests = [:]; cancellations = [:]; lastPath = ""; metadataIDs = []; failingMetadata = []
    }
    func hold(_ route: String) { lock.lock(); defer { lock.unlock() }; holds.insert(route) }
    func receive(_ instance: LifecycleProtocol) {
        let route = instance.route
        lock.lock()
        requests[route, default: 0] += 1
        if route == "list" { lastPath = instance.fields["dir"] ?? "" }
        if route == "metadata" { metadataIDs.append(instance.fileID) }
        let shouldHold = holds.contains(route)
        if shouldHold { held[route, default: []].append(instance) }
        lock.unlock()
        if !shouldHold { instance.respond() }
    }
    func cancel(_ route: String) { lock.lock(); defer { lock.unlock() }; cancellations[route, default: 0] += 1 }
    func count(_ route: String) -> Int { lock.lock(); defer { lock.unlock() }; return requests[route, default: 0] }
    func cancelled(_ route: String) -> Int { lock.lock(); defer { lock.unlock() }; return cancellations[route, default: 0] }
    func listPath() -> String { lock.lock(); defer { lock.unlock() }; return lastPath }
    func metadataOrder() -> [String] { lock.lock(); defer { lock.unlock() }; return metadataIDs }
    func failMetadata(_ id: String) { lock.lock(); defer { lock.unlock() }; failingMetadata.insert(id) }
    func metadataFails(_ id: String) -> Bool { lock.lock(); defer { lock.unlock() }; return failingMetadata.contains(id) }
    func release(_ route: String) {
        lock.lock(); holds.remove(route); let waiting = held.removeValue(forKey: route) ?? []; lock.unlock()
        waiting.forEach { $0.respond() }
    }
}

private final class LifecycleProtocol: URLProtocol, @unchecked Sendable {
    static let router = LifecycleRouter()
    static let original = Data("fLaC00000000".utf8)
    static let entryJSON = #"{"fs_id":9007199254740993,"server_filename":"song.flac","path":"/Music/song.flac","isdir":0,"size":12}"#
    private let lock = NSLock()
    private var stopped = false
    private var finished = false
    var fields: [String: String] {
        Dictionary((URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { _, new in new })
    }
    var route: String {
        if request.url!.host == "d.pcs.baidu.com" { return "download" }
        if request.url!.path.hasSuffix("/device/code") { return "device" }
        if request.url!.path.hasSuffix("/token") { return "token" }
        return fields["method"] == "filemetas" ? "metadata" : "list"
    }
    var fileID: String { (fields["fsids"] ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "[]")) }
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { Self.router.receive(self) }
    override func stopLoading() {
        lock.lock(); let cancelled = !finished && !stopped; stopped = true; lock.unlock()
        if cancelled { Self.router.cancel(route) }
    }
    func respond() {
        lock.lock(); guard !stopped && !finished else { lock.unlock(); return }; finished = true; lock.unlock()
        let payload: Data
        switch route {
        case "device": payload = Data(#"{"user_code":"ABCD-1234","device_code":"lifecycle-device","verification_url":"https://openapi.baidu.com/device","expires_in":300,"interval":5}"#.utf8)
        case "token": payload = Data(#"{"access_token":"lifecycle-access","refresh_token":"lifecycle-refresh","expires_in":3600}"#.utf8)
        case "metadata":
            if Self.router.metadataFails(fileID) { payload = Data(#"{"errno":31066}"#.utf8) }
            else {
                let name = fileID == "9007199254740993" ? "song.flac" : fileID + ".flac"
                payload = try! JSONSerialization.data(withJSONObject: ["errno":0,"list":[["fs_id":fileID,"server_filename":name,"path":"/Music/"+name,"isdir":0,"size":12,"dlink":"https://d.pcs.baidu.com/file"]]])
            }
        case "download": payload = Self.original
        default: payload = Data(("{\"errno\":0,\"list\":[" + Self.entryJSON + "]}").utf8)
        }
        let mime = route == "download" ? "audio/flac" : "application/json"
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": mime])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: payload)
        client?.urlProtocolDidFinishLoading(self)
    }
}

private struct LifecycleFailure: Error { let message: String }
private func require(_ condition: Bool, _ message: String) throws {
    if !condition { throw LifecycleFailure(message: message) }
}
@MainActor
private func waitFor(_ message: String, _ condition: () -> Bool) async throws {
    let deadline = Date().addingTimeInterval(4)
    while !condition() {
        guard Date() < deadline else { throw LifecycleFailure(message: "Timed out: " + message) }
        try await Task.sleep(for: .milliseconds(10))
    }
}
private func makeClient(vault: LifecycleVault) throws -> BaiduNativeClient {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [LifecycleProtocol.self]
    return try BaiduNativeClient(session: URLSession(configuration: config), vault: vault, sleep: { _ in
        try Task.checkCancellation(); await Task.yield()
    })
}

@main
private struct BaiduNativeModelChecks {
    @MainActor
    static func main() async throws {
        try await downloadSurvivesTabs(heldRoute: "metadata")
        try await downloadSurvivesTabs(heldRoute: "download")
        try await authorizationLeavesBeforeGrant()
        try await explicitCancellationAndOwnership()
        try await batchOrderFailuresAndTabs()
        try await batchCancellationStopsRemaining()
        try await batchCancellationPreservesSaved()
        try await batchCancellationDuringImport()
        try await batchCommitWinsCancellation()
        try await lateBatchReceiptCannotChangeNewQueue()
        print("PASS native Baidu model lifecycle: metadata/download survive leave+restore with exact bytes and one import; early authorization cancels; explicit cancel/disconnect stop downloads; old tasks cannot clear new busy")
        print("PASS native Baidu batch: sequential deduplicated originals, failure isolation, tab continuity, temp cleanup, cancellation prevents remaining imports, committed receipts remain saved, old receipts cannot change a new queue")
    }

    @MainActor
    static func connectedModel() async throws -> (BaiduNativeModel, BaiduNativeClient, LifecycleVault) {
        LifecycleProtocol.router.reset()
        let vault = LifecycleVault(); let client = try makeClient(vault: vault)
        let grant = try await client.beginAuthorization(appKey: "lifecycle-fixture-key", secret: "lifecycle-fixture-secret")
        try await client.completeAuthorization(grant)
        let model = BaiduNativeModel(client: client)
        await model.restore()
        try await waitFor("initial list") { !model.busy }
        model.load("/Music")
        try await waitFor("music list") { !model.busy }
        return (model, client, vault)
    }

    @MainActor
    static func downloadSurvivesTabs(heldRoute: String) async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        router.hold(heldRoute)
        let initialLists = router.count("list")
        var imports = 0; var importedURL: URL?
        model.download(model.files[0]) { url, name in
            try require(try Data(contentsOf: url) == LifecycleProtocol.original, "original bytes changed")
            try require(name == "song.flac", "filename changed")
            imports += 1; importedURL = url
            // Emulate the root's successful import/play switching to the local tab.
            model.leave()
        }
        try await waitFor("held " + heldRoute) { router.count(heldRoute) == 1 }
        model.leave()
        await model.restore()
        try require(model.busy, "tab change cancelled the active download")
        try require(router.cancelled(heldRoute) == 0 && router.count("list") == initialLists, "restore cancelled download or started a new list")
        router.release(heldRoute)
        try await waitFor("download/import complete") { !model.busy }
        try require(imports == 1, "download did not import exactly once")
        try require(model.message == "已保存到本地音乐并开始播放。", "successful tab switch suppressed completion")
        try require(importedURL.map { !FileManager.default.fileExists(atPath: $0.path) } == true, "download temp survived import")
        await model.restore()
        try await waitFor("restore original directory") { !model.busy }
        try require(model.path == "/Music" && router.listPath() == "/Music", "restore lost original directory")
    }

    @MainActor
    static func authorizationLeavesBeforeGrant() async throws {
        let router = LifecycleProtocol.router; router.reset(); router.hold("device")
        let vault = LifecycleVault(); let client = try makeClient(vault: vault)
        let model = BaiduNativeModel(client: client)
        model.appKey = "lifecycle-fixture-key"; model.secret = "lifecycle-fixture-secret"; model.connect()
        try await waitFor("initial device request") { router.count("device") == 1 }
        try require(model.grant == nil && model.busy, "test did not hold initial authorization phase")
        model.leave()
        try await waitFor("device cancellation") { router.cancelled("device") == 1 }
        router.release("device")
        try await Task.sleep(for: .milliseconds(30))
        try require(!model.busy && model.grant == nil && !model.connected, "late grant modified cancelled authorization")
        try require(try vault.load() == nil && router.count("token") == 0, "left authorization persisted credentials or polled")
    }

    @MainActor
    static func explicitCancellationAndOwnership() async throws {
        let (model, _, vault) = try await connectedModel()
        let router = LifecycleProtocol.router
        router.hold("download")
        var imports = 0
        model.download(model.files[0]) { _, _ in imports += 1 }
        try await waitFor("download to cancel") { router.count("download") == 1 }
        model.cancel()
        router.hold("list")
        model.load("/New")
        let listTarget = router.count("list") + 1
        try await waitFor("new list") { router.count("list") == listTarget }
        try await waitFor("old download cancellation") { router.cancelled("download") == 1 }
        try require(model.busy, "old cancelled task cleared newer operation busy")
        router.release("download"); router.release("list")
        try await waitFor("new operation complete") { !model.busy }
        try require(model.path == "/New" && imports == 0, "cancelled download imported or replaced new list")
        router.hold("download")
        model.download(model.files[0]) { _, _ in imports += 1 }
        try await waitFor("download to disconnect") { router.count("download") == 2 }
        model.disconnect()
        try await waitFor("disconnect completion") { !model.busy }
        try await waitFor("disconnect cancellation") { router.cancelled("download") == 2 }
        router.release("download")
        try require(!model.connected && imports == 0 && (try vault.load()) == nil, "disconnect retained credentials or imported cancelled audio")
    }

    @MainActor
    static func entry(_ id: String) throws -> BaiduNativeFile {
        let data = try JSONSerialization.data(withJSONObject: ["fs_id":id,"server_filename":id+".flac","path":"/Music/"+id+".flac","isdir":0,"size":12])
        return try JSONDecoder().decode(BaiduNativeFile.self, from: data)
    }

    @MainActor
    static func batchOrderFailuresAndTabs() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        let first = model.files[0], second = try entry("9007199254740994"), third = try entry("9007199254740995"), fourth = try entry("9007199254740996")
        router.failMetadata(second.id)
        router.hold("metadata")
        let initialLists = router.count("list")
        var imported: [String] = [], temporary: [URL] = []
        model.downloadFiles([first, first, second, third, fourth]) { url, name in
            try require(try Data(contentsOf: url) == LifecycleProtocol.original, "batch changed original bytes")
            temporary.append(url)
            if name == third.name { throw LifecycleFailure(message: "fixture import failure") }
            imported.append(name)
        }
        try await waitFor("batch first metadata held") { router.count("metadata") == 1 }
        model.leave(); await model.restore()
        try require(model.busy && router.count("list") == initialLists && router.count("download") == 0, "batch tab switch cancelled or duplicated requests")
        router.release("metadata")
        try await waitFor("batch completion") { !model.busy }
        try require(router.metadataOrder() == [first.id, second.id, third.id, fourth.id], "batch is not sequential/deduplicated or stopped at a failure")
        try require(imported == [first.name, fourth.name], "batch successful imports missing, reordered, or duplicated")
        try require(model.downloads.map(\.state) == [.saved, .failed, .failed, .saved], "batch per-file states incorrect")
        try require(model.savedCount == 2 && model.failedCount == 2, "batch completion statistics incorrect")
        try require(temporary.count == 3 && temporary.allSatisfy { !FileManager.default.fileExists(atPath: $0.path) }, "success/failure left batch temporary files")
        try require(model.message?.contains("已保存 2 首，失败 2 首") == true, "batch completion omitted actual counts")
    }

    @MainActor
    static func batchCancellationStopsRemaining() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        router.hold("download")
        var imports = 0
        model.downloadFiles([model.files[0], try entry("9007199254740994")]) { _, _ in imports += 1 }
        try await waitFor("batch held download") { router.count("download") == 1 }
        model.cancel()
        try await waitFor("batch cancelled transfer") { router.cancelled("download") == 1 }
        router.release("download")
        try await Task.sleep(for: .milliseconds(50))
        try require(imports == 0 && router.count("metadata") == 1 && router.count("download") == 1, "cancelled batch imported or requested later file")
        try require(!model.busy && model.downloads.map(\.state) == [.cancelled, .cancelled], "cancelled batch states incorrect")
        try require(model.savedCount == 0 && model.failedCount == 0, "cancellation counted as completion/failure")
    }

    @MainActor
    static func batchCancellationPreservesSaved() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        var imports = 0
        model.downloadFiles([model.files[0], try entry("9007199254740994"), try entry("9007199254740995")]) { _, _ in
            imports += 1
            router.hold("download")
        }
        try await waitFor("second transfer held after first import") { router.count("download") == 2 }
        try require(model.savedCount == 1 && imports == 1, "first completed import not recorded")
        model.cancel()
        try await waitFor("second transfer cancellation") { router.cancelled("download") == 1 }
        router.release("download")
        try await Task.sleep(for: .milliseconds(50))
        try require(imports == 1 && router.count("metadata") == 2 && router.count("download") == 2, "partial cancellation imported or started the third file")
        try require(model.downloads.map(\.state) == [.saved, .cancelled, .cancelled] && model.savedCount == 1, "partial cancellation lost saved success or left pending work")
    }

    @MainActor
    static func batchCancellationDuringImport() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        var releaseImport: CheckedContinuation<Void, Never>?
        var temporary: URL?, callbackExited = false, imports = 0
        defer { releaseImport?.resume() }
        model.downloadFiles([model.files[0], try entry("9007199254740994")]) { url, _ in
            defer { callbackExited = true }
            temporary = url
            // NativeMusicModel checks cancellation after its metadata await,
            // immediately before committing the app-owned copy.
            await withCheckedContinuation { releaseImport = $0 }
            try Task.checkCancellation()
            imports += 1
        }
        try await waitFor("import metadata await") { releaseImport != nil }
        model.cancel()
        releaseImport?.resume(); releaseImport = nil
        try await waitFor("cancelled import cleanup") {
            callbackExited && temporary.map { !FileManager.default.fileExists(atPath: $0.path) } == true
        }
        try require(imports == 0 && router.count("metadata") == 1 && router.count("download") == 1, "cancelled import committed or continued the queue")
        try require(!model.busy && model.downloads.map(\.state) == [.cancelled, .cancelled] && model.savedCount == 0, "cancelled import was reported as saved")
    }

    @MainActor
    static func batchCommitWinsCancellation() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        var releaseReceipt: CheckedContinuation<Void, Never>?
        var committed = 0, temporary: URL?
        defer { releaseReceipt?.resume() }
        model.downloadFiles([model.files[0], try entry("9007199254740994")]) { url, _ in
            temporary = url
            committed += 1
            // The library has already committed; MainActor has not yet
            // received its successful receipt. Cancellation cannot undo it.
            await withCheckedContinuation { releaseReceipt = $0 }
        }
        try await waitFor("committed library receipt held") { releaseReceipt != nil }
        model.cancel()
        releaseReceipt?.resume(); releaseReceipt = nil
        try await waitFor("committed receipt and temp cleanup") {
            model.savedCount == 1 && temporary.map { !FileManager.default.fileExists(atPath: $0.path) } == true
        }
        try require(committed == 1 && router.count("metadata") == 1 && router.count("download") == 1, "late cancellation continued the queue")
        try require(!model.busy && model.downloads.map(\.state) == [.saved, .cancelled], "committed copy was incorrectly reported cancelled")
    }

    @MainActor
    static func lateBatchReceiptCannotChangeNewQueue() async throws {
        let (model, _, _) = try await connectedModel()
        let router = LifecycleProtocol.router
        let file = model.files[0]
        var releaseReceipt: CheckedContinuation<Void, Never>?
        var oldTemporary: URL?
        defer { releaseReceipt?.resume() }
        model.downloadFiles([file]) { url, _ in
            oldTemporary = url
            await withCheckedContinuation { releaseReceipt = $0 }
        }
        try await waitFor("old committed batch receipt") { releaseReceipt != nil }
        model.cancel()
        router.hold("metadata")
        var newImports = 0
        // Reuse the exact same file/index: file-ID checks alone cannot
        // distinguish these two independent batches.
        model.downloadFiles([file]) { _, _ in newImports += 1 }
        try await waitFor("new batch held metadata") { router.count("metadata") == 2 }
        releaseReceipt?.resume(); releaseReceipt = nil
        try await waitFor("old callback cleanup") { oldTemporary.map { !FileManager.default.fileExists(atPath: $0.path) } == true }
        try require(model.busy && model.downloads.map(\.state) == [.downloading] && model.savedCount == 0 && newImports == 0, "old receipt changed new queue or cleared busy")
        router.release("metadata")
        try await waitFor("new batch completion") { !model.busy }
        try require(model.downloads.map(\.state) == [.saved] && model.savedCount == 1 && newImports == 1, "new batch did not complete independently")
    }
}
