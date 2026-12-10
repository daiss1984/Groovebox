import Foundation
import CryptoKit

@main struct NativeMusicChecks {
    static func check(_ condition: @autoclosure () throws -> Bool) throws {
        let value = try condition(); precondition(value)
    }
    static func main() throws {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("groovebox-native-check-" + UUID().uuidString)
        try fm.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }
        let root = base.appendingPathComponent("Library")
        let external = base.appendingPathComponent("external", isDirectory: true)
        try fm.createDirectory(at: external, withIntermediateDirectories: true)
        let source = external.appendingPathComponent("same.m4a")
        // Real bundled audio bytes, not a mocked data provider.
        let working = URL(fileURLWithPath: fm.currentDirectoryPath)
        let asset = [working, working.deletingLastPathComponent()]
            .map { $0.appendingPathComponent("public/assets/demo-1.m4a") }
            .first { fm.fileExists(atPath: $0.path) }!
        let bytes = try Data(contentsOf: asset)
        try bytes.write(to: source)
        let store = try NativeMusicStore(root: root)
        try check(store.tracks.isEmpty)
        let first = try store.importFile(source, title: "Original", artist: "Artist", album: "Album", duration: 12)
        try check(first.sha256 == SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined())
        try check(first.originalName == "same.m4a" && first.title == "Original")
        try check(first.storedName == first.id.uuidString + ".m4a")
        try check(try Data(contentsOf: store.fileURL(for: first.id)) == bytes)
        let duplicate = external.appendingPathComponent("renamed.mp3")
        try bytes.write(to: duplicate)
        try check(try store.importFile(duplicate).id == first.id)
        try check(store.tracks.count == 1)
        var changed = bytes; changed.append(42)
        try changed.write(to: source)
        let second = try store.importFile(source)
        try check(second.id != first.id && second.originalName == first.originalName)
        try check(store.tracks.count == 2)
        let restarted = try NativeMusicStore(root: root)
        try check(restarted.tracks == store.tracks)
        try store.remove(ids: [first.id])
        try check(store.tracks == [second])
        try check(try Data(contentsOf: source) == changed)
        try check(try Data(contentsOf: duplicate) == bytes)
        do { _ = try store.fileURL(for: first.id); fatalError("Deleted track resolved") }
        catch NativeMusicStore.StoreError.missingTrack {}
        let inboxSong = store.inboxURL.appendingPathComponent("inbox.m4a")
        try bytes.write(to: inboxSong)
        let link = store.inboxURL.appendingPathComponent("linked.m4a")
        try fm.createSymbolicLink(at: link, withDestinationURL: source)
        try bytes.write(to: store.inboxURL.appendingPathComponent("ignore.txt"))
        let scan = try store.scanInbox()
        try check(scan.count == 1 && scan[0].sha256 == first.sha256)
        do { _ = try store.importFile(link); fatalError("Symlink accepted") }
        catch NativeMusicStore.StoreError.invalidFile {}
        do { _ = try store.importFile(source, originalName: "bad.exe"); fatalError("Unsupported accepted") }
        catch NativeMusicStore.StoreError.unsupportedType {}
        try store.remove(ids: [scan[0].id])
        let afterDelete = try NativeMusicStore(root: root)
        try check(afterDelete.tracks == [second]) // No startup Inbox rescan.
        try check(fm.fileExists(atPath: inboxSong.path))
        let catalog = root.appendingPathComponent("catalog.json")
        let goodCatalog = try Data(contentsOf: catalog)
        // A missing catalog beside existing app audio is a recovery error, not a new library.
        try fm.removeItem(at: catalog)
        do { _ = try NativeMusicStore(root: root); fatalError("Missing catalog erased library") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try check(!fm.fileExists(atPath: catalog.path))
        try check(try Data(contentsOf: store.fileURL(for: second.id)) == changed)
        try goodCatalog.write(to: catalog)
        // A bad catalog is rejected, never silently replaced with an empty catalog.
        try Data("{bad json".utf8).write(to: catalog)
        do { _ = try NativeMusicStore(root: root); fatalError("Bad JSON accepted") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try check(try String(contentsOf: catalog, encoding: .utf8) == "{bad json")
        var malicious = try JSONSerialization.jsonObject(with: goodCatalog) as! [[String: Any]]
        malicious[0]["storedName"] = "../external/same.m4a"
        try JSONSerialization.data(withJSONObject: malicious).write(to: catalog)
        do { _ = try NativeMusicStore(root: root); fatalError("Traversal accepted") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try goodCatalog.write(to: catalog)
        // Failed catalog commits cannot leave a new audio file or remove old bytes.
        try fm.removeItem(at: catalog)
        try fm.createDirectory(at: catalog, withIntermediateDirectories: false)
        let beforeFiles = Set(try fm.contentsOfDirectory(atPath: root.path))
        do { _ = try store.importFile(inboxSong); fatalError("Blocked catalog import succeeded") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try check(Set(try fm.contentsOfDirectory(atPath: root.path)) == beforeFiles)
        do { try store.remove(ids: [second.id]); fatalError("Blocked catalog deletion succeeded") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try check(store.tracks == [second])
        try check(try Data(contentsOf: store.fileURL(for: second.id)) == changed)
        try check(Set(try fm.contentsOfDirectory(atPath: root.path)) == beforeFiles)
        print("PASS native local music: real audio SHA256, byte dedupe, same-name variants, persistence, deletion isolation, Inbox scan, symlink/type/path/corrupt/missing catalog rejection, commit rollback")
    }
}
