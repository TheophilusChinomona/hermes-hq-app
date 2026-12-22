import CryptoKit
import SwiftUI
import UIKit

/// Only the profile handles and opaque account keys live in device preferences.
/// In particular, a GatewayAccount.id can contain a URL and a username.
nonisolated struct LinkedBotLinks: Codable, Equatable {
    struct Placement: Codable, Hashable {
        var pinned: Bool
        var section: String?
        var index: Int
    }

    struct Selection: Codable, Equatable {
        var all = false
        var profiles: Set<String> = []
        // Optional for existing v1 preferences. Slots belong to this destination and source pair.
        var placements: [String: Placement]?
        var excluded: Set<String>?

        func includes(_ profile: String, openClaw: Bool) -> Bool {
            all ? openClaw && excluded?.contains(profile) != true : profiles.contains(profile)
        }

        mutating func unlink(_ profile: String) {
            profiles.remove(profile)
            if all { excluded = (excluded ?? []).union([profile]) }
            placements?[profile] = nil
        }
    }

    private var destinations: [String: [String: Selection]] = [:]
    private static let key = "hqn.linkedBots.v1"

    func selection(for destination: String, from source: String) -> Selection {
        destinations[RosterDisk.accountKey(id: destination)]?[RosterDisk.accountKey(id: source)] ?? Selection()
    }

    mutating func set(_ selection: Selection, for destination: GatewayAccount, from source: GatewayAccount) {
        guard destination.id != source.id, !selection.all || source.isOpenClaw else { return }
        let owner = RosterDisk.accountKey(destination)
        let key = RosterDisk.accountKey(source)
        var choices = destinations[owner] ?? [:]
        var next = selection
        if !next.all { next.excluded = nil }
        let kept = next.placements?.filter { next.includes($0.key, openClaw: source.isOpenClaw) }
        next.placements = kept?.isEmpty == true ? nil : kept
        choices[key] = next == Selection() ? nil : next
        destinations[owner] = choices.isEmpty ? nil : choices
    }

    mutating func remove(_ account: GatewayAccount) {
        let key = RosterDisk.accountKey(account)
        destinations[key] = nil
        for owner in destinations.keys {
            destinations[owner]?[key] = nil
            if destinations[owner]?.isEmpty == true { destinations[owner] = nil }
        }
    }

    static func read() -> Self {
        guard let data = UserDefaults.standard.data(forKey: key),
              let links = try? JSONDecoder().decode(Self.self, from: data) else { return Self() }
        return links
    }

    func save() {
        if destinations.isEmpty {
            UserDefaults.standard.removeObject(forKey: Self.key)
        } else if let data = try? JSONEncoder().encode(self) {
            UserDefaults.standard.set(data, forKey: Self.key)
        }
    }

    @MainActor static func forget(_ account: GatewayAccount) {
        LinkedBotDrafts.forget(account)
        AttachmentCenter.forgetLinkedDrafts(destination: RosterDisk.accountKey(account))
        var links = read()
        links.remove(account)
        links.save()
    }
}

/// A linked row is never a local Bot, even if both gateways have a profile named "default".
/// Keep messages, drafts, source pins, and session identifiers out of the destination roster.
nonisolated struct LinkedBotRow: Hashable, Sendable {
    let destination: String
    let key: ScopedBotKey
    let openClaw: Bool
    let bot: Bot
    var placement: LinkedBotLinks.Placement? = nil

    func matches(_ account: GatewayAccount, active: String?, selection: LinkedBotLinks.Selection) -> Bool {
        active == destination && destination != account.id && key.accountId == account.id
            && account.isOpenClaw == openClaw && selection.includes(key.profile, openClaw: openClaw)
    }

    static func validPrimary(_ id: String, for profile: String, openClaw: Bool) -> Bool {
        guard !id.isEmpty else { return false }
        guard openClaw else { return true }
        let parts = id.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
        return parts.count == 3 && parts[0] == "agent" && parts[1] == profile && !parts[2].isEmpty
    }

    static func visible(_ bots: [Bot]) -> [Bot] {
        var seen = Set<String>()
        return bots.filter { !$0.hidden && !$0.id.isEmpty && seen.insert($0.id).inserted }.map {
            Bot(id: $0.id, name: $0.name, role: nil, preview: nil, lastActive: $0.lastActive,
                isWorking: false, unread: false, pinned: false, pinOrder: nil, sectionName: nil,
                hidden: false, canonicalSessionId: nil, head: $0.head)
        }
    }

    static func rows(for destination: String, from source: GatewayAccount, title: String,
                     visible: [Bot], selection: LinkedBotLinks.Selection, unified: Bool,
                     query: String, activity: BotActivityFilter) -> [Self] {
        // All Gateways Together already renders each Hermes account, including its pins and search hits.
        guard destination != source.id, !unified || source.isOpenClaw else { return [] }
        let selected = visible.compactMap { bot -> Bot? in
            guard !bot.hidden, selection.includes(bot.id, openClaw: source.isOpenClaw) else { return nil }
            var row = bot
            row.role = "Linked from \(title)"
            row.pinned = selection.placements?[bot.id]?.pinned == true
            return row
        }
        return BotsBar.results(selected, query: query, activity: activity, showHidden: false).map {
            Self(destination: destination, key: ScopedBotKey(accountId: source.id, profile: $0.id),
                 openClaw: source.isOpenClaw, bot: $0, placement: selection.placements?[$0.id])
        }
    }
}

@MainActor @Observable final class LinkedBots {
    struct Source: Identifiable, Equatable {
        let account: GatewayAccount
        let title: String
        let signedIn: Bool
        var id: String { account.id }
    }

    fileprivate let validation = LinkedBotValidation()
    private weak var app: AppModel?
    private var destination: GatewayAccount?
    private(set) var destinationTitle = ""
    private(set) var sources: [Source] = []
    private var links = LinkedBotLinks.read()
    private var cached: [String: [Bot]] = [:]
    private var picking = false
    private var fresh: [String: [Bot]] = [:]
    private var refreshes: [String: Task<Void, Never>] = [:]
    @ObservationIgnored private var rosterReads: [String: UUID] = [:]
    func checking(_ source: Source) -> Bool { refreshes[source.id] != nil }
    private(set) var failed = Set<String>()
    @ObservationIgnored private var lastCheck: [String: Date] = [:]
    @ObservationIgnored private var observers: [UUID: () -> Void] = [:]
    @ObservationIgnored private var loading: Task<Void, Never>?
    @ObservationIgnored private var observer: UUID?

    init(_ app: AppModel) {
        self.app = app
        observer = app.settingsHub.observe { [weak self] in self?.refresh() }
        refresh()
    }

    isolated deinit {
        loading?.cancel()
        for task in refreshes.values { task.cancel() }
        if let observer { app?.settingsHub.stopObserving(observer) }
    }

    /// Rebuild on account changes, never on a search keystroke or a streaming chat update.
    private func refresh(force: Bool = false) {
        guard let app else { return }
        let current = app.account
        let rows = current == nil ? [] : app.settingsHub.accounts
        let next = rows.filter { !$0.isCurrent && !app.settingsHub.removing.contains($0.id) }.map { row in
            let twins = rows.filter { $0.id != row.id && $0.title == row.title }
            let sameHost = twins.contains { $0.hostAndPort == row.hostAndPort }
            let detail = sameHost ? "\(row.accountName) · \(row.hostAndPort)" : row.hostAndPort
            let name = twins.isEmpty ? row.title : "\(row.title) (\(detail))"
            let engine = row.account.isOpenClaw ? GatewayEngine.openclaw : .hermes
            return Source(account: row.account, title: "\(name) · \(engine.displayName)", signedIn: row.hasSession)
        }
        destinationTitle = rows.first(where: \.isCurrent)?.title ?? ""
        guard force || destination != current || sources != next else { return }
        loading?.cancel()
        if destination != current || sources != next {
            // An account can disappear and come back with the same ID during a read.
            // Keep unrelated gateways (including an open split-view chat) live.
            let retained = destination == current ? Set(next.filter(sources.contains).map(\.id)) : []
            validation.invalidate { !retained.contains($0.source.accountId) }
            for id in refreshes.keys where !retained.contains(id) {
                refreshes.removeValue(forKey: id)?.cancel()
            }
            fresh = fresh.filter { retained.contains($0.key) }
            rosterReads = rosterReads.filter { retained.contains($0.key) }
            cached = cached.filter { retained.contains($0.key) }
            lastCheck = lastCheck.filter { retained.contains($0.key) }
            failed.formIntersection(retained)
        }
        destination = current
        sources = next
        links = LinkedBotLinks.read()
        let wanted = next.filter { picking || selection($0) != .init() }.map(\.account)
        cached = cached.filter { key, _ in wanted.contains { $0.id == key } }
        changed()
        guard !wanted.isEmpty else { return }
        let directory = AppModel.listsCacheDirectory
        loading = Task { [weak self] in
            let result = await Self.readRosters(wanted, directory: directory)
            guard !Task.isCancelled, let self else { return }
            self.cached = result
            self.changed()
            guard self.picking, let owner = self.destination?.id else { self.listShown(); return }
            // An evicted roster should not look like an empty gateway on first entry.
            for source in self.sources where source.signedIn && self.visible(source)?.isEmpty != false {
                if !CloudSleepTracker.shared.isSleeping(source.account.baseURL) {
                    self.reload(source, owner: owner)
                }
            }
        }
    }

    @concurrent private static func readRosters(_ accounts: [GatewayAccount], directory: URL) async -> [String: [Bot]] {
        var result: [String: [Bot]] = [:]
        for account in accounts {
            guard !Task.isCancelled else { break }
            // OpenClaw translates agents.list into profiles.list. BotStore writes the same RosterDisk file
            // for both engines. A session list can contain removed or internal agents and isn't a roster.
            let bots = GatewayPoolPolicy.cachedBots(for: account, directory: directory)
            result[account.id] = LinkedBotRow.visible(bots)
        }
        return result
    }

    private func changed() {
        for observer in observers.values { observer() }
        guard let app, let tabs = MainTabController.current, tabs.services === app else { return }
        tabs.botsViewController.setNeedsReload(animated: false)  // also refreshes the copy in More
    }

    func visible(_ source: Source) -> [Bot]? {
        let context = app?.gatewayPool.context(for: source.id)
        if let store = context?.botStore, store.phase == .full { return LinkedBotRow.visible(store.bots) }
        if let bots = fresh[source.id] { return bots }
        if let context, !context.bots.isEmpty { return LinkedBotRow.visible(context.bots) }
        return cached[source.id]
    }

    func hasCurrentRoster(_ source: Source) -> Bool {
        !checking(source) && !failed.contains(source.id)
            && (fresh[source.id] != nil || app?.gatewayPool.context(for: source.id)?.botStore?.phase == .full)
    }

    func selection(_ source: Source) -> LinkedBotLinks.Selection {
        guard let destination else { return .init() }
        return links.selection(for: destination.id, from: source.id)
    }

    func update(_ choice: LinkedBotLinks.Selection, source: Source, owner: String) {
        guard let app, let destination, destination.id == owner, app.account?.id == owner,
              app.settingsHub.switchingTo == nil, sources.contains(source) else { return }
        links = LinkedBotLinks.read()
        validation.invalidate {
            $0.destination == owner && $0.source.accountId == source.id
                && !choice.includes($0.source.profile, openClaw: source.account.isOpenClaw)
        }
        links.set(choice, for: destination, from: source.account)
        links.save()
        changed()
        if choice.all && visible(source)?.isEmpty != false { reload(source, owner: owner) }
    }

    func rows(query: String, activity: BotActivityFilter, unified: Bool) -> [LinkedBotRow] {
        guard let destination, destination.id == app?.account?.id else { return [] }
        return sources.flatMap { source -> [LinkedBotRow] in
            let choice = selection(source)
            guard choice != .init(), !unified || source.account.isOpenClaw else { return [] }
            return LinkedBotRow.rows(for: destination.id, from: source.account, title: source.title,
                                     visible: visible(source) ?? [], selection: choice, unified: unified,
                                     query: query, activity: activity)
        }
    }

    func arrange(_ row: LinkedBotRow, placements: [ScopedBotKey: LinkedBotLinks.Placement]) {
        guard let destination, destination.id == row.destination, destination.id == app?.account?.id,
              app?.settingsHub.switchingTo == nil, let origin = sources.first(where: { $0.id == row.key.accountId }),
              row.matches(origin.account, active: destination.id, selection: selection(origin)) else { return }
        var saved = LinkedBotLinks.read()
        for source in sources {
            var choice = saved.selection(for: destination.id, from: source.id)
            var positions = choice.placements ?? [:]
            for (key, position) in placements where key.accountId == source.id && choice.includes(key.profile, openClaw: source.account.isOpenClaw) {
                positions[key.profile] = position
            }
            choice.placements = positions
            saved.set(choice, for: destination, from: source.account)
        }
        links = saved
        links.save()
        changed()
    }

    func unlink(_ row: LinkedBotRow) {
        guard let source = sources.first(where: { $0.id == row.key.accountId }) else { return }
        var choice = selection(source)
        choice.unlink(row.key.profile)
        update(choice, source: source, owner: row.destination)
    }

    func action(from host: BotsViewController, owner: String) -> UIAction {
        let action = UIAction(title: "Add Bots from gateways", image: UIImage(systemName: "link")) { [weak self, weak host] _ in
            guard let self, let host, self.app?.account?.id == owner, self.app?.settingsHub.switchingTo == nil else { return }
            self.picking = true
            self.refresh(force: true)
            let picker = LinkedBotPicker(model: self, owner: owner)
            let page = UIHostingController(rootView: HQScaledRoot(picker))
            host.present(ChatSheet.wrap(page, title: "Add Bots from gateways", detents: [.large()]), animated: true)
        }
        action.accessibilityIdentifier = "bots.linked.add"
        return action
    }

    func endPicking() {
        picking = false
        refresh(force: true)
    }
}

nonisolated private enum LinkedEditError: LocalizedError {
    case readOnly, changed, rejected, unconfirmed, picture, deviceState, faceStorage
    var errorDescription: String? {
        switch self {
        case .picture: "Couldn’t check this Bot’s current picture. Open Full Bot Info to review it."
        case .deviceState: "Couldn’t read this Bot’s saved settings on this device. Reopen the Bot and try again."
        case .faceStorage: "Couldn’t keep the face on this device. Reopen the Bot to check it before saving again."
        case .readOnly: "Editing this Bot requires management access on its gateway."
        case .changed: "This Bot changed while you were editing. Reopen Bot Info to see the latest details."
        case .rejected: "The gateway didn’t save all changes. Reopen Edit Bot to check the details."
        case .unconfirmed: "Couldn’t verify the changes on the gateway. Check the Bot before trying again."
        }
    }
}

enum LinkedBotPage: String, CaseIterable {
    case info = "Bot Info", edit = "Edit Bot", face = "Change Face"

    var icon: String {
        switch self {
        case .info: "info.circle"
        case .edit: "pencil"
        case .face: "face.smiling"
        }
    }
}

extension BotDeviceState {
    /// Match BotStore.effectiveProfiles for a dormant source. OpenClaw has no dispatch-head field.
    nonisolated func applyingFaces(to profiles: [RosterProfile]) -> [RosterProfile] {
        guard let headOverlay, !headOverlay.isEmpty else { return profiles }
        return profiles.map { profile in
            guard let entry = headOverlay[profile.name], entry.revision > profile.uiMetaRevision("dispatch-head") else { return profile }
            var updated = profile
            updated.uiMeta["dispatch-head"] = entry.head
            return updated
        }
    }
}

