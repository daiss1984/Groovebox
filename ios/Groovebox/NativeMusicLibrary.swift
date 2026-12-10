import Foundation

struct NativeMusicSnapshot: Sendable {
    let revision: UInt64
    let tracks: [NativeTrack]
}

struct NativeMusicLibraryReceipt<Value: Sendable>: Sendable {
    let result: Result<Value, Error>
    let snapshot: NativeMusicSnapshot
}

/// This actor owns the only store for its root. Its isolated operations contain
/// no suspension points between a mutation and its versioned catalog snapshot.
actor NativeMusicLibrary {
    enum LibraryError: Error, LocalizedError {
        case notOpened
        var errorDescription: String? { "本机曲库尚未打开。" }
    }

    private let root: URL
    private var store: NativeMusicStore?
    private var revision: UInt64 = 0

    /// Construction performs no IO, including when called by a MainActor model.
    init(root: URL) { self.root = root }

    func open() -> NativeMusicLibraryReceipt<Void> {
        let result = Result<Void, Error> {
            if store == nil { store = try NativeMusicStore(root: root) }
        }
        return receipt(result)
    }

    nonisolated func importFile(_ source: URL, originalName: String? = nil,
                                title: String? = nil, artist: String? = nil,
                                album: String? = nil, duration: Double? = nil,
                                cancellation: NativeMusicCancellation = NativeMusicCancellation()) async -> NativeMusicLibraryReceipt<NativeTrack> {
        await withTaskCancellationHandler {
            await performImport(source, originalName: originalName, title: title,
                                artist: artist, album: album, duration: duration,
                                cancellation: cancellation)
        } onCancel: { cancellation.cancel() }
    }

    nonisolated func scanInbox(cancellation: NativeMusicCancellation = NativeMusicCancellation()) async -> NativeMusicLibraryReceipt<[NativeTrack]> {
        await withTaskCancellationHandler {
            await performScan(cancellation: cancellation)
        } onCancel: { cancellation.cancel() }
    }

    nonisolated func remove(ids: Set<UUID>, cancellation: NativeMusicCancellation = NativeMusicCancellation()) async -> NativeMusicLibraryReceipt<Void> {
        await withTaskCancellationHandler {
            await performRemove(ids: ids, cancellation: cancellation)
        } onCancel: { cancellation.cancel() }
    }

    func fileURL(for id: UUID) -> NativeMusicLibraryReceipt<URL> {
        perform { try $0.fileURL(for: id) }
    }

    private func performImport(_ source: URL, originalName: String?, title: String?,
                               artist: String?, album: String?, duration: Double?,
                               cancellation: NativeMusicCancellation) -> NativeMusicLibraryReceipt<NativeTrack> {
        perform {
            try $0.importFile(source, originalName: originalName, title: title,
                              artist: artist, album: album, duration: duration,
                              cancellation: cancellation)
        }
    }

    private func performScan(cancellation: NativeMusicCancellation) -> NativeMusicLibraryReceipt<[NativeTrack]> {
        perform { try $0.scanInbox(cancellation: cancellation) }
    }

    private func performRemove(ids: Set<UUID>, cancellation: NativeMusicCancellation) -> NativeMusicLibraryReceipt<Void> {
        perform { try $0.remove(ids: ids, cancellation: cancellation) }
    }

    private func perform<Value: Sendable>(_ action: (NativeMusicStore) throws -> Value) -> NativeMusicLibraryReceipt<Value> {
        let result = Result<Value, Error> {
            guard let store else { throw LibraryError.notOpened }
            return try action(store)
        }
        // Even a failed scan may have committed preceding songs. Always return
        // that factual state so the UI can apply it before presenting the error.
        return receipt(result)
    }

    private func receipt<Value: Sendable>(_ result: Result<Value, Error>) -> NativeMusicLibraryReceipt<Value> {
        revision += 1
        return NativeMusicLibraryReceipt(result: result,
                                         snapshot: NativeMusicSnapshot(revision: revision, tracks: store?.tracks ?? []))
    }
}
