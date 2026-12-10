import Foundation
import Security

enum BaiduNativeError: LocalizedError {
    case configuration, response, expired, denied, authorization, rateLimited, network, storage, invalidFile, download
    var errorDescription: String? {
        switch self {
        case .configuration: return "请输入你自己的百度网盘开放平台 AppKey 和 SecretKey。"
        case .response: return "百度返回了无法使用的数据，请稍后重试。"
        case .expired: return "设备授权已过期，请重新获取设备码。"
        case .denied: return "设备授权已取消。"
        case .authorization: return "百度授权已失效或应用权限不足，请重新连接。"
        case .rateLimited: return "百度请求过于频繁，请稍后重试。"
        case .network: return "无法连接百度服务，请检查网络后重试。"
        case .storage: return "无法读写本机安全凭据，请解锁设备后重试。"
        case .invalidFile: return "请选择支持的音乐文件。"
        case .download: return "原文件下载失败，请检查网盘下载权限和网络。"
        }
    }
}

protocol BaiduNativeVault: Sendable {
    func load() throws -> Data?
    func save(_ data: Data) throws
    func clear() throws
}

struct BaiduKeychainVault: BaiduNativeVault {
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "com.shaoshuaidai.musicer.baidu.native.v1",
         kSecAttrAccount as String: "device-session"]
    }
    func load() throws -> Data? {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = result as? Data else { throw BaiduNativeError.storage }
        return data
    }
    func save(_ data: Data) throws {
        let attributes: [String: Any] = [kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, attributes as CFDictionary)
        if status == errSecItemNotFound {
            guard SecItemAdd(query.merging(attributes) { _, new in new } as CFDictionary, nil) == errSecSuccess else { throw BaiduNativeError.storage }
        } else if status != errSecSuccess { throw BaiduNativeError.storage }
    }
    func clear() throws {
        let status = SecItemDelete(query as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw BaiduNativeError.storage }
    }
}

struct BaiduNativeFile: Identifiable, Decodable, Sendable {
    let id: String
    let name: String
    let path: String
    let isDirectory: Bool
    let size: UInt64
    let dlink: String?
    let errno: Int?
    var isAudio: Bool { !isDirectory && Self.audioExtensions.contains((name as NSString).pathExtension.lowercased()) }
    static let audioExtensions: Set<String> = ["mp3", "m4a", "aac", "wav", "flac", "alac", "aif", "aiff", "ogg", "opus", "caf"]
    private enum CodingKeys: String, CodingKey { case fs_id, server_filename, filename, path, isdir, size, dlink, errno }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        // Never route IDs through Double/JSONSerialization: values above 2^53 must remain exact.
        let value: UInt64
        if let string = try? c.decode(String.self, forKey: .fs_id) {
            guard let exact = UInt64(string), String(exact) == string else { throw BaiduNativeError.response }
            value = exact
        } else {
            // Foundation can round a large fractional JSON number when decoding
            // directly to UInt64. Decimal verifies integrality before conversion.
            var decimal = try c.decode(Decimal.self, forKey: .fs_id)
            var integral = Decimal()
            NSDecimalRound(&integral, &decimal, 0, .plain)
            guard decimal == integral, let exact = UInt64(NSDecimalNumber(decimal: integral).stringValue) else { throw BaiduNativeError.response }
            value = exact
        }
        guard value > 0, value <= UInt64(Int64.max) else { throw BaiduNativeError.response }
        id = String(value)
        path = try c.decode(String.self, forKey: .path)
        name = (try? c.decode(String.self, forKey: .server_filename)) ?? (try? c.decode(String.self, forKey: .filename)) ?? (path as NSString).lastPathComponent
        guard path.hasPrefix("/"), !path.contains("\0"), !name.isEmpty else { throw BaiduNativeError.response }
        isDirectory = (try c.decodeIfPresent(Int.self, forKey: .isdir) ?? 0) == 1
        if let string = try? c.decode(String.self, forKey: .size), let exact = UInt64(string) { size = exact }
        else { size = try c.decodeIfPresent(UInt64.self, forKey: .size) ?? 0 }
        dlink = try c.decodeIfPresent(String.self, forKey: .dlink)
        errno = try c.decodeIfPresent(Int.self, forKey: .errno)
    }
}