nonisolated struct LinkedFaceState: Equatable {
    let head: StoredHeadState
    let hasAvatar: Bool
    let fingerprint: String?
    let avatarURL: String?

    init(_ profile: RosterProfile, overlay: HeadOverlayEntry?) {
        let revision = profile.uiMetaRevision("dispatch-head")
        if let overlay, overlay.revision > revision {
            head = StoredHeadState(record: overlay.head, revision: overlay.revision, saved: overlay.head != nil)
        } else {
            head = StoredHeadState(record: profile.head, revision: revision, saved: profile.head != nil)
        }
        hasAvatar = profile.hasAvatar
        fingerprint = profile.raw["avatar_fingerprint"]?.string
        avatarURL = profile.raw["avatar_url"]?.string
    }

    func metadata(profile: String, record: JSONValue?) -> JSONValue {
        ["name": .string(profile), "ui_meta": ["dispatch-head": record ?? .null],
         "ui_meta_expected_revisions": ["dispatch-head": .number(Double(head.revision))]]
    }

    func acceptedRevision(_ reply: JSONValue) throws -> Int {
        let applied = reply["applied"]
        if applied?["ui_meta_conflicts"]?["dispatch-head"] != nil { throw LinkedEditError.changed }
        guard applied?["ui_meta"]?.bool == true, head.revision < Int.max else { throw LinkedEditError.rejected }
        if let revision = applied?["ui_meta_revisions"]?["dispatch-head"]?.int {
            guard revision > head.revision else { throw LinkedEditError.unconfirmed }
            return revision
        }
        return head.revision + 1
    }

    /// OpenClawBotPicture.set checks agents.update for this agent and returns the
    /// accepted asset and byte count. agent.identity.get is a display projection
    /// that can still show the previous picture after a successful update.
    static func confirmOpenClawAvatar(_ receipt: JSONValue, image: String?) throws {
        guard receipt["ok"] == true, receipt["asset"] == "avatar",
              let size = receipt["size"]?.int else { throw LinkedEditError.rejected }
        if let image {
            guard size > 0, BotPicture.bytes(of: image)?.count == size else { throw LinkedEditError.rejected }
        } else if size != 0 {
            throw LinkedEditError.rejected
        }
    }
}

@MainActor enum LinkedFaceSaveGate {
    private static var busy: Set<String> = []
    private static var waiters: [String: [CheckedContinuation<Void, Never>]] = [:]

    static func withLock<T>(key: String, _ work: @MainActor () async throws -> T) async throws -> T {
        while busy.contains(key) {
            await withCheckedContinuation { waiters[key, default: []].append($0) }
        }
        busy.insert(key)
        defer {
            busy.remove(key)
            if var queue = waiters[key], !queue.isEmpty {
                let next = queue.removeFirst()
                if queue.isEmpty { waiters.removeValue(forKey: key) } else { waiters[key] = queue }
                next.resume()
            }
        }
        try Task.checkCancellation()
        return try await work()
    }

    static func saveOpenClawFace(
        lockKey: String,
        id: String,
        record: HeadRecord?,
        opened: LinkedFaceState,
        existing: BotPicture.Classified?,
        image: String?,
        withClient: @escaping @MainActor (@MainActor (any GatewayClient, RosterProfile) async throws -> Int) async throws -> Int,
        readPicture: @escaping @MainActor (any GatewayClient, RosterProfile) async throws -> (classified: BotPicture.Classified?, dataURL: String?),
        readState: @escaping @MainActor () throws -> BotDeviceState,
        writeState: @escaping @MainActor (BotDeviceState) throws -> Void,
        revertMemoryState: @escaping @MainActor (_ written: HeadOverlayEntry, _ previous: HeadOverlayEntry?, _ mapWasNil: Bool) -> Void,
        readDiskState: @escaping @MainActor () -> BotDeviceState?,
        adoptLocalPhoto: @escaping @MainActor (String?) async -> Void,
        flush: @escaping @MainActor () async -> Void,
        check: @escaping @MainActor (any GatewayClient) throws -> Void,
        rememberFace: @escaping @MainActor (JSONValue?) -> Void,
        needsPreFlush: Bool
    ) async throws -> Int {
        guard record == nil || image != nil, opened.head.revision < Int.max else { throw LinkedEditError.rejected }
        return try await withLock(key: lockKey) {
            try await withClient { client, profile in
                let prior = try await readPicture(client, profile)
                guard try LinkedFaceState(profile, overlay: readState().headOverlay?[id]) == opened,
                      prior.classified == existing else { throw LinkedEditError.changed }
                if needsPreFlush { await flush() }
                try check(client)
                guard try LinkedFaceState(profile, overlay: readState().headOverlay?[id]) == opened else { throw LinkedEditError.changed }
                let revision = opened.head.revision + 1
                var wroteRemoteAvatar = false
                var wroteLocalPhoto = false
                var wroteMemoryOverlay: (entry: HeadOverlayEntry, previous: HeadOverlayEntry?, mapWasNil: Bool)?
                let priorDataURL = prior.dataURL
                @MainActor func rollbackOpenClawAvatar() async {
                    if let overlay = wroteMemoryOverlay {
                        revertMemoryState(overlay.entry, overlay.previous, overlay.mapWasNil)
                        await flush()
                    }
                    if wroteRemoteAvatar {
                        var revert: [String: JSONValue] = ["name": .string(id), "asset": "avatar"]
                        if let priorDataURL { revert["data"] = .string(priorDataURL) } else { revert["clear"] = true }
                        _ = try? await client.call("profiles.set_asset", .object(revert), timeout: .seconds(15))
                    }
                    if wroteLocalPhoto {
                        await adoptLocalPhoto(priorDataURL)
                    }
                }
                if image != nil || existing?.verdict == .mirror {
                    try check(client)
                    guard try LinkedFaceState(profile, overlay: readState().headOverlay?[id]) == opened else { throw LinkedEditError.changed }
                    var params: [String: JSONValue] = ["name": .string(id), "asset": "avatar"]
                    if let image { params["data"] = .string(image) } else { params["clear"] = true }
                    do {
                        let reply = try await client.call("profiles.set_asset", .object(params), timeout: .seconds(30))
                        try LinkedFaceState.confirmOpenClawAvatar(reply, image: image)
                        wroteRemoteAvatar = true
                        try check(client)
                        guard try LinkedFaceState(profile, overlay: readState().headOverlay?[id]) == opened else { throw LinkedEditError.changed }
                        await adoptLocalPhoto(image)
                        wroteLocalPhoto = true
                    } catch {
                        await rollbackOpenClawAvatar()
                        throw error
                    }
                }
                do {
                    try check(client)
                    var device = try readState()
                    guard LinkedFaceState(profile, overlay: device.headOverlay?[id]) == opened else { throw LinkedEditError.changed }
                    let mapWasNil = device.headOverlay == nil
                    let previousEntry = device.headOverlay?[id]
                    let entry = HeadOverlayEntry(head: record?.stored, revision: revision)
                    if device.headOverlay == nil { device.headOverlay = [:] }
                    device.headOverlay?[id] = entry
                    wroteMemoryOverlay = (entry, previousEntry, mapWasNil)
                    try writeState(device)
                    await flush()
                    try check(client)
                    guard try readState().headOverlay?[id] == entry,
                          readDiskState()?.headOverlay?[id] == entry
                    else { throw LinkedEditError.faceStorage }
                    rememberFace(entry.head)
                    return revision
                } catch {
                    await rollbackOpenClawAvatar()
                    throw error
                }
            }
        }
    }

    static func revertOverlay(
        id: String,
        written: HeadOverlayEntry,
        previous: HeadOverlayEntry?,
        mapWasNil: Bool,
        hasStore: Bool,
        readMemory: () -> BotDeviceState,
        writeMemory: (BotDeviceState) -> Void,
        persistStore: () -> Void,
        rebuildStore: () -> Void,
        readDisk: () -> BotDeviceState?,
        writeDiskUrgent: (BotDeviceState) -> Void
    ) {
        let key = id
        func applyRevert(_ device: inout BotDeviceState) {
            if let previous {
                device.headOverlay?[key] = previous
            } else {
                device.headOverlay?.removeValue(forKey: key)
                if mapWasNil, device.headOverlay?.isEmpty == true {
                    device.headOverlay = nil
                }
            }
        }
        if hasStore {
            var memory = readMemory()
            guard memory.headOverlay?[key] == written else { return }
            applyRevert(&memory)
            writeMemory(memory)
            if let disk = readDisk(), disk.headOverlay?[key] == written {
                persistStore()
            }
            rebuildStore()
        } else if var disk = readDisk(), disk.headOverlay?[key] == written {
            applyRevert(&disk)
            writeDiskUrgent(disk)
        }
    }
}

@MainActor private struct LinkedBotTarget {
    let links: LinkedBots
    let source: LinkedBots.Source
    let row: LinkedBotRow
    var id: String { row.key.profile }
    var bot: Bot { links.visible(source)?.first { $0.id == id } ?? row.bot }

    func supportsInstructions(_ client: any GatewayClient) -> Bool {
        guard ![".", ".."].contains(id), !id.contains(where: { "/%?#".contains($0) }) else { return false }
        guard row.openClaw else { return true }
        guard let info = client.openClawHandshakeInfo, OpenClawTranslation.validAgentID(id) else { return false }
        return info.supportsMethod("agents.files.get") && info.supportsMethod("agents.files.set")
            && info.hasScope("operator.admin", method: "agents.files.set")
    }

    func check(_ client: any GatewayClient, writing: Bool = true) throws {
        guard !Task.isCancelled, links.accepts(source, row: row), !client.isShutDown,
              client.account.id == source.id, client.account.isOpenClaw == row.openClaw else {
            throw GatewayFailure.connectionChanged
        }
        guard !writing || links.canEdit(row, client: client) else { throw LinkedEditError.readOnly }
    }

    func withProfile<T>(_ action: @MainActor (any GatewayClient, RosterProfile) async throws -> T) async throws -> T {
        guard links.accepts(source, row: row),
              let (client, owned) = links.connect(source, owner: row.destination, dedicated: true)
        else { throw GatewayFailure.connectionChanged }
        defer { if owned { client.shutdown() } }
        let profile = try await links.profile(row, source: source, client: client)
        let result = try await action(client, profile)
        try check(client)
        return result
    }

    private var stateURL: URL { RosterDisk.url(AppModel.listsCacheDirectory, RosterDisk.botStateKind, source.account) }
    private var store: BotStore? { links.sourceStore(source) }

    private func state() throws -> BotDeviceState {
        if let store { return store.device }
        if let value = RosterDisk.read(BotDeviceState.self, from: stateURL) { return value }
        guard !FileManager.default.fileExists(atPath: stateURL.path) else { throw LinkedEditError.deviceState }
        return BotDeviceState()
    }

    private func faceState(_ profile: RosterProfile) throws -> LinkedFaceState {
        let entry = try state().headOverlay?[id]
        return LinkedFaceState(profile, overlay: entry)
    }

    func loadFace() async throws -> (EditHeadModel, Bool) {
        try await withProfile { client, profile in
            if store == nil { await Self.flush() }
            try check(client)
            let initial = try faceState(profile)
            let existing = try await picture(client, profile)
            var current = bot
            current.head = initial.head.record
            let model = EditHeadModel(bot: current, description: profile.description, opened: initial.head) { record, revision in
                guard revision == initial.head.revision else { throw LinkedEditError.changed }
                return try await saveFace(record, opened: initial, existing: existing)
            }
            return (model, existing?.verdict == .photo)
        }
    }

    // Only compare the source's current avatar. Never fetch an external URL or copy a photo to the destination.
    private func picture(_ client: any GatewayClient, _ profile: RosterProfile) async throws -> BotPicture.Classified? {
        try await pictureWithData(client, profile).classified
    }

    private func pictureWithData(_ client: any GatewayClient, _ profile: RosterProfile) async throws -> (classified: BotPicture.Classified?, dataURL: String?) {
        if row.openClaw, client.openClawHandshakeInfo?.supportsMethod("agent.identity.get") != true {
            throw LinkedEditError.picture
        }
        guard profile.hasAvatar || row.openClaw else { return (nil, nil) }
        let reply = try await client.call("profiles.get_asset", ["name": .string(id), "asset": "avatar"], timeout: .seconds(15))
        try check(client)
        if reply["found"] == false && !profile.hasAvatar { return (nil, nil) }
        guard reply["found"] == true, let data = reply["data"]?.string else { throw LinkedEditError.picture }
        let value = await Self.classify(data)
        guard value.verdict != .unreadable, value.verdict != .none else { throw LinkedEditError.picture }
        return (value, data)
    }

    @concurrent private static func classify(_ data: String) async -> BotPicture.Classified {
        var result = BotPicture.classify(found: true, dataURL: data)
        result.png = nil
        return result
    }

    private func saveFace(_ record: HeadRecord?, opened: LinkedFaceState, existing: BotPicture.Classified?) async throws -> Int {
        let image = record.flatMap { EditHeadModel.mirrorPNG($0.head) }
        guard record == nil || image != nil, opened.head.revision < Int.max else { throw LinkedEditError.rejected }
        if row.openClaw {
            return try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: source.id + "\0" + id,
                id: id,
                record: record,
                opened: opened,
                existing: existing,
                image: image,
                withClient: { try await withProfile($0) },
                readPicture: { try await pictureWithData($0, $1) },
                readState: { try state() },
                writeState: { device in
                    if let store {
                        store.device = device
                        store.persistState()
                        store.rebuild(force: true)
                    } else {
                        RosterDisk.write(device, to: stateURL, urgent: true)
                    }
                },
                revertMemoryState: { written, previous, mapWasNil in
                    let activeStore = store
                    LinkedFaceSaveGate.revertOverlay(
                        id: id,
                        written: written,
                        previous: previous,
                        mapWasNil: mapWasNil,
                        hasStore: activeStore != nil,
                        readMemory: { activeStore?.device ?? BotDeviceState() },
                        writeMemory: { activeStore?.device = $0 },
                        persistStore: { activeStore?.persistState() },
                        rebuildStore: { activeStore?.rebuild(force: true) },
                        readDisk: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
                        writeDiskUrgent: { RosterDisk.write($0, to: stateURL, urgent: true) }
                    )
                },
                readDiskState: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
                adoptLocalPhoto: { await store?.photos.adopt(id, dataURL: $0) },
                flush: { await Self.flush() },
                check: { try check($0) },
                rememberFace: { links.rememberFace($0, profile: id, source: source) },
                needsPreFlush: store == nil
            )
        }
        return try await LinkedFaceSaveGate.withLock(key: source.id + "\0" + id) {
            try await withProfile { client, profile in
                let prior = try await pictureWithData(client, profile)
                guard try faceState(profile) == opened, prior.classified == existing else { throw LinkedEditError.changed }
                // The source may have been demoted since opening the editor. Drain its pending cache
                // writes before merging a cold account's face into the rest of its device state.
                if store == nil { await Self.flush() }
                try check(client)
                let params = opened.metadata(profile: id, record: record?.stored)
                let reply = try await client.call("profiles.configure", params, timeout: .seconds(30))
                let revision = try opened.acceptedRevision(reply)
                let verified = try await links.profile(row, source: source, client: client)
                guard verified.head.flatMap({ HeadRecord.parse($0) }) == record,
                      verified.uiMetaRevision("dispatch-head") == 0 || verified.uiMetaRevision("dispatch-head") == revision
                else { throw LinkedEditError.unconfirmed }
                guard try await picture(client, verified) == existing else { throw LinkedEditError.changed }

                // Reset only removes an HQ thumbnail. A photo chosen by the user survives a reset.
                if image != nil || existing?.verdict == .mirror {
                    try check(client)
                    var params: [String: JSONValue] = ["name": .string(id), "asset": "avatar"]
                    if let image { params["data"] = .string(image) } else { params["clear"] = true }
                    do {
                        let reply = try await client.call("profiles.set_asset", .object(params), timeout: .seconds(30))
                        try check(client)
                        if reply["ok"] != true { throw LinkedEditError.rejected }
                        await store?.photos.adopt(id, dataURL: image)
                    } catch {
                        // Older Hermes gateways only support the drawing. A real photo would still obscure it.
                        if existing?.verdict == .photo { throw error }
                    }
                }
                try check(client)
                let ticket = links.beginRead(source)
                await store?.refresh()
                let roster = try await LinkedBotRoster.read(client, directory: AppModel.listsCacheDirectory)
                try check(client)
                links.remember(roster, for: source, ticket: ticket)
                guard let updated = roster.first(where: { $0.id == id && !$0.hidden }),
                      updated.head.flatMap({ HeadRecord.parse($0) }) == record else { throw LinkedEditError.unconfirmed }
                return revision
            }
        }
    }

    @concurrent private static func flush() async { RosterDiskWriter.shared.flush() }
}

private struct LinkedFaceEditor: View {
    let target: LinkedBotTarget
    @Environment(\.dismiss) private var dismiss
    @State private var model: EditHeadModel?
    @State private var replacesPhoto = false
    @State private var error: String?
    @State private var discard = false
    @State private var replace = false
    @State private var reset = false

