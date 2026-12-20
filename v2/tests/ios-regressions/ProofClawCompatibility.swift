import Foundation
import Testing
@testable import HermesHQNative

@Suite(.serialized) @MainActor
struct ProofClawCompatibilityTests {
    @Test func chatButtonsRespectWithdrawnAndDenyOnlyChoices() {
        var card = ApprovalCardRow(id: "request", stackExpired: false, command: "echo demo", description: "",
                                   showsDescription: false, position: 1, total: 1, allowSession: false,
                                   allowAlways: false, expired: false, answering: nil, leaving: false,
                                   clockKey: "sample", firstSeen: Date())
        #expect(PromptLayout.buttons(card) == [.reject, .run])
        card.offeredChoices = ["deny"]
        #expect(PromptLayout.buttons(card) == [.reject])
        card.offeredChoices = []
        #expect(PromptLayout.buttons(card).isEmpty)
    }

    @Test func omittedAndRevokedScopesAreDifferent() {
        let legacy = OpenClawHandshakeInfo.parse(from: ["server": ["version": "2026.10.2"]])
        #expect(legacy.hasScope("operator.write"))
        let entries: JSONValue = [
            ["role": "node", "deviceToken": "node-only", "scopes": ["operator.admin"]],
            ["role": "operator", "deviceToken": "operator-only", "scopes": ["operator.read"]],
        ]
        let hello: JSONValue = ["auth": ["deviceTokens": entries]]
        #expect(OpenClawFrame.extractDeviceToken(from: hello) == "operator-only")
        #expect(OpenClawHandshakeInfo.parse(from: hello).grantedScopes == ["operator.read"])
        for scopes: JSONValue in [[], .null, ["operator.admin", false]] {
            let current = OpenClawHandshakeInfo.parse(from: ["auth": ["scopes": scopes, "deviceTokens": entries]])
            #expect(current.isPopulated)
            #expect(!current.hasScope("operator.read"))
            #expect(!current.hasScope("operator.approvals"))
            #expect(!current.hasScope("operator.admin"))
        }
    }

    @Test func projectSearchRechecksLiveWriteAccess() async {
        let client = FakeOpenClawNativeClient()
        let model = OpenClawSystemsWorktreesModel(client: client, account: client.account)
        client.on("projects.searchRemote") { _, _ in ["projects": [["gitUrl": "https://example.org/demo.git"]]] }
        model.remoteSearchQuery = "demo"
        for version in ["2026.11.33", "2026.12.16"] {
            for scope in ["operator.write", "operator.read", "operator.sessions.write"] {
                client.updateHandshake(.parse(from: [
                    "server": ["version": .string(version)], "features": ["methods": ["projects.searchRemote"]],
                    "auth": ["scopes": [.string(scope)]],
                ]))
                await model.searchRemoteProjects()
                #expect(model.remoteSearchResults.count == (scope == "operator.write" ? 1 : 0))
            }
        }
        #expect(client.recordedCalls.filter { $0.method == "projects.searchRemote" }.count == 2)
    }

    @Test func nestedDecisionsApplyToChatAndPendingCards() async throws {
        let untyped: JSONValue = ["id": "tool", "request": ["presentation": ["scope": ["kind": "participant-session-grant"]]]]
        #expect(OpenClawTranslation.pendingApprovalRow(from: untyped, defaultKind: "plugin") == nil)
        let grant: JSONValue = ["id": "tool", "request": [
            "allowedDecisions": ["allow-once", "allow-always", "deny"],
            "presentation": ["kind": "plugin", "scope": ["kind": "participant-session-grant"]],
        ]]
        let row = try #require(OpenClawTranslation.pendingApprovalRow(from: grant, defaultKind: "plugin"))
        // Replayed chat rows cannot authorize a write. The refreshed settings list retains deny only.
        #expect(row.row["choices"]?.array?.isEmpty == true)
        #expect(OpenClawTranslation.approvalDecisions(grant, kind: "plugin") == ["deny"])
        #expect(OpenClawTranslation.approvalDecisions(["allowedDecisions": []], kind: "exec").isEmpty)
        #expect(OpenClawTranslation.approvalDecisions(["id": "old"], kind: "exec") == ["allow-once", "deny"])
        #expect(OpenClawTranslation.approvalDecisions([
            "allowedDecisions": ["allow-once", "allow-always", "deny"], "presentation": ["allowedDecisions": ["deny"]],
        ], kind: "exec") == ["deny"])
        let client = FakeOpenClawNativeClient(handshake: .parse(from: [
            "auth": ["scopes": ["operator.approvals"]], "features": ["methods": ["plugin.approval.list", "approval.resolve"]],
        ]))
        client.on("plugin.approval.list") { _, _ in ["items": [grant]] }
        let model = OpenClawExecApprovalsModel(client: client, account: client.account)
        await model.loadPending()
        let item = try #require(model.pendingItems.first)
        #expect(item.allowedDecisions == ["deny"])
        await model.resolvePending(item, decision: "allow-once")
        client.updateHandshake(.parse(from: ["auth": ["scopes": []]]))
        await model.resolvePending(item, decision: "deny")
        #expect(!client.recordedCalls.contains { $0.method == "approval.resolve" })
    }

    @Test func invalidDurationExpiredAndReplacedApprovalsNeverReachTheGateway() async throws {
        let client = FakeOpenClawNativeClient()
        client.on("exec.approval.list") { _, _ in ["items": [
            ["id": "sample", "allowedDecisions": ["allow-once", "allow-always", "deny"]],
            ["id": "old", "expiresAtMs": 1],
        ]] }
        let model = OpenClawExecApprovalsModel(client: client, account: client.account)
        await model.loadPending()
        let current = try #require(model.pendingItems.first { $0.id == "sample" })
        let old = try #require(model.pendingItems.first { $0.id == "old" })
        model.grantExpiryDays["sample"] = "0"
        await model.resolvePending(current, decision: "allow-always")
        await model.resolvePending(old, decision: "allow-once")
        client.on("exec.approval.list") { _, _ in ["items": []] }
        await model.loadPending()
        await model.resolvePending(current, decision: "allow-once")
        #expect(!client.recordedCalls.contains { $0.method == "approval.resolve" })
    }

    @Test func groupStopWarnsOnlyForAnExplicitTemporaryHold() async {
        for modern in [false, true] {
            let client = BotsFakeGatewayClient()
            client.on("session.resume") { _ in
                modern ? ["session_id": "live", "queue_held": false] : ["session_id": "live"]
            }
            client.on("session.interrupt") { params in
                #expect(params["hold_queue"]?.bool == (modern ? true : nil))
                return modern ? ["status": "interrupted", "hold_stored": false] : ["status": "interrupted"]
            }
            var warned = false
            let confirmed = await GroupInterrupt.interrupt(client: client, profile: "ivy", storedId: "saved") { warned = true }
            #expect(confirmed)
            #expect(warned == modern)
        }
    }
}
