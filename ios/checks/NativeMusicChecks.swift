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
        // Multiple selected songs are removed in one catalog transaction; the
        // unrelated song and all user-owned source bytes survive a restart.
        let batchRoot = base.appendingPathComponent("BatchLibrary")
        let batch = try NativeMusicStore(root: batchRoot)
        var batchTracks: [NativeTrack] = []
        var batchSources: [(url: URL, bytes: Data)] = []
        for index in 1...3 {
            let audio = asset.deletingLastPathComponent().appendingPathComponent("demo-\(index).m4a")
            let audioBytes = try Data(contentsOf: audio)
            let userFile = external.appendingPathComponent("batch-\(index).m4a")
            try audioBytes.write(to: userFile)
            batchSources.append((userFile, audioBytes))
            batchTracks.append(try batch.importFile(userFile))
        }
        let removedURLs = try [batchTracks[0], batchTracks[2]].map { try batch.fileURL(for: $0.id) }
        try batch.remove(ids: [batchTracks[0].id, batchTracks[2].id, UUID()])
        try check(batch.tracks == [batchTracks[1]])
        try check(try NativeMusicStore(root: batchRoot).tracks == [batchTracks[1]])
        for removedURL in removedURLs { try check(!fm.fileExists(atPath: removedURL.path)) }
        for source in batchSources { try check(try Data(contentsOf: source.url) == source.bytes) }
        try check(try Data(contentsOf: batch.fileURL(for: batchTracks[1].id)) == batchSources[1].bytes)
        try check(!(try fm.contentsOfDirectory(atPath: batchRoot.path)).contains { $0.hasPrefix(".delete-") })

        // Files exposes this container to the user. If a stored copy vanishes
        // while the app is running, dedupe must not falsely report an import
        // success that still resolves to a missing file.
        let missingRoot = base.appendingPathComponent("MissingCopyLibrary")
        let missing = try NativeMusicStore(root: missingRoot)
        let lost = try missing.importFile(duplicate)
        try fm.removeItem(at: missing.fileURL(for: lost.id))
        let missingCatalog = try Data(contentsOf: missingRoot.appendingPathComponent("catalog.json"))
        do { _ = try missing.importFile(duplicate); fatalError("Missing duplicate falsely reported successful import") }
        catch NativeMusicStore.StoreError.missingTrack {}
        try check(try Data(contentsOf: missingRoot.appendingPathComponent("catalog.json")) == missingCatalog)
        try check(try Data(contentsOf: duplicate) == bytes)
        try check(!(try fm.contentsOfDirectory(atPath: missingRoot.path)).contains { $0.hasPrefix(".import-") })
        let lostURL = missingRoot.appendingPathComponent(lost.storedName)
        try fm.createSymbolicLink(at: lostURL, withDestinationURL: duplicate)
        do { _ = try missing.importFile(duplicate); fatalError("Symlink duplicate falsely reported successful import") }
        catch NativeMusicStore.StoreError.missingTrack {}
        try check(try fm.destinationOfSymbolicLink(atPath: lostURL.path) == duplicate.path)
        try check(try Data(contentsOf: duplicate) == bytes)
        try check(try Data(contentsOf: missingRoot.appendingPathComponent("catalog.json")) == missingCatalog)
        do { try missing.remove(ids: [lost.id]); fatalError("Symlink entry deletion accepted") }
        catch NativeMusicStore.StoreError.missingTrack {}
        try check(try fm.destinationOfSymbolicLink(atPath: lostURL.path) == duplicate.path)
        try check(try Data(contentsOf: duplicate) == bytes)
        try check(try Data(contentsOf: missingRoot.appendingPathComponent("catalog.json")) == missingCatalog)
        try fm.removeItem(at: lostURL)
        let normal = try missing.importFile(source)
        let survivor = try missing.importFile(batchSources[1].url)
        let normalURL = try missing.fileURL(for: normal.id)
        let mixedCatalogURL = missingRoot.appendingPathComponent("catalog.json")
        let mixedCatalog = try Data(contentsOf: mixedCatalogURL)
        try fm.removeItem(at: mixedCatalogURL)
        try fm.createDirectory(at: mixedCatalogURL, withIntermediateDirectories: false)
        let mixedBeforeFiles = Set(try fm.contentsOfDirectory(atPath: missingRoot.path))
        do { try missing.remove(ids: [lost.id, normal.id]); fatalError("Blocked mixed deletion succeeded") }
        catch NativeMusicStore.StoreError.invalidCatalog {}
        try check(missing.tracks == [lost, normal, survivor])
        try check(try Data(contentsOf: normalURL) == changed)
        try check(Set(try fm.contentsOfDirectory(atPath: missingRoot.path)) == mixedBeforeFiles)
        try fm.removeItem(at: mixedCatalogURL)
        try mixedCatalog.write(to: mixedCatalogURL)
        // A missing copy must be removable together with a valid copy. Until
        // this succeeds, missing-copy dedupe rejection otherwise traps the row.
        try missing.remove(ids: [lost.id, normal.id])
        try check(missing.tracks == [survivor])
        try check(try NativeMusicStore(root: missingRoot).tracks == [survivor])
        try check(!fm.fileExists(atPath: lostURL.path) && !fm.fileExists(atPath: normalURL.path))
        try check(try Data(contentsOf: missing.fileURL(for: survivor.id)) == batchSources[1].bytes)
        try check(try Data(contentsOf: source) == changed)
        try check(try Data(contentsOf: duplicate) == bytes)
        try check(try Data(contentsOf: batchSources[1].url) == batchSources[1].bytes)
        try check(!(try fm.contentsOfDirectory(atPath: missingRoot.path)).contains { $0.hasPrefix(".delete-") })
        // Explicitly removing the stale row allows importing that source anew.
        let recovered = try missing.importFile(duplicate)
        try check(recovered.id != lost.id && recovered.sha256 == lost.sha256)
        try check(try Data(contentsOf: missing.fileURL(for: recovered.id)) == bytes)
        try check(try NativeMusicStore(root: missingRoot).tracks == [survivor, recovered])
        print("PASS native local music: real audio SHA256, byte dedupe, missing-copy rejection/recovery, same-name variants, persistence, multi-song/mixed-missing deletion isolation, Inbox scan, symlink/type/path/corrupt/missing catalog rejection, commit rollback")
    }
}