    var body: some View {
        Group {
            if let model {
                VStack(spacing: 0) {
                    EditHeadView(model: model, phoneFace: true) { reset = true }
                        .disabled(model.saving)
                        .clipped()
                    Text(replacesPhoto ? "Saving replaces the photo on \(target.source.title)." : "Updates \(target.bot.name) on \(target.source.title).")
                        .font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                        .multilineTextAlignment(.center).padding(.horizontal).padding(.vertical, 6)
                        .frame(maxWidth: .infinity)
                }
            } else if let error {
                ContentUnavailableView {
                    Label("Couldn’t Load Face", systemImage: "face.smiling")
                } description: { Text(error) } actions: { Button("Try Again") { Task { await load() } } }
            } else { ProgressView("Loading Face…") }
        }
        .navigationTitle("Edit Face")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden()
        .interactiveDismissDisabled(model?.hasChanges == true || model?.saving == true)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { if model?.hasChanges == true { discard = true } else { dismiss() } }
                    .disabled(model?.saving == true)
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { if replacesPhoto { replace = true } else { save(reset: false) } }
                    .accessibilityIdentifier("edit-head.save")
                    .disabled(model?.hasChanges != true || model?.saving == true)
            }
        }
        .confirmationDialog("Discard face changes?", isPresented: $discard, titleVisibility: .visible) {
            Button("Discard Changes", role: .destructive) { dismiss() }
        }
        .alert("Replace the photo on \(target.source.title)?", isPresented: $replace) {
            Button("Cancel", role: .cancel) {}
            Button("Replace Photo", role: .destructive) { save(reset: false) }
        }
        .alert("Reset this Bot’s face?", isPresented: $reset) {
            Button("Cancel", role: .cancel) {}
            Button("Reset Face", role: .destructive) { save(reset: true) }
        }
        .task { if model == nil { await load() } }
    }

    private func load() async {
        error = nil
        do { (model, replacesPhoto) = try await target.loadFace() }
        catch { self.error = error.localizedDescription }
    }

    private func save(reset: Bool) {
        Task {
            guard let model, !model.saving else { return }
            if await model.save(reset ? nil : model.draft) { dismiss() }
        }
    }
}

private struct LinkedBotInfo: View {
    let target: LinkedBotTarget
    let openChats: () -> Void
    let openSource: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var profile: RosterProfile?
    @State private var writable = false
    @State private var instructions = false
    @State private var models = false
    @State private var error: String?
    @State private var confirm = false
    @State private var showFace = false
    private var handle: String { "@" + (target.row.openClaw ? target.id : RosterRules.handle(forProfile: target.id)) }

    var body: some View {
        Form {
            Section {
                let bot = target.bot
                HStack(spacing: dp(16)) {
                    Button { showFace = true } label: { BotAvatar(bot: bot, size: 68, accountId: target.source.id, tile: true) }
                        .buttonStyle(.plain).accessibilityLabel("Change Face").disabled(!writable)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(bot.name).font(Font.hq(.title2, weight: .semibold))
                        Text(target.source.title).foregroundStyle(Color.hqLabel2)
                    }
                }
                .listRowBackground(Color.clear)
                .listRowSeparator(.hidden)
            }
            Section {
                if let description = profile?.description, !description.isEmpty {
                    LabeledContent("About", value: description)
                }
                Button {
                    UIPasteboard.general.string = handle
                    Haptics.play(.success)
                } label: {
                    Label("Copy \(handle)", systemImage: "doc.on.doc")
                }.accessibilityIdentifier("bots.linked.info.copy")
                if writable {
                    NavigationLink { LinkedFaceEditor(target: target) } label: {
                        Label("Change Face", systemImage: LinkedBotPage.face.icon)
                    }.accessibilityIdentifier("bots.linked.info.face")
                    NavigationLink { LinkedBotEditor(links: target.links, source: target.source, row: target.row) } label: {
                        Label("Edit Bot", systemImage: LinkedBotPage.edit.icon)
                    }.accessibilityIdentifier("bots.linked.info.edit")
                }
                Button(action: openChats) {
                    Label("View Chats", systemImage: "bubble.left.and.bubble.right")
                }.accessibilityIdentifier("bots.linked.info.chats")
            }
            if let profile {
                Section("Brain") {
                    if models {
                        NavigationLink { LinkedDefaultModel(target: target) } label: {
                            LabeledContent("Default Model", value: profile.model ?? "Choose")
                        }.accessibilityIdentifier("bots.linked.info.model")
                    } else if let model = profile.model { LabeledContent("Default Model", value: model) }
                    if let provider = profile.provider { LabeledContent("Provider", value: provider) }
                    if instructions {
                        NavigationLink { LinkedInstructions(target: target) } label: {
                            Label("Instructions", systemImage: "text.alignleft")
                        }.accessibilityIdentifier("bots.linked.info.instructions")
                    }
                    if !writable { Text("Read-only on this gateway").foregroundStyle(Color.hqLabel2) }
                }
            } else if let error {
                Text(error).foregroundStyle(Color.hqRed)
                Button("Try Again") { Task { await load() } }
            } else { ProgressView("Loading Bot…") }
            Section {
                Button { confirm = true } label: { Label("Open Full Bot Info", systemImage: "arrow.up.forward.app") }
                    .accessibilityIdentifier("bots.linked.info.source")
            } footer: {
                Text("Switch to \(target.source.title) for photos and all available Bot settings.")
            }
        }
        .hqGroupedPage()
        .navigationDestination(isPresented: $showFace) { LinkedFaceEditor(target: target) }
        .navigationTitle("Bot Info")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        .alert("Switch to \(target.source.title)?", isPresented: $confirm) {
            Button("Cancel", role: .cancel) {}
            Button("Switch Gateway") { openSource() }
        } message: { Text("This changes the active gateway and opens Bot Info for \(target.bot.name).") }
        .task { await load() }
    }

    private func load() async {
        error = nil
        writable = false
        profile = nil
        do {
            guard let (client, owned) = target.links.connect(target.source, owner: target.row.destination, dedicated: true)
            else { throw GatewayFailure.connectionChanged }
            defer { if owned { client.shutdown() } }
            try target.check(client, writing: false)
            let current = try await target.links.profile(target.row, source: target.source, client: client, writing: false)
            let canEdit = target.links.canEdit(target.row, client: client)
            let info = client.openClawHandshakeInfo
            writable = canEdit
            models = canEdit && (!target.row.openClaw || info?.supportsMethod("models.list") == true)
            instructions = canEdit && target.supportsInstructions(client)
            profile = current
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
    }
}

private struct LinkedInstructions: View {
    let target: LinkedBotTarget
    @Environment(\.dismiss) private var dismiss
    @State private var original: SoulDocument?
    @State private var content = ""
    @State private var error: String?
    @State private var saving = false
    @State private var discard = false
    private var changed: Bool { original != nil && content != original?.content }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("\(target.bot.name) · \(target.source.title)").foregroundStyle(Color.hqLabel2)
            if let error { Text(error).foregroundStyle(Color.hqRed) }
            if original != nil {
                TextEditor(text: $content)
                    .accessibilityLabel("Instructions")
                    .accessibilityIdentifier("bots.linked.instructions.text")
            } else if error != nil { Button("Try Again") { Task { await load() } } }
            else { ProgressView("Loading Instructions…") }
        }
        .padding()
        .navigationTitle("Instructions")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden()
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { if changed { discard = true } else { dismiss() } }
            }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }.disabled(!changed)
            }
        }
        .disabled(saving)
        .interactiveDismissDisabled(changed || saving)
        .confirmationDialog("Discard instruction changes?", isPresented: $discard, titleVisibility: .visible) {
            Button("Discard Changes", role: .destructive) { dismiss() }
        }
        .task { if original == nil { await load() } }
    }

    private func load() async {
        error = nil
        do {
            let read = try await target.withProfile { client, _ in
                guard target.supportsInstructions(client) else { throw LinkedEditError.readOnly }
                return try await ProfilesAPI(client: client).soul(target.id)
            }
            original = read
            content = read.content
        } catch { self.error = error.localizedDescription }
    }

    private func save() async {
        guard !saving, let original, changed else { return }
        saving = true
        defer { saving = false }
        do {
            let draft = content
            try await target.withProfile { client, _ in
                guard target.supportsInstructions(client) else { throw LinkedEditError.readOnly }
                let api = ProfilesAPI(client: client)
                guard try await api.soul(target.id) == original else { throw LinkedEditError.changed }
                try target.check(client)
                try await api.saveSoul(target.id, content: draft)
                try target.check(client)
                guard try await api.soul(target.id).content == draft else { throw LinkedEditError.unconfirmed }
            }
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct LinkedDefaultModel: View {
    private struct Choice: Equatable {
        let provider: String
        let model: String
    }
    let target: LinkedBotTarget
    @Environment(\.dismiss) private var dismiss
    @State private var providers: [ModelProviderOption] = []
    @State private var original: Choice?
    @State private var selection: Choice?
    @State private var query = ""
    @State private var error: String?
    @State private var saving = false
    @State private var warning: String?

    var body: some View {
        List {
            Section {
                Text(target.source.title).font(Font.hq(.headline))
                Text(SettingsWords.botModelScope(bot: target.bot.name, isDefault: !target.row.openClaw && target.id == "default"))
                    .foregroundStyle(Color.hqLabel2)
            }
            if let error {
                Text(error).foregroundStyle(Color.hqRed)
                Button("Reload") { Task { await load() } }
            } else if original == nil { ProgressView("Loading Models…") }
            else if providers.isEmpty { Text("No models are available on this gateway.") }
            ForEach(providers) { provider in
                Section(provider.name) {
                    ForEach(provider.models.filter { matches($0, provider) }, id: \.self) { name in
                        let item = Choice(provider: provider.slug, model: name)
                        Button { selection = item } label: {
                            HStack {
                                Text(name).foregroundStyle(Color.hqLabel)
                                Spacer()
                                if item == selection { Image(systemName: "checkmark") }
                            }
                        }
                        .accessibilityAddTraits(item == selection ? .isSelected : [])
                    }
                }
            }
        }
        .hqGroupedPage()
        .searchable(text: $query, prompt: "Search models")
        .navigationTitle("Default Model")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save(confirm: false) } }
                    .disabled(saving || selection == nil || selection == original)
            }
        }
        .disabled(saving)
        .interactiveDismissDisabled(saving)
        .navigationBarBackButtonHidden(saving)
        .alert("Change Default Model?", isPresented: Binding(get: { warning != nil }, set: { if !$0 { warning = nil } })) {
            Button("Cancel", role: .cancel) {}
            Button("Use Model") { Task { await save(confirm: true) } }
        } message: { Text(warning ?? "") }
        .task { if original == nil { await load() } }
    }

    private func matches(_ name: String, _ provider: ModelProviderOption) -> Bool {
        query.isEmpty || [name, provider.slug, provider.name].contains { $0.localizedStandardContains(query) }
    }

    private func current(_ api: GatewaySettingsAPI) async throws -> Choice {
        let info = try await api.modelInfo()
        guard info["provider"]?.string != nil || info["model"]?.string != nil else { throw LinkedEditError.unconfirmed }
        return Choice(provider: info["provider"]?.string ?? "", model: info["model"]?.string ?? "")
    }

    private func load() async {
        error = nil
        do {
            let (current, options) = try await target.withProfile { client, _ in
                let api = GatewaySettingsAPI(client: client, profile: target.id)
                return try await (self.current(api), api.modelOptions())
            }
            providers = options.compactMap { provider in
                guard provider.authenticated != false, !provider.slug.isEmpty else { return nil }
                var option = provider
                option.models = option.models.filter { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
                return option.models.isEmpty ? nil : option
            }
            original = current
            selection = current
        } catch { self.error = error.localizedDescription }
    }

    private func save(confirm: Bool) async {
        guard !saving, let original, let selection, selection != original,
              let chosen = providers.first(where: { $0.slug == selection.provider && $0.models.contains(selection.model) }) else { return }
        saving = true
        defer { saving = false }
        do {
            try await target.withProfile { client, _ in
                let api = GatewaySettingsAPI(client: client, profile: target.id)
                guard !target.row.openClaw || client.openClawHandshakeInfo?.supportsMethod("models.list") == true else {
                    throw LinkedEditError.readOnly
                }
                guard try await api.modelOptions().contains(where: {
                    $0.slug == chosen.slug && $0.authenticated != false && $0.apiURL == chosen.apiURL && $0.models.contains(selection.model)
                }), try await current(api) == original else { throw LinkedEditError.changed }
                try target.check(client)
                _ = try await api.setModel(scope: "main", provider: selection.provider, model: selection.model,
                                           baseURL: chosen.apiURL, confirm: confirm)
                try target.check(client)
                guard try await current(api) == selection else { throw LinkedEditError.unconfirmed }
            }
            dismiss()
        } catch ModelSetError.confirm(let reason) { warning = reason }
        catch { self.error = error.localizedDescription }
    }
}

private struct LinkedBotEditor: View {
    let links: LinkedBots
    let source: LinkedBots.Source
    let row: LinkedBotRow
    @Environment(\.dismiss) private var dismiss
    @State private var original: RosterProfile?
    @State private var title = ""
    @State private var initialTitle = ""
    @State private var details = ""
    @State private var emoji = ""
    @State private var error: String?
    @State private var saving = false

    @State private var discard = false
    @State private var showFace = false
    private enum Field { case name, emoji, description }
    @FocusState private var editingText: Field?
    private var target: LinkedBotTarget { .init(links: links, source: source, row: row) }
    private var name: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var changedEmoji: String? {
        let value = emoji.trimmingCharacters(in: .whitespacesAndNewlines)
        return row.openClaw && !value.isEmpty && value != original?.raw["emoji"]?.string ? value : nil
    }
    private var changed: Bool { name != initialTitle || changedEmoji != nil || (!row.openClaw && details != (original?.description ?? "")) }

    var body: some View {
        Form {
            Section {
                // Keep navigation on the editor while iPad repositions the sheet as the keyboard leaves.
                Button {
                    editingText = nil
                    showFace = true
                } label: {
                    HStack(spacing: 12) {
                        BotAvatar(bot: target.bot, size: 52, accountId: source.id).accessibilityHidden(true)
                        VStack(alignment: .leading) {
                            Text(target.bot.name).font(Font.hq(.headline))
                            Text("Change Face").foregroundStyle(Color.accentColor)
                        }
                        Spacer()
                        Image(systemName: "chevron.forward")
                            .font(Font.hq(.footnote, weight: .semibold)).foregroundStyle(Color.hqLabel2)
                            .accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("bots.linked.edit.face")
                .disabled(original == nil)
            } footer: { Text("Changes apply to this Bot on \(source.title) wherever you use it.") }
            if original != nil {
                Section("Name") {
                    TextField("Bot name", text: $title)
                        .focused($editingText, equals: .name)
                        .accessibilityIdentifier("bots.linked.edit.name")
                }
                if row.openClaw, name.count > 64 { Text("Use 64 characters or fewer.").foregroundStyle(Color.hqLabel2) }
                if row.openClaw {
                    Section("Emoji") {
                        TextField("Emoji", text: $emoji)
                            .focused($editingText, equals: .emoji)
                            .accessibilityIdentifier("bots.linked.edit.emoji")
                    }
                } else {
                    Section("Description") {
                        TextField("Description", text: $details, axis: .vertical).lineLimit(2...6)
                            .focused($editingText, equals: .description)
                            .accessibilityIdentifier("bots.linked.edit.description")
                    }
                }
            } else if error == nil { ProgressView() }
            if let error { Text(error).foregroundStyle(Color.hqRed) }
        }
        .hqGroupedPage()
        .disabled(saving)
        .scrollDismissesKeyboard(.never)
        .navigationDestination(isPresented: $showFace) { LinkedFaceEditor(target: target) }
        .navigationTitle("Edit Bot")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .cancellationAction) { Button("Cancel") { if changed { discard = true } else { dismiss() } }.disabled(saving) }
            ToolbarItem(placement: .confirmationAction) {
                Button("Save") { Task { await save() } }
                    .disabled(saving || original == nil || !changed || name.isEmpty || (row.openClaw && name.count > 64))
            }
        }
        .navigationBarBackButtonHidden()
        .interactiveDismissDisabled(saving || changed)
        .confirmationDialog("Discard Bot changes?", isPresented: $discard, titleVisibility: .visible) {
            Button("Discard Changes", role: .destructive) { dismiss() }
        }
        .task {
            guard original == nil else { return }
            do {
                guard links.accepts(source, row: row),
                      let (client, owned) = links.connect(source, owner: row.destination, dedicated: true)
                else { throw GatewayFailure.connectionChanged }
                defer { if owned { client.shutdown() } }
                let profile = try await links.profile(row, source: source, client: client)
                title = profile.serverMeta?["title"]?.string ?? profile.displayName ?? row.bot.name
                initialTitle = name
                details = profile.description ?? ""
                emoji = profile.raw["emoji"]?.string ?? ""
                original = profile
            } catch { self.error = error.localizedDescription }
        }
    }

