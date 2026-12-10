import Foundation
import CryptoKit
import Darwin

struct NativeTrack: Codable, Identifiable, Equatable, Sendable {
    let id: UUID
    let title: String
    let artist: String
    let album: String
    let originalName: String
    let storedName: String
    let importedAt: Date
    let duration: Double?
    let sha256: String
}

/// Cancellation is signalled from outside the library actor while synchronous
/// file IO runs. No caller returns until that IO and its cleanup have finished.
final class NativeMusicCancellation: @unchecked Sendable {
    private let lock = NSLock()
    private var cancelled = false
    func cancel() { lock.lock(); cancelled = true; lock.unlock() }
    func check() throws {
        lock.lock(); let stopped = cancelled; lock.unlock()
        if stopped { throw CancellationError() }
    }
}

/// All catalog and file operations are serialized by this instance's lock.
/// The app must share one store instance per root directory.
final class NativeMusicStore {
    enum StoreError: Error, LocalizedError {
        case invalidFile, unsupportedType, invalidCatalog, missingTrack
        var errorDescription: String? {
            switch self {
            case .invalidFile: return "无法导入：请选择普通音乐文件，不支持符号链接。"
            case .unsupportedType: return "此文件类型不支持导入。"
            case .invalidCatalog: return "本地曲库目录损坏，已保留原文件，请勿覆盖。"
            case .missingTrack: return "找不到本地音乐文件。"
            }
        }
    }
    private static let extensions: Set<String> = ["mp3", "m4a", "aac", "wav", "flac", "aif", "aiff", "alac", "ogg", "opus", "caf"]
    private let lock = NSLock()
    private let root: URL
    private let catalogURL: URL
    private let fm = FileManager.default
    private var catalog: [NativeTrack] = []
    let inboxURL: URL
    var tracks: [NativeTrack] { locked { catalog } }

    init(root: URL) throws {
        guard root.isFileURL else { throw StoreError.invalidFile }
        self.root = root.standardizedFileURL
        catalogURL = self.root.appendingPathComponent("catalog.json")
        inboxURL = self.root.appendingPathComponent("Inbox", isDirectory: true)
        try Self.directory(self.root)
        try Self.directory(inboxURL)
        if !Self.exists(catalogURL) {
            // Absence is only a new library when no app audio/recovery files exist.
            // Losing the catalog must never silently turn existing media into an empty library.
            let existing = try fm.contentsOfDirectory(at: self.root, includingPropertiesForKeys: nil)
            if existing.contains(where: {
                Self.extensions.contains($0.pathExtension.lowercased()) ||
                $0.lastPathComponent.hasPrefix(".import-") || $0.lastPathComponent.hasPrefix(".delete-")
            }) { throw StoreError.invalidCatalog }
        }
        if Self.exists(catalogURL) {
            guard Self.regular(catalogURL) else { throw StoreError.invalidCatalog }
            do { catalog = try JSONDecoder().decode([NativeTrack].self, from: Data(contentsOf: catalogURL)) }
            catch { throw StoreError.invalidCatalog }
            var ids = Set<UUID>(), names = Set<String>(), hashes = Set<String>()
            for track in catalog {
                let ext = URL(fileURLWithPath: track.storedName).pathExtension.lowercased()
                guard track.storedName == track.id.uuidString + "." + ext,
                      Self.extensions.contains(ext),
                      track.sha256.count == 64,
                      track.sha256.allSatisfy({ "0123456789abcdef".contains($0) }),
                      ids.insert(track.id).inserted, names.insert(track.storedName).inserted,
                      hashes.insert(track.sha256).inserted,
                      track.duration.map({ $0.isFinite && $0 >= 0 }) ?? true,
                      Self.regular(self.root.appendingPathComponent(track.storedName)) else {
                    throw StoreError.invalidCatalog
                }
            }
        }
    }

    func fileURL(for id: UUID) throws -> URL {
        try locked {
            guard let track = catalog.first(where: { $0.id == id }) else { throw StoreError.missingTrack }
            let url = root.appendingPathComponent(track.storedName)
            guard Self.regular(url) else { throw StoreError.missingTrack }
            return url
        }
    }

    func importFile(_ source: URL, originalName: String? = nil, title: String? = nil,
                    artist: String? = nil, album: String? = nil, duration: Double? = nil,
                    cancellation: NativeMusicCancellation? = nil) throws -> NativeTrack {
        try locked { try importUnlocked(source, originalName: originalName, title: title, artist: artist, album: album, duration: duration, cancellation: cancellation) }
    }

