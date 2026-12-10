import Foundation

private final class MemoryVault: BaiduNativeVault, @unchecked Sendable {
    private let lock = NSLock()
    private var bytes: Data?
    var refusesWrite = false
    func load() throws -> Data? { lock.lock(); defer { lock.unlock() }; return bytes }
    func save(_ data: Data) throws {
        lock.lock(); defer { lock.unlock() }
        if refusesWrite { throw BaiduNativeError.storage }; bytes = data
    }
    func clear() throws { lock.lock(); defer { lock.unlock() }; bytes = nil }
}

private final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var date = Date(timeIntervalSince1970: 1_800_000_000)
    private var delays: [TimeInterval] = []
    func now() -> Date { lock.lock(); defer { lock.unlock() }; return date }
    func advance(_ seconds: TimeInterval) { lock.lock(); defer { lock.unlock() }; date.addTimeInterval(seconds) }
    func wait(_ seconds: TimeInterval) async throws {
        try Task.checkCancellation()
        recordWait(seconds)
        await Task.yield()
    }
    private func recordWait(_ seconds: TimeInterval) {
        lock.lock(); defer { lock.unlock() }; delays.append(seconds); date.addTimeInterval(seconds)
    }
    func waits() -> [TimeInterval] { lock.lock(); defer { lock.unlock() }; return delays }
}

private struct FixtureReply {
    var json: String
    var status = 200
    var delay: TimeInterval = 0
    var mime = "application/json"
}
private final class FixtureRouter: @unchecked Sendable {
    private let lock = NSLock()
    private var handler: ((URLRequest) -> FixtureReply)?
    func set(_ block: @escaping (URLRequest) -> FixtureReply) { lock.lock(); defer { lock.unlock() }; handler = block }
    func reply(_ request: URLRequest) -> FixtureReply {
        lock.lock(); defer { lock.unlock() }
        return handler?(request) ?? FixtureReply(json: "{}", status: 500)
    }
}
private final class FixtureProtocol: URLProtocol, @unchecked Sendable {
    static let router = FixtureRouter()
    private let lock = NSLock()
    private var stopped = false
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let reply = Self.router.reply(request)
        DispatchQueue.global().asyncAfter(deadline: .now() + reply.delay) { [self] in
            lock.lock(); let cancelled = stopped; lock.unlock()
            guard !cancelled, let url = request.url, let response = HTTPURLResponse(url: url, statusCode: reply.status, httpVersion: nil, headerFields: ["Content-Type": reply.mime]) else { return }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            client?.urlProtocol(self, didLoad: Data(reply.json.utf8))
            client?.urlProtocolDidFinishLoading(self)
        }
    }
    override func stopLoading() { lock.lock(); stopped = true; lock.unlock() }
}

private func fields(_ request: URLRequest) -> [String: String] {
    Dictionary((URLComponents(url: request.url!, resolvingAgainstBaseURL: false)?.queryItems ?? []).map { ($0.name, $0.value ?? "") }, uniquingKeysWith: { _, new in new })
}
private func expect(_ condition: Bool, _ message: String) throws {
    if !condition { throw CheckFailure(message: message) }
}
private struct CheckFailure: Error { let message: String }
private let grantJSON = #"{"user_code":"ABCD-1234","device_code":"fixture-device-code","verification_url":"https://openapi.baidu.com/device","expires_in":300,"interval":7}"#
private let tokenJSON = #"{"access_token":"fixture-access","refresh_token":"fixture-refresh","expires_in":60}"#
private func fileJSON(_ id: String, name: String = "song.flac", extra: String = "") -> String {
    "{\"fs_id\":" + id + ",\"server_filename\":\"" + name + "\",\"path\":\"/" + name + "\",\"isdir\":0,\"size\":12" + extra + "}"
}
private func makeClient(_ clock: Clock, vault: MemoryVault = MemoryVault()) throws -> BaiduNativeClient {
    let config = URLSessionConfiguration.ephemeral
    config.protocolClasses = [FixtureProtocol.self]
    return try BaiduNativeClient(session: URLSession(configuration: config), vault: vault, now: { clock.now() }, sleep: { try await clock.wait($0) })
}
private func authorize(_ client: BaiduNativeClient) async throws {
    let grant = try await client.beginAuthorization(appKey: "fixture-app-key", secret: "fixture-secret")
    try await client.completeAuthorization(grant)
}