    private func save() async {
        guard let original, !saving else { return }
        saving = true
        defer { saving = false }
        do {
            try await links.save(row, source: source, original: original, title: name == initialTitle ? nil : name,
                                 description: !row.openClaw && details != (original.description ?? "") ? details : nil,
                                 emoji: changedEmoji)
            dismiss()
        } catch { self.error = error.localizedDescription }
    }
}

private struct LinkedBotPicker: View {
    let model: LinkedBots
    let owner: String

    var body: some View {
        List {
            Section {
                Text(model.sources.isEmpty
                     ? "Add another gateway in More → Settings → Gateway to link its Bots here."
                     : "Add Bots to \(model.destinationTitle) on this device. You can chat here while each Bot stays on its original gateway.")
                    .foregroundStyle(Color.hqLabel2)
                    .font(Font.hq(.subheadline))
            }.hqSheetRows()
            ForEach(model.sources) { source in
                section(source)
            }
        }
        .listStyle(.insetGrouped)
        .hqGroupedPage()
        .accessibilityIdentifier("bots.linked.picker")
        .onDisappear { model.endPicking() }
    }

    private func section(_ source: LinkedBots.Source) -> some View {
        let selected = model.selection(source)
        let bots = model.visible(source)
        return Section {
            if source.account.isOpenClaw {
                Toggle("All Bots, including future Bots", isOn: Binding(get: { model.selection(source).all }, set: { value in
                    var next = model.selection(source)
                    next.all = value
                    next.excluded = nil
                    model.update(next, source: source, owner: owner)
                }))
                .accessibilityIdentifier("bots.linked.all.\(RosterDisk.accountKey(source.account))")
            }
            if model.checking(source) {
                ProgressView("Checking Bots…")
            } else if source.signedIn {
                Button("Refresh Bots") { model.reload(source, owner: owner) }
                    .accessibilityIdentifier("bots.linked.refresh.\(RosterDisk.accountKey(source.account))")
            }
            if let bots {
                if bots.isEmpty && !model.checking(source) {
                    Text("No visible Bots saved on this device.")
                        .foregroundStyle(Color.hqLabel2)
                }
                ForEach(bots) { bot in
                    Toggle(isOn: Binding(get: { model.selection(source).includes(bot.id, openClaw: source.account.isOpenClaw) }, set: { value in
                        var next = model.selection(source)
                        if !value { next.unlink(bot.id) }
                        else if next.all { next.excluded?.remove(bot.id) }
                        else { next.profiles.insert(bot.id) }
                        model.update(next, source: source, owner: owner)
                    })) {
                        HStack(spacing: BotRowMetrics.gap) {
                            BotAvatar(bot: bot, size: 36, accountId: source.id).accessibilityHidden(true)
                            VStack(alignment: .leading) {
                                Text(bot.name)
                                if bot.name != bot.id {
                                    Text(bot.id).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                                }
                            }
                        }
                    }
                    .accessibilityIdentifier("bots.linked.toggle.\(RosterDisk.accountKey(source.account)).\(bot.id)")
                }
                let unavailable = selected.profiles.subtracting(bots.map(\.id))
                if !unavailable.isEmpty && (model.hasCurrentRoster(source) || !source.signedIn) {
                    Button("Remove unavailable links (\(unavailable.count))") {
                        var next = model.selection(source)
                        next.profiles.subtract(unavailable)
                        model.update(next, source: source, owner: owner)
                    }
                }
            } else if !model.checking(source) {
                ProgressView("Loading Bots…")
            }
        } header: {
            Text(source.title)
        } footer: {
            if !source.signedIn { Text("Sign in to this gateway again to open its Bots.") }
            else if model.failed.contains(source.id) { Text("Couldn’t refresh Bots. Check the gateway connection and try again.") }
        }
        .hqSheetRows()
    }
}
/// A one-shot roster read uses the same decoder and visibility rules as BotStore. It runs no
/// polling, pin reconciliation, read receipts or draft restoration on the source account.
nonisolated enum LinkedBotRoster {
    @concurrent static func read(_ client: any GatewayClient, directory: URL) async throws -> [Bot] {
        // OpenClaw supplies the canonical key with agents.list alone. Session
        // summaries are unnecessary on every picker refresh and every send.
        let params: JSONValue = client.account.isOpenClaw ? ["include_sessions": false] : [:]
        let result = try await client.call("profiles.list", params, timeout: .seconds(12))
        let snapshot = try RosterSnapshot.decode(result)
        let url = RosterDisk.url(directory, RosterDisk.botStateKind, client.account)
        let device = RosterDisk.read(BotDeviceState.self, from: url) ?? BotDeviceState()
        return RosterBuilder.build(.init(profiles: device.applyingFaces(to: snapshot.profiles), meta: device.meta)).layout.flat
    }

    /// Lookup only. Never mint a Bot Chat, open a side session or fall back to another profile.
    static func primaryID(_ bot: Bot, client: any GatewayClient) async throws -> String? {
        if let id = bot.canonicalSessionId, !id.isEmpty {
            return LinkedBotRow.validPrimary(id, for: bot.id, openClaw: client.account.isOpenClaw) ? id : nil
        }
        guard !client.account.isOpenClaw else { return nil }
        let result = try await client.call("session.list", [
            "profile": .string(bot.id), "title": .string(RosterRules.botChatTitle),
            "limit": 200, "include_hidden": true
        ], timeout: .seconds(10))
        return uniquePrimary(result, profile: bot.id)
    }

    static func uniquePrimary(_ result: JSONValue, profile: String) -> String? {
        guard result["next_cursor"]?.string?.isEmpty != false else { return nil }
        var matches = Set<String>()
        for row in result["sessions"]?.array ?? [] {
            guard let ref = RosterSessionRef(json: row), ref.isBotChat, !ref.id.isEmpty else { continue }
            if let owner = row["profile_name"]?.string ?? row["profile"]?.string, owner != profile { continue }
            matches.insert(ref.openId)
        }
        return matches.count == 1 ? matches.first : nil
    }
}

extension LinkedBots {
    /// Only the chosen accounts are contacted. Recheck dynamic OpenClaw selections on return,
    /// including gateways whose regular three-account roster cache has been evicted.
    func listShown(force: Bool = false) {
        guard let owner = destination?.id, !picking else { return }
        for source in sources where source.signedIn {
            let choice = selection(source)
            guard choice != .init() else { continue }
            guard force || Date().timeIntervalSince(lastCheck[source.id] ?? .distantPast) > 60,
                  !CloudSleepTracker.shared.isSleeping(source.account.baseURL) else { continue }
            reload(source, owner: owner)
        }
    }

    private func allowed(_ source: Source, owner: String) -> Bool {
        guard let app, source.id != owner, app.account?.id == owner, destination?.id == owner,
              app.settingsHub.switchingTo == nil, !app.settingsHub.removing.contains(source.id),
              !app.settingsHub.removing.contains(owner), sources.contains(source),
              app.signIn.savedAccounts.contains(source.account),
              app.settingsHub.switcher.hasUsableSession(source.account),
              !app.gatewayPool.parkedAuthAccounts.contains(source.id) else { return false }
        return true
    }

    fileprivate func accepts(_ source: Source, row: LinkedBotRow) -> Bool {
        row.matches(source.account, active: app?.account?.id, selection: selection(source))
            && allowed(source, owner: row.destination)
    }

    fileprivate func connect(_ source: Source, owner: String, dedicated: Bool = false) -> (client: any GatewayClient, owned: Bool)? {
        guard allowed(source, owner: owner), let connection = app?.signIn.linkedBotClient(for: source.account, dedicated: dedicated) else { return nil }
        let client = connection.client
        guard client.account.id == source.id, client.account.isOpenClaw == source.account.isOpenClaw, !client.isShutDown else {
            if connection.owned { client.shutdown() }
            return nil
        }
        return connection
    }

    fileprivate func beginRead(_ source: Source) -> UUID {
        let ticket = UUID()
        rosterReads[source.id] = ticket
        return ticket
    }

    fileprivate func rememberFace(_ head: JSONValue?, profile: String, source: Source) {
        // Don't let an earlier picker read undo the save or mark the entire roster fresh.
        rosterReads[source.id] = nil
        if let index = fresh[source.id]?.firstIndex(where: { $0.id == profile }) {
            fresh[source.id]?[index].head = head
        }
        if let index = cached[source.id]?.firstIndex(where: { $0.id == profile }) {
            cached[source.id]?[index].head = head
        }
        changed()
    }

    fileprivate func remember(_ bots: [Bot], for source: Source, ticket: UUID) {
        // A chat validation and an explicit picker refresh can finish in either order.
        guard rosterReads[source.id] == ticket else { return }
        let visible = LinkedBotRow.visible(bots)
        lastCheck[source.id] = Date()
        failed.remove(source.id)
        guard fresh[source.id] != visible else { return }
        fresh[source.id] = visible
        changed()
    }

    func reload(_ source: Source, owner: String) {
        guard !checking(source), destination?.id == owner, sources.contains(source) else { return }
        guard let (client, owned) = connect(source, owner: owner) else {
            failed.insert(source.id)
            return
        }
        failed.remove(source.id)
        lastCheck[source.id] = Date()
        let ticket = beginRead(source)
        refreshes[source.id] = Task { [weak self] in
            defer { if owned { client.shutdown() } }
            guard !Task.isCancelled else { return }
            let bots = try? await LinkedBotRoster.read(client, directory: AppModel.listsCacheDirectory)
            guard !Task.isCancelled, let self else { return }
            self.refreshes[source.id] = nil
            guard self.rosterReads[source.id] == ticket else { return }
            guard self.allowed(source, owner: owner) else { self.failed.insert(source.id); return }
            if let bots { self.remember(bots, for: source, ticket: ticket) }
            else { self.failed.insert(source.id) }
        }
    }

    /// All Gateways Together has its own scoped tiles and rows. Keep their layout and route
    /// only an explicitly linked profile to the in-place conversation.
    func linkedRow(_ bot: Bot, accountId: String) -> LinkedBotRow? {
        guard let owner = destination?.id, let source = sources.first(where: { $0.id == accountId }), !bot.hidden,
              selection(source).includes(bot.id, openClaw: source.account.isOpenClaw) else { return nil }
        return LinkedBotRow(destination: owner, key: .init(accountId: accountId, profile: bot.id),
                            openClaw: source.account.isOpenClaw, bot: bot)
    }

    func openIfLinked(_ bot: Bot, accountId: String, from host: BotsViewController) -> Bool {
        guard let row = linkedRow(bot, accountId: accountId) else { return false }
        open(row, from: host)
        return true
    }

    func edit(_ row: LinkedBotRow, from host: UIViewController, page: LinkedBotPage = .edit) {
        guard let source = sources.first(where: { $0.id == row.key.accountId }), accepts(source, row: row),
              host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
        let target = LinkedBotTarget(links: self, source: source, row: row)
        let content = NavigationStack {
            switch page {
            case .face: LinkedFaceEditor(target: target)
            case .edit: LinkedBotEditor(links: self, source: source, row: row)
            case .info:
                LinkedBotInfo(target: target, openChats: { [weak self, weak host] in
                    host?.dismiss(animated: true) { [weak self, weak host] in
                        guard let self, let host, self.accepts(source, row: row) else { return }
                        if let page = host as? LinkedChatPage { page.showChats() }
                        else { self.open(row, from: host, chats: true) }
                    }
                }) { [weak self, weak host] in
                    host?.dismiss(animated: true) { [weak self, weak host] in
                        guard let host else { return }
                        self?.openSourceInfo(row, source: source, from: host)
                    }
                }
            }
        }
        host.present(UIHostingController(rootView: HQScaledRoot(content)), animated: true)
    }

    /// The ordinary management sheet uses the active account throughout. Only give it a freshly
    /// resolved Bot after the user has explicitly switched and that account is ready.
    private func openSourceInfo(_ row: LinkedBotRow, source: Source, from host: UIViewController) {
        guard let app, accepts(source, row: row) else { return }
        if let chat = host as? LinkedChatPage, !chat.canLeaveForSettings {
            FailureAlert.present(title: "Finish your message first", reason: "Wait for sending to finish and send or remove any attachments.", from: host)
            return
        }
        GatewaySwitchGuard.confirm(switchingTo: source.title, from: host) { [weak self, weak host] in
            Task { @MainActor in
                guard let self, let host, self.accepts(source, row: row), host.viewIfLoaded?.window != nil else { return }
                do {
                    try await app.settingsHub.switchTo(source.id)
                    guard app.account?.id == source.id, let store = app.botStore, store.account.id == source.id
                    else { throw GatewayFailure.connectionChanged }
                    await store.refresh()
                    guard app.account?.id == source.id, app.botStore === store, store.phase == .full,
                          let bot = store.bot(named: row.key.profile), !bot.hidden,
                          let tabs = MainTabController.current, tabs.services === app,
                          let presenter = FailureAlert.topmost(tabs), presenter.viewIfLoaded?.window != nil
                    else { throw GatewayFailure.connectionChanged }
                    BotInfoSheet.present(bot: bot, from: presenter, services: app)
                } catch {
                    FailureAlert.present(title: "Couldn’t open Bot Info", reason: error.localizedDescription,
                                         from: MainTabController.current ?? host)
                }
            }
        }
    }

    fileprivate func sourceStore(_ source: Source) -> BotStore? { app?.gatewayPool.context(for: source.id)?.botStore }

    fileprivate func canEdit(_ row: LinkedBotRow, client: any GatewayClient) -> Bool {
        guard app?.readOnlyGateway == false,
              app?.gatewayPool.context(for: row.key.accountId)?.botStore?.readOnlyGateway != true else { return false }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HQPagesReadOnly") { return false }
        #endif
        if row.openClaw {
            guard let info = client.openClawHandshakeInfo, info.isPopulated, info.supportsMethod("agents.update"),
                  info.hasScope("operator.admin", method: "agents.update") else { return false }
        }
        return true
    }

    fileprivate func profile(_ row: LinkedBotRow, source: Source, client: any GatewayClient, writing: Bool = true) async throws -> RosterProfile {
        let params: JSONValue = ["include_sessions": false]
        let result = try await client.call("profiles.list", params, timeout: .seconds(12))
        let matches = try RosterSnapshot.decode(result).profiles.filter { $0.name == row.key.profile }
        guard !Task.isCancelled, matches.count == 1, let current = matches.first,
              result["profiles"]?.array?.filter({ RosterText.trimmed($0["name"]) == row.key.profile }).count == 1,
              client.account.isOpenClaw == row.openClaw, !client.isShutDown,
              accepts(source, row: row), client.account.id == source.id, current.serverMeta?["hidden"]?.bool != true,
              visible(source)?.contains(where: { $0.id == row.key.profile }) == true else {
            throw GatewayFailure.connectionChanged
        }
        guard !writing || canEdit(row, client: client) else { throw LinkedEditError.readOnly }
        return current
    }

