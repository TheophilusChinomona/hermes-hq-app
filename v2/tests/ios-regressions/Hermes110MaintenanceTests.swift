import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110MaintenanceTests")
@MainActor
struct Hermes110MaintenanceTests {
    private nonisolated static let receipt: JSONValue = [
        "ok": true, "destination": "nous", "view_url": "https://support.example.com/r/1", "upload_id": "ref_0142",
        "expires_at": "2026-02-01T10:00:00.000Z", "redacted": true,
    ]

    @Test func onlyThePrivateShareIsAskedFor() async throws {
        let client = PagesFakeClient { _ in Self.receipt }
        let share = DebugShare(client: client)
        #expect(client.log.isEmpty, "nothing is sent before the confirmation")
        share.send()
        #expect(await waitUntil { share.phase != .sending })
        let sent = try #require(client.log.first)
        #expect(sent.method == "POST" && sent.path == "/api/ops/debug-share")
        let body = try #require(sent.body)
        #expect(body == ["nous_consent": true, "lines": 200])
        #expect(body["consent"] == nil, "the older public paste is never agreed to")
        guard case .shared(let receipt) = share.phase else { Issue.record("not shared"); return }
        #expect(receipt.reference == "ref_0142" && receipt.expires != nil)
    }

    @Test func aRefusalIsSaidAndNeverTriedAgainAlone() async {
        let client = PagesFakeClient { _ in throw HTTPError(status: 502, body: #"{"detail":"Upload failed: no route"}"#) }
        let share = DebugShare(client: client)
        share.send()
        #expect(await waitUntil { share.phase == .failed("Upload failed: no route") })
        #expect(client.log.count == 1)
        #expect(DebugShareWire.failure(HTTPError(status: 404, body: nil)) == MoreWire.olderHermes)
        #expect(DebugShareWire.failure(HTTPError(status: 400, body: nil)).contains("Update Hermes"))
    }

    @Test func anAnswerWithoutAPrivateReferenceIsNotASuccess() {
        #expect(DebugShareReceipt(json: ["ok": true, "destination": "paste", "upload_id": "x"]) == nil)
        #expect(DebugShareReceipt(json: ["ok": true, "destination": "nous"]) == nil)
        #expect(DebugShareReceipt(json: ["ok": true, "destination": "nous", "upload_id": "x"])?.expires == nil)
    }

    @Test func olderGatewaysDoNotOfferIt() {
        #expect(DebugShareWire.offered(version: "1.1.0") && DebugShareWire.offered(version: "v1.0.8"))
        #expect(!DebugShareWire.offered(version: "1.0.2") && !DebugShareWire.offered(version: nil))
    }

    @Test func theMainChannelIsCalledEveryCommit() {
        #expect(HermesUpdateChannel.main.title == "Every commit" && HermesUpdateChannel.main.rawValue == "main")
    }

    @Test func aCommentNamesNobodyAndThePersonIsYou() async throws {
        let client = PagesFakeClient { _ in ["ok": true] }
        try await KanbanAPI(client: client).comment("t_1", body: "Looks right.", board: "default")
        let sent = try #require(client.log.first?.body)
        #expect(sent == ["body": "Looks right."])
        #expect(KanbanModel.isYou("dashboard") && KanbanModel.isYou("user") && KanbanModel.isYou("desktop") && !KanbanModel.isYou("Juno"))
        let line = KanbanModel.activityLine(kind: "commented", payload: ["author": "dashboard"], line: ("", nil)) { $0 }
        #expect(line.label == "Comment from you")
    }
}