@main
private struct BaiduNativeChecks {
    static func main() async throws {
        try exactIDsAndDownloadHosts()
        try await pollingAndPagination()
        try await refreshIsShared()
        try await expiryCancellationAndStorage()
        try await metadataRejectsUnsafeDownload()
        try await originalDownloadAndCleanup()
        print("PASS native Baidu URLSession fixtures: exact IDs/host policy, polling/slow_down, pagination, shared refresh, expiry/cancel/storage, unsafe dlink, original download/temp cleanup")
    }

    static func exactIDsAndDownloadHosts() throws {
        for id in ["9007199254740993", "9223372036854775807", "\"9007199254740993\""] {
            let file = try JSONDecoder().decode(BaiduNativeFile.self, from: Data(fileJSON(id).utf8))
            try expect(file.id == id.replacingOccurrences(of: "\"", with: ""), "fs_id lost precision")
        }
        for id in ["0", "9223372036854775808", "9007199254740993.5", "\"01\""] {
            try expect((try? JSONDecoder().decode(BaiduNativeFile.self, from: Data(fileJSON(id).utf8))) == nil, "invalid fs_id accepted")
        }
        try expect(BaiduNativeClient.validDownloadURL(URL(string: "https://d.pcs.baidu.com/file")!, initial: true), "initial Baidu dlink rejected")
        try expect(BaiduNativeClient.validDownloadURL(URL(string: "https://cdn.baidupcs.com/file")!, initial: false), "Baidu CDN rejected")
        for raw in ["https://d.pcs.baidu.com.evil.test/file", "http://pcs.baidu.com/file", "https://user@pcs.baidu.com/file", "https://pcs.baidu.com:8443/file", "https://evilbaidu.com/file"] {
            try expect(!BaiduNativeClient.validDownloadURL(URL(string: raw)!, initial: false), "unsafe CDN accepted")
        }
    }

