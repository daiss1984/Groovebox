import Foundation

/// The app connects to one HTTPS server root. No account or token belongs here.
struct ServerAddress: Equatable {
    let url: URL
    // WHATWG Fetch §2.9 Port blocking (reviewed 2026-12-10).
    // https://fetch.spec.whatwg.org/#port-blocking
    private static let badPorts: Set<Int> = [
        0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43,
        53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110, 111, 113,
        115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465,
        512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563,
        587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659,
        4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
        6679, 6697, 10080
    ]

    init(_ input: String) throws {
        let value = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty,
              !value.unicodeScalars.contains(where: { CharacterSet.controlCharacters.contains($0) }),
              var parts = URLComponents(string: value),
              parts.scheme?.lowercased() == "https",
              let host = parts.host, !host.isEmpty,
              host.rangeOfCharacter(from: .whitespacesAndNewlines) == nil,
              !host.contains("%"), !host.contains("\\"),
              parts.user == nil, parts.password == nil,
              parts.query == nil, parts.fragment == nil,
              parts.path.isEmpty || parts.path == "/",
              parts.port == nil || (1...65535).contains(parts.port!),
              let parsed = parts.url, parsed.host != nil else {
            throw AddressError.invalid
        }
        if let port = parts.port, Self.badPorts.contains(port) {
            throw AddressError.blockedPort(port)
        }
        parts.scheme = "https"
        parts.host = host.lowercased()
        parts.path = "/"
        if parts.port == 443 { parts.port = nil }
        guard let canonical = parts.url else { throw AddressError.invalid }
        url = canonical
    }

    func contains(_ candidate: URL) -> Bool {
        candidate.scheme?.lowercased() == "https" &&
        candidate.host?.lowercased() == url.host?.lowercased() &&
        (candidate.port ?? 443) == (url.port ?? 443) &&
        candidate.user == nil && candidate.password == nil
    }

    func containsBlob(_ candidate: URL) -> Bool {
        guard candidate.scheme == "blob",
              let source = URL(string: String(candidate.absoluteString.dropFirst(5))) else { return false }
        return contains(source)
    }

    enum AddressError: LocalizedError {
        case invalid
        case blockedPort(Int)
        var errorDescription: String? {
            switch self {
            case .invalid:
                return "请输入可从 iPhone 访问的 HTTPS 服务器根地址，例如 https://music.example.com/。不能含账号、密码、路径、查询或片段。"
            case .blockedPort(let port):
                return "此端口被 Web 标准禁用（\(port)），无法用作播放器服务器。请使用 HTTPS 默认端口 443 或其他允许的端口。"
            }
        }
    }
}

/// Keep each filename below APFS's 255-byte component limit, UUID prefix included.
enum DownloadFilename {
    static func make(_ suggestion: String, id: UUID = UUID()) -> String {
        let cleaned = suggestion.components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).joined(separator: "_")
        var name = ""
        for character in cleaned {
            if name.utf8.count + String(character).utf8.count > 180 { break }
            name.append(character)
        }
        return id.uuidString + "-" + (name.isEmpty ? "download" : name)
    }
}