    fileprivate func save(_ row: LinkedBotRow, source: Source, original: RosterProfile,
                          title: String?, description: String?, emoji: String?) async throws {
        guard accepts(source, row: row), let (client, owned) = connect(source, owner: row.destination, dedicated: true)
        else { throw GatewayFailure.connectionChanged }
        defer { if owned { client.shutdown() } }
        let current = try await profile(row, source: source, client: client)
        guard title == nil || (current.displayName == original.displayName && current.serverMeta?["title"] == original.serverMeta?["title"]),
              emoji == nil || current.raw["emoji"] == original.raw["emoji"],
              description == nil || current.description == original.description else { throw LinkedEditError.changed }
        if row.openClaw {
            var params: [String: JSONValue] = ["agentId": .string(current.name)]
            if let title, !title.isEmpty, title.count <= 64 { params["name"] = .string(title) }
            if let emoji, !emoji.isEmpty { params["emoji"] = .string(emoji) }
            guard params.count > 1, description == nil else { throw LinkedEditError.rejected }
            let reply = try await client.openClawNativeRequest("agents.update", params: .object(params), timeout: .seconds(20))
            guard reply["ok"]?.bool != false, (reply["agentId"]?.string ?? current.name) == current.name else {
                throw LinkedEditError.rejected
            }
        } else {
            var params: [String: JSONValue] = ["name": .string(current.name)]
            if let title {
                var meta = current.serverMeta ?? [:]
                meta["title"] = .string(title)
                params["ui_meta"] = ["hermes-bots": BotStore.sendable(meta)]
            }
            if let description { params["description"] = .string(description) }
            let reply = try await client.call("profiles.configure", .object(params), timeout: .seconds(30))
            guard title == nil || reply["applied"]?["ui_meta"]?.bool == true,
                  description == nil || reply["applied"]?["description"]?.bool == true else {
                reload(source, owner: row.destination)
                throw LinkedEditError.rejected
            }
        }
        guard accepts(source, row: row) else { throw LinkedEditError.unconfirmed }
        let ticket = beginRead(source)
        if let store = app?.gatewayPool.context(for: source.id)?.botStore { await store.refresh() }
        guard let bots = try? await LinkedBotRoster.read(client, directory: AppModel.listsCacheDirectory),
              accepts(source, row: row) else {
            reload(source, owner: row.destination)
            throw LinkedEditError.unconfirmed
        }
        remember(bots, for: source, ticket: ticket)
        guard let saved = bots.first(where: { $0.id == current.name && !$0.hidden }),
              title == nil || saved.name == title else { throw LinkedEditError.unconfirmed }
        if emoji != nil || description != nil {
            let updated = try await profile(row, source: source, client: client)
            guard emoji == nil || updated.raw["emoji"]?.string == emoji,
                  description == nil || (updated.description ?? "") == description else { throw LinkedEditError.unconfirmed }
        }
    }

    func open(_ row: LinkedBotRow, from host: UIViewController, chats: Bool = false) {
        guard let app, let tabs = MainTabController.current, tabs.services === app,
              host.viewIfLoaded?.window != nil, host.navigationController?.topViewController === host,
              host.navigationController?.transitionCoordinator == nil, app.account?.id == row.destination else { return }
        guard let source = sources.first(where: { $0.id == row.key.accountId }), !row.bot.hidden,
              accepts(source, row: row) else {
            FailureAlert.present(title: "Bot unavailable", reason: "Check that the gateway is still signed in and the Bot is linked.", from: host)
            return
        }
        let model = LinkedBotChat(links: self, source: source, row: row, readOnly: app.readOnlyGateway)
        if chats {
            guard host.presentedViewController == nil else { return }
            let launcher = DrawerLauncher()
            launcher.origin = host
            launcher.modalPresentationStyle = .overFullScreen
            host.view.window?.endEditing(true)
            host.present(launcher, animated: false) { [weak launcher, weak app, weak host] in
                guard let launcher, let app, let host else { return }
                let directory = LinkedChatDirectory(model: model, origin: host)
                launcher.drawer = PhoneBotChatsDrawer(launcher: launcher, app: app, linked: directory)
                launcher.drawer?.showChats(profile: row.key.profile)
            }
            return
        }
        present(model, row: row, from: host)
    }

    fileprivate func present(_ model: LinkedBotChat, row: LinkedBotRow, from host: UIViewController) {
        guard let app, let tabs = MainTabController.current, tabs.services === app,
              host.navigationController?.topViewController === host, host.viewIfLoaded?.window != nil,
              app.account?.id == row.destination, host.presentedViewController == nil else { return }
        let page = LinkedChatPage(model: model, app: app)
        page.title = row.bot.name
        page.hidesBottomBarWhenPushed = true
        page.navigationItem.largeTitleDisplayMode = .never
        if tabs.split?.isDouble == true {
            page.navigationItem.leftBarButtonItem = .hqClose(action: UIAction { [weak page] _ in page?.hqBackOut() })
        }
        host.openDetail(page)
    }

    fileprivate func observe(_ id: UUID, change: (() -> Void)?) {
        observers[id] = change
    }
}

/// Share a read only while it is running on this exact transport. Never reuse
/// a completed primary lookup for another send, even on the same account.
@MainActor final class LinkedBotValidation {
    struct Key: Hashable {
        let destination: String
        let source: ScopedBotKey
        let transport: ObjectIdentifier
    }

    typealias Answer = (bots: [Bot], primary: String?)

    private final class Flight {
        var readers: [CheckedContinuation<Answer, any Error>] = []
        var read: Task<Void, Never>?
        var deadline: Task<Void, Never>?
    }

    private var flights: [Key: Flight] = [:]

    func check(_ key: Key, timeout: Duration = .seconds(24),
               load: @escaping @MainActor () async throws -> Answer) async throws -> Answer {
        try Task.checkCancellation()
        return try await withCheckedThrowingContinuation { reader in
            if let flight = flights[key] {
                flight.readers.append(reader)
                return
            }
            let flight = Flight()
            flights[key] = flight
            flight.readers.append(reader)
            flight.read = Task { [weak self, weak flight] in
                do {
                    try Task.checkCancellation()
                    let answer = try await load()
                    self?.finish(key, flight, .success(answer))
                } catch {
                    self?.finish(key, flight, .failure(error))
                }
            }
            // A transport that ignores cancellation must not keep the composer pending.
            flight.deadline = Task { [self, weak flight] in
                do { try await Task.sleep(for: timeout) } catch { return }
                finish(key, flight, .failure(CancellationError()))
            }
        }
    }

    func invalidate(where matches: (Key) -> Bool) {
        for (key, flight) in flights where matches(key) { finish(key, flight, .failure(CancellationError())) }
    }

    private func finish(_ key: Key, _ flight: Flight?, _ result: Result<Answer, any Error>) {
        guard let flight, flights[key] === flight else { return }
        flights[key] = nil
        flight.deadline?.cancel()
        flight.read?.cancel()
        for reader in flight.readers { reader.resume(with: result) }
    }
}

/// All views of one linked primary chat edit the same revision, including
/// a replacement pushed while the previous transport awaits a receipt.
@MainActor @Observable final class LinkedBotDraft {
    private(set) var text: String
    private(set) var hasWords: Bool
    // Scan only on edits. A streaming frame or a button redraw never trims a paste.
    private static let content = CharacterSet.whitespacesAndNewlines.inverted
    private(set) var revision = 0
    private(set) var pending: Int?
    private var inFlight: String?
    private(set) var validating = false
    static let unsent = "Message not sent. Review the draft and try again."
    static let unconfirmed = "Delivery unconfirmed. Check the chat before sending again."
    private(set) var notice: String?
    @ObservationIgnored var onReturn: (() -> Void)?
    @ObservationIgnored private var save: ((String, String?) -> Void)?

    init(_ text: String, notice: String?, save: @escaping (String, String?) -> Void) {
        hasWords = text.rangeOfCharacter(from: Self.content) != nil
        self.text = text
        self.notice = notice
        self.save = save
    }

    func edit(_ value: String) {
        guard save != nil, text != value else { return }
        revision += 1
        hasWords = value.rangeOfCharacter(from: Self.content) != nil
        text = value
        if text.isEmpty { notice = nil }
        persist()
    }

    // A cold launch can no longer observe this receipt. Save both drafts
    // in the same atomic record and recover them for review, never replay.
    private func persist() {
        if let inFlight {
            // Disk writes are asynchronous. A crash can interrupt the transition
            // from validation to dispatch, so recover conservatively in either phase.
            save?(text.isEmpty ? inFlight : inFlight + "\n" + text, Self.unconfirmed)
        } else {
            save?(text, notice)
        }
    }

    func begin(at expected: Int, hasAttachments: Bool = false) -> Int? {
        guard save != nil, revision == expected, pending == nil, hasWords || hasAttachments else { return nil }
        inFlight = text
        validating = true
        if text.isEmpty { revision += 1; notice = nil } else { edit("") }
        pending = revision
        return revision
    }

    func cancelValidation(_ token: Int, reason: String) {
        guard pending == token, validating, let inFlight else { return }
        settle(token, returning: inFlight, reason: reason)
    }

    func validated(_ token: Int, primary: String, expected: String?, current: String?) -> String? {
        guard pending == token, validating, !primary.isEmpty, primary == expected, primary == current else { return nil }
        validating = false
        return inFlight
    }

    func settle(_ token: Int, returning words: String? = nil, reason: String? = nil) {
        guard pending == token else { return }
        pending = nil
        inFlight = nil
        validating = false
        guard let words else { persist(); return }
        notice = reason
        if words.isEmpty { persist() } else { edit(text.isEmpty ? words : words + "\n" + text) }
        onReturn?()
    }

    func forget() {
        save = nil
        inFlight = nil
        validating = false
        pending = nil
        hasWords = false
        text = ""
        notice = nil
    }
}

/// Linked text never enters either ordinary composer. Hash both ends so a
/// sign-out can discard drafts in either direction without any credentials.
@MainActor private final class LinkedBotDrafts {
    static let shared = LinkedBotDrafts()
    private let store: DraftStore
    private var drafts: [String: StoredDraft]
    private let active = NSMapTable<NSString, LinkedBotDraft>.strongToWeakObjects()
    private var notices: [String: String] = [:]

    private init() {
        store = DraftStore(accountId: "linked-bots", base: AppModel.listsCacheDirectory.appendingPathComponent("linked"))
        drafts = store.load { _ in false }
        store.seed(drafts)
    }

    static func forget(_ account: GatewayAccount) {
        let key = RosterDisk.accountKey(account)
        func matches(_ scope: String) -> Bool {
            scope.split(separator: ".").prefix(2).contains(Substring(key))
        }
        // A submitted draft may have no text on disk. Invalidate its writer too.
        for case let scope as NSString in shared.active.keyEnumerator().allObjects where matches(scope as String) {
            shared.active.object(forKey: scope)?.forget()
            shared.active.removeObject(forKey: scope)
        }
        shared.notices = shared.notices.filter { !matches($0.key) }
        let kept = shared.drafts.filter { !matches($0.key) }
        guard kept.count != shared.drafts.count else { shared.flush(); return }
        shared.drafts = kept
        shared.store.save(kept)
        shared.flush()
    }

    func open(_ scope: String) -> LinkedBotDraft {
        if let draft = active.object(forKey: scope as NSString) { return draft }
        // This private store has no ordinary profile. Keep a recovery flag
        // in its otherwise unused profile field, without persisting errors.
        let restored = drafts[scope]?.profile == "unconfirmed" ? LinkedBotDraft.unconfirmed : nil
        let draft = LinkedBotDraft(drafts[scope]?.text ?? "", notice: notices[scope] ?? restored) { [self] text, notice in
            drafts[scope] = text.isEmpty && notice == nil ? nil : StoredDraft(text: text, attachments: [],
                updatedAt: Date().timeIntervalSince1970 * 1000, profile: notice == nil ? "" : "unconfirmed")
            drafts = DraftStore.trimmed(drafts)
            notices[scope] = notice
            if drafts.count == DraftStore.maxChats { notices = notices.filter { drafts[$0.key] != nil } }
            store.save(drafts)
        }
        active.setObject(draft, forKey: scope as NSString)
        return draft
    }

    func flush() { store.flushSoon() }
}

/// Freeze the destination at mic-down. A take may finish after Back or a session change.
/// Keep its audio in the source's linked draft without ever opening the current account's memo stores.
@MainActor final class LinkedMemoDestination {
    let scope: String
    let accountKey: String
    private let profile: String
    private weak var center: AttachmentCenter?
    private let allowed: () -> Bool

    init?(_ live: LiveChatSession) {
        guard live.usesLinkedDraft, !live.linkedDeliveryClosed, live.linkedReadOnlyReason == nil,
              let scope = live.linkedDraftScope, let center = live.liveAttachmentCenter,
              let allowed = live.linkedMemoAllowed, allowed() else { return nil }
        guard center.draft(scope).attachments.count < AttachmentStaging.maxPerMessage else {
            live.onNotice?("Remove an attachment before recording a voice memo.")
            return nil
        }
        self.center = center
        self.scope = scope
        self.allowed = allowed
        profile = live.profile
        accountKey = MemoPaths.accountKey(live.account.id)
    }

    func stage(_ file: MemoFile, send: (() -> Void)? = nil) {
        if MemoPlayer.shared.isCurrent(file.path) { MemoPlayer.shared.stop() }
        guard MemoPaths.isInside(file.path, directory: MemoPaths.memos(accountKey)) else { return }
        guard let center, AttachmentCenter.existing(center.account.id) === center, allowed() else {
            MemoPaths.remove(file.path)
            return
        }
        let url = URL(fileURLWithPath: file.path)
        let id = UUID().uuidString
        let name = url.lastPathComponent
        let before = center.draft(scope).attachments.map(\.id)
        let placeholder = AttachmentImporter.placeholder(id: id, kind: .file, name: name)
        // A preparing tile prevents a second send and lets Remove cancel the import.
        // Audio waits for explicit delivery. OpenClaw receives bytes in chat.send.
        let task = Task {
            defer { MemoPaths.remove(file.path) }
            do {
                var item = try await AttachmentImporter.prepare(.file(url, name: name), id: id, staging: center.staging)
                guard !Task.isCancelled, AttachmentCenter.existing(center.account.id) === center,
                      allowed(), item.defersUpload else {
                    center.failPreparing(id)
                    return
                }
                item.isLinkedMemo = true
                center.finishPreparing(item)
                guard center.draft(scope).attachments.map(\.id) == before + [id] else { return }
                send?()
            } catch {
                center.failPreparing(id)
                guard !Task.isCancelled, allowed() else { return }
                MemoController.shared.post(MemoNotice(tone: .error, title: "Couldn’t Attach Voice Memo",
                                                      message: error.localizedDescription), scope: scope)
            }
        }
        center.add(placeholder, scope: scope, profile: profile, preparation: task)
    }
}

@MainActor @Observable final class LinkedBotChat {
    private let links: LinkedBots
    private let source: LinkedBots.Source
    private let row: LinkedBotRow
    private let readOnly: Bool
    private let observer = UUID()
    @ObservationIgnored private var client: (any GatewayClient)?
    @ObservationIgnored private var ownsClient = false
    @ObservationIgnored private(set) var live: LiveChatSession?
    private var composer: LinkedBotDraft?
    private var visible = false
    @ObservationIgnored private var receipt: (token: Int, text: String, row: String?)?
    @ObservationIgnored private var deadline: Task<Void, Never>?
    @ObservationIgnored private var sending: Task<Void, Never>?

    typealias Session = LinkedSessionDirectory.Item
    @ObservationIgnored fileprivate weak var presenter: LinkedChatPage?
    @ObservationIgnored private var requests: ServerRequestCenter?
    @ObservationIgnored private var fileObservers: [AttachmentCenter.Observation] = []
    private(set) var attachments: [DraftAttachment] = []
    private(set) var answering = false
    private(set) var selection: Session?
    private(set) var sessions: [Session] = []
    private(set) var nextPage: String?
    private(set) var sessionError: String?
    private(set) var switching = false
    @ObservationIgnored weak var directoryDrawer: PhoneBotChatsDrawer?
    private(set) var directoryReady = false
    var hasPrimary: Bool { !primaryID.isEmpty }
    private var primaryID = ""
    private var listedPages: [String: String] = [:]
    private var created = [String: Session]()
    private var selectedCursor: String?
    private var inFlightFiles: [DraftAttachment] = []
    fileprivate var sourceLabel: String { source.title }
    fileprivate var sourceBot: Bot { row.bot }
    fileprivate var sourceID: String { source.id }
    fileprivate var canCreate: Bool {
        guard let client, visible, directoryReady, !switching, !primaryChanged, error == nil,
              client.connectionState == .ready, readOnlyReason(client) == nil,
              (try? LinkedSessionDirectory.check(client, writing: true)) != nil else { return false }
        return live == nil || writable
    }
    var writable: Bool {
        guard let live, let client, error == nil, !primaryChanged, visible, !switching else { return false }
        return sendStatus(live, client: client, submitting: true) == nil
    }
    var canSwitch: Bool { !switching && !answering && composer?.pending == nil }
    fileprivate func botInfo(from host: UIViewController) {
        guard live != nil else { return }
        links.edit(row, from: host, page: .info)
    }