    static func pollingAndPagination() async throws {
        let clock = Clock(); let vault = MemoryVault(); let client = try makeClient(clock, vault: vault)
        var polls = 0; var starts: [String] = []
        FixtureProtocol.router.set { request in
            let q = fields(request)
            if request.url!.path.hasSuffix("/device/code") { return FixtureReply(json: grantJSON) }
            if request.url!.path.hasSuffix("/token") {
                polls += 1
                return FixtureReply(json: polls == 1 ? #"{"error":"authorization_pending"}"# : polls == 2 ? #"{"error":"slow_down"}"# : tokenJSON)
            }
            starts.append(q["start"] ?? "")
            let count = q["start"] == "0" ? 100 : 1
            let entries = (0..<count).map { fileJSON(String(9_007_199_254_740_993 + $0)) }.joined(separator: ",")
            return FixtureReply(json: "{\"errno\":0,\"list\":[" + entries + "]}")
        }
        try await authorize(client)
        try expect(clock.waits() == [7, 7, 12], "poll violated interval or slow_down")
        try expect(try vault.load() != nil, "successful credentials not persisted")
        let first = try await client.list(); let second = try await client.list(offset: first.nextOffset!)
        try expect(first.files.count == 100 && first.nextOffset == 100 && second.nextOffset == nil, "pagination wrong")
        try expect(starts == ["0", "100"], "wrong page offsets")
        try expect(first.files[0].id == "9007199254740993", "network fs_id lost precision")
    }

    static func refreshIsShared() async throws {
        let clock = Clock(); let client = try makeClient(clock)
        var refreshes = 0
        FixtureProtocol.router.set { request in
            if request.url!.path.hasSuffix("/device/code") { return FixtureReply(json: grantJSON) }
            if request.url!.path.hasSuffix("/token") {
                if fields(request)["grant_type"] == "refresh_token" {
                    refreshes += 1
                    return FixtureReply(json: #"{"access_token":"fixture-refreshed","expires_in":3600}"#, delay: 0.05)
                }
                return FixtureReply(json: tokenJSON)
            }
            return FixtureReply(json: #"{"errno":0,"list":[]}"#)
        }
        try await authorize(client); clock.advance(31)
        async let a = client.list(); async let b = client.list()
        _ = try await (a, b)
        try expect(refreshes == 1, "concurrent callers issued duplicate refreshes")
        try await client.disconnect()
        try expect(!(await client.isConnected()), "disconnect retained session")
    }

    static func expiryCancellationAndStorage() async throws {
        let clock = Clock(); let vault = MemoryVault(); let client = try makeClient(clock, vault: vault)
        FixtureProtocol.router.set { request in
            request.url!.path.hasSuffix("/device/code") ? FixtureReply(json: grantJSON) : FixtureReply(json: tokenJSON)
        }
        let expired = try await client.beginAuthorization(appKey: "fixture-key", secret: "fixture-secret")
        clock.advance(301)
        do { try await client.completeAuthorization(expired); throw CheckFailure(message: "expired grant authorized") }
        catch BaiduNativeError.expired {}
        let cancelled = try await client.beginAuthorization(appKey: "fixture-key", secret: "fixture-secret")
        await client.cancelAuthorization()
        do { try await client.completeAuthorization(cancelled); throw CheckFailure(message: "cancelled grant authorized") }
        catch is CancellationError {}
        try expect(try vault.load() == nil, "expired or cancelled credentials persisted")
        vault.refusesWrite = true
        do { try await authorize(client); throw CheckFailure(message: "storage failure silently ignored") }
        catch BaiduNativeError.storage {}
        try expect(!(await client.isConnected()), "failed persistence established session")
    }

    static func metadataRejectsUnsafeDownload() async throws {
        let clock = Clock(); let client = try makeClient(clock)
        var metadataID = ""
        FixtureProtocol.router.set { request in
            if request.url!.path.hasSuffix("/device/code") { return FixtureReply(json: grantJSON) }
            if request.url!.path.hasSuffix("/token") { return FixtureReply(json: tokenJSON) }
            metadataID = fields(request)["fsids"] ?? ""
            let file = fileJSON("9007199254740993", extra: ",\"dlink\":\"https://evil.test/audio\"")
            return FixtureReply(json: "{\"errno\":0,\"list\":[" + file + "]}")
        }
        try await authorize(client)
        let entry = try JSONDecoder().decode(BaiduNativeFile.self, from: Data(fileJSON("9007199254740993").utf8))
        do { _ = try await client.download(entry); throw CheckFailure(message: "external dlink downloaded") }
        catch BaiduNativeError.download {}
        try expect(metadataID == "[9007199254740993]", "filemetas changed exact fs_id")
    }

    static func originalDownloadAndCleanup() async throws {
        let clock = Clock(); let client = try makeClient(clock)
        let original = "fLaC00000000"
        var sawOriginalRequest = false
        FixtureProtocol.router.set { request in
            if request.url!.path.hasSuffix("/device/code") { return FixtureReply(json: grantJSON) }
            if request.url!.path.hasSuffix("/token") { return FixtureReply(json: tokenJSON) }
            if request.url!.host == "d.pcs.baidu.com" {
                sawOriginalRequest = request.value(forHTTPHeaderField: "User-Agent") == "pan.baidu.com" && fields(request)["access_token"] == "fixture-access"
                return FixtureReply(json: original, mime: "audio/flac")
            }
            let file = fileJSON("9007199254740993", extra: ",\"dlink\":\"https://d.pcs.baidu.com/file\"")
            return FixtureReply(json: "{\"errno\":0,\"list\":[" + file + "]}")
        }
        try await authorize(client)
        let entry = try JSONDecoder().decode(BaiduNativeFile.self, from: Data(fileJSON("9007199254740993").utf8))
        let url = try await client.download(entry)
        let bytes = try Data(contentsOf: url)
        try expect(bytes == Data(original.utf8) && sawOriginalRequest, "download changed original bytes or required User-Agent")
        let folder = url.deletingLastPathComponent()
        BaiduNativeClient.removeTemporaryDownload(url)
        try expect(!FileManager.default.fileExists(atPath: folder.path), "download temporary directory leaked")
        let unrelated = FileManager.default.temporaryDirectory.appendingPathComponent("groovebox-native-unrelated-" + UUID().uuidString)
        try Data("keep".utf8).write(to: unrelated)
        defer { try? FileManager.default.removeItem(at: unrelated) }
        BaiduNativeClient.removeTemporaryDownload(unrelated)
        try expect(FileManager.default.fileExists(atPath: unrelated.path), "cleanup removed an unrelated file")
    }
}
