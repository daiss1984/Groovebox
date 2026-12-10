import Foundation

@main struct AddressChecks {
    static func main() throws {
        let address = try ServerAddress("  HTTPS://MUSIC.EXAMPLE.COM:443/  ")
        precondition(address.url.absoluteString == "https://music.example.com/")
        let alternate = try ServerAddress("https://music.example.com:8443")
        precondition(alternate.url.port == 8443)
        let rejected = ["", "http://music.example.com", "javascript:alert(1)", "file:///music", "https://user:secret@music.example.com", "https://@music.example.com", "https://music.example.com/path", "https://music.example.com/?secret=1", "https://music.example.com/#x", "https://music.example.com:0", "https://music.example.com:65536", "https://music.example.com\n.evil.test", "https://bad host.example/", "https://music.example.com%2Fevil/"]
        for value in rejected {
            do { _ = try ServerAddress(value); fatalError("Should reject: \(value)") }
            catch ServerAddress.AddressError.invalid {}
        }
        precondition(address.contains(URL(string:"https://music.example.com/api/stream?x=1")!))
        for value in ["http://music.example.com/", "https://evil.example/", "https://music.example.com:8443/", "https://user@music.example.com/", "https://music.example.com.evil.test/"] {
            precondition(!address.contains(URL(string:value)!))
        }
        precondition(address.containsBlob(URL(string:"blob:https://music.example.com/1234")!))
        precondition(!address.containsBlob(URL(string:"blob:https://evil.test/1234")!))
        precondition(!address.containsBlob(URL(string:"blob:null/1234")!))
        for name in ["", "song.flac", String(repeating:"中",count:200)+".flac", String(repeating:"👨‍👩‍👧‍👦",count:200), "../bad\\music:\n.flac"] {
            let filename = DownloadFilename.make(name)
            precondition(filename.utf8.count <= 217)
            precondition(!filename.contains("/") && !filename.contains("\\") && !filename.contains(":"))
            precondition(!filename.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) })
        }
        print("PASS native Foundation HTTPS/address/origin/blob boundaries and Unicode download filenames")
    }
}
