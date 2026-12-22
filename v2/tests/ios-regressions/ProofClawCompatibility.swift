import CryptoKit
import Foundation
import Network
import Synchronization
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
        #expect(!client.recordedCalls.contains { $0.method == "approval.resolve" })
    }

    @Test func readOnlyApprovalAndSessionPreconditions() throws {
        var card = ApprovalCardRow(id: "request", stackExpired: false, command: "echo demo", description: "",
                                   showsDescription: false, position: 1, total: 1, allowSession: false,
                                   allowAlways: false, expired: false, answering: nil, leaving: false,
                                   clockKey: "sample", firstSeen: Date())
        card.respondInOpenClaw = true
        card.offeredChoices = []
        #expect(PromptLayout.approvalTitle(card) == "Respond in OpenClaw")
        #expect(PromptLayout.buttons(card) == [.openClaw])
        let version = OpenClawSessionVersion(["sessionId": "one", "lifecycleRevision": "r7", "markedUnreadAt": 123])
        let read = version.applying(to: ["unread": false])
        #expect(read["expectedSessionId"] == "one")
        #expect(read["expectedLifecycleRevision"] == "r7")
        #expect(read["expectedMarkedUnreadAt"] == 123)
        #expect(version.applying(to: ["unread": true])["expectedMarkedUnreadAt"] == nil)
        #expect(OpenClawSessionVersion([:]).applying(to: ["unread": false])["expectedMarkedUnreadAt"] == .null)
        #expect(throws: RPCError.self) { try OpenClawSessionVersion.check(["applied": false], key: "one") }
        #expect(throws: RPCError.self) { try OpenClawSessionVersion.check(["key": "another"], key: "one") }
    }

    @Test func staleReadShowsAnErrorAndKeepsTheReviewedRow() async throws {
        let client = FakeOpenClawNativeClient()
        client.on("agents.list") { _, _ in ["defaultId": "main", "agents": [["id": "main"]]] }
        client.on("sessions.list") { _, _ in
            ["sessions": [["key": "agent:main:proof", "sessionId": "one", "lifecycleRevision": "r7",
                           "markedUnreadAt": 123, "unread": true]]]
        }
        client.on("sessions.patch") { params, _ in
            #expect(params["expectedSessionId"] == "one")
            #expect(params["expectedLifecycleRevision"] == "r7")
            #expect(params["expectedMarkedUnreadAt"] == 123)
            return ["ok": true, "applied": false]
        }
        let model = OpenClawWorkspaceStore(client: client, account: client.account)
        await model.refresh()
        let row = try #require(model.allSessions.first)
        await model.markRead(row.key, unread: false)
        #expect(model.errorMessage != nil)
        #expect(model.allSessions.first?.unreadCount == 1)
        #expect(client.recordedCalls.filter { $0.method == "sessions.patch" }.count == 1)
    }

    @Test func certificateMatchesOnlyTheReviewedLeaf() throws {
        let pin = try #require(OpenClawCertificate.normalize("sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"))
        #expect(OpenClawCertificate.matches(Data("abc".utf8), pin: pin))
        #expect(!OpenClawCertificate.matches(Data("changed".utf8), pin: pin))
        #expect(OpenClawCertificate.normalize("ab:cd") == nil)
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

    @Test func connectParamsUsesDeviceTokenOnlyAndClearsSharedSecretsAfterHandoff() async throws {
        let key = OpenClawDeviceIdentity.generatePrivateKey()
        let identity = try OpenClawDeviceIdentity(privateKeyData: key)
        let mixed = OpenClawCredentials(
            token: "stale-shared-token",
            bootstrapToken: nil,
            password: "stale-shared-password",
            deviceToken: "dt-scoped-only",
            devicePrivateKey: key,
            clientId: "openclaw-ios"
        )
        let params = try OpenClawFrame.connectParams(
            credentials: mixed,
            nonce: "nonce-handoff",
            challengeTs: 1_774_000_000_000,
            appVersion: "2.0.0",
            platform: "ios",
            deviceFamily: "iPhone"
        )
        #expect(params["auth"]?["deviceToken"]?.string == "dt-scoped-only")
        #expect(params["auth"]?["token"] == nil)
        #expect(params["auth"]?["password"] == nil)
        #expect(params["auth"]?["bootstrapToken"] == nil)

        let expectedPayload = identity.buildAuthPayloadV3(
            clientId: "openclaw-ios",
            clientMode: "ui",
            role: "operator",
            scopes: OpenClawFrame.defaultScopes,
            signedAtMs: 1_774_000_000_000,
            token: "dt-scoped-only",
            nonce: "nonce-handoff",
            platform: "ios",
            deviceFamily: "iPhone"
        )
        let sigB64 = try #require(params["device"]?["signature"]?.string)
        var padded = sigB64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while padded.count % 4 != 0 { padded.append("=") }
        let sigData = try #require(Data(base64Encoded: padded))
        let pub = try Curve25519.Signing.PublicKey(rawRepresentation: identity.publicKeyData)
        #expect(pub.isValidSignature(sigData, for: Data(expectedPayload.utf8)))

        let server = try ProofClawLoopbackServer(issuedDeviceToken: "dt-handed-off")
        defer { server.stop() }
        let vault = Fixtures.testVault("proof-claw-handoff-\(UUID().uuidString)")
        defer { vault.removeAll() }
        let stored = StoredAccount(
            url: "http://127.0.0.1:\(server.port)",
            username: StoredAccount.openClawUsername,
            label: "Demo",
            engine: .openclaw,
            openclaw: OpenClawCredentials(
                token: "initial-shared-secret",
                password: nil,
                deviceToken: nil,
                devicePrivateKey: key,
                clientId: "openclaw-ios"
            )
        )
        try vault.save(stored)
        let timing = OpenClawConnection.Timing(
            handshakeTimeout: .seconds(5),
            pingInterval: .seconds(60),
            maxReconnectSeconds: 1,
            baseReconnectSeconds: 0.1,
            backgroundGrace: 60
        )
        let client = OpenClawGatewayClient(stored: stored, vault: vault, timing: timing)
        defer { client.shutdown() }
        for _ in 0..<80 where client.connectionState != .ready {
            try? await Task.sleep(for: .milliseconds(50))
        }
        #expect(client.connectionState == .ready)
        for _ in 0..<40 where (try? vault.load())?.accounts.first(where: { $0.key == stored.key })?.openclaw?.deviceToken != "dt-handed-off" {
            try? await Task.sleep(for: .milliseconds(50))
        }
        let persisted = try #require(vault.load()?.accounts.first(where: { $0.key == stored.key })?.openclaw)
        #expect(persisted.deviceToken == "dt-handed-off")
        #expect(persisted.token == nil)
        #expect(persisted.password == nil)
        #expect(persisted.bootstrapToken == nil)
        server.dropAllClients()
        for _ in 0..<80 where server.seenConnectAuths.count < 2 {
            try? await Task.sleep(for: .milliseconds(50))
        }
        #expect(server.seenConnectAuths.count >= 2)
        #expect(server.seenConnectAuths[0]["token"]?.string == "initial-shared-secret")
        #expect(server.seenConnectAuths[1]["deviceToken"]?.string == "dt-handed-off")
        #expect(server.seenConnectAuths[1]["token"] == nil)
        #expect(server.seenConnectAuths[1]["password"] == nil)
    }

    @Test func silentTurnActivityIsHiddenWhileRestoredRowsAndOffsetsSurvive() throws {
        let payload: JSONValue = [
            "messages": [
                ["role": "user", "content": "Silent check", "__openclaw": ["seq": 1, "silentTurnActivity": true]],
                ["role": "assistant", "content": [["type": "toolCall", "id": "t1", "name": "poll"]],
                 "__openclaw": ["seq": 2, "silentTurnActivity": true]],
                ["role": "toolResult", "toolCallId": "t1", "content": "Nothing new",
                 "__openclaw": ["seq": 3, "silentTurnActivity": true]],
                ["role": "user", "content": "Hello", "__openclaw": ["seq": 4]],
                ["role": "assistant", "content": "Hi there.", "__openclaw": ["seq": 5, "silentTurnActivity": false]],
            ],
            "totalMessages": 9,
            "nextOffset": 5,
            "hasMore": true,
        ]
        let page = OpenClawTranslation.historyPage(
            sessionKey: "agent:otto:main",
            profile: "otto",
            payload: payload,
            requestedLimit: 24,
            requestedOffset: 0
        )
        let messages = try #require(page["messages"]?.array)
        #expect(messages.count == 2)
        #expect(messages.map { $0["content"]?.string } == ["Hello", "Hi there."])
        #expect(page["pagination"]?["next_offset"]?.int == 5)
        #expect(OpenClawTranslation.replyText(["content": "Hidden", "__openclaw": ["silentTurnActivity": true]]) == "")
        #expect(OpenClawTranslation.replyText(["content": "Shown", "__openclaw": ["silentTurnActivity": false]]) == "Shown")
    }

    @Test func sessionSettingsThinkingLevelTracksModelCapabilitiesAndSupportsPersistent() async throws {
        #expect(!OpenClawSessionOption.thinkingLevel.choices.contains { $0.value == "adaptive" })

        let catalog = OpenClawTranslation.modelOptionsPayload(from: [
            "models": [
                ["id": "openai/gpt-6.3-astra", "provider": "openai", "reasoning": true,
                 "thinkingLevels": [["id": "off"], ["id": "high"], ["id": "persistent"]]],
                ["id": "google/gemini-2.5-pro", "provider": "google", "reasoning": true,
                 "thinkingLevels": ["off", "adaptive"]],
            ]
        ])
        let options = ModelOptions(json: catalog)
        let openaiCaps = options.providers.first { $0.slug == "openai" }?.capabilities["gpt-6.3-astra"]
        let googleCaps = options.providers.first { $0.slug == "google" }?.capabilities["gemini-2.5-pro"]
        #expect(openaiCaps?.supportedReasoningEfforts == ["none", "high", "persistent"])
        #expect(googleCaps?.supportedReasoningEfforts == ["none", "adaptive"])

        let client = FakeOpenClawNativeClient()
        client.on("sessions.list") { _, _ in
            ["sessions": [
                ["key": "agent:otto:astra", "sessionId": "s1", "model": "openai/gpt-6.3-astra"],
                ["key": "agent:otto:legacy", "sessionId": "s2", "thinkingLevel": "adaptive"],
            ]]
        }
        client.on("models.list") { _, _ in
            ["models": [
                ["id": "openai/gpt-6.3-astra", "provider": "openai", "thinkingLevels": ["off", "high", "persistent"]],
            ]]
        }
        client.on("sessions.patch") { _, _ in ["ok": true] }
        let directory = OpenClawSessionDirectory(client: client)
        await directory.load()
        let astra = try #require(directory.rows.first { $0.id == "agent:otto:astra" })
        let legacy = try #require(directory.rows.first { $0.id == "agent:otto:legacy" })
        let astraValues = directory.choices(for: .thinkingLevel, session: astra).map(\.value)
        #expect(astraValues == [.null, "off", "high", "persistent"])
        #expect(!astraValues.contains("adaptive"))
        // Stored value on legacy session stays preserved even without advertised adaptive.
        #expect(directory.choices(for: .thinkingLevel, session: legacy).contains { $0.value == "adaptive" })
        await directory.set(.thinkingLevel, to: "adaptive", for: astra)
        #expect(client.recordedCalls.filter { $0.method == "sessions.patch" }.isEmpty)
        await directory.set(.thinkingLevel, to: "persistent", for: astra)
        let patch = try #require(client.recordedCalls.first { $0.method == "sessions.patch" })
        #expect(patch.params["thinkingLevel"] == "persistent")
    }

    @Test func unavailableStartupSidecarsPreservesRetryMetadataAndClearMessage() throws {
        let raw = #"{"type":"res","id":"r1","ok":false,"error":{"code":"UNAVAILABLE","message":"internal plugin name","retryable":true,"retryAfterMs":1200,"details":{"reason":"startup-sidecars","method":"demo.list"}}}"#
        guard case .response(_, let ok, _, let err?) = OpenClawFrame.decode(raw) else {
            Issue.record("expected error response frame"); return
        }
        #expect(!ok)
        #expect(err.isUnavailable)
        #expect(err.isStartupSidecars)
        #expect(err.retryable)
        #expect(err.retryAfterMs == 1200)
        if case .gatewayError(let text?) = err.toGatewayFailure() {
            #expect(text.contains("starting its plugins"))
            #expect(!text.contains("internal plugin name"))
        } else {
            Issue.record("expected non-fatal gatewayError for startup-sidecars")
        }
        let rpc = err.toRPCError()
        #expect(OpenClawErrors.isUnavailable(rpc))
        #expect(OpenClawErrors.isStartupSidecars(rpc))
        #expect(OpenClawErrors.isRetryable(rpc))
        #expect(OpenClawErrors.retryAfterMs(for: rpc) == 1200)
        #expect(OpenClawErrors.message(for: rpc).contains("starting its plugins"))
    }

    @Test func chatAbortNoActiveRunRefreshesHistoryAndClearsStaleRunWithoutResending() async throws {
        #expect(OpenClawChatRuns.abortIndicatesNoActiveRun(["aborted": false]))
        #expect(OpenClawChatRuns.abortIndicatesNoActiveRun(["ok": true, "status": "no-active-run"]))
        #expect(OpenClawChatRuns.abortIndicatesNoActiveRun(["ok": true, "abortedRunId": .null]))
        #expect(!OpenClawChatRuns.abortIndicatesNoActiveRun(["ok": true, "aborted": true, "abortedRunId": "run-1"]))

        let server = try ProofClawLoopbackServer(issuedDeviceToken: nil)
        defer { server.stop() }
        let vault = Fixtures.testVault("proof-claw-abort-\(UUID().uuidString)")
        defer { vault.removeAll() }
        let key = OpenClawDeviceIdentity.generatePrivateKey()
        let stored = StoredAccount(
            url: "http://127.0.0.1:\(server.port)",
            username: StoredAccount.openClawUsername,
            label: "Demo",
            engine: .openclaw,
            openclaw: OpenClawCredentials(
                deviceToken: "dt-abort-test",
                devicePrivateKey: key,
                clientId: "openclaw-ios"
            )
        )
        try vault.save(stored)
        let client = OpenClawGatewayClient(stored: stored, vault: vault)
        defer { client.shutdown() }
        for _ in 0..<80 where client.connectionState != .ready {
            try? await Task.sleep(for: .milliseconds(50))
        }
        #expect(client.connectionState == .ready)

        let sessionKey = "agent:otto:main"
        let infoEvents = Locked<[JSONValue]>([])
        let listener = Task {
            for await ev in client.events(matching: ["session.info"]) where ev.sessionId == sessionKey {
                infoEvents.mutate { $0.append(ev.payload) }
            }
        }
        defer { listener.cancel() }

        _ = try await client.call("prompt.submit", ["session_id": .string(sessionKey), "text": "Hello"], timeout: .seconds(5))
        let res = try await client.call("session.interrupt", ["session_id": .string(sessionKey)], timeout: .seconds(5))
        #expect(res["interrupted"]?.bool == false)
        #expect(res["status"]?.string == "no_active_run")
        for _ in 0..<40 where infoEvents.value.isEmpty {
            try? await Task.sleep(for: .milliseconds(25))
        }
        #expect(infoEvents.value.first?["running"]?.bool == false)
        let methods = server.seenMethods
        #expect(methods.contains("chat.abort"))
        #expect(methods.contains("chat.history"))
        #expect(methods.filter { $0 == "chat.send" }.count == 1)
    }
}