    func prepareDirectory() async -> Bool {
        guard directoryReady, let client else {
            await start(directoryOnly: true)
            return directoryReady
        }
        // Verify the source roster on refresh as well as when opening a result.
        guard let (_, main) = await primary(on: client, allowMissing: true, browsing: true), valid(client) else {
            if !Task.isCancelled { sessions = []; listedPages = [:]; nextPage = nil }
            return false
        }
        if main != primaryID { nextPage = nil }
        primaryID = main
        return true
    }

    func listSessions(more: Bool = false) async {
        guard !switching, let client, valid(client) else { return }
        sessionError = nil
        let cursor = more ? nextPage : nil
        do {
            let page = try await LinkedSessionDirectory.list(client, profile: row.key.profile, primary: primaryID, cursor: cursor)
            guard valid(client) else { return }
            if !more { sessions = []; listedPages = [:] }
            let position = LinkedSessionDirectory.lookupCursor(cursor) ?? ""
            for item in page.items {
                if created.removeValue(forKey: item.id) != nil { sessions.removeAll { $0.id == item.id } }
                guard listedPages[item.id] == nil, item.id != primaryID else { continue }
                sessions.append(item)
                listedPages[item.id] = position
            }
            if !more { sessions.append(contentsOf: created.values) }
            nextPage = page.next == cursor ? nil : page.next
        } catch {
            if !Task.isCancelled { sessionError = "Couldn’t load chats. Try again." }
        }
    }

    func choose(_ item: Session?, create: Bool = false, directory: LinkedChatDirectory? = nil) async {
        guard canSwitch, let client, valid(client), !create || canCreate else { return }
        if live != nil, !create && selection?.id == item?.id { directory?.close(); return }
        if let item, !sessions.contains(item) { return }
        switching = true
        var handedOff = false
        defer { if !handedOff { switching = false } }
        sessionError = nil
        guard let (bot, main) = await primary(on: client, allowMissing: item != nil || create), valid(client) else { return }
        do {
            var target = item
            if create {
                guard readOnlyReason(client) == nil, client.connectionState == .ready,
                      live.map({ sendStatus($0, client: client, submitting: true) == nil }) ?? true else { return }
                target = try await LinkedSessionDirectory.create(client, profile: row.key.profile)
                guard valid(client), let target, !target.id.isEmpty, target.id != main else { return }
                created[target.id] = target
            } else if let target, try await !owns(target, main: main, client: client) {
                sessionError = "This chat is no longer available. Refresh the list and try again."
                return
            }
            guard valid(client), visible else { return }
            let enter: (Bool) -> Void = { [self, target, weak origin = directory?.origin] completed in
                defer { switching = false }
                guard completed, valid(client), visible else { return }
                if live == nil {
                    guard let origin else { return }
                    links.present(self, row: row, from: origin)
                    guard presenter != nil else { return }
                }
                closeSession()
                open(bot, main: main, selected: target, transport: client)
            }
            if let directory { handedOff = directory.close(then: enter) } else { enter(true) }
        } catch {
            sessionError = "Couldn’t open the chat. Refresh the list and try again."
        }
    }

    private func owns(_ item: Session, main: String, client: any GatewayClient) async throws -> Bool {
        guard item.id != main else { return false }
        let first = try await LinkedSessionDirectory.list(client, profile: row.key.profile, primary: main)
        if first.items.contains(where: { $0.id == item.id }) { return true }
        // A fresh, empty chat may not yet be listed. It was confirmed by session.create.
        if created[item.id] != nil { return true }
        let known = listedPages[item.id] ?? (selection?.id == item.id ? selectedCursor : nil)
        if first.next != nil, let known, !known.isEmpty, valid(client), main == primaryID {
            let page = try await LinkedSessionDirectory.list(client, profile: row.key.profile, primary: main, cursor: known)
            if page.items.contains(where: { $0.id == item.id }) { return true }
        }
        // A conversation can move between pages while the drawer is open.
        var cursor = first.next
        while let next = cursor, valid(client) {
            let page = try await LinkedSessionDirectory.list(client, profile: row.key.profile, primary: main, cursor: next)
            if page.items.contains(where: { $0.id == item.id }) {
                listedPages[item.id] = LinkedSessionDirectory.lookupCursor(next)
                return true
            }
            cursor = page.next
        }
        return false
    }

    private func checkedID(on client: any GatewayClient, chat: LiveChatSession) async -> String? {
        guard let (_, main) = await primary(on: client, allowMissing: selection != nil), live === chat, valid(client) else { return nil }
        guard let selection else { return main }
        guard (try? await owns(selection, main: main, client: client)) == true else {
            let reason = "Couldn’t verify this chat on the source gateway. Refresh Chats and try again."
            if live === chat { transportNotice = reason; cancelValidation(reason) }
            return nil
        }
        return selection.id
    }

    var canAnswer: Bool {
        guard !readOnly, !switching, !primaryChanged, visible, let client, let live, live.connection == .ready,
              client.connectionState == .ready, live.openSettled else { return false }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HQPagesReadOnly") { return false }
        #endif
        if !row.openClaw { return true }
        guard let info = client.openClawHandshakeInfo, info.isPopulated else { return false }
        return ["approval.resolve", "exec.approval.resolve", "plugin.approval.resolve"].contains { method in
            info.supportsMethod(method) && info.hasScope("operator.approvals", method: method)
        }
    }

    private func mayAnswer(_ request: String, digest: String?) async -> Bool {
        guard !answering, canAnswer, let live, let client else { return false }
        let original = live.prompts
        if let digest {
            guard let prompt = original.approvals.first(where: { $0.id == request }),
                  !digest.isEmpty, prompt.digest == digest, prompt.answering == nil, !prompt.leaving else { return false }
        }
        answering = true
        defer { answering = false }
        guard let id = await checkedID(on: client, chat: live), valid(client), self.live === live, canAnswer,
              id == (live.resolvedStoredId ?? live.storedSessionId) else { return false }
        if let digest {
            return live.prompts.approvals.first(where: { $0.id == request && $0.digest == digest })
                == original.approvals.first(where: { $0.id == request })
        }
        if let value = original.values.first(where: { $0.id == request }) {
            return live.prompts.values.contains(value)
        }
        if let clarify = original.clarifies.first(where: { $0.id == request }) {
            return live.prompts.clarifies.contains(clarify)
        }
        return original.clarify?.id == request && original.clarify == live.prompts.clarify
    }

    private func observeFiles(_ chat: LiveChatSession) {
        let center = chat.attachmentCenter
        let scope = chat.draftScope
        attachments = center.draft(scope).attachments
        fileObservers = [
            center.observeDraft(scope) { [weak self, weak center] in
                self?.attachments = center?.draft(scope).attachments ?? []
            },
            center.observeItems { [weak self, weak center] id in
                guard let self, self.attachments.contains(where: { $0.id == id }) else { return }
                self.attachments = center?.draft(scope).attachments ?? []
            }
        ]
    }

    private(set) var loading = true
    private(set) var error: String?
    private var transportNotice: String?
    var notice: String? {
        if primaryChanged { return "The primary chat changed. Copy your draft before reopening the Bot." }
        if let notice = composer?.notice { return notice }
        if composer?.validating == true { return "Checking the chat…" }
        if composer?.pending != nil { return "Waiting for the source gateway to confirm delivery…" }
        return transportNotice
    }
    private(set) var status: String?
    private var validationToken: Int?
    private var primaryChanged = false
    var checking: Bool { validationToken != nil }
    var draft: String {
        get { composer?.text ?? "" }
        set { if visible { composer?.edit(newValue) } }
    }

    init(links: LinkedBots, source: LinkedBots.Source, row: LinkedBotRow, readOnly: Bool) {
        self.links = links
        self.source = source
        self.row = row
        self.readOnly = readOnly
    }

    isolated deinit { stop() }

    func start(directoryOnly: Bool = false) async {
        guard !Task.isCancelled else { return }
        visible = true
        if let client, directoryReady {
            if valid(client) { sync(.reset) }
            return
        }
        if client != nil { stop() }
        error = nil
        loading = true
        guard links.accepts(source, row: row), let (transport, owned) = links.connect(source, owner: row.destination, dedicated: true) else {
            fail("Check that the source gateway is signed in and the Bot is still linked.")
            return
        }
        client = transport
        ownsClient = owned
        links.observe(observer) { [weak self] in
            guard let self else { return }
            guard self.links.accepts(self.source, row: self.row) else {
                self.fail("This Bot is no longer available here.")
                return
            }
            if let bot = self.links.visible(self.source)?.first(where: { $0.id == self.row.key.profile }) {
                self.presenter?.updateIdentity(bot)
            }
        }
        guard let (bot, id) = await primary(on: transport, allowMissing: directoryOnly) else { return }
        directoryReady = true
        if directoryOnly {
            primaryID = id
            loading = false
            return
        }
        open(bot, main: id, selected: nil, transport: transport)
    }

    private func open(_ bot: Bot, main: String, selected: Session?, transport: any GatewayClient) {
        if requests == nil, ServerRequestsSwitch.enabled { requests = ServerRequestCenter(client: transport) }
        primaryID = main
        selectedCursor = selected.flatMap { listedPages[$0.id] }
        selection = selected
        let id = selected?.id ?? main
        let chat = LiveChatSession(client: transport, account: source.account, profile: row.key.profile,
                                   storedSessionId: id, title: selected?.title ?? bot.name, head: bot.head, cache: .shared,
                                   resolveSessionId: nil, lastActive: bot.lastActive)
        chat.menus.isBotChat = selected == nil
        chat.botName = bot.name
        // A linked chat has no ordinary session outbox or retry card.
        chat.usesLinkedDraft = true
        chat.submitTimeout = .seconds(60)
        chat.ownerWaitWindow = chat.ownerWaitShortWindow
        live = chat
        let scope = [RosterDisk.accountKey(id: row.destination), RosterDisk.accountKey(source.account),
                     RosterDisk.accountKey(id: chat.layoutScope)].joined(separator: ".")
        composer = LinkedBotDrafts.shared.open(scope)
        composer?.onReturn = { [weak self, weak chat] in
            guard let self, let chat, self.live === chat else { return }
            self.presenter?.restoreDraft()
        }
        chat.linkedDraftScope = "linked." + scope
        observeFiles(chat)
        if let requests { chat.attachPrompts(requests) }
        chat.linkedReadOnlyReason = readOnlyReason(transport)
        chat.linkedMemoAllowed = { [weak links, source, row] in links?.accepts(source, row: row) == true }
        chat.linkedHasDraft = { [weak self] in self?.draft.isEmpty != true }
        chat.linkedNewChat = { [weak self, weak chat] draft in
            guard let self, let chat, self.live === chat, self.canSwitch, self.writable else { return false }
            Task {
                await self.choose(nil, create: true)
                if self.live === chat {
                    self.presenter?.showNotice(self.sessionError ?? "Couldn’t start a chat. Try again.")
                }
                guard self.live != nil else { return }
                if !draft.isEmpty {
                    self.draft = draft
                    self.presenter?.restoreDraft()
                }
            }
            return true
        }
        chat.linkedPromptAllowed = { [weak self, weak chat] id, digest in
            guard let self, let chat, self.live === chat else { return false }
            return await self.mayAnswer(id, digest: digest)
        }
        chat.linkedSend = { [weak self, weak chat] text, mode in
            guard let self, let chat, self.live === chat else { return }
            self.draft = text
            self.send(mode: mode)
        }
        chat.linkedOwnerChange = { [weak self, weak chat] change in
            guard let self, self.live === chat else { return }
            self.sync(change)
        }
        chat.onNotice = { [weak self] message in self?.presenter?.showNotice(message) }
        presenter?.display(chat, bot: bot)
        chat.start()
        sync(.reset)
    }

    private func primary(on transport: any GatewayClient, allowMissing: Bool = false, browsing: Bool = false) async -> (Bot, String)? {
        do {
            let key = LinkedBotValidation.Key(destination: row.destination, source: row.key,
                                              transport: ObjectIdentifier(transport))
            let (bots, id) = try await links.validation.check(key) { [weak links, row, source] in
                guard let ticket = links?.beginRead(source) else { throw CancellationError() }
                let bots = try await LinkedBotRoster.read(transport, directory: AppModel.listsCacheDirectory)
                try Task.checkCancellation()
                guard !transport.isShutDown, links?.accepts(source, row: row) == true else { throw CancellationError() }
                links?.remember(bots, for: source, ticket: ticket)
                guard let bot = bots.first(where: { $0.id == row.key.profile && !$0.hidden }) else { return (bots, nil) }
                let primaryID = try await LinkedBotRoster.primaryID(bot, client: transport)
                return (bots, primaryID)
            }
            guard valid(transport) else { return nil }
            guard let bot = bots.first(where: { $0.id == row.key.profile && !$0.hidden }) else {
                fail("This Bot is hidden or no longer available on its gateway.")
                return nil
            }
            guard valid(transport) else { return nil }
            guard let id, !id.isEmpty else {
                // Side chats can exist before the first Bot Chat. Never use one as a substitute main.
                if allowMissing { return (bot, "") }
                fail("This Bot doesn’t have a primary chat available.")
                return nil
            }
            return (bot, id)
        } catch {
            if valid(transport) {
                let reason = "Couldn’t check this Bot. Check the gateway connection and try again."
                if browsing { sessionError = reason }
                else if checking { cancelValidation(reason) }
                else { fail(reason) }
            }
            return nil
        }
    }

    private func valid(_ transport: any GatewayClient) -> Bool {
        guard !Task.isCancelled, client === transport else { return false }
        guard !transport.isShutDown, transport.account.id == row.key.accountId,
              transport.account.isOpenClaw == row.openClaw, links.accepts(source, row: row) else {
            fail("This Bot is no longer available here.")
            return false
        }
        return true
    }

    private func sync(_ change: ChatChange = .state) {
        guard let live, let client else { return }
        checkReceipt(live)
        if case .signedOut = live.connection { fail("Sign in to the source gateway again to open this chat."); return }
        if live.chatGone { fail("This chat is no longer on the source gateway."); return }
        if let reason = live.openError { fail(reason); return }
        if !visible {
            if receipt == nil { stop() }
            return
        }
        loading = !live.openSettled
        live.linkedReadOnlyReason = readOnlyReason(client)
        status = sendStatus(live, client: client)
    }

