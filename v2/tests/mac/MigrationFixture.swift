// Build with the same Swift stores as the Mac app. Only writes synthetic
// accounts into a fresh temporary directory in the disposable tour sandbox.
#if DEBUG && targetEnvironment(macCatalyst)
@MainActor
enum MigrationFixture {
    static func write() throws {
        let manager = FileManager.default
        let base = manager.temporaryDirectory.appending(path: UUID().uuidString, directoryHint: .isDirectory)
        try manager.createDirectory(at: base, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: base) }
        let account = "https://studio.example.invalid:10000|nous:42"
        let key = RosterDisk.accountKey(id: account)
        let profile = "jasper", session = "sample-Québec"
        let when = Date(timeIntervalSince1970: 1_750_000_000)
        let lists = base.appending(path: "lists", directoryHint: .isDirectory)
        try manager.createDirectory(at: lists, withIntermediateDirectories: true)
        let state = BotDeviceState(pinOrder: ["atlas", profile, "past"], rowOrder: [profile, "atlas"])
        RosterDisk.write(state, to: lists.appending(path: "botstate-" + key + ".json"))
        let sessions = SessionsCacheFile(at: when.timeIntervalSince1970 * 1000, recents: [
            SidebarSessionRow(id: session, profile: profile, title: "Samples & drawings"),
            SidebarSessionRow(id: "uncached", profile: profile, title: "Not stored"),
        ], cron: [], messaging: [])
        RosterDisk.write(sessions, to: lists.appending(path: "sessions-" + key + ".json"))
        RosterDiskWriter.shared.flush()

        let cache = TranscriptCache(root: base.appending(path: "transcripts", directoryHint: .isDirectory))
        let rows = [
            ChatMessage(id: "user", role: .user, parts: [.text("Please show the samples.")], timestamp: when, rowId: 1),
            ChatMessage(id: "answer", role: .assistant,
                        parts: [.reasoning("UNEXPORTED-THOUGHT"), .text("Walnut, oak and maple.")],
                        timestamp: when.addingTimeInterval(1), rowId: 2,
                        latestTimestamp: when.addingTimeInterval(2)),
            ChatMessage(id: "system", role: .system, parts: [.text("UNEXPORTED-SYSTEM")], timestamp: when, rowId: 3),
        ]
        let attachment = MessageAttachment(kind: .file, source: .gateway(path: "/UNEXPORTED-PATH/file.txt"), name: "file.txt")
        let meta = MessageMeta(attachments: [attachment])
        cache.save(rows, meta: ["answer": meta], account: account, profile: profile, storedId: session, savedAt: when)
        cache.save(rows, meta: [:], account: account, profile: "past", storedId: "past", savedAt: when)
        cache.save(rows, meta: [:], account: account + "-other", profile: profile, storedId: "foreign", savedAt: when)
        cache.flush()

        let staging = AttachmentStaging(accountId: account, base: base)
        let drafts = DraftStore(accountId: account, base: base)
        var files: [DraftAttachment] = []
        for index in 1...AttachmentStaging.maxPerMessage {
            let id = UUID().uuidString
            let name = "Oak \(index).txt"
            let content = Data("Swatch \(index)".utf8)
            try content.write(to: staging.makeFolder(id).appending(path: name), options: .atomic)
            files.append(DraftAttachment(id: id, kind: .file, name: name, localFile: id + "/" + name,
                byteSize: Int64(content.count), typeIdentifier: "public.plain-text", upload: .waiting))
        }
        let scope = account + "|" + profile + "|" + session
        let draft = StoredDraft(text: "Unsent samples", attachments: files, updatedAt: when.timeIntervalSince1970, profile: profile)
        drafts.save([scope: draft])
        drafts.flush()
        guard drafts.load(exists: { _ in true })[scope]?.attachments.count == files.count else { exit(41) }

        var packet: [String: String] = [:]
        guard let entries = manager.enumerator(at: base, includingPropertiesForKeys: [.isRegularFileKey]) else { exit(42) }
        for case let file as URL in entries {
            guard try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { continue }
            guard file.path.hasPrefix(base.path + "/") else { exit(43) }
            let relative = String(file.path.dropFirst(base.path.count + 1))
            guard relative.hasSuffix(".hqt") || !relative.hasPrefix("transcripts/") else { continue }
            packet[relative] = try Data(contentsOf: file).base64EncodedString()
        }
        let data = try JSONEncoder().encode(packet)
        print("HQ-CACHE " + data.base64EncodedString())
        fflush(stdout)
    }
}
#endif
