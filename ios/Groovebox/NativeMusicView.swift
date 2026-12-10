import SwiftUI
import AVFoundation
import UniformTypeIdentifiers
import MediaPlayer

@MainActor
final class NativeMusicModel: ObservableObject {
    @Published private(set) var tracks: [NativeTrack] = []
    @Published private(set) var current: NativeTrack?
    @Published private(set) var playing = false
    @Published private(set) var elapsed: Double = 0
    @Published private(set) var duration: Double = 0
    @Published private(set) var importing = false
    @Published private(set) var storageError: String?
    @Published private(set) var loading = true
    @Published private(set) var available = false
    @Published var error: String?
    private let libraryWorker: NativeMusicLibrary
    private var appliedRevision: UInt64?
    private var playbackRequest = UUID()
    private var pendingPlaybackTrack: UUID?
    private var pendingDeletions = Set<UUID>()
    private let player = AVPlayer()
    private var timeObserver: Any?
    private var completionObserver: NSObjectProtocol?
    private var itemObservation: NSKeyValueObservation?
    private var playbackObservation: NSKeyValueObservation?
    private var importCount = 0
    private var requestedPlayback = false
    private var sessionObservers: [NSObjectProtocol] = []
    private var remoteTargets: [(MPRemoteCommand, Any)] = []
    private var remotePlaybackEnabled = true
    private var remoteGeneration = UUID()
    private var audioInterrupted = false
    private var interruptedTrack: UUID?


