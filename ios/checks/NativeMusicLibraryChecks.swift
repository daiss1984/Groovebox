import Foundation

@main struct NativeMusicLibraryChecks {
    static func check(_ condition: @autoclosure () throws -> Bool, _ message: String = "Library check failed") throws {
        let value = try condition()
        precondition(value, message)
    }

    static func cancelled<Value>(_ receipt: NativeMusicLibraryReceipt<Value>) -> Bool {
        if case .failure(let error) = receipt.result { return error is CancellationError }
        return false
    }

    // Observe real bytes being copied, rather than guessing a delay or using a
    // mocked store. The upper bound fails the test if no in-flight copy occurs.
    static func waitForCopy(in root: URL, minimumCommitted: Int = 0) async throws -> Bool {
        let deadline = Date().addingTimeInterval(15)
        while Date() < deadline {
            let committed = (try? Data(contentsOf: root.appendingPathComponent("catalog.json")))
                .flatMap { try? JSONDecoder().decode([NativeTrack].self, from: $0) }?.count ?? 0
            for file in try FileManager.default.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
                where file.lastPathComponent.hasPrefix(".import-") {
                let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.int64Value ?? 0
                if committed >= minimumCommitted && size > 1024 * 1024 { return true }
            }
            try await Task.sleep(nanoseconds: 1_000_000)
        }
        return false
    }

    static func noTemporaryFiles(_ root: URL) throws -> Bool {
        !(try FileManager.default.contentsOfDirectory(atPath: root.path)).contains {
            $0.hasPrefix(".import-") || $0.hasPrefix(".delete-")
        }
    }

    static func main() async throws {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("groovebox-library-check-" + UUID().uuidString)
        try fm.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? fm.removeItem(at: base) }
        let working = URL(fileURLWithPath: fm.currentDirectoryPath)
        let asset = [working, working.deletingLastPathComponent()]
            .map { $0.appendingPathComponent("public/assets/demo-1.m4a") }
            .first { fm.fileExists(atPath: $0.path) }!
        let bytes = try Data(contentsOf: asset)
        let source = base.appendingPathComponent("source.m4a")
        try bytes.write(to: source)
        let root = base.appendingPathComponent("Library")
        let library = NativeMusicLibrary(root: root)
        try check(!fm.fileExists(atPath: root.path), "Constructing a worker must perform no filesystem IO")
        let opened = await library.open()
        try opened.result.get()
        try check(opened.snapshot.tracks.isEmpty)
        let imported = await library.importFile(source)
        let track = try imported.result.get()
        try check(imported.snapshot.revision > opened.snapshot.revision && imported.snapshot.tracks == [track])
        let located = await library.fileURL(for: track.id)
        try check(try Data(contentsOf: located.result.get()) == bytes)

        let removeToken = NativeMusicCancellation()
        removeToken.cancel()
        let refusedRemoval = await library.remove(ids: [track.id], cancellation: removeToken)
        try check(cancelled(refusedRemoval) && refusedRemoval.snapshot.tracks == [track])
        let removed = await library.remove(ids: [track.id])
        try removed.result.get()
        try check(removed.snapshot.tracks.isEmpty && removed.snapshot.revision > refusedRemoval.snapshot.revision)
        // A delayed consumer of `imported` can identify its snapshot as older.
        try check(imported.snapshot.revision < removed.snapshot.revision)
        let missing = await library.fileURL(for: track.id)
        if case .success = missing.result { fatalError("Removed track still resolves") }
        try check(missing.snapshot.tracks.isEmpty && missing.snapshot.revision > removed.snapshot.revision)
        try check(try NativeMusicStore(root: root).tracks.isEmpty)
        try check(try Data(contentsOf: source) == bytes)