    private func readOnlyReason(_ client: any GatewayClient) -> String? {
        guard !readOnly else { return "This chat is read-only." }
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "HQPagesReadOnly") { return "This chat is read-only." }
        #endif
        if row.openClaw {
            guard let info = client.openClawHandshakeInfo, info.isPopulated,
                  info.supportsMethod("chat.send"), info.hasScope("operator.write", method: "chat.send") else {
                return "Read-only on this gateway"
            }
        }
        return nil
    }

    private func sendStatus(_ chat: LiveChatSession, client: any GatewayClient, submitting: Bool = false) -> String? {
        guard chat.connection == .ready, client.connectionState == .ready else { return "Waiting for the source gateway…" }
        guard chat.openSettled else { return "Opening chat…" }
        if let reason = readOnlyReason(client) { return reason }
        if !chat.prompts.approvals.isEmpty { return "Approval required." }
        if chat.prompts.clarify != nil || !chat.prompts.values.isEmpty {
            return "Open the source gateway to answer this request."
        }
        return !submitting && (chat.isRunning || !chat.queuedMessages.isEmpty) ? "Waiting for a reply." : nil
    }

    var canSend: Bool {
        visible && !checking && !primaryChanged && !loading && error == nil && status == nil && composer?.pending == nil
            && !switching && !answering && (composer?.hasWords == true || !attachments.isEmpty)
            && !attachments.contains { $0.isPreparing || $0.failure != nil }
    }

    private func cancelValidation(_ reason: String) {
        guard let token = validationToken else { return }
        validationToken = nil
        composer?.cancelValidation(token, reason: reason)
        LinkedBotDrafts.shared.flush()
    }

    private func send(mode: SendWhileBusy) {
        sync()
        guard canSend, let composer, let live, let client, valid(client),
              let token = composer.begin(at: composer.revision, hasAttachments: !attachments.isEmpty) else {
            presenter?.restoreDraft()
            if let status { presenter?.showNotice(status) }
            return
        }
        let fileIDs = attachments.map(\.id)
        let expected = live.resolvedStoredId ?? live.storedSessionId
        validationToken = token
        transportNotice = nil
        LinkedBotDrafts.shared.flush()
        sending = Task { [weak self, live] in
            guard let self, let id = await self.checkedID(on: client, chat: live), self.live === live,
                  self.validationToken == token, self.valid(client) else { return }
            self.sync()
            guard self.visible, self.live === live, self.composer === composer,
                  composer.pending == token, self.status == nil, !self.loading,
                  let center = live.liveAttachmentCenter,
                  center.draft(live.draftScope).attachments.map(\.id) == fileIDs,
                  !self.attachments.contains(where: { $0.isPreparing || $0.failure != nil }) else {
                self.cancelValidation(LinkedBotDraft.unsent)
                return
            }
            guard let text = composer.validated(token, primary: id, expected: expected,
                                                current: live.resolvedStoredId ?? live.storedSessionId) else {
                self.primaryChanged = true
                self.cancelValidation(LinkedBotDraft.unsent)
                return
            }
            self.validationToken = nil
            LinkedBotDrafts.shared.flush()
            self.receipt = (token, text, nil)
            // A resume or a busy retry can suspend before the actual RPC.
            live.linkedCanSubmit = { [weak self, weak live] in
                guard let self, let live, self.live === live, self.receipt?.token == token,
                      composer.pending == token, self.client === client, !client.isShutDown,
                      client.account.id == self.row.key.accountId, client.account.isOpenClaw == self.row.openClaw,
                      self.links.accepts(self.source, row: self.row), !live.chatGone,
                      (live.resolvedStoredId ?? live.storedSessionId) == id else { return false }
                return self.sendStatus(live, client: client, submitting: true) == nil
            }
            live.onDraftReturned = { [weak self, weak live] _, reason in
                guard let self, self.live === live, self.receipt?.token == token else { return }
                self.finishReceipt(reason: reason)
                self.sync()
            }
            // Keep the isolated session alive across Back, even without a screen.
            // Bound that hold independently of frame delivery and transport timeouts.
            self.deadline = Task { [self] in
                do { try await Task.sleep(for: .seconds(90)) } catch { return }
                guard self.live === live, self.receipt?.token == token else { return }
                self.checkReceipt(live)
                if self.receipt != nil {
                    self.fail(Self.unconfirmed)
                } else { self.sync() }
            }
            let files = center.takeForSend(live.draftScope).attachments
            self.inFlightFiles = files
            live.sendLinked(text, attachments: files, mode: mode)
            self.receipt?.row = live.linkedSubmission
            self.sync()
        }
    }

    private static let unconfirmed = LinkedBotDraft.unconfirmed

    private func checkReceipt(_ chat: LiveChatSession) {
        guard let receipt else { return }
        // A previous turn can be confirmed by an event before its RPC returns.
        // Its late RPC must not settle a newer bubble that is still pending.
        if let id = receipt.row, let i = chat.indexById[id] {
            guard !chat.messages[i].isPending else { return }
            finishReceipt(reason: chat.messages[i].error == nil ? nil : Self.unconfirmed)
        } else if let id = receipt.row, chat.linkedAccepted == id {
            // History may already have replaced the local row.
            finishReceipt()
        }
    }

    private func finishReceipt(reason: String? = nil) {
        guard let receipt else { return }
        if reason == nil, let selection { created[selection.id] = nil }
        if !inFlightFiles.isEmpty, let live, live.linkedDeliveryClosed, let center = live.liveAttachmentCenter {
            let ids = inFlightFiles.map(\.id)
            center.interruptWaits(ids)
            if links.accepts(source, row: row) {
                center.returnToDraft(live.draftScope, profile: row.key.profile, text: nil,
                                     attachments: inFlightFiles, setTextIfEmpty: false)
            } else {
                for id in ids { center.remove(id, scope: live.draftScope) }
            }
        }
        inFlightFiles = []
        self.receipt = nil
        deadline?.cancel()
        deadline = nil
        live?.onDraftReturned = nil
        live?.linkedCanSubmit = nil
        composer?.settle(receipt.token, returning: reason == nil ? nil : receipt.text, reason: reason)
        LinkedBotDrafts.shared.flush()
    }

    func sceneChanged(_ phase: ScenePhase) {
        if phase == .background {
            if composer != nil { LinkedBotDrafts.shared.flush() }
            if ownsClient { client?.appDidEnterBackground() }
        } else if phase == .active && ownsClient {
            client?.appDidBecomeActive()
        }
    }

    private func fail(_ message: String) {
        stop()
        error = message
        loading = false
        directoryDrawer?.refreshLinked()
        presenter?.failed(message)
    }

    func leave() {
        visible = false
        if composer != nil { LinkedBotDrafts.shared.flush() }
        if let live { checkReceipt(live) }
        if receipt == nil { stop() }
    }

    func stop() {
        links.observe(observer, change: nil)
        closeSession()
        requests?.shutdown()
        requests = nil
        if ownsClient { client?.shutdown() }
        ownsClient = false
        client = nil
        created.removeAll()
        primaryID = ""
        directoryReady = false
        sessions = []
        listedPages = [:]
        nextPage = nil
    }

    private func closeSession() {
        sending?.cancel()
        sending = nil
        cancelValidation(LinkedBotDraft.unsent)
        if let live { checkReceipt(live) }
        live?.linkedDeliveryClosed = true
        finishReceipt(reason: Self.unconfirmed)
        composer = nil
        live?.linkedOwnerChange = nil
        live?.linkedNewChat = nil
        live?.linkedMemoAllowed = nil
        live?.linkedSend = nil
        live?.linkedPromptAllowed = nil
        live?.onChange = nil
        live?.onDraftReturned = nil
        live?.onNotice = nil
        live?.stopObserving()
        live?.onPromptsChange = nil
        live = nil
        fileObservers.removeAll()
        attachments = []
        LinkedBotDrafts.shared.flush()
        primaryChanged = false
        transportNotice = nil
        status = nil
    }
}

/// Keep the source chat out of the current gateway's navigation identity and restoration
/// state. The child owns the same transcript, header, prompts and input as any other chat.
@MainActor private final class LinkedChatPage: UIViewController {
    private let model: LinkedBotChat
    private weak var app: AppModel?
    private var screen: ChatViewController?
    private var sideChats: [String: OpenClawSideChatModel] = [:]
    private var loading: Task<Void, Never>?

    init(model: LinkedBotChat, app: AppModel) {
        self.app = app
        self.model = model
        super.init(nibName: nil, bundle: nil)
        model.presenter = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        NotificationCenter.default.addObserver(self, selector: #selector(background),
                                                name: UIApplication.didEnterBackgroundNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(active),
                                                name: UIApplication.didBecomeActiveNotification, object: nil)
        if model.live == nil { start() }
    }

    @objc private func background() { model.sceneChanged(.background) }
    @objc private func active() { model.sceneChanged(.active) }

    private func start() {
        var config = UIContentUnavailableConfiguration.loading()
        config.text = "Opening chat…"
        contentUnavailableConfiguration = config
        loading = Task { [weak model] in await model?.start() }
    }

    isolated deinit {
        loading?.cancel()
        model.leave()
    }

    private func removeScreen() {
        guard let screen else { return }
        screen.voice.screenLeft()
        screen.willMove(toParent: nil)
        screen.view.removeFromSuperview()
        screen.removeFromParent()
        screen.linkedNavigationItem = nil
        self.screen = nil
        navigationItem.titleView = nil
        navigationItem.rightBarButtonItems = nil
        setContentScrollView(nil, for: .top)
    }

    func failed(_ message: String) {
        removeScreen()
        sideChats.removeAll()
        if presentedViewController != nil { dismiss(animated: true) }
        var config = UIContentUnavailableConfiguration.empty()
        config.text = "Couldn’t open chat"
        config.secondaryText = message
        config.button.title = "Try Again"
        config.buttonProperties.primaryAction = UIAction { [weak self] _ in self?.start() }
        contentUnavailableConfiguration = config
    }

    fileprivate var canLeaveForSettings: Bool { model.canSwitch && model.attachments.isEmpty && !model.checking }

    func updateIdentity(_ bot: Bot) {
        guard let screen, let live = model.live, screen.session === live else { return }
        live.botName = bot.name
        if let head = screen.titleAccessoryView as? HeadView {
            head.configure(raw: bot.head, profile: bot.id, accountId: live.account.id, follows: true)
        }
        screen.botIdentityChanged()
    }

    func display(_ chat: LiveChatSession, bot: Bot) {
        removeScreen()
        contentUnavailableConfiguration = nil
        let screen = ChatViewController(session: chat)
        self.screen = screen
        screen.linkedNavigationItem = navigationItem
        screen.makeBotChatsDrawer = { [weak screen, weak app, weak model] in
            guard let screen, let app, let model else { return nil }
            return PhoneBotChatsDrawer.install(on: screen, app: app, linked: LinkedChatDirectory(model: model))
        }
        addChild(screen)
        let account = chat.account
        if chat.isBotChat {
            let head = HeadView(side: 34)
            head.configure(raw: bot.head, profile: chat.profile, accountId: account.id, follows: true)
            screen.titleAccessoryView = head
        }
        let info = { [weak screen, weak chat] in
            guard let screen, let chat else { return }
            screen.present(ChatInfoSheet.make(model: chat, account: account, modelName: nil), animated: true)
        }
        let botInfo = { [weak self] in
            guard let self else { return }
            self.model.botInfo(from: self)
        }
        screen.onTitleTap = chat.isBotChat ? botInfo : info
        let details = UIAction(title: "Bot Info", image: UIImage(systemName: LinkedBotPage.info.icon)) { _ in botInfo() }
        details.accessibilityIdentifier = "bots.linked.info"
        let chats = UIAction(title: "Chats with \(bot.name)", image: UIImage(systemName: "bubble.left.and.bubble.right")) {
            [weak self] _ in self?.showChats()
        }
        chats.accessibilityIdentifier = "bots.linked.sessions"
        if chat.linkedReadOnlyReason == nil {
            let menus = ChatMenus.install(on: screen, account: account, info: info)
            let more = menus.slotItems[.more]
            menus.slotItems[.more] = { [details] in [details] + (more?() ?? []) }
            menus.linkedSideChat = { [weak self, weak chat] key, quote in
                guard let self, let chat, self.model.live === chat, self.model.writable,
                      self.presentedViewController == nil else { return }
                let side = self.sideChats[key] ?? OpenClawSideChatModel(client: chat.client, sessionKey: key, sessionTitle: chat.title)
                self.sideChats[key] = side
                if let quote { side.stageSelection(quote) }
                Task { await side.open(question: nil) }
                let page = OpenClawSideChatViewController(model: side) { [weak self] in self?.dismiss(animated: true) }
                page.modalPresentationStyle = .pageSheet
                page.sheetPresentationController?.detents = [.large()]
                page.sheetPresentationController?.prefersGrabberVisible = true
                self.present(page, animated: true)
            }
            chat.slashHooks.branch = nil
            chat.slashHooks.newChat = chat.linkedNewChat
            chat.slashHooks.openSessions = { [weak self] in self?.showChats(); return true }
        } else {
            screen.moreMenu = UIMenu(children: [chats, details, UIAction(title: "Chat Info", image: UIImage(systemName: "info.circle")) { _ in info() }])
        }
        screen.view.frame = view.bounds
        screen.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(screen.view)
        screen.didMove(toParent: self)
        setContentScrollView(screen.tableView, for: .top)
        screen.composer.onTextChange = { [weak model, weak chat] text in
            guard let model, let chat, model.live === chat else { return }
            model.draft = text
        }
        restoreDraft()
    }

    func restoreDraft() {
        guard let screen, screen.session === model.live else { return }
        if screen.composer.text != model.draft { screen.composer.text = model.draft }
        if let message = model.notice { screen.showNotice(message) }
    }

    func showNotice(_ message: String) { screen?.showNotice(message) }

    fileprivate func showChats() {
        guard presentedViewController == nil, model.canSwitch else { return }
        DispatchQueue.main.async { [weak self] in
            guard let self, let screen, model.canSwitch else { return }
            screen.botChatsDrawer?.showChats(profile: screen.session.profile)
        }
    }
}

/// The ordinary drawer owns layout, search and gestures. Only this source transport
/// supplies its linked rows. Browsing from Bots never opens or reads a transcript.
@MainActor final class LinkedChatDirectory {
    private let model: LinkedBotChat
    fileprivate weak var origin: UIViewController?
    private weak var drawer: PhoneBotChatsDrawer?
    private var read: Task<Void, Never>?
    private var picking: Task<Void, Never>?
    private var retryPage = false

    init(model: LinkedBotChat, origin: UIViewController? = nil) {
        self.model = model
        self.origin = origin
    }

    isolated deinit { read?.cancel(); picking?.cancel() }

    var bot: Bot { model.sourceBot }
    var source: String { model.sourceLabel }
    var accountID: String { model.sourceID }
    var canCreate: Bool { model.canCreate && !busy && model.canSwitch }
    var busy: Bool { picking != nil }
    var loading: Bool { read != nil }
    var failure: String? { model.error ?? model.sessionError }
    var hasPrimary: Bool { model.hasPrimary }
    var rows: [SessionSummary] { model.sessions.map { $0.summary(profile: bot.id) } }

    func reload(in drawer: PhoneBotChatsDrawer, retry: Bool = false) {
        guard !busy else { return }
        self.drawer = drawer
        model.directoryDrawer = drawer
        read?.cancel()
        read = Task { [weak self, model] in
            guard await model.prepareDirectory() else {
                if !Task.isCancelled { self?.read = nil; self?.drawer?.refreshLinked() }
                return
            }
            guard !Task.isCancelled else { return }
            var more = retry && self?.retryPage == true && model.nextPage != nil
            while model.error == nil, !model.switching, !Task.isCancelled {
                self?.retryPage = more
                await model.listSessions(more: more)
                guard !Task.isCancelled else { return }
                self?.drawer?.refreshLinked()
                if model.sessionError != nil || model.nextPage == nil { break }
                more = true
            }
            guard !Task.isCancelled else { return }
            self?.read = nil
            self?.drawer?.refreshLinked()
        }
        drawer.refreshLinked()
    }

    func cancel() {
        read?.cancel()
        read = nil
        picking?.cancel()
        picking = nil
        drawer = nil
    }

    func pick(_ id: String? = nil, create: Bool = false) {
        guard !busy, model.canSwitch, model.directoryReady, !create || canCreate else { return }
        let item = id.flatMap { id in model.sessions.first { $0.id == id } }
        guard id == nil || item != nil else { return }
        read?.cancel()
        read = nil
        picking = Task { [weak self, model] in
            guard let self, !Task.isCancelled else { return }
            await model.choose(item, create: create, directory: self)
            picking = nil
            drawer?.refreshLinked()
        }
        drawer?.refreshLinked()
    }

    @discardableResult
    fileprivate func close(then action: ((Bool) -> Void)? = nil) -> Bool {
        drawer?.closeLinked(then: action) ?? false
    }
}