    init() {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let worker = NativeMusicLibrary(root: documents.appendingPathComponent("NativeMusic", isDirectory: true))
        libraryWorker = worker
        // Opening, catalog validation and every file operation execute on the
        // library actor; the MainActor only publishes immutable snapshots.
        Task { @MainActor [weak self] in
            let receipt = await worker.open()
            guard let self else { return }
            self.apply(receipt.snapshot)
            do {
                try receipt.result.get()
                self.available = true
            } catch {
                self.storageError = "本机曲库无法打开，原文件已保留。" + error.localizedDescription
            }
            self.loading = false
        }
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 0.25, preferredTimescale: 600), queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                let seconds = self.player.currentTime().seconds
                if seconds.isFinite { self.elapsed = max(0, seconds) }
                let length = self.player.currentItem?.duration.seconds ?? 0
                if length.isFinite && length > 0 { self.duration = length }
                self.updateNowPlaying()
            }
        }
        playbackObservation = player.observe(\.timeControlStatus, options: [.initial, .new]) { [weak self] player, _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.playing = self.player.timeControlStatus == .playing
                self.updateNowPlaying()
            }
        }
        let notifications = NotificationCenter.default
        sessionObservers.append(notifications.addObserver(forName: AVAudioSession.interruptionNotification, object: AVAudioSession.sharedInstance(), queue: .main) { [weak self] notification in
            let type = (notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? NSNumber)?.uintValue
            let options = (notification.userInfo?[AVAudioSessionInterruptionOptionKey] as? NSNumber)?.uintValue ?? 0
            Task { @MainActor [weak self] in self?.handleInterruption(type: type, options: options) }
        })
        sessionObservers.append(notifications.addObserver(forName: AVAudioSession.routeChangeNotification, object: AVAudioSession.sharedInstance(), queue: .main) { [weak self] notification in
            let reason = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue
            Task { @MainActor [weak self] in
                if reason == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue { self?.pause() }
            }
        })
    }

    deinit {
        if let timeObserver { player.removeTimeObserver(timeObserver) }
        if let completionObserver { NotificationCenter.default.removeObserver(completionObserver) }
        itemObservation?.invalidate()
        playbackObservation?.invalidate()
        for observer in sessionObservers { NotificationCenter.default.removeObserver(observer) }
        for (command, target) in remoteTargets { command.removeTarget(target) }
    }

    private func requireLibrary() throws {
        guard available else {
            throw MusicError.unavailable(storageError ?? (loading ? "本机曲库正在加载，请稍后重试。" : "本机曲库不可用。"))
        }
    }

    private func apply(_ snapshot: NativeMusicSnapshot) {
        if let appliedRevision, snapshot.revision <= appliedRevision { return }
        appliedRevision = snapshot.revision
        tracks = snapshot.tracks
        if let current, !tracks.contains(where: { $0.id == current.id }) {
            // A user may already have selected a surviving song while deletion
            // of the old item was queued. Preserve that newer playback request.
            let pendingSurvives = pendingPlaybackTrack.map { id in
                tracks.contains(where: { $0.id == id }) && !pendingDeletions.contains(id)
            } ?? false
            if !pendingSurvives { invalidatePlaybackRequest() }
            pausePlayer()
            clearItemObservers()
            player.replaceCurrentItem(with: nil)
            self.current = nil
            invalidateRemoteCommands()
            playing = false
            elapsed = 0
            duration = 0
        }
        updateNowPlaying()
    }

    private func beginLibraryOperation() {
        importCount += 1
        importing = true
    }

    private func endLibraryOperation() {
        importCount -= 1
        importing = importCount > 0
    }

    private func invalidatePlaybackRequest() {
        playbackRequest = UUID()
        pendingPlaybackTrack = nil
    }

    /// Also used by the native Baidu client before it deletes its temporary file.
    func importDownloadedFile(_ url: URL, originalName: String) async throws -> NativeTrack {
        try Task.checkCancellation()
        try requireLibrary()
        beginLibraryOperation()
        defer { endLibraryOperation() }
        let scope = url.startAccessingSecurityScopedResource()
        defer { if scope { url.stopAccessingSecurityScopedResource() } }
        let asset = AVURLAsset(url: url)
        var title: String?, artist: String?, album: String?, length: Double?
        if let time = try? await asset.load(.duration), time.seconds.isFinite, time.seconds >= 0 { length = time.seconds }
        if let metadata = try? await asset.load(.commonMetadata) {
            for item in metadata {
                guard let text = try? await item.load(.stringValue), !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { continue }
                if item.commonKey == .commonKeyTitle { title = text }
                if item.commonKey == .commonKeyArtist { artist = text }
                if item.commonKey == .commonKeyAlbumName { album = text }
            }
        }
        try Task.checkCancellation()
        let receipt = await libraryWorker.importFile(url, originalName: originalName, title: title, artist: artist, album: album, duration: length)
        // Even a failed operation may have a newer partial-success snapshot.
        // Await the worker's complete exit before releasing source access.
        apply(receipt.snapshot)
        return try receipt.result.get()
    }

    func importFiles(_ urls: [URL]) async {
        var failures: [String] = []
        for url in urls {
            do { _ = try await importDownloadedFile(url, originalName: url.lastPathComponent) }
            catch is CancellationError { break }
            catch { failures.append(url.lastPathComponent + "：" + error.localizedDescription) }
        }
        if !failures.isEmpty { error = failures.joined(separator: "\n") }
    }

    func scanInbox() {
        guard available, !importing else { return }
        beginLibraryOperation()
        Task { @MainActor [weak self, libraryWorker] in
            let receipt = await libraryWorker.scanInbox()
            guard let self else { return }
            defer { self.endLibraryOperation() }
            self.apply(receipt.snapshot)
            do { _ = try receipt.result.get() }
            catch { self.error = error.localizedDescription }
        }
    }

    func play(_ track: NativeTrack) {
        guard available, remotePlaybackEnabled, !pendingDeletions.contains(track.id),
              tracks.contains(where: { $0.id == track.id }) else { return }
        pause()
        invalidateRemoteCommands()
        let request = UUID()
        playbackRequest = request
        pendingPlaybackTrack = track.id
        Task { @MainActor [weak self, libraryWorker] in
            let receipt = await libraryWorker.fileURL(for: track.id)
            guard let self else { return }
            self.apply(receipt.snapshot)
            guard self.playbackRequest == request, self.remotePlaybackEnabled,
                  !self.pendingDeletions.contains(track.id), self.tracks.contains(where: { $0.id == track.id }) else { return }
            self.pendingPlaybackTrack = nil
            do { self.startPlayback(track, url: try receipt.result.get()) }
            catch { self.error = error.localizedDescription }
        }
    }

    private func startPlayback(_ track: NativeTrack, url: URL) {
        interruptedTrack = nil
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
            // Invalidate commands queued for the previous item before replacing it.
            invalidateRemoteCommands()
            clearItemObservers()
            let item = AVPlayerItem(url: url)
            current = track
            elapsed = 0
            duration = track.duration ?? 0
            error = nil
            player.replaceCurrentItem(with: item)
            itemObservation = item.observe(\.status, options: [.initial, .new]) { [weak self] item, _ in
                Task { @MainActor [weak self] in
                    guard let self, self.player.currentItem === item else { return }
                    if item.status == .failed, self.pendingPlaybackTrack == nil {
                        self.pause()
                        self.error = item.error?.localizedDescription ?? "此音频无法由当前 iOS 解码。"
                    }
                }
            }
            completionObserver = NotificationCenter.default.addObserver(forName: .AVPlayerItemDidPlayToEndTime, object: item, queue: .main) { [weak self] _ in
                Task { @MainActor [weak self] in
                    guard let self, self.player.currentItem === item, self.requestedPlayback else { return }
                    self.next()
                }
            }
            requestedPlayback = true
            player.play()
            updateNowPlaying()
        } catch { self.error = error.localizedDescription }
    }

    func pause() {
        invalidatePlaybackRequest()
        pausePlayer()
        updateNowPlaying()
    }

    private func pausePlayer() {
        interruptedTrack = nil
        requestedPlayback = false
        player.pause()
        playing = false
    }

    /// The optional Web player owns system playback while its tab is selected.
    func setRemotePlaybackEnabled(_ enabled: Bool) {
        guard enabled != remotePlaybackEnabled else { return }
        if !enabled { pause() }
        remotePlaybackEnabled = enabled
        if !enabled {
            invalidateRemoteCommands()
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        } else { updateNowPlaying() }
    }

    private func resumePlayback() {
        guard remotePlaybackEnabled, pendingPlaybackTrack == nil, let current,
              !pendingDeletions.contains(current.id), tracks.contains(where: { $0.id == current.id }) else { return }
        invalidatePlaybackRequest()
        interruptedTrack = nil
        if player.currentItem?.status == .failed {
            error = player.currentItem?.error?.localizedDescription ?? "此音频无法由当前 iOS 解码。"
            return
        }
        if duration > 0 && elapsed >= duration - 0.1 { seek(to: 0) }
        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .default)
            try AVAudioSession.sharedInstance().setActive(true)
            requestedPlayback = true
            player.play()
            updateNowPlaying()
        } catch { self.error = error.localizedDescription }
    }

    private func handleInterruption(type: UInt?, options: UInt) {
        guard let type, let interruption = AVAudioSession.InterruptionType(rawValue: type) else { return }
        switch interruption {
        case .began:
            guard remotePlaybackEnabled, !audioInterrupted else { return }
            audioInterrupted = true
            let resume = requestedPlayback ? current?.id : nil
            pause()
            interruptedTrack = resume
        case .ended:
            guard audioInterrupted else { return }
            audioInterrupted = false
            let resume = interruptedTrack
            interruptedTrack = nil
            if remotePlaybackEnabled, let resume, current?.id == resume,
               AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume) {
                resumePlayback()
            }
        @unknown default: pause()
        }
    }

    func togglePlayback() {
        guard remotePlaybackEnabled else { return }
        if pendingPlaybackTrack != nil { pause(); return }
        if playing || requestedPlayback { pause() }
        else if current != nil { resumePlayback() }
        else if let first = tracks.first { play(first) }
    }

    func seek(to seconds: Double) {
        guard let current, !pendingDeletions.contains(current.id), seconds.isFinite else { return }
        invalidatePlaybackRequest()
        let position = min(max(0, seconds), max(duration, 0))
        player.seek(to: CMTime(seconds: position, preferredTimescale: 600))
        elapsed = position
        updateNowPlaying()
    }

    func next() {
        guard let current, let index = tracks.firstIndex(where: { $0.id == current.id }), index + 1 < tracks.count else {
            pause()
            return
        }
        play(tracks[index + 1])
    }

    func previous() {
        guard let current, let index = tracks.firstIndex(where: { $0.id == current.id }) else { return }
        if pendingDeletions.contains(current.id) {
            if index > 0 { play(tracks[index - 1]) }
        } else if elapsed > 3 || index == 0 { seek(to: 0) }
        else { play(tracks[index - 1]) }
    }

    func remove(ids: Set<UUID>) {
        guard available, !ids.isEmpty else { return }
        let deleting = ids.subtracting(pendingDeletions)
        guard !deleting.isEmpty else { return }
        pendingDeletions.formUnion(deleting)
        if current.map({ deleting.contains($0.id) }) == true || pendingPlaybackTrack.map({ deleting.contains($0) }) == true {
            pause()
        }
        beginLibraryOperation()
        Task { @MainActor [weak self, libraryWorker] in
            let receipt = await libraryWorker.remove(ids: deleting)
            guard let self else { return }
            defer {
                self.pendingDeletions.subtract(deleting)
                self.endLibraryOperation()
            }
            self.apply(receipt.snapshot)
            do { try receipt.result.get() }
            catch { self.error = error.localizedDescription }
        }
    }

    private func invalidateRemoteCommands() {
        remoteGeneration = UUID()
        for (command, target) in remoteTargets { command.removeTarget(target) }
        remoteTargets.removeAll()
    }

    private func installRemoteCommands() {
        guard remoteTargets.isEmpty else { return }
        let center = MPRemoteCommandCenter.shared()
        let generation = remoteGeneration
        func add(_ command: MPRemoteCommand, _ action: @escaping @MainActor @Sendable (NativeMusicModel, Double?) -> Void) {
            let target = command.addTarget { [weak self] event in
                guard self != nil else { return .commandFailed }
                // Extract a Sendable scalar before hopping to the MainActor.
                let position = (event as? MPChangePlaybackPositionCommandEvent)?.positionTime
                Task { @MainActor [weak self] in
                    guard let self, self.remotePlaybackEnabled, self.remoteGeneration == generation,
                          self.current != nil else { return }
                    action(self, position)
                }
                return .success
            }
            remoteTargets.append((command, target))
        }
        add(center.playCommand) { model, _ in model.resumePlayback() }
        add(center.pauseCommand) { model, _ in model.pause() }
        add(center.togglePlayPauseCommand) { model, _ in model.togglePlayback() }
        add(center.nextTrackCommand) { model, _ in model.next() }
        add(center.previousTrackCommand) { model, _ in model.previous() }
        add(center.changePlaybackPositionCommand) { model, position in
            if let position { model.seek(to: position) }
        }
    }

    private func updateNowPlaying() {
        // Do not overwrite the optional Web player's system media state.
        guard remotePlaybackEnabled else { return }
        guard let current else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
            for (command, _) in remoteTargets { command.isEnabled = false }
            return
        }
        installRemoteCommands()
        var info: [String: Any] = [
            MPMediaItemPropertyTitle: current.title,
            MPMediaItemPropertyArtist: current.artist,
            MPMediaItemPropertyAlbumTitle: current.album,
            MPNowPlayingInfoPropertyElapsedPlaybackTime: elapsed,
            MPNowPlayingInfoPropertyPlaybackRate: playing ? 1.0 : 0.0,
            MPNowPlayingInfoPropertyDefaultPlaybackRate: 1.0,
            MPNowPlayingInfoPropertyMediaType: MPNowPlayingInfoMediaType.audio.rawValue,
            MPNowPlayingInfoPropertyIsLiveStream: false
        ]
        if duration > 0 { info[MPMediaItemPropertyPlaybackDuration] = duration }
        MPNowPlayingInfoCenter.default().nowPlayingInfo = info
        let center = MPRemoteCommandCenter.shared()
        let canResume = !pendingDeletions.contains(current.id) && pendingPlaybackTrack == nil
        center.playCommand.isEnabled = canResume
        center.pauseCommand.isEnabled = !pendingDeletions.contains(current.id)
        center.togglePlayPauseCommand.isEnabled = !pendingDeletions.contains(current.id)
        let index = tracks.firstIndex { $0.id == current.id }
        center.nextTrackCommand.isEnabled = index.map { $0 + 1 < tracks.count } ?? false
        center.previousTrackCommand.isEnabled = index != nil
        center.changePlaybackPositionCommand.isEnabled = duration > 0 && canResume
    }

    private func clearItemObservers() {
        itemObservation?.invalidate()
        itemObservation = nil
        if let completionObserver { NotificationCenter.default.removeObserver(completionObserver) }
        completionObserver = nil
    }

    enum MusicError: LocalizedError {
        case unavailable(String)
        var errorDescription: String? { switch self { case .unavailable(let message): return message } }
    }
}