        // A real unreadable second file makes scan fail after committing its
        // first file. Its failure receipt must carry that partial success.
        let partialRoot = base.appendingPathComponent("PartialScan")
        let partial = NativeMusicLibrary(root: partialRoot)
        let partialOpen = await partial.open()
        try partialOpen.result.get()
        let inbox = partialRoot.appendingPathComponent("Inbox")
        let firstSource = inbox.appendingPathComponent("a.m4a")
        let denied = inbox.appendingPathComponent("b.m4a")
        try bytes.write(to: firstSource)
        try bytes.write(to: denied)
        try fm.setAttributes([.posixPermissions: 0], ofItemAtPath: denied.path)
        let partialResult = await partial.scanInbox()
        try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: denied.path)
        if case .success = partialResult.result { fatalError("Unreadable fixture did not cause a real scan failure") }
        try check(partialResult.snapshot.tracks.count == 1)
        try check(partialResult.snapshot.revision > partialOpen.snapshot.revision)
        try check(try NativeMusicStore(root: partialRoot).tracks == partialResult.snapshot.tracks)
        try check(try Data(contentsOf: firstSource) == bytes && Data(contentsOf: denied) == bytes)
        try check(try noTemporaryFiles(partialRoot))

        // Synthetic large byte fixture exercises real stream copying and SHA;
        // it is not used as proof of codec support or playback quality.
        let large = base.appendingPathComponent("large.wav")
        try check(fm.createFile(atPath: large.path, contents: nil))
        let handle = try FileHandle(forWritingTo: large)
        let largeSize: UInt64 = 512 * 1024 * 1024
        try handle.truncate(atOffset: largeSize)
        try handle.close()
        let importing = Task { await library.importFile(large) }
        let importCopyStarted = try await waitForCopy(in: root)
        try check(importCopyStarted, "Real import never entered its copy loop")
        // This hop completes while worker IO is active; MainActor is not the
        // actor doing the synchronous copy/hash work.
        await MainActor.run {}
        importing.cancel()
        let importCancelled = await importing.value
        try check(cancelled(importCancelled) && importCancelled.snapshot.tracks.isEmpty)
        try check(try noTemporaryFiles(root))
        let attributes = try fm.attributesOfItem(atPath: large.path)
        try check((attributes[.size] as? NSNumber)?.uint64Value == largeSize)
        try check(try Data(contentsOf: source) == bytes)
        try check(try NativeMusicStore(root: root).tracks.isEmpty)

        // Cancelling before the actor receives a request must not begin copying.
        let blocking = Task { await library.importFile(large) }
        let blockingCopyStarted = try await waitForCopy(in: root)
        try check(blockingCopyStarted)
        let queued = Task { await library.importFile(source) }
        queued.cancel()
        blocking.cancel()
        let blockedCancelled = await blocking.value
        try check(cancelled(blockedCancelled))
        let queuedCancelled = await queued.value
        try check(cancelled(queuedCancelled) && queuedCancelled.snapshot.tracks.isEmpty)
        try check(try noTemporaryFiles(root))

        // Cancelling a scan retains preceding commits and returns their actual
        // snapshot; cancellation does not roll back or hide completed songs.
        let scanRoot = base.appendingPathComponent("CancelledScan")
        let scanningLibrary = NativeMusicLibrary(root: scanRoot)
        let scanOpen = await scanningLibrary.open()
        try scanOpen.result.get()
        let scanInbox = scanRoot.appendingPathComponent("Inbox")
        try bytes.write(to: scanInbox.appendingPathComponent("a.m4a"))
        try fm.copyItem(at: large, to: scanInbox.appendingPathComponent("b.wav"))
        let scanning = Task { await scanningLibrary.scanInbox() }
        // The first M4A is itself larger than 1 MB. Require its real catalog
        // commit as well, so cancellation targets the second file's copy.
        let scanCopyStarted = try await waitForCopy(in: scanRoot, minimumCommitted: 1)
        try check(scanCopyStarted, "Scan never reached its second source")
        scanning.cancel()
        let scanCancelled = await scanning.value
        try check(cancelled(scanCancelled) && scanCancelled.snapshot.tracks.count == 1)
        try check(try NativeMusicStore(root: scanRoot).tracks == scanCancelled.snapshot.tracks)
        try check(try Data(contentsOf: scanInbox.appendingPathComponent("a.m4a")) == bytes)
        try check(try noTemporaryFiles(scanRoot))
        print("PASS native library actor: no-IO construction, versioned receipts, lookup/removal, original bytes, partial scan errors, real stream-copy cancellation and cleanup, cancelled scan retains committed snapshot")
    }
}