private nonisolated final class ProofClawLoopbackServer: @unchecked Sendable {
    var port: UInt16 = 0
    private let issuedDeviceToken: String?
    private let listener: NWListener
    private let queue = DispatchQueue(label: "proof.claw.compat.loopback")
    private let methodsLock = Mutex<[String]>([])
    private let authsLock = Mutex<[JSONValue]>([])
    private var connections: [NWConnection] = []

    var seenMethods: [String] { methodsLock.withLock { $0 } }
    var seenConnectAuths: [JSONValue] { authsLock.withLock { $0 } }

    init(issuedDeviceToken: String?) throws {
        self.issuedDeviceToken = issuedDeviceToken
        listener = try NWListener(using: .tcp, on: .any)
        let sem = DispatchSemaphore(value: 0)
        let bound = Locked<UInt16>(0)
        listener.stateUpdateHandler = { [weak listener] state in
            if case .ready = state {
                bound.set(listener?.port?.rawValue ?? 0)
                sem.signal()
            }
        }
        listener.newConnectionHandler = { [weak self] conn in self?.handle(conn) }
        listener.start(queue: queue)
        _ = sem.wait(timeout: .now() + 5)
        port = bound.value
        if port == 0 { throw GatewayFailure.offline }
    }

    func dropAllClients() {
        queue.sync {
            connections.forEach { $0.cancel() }
            connections.removeAll()
        }
    }

    func stop() {
        listener.cancel()
        dropAllClients()
    }

    private func handle(_ conn: NWConnection) {
        connections.append(conn)
        conn.start(queue: queue)
        receiveHTTP(conn, buffer: Data())
    }

    private func receiveHTTP(_ conn: NWConnection, buffer: Data) {
        conn.receive(minimumIncompleteLength: 1, maximumLength: 8192) { [weak self] data, _, isComplete, error in
            guard let self, let data, error == nil else { conn.cancel(); return }
            var buf = buffer + data
            guard let range = buf.range(of: Data("\r\n\r\n".utf8)) else {
                if !isComplete { self.receiveHTTP(conn, buffer: buf) }
                return
            }
            let head = String(decoding: buf[..<range.lowerBound], as: UTF8.self)
            var wsKey = ""
            for line in head.split(separator: "\r\n") where line.lowercased().hasPrefix("sec-websocket-key:") {
                wsKey = line.split(separator: ":", maxSplits: 1)[1].trimmingCharacters(in: .whitespaces)
            }
            let accept = Data(Insecure.SHA1.hash(data: Data((wsKey + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
            let resp = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
            conn.send(content: Data(resp.utf8), completion: .contentProcessed { _ in
                self.sendWS(conn, text: #"{"type":"event","event":"connect.challenge","payload":{"nonce":"n-compat","ts":1770000000000}}"#)
                buf.removeSubrange(..<range.upperBound)
                self.receiveWS(conn, buffer: buf)
            })
        }
    }

    private func receiveWS(_ conn: NWConnection, buffer: Data) {
        var buf = buffer
        while let (opcode, payload, consumed) = decodeFrame(buf) {
            buf.removeFirst(consumed)
            if opcode == 0x8 { conn.cancel(); return }
            if opcode == 0x1, let root = try? JSONValue.parseFast(payload), root["type"]?.string == "req" {
                let id = root["id"]?.string ?? ""
                let method = root["method"]?.string ?? ""
                methodsLock.withLock { $0.append(method) }
                let params = root["params"] ?? .object([:])
                switch method {
                case "connect":
                    authsLock.withLock { $0.append(params["auth"] ?? .object([:])) }
                    var auth: [String: JSONValue] = ["role": "operator", "scopes": ["operator.read", "operator.write"]]
                    if let dt = issuedDeviceToken { auth["deviceToken"] = .string(dt) }
                    let res: JSONValue = [
                        "type": "res", "id": .string(id), "ok": true,
                        "payload": [
                            "type": "hello-ok", "protocol": 4,
                            "server": ["version": "2026.12.17", "connId": .string("compat-\(UUID().uuidString.prefix(6))")],
                            "features": ["methods": ["chat.send", "chat.abort", "chat.history"], "events": []],
                            "auth": .object(auth),
                        ],
                    ]
                    if let bytes = try? res.encoded() { sendWS(conn, text: String(decoding: bytes, as: UTF8.self)) }
                case "chat.send":
                    sendWS(conn, text: #"{"type":"res","id":"\#(id)","ok":true,"payload":{"runId":"run-1","status":"started"}}"#)
                case "chat.abort":
                    sendWS(conn, text: #"{"type":"res","id":"\#(id)","ok":true,"payload":{"ok":true,"status":"no-active-run","abortedRunId":null}}"#)
                case "chat.history":
                    sendWS(conn, text: #"{"type":"res","id":"\#(id)","ok":true,"payload":{"sessionKey":"agent:otto:main","sessionInfo":{"hasActiveRun":false},"messages":[]}}"#)
                default:
                    sendWS(conn, text: #"{"type":"res","id":"\#(id)","ok":true,"payload":{}}"#)
                }
            }
        }
        conn.receive(minimumIncompleteLength: 1, maximumLength: 16384) { [weak self] data, _, isComplete, error in
            guard let self, let data, error == nil, !isComplete else { conn.cancel(); return }
            self.receiveWS(conn, buffer: buf + data)
        }
    }

    private func decodeFrame(_ data: Data) -> (UInt8, Data, Int)? {
        guard data.count >= 2 else { return nil }
        let b0 = data[data.startIndex]
        let b1 = data[data.startIndex + 1]
        let opcode = b0 & 0x0F
        let masked = (b1 & 0x80) != 0
        var len = Int(b1 & 0x7F)
        var offset = 2
        if len == 126 {
            guard data.count >= 4 else { return nil }
            len = (Int(data[data.startIndex + 2]) << 8) | Int(data[data.startIndex + 3])
            offset = 4
        } else if len == 127 {
            guard data.count >= 10 else { return nil }
            var acc: UInt64 = 0
            for i in 0..<8 { acc = (acc << 8) | UInt64(data[data.startIndex + 2 + i]) }
            len = Int(acc)
            offset = 10
        }
        let maskLen = masked ? 4 : 0
        guard data.count >= offset + maskLen + len else { return nil }
        var payload = Data(data[(data.startIndex + offset + maskLen)..<(data.startIndex + offset + maskLen + len)])
        if masked {
            let mask = [data[data.startIndex + offset], data[data.startIndex + offset + 1],
                        data[data.startIndex + offset + 2], data[data.startIndex + offset + 3]]
            for i in 0..<payload.count { payload[i] ^= mask[i & 3] }
        }
        return (opcode, payload, offset + maskLen + len)
    }

    private func sendWS(_ conn: NWConnection, text: String) {
        let bytes = Data(text.utf8)
        var frame = Data([0x81])
        if bytes.count < 126 {
            frame.append(UInt8(bytes.count))
        } else if bytes.count < 65536 {
            frame.append(126)
            frame.append(UInt8((bytes.count >> 8) & 0xFF))
            frame.append(UInt8(bytes.count & 0xFF))
        } else {
            frame.append(127)
            let n = UInt64(bytes.count)
            for shift in stride(from: 56, through: 0, by: -8) { frame.append(UInt8((n >> shift) & 0xFF)) }
        }
        frame.append(bytes)
        conn.send(content: frame, completion: .contentProcessed { _ in })
    }
}