struct NativeMusicView: View {
    @ObservedObject var model: NativeMusicModel
    @State private var showImporter = false
    @State private var query = ""
    @State private var grouping = "全部"
    @State private var selecting = false
    @State private var selected = Set<UUID>()
    @State private var pendingDelete = Set<UUID>()
    @State private var confirmDelete = false

    private var filtered: [NativeTrack] {
        let text = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return model.tracks.filter { track in
            text.isEmpty || [track.title, track.artist, track.album, track.originalName].contains { $0.localizedCaseInsensitiveContains(text) }
        }
    }
    private var groups: [(id: String, name: String, tracks: [NativeTrack])] {
        if grouping == "全部" { return [("all", "全部歌曲", filtered)] }
        let values = Dictionary(grouping: filtered) { track in grouping == "艺人" ? track.artist : track.album }
        return values.keys.sorted().map { ($0, $0.isEmpty ? (grouping == "艺人" ? "未知艺人" : "未知专辑") : $0, values[$0] ?? []) }
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if model.loading {
                    ProgressView("正在加载本机曲库…").padding().accessibilityIdentifier("native-library-loading")
                }
                if let message = model.storageError {
                    Text(message).foregroundStyle(.red).padding().accessibilityIdentifier("native-storage-error")
                }
                HStack {
                    Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                    TextField("搜索歌曲、艺人或专辑", text: $query)
                        .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
                        .accessibilityIdentifier("native-search")
                }.padding(10).background(Color(uiColor: .secondarySystemBackground), in: RoundedRectangle(cornerRadius: 10)).padding(.horizontal)
                Picker("分类", selection: $grouping) {
                    Text("全部").tag("全部"); Text("艺人").tag("艺人"); Text("专辑").tag("专辑")
                }.pickerStyle(.segmented).padding().accessibilityIdentifier("native-category")
                HStack {
                    Text("\(model.tracks.count) 首歌曲").font(.subheadline).foregroundStyle(.secondary)
                    Spacer()
                    Button(selecting ? "完成选择" : "选择") {
                        selecting.toggle()
                        selected.removeAll()
                    }.accessibilityIdentifier("native-selection-toggle")
                    if selecting {
                        Button("全选") { selected.formUnion(filtered.map(\.id)) }.accessibilityIdentifier("native-select-all")
                        Button("删除", role: .destructive) { pendingDelete = selected; confirmDelete = true }
                            .disabled(selected.isEmpty).accessibilityIdentifier("native-delete-selected")
                    }
                }.padding(.horizontal).padding(.bottom, 6)
                List {
                    if model.tracks.isEmpty && !model.loading {
                        ContentUnavailableView("还没有本机音乐", systemImage: "music.note", description: Text("可从“文件”导入音频，或将音乐放入“文件”中 Groovebox/NativeMusic/Inbox 后点击扫描。导入保留原文件，只保存本App副本。"))
                    } else if filtered.isEmpty && !model.loading {
                        Text("没有匹配的歌曲").foregroundStyle(.secondary)
                    }
                    ForEach(groups, id: \.id) { group in
                        Section(group.name) {
                            ForEach(group.tracks) { track in trackRow(track) }
                        }
                    }
                }.listStyle(.plain).accessibilityIdentifier("native-track-list")
            }
            .navigationTitle("本机音乐")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if model.importing { ProgressView().accessibilityLabel("正在更新曲库") }
                    Button { showImporter = true } label: { Label("导入", systemImage: "plus") }
                        .disabled(!model.available || model.importing).accessibilityIdentifier("native-import-files")
                    Button { model.scanInbox() } label: { Label("扫描 Inbox", systemImage: "folder") }
                        .disabled(!model.available || model.importing).accessibilityIdentifier("native-scan-inbox")
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) { playerControls }
            .fileImporter(isPresented: $showImporter, allowedContentTypes: [.audio], allowsMultipleSelection: true) { result in
                switch result {
                case .success(let urls): Task { await model.importFiles(urls) }
                case .failure(let error): model.error = error.localizedDescription
                }
            }
            .onChange(of: model.tracks.map(\.id)) { _, ids in
                selected.formIntersection(ids)
                pendingDelete.formIntersection(ids)
            }
            .confirmationDialog("删除本App中的 \(pendingDelete.count) 首音乐副本？外部原文件和 Inbox 原件不会删除。", isPresented: $confirmDelete, titleVisibility: .visible) {
                Button("删除本App副本", role: .destructive) {
                    model.remove(ids: pendingDelete)
                    selected.formIntersection(model.tracks.map(\.id))
                    pendingDelete.removeAll()
                }
                Button("取消", role: .cancel) { pendingDelete.removeAll() }
            }
            .alert("音乐提示", isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })) {
                Button("知道了", role: .cancel) { model.error = nil }
            } message: { Text(model.error ?? "") }
        }
    }

    private func trackRow(_ track: NativeTrack) -> some View {
        HStack {
            Button {
                if selecting {
                    if selected.contains(track.id) { selected.remove(track.id) } else { selected.insert(track.id) }
                } else { model.play(track) }
            } label: {
                HStack {
                    if selecting { Image(systemName: selected.contains(track.id) ? "checkmark.circle.fill" : "circle") }
                    else { Image(systemName: model.current?.id == track.id ? "speaker.wave.2.fill" : "music.note") }
                    VStack(alignment: .leading) {
                        Text(track.title).foregroundStyle(.primary)
                        Text([track.artist, track.album].filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                }.contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityIdentifier("native-track-" + track.id.uuidString)
                .accessibilityValue(selecting ? (selected.contains(track.id) ? "已选择" : "未选择") : "")
            if !selecting {
                Menu {
                    Button("删除本App副本", role: .destructive) { pendingDelete = [track.id]; confirmDelete = true }
                } label: { Image(systemName: "ellipsis.circle").padding(4).accessibilityLabel("歌曲操作") }
                .accessibilityIdentifier("native-track-menu-" + track.id.uuidString)
            }
        }
    }

    private var playerControls: some View {
        VStack(spacing: 6) {
            Divider()
            Text(model.current?.title ?? "选择一首本机音乐").font(.subheadline).lineLimit(1).accessibilityIdentifier("native-now-playing")
            HStack {
                Text(Self.time(model.elapsed)).monospacedDigit().accessibilityIdentifier("native-elapsed")
                Slider(value: Binding(get: { min(model.elapsed, max(model.duration, 0)) }, set: { model.seek(to: $0) }), in: 0...max(model.duration, 1))
                    .disabled(model.current == nil || model.duration <= 0).accessibilityLabel("播放进度").accessibilityIdentifier("native-seek-progress")
                Text(Self.time(model.duration)).monospacedDigit().accessibilityIdentifier("native-duration")
            }.font(.caption)
            HStack(spacing: 36) {
                Button { model.previous() } label: { Image(systemName: "backward.end.fill").accessibilityLabel("上一首") }
                    .frame(minWidth: 44, minHeight: 44)
                    .disabled(model.current == nil).accessibilityIdentifier("native-previous")
                Button { model.togglePlayback() } label: { Image(systemName: model.playing ? "pause.circle.fill" : "play.circle.fill").font(.largeTitle) }
                    .frame(minWidth: 44, minHeight: 44)
                    .accessibilityLabel(model.playing ? "暂停" : "播放").accessibilityValue(model.playing ? "正在播放" : "已暂停")
                    .disabled(model.tracks.isEmpty).accessibilityIdentifier("native-play-toggle")
                Button { model.next() } label: { Image(systemName: "forward.end.fill").accessibilityLabel("下一首") }
                    .frame(minWidth: 44, minHeight: 44)
                    .disabled(model.current == nil).accessibilityIdentifier("native-next")
            }.buttonStyle(.plain).padding(.bottom, 8)
        }.padding(.horizontal).background(.regularMaterial)
    }

    private static func time(_ seconds: Double) -> String {
        guard seconds.isFinite, seconds >= 0 else { return "0:00" }
        let value = Int(min(seconds, Double(Int.max / 2)))
        return "\(value / 60):" + String(format: "%02d", value % 60)
    }
}