    private func importUnlocked(_ source: URL, originalName: String? = nil, title: String? = nil,
                                artist: String? = nil, album: String? = nil, duration: Double? = nil,
                                cancellation: NativeMusicCancellation? = nil) throws -> NativeTrack {
        try cancellation?.check()
        guard source.isFileURL, Self.regular(source), duration.map({ $0.isFinite && $0 >= 0 }) ?? true else { throw StoreError.invalidFile }
        let name = originalName ?? source.lastPathComponent
        let ext = URL(fileURLWithPath: name).pathExtension.lowercased()
        guard Self.extensions.contains(ext) else { throw StoreError.unsupportedType }
        // O_NOFOLLOW closes the leaf symlink race between validation and opening.
        let fd = open(source.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK)
        guard fd >= 0 else { throw StoreError.invalidFile }
        let input = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? input.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG else { throw StoreError.invalidFile }
        let temporary = root.appendingPathComponent(".import-" + UUID().uuidString)
        guard fm.createFile(atPath: temporary.path, contents: nil) else { throw StoreError.invalidFile }
        defer { try? fm.removeItem(at: temporary) }
        let output = try FileHandle(forWritingTo: temporary)
        var digest = SHA256()
        do {
            while let bytes = try input.read(upToCount: 1024 * 1024), !bytes.isEmpty {
                try cancellation?.check()
                digest.update(data: bytes)
                try output.write(contentsOf: bytes)
            }
            try cancellation?.check()
            try output.synchronize()
            try output.close()
        } catch { try? output.close(); throw error }
        let hash = digest.finalize().map { String(format: "%02x", $0) }.joined()
        try cancellation?.check()
        if let existing = catalog.first(where: { $0.sha256 == hash }) {
            // The Files app can remove or replace a copy while this store stays
            // alive. A dedupe hit only succeeds when its destination still exists.
            guard Self.regular(root.appendingPathComponent(existing.storedName)) else { throw StoreError.missingTrack }
            return existing
        }
        let id = UUID()
        let storedName = id.uuidString + "." + ext
        let destination = root.appendingPathComponent(storedName)
        let track = NativeTrack(id: id, title: title ?? URL(fileURLWithPath: name).deletingPathExtension().lastPathComponent,
                                artist: artist ?? "", album: album ?? "", originalName: name,
                                storedName: storedName, importedAt: Date(), duration: duration, sha256: hash)
        try fm.moveItem(at: temporary, to: destination)
        do {
            // This is the cancellation boundary. Once the catalog transaction
            // starts, finish it and report the actual stored state.
            try cancellation?.check()
            try commit(catalog + [track])
        }
        catch { try? fm.removeItem(at: destination); throw error }
        return track
    }

    func remove(ids: Set<UUID>, cancellation: NativeMusicCancellation? = nil) throws {
        try locked {
            try cancellation?.check()
            let removed = catalog.filter { ids.contains($0.id) }
            guard !removed.isEmpty else { return }
            // Hard-link backups keep original bytes available for rollback without copying
            // entire songs. Until catalog commit, every original path still exists.
            let previous = catalog
            var backups: [(original: URL, backup: URL)] = []
            var preserveBackups = false
            defer {
                if !preserveBackups { for pair in backups { try? fm.removeItem(at: pair.backup) } }
            }
            for track in removed {
                try cancellation?.check()
                let original = root.appendingPathComponent(track.storedName)
                var info = stat()
                if lstat(original.path, &info) != 0 {
                    // A user may have deleted this App copy in Files. Remove
                    // its stale catalog entry, but never treat access errors
                    // or an existing symlink/special file as a missing copy.
                    guard errno == ENOENT else { throw StoreError.missingTrack }
                    continue
                }
                guard (info.st_mode & S_IFMT) == S_IFREG else { throw StoreError.missingTrack }
                let backup = root.appendingPathComponent(".delete-" + UUID().uuidString)
                try fm.linkItem(at: original, to: backup)
                backups.append((original, backup))
            }
            try cancellation?.check()
            try commit(catalog.filter { !ids.contains($0.id) })
            do {
                for pair in backups { try fm.removeItem(at: pair.original) }
            } catch {
                // Restore bytes before reinstating catalog references. If the filesystem
                // itself prevents recovery, retain backups for manual recovery.
                do {
                    for pair in backups where !Self.exists(pair.original) {
                        try fm.linkItem(at: pair.backup, to: pair.original)
                    }
                    try commit(previous)
                } catch { preserveBackups = true; throw error }
                throw error
            }
        }
    }

    func scanInbox(cancellation: NativeMusicCancellation? = nil) throws -> [NativeTrack] {
        try locked {
            try cancellation?.check()
            guard Self.isDirectory(inboxURL) else { throw StoreError.invalidFile }
            var imported: [NativeTrack] = []
            for url in try fm.contentsOfDirectory(at: inboxURL, includingPropertiesForKeys: nil).sorted(by: { $0.lastPathComponent < $1.lastPathComponent }) {
                try cancellation?.check()
                guard Self.regular(url), Self.extensions.contains(url.pathExtension.lowercased()) else { continue }
                let track = try importUnlocked(url, cancellation: cancellation)
                if !imported.contains(where: { $0.id == track.id }) { imported.append(track) }
            }
            return imported
        }
    }

    private func commit(_ next: [NativeTrack]) throws {
        if Self.exists(catalogURL), !Self.regular(catalogURL) { throw StoreError.invalidCatalog }
        try JSONEncoder().encode(next).write(to: catalogURL, options: .atomic)
        catalog = next
    }
    private func locked<T>(_ action: () throws -> T) rethrows -> T {
        lock.lock(); defer { lock.unlock() }; return try action()
    }
    private static func exists(_ url: URL) -> Bool {
        var value = stat(); return lstat(url.path, &value) == 0
    }
    private static func regular(_ url: URL) -> Bool {
        var value = stat(); return lstat(url.path, &value) == 0 && (value.st_mode & S_IFMT) == S_IFREG
    }
    private static func isDirectory(_ url: URL) -> Bool {
        var value = stat(); return lstat(url.path, &value) == 0 && (value.st_mode & S_IFMT) == S_IFDIR
    }
    private static func directory(_ url: URL) throws {
        if exists(url) { guard isDirectory(url) else { throw StoreError.invalidFile } }
        else { try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true) }
    }
}
