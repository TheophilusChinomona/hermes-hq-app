import Foundation
import Testing
@testable import HermesHQNative

@Suite struct LinkedFaceTests {
    private func row(_ name: String, revision: Int = 3) throws -> RosterProfile {
        try #require(RosterProfile(json: [
            "name": .string(name), "ui_meta": ["dispatch-head": HeadRecord.defaultRecord(profile: name).stored],
            "ui_meta_revisions": ["dispatch-head": .number(Double(revision))],
            "avatar_fingerprint": "old"
        ]))
    }

    @Test func writesOnlyTheSelectedFaceAndRequiresANewerRevision() throws {
        let source = try row("ivy")
        let state = LinkedFaceState(source, overlay: nil)
        let request = state.metadata(profile: source.name, record: source.head)
        #expect(request["name"] == "ivy")
        #expect(request["ui_meta"]?["dispatch-head"] == source.head)
        #expect(request["ui_meta"]?.object?.count == 1)
        #expect(request["ui_meta_expected_revisions"]?["dispatch-head"]?.int == 3)
        #expect(state.metadata(profile: source.name, record: nil)["ui_meta"]?["dispatch-head"] == .null)
        let saved = try state.acceptedRevision(["applied": ["ui_meta": true, "ui_meta_revisions": ["dispatch-head": 7]]])
        #expect(saved == 7)
        let refused: [JSONValue] = [
            [:], ["applied": ["ui_meta": false]],
            ["applied": ["ui_meta": true, "ui_meta_conflicts": ["dispatch-head": ["actual": 5]]]],
            ["applied": ["ui_meta": true, "ui_meta_revisions": ["dispatch-head": 3]]]
        ]
        for reply in refused {
            #expect(throws: (any Error).self) { try state.acceptedRevision(reply) }
        }
    }

    @Test func dormantAccountReopensItsOwnDesignAndRespectsNewerServerFaces() throws {
        let ivy = try row("ivy")
        let otto = try row("otto")
        let saved = HeadRecord.defaultRecord(profile: "artist").stored
        var source = BotDeviceState()
        source.headOverlay = ["ivy": HeadOverlayEntry(head: saved, revision: 4)]
        let profiles = source.applyingFaces(to: [ivy, otto])
        #expect(profiles[0].head == saved)
        #expect(profiles[1] == otto)
        #expect(BotDeviceState().applyingFaces(to: [ivy]) == [ivy])
        let newer = try row("ivy", revision: 4)
        #expect(source.applyingFaces(to: [newer]) == [newer])
        let entry = source.headOverlay?["ivy"]
        let recovered = LinkedFaceState(ivy, overlay: entry)
        let caughtUp = LinkedFaceState(newer, overlay: entry)
        #expect(recovered.head.record == profiles[0].head)
        #expect(caughtUp.head.record == newer.head)
        source.headOverlay = ["ivy": HeadOverlayEntry(head: nil, revision: 5)]
        #expect(source.applyingFaces(to: [ivy])[0].head == nil)
        let reset = LinkedFaceState(ivy, overlay: source.headOverlay?["ivy"])
        #expect(!reset.head.saved)
    }

    @Test func photoAndMetadataChangesInvalidateAnOpenEditor() throws {
        let original = try row("maple")
        let opened = LinkedFaceState(original, overlay: nil)
        let newer = try row("maple", revision: 4)
        #expect(opened != LinkedFaceState(newer, overlay: nil))
        var changed = original
        changed.hasAvatar = true
        #expect(opened != LinkedFaceState(changed, overlay: nil))
        changed = original
        changed.raw = ["avatar_fingerprint": "new"]
        #expect(opened != LinkedFaceState(changed, overlay: nil))
    }

    @MainActor @Test func openClawAcceptsTheDrawingWhileIdentityStillShowsTheOldPicture() async throws {
        let client = FakeOpenClawNativeClient()
        client.on("agents.update") { _, _ in ["ok": true, "agentId": "main"] }
        client.on("agent.identity.get") { _, _ in ["agentId": "main", "avatar": "M"] }
        var draft = HeadRecord()
        draft.theme = "hq"
        draft.form = "round"
        draft.color = "pink"
        let face = draft.forSaving
        let image = try #require(EditHeadModel.mirrorPNG(face.head))
        let params: JSONValue = ["name": "main", "asset": "avatar"]
        let receipt = try await OpenClawBotPicture.set(
            ["name": "main", "asset": "avatar", "data": .string(image)], on: client, timeout: .seconds(2))
        let stale = try await OpenClawBotPicture.get(params, on: client, timeout: .seconds(2))
        #expect(stale["found"] == false)
        try LinkedFaceState.confirmOpenClawAvatar(receipt, image: image)
        let write: JSONValue = ["agentId": "main", "avatar": .string(image)]
        #expect(client.recordedCalls.filter { $0.method == "agents.update" }.map(\.params) == [write])

        let directory = BotsTest.tempDirectory()
        defer { try? FileManager.default.removeItem(at: directory) }
        let url = RosterDisk.url(directory, RosterDisk.botStateKind, client.account)
        var device = BotDeviceState()
        device.headOverlay = ["main": HeadOverlayEntry(head: face.stored, revision: 1)]
        RosterDisk.write(device, to: url, urgent: true)
        RosterDiskWriter.shared.flush()
        let stored = try #require(RosterDisk.read(BotDeviceState.self, from: url))
        let agents: JSONValue = ["defaultId": "main", "agents": [["id": "main", "identity": ["avatar": "M"]]]]
        let profiles = try RosterSnapshot.decode(OpenClawTranslation.profilesList(agentsPayload: agents)).profiles
        let reopened = try #require(stored.applyingFaces(to: profiles).first)
        #expect(HeadRecord.parse(reopened.head) == face)
        client.on("agent.identity.get") { _, _ in ["agentId": "main", "avatarUrl": .string(image)] }
        let current = try await OpenClawBotPicture.get(params, on: client, timeout: .seconds(2))
        #expect(current["data"]?.string == image)
    }

    @MainActor @Test func openClawRequiresTheRightAssetAndAcknowledgementForSaveAndReset() async throws {
        let client = FakeOpenClawNativeClient()
        let image = PhotoTest.mirror
        let request: JSONValue = ["name": "ivy", "asset": "avatar", "data": .string(image)]
        client.on("agents.update") { _, _ in ["ok": true, "agentId": "otto"] }
        await #expect(throws: RPCError.self) { try await OpenClawBotPicture.set(request, on: client, timeout: .seconds(2)) }
        client.on("agents.update") { _, _ in ["ok": true, "agentId": "ivy"] }
        client.on("agent.identity.get") { _, _ in ["agentId": "ivy", "name": "Ivy", "avatar": .string(image)] }
        let reset = try await OpenClawBotPicture.set(
            ["name": "ivy", "asset": "avatar", "clear": true], on: client, timeout: .seconds(2))
        try LinkedFaceState.confirmOpenClawAvatar(reset, image: nil)
        #expect(throws: (any Error).self) { try LinkedFaceState.confirmOpenClawAvatar(reset, image: image) }
        let bad: [JSONValue] = [
            ["ok": true], ["ok": false, "asset": "avatar", "size": 0],
            ["ok": true, "asset": "other", "size": 0], ["ok": true, "asset": "avatar", "size": 1]
        ]
        for reply in bad {
            #expect(throws: (any Error).self) { try LinkedFaceState.confirmOpenClawAvatar(reply, image: image) }
            #expect(throws: (any Error).self) { try LinkedFaceState.confirmOpenClawAvatar(reply, image: nil) }
        }
    }
}