/// Only the supplied source client is used. Keep the opaque cursor with that source's in-memory list.
nonisolated enum LinkedSessionDirectory {
    nonisolated struct Item: Identifiable, Hashable, Sendable {
        let id: String
        let title: String
        var preview: String?
        var lastActive: Date?
        var pinned = false
        var unread = false
        var running = false
        var needsInput = false

        func summary(profile: String) -> SessionSummary {
            SessionSummary(id: id, profile: profile, title: title, preview: preview, lastActive: lastActive,
                           unread: unread, isRunning: running, pinned: pinned,
                           status: needsInput ? .needsInput : running ? .working : .idle)
        }
    }

    nonisolated struct Page: Sendable {
        let items: [Item]
        let next: String?
    }

    private static let limit = 50
    private static let openClawKey = JSRegex(#"^agent:[A-Za-z0-9_.-]+:[A-Za-z0-9_.@+-]+(?::[A-Za-z0-9_.@+-]+)*\z"#)

    /// A fully filtered page can still have a next cursor. Advance using the server window, never the visible count.
    static func list(_ client: any GatewayClient, profile: String, primary: String, cursor: String? = nil) async throws -> Page {
        try Task.checkCancellation()
        let account = client.account
        let engine: GatewayEngine = account.isOpenClaw ? .openclaw : .hermes
        let start = try position(cursor, profile: profile, primary: primary, engine: engine, account: account.id)
        try check(client, writing: false)
        let result: JSONValue
        var mainKey = "main"
        if account.isOpenClaw {
            let params: [String: JSONValue] = ["agentId": .string(profile), "limit": .number(Double(limit)),
                                             "offset": .number(Double(start.offset)), "includeDerivedTitles": true]
            do {
                let window = try await client.openClawNativeRequest("sessions.list", params: .object(params), timeout: .seconds(25))
                if let rows = window["sessions"]?.array, start.offset > 0, start.seen.contains(windowTag(rows)) {
                    // Some versions accept but ignore offset.
                    result = try await prefixWindow(client, profile: profile, offset: start.offset)
                } else { result = window }
            } catch let error as RPCError where OpenClawGatewayClient.shouldRetryList(error) && !OpenClawErrors.isMissingScope(error) {
                result = try await prefixWindow(client, profile: profile, offset: start.offset)
            }
            mainKey = String(client.openClawDefaultSessionKey.split(separator: ":", maxSplits: 2).last ?? "main")
        } else {
            let query = [URLQueryItem(name: "profile", value: profile), URLQueryItem(name: "limit", value: String(limit)),
                         URLQueryItem(name: "offset", value: String(start.offset)), URLQueryItem(name: "min_messages", value: "1"),
                         URLQueryItem(name: "archived", value: "exclude"), URLQueryItem(name: "order", value: "recent")]
            let data = try await client.rest("GET", "/api/profiles/sessions", query: query, body: nil, timeout: 30)
            result = try JSONValue.parseFast(data)
        }
        try Task.checkCancellation()
        guard !client.isShutDown, client.account.id == account.id else { throw GatewayFailure.connectionChanged }
        return try page(result, profile: profile, primary: primary, engine: engine, start: start, mainKey: mainKey)
    }

    private static func windowTag(_ rows: [JSONValue]) -> String {
        let keys = rows.map { ($0["key"] ?? $0["sessionKey"] ?? $0["id"])?.string ?? "" }
        return tag("page\0" + keys.joined(separator: "\0"))
    }

    /// A gateway without offsets can still return a larger prefix. Keep the agent
    /// restriction on every compatibility request and page only over new rows.
    private static func prefixWindow(_ client: any GatewayClient, profile: String, offset: Int) async throws -> JSONValue {
        let count = offset + 200
        var params: [String: JSONValue] = ["agentId": .string(profile), "limit": .number(Double(count)), "includeDerivedTitles": true]
        try check(client, writing: false)
        let result: JSONValue
        do {
            result = try await client.openClawNativeRequest("sessions.list", params: .object(params), timeout: .seconds(25))
        } catch let error as RPCError where OpenClawGatewayClient.shouldRetryList(error) && !OpenClawErrors.isMissingScope(error) {
            try check(client, writing: false)
            params["includeDerivedTitles"] = nil
            result = try await client.openClawNativeRequest("sessions.list", params: .object(params), timeout: .seconds(25))
        }
        return try slicePrefix(result, offset: offset, requested: count)
    }

    static func slicePrefix(_ result: JSONValue, offset: Int, requested: Int) throws -> JSONValue {
        guard offset >= 0, requested > offset, let rows = result["sessions"]?.array ?? result.array else {
            throw SidebarPayload.DecodeError.notASidebar
        }
        var fields = result.object ?? [:]
        fields["sessions"] = .array(Array(rows.dropFirst(offset)))
        let paging = result["pagination"] ?? result
        let more = paging["hasMore"]?.bool ?? paging["has_more"]?.bool
            ?? paging["total"]?.int.map { rows.count < $0 } ?? (rows.count >= requested)
        fields["pagination"] = ["hasMore": .bool(more && rows.count > offset)]
        return .object(fields)
    }

    /// Call once from an explicit New Chat action after checking the app's readOnlyGateway flag.
    static func create(_ client: any GatewayClient, profile: String) async throws -> Item {
        let account = client.account
        try validate(profile, openClaw: account.isOpenClaw)
        try check(client, writing: true)
        let failure = BotWriteError(title: "", reason: "The gateway didn’t confirm a new chat for this bot.")
        let result: JSONValue
        let id: String
        if account.isOpenClaw {
            // The compatibility bridge can synthesize a key on an unsupported gateway. Require a real acknowledgement.
            let params = OpenClawGatewayClient.newSessionParams(profile: profile, params: [:], groupDefaults: nil)
            result = try await client.openClawNativeRequest("sessions.create", params: .object(params), timeout: .seconds(30))
            guard let key = result["key"]?.string ?? result["sessionKey"]?.string, key == params["key"]?.string,
                  key != client.openClawDefaultSessionKey else { throw failure }
            id = key
        } else {
            // SessionCreate.call consults the active account's folder. Send its folder-free parameters once.
            result = try await client.call("session.create", ["profile": .string(profile), "follow_profile_config": true,
                                                              "source": "desktop"], timeout: .seconds(30))
            let stored = result["stored_session_id"] ?? .null
            guard let key = (stored.isNull ? result["session_id"]?.string : stored.string),
                  validHermesID(key), key.lowercased() != "main", !key.hasPrefix("cron_") else { throw failure }
            id = key
        }
        try Task.checkCancellation()
        guard !client.isShutDown, client.account.id == account.id else { throw GatewayFailure.connectionChanged }
        let sources: Set<String> = account.isOpenClaw ? ["desktop", "ui", "webchat", "gateway"] : ["desktop", "gui"]
        let parts: [JSONValue?] = [result, result["info"], result["session"]]
        for case let part? in parts {
            guard belongs(part, to: profile), !excluded(part), part["ok"]?.bool != false,
                  !RosterText.truthy(part["error"]), !account.isOpenClaw || matchesKey(part, id) else { throw failure }
            if let source = part["source"], !source.isNull, !sources.contains(ChatSource.id(source.string)) { throw failure }
        }
        return Item(id: id, title: "New Chat")
    }

    private static func validate(_ profile: String, openClaw: Bool = false) throws {
        if openClaw {
            guard OpenClawTranslation.validAgentID(profile) else { throw MenusError("Choose a single bot.") }
            return
        }
        guard ShareRules.validProfile(profile), profile == RosterText.nonBlank(profile),
              ![".", "..", "all"].contains(profile.lowercased()) else { throw MenusError("Choose a single bot.") }
    }

    fileprivate static func check(_ client: any GatewayClient, writing: Bool) throws {
        try Task.checkCancellation()
        guard !client.isShutDown else { throw GatewayFailure.connectionChanged }
        guard client.capabilities.contains(.sessions) else { throw MenusError("This gateway doesn’t support sessions.") }
        guard client.account.isOpenClaw, let info = client.openClawHandshakeInfo else { return }
        let method = writing ? "sessions.create" : "sessions.list"
        guard info.supportsMethod(method) else { throw MenusError("This gateway doesn’t support that session request.") }
        guard info.hasScope(writing ? "operator.write" : "operator.read", method: method) else {
            throw MenusError(writing ? "You don’t have permission to create chats." : "You don’t have permission to list chats.")
        }
    }

    /// Parse a profile-scoped response without networking, preferences or a live session store.
    static func parse(_ result: JSONValue, profile: String, primary: String, engine: GatewayEngine = .hermes,
                      cursor: String? = nil) throws -> Page {
        let start = try position(cursor, profile: profile, primary: primary, engine: engine, account: "")
        return try page(result, profile: profile, primary: primary, engine: engine, start: start, mainKey: "main")
    }

    // Only offsets go on the wire. Fingerprints keep aliases across pages without carrying raw hidden IDs or titles.
    private nonisolated struct Cursor: Codable {
        let scope: String
        var offset = 0
        var seen: [String] = []
    }

    // The continuation needs all earlier fingerprints. Keep only the scoped offset
    // for later ownership reads, so retaining a long directory costs linear space.
    static func lookupCursor(_ cursor: String?) -> String? {
        guard let cursor, var position = try? JSONDecoder().decode(Cursor.self, from: Data(cursor.utf8)) else { return nil }
        position.seen = []
        guard let data = try? JSONEncoder().encode(position) else { return nil }
        return String(decoding: data, as: UTF8.self)
    }

    private static func tag(_ value: String) -> String {
        Data(SHA256.hash(data: Data(value.utf8)).prefix(12)).base64EncodedString()
    }

    private static func position(_ cursor: String?, profile: String, primary: String, engine: GatewayEngine, account: String) throws -> Cursor {
        try validate(profile, openClaw: engine == .openclaw)
        let scope = tag([account, engine.rawValue, profile, primary].joined(separator: "\0"))
        guard let cursor else { return Cursor(scope: scope) }
        guard let start = try? JSONDecoder().decode(Cursor.self, from: Data(cursor.utf8)),
              start.scope == scope, start.offset > 0, start.offset <= Int(Int32.max) else {
            throw MenusError("Refresh this bot’s chat list.")
        }
        return start
    }

    private static func page(_ result: JSONValue, profile: String, primary: String, engine: GatewayEngine,
                             start: Cursor, mainKey: String) throws -> Page {
        guard let raw = result["sessions"]?.array ?? result.array, belongs(result, to: profile),
              result["ok"]?.bool != false, !RosterText.truthy(result["failed"]), !RosterText.truthy(result["retry"]),
              !RosterText.truthy(result["error"]), result["errors"]?.array?.isEmpty != false,
              result["profiles_failed"]?.bool != true, !RosterText.truthy(result["profiles_failed"]?[profile]) else {
            throw SidebarPayload.DecodeError.notASidebar
        }
        let main = RosterText.trimmed(result["defaults"]?["mainKey"]) ?? RosterText.trimmed(result["mainKey"]) ?? mainKey
        var seen = Set(start.seen)
        seen.insert(tag(primary.trimmingCharacters(in: .whitespacesAndNewlines)))
        if engine == .openclaw { seen.insert(tag(OpenClawTranslation.canonicalSessionKey(agentId: profile, mainKey: primary))) }
        var groups = [Int: Entry]()
        var owner = [String: Int]()
        for (index, value) in raw.enumerated() {
            guard var entry = decode(value, profile: profile, engine: engine, mainKey: main) else { continue }
            // A hidden segment excludes its whole lineage, even if it follows a visible alias on this page.
            let overlaps = Set(entry.ids.compactMap { owner[$0] })
            let first = overlaps.min() ?? index
            for i in overlaps {
                guard let prior = groups.removeValue(forKey: i) else { continue }
                entry.ids.formUnion(prior.ids)
                if prior.item == nil { entry.item = nil }
                if i == first, entry.item != nil { entry.item = prior.item }
            }
            if !seen.isDisjoint(with: entry.ids) { entry.item = nil }
            groups[first] = entry
            for id in entry.ids { owner[id] = first }
        }
        let items = groups.keys.sorted().compactMap { groups[$0]?.item }
        let paging = result["pagination"] ?? result
        let explicit = paging["nextOffset"]?.int ?? paging["next_offset"]?.int
        let offset = explicit ?? (start.offset + raw.count)
        let hasMore = paging["hasMore"]?.bool ?? paging["has_more"]?.bool
        let truncated = result["profiles_truncated"]?[profile]?.bool == true
        let more = hasMore ?? paging["total"]?.int.map { offset < $0 } ?? (explicit != nil || truncated || raw.count >= limit)
        guard more, !raw.isEmpty, offset > start.offset, offset <= Int(Int32.max) else {
            return Page(items: items, next: nil)
        }
        // A legacy server can silently ignore the offset. Stop on a repeated window, even if every row was filtered.
        guard seen.insert(windowTag(raw)).inserted else { return Page(items: items, next: nil) }
        seen.formUnion(owner.keys)
        let next = Cursor(scope: start.scope, offset: offset, seen: seen.sorted())
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return Page(items: items, next: String(decoding: try encoder.encode(next), as: UTF8.self))
    }

    private nonisolated struct Entry {
        var ids: Set<String>
        var item: Item?
    }

    private static func decode(_ value: JSONValue, profile: String, engine: GatewayEngine, mainKey: String) -> Entry? {
        guard belongs(value, to: profile) else { return nil }
        var row: SidebarSessionRow
        let aliases: [String]
        var skip = excluded(value)
        var needsInput = false
        switch engine {
        case .hermes:
            guard let id = value["id"]?.string, validHermesID(id), let parsed = SidebarSessionRow(json: value) else { return nil }
            row = parsed
            let resolved = value["resolved_id"] ?? .null
            guard let tip = (resolved.isNull ? id : resolved.string), validHermesID(tip) else { return nil }
            row.id = tip
            // A fork's parent is a different chat. Only compaction lineage and resolved IDs are aliases.
            aliases = [id, tip] + [row.lineageRootId].compactMap { $0 } + (row.lineageIds ?? [])
            skip = skip || ChatSource.id(row.source) == "acp" || aliases.contains { $0 == "main" || $0.hasPrefix("cron_") }
        case .openclaw:
            guard let key = value["key"]?.string ?? value["sessionKey"]?.string, matchesKey(value, key),
                  key.hasPrefix("agent:\(profile):"), key.utf8.count <= 512, openClawKey.test(key),
                  let parsed = OpenClawWorkspaceParser.parseSessions(from: ["sessions": .array([value])],
                      defaultAgentId: profile, mainKey: mainKey).first else { return nil }
            row = SidebarSessionRow(id: key, profile: profile, title: parsed.displayTitle, preview: parsed.preview,
                                    source: value["source"]?.string ?? parsed.channelSource ?? "desktop",
                                    lastActive: parsed.updatedAt, pinned: parsed.isPinned, unread: parsed.unreadCount > 0)
            row.isActive = parsed.isRunning
            needsInput = parsed.attention != nil
            aliases = [key] + [RosterText.nonBlank(value["sessionId"]?.string)].compactMap { $0 }
            skip = skip || parsed.isMain || parsed.isSubagent || parsed.isCron || parsed.isArchived
        }
        row.source = ChatSource.id(row.source)
        let title = SessionRules.title(row)
        skip = skip || SessionRules.isBotChat(row) || SessionRules.isBackgroundRun(row)
            || row.source == ChatSource.scheduled || title.hasPrefix("Task: ") || title == "Main chat"
        let item = Item(id: row.id, title: title, preview: SessionRules.preview(row),
                        lastActive: row.recency > 0 ? Date(timeIntervalSince1970: row.recency) : nil,
                        pinned: row.pinned == true, unread: row.unread == true,
                        running: row.isActive == true, needsInput: needsInput)
        return Entry(ids: Set(aliases.map(tag)), item: skip ? nil : item)
    }

    private static func validHermesID(_ id: String) -> Bool {
        id == RosterText.nonBlank(id) && GatewayNews.sessionIdPattern.test(id)
    }

    private static func matchesKey(_ value: JSONValue, _ key: String) -> Bool {
        [value["key"], value["sessionKey"]].compactMap { $0 }.allSatisfy { $0.isNull || $0.string == key }
    }

    private static func belongs(_ value: JSONValue, to profile: String) -> Bool {
        ["profile", "profile_name", "agentId", "agent_id"].allSatisfy { field in
            guard let owner = value[field], !owner.isNull else { return true }
            return owner.string == profile
        }
    }

    private static func excluded(_ value: JSONValue) -> Bool {
        let flags = ["hidden", "isHidden", "is_hidden", "archived", "isArchived", "oc_main", "isMain", "isPrimary",
                     "isSubagent", "internal", "isInternal", "is_internal", "isCron", "isScheduled"]
        if flags.contains(where: { RosterText.truthy(value[$0]) }) { return true }
        for field in ["kind", "classification", "source", "visibility", "display_kind"] {
            let kind = ChatSource.id(value[field]?.string)
            if SessionRules.runSources.contains(kind) || ["main", "cron", "hidden", "internal", "scheduled", "automation"].contains(kind) {
                return true
            }
        }
        for field in ["title", "root_title"] {
            guard let title = RosterText.trimmed(value[field]) else { continue }
            if title == RosterRules.botChatTitle || title.lowercased() == "main chat" || GroupKeys.isPlumbingTitle(title)
                || title.hasPrefix("Task: ") { return true }
        }
        return ["archived", "hidden"].contains(ChatSource.id(value["status"]?.string))
    }
}