struct BaiduNativePage: Sendable {
    let files: [BaiduNativeFile]
    let nextOffset: Int?
}

struct BaiduNativeGrant: Sendable {
    let userCode: String
    let verificationURL = URL(string: "https://openapi.baidu.com/device")!
    let expiresAt: Date
    fileprivate let code: String
    fileprivate let interval: TimeInterval
    fileprivate let generation: UUID
    fileprivate let key: String
    fileprivate let secret: String
}

private final class BaiduRedirectGuard: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private let download: Bool
    private var redirects = 0
    init(download: Bool) { self.download = download }
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        redirects += 1
        guard download, redirects <= 5, let url = request.url, BaiduNativeClient.validDownloadURL(url, initial: false) else {
            completionHandler(nil); return
        }
        var safe = request
        safe.setValue("pan.baidu.com", forHTTPHeaderField: "User-Agent")
        safe.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        completionHandler(safe)
    }
}

actor BaiduNativeClient {
    private struct Saved: Codable, Sendable {
        let key: String
        let secret: String
        let accessToken: String
        let refreshToken: String
        let expiresAt: Date
    }
    private struct TokenReply: Decodable {
        var access_token: String?
        var refresh_token: String?
        var expires_in: Int?
        var error: String?
    }
    private struct GrantReply: Decodable {
        var user_code: String?
        var device_code: String?
        var verification_url: String?
        var expires_in: Int?
        var interval: Int?
        var error: String?
    }
    private struct FilesReply: Decodable {
        var errno: Int?
        var error_code: Int?
        var list: [BaiduNativeFile]?
    }
    private let session: URLSession
    private let vault: any BaiduNativeVault
    private let now: @Sendable () -> Date
    private let sleep: @Sendable (TimeInterval) async throws -> Void
    private var saved: Saved?
    private var generation = UUID()
    private var refresh: (id: UUID, task: Task<Saved, Error>)?
    private var pollingGrant: UUID?
    static let pageSize = 100

    init(session: URLSession? = nil, vault: any BaiduNativeVault = BaiduKeychainVault(),
         now: @escaping @Sendable () -> Date = { Date() },
         sleep: @escaping @Sendable (TimeInterval) async throws -> Void = { seconds in try await Task.sleep(for: .seconds(seconds)) }) throws {
        if let session { self.session = session }
        else {
            let config = URLSessionConfiguration.ephemeral
            config.httpCookieStorage = nil
            config.urlCache = nil
            config.timeoutIntervalForRequest = 30
            config.timeoutIntervalForResource = 1800
            self.session = URLSession(configuration: config)
        }
        self.vault = vault; self.now = now; self.sleep = sleep
        do { if let bytes = try vault.load() { saved = try JSONDecoder().decode(Saved.self, from: bytes) } }
        catch { throw BaiduNativeError.storage }
    }

    func isConnected() -> Bool { saved != nil }
    func disconnect() throws {
        generation = UUID()
        refresh?.task.cancel(); refresh = nil; pollingGrant = nil; saved = nil
        try vault.clear()
    }
    func cancelAuthorization() { generation = UUID(); pollingGrant = nil }

    private static func credential(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 300 && value.unicodeScalars.allSatisfy { (33...126).contains($0.value) }
    }
    private func url(_ base: String, _ fields: [String: String]) throws -> URL {
        guard var parts = URLComponents(string: base) else { throw BaiduNativeError.response }
        parts.queryItems = fields.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) }
        guard let url = parts.url else { throw BaiduNativeError.response }; return url
    }
    private func request<T: Decodable>(_ type: T.Type, url: URL) async throws -> (T, Int) {
        do {
            try Task.checkCancellation()
            let (data, response) = try await session.data(for: URLRequest(url: url), delegate: BaiduRedirectGuard(download: false))
            try Task.checkCancellation()
            guard let http = response as? HTTPURLResponse, data.count <= 8 * 1024 * 1024 else { throw BaiduNativeError.response }
            guard !(300...399).contains(http.statusCode) else { throw BaiduNativeError.response }
            return (try JSONDecoder().decode(type, from: data), http.statusCode)
        } catch is CancellationError { throw CancellationError() }
        catch let error as BaiduNativeError { throw error }
        catch {
            if Task.isCancelled { throw CancellationError() }
            // URLError and DecodingError may embed credential-bearing URLs: never expose them.
            throw BaiduNativeError.network
        }
    }
    private func oauthURL(_ action: String, _ fields: [String: String]) throws -> URL {
        try url("https://openapi.baidu.com/oauth/2.0/" + action, fields.merging(["openapi": "xpansdk"]) { old, _ in old })
    }
    private func providerError(_ code: String?) -> BaiduNativeError {
        switch code {
        case "access_denied", "authorization_declined": return .denied
        case "expired_token", "expired_device_code", "code_expired", "invalid_grant": return .expired
        case "invalid_client", "unauthorized_client", "invalid_scope": return .authorization
        default: return .response
        }
    }

    func beginAuthorization(appKey: String, secret: String) async throws -> BaiduNativeGrant {
        guard Self.credential(appKey), Self.credential(secret) else { throw BaiduNativeError.configuration }
        generation = UUID(); let id = generation
        let (reply, status) = try await request(GrantReply.self, url: oauthURL("device/code", ["response_type": "device_code", "client_id": appKey, "scope": "basic,netdisk"]))
        guard id == generation else { throw CancellationError() }
        if status == 429 { throw BaiduNativeError.rateLimited }
        if reply.error != nil { throw providerError(reply.error) }
        guard status == 200, let code = reply.device_code, !code.isEmpty, code.utf8.count <= 4096,
              code.unicodeScalars.allSatisfy({ (33...126).contains($0.value) }),
              let user = reply.user_code, user.range(of: "^[A-Za-z0-9-]{1,32}$", options: .regularExpression) != nil,
              code != user, ["https://openapi.baidu.com/device", "https://openapi.baidu.com/device/"].contains(reply.verification_url ?? ""),
              let expires = reply.expires_in, expires > 0, reply.interval == nil || reply.interval! > 0 else { throw BaiduNativeError.response }
        let lifetime = min(900, expires)
        return BaiduNativeGrant(userCode: user, expiresAt: now().addingTimeInterval(Double(lifetime)), code: code,
            interval: Double(min(lifetime, max(5, reply.interval ?? 5))), generation: id, key: appKey, secret: secret)
    }

    func completeAuthorization(_ grant: BaiduNativeGrant) async throws {
        guard generation == grant.generation, pollingGrant == nil else { throw CancellationError() }
        pollingGrant = grant.generation
        defer { if pollingGrant == grant.generation { pollingGrant = nil } }
        var interval = grant.interval
        while now() < grant.expiresAt {
            try Task.checkCancellation()
            try await sleep(min(interval, max(0, grant.expiresAt.timeIntervalSince(now()))))
            guard generation == grant.generation else { throw CancellationError() }
            guard now() < grant.expiresAt else { throw BaiduNativeError.expired }
            let reply: TokenReply; let status: Int
            do {
                (reply, status) = try await request(TokenReply.self, url: oauthURL("token", ["grant_type": "device_token", "code": grant.code, "client_id": grant.key, "client_secret": grant.secret]))
            } catch BaiduNativeError.network { interval = min(900, interval * 2); continue }
            guard generation == grant.generation else { throw CancellationError() }
            guard now() < grant.expiresAt else { throw BaiduNativeError.expired }
            if reply.error == "slow_down" || status == 429 { interval = min(900, interval + 5); continue }
            if reply.error == "authorization_pending" { continue }
            if status >= 500 { interval = min(900, interval * 2); continue }
            if reply.error != nil { throw providerError(reply.error) }
            guard status == 200 else { throw BaiduNativeError.response }
            let value = try token(reply, key: grant.key, secret: grant.secret, fallbackRefresh: nil)
            try commit(value, generation: grant.generation)
            return
        }
        throw BaiduNativeError.expired
    }

    private func token(_ reply: TokenReply, key: String, secret: String, fallbackRefresh: String?) throws -> Saved {
        guard let access = reply.access_token, !access.isEmpty, access.utf8.count <= 8192,
              let refreshToken = reply.refresh_token ?? fallbackRefresh, !refreshToken.isEmpty, refreshToken.utf8.count <= 8192,
              let expires = reply.expires_in, expires > 0 else { throw BaiduNativeError.response }
        return Saved(key: key, secret: secret, accessToken: access, refreshToken: refreshToken,
                     expiresAt: now().addingTimeInterval(Double(expires)))
    }
    private func commit(_ value: Saved, generation expected: UUID) throws {
        try Task.checkCancellation()
        guard generation == expected else { throw CancellationError() }
        do { try vault.save(JSONEncoder().encode(value)) } catch { throw BaiduNativeError.storage }
        saved = value
    }
    private func accessToken(rejected: String? = nil) async throws -> String {
        guard let current = saved else { throw BaiduNativeError.authorization }
        if current.expiresAt.timeIntervalSince(now()) > 30 && current.accessToken != rejected { return current.accessToken }
        let item: (id: UUID, task: Task<Saved, Error>)
        if let refresh { item = refresh }
        else {
            let id = UUID(); let expected = generation
            let task = Task<Saved, Error> {
                let (reply, status) = try await self.request(TokenReply.self, url: self.oauthURL("token", ["grant_type": "refresh_token", "refresh_token": current.refreshToken, "client_id": current.key, "client_secret": current.secret]))
                if status == 429 { throw BaiduNativeError.rateLimited }
                guard status == 200, reply.error == nil else { throw BaiduNativeError.authorization }
                let value = try self.token(reply, key: current.key, secret: current.secret, fallbackRefresh: current.refreshToken)
                try self.commit(value, generation: expected)
                return value
            }
            item = (id, task); refresh = item
        }
        defer { if refresh?.id == item.id { refresh = nil } }
        let value = try await item.task.value
        try Task.checkCancellation()
        guard saved?.accessToken == value.accessToken else { throw CancellationError() }
        return value.accessToken
    }

    private func files(_ route: String, fields: [String: String]) async throws -> (FilesReply, String) {
        var access = try await accessToken()
        for attempt in 0...1 {
            let (reply, status) = try await request(FilesReply.self, url: url("https://pan.baidu.com/rest/2.0/xpan/" + route, fields.merging(["access_token": access]) { _, new in new }))
            let code = reply.errno ?? reply.error_code ?? 0
            if [20016, 20017, 110, 111].contains(code), attempt == 0 { access = try await accessToken(rejected: access); continue }
            if status == 429 || code == 31034 { throw BaiduNativeError.rateLimited }
            guard status == 200, code == 0 else { throw BaiduNativeError.authorization }
            return (reply, access)
        }
        throw BaiduNativeError.authorization
    }
    func list(path: String = "/", offset: Int = 0) async throws -> BaiduNativePage {
        guard path.hasPrefix("/"), !path.contains("\0"), path.utf8.count <= 4096, offset >= 0, offset <= Int.max - Self.pageSize else { throw BaiduNativeError.response }
        let expected = generation
        let (reply, _) = try await files("file", fields: ["method": "list", "dir": path, "order": "name", "start": String(offset), "limit": String(Self.pageSize)])
        guard expected == generation else { throw CancellationError() }
        guard let entries = reply.list, entries.count <= Self.pageSize else { throw BaiduNativeError.response }
        return BaiduNativePage(files: entries, nextOffset: entries.count == Self.pageSize ? offset + Self.pageSize : nil)
    }

    nonisolated static func validDownloadURL(_ url: URL, initial: Bool) -> Bool {
        guard url.scheme?.lowercased() == "https", url.port == nil, url.user == nil, url.password == nil,
              let host = url.host?.lowercased() else { return false }
        if initial { return ["d.pcs.baidu.com", "pcs.baidu.com"].contains(host) }
        return ["baidu.com", "baidupcs.com", "baidubce.com"].contains { host == $0 || host.hasSuffix("." + $0) }
    }

    func download(_ entry: BaiduNativeFile) async throws -> URL {
        guard entry.isAudio else { throw BaiduNativeError.invalidFile }
        let expected = generation
        let (reply, access) = try await files("multimedia", fields: ["method": "filemetas", "fsids": "[" + entry.id + "]", "dlink": "1"])
        guard let file = reply.list?.first, reply.list?.count == 1, file.id == entry.id, file.isAudio,
              file.errno ?? 0 == 0, let raw = file.dlink, let source = URL(string: raw), Self.validDownloadURL(source, initial: true),
              var parts = URLComponents(url: source, resolvingAgainstBaseURL: false) else { throw BaiduNativeError.download }
        parts.queryItems = (parts.queryItems ?? []).filter { $0.name != "access_token" } + [URLQueryItem(name: "access_token", value: access)]
        guard let url = parts.url, expected == generation else { throw CancellationError() }
        var request = URLRequest(url: url)
        request.setValue("pan.baidu.com", forHTTPHeaderField: "User-Agent")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        let temporary: URL; let response: URLResponse
        do { (temporary, response) = try await session.download(for: request, delegate: BaiduRedirectGuard(download: true)) }
        catch { if Task.isCancelled { throw CancellationError() }; throw BaiduNativeError.download }
        // URLSession owns the temporary file until return; move into our directory before exposing it.
        defer { try? FileManager.default.removeItem(at: temporary) }
        try Task.checkCancellation()
        guard expected == generation, let http = response as? HTTPURLResponse, http.statusCode == 200,
              let final = http.url, Self.validDownloadURL(final, initial: false) else { throw BaiduNativeError.download }
        let mime = http.value(forHTTPHeaderField: "Content-Type")?.lowercased() ?? ""
        let encoding = http.value(forHTTPHeaderField: "Content-Encoding")?.lowercased()
        guard !mime.hasPrefix("text/"), !mime.contains("json"), !mime.contains("xml"),
              encoding == nil || encoding == "identity",
              let count = (try? FileManager.default.attributesOfItem(atPath: temporary.path)[.size]) as? NSNumber, count.uint64Value > 0,
              file.size == 0 || file.size == count.uint64Value else { throw BaiduNativeError.download }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("Groovebox-Baidu-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
            let destination = directory.appendingPathComponent("audio." + (entry.name as NSString).pathExtension.lowercased())
            try FileManager.default.moveItem(at: temporary, to: destination)
            return destination
        } catch { try? FileManager.default.removeItem(at: directory); throw BaiduNativeError.download }
    }

    nonisolated static func removeTemporaryDownload(_ url: URL) {
        let directory = url.deletingLastPathComponent()
        let root = FileManager.default.temporaryDirectory.standardizedFileURL
        guard directory.deletingLastPathComponent().standardizedFileURL == root,
              directory.lastPathComponent.hasPrefix("Groovebox-Baidu-") else { return }
        try? FileManager.default.removeItem(at: directory)
    }
}
