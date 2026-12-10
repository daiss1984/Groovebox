import Foundation

/// The app connects to one HTTPS server root. No account or token belongs here.
struct ServerAddress: Equatable {
    let url: URL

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
        var errorDescription: String? {
            "请输入可从 iPhone 访问的 HTTPS 服务器根地址，例如 https://music.example.com/。不能含账号、密码、路径、查询或片段。"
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
