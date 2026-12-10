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
    func reset() {
        lock.lock(); defer { lock.unlock() }
        held = [:]; holds = []; requests = [:]; cancellations = [:]; lastPath = ""
    }
    func hold(_ route: String) { lock.lock(); defer { lock.unlock() }; holds.insert(route) }
    func receive(_ instance: LifecycleProtocol) {
        let route = instance.route
        lock.lock()
        requests[route, default: 0] += 1
        if route == "list" { lastPath = instance.fields["dir"] ?? "" }
        let shouldHold = holds.contains(route)
        if shouldHold { held[route, default: []].append(instance) }
        lock.unlock()
        if !shouldHold { instance.respond() }
    }
    func cancel(_ route: String) { lock.lock(); defer { lock.unlock() }; cancellations[route, default: 0] += 1 }
    func count(_ route: String) -> Int { lock.lock(); defer { lock.unlock() }; return requests[route, default: 0] }
    func cancelled(_ route: String) -> Int { lock.lock(); defer { lock.unlock() }; return cancellations[route, default: 0] }
    func listPath() -> String { lock.lock(); defer { lock.unlock() }; return lastPath }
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
            payload = Data(("{\"errno\":0,\"list\":[" + Self.entryJSON.dropLast() + ",\"dlink\":\"https://d.pcs.baidu.com/file\"}]}").utf8)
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
        print("PASS native Baidu model lifecycle: metadata/download survive leave+restore with exact bytes and one import; early authorization cancels; explicit cancel/disconnect stop downloads; old tasks cannot clear new busy")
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
}
