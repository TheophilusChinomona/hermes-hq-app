// Regression tests for verified iOS / iPad / Mac Catalyst OpenClaw audit fixes (H-8..H-12, M-12..M-18, L-2..L-5)
// plus all 12 Astra 6.3 adversarial review follow-ups.
// Uses fictional stand-ins only (`example.com`, `/Users/me`, `tail1234`, demo bots `otto`/`herald`/`ivy`/`wren`/`juno`).

import CryptoKit
import Foundation
import Network
import Testing
import UIKit
@testable import HermesHQNative

@MainActor
@Suite(.serialized)
struct ProofClawAuditTests {
    private static let sampleHex = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

    // MARK: - H-8: ShareKit TLS fingerprint pinning

    @Test func shareCredentialsValidateFingerprintAndEnforceHTTPS() throws {
        let normalized = try #require(ShareOpenClawCredentials.normalizeFingerprint("sha256:" + Self.sampleHex))
        #expect(ShareOpenClawCredentials.normalizeFingerprint(Self.sampleHex) == normalized)
        #expect(ShareOpenClawCredentials.normalizeFingerprint("ab:cd") == nil)
        #expect(ShareOpenClawCredentials.matchesCertificate(Data("abc".utf8), pin: normalized))
        #expect(!ShareOpenClawCredentials.matchesCertificate(Data("changed".utf8), pin: normalized))

        let key = Data(repeating: 5, count: 32).base64EncodedString()
        func encodedAccount(url: String, pin: String?) throws -> Data {
            var claw: [String: Any] = ["token": "demo-token", "devicePrivateKey": key, "clientId": "openclaw-ios"]
            if let pin { claw["tlsFingerprint"] = pin }
            return try JSONSerialization.data(withJSONObject: [
                "current": ShareRules.accountKey(url: url, username: "openclaw"),
                "accounts": [[
                    "url": url,
                    "username": "openclaw",
                    "engine": "openclaw",
                    "openclaw": claw,
                ]],
            ])
        }

        let valid = try #require(ShareAccounts.current(in: encodedAccount(url: "https://claw.tail1234.ts.net", pin: normalized)))
        #expect(valid.openClaw?.tlsFingerprint == normalized)
        #expect(ShareAccounts.current(in: try encodedAccount(url: "https://claw.tail1234.ts.net", pin: Self.sampleHex)) == nil)
        #expect(ShareAccounts.current(in: try encodedAccount(url: "https://claw.tail1234.ts.net", pin: "bad-pin")) == nil)
        #expect(ShareAccounts.current(in: try encodedAccount(url: "http://127.0.0.1:18789", pin: normalized)) == nil)
    }

    @Test func shareSenderAndSocketRejectUnpinnedOrInsecurePinnedConnections() async throws {
        let normalized = try #require(ShareOpenClawCredentials.normalizeFingerprint(Self.sampleHex))
        let creds = ShareOpenClawCredentials(
            token: "demo-token",
            devicePrivateKey: Data(repeating: 9, count: 32),
            clientId: "openclaw-ios",
            tlsFingerprint: normalized
        )
        let httpURL = try #require(URL(string: "http://127.0.0.1:9"))
        let wsURL = try #require(URL(string: "ws://127.0.0.1:9/"))
        let wssURL = try #require(URL(string: "wss://claw.example.com/"))
        let plainSession = URLSession(configuration: .ephemeral)
        defer { plainSession.invalidateAndCancel() }

        await #expect(throws: ShareFailure.self) {
            _ = try await ShareSocket.open(session: plainSession, url: wsURL, openClaw: true, tlsFingerprint: normalized)
        }
        await #expect(throws: ShareFailure.self) {
            _ = try await ShareSocket.open(session: plainSession, url: wssURL, openClaw: true, tlsFingerprint: normalized)
        }

        let key = ShareRules.accountKey(url: httpURL.absoluteString, username: "openclaw")
        let payload = try JSONSerialization.data(withJSONObject: [
            "current": key,
            "accounts": [[
                "url": httpURL.absoluteString,
                "username": "openclaw",
                "engine": "openclaw",
                "openclaw": [
                    "token": "demo-token",
                    "devicePrivateKey": creds.devicePrivateKey.base64EncodedString(),
                    "clientId": "openclaw-ios",
                    "tlsFingerprint": normalized,
                ],
            ]],
        ])
        let roster = ShareRoster(
            account: key,
            url: httpURL.absoluteString,
            username: "openclaw",
            limitBytes: 1_000_000,
            bots: [ShareBot(key: ShareRules.key(profile: "otto"), name: "Otto", profile: "otto", session: "agent:otto:main")],
            savedAt: 1
        )
        let sender = ShareSender(keychain: AuditKeychain(payload), interfaces: { [] }, connect: { _, _ in
            Issue.record("connect must not be called for insecure pinned account")
            throw URLError(.cannotConnectToHost)
        })
        await #expect(throws: ShareFailure.self) {
            _ = try await sender.send(ShareRequest(bot: roster.bots[0], message: "hello"), roster: roster)
        }
        #expect(ShareAccounts.current(in: payload) == nil)
    }

    // MARK: - H-9 & H-11: Identical protocol-type fixtures for ShareKit and native OpenClawConnection

    @Test func shareOpenClawAllowsSendMirrorsHandshakeInfoAndFailsClosed() {
        #expect(ShareOpenClawCredentials.allowsSend(hello: ["type": "hello-ok", "protocol": 4]))
        #expect(ShareOpenClawCredentials.allowsSend(hello: ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator"]]))
        #expect(ShareOpenClawCredentials.allowsSend(hello: [
            "type": "hello-ok", "protocol": 4,
            "auth": ["role": "operator", "deviceTokens": [["role": "operator", "scopes": ["operator.write"]]]],
        ]))
        let denied: [[String: Any]] = [
            ["type": "other", "protocol": 4],
            ["type": "hello-ok", "protocol": "4"],
            ["type": "hello-ok", "protocol": 3],
            ["type": "hello-ok", "protocol": true],
            ["type": "hello-ok", "protocol": 4.5],
            ["type": "hello-ok", "protocol": NSNull()],
            ["type": "hello-ok"],
            ["type": "hello-ok", "protocol": 4, "auth": NSNull()],
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "node"]],
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator", "scopes": []]],
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator", "scopes": NSNull()]],
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator", "scopes": ["operator.write", ""]]],
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator", "scopes": ["operator.write", false]]],
            ["type": "hello-ok", "protocol": 4, "auth": [
                "role": "operator",
                "deviceTokens": [["role": "node", "scopes": ["operator.admin"]]],
            ]],
            ["type": "hello-ok", "protocol": 4, "auth": [
                "role": "operator",
                "deviceTokens": [
                    ["role": "operator", "scopes": ["operator.write"]],
                    ["role": "operator", "scopes": ["operator.read"]],
                ],
            ]],
            ["type": "hello-ok", "protocol": 4, "auth": [
                "role": "operator",
                "deviceTokens": [["role": "operator"]],
            ]],
            ["type": "hello-ok", "protocol": 4, "auth": [
                "role": "operator",
                "deviceTokens": [["role": "operator", "scopes": ["operator.read"]]],
            ]],
        ]
        for hello in denied {
            #expect(!ShareOpenClawCredentials.allowsSend(hello: hello), "expected deny for \(hello)")
        }
    }

    @Test func protocolFixturesMatchBetweenNativeAndShareKit() {
        let fixtures: [(name: String, share: [String: Any], native: JSONValue, valid: Bool)] = [
            ("int-4", ["type": "hello-ok", "protocol": 4], ["type": "hello-ok", "protocol": 4], true),
            ("string-4", ["type": "hello-ok", "protocol": "4"], ["type": "hello-ok", "protocol": "4"], false),
            ("int-3", ["type": "hello-ok", "protocol": 3], ["type": "hello-ok", "protocol": 3], false),
            ("double-4.5", ["type": "hello-ok", "protocol": 4.5], ["type": "hello-ok", "protocol": 4.5], false),
            ("bool-true", ["type": "hello-ok", "protocol": true], ["type": "hello-ok", "protocol": true], false),
            ("null", ["type": "hello-ok", "protocol": NSNull()], ["type": "hello-ok", "protocol": .null], false),
            ("missing", ["type": "hello-ok"], ["type": "hello-ok"], false),
        ]
        for fixture in fixtures {
            let shareOK = ShareOpenClawCredentials.allowsSend(hello: fixture.share)
            let nativeOK = OpenClawConnection.validateHelloOK(fixture.native) == nil
            #expect(shareOK == fixture.valid, "ShareKit mismatch for \(fixture.name)")
            #expect(nativeOK == fixture.valid, "Native mismatch for \(fixture.name)")
        }
    }

    // MARK: - H-10: SignInService persists explicit empty operatorScopes

    @Test func signInPersistsExplicitEmptyOperatorScopes() async throws {
        let server = try AuditClawServer(hello: [
            "type": "hello-ok",
            "protocol": 4,
            "server": ["version": "2026.12.17", "connId": "c-empty"],
            "features": ["methods": [], "events": []],
            "auth": [
                "role": "operator",
                "deviceToken": "dt-empty",
                "scopes": [],
            ],
        ])
        defer { server.stop() }
        let vault = Fixtures.testVault("claw-empty-scopes-\(UUID().uuidString)")
        defer { vault.removeAll() }
        let store = AccountStore(vault: vault)
        let service = SignInService(store: store)
        let account = try await service.signInWithOpenClaw(
            address: "http://127.0.0.1:\(server.port)",
            token: "demo-token",
            password: nil,
            label: "Otto Demo",
            existingKey: OpenClawDeviceIdentity.generatePrivateKey()
        )
        let saved = try #require(store.stored(account)?.openclaw)
        #expect(saved.deviceToken == "dt-empty")
        #expect(saved.operatorScopes == [])
    }

    // MARK: - H-11 & M-15: Handshake validation and fatal cleanup/invalidation

    @Test func handshakeValidationRejectsInvalidTypeProtocolOrRole() async throws {
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 4]) == nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 4, "auth": ["role": "operator"]]) == nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "other", "protocol": 4]) == .notOpenClaw)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": "4"]) != nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 3]) != nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 4.5]) != nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": true]) != nil)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 4, "auth": ["role": "node"]]) == .authRejected)
        #expect(OpenClawConnection.validateHelloOK(["type": "hello-ok", "protocol": 4, "auth": ["role": 123]]) == .authRejected)

        for badHello: JSONValue in [
            ["type": "hello-ok", "protocol": 4, "auth": ["role": "node", "deviceToken": "dt-node"]],
            ["type": "hello-ok", "protocol": "4", "auth": ["role": "operator"]],
            ["type": "hello-ok", "protocol": 3, "auth": ["role": "operator"]],
            ["protocol": 4, "auth": ["role": "operator"]],
        ] {
            let server = try AuditClawServer(hello: badHello)
            defer { server.stop() }
            let creds = OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
            let base = try #require(URL(string: "http://127.0.0.1:\(server.port)"))
            await #expect(throws: GatewayFailure.self) {
                _ = try await OpenClawConnection.verifyHandshake(base: base, credentials: creds)
            }
        }
    }

    @Test func fatalHandshakeFailureStopsConnectionAndInvalidatesTransport() async throws {
        let server = try AuditClawServer(hello: ["type": "hello-ok", "protocol": 4, "auth": ["role": "node"]])
        defer { server.stop() }
        let signedOut = Locked(false)
        let creds = OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
        let base = try #require(URL(string: "http://127.0.0.1:\(server.port)"))
        let conn = OpenClawConnection(
            base: base,
            credentials: creds,
            timing: OpenClawConnection.Timing(handshakeTimeout: .seconds(4), pingInterval: .seconds(60),
                                              maxReconnectSeconds: 1, baseReconnectSeconds: 0.2, backgroundGrace: 60),
            callbacks: .init(
                onReady: { _ in },
                onEvent: { _, _, _ in },
                onState: { state in if case .signedOut = state { signedOut.set(true) } },
                onFailure: { _ in },
                onRetryDue: { _ in },
                onDeviceToken: { _ in }
            )
        )
        await conn.start()
        for _ in 0..<80 where !signedOut.value { try? await Task.sleep(for: .milliseconds(25)) }
        #expect(signedOut.value)
        #expect(conn.isTransportInvalidated)
        let before = server.connectCount
        #expect(before == 1)
        await conn.becameActive()
        await conn.reconnectNow()
        try? await Task.sleep(for: .milliseconds(250))
        #expect(server.connectCount == before)
        // Idempotent terminal shutdown after fatal failure.
        await conn.shutdown()
        #expect(conn.isTransportInvalidated)
        #expect(server.connectCount == before)
    }

    // MARK: - M-12: ObjectIdentifier-keyed pinRejected isolation and bounded cleanup

    @Test func transportDelegateIsolatesAndCleansPinRejectionsAcrossSessions() async throws {
        let pin = try #require(OpenClawCertificate.normalize(Self.sampleHex))
        let delegate = TransportDelegate(tlsFingerprint: pin)
        let bulk = URLSession(configuration: .ephemeral)
        let control = URLSession(configuration: .ephemeral)
        defer {
            bulk.invalidateAndCancel()
            control.invalidateAndCancel()
        }

        let wsURL = try #require(URL(string: "wss://claw.example.com/ws"))
        let httpURL = try #require(URL(string: "https://claw.example.com/data"))
        let space = URLProtectionSpace(host: "claw.example.com", port: 443, protocol: NSURLProtectionSpaceHTTPS,
                                       realm: nil, authenticationMethod: NSURLAuthenticationMethodServerTrust)
        let challenge = URLAuthenticationChallenge(protectionSpace: space, proposedCredential: nil, previousFailureCount: 0,
                                                   failureResponse: nil, error: nil, sender: DummyChallengeSender())

        // Cross-session isolation (even when taskIdentifier values match on bulk vs control).
        let bulkWS = bulk.webSocketTask(with: wsURL)
        let controlWS = control.webSocketTask(with: wsURL)
        let disposition = Locked<URLSession.AuthChallengeDisposition?>(nil)
        delegate.urlSession(bulk, task: bulkWS, didReceive: challenge) { d, _ in disposition.set(d) }
        #expect(disposition.value == .cancelAuthenticationChallenge)
        #expect(delegate.pinRejected(for: bulkWS))
        #expect(!delegate.pinRejected(for: controlWS))

        // Cancelled WebSocket cleanup via explicit clearPinRejected(for:).
        delegate.clearPinRejected(for: bulkWS)
        #expect(!delegate.pinRejected(for: bulkWS))

        // Data task completion cleans transient state and still delivers GatewayFailure.tls.
        let bulkData = bulk.dataTask(with: httpURL)
        let controlData = control.dataTask(with: httpURL)
        delegate.urlSession(bulk, task: bulkData, didReceive: challenge) { _, _ in }
        #expect(delegate.pinRejected(for: bulkData))
        #expect(!delegate.pinRejected(for: controlData))

        do {
            let collector = TransportDelegate.Collector(ceiling: 1024, session: bulk)
            _ = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<(Data, HTTPURLResponse), any Error>) in
                collector.continuation = continuation
                delegate.register(bulkData, collector)
                delegate.urlSession(bulk, task: bulkData, didCompleteWithError: URLError(.cancelled))
            }
            Issue.record("expected GatewayFailure.tls")
        } catch let failure as GatewayFailure {
            #expect(failure == .tls)
        }
        #expect(!delegate.pinRejected(for: bulkData))

        // Bounded FIFO cap (64) evicts oldest WebSocket rejection while keeping newest.
        var sockets: [URLSessionWebSocketTask] = []
        for idx in 0..<70 {
            let task = bulk.webSocketTask(with: try #require(URL(string: "wss://claw.example.com/s/\(idx)")))
            delegate.urlSession(bulk, task: task, didReceive: challenge) { _, _ in }
            sockets.append(task)
        }
        #expect(!delegate.pinRejected(for: sockets[0]))
        #expect(delegate.pinRejected(for: sockets[69]))

        // Session-level challenge delegate must NOT be implemented, so Foundation always dispatches task-level attribution.
        let sessionSel = #selector(URLSessionDelegate.urlSession(_:didReceive:completionHandler:))
        let taskSel = #selector(URLSessionTaskDelegate.urlSession(_:task:didReceive:completionHandler:))
        #expect(!delegate.responds(to: sessionSel))
        #expect(delegate.responds(to: taskSel))
        let shareDelegate = SharePinningDelegate(tlsFingerprint: pin)
        #expect(!shareDelegate.responds(to: sessionSel))
        #expect(shareDelegate.responds(to: taskSel))
    }

    // MARK: - M-13: GatewayWritePolicy OpenClaw read-only allowlist

    @Test func gatewayWritePolicyAllowsMissingReadOnlyOpenClawRPCs() {
        for method in ["sessions.search", "sessions.catalog.read", "sessions.groups.defaults",
                       "agents.workspace.get", "cron.get", "usage.cost"] {
            #expect(GatewayWritePolicy.allowsRPC(method, openClaw: true), "\(method)")
        }
        for write in ["chat.send", "sessions.patch", "agents.update", "cron.run"] {
            #expect(!GatewayWritePolicy.allowsRPC(write, openClaw: true), "\(write)")
        }
    }

    // MARK: - M-14 / L-2: Literal "default" and "all" agent IDs alongside primary "otto"

    @Test func botPictureAndGatewayEndpointsPreserveLiteralAgentsAndValidateIDs() async throws {
        let client = FakeOpenClawNativeClient()
        let longest = String(repeating: "a", count: 65)
        for bad in ["-bad", longest, "ops 中文"] {
            await #expect(throws: RPCError.self) {
                _ = try await OpenClawBotPicture.get(["name": .string(bad), "asset": "avatar"], on: client, timeout: .seconds(2))
            }
        }
        #expect(client.recordedCalls.isEmpty)

        let server = try AuditClawServer(hello: [
            "type": "hello-ok", "protocol": 4,
            "server": ["version": "2026.12.17", "connId": "c-agents"],
            "features": ["methods": [
                "agents.list", "agents.update", "chat.send", "sessions.create",
                "agents.files.get", "agents.files.set", "agents.workspace.list",
                "skills.status", "sessions.usage", "usage.cost",
            ], "events": []],
            "auth": ["role": "operator", "scopes": ["operator.read", "operator.write", "operator.admin"]],
        ])
        defer { server.stop() }
        let tag = UUID().uuidString
        let live = OpenClawGatewayClient(
            stored: StoredAccount(
                url: "http://127.0.0.1:\(server.port)", username: StoredAccount.openClawUsername,
                label: "Otto Demo", engine: .openclaw,
                openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
            ),
            vault: AccountVault(service: "test.audit.\(tag)", signedOutKey: "test.audit.so.\(tag)")
        )
        defer { live.shutdown() }
        for _ in 0..<80 where !live.openClawHandshake.isPopulated { try? await Task.sleep(for: .milliseconds(25)) }
        try #require(live.openClawHandshake.isPopulated)

        // Cold session.create BEFORE any priming request resolves primary "otto" via agents.list first.
        let created = try await live.call("session.create", ["title": "Fresh chat"], timeout: .seconds(5))
        let coldOrder = server.callMethods
        let firstList = try #require(coldOrder.firstIndex(of: "agents.list"))
        let firstCreate = try #require(coldOrder.firstIndex(of: "sessions.create"))
        #expect(firstList < firstCreate)
        #expect(server.last("sessions.create")?["agentId"] == "otto")
        #expect(created["session_id"]?.string?.hasPrefix("agent:otto:") == true)

        // Omitted-profile POST /api/model/set also targets resolved primary "otto" (never stale "main").
        _ = try await live.rest("POST", "/api/model/set", query: [],
                                body: Data(#"{"provider":"openai","model":"gpt-5.5"}"#.utf8), timeout: 5)
        #expect(server.last("agents.update")?["agentId"] == "otto")

        // Distinct GET /api/model/info responses for omitted primary "otto", literal "default", and literal "all".
        for (query, expectedProvider, expectedModel) in [
            ([URLQueryItem](), "openai", "gpt-5.5"),
            ([URLQueryItem(name: "profile", value: "default")], "anthropic", "claude-opus-4"),
            ([URLQueryItem(name: "profile", value: "all")], "google", "gemini-2.5-pro"),
        ] {
            let raw = try await live.rest("GET", "/api/model/info", query: query, body: nil, timeout: 5)
            let info = try JSONValue.parse(raw)
            #expect(info["provider"]?.string == expectedProvider)
            #expect(info["model"]?.string == expectedModel)
        }

        for (verb, path, query) in [
            ("POST", "/api/model/set", [URLQueryItem(name: "profile", value: "-bad")]),
            ("POST", "/api/model/set", [URLQueryItem(name: "profile", value: "")]),
            ("GET", "/api/model/info", [URLQueryItem(name: "profile", value: longest)]),
            ("GET", "/api/profiles/-bad/soul", []),
            ("PATCH", "/api/profiles/-bad", []),
            ("DELETE", "/api/profiles/-bad", []),
            ("GET", "/api/fs/list", [URLQueryItem(name: "profile", value: "-bad")]),
            ("GET", "/api/skills", [URLQueryItem(name: "profile", value: "-bad")]),
            ("GET", "/api/skills", [URLQueryItem(name: "profile", value: "")]),
            ("GET", "/api/analytics/usage", [URLQueryItem(name: "profile", value: "-bad")]),
            ("GET", "/api/analytics/usage", [URLQueryItem(name: "profile", value: "")]),
        ] {
            do {
                _ = try await live.rest(verb, path, query: query, body: Data("{}".utf8), timeout: 5)
                Issue.record("expected 400 for \(verb) \(path) \(query)")
            } catch let err as HTTPError {
                #expect(err.status == 400)
            }
        }
        await #expect(throws: RPCError.self) {
            _ = try await live.call("profiles.configure", ["name": "-bad", "display_name": "Bad"], timeout: .seconds(5))
        }

        // Omitted profile uses primary "otto"; literal "default" and "all" stay exact.
        _ = try await live.rest("POST", "/api/model/set", query: [],
                                body: Data(#"{"provider":"openai","model":"gpt-5.5"}"#.utf8), timeout: 5)
        #expect(server.last("agents.update")?["agentId"] == "otto")
        for literal in ["default", "all"] {
            _ = try await live.rest("POST", "/api/model/set", query: [URLQueryItem(name: "profile", value: literal)],
                                    body: Data(#"{"provider":"openai","model":"gpt-5.5"}"#.utf8), timeout: 5)
            #expect(server.last("agents.update")?["agentId"] == .string(literal))

            _ = try await live.rest("GET", "/api/profiles/\(literal)/soul", query: [], body: nil, timeout: 5)
            #expect(server.last("agents.files.get")?["agentId"] == .string(literal))

            _ = try await live.rest("PUT", "/api/profiles/\(literal)/soul", query: [],
                                    body: Data(#"{"content":"Demo instructions"}"#.utf8), timeout: 5)
            #expect(server.last("agents.files.set")?["agentId"] == .string(literal))

            _ = try await live.rest("GET", "/api/skills", query: [URLQueryItem(name: "profile", value: literal)], body: nil, timeout: 5)
            #expect(server.last("skills.status")?["agentId"] == .string(literal))

            _ = try await live.rest("GET", "/api/analytics/usage", query: [URLQueryItem(name: "profile", value: literal)], body: nil, timeout: 5)
            #expect(server.last("usage.cost")?["agentId"] == .string(literal))
        }

        // Aggregate scopes omit agentId.
        _ = try await live.rest("GET", "/api/skills", query: [], body: nil, timeout: 5)
        #expect(server.last("skills.status")?["agentId"] == nil)
        _ = try await live.rest("GET", "/api/analytics/usage", query: [
            URLQueryItem(name: "scope", value: "all"),
            URLQueryItem(name: "profile", value: "default"),
        ], body: nil, timeout: 5)
        #expect(server.last("usage.cost")?["agentId"] == nil)
    }

    // MARK: - L-4: Individual detach, unresolved refs, exact payload, atomic reservation

    @Test func stagedAttachmentsDetachIndividuallyAndReserveAtomically() async throws {
        let server = try AuditClawServer(hello: [
            "type": "hello-ok", "protocol": 4,
            "server": ["version": "2026.12.17", "connId": "c-att"],
            "features": ["methods": ["agents.list", "chat.send"], "events": []],
            "auth": ["role": "operator", "scopes": ["operator.read", "operator.write"]],
        ])
        defer { server.stop() }
        let tag = UUID().uuidString
        let live = OpenClawGatewayClient(
            stored: StoredAccount(
                url: "http://127.0.0.1:\(server.port)", username: StoredAccount.openClawUsername,
                label: "Otto Demo", engine: .openclaw,
                openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
            ),
            vault: AccountVault(service: "test.audit.\(tag)", signedOutKey: "test.audit.so.\(tag)")
        )
        defer { live.shutdown() }
        for _ in 0..<80 where !live.openClawHandshake.isPopulated { try? await Task.sleep(for: .milliseconds(25)) }
        try #require(live.openClawHandshake.isPopulated)

        let session = "agent:otto:main"
        let bytesA = Data("PNG-A".utf8).base64EncodedString()
        let bytesB = Data("JPG-B".utf8).base64EncodedString()
        let bytesC = Data("PNG-C".utf8).base64EncodedString()
        let attA = try await live.call("image.attach_bytes", [
            "session_id": .string(session), "content_base64": .string(bytesA), "filename": "diagram.png",
        ], timeout: .seconds(5))
        let attB = try await live.call("image.attach_bytes", [
            "session_id": .string(session), "content_base64": .string(bytesB), "filename": "snap.jpg",
        ], timeout: .seconds(5))
        let attC = try await live.call("image.attach_bytes", [
            "session_id": .string(session), "content_base64": .string(bytesC), "filename": "extra.png",
        ], timeout: .seconds(5))
        #expect(attA["attached"]?.bool == true)
        let pathA = try #require(attA["path"]?.nonEmptyString)
        let idB = try #require(attB["id"]?.nonEmptyString)
        let attIdC = try #require(attC["attachment_id"]?.nonEmptyString)
        #expect(attA["mime"]?.string == "image/png")
        #expect(attB["mime"]?.string == "image/jpeg")

        // Detaching without an ID and without all:true keeps everything.
        _ = try await live.call("image.detach", ["session_id": .string(session)], timeout: .seconds(5))
        // Detach only C by attachment_id; A and B survive.
        _ = try await live.call("image.detach", ["session_id": .string(session), "attachment_id": .string(attIdC)], timeout: .seconds(5))
        // Unresolved ref, explicit null, non-array, empty object, non-object, and malformed inline entries all fail with -32602.
        let invalidAttachmentParams: [JSONValue] = [
            ["session_id": .string(session), "text": "Bad ref", "attachments": [["path": .string(attIdC), "mime": "image/png"]]],
            ["session_id": .string(session), "text": "Null list", "attachments": .null],
            ["session_id": .string(session), "text": "Not array", "attachments": "bad"],
            ["session_id": .string(session), "text": "Empty obj", "attachments": [[:]]],
            ["session_id": .string(session), "text": "String entry", "attachments": ["oops"]],
            ["session_id": .string(session), "text": "Empty inline", "attachments": [["content": "", "mimeType": "image/png"]]],
            ["session_id": .string(session), "text": "No mime", "attachments": [["content": .string(bytesA)]]],
            ["session_id": .string(session), "text": "Conflicting refs", "attachments": [["path": .string(pathA), "attachment_id": "att-other"]]],
            ["session_id": .string(session), "text": "Blank second ref", "attachments": [["path": .string(pathA), "id": ""]]],
            ["session_id": .string(session), "text": "Null second ref", "attachments": [["path": .string(pathA), "id": .null]]],
            ["session_id": .string(session), "text": "Inline conflicting refs", "attachments": [["content": .string(bytesA), "mimeType": "image/png", "path": .string(pathA), "id": "att-other"]]],
            ["session_id": .string(session), "text": "Inline blank ref", "attachments": [["content": .string(bytesA), "mimeType": "image/png", "path": "   "]]],
            ["session_id": .string(session), "text": "Inline null ref", "attachments": [["content": .string(bytesA), "mimeType": "image/png", "attachment_id": .null]]],
            ["session_id": .string(session), "text": "Inline non-string ref", "attachments": [["content": .string(bytesA), "mimeType": "image/png", "id": 42]]],
        ]
        for badParams in invalidAttachmentParams {
            do {
                _ = try await live.call("prompt.submit", badParams, timeout: .seconds(5))
                Issue.record("expected -32602 for \(badParams)")
            } catch let err as RPCError {
                #expect(err.code == -32602, "params=\(badParams)")
            }
        }
        #expect(server.callCount("chat.send") == 0)

        // Inline attachments with omitted, single, or matching redundant refs succeed without consuming staged A/B.
        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "Inline omitted refs",
            "attachments": [["content": .string(bytesC), "mimeType": "image/png"]],
        ], timeout: .seconds(5))
        let inlineOmitted = try #require(server.last("chat.send")?["attachments"]?.array)
        #expect(inlineOmitted.count == 1)
        #expect(inlineOmitted[0]["content"]?.string == bytesC)

        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "Inline matching refs",
            "attachments": [["content": .string(bytesC), "mimeType": "image/png", "path": "att-inline", "id": "att-inline", "attachment_id": "att-inline"]],
        ], timeout: .seconds(5))
        let inlineMatched = try #require(server.last("chat.send")?["attachments"]?.array)
        #expect(inlineMatched.count == 1)
        #expect(inlineMatched[0]["content"]?.string == bytesC)

        // Explicit empty attachments array does NOT dump staged A and B.
        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "No images", "attachments": [],
        ], timeout: .seconds(5))
        let noImages = server.last("chat.send")?["attachments"]?.array ?? []
        #expect(noImages.isEmpty)

        // Concurrent submission reserving A blocks overlapping submit until first fails & rolls back.
        server.holdChatSend(failWhenReleased: true)
        let first = Task {
            try await live.call("prompt.submit", [
                "session_id": .string(session), "text": "Send A",
                "attachments": [["path": .string(pathA), "mime": "image/png"]],
            ], timeout: .seconds(5))
        }
        for _ in 0..<300 where !server.isChatSendHeld { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(server.isChatSendHeld)
        do {
            _ = try await live.call("prompt.submit", [
                "session_id": .string(session), "text": "Duplicate A",
                "attachments": [["path": .string(pathA), "mime": "image/png"]],
            ], timeout: .seconds(5))
            Issue.record("expected -32602 while attachment A is reserved")
        } catch let err as RPCError {
            #expect(err.code == -32602)
        }
        server.releaseHeldChatSend()
        await #expect(throws: RPCError.self) { _ = try await first.value }

        // Retry A succeeds after rollback (matching redundant path/attachment_id allowed), with exact outgoing fields, consuming only A.
        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "Retry A",
            "attachments": [["path": .string(pathA), "attachment_id": .string(pathA)]],
        ], timeout: .seconds(5))
        let sentA = try #require(server.last("chat.send")?["attachments"]?.array)
        #expect(sentA.count == 1)
        #expect(sentA[0]["type"]?.string == "image")
        #expect(sentA[0]["mimeType"]?.string == "image/png")
        #expect(sentA[0]["fileName"]?.string == "diagram.png")
        #expect(sentA[0]["content"]?.string == bytesA)

        // Omitted attachments sends surviving B and consumes it.
        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "Send remaining",
        ], timeout: .seconds(5))
        let sentB = try #require(server.last("chat.send")?["attachments"]?.array)
        #expect(sentB.count == 1)
        #expect(sentB[0]["fileName"]?.string == "snap.jpg")
        #expect(sentB[0]["mimeType"]?.string == "image/jpeg")
        #expect(sentB[0]["content"]?.string == bytesB)

        // Detaching by all:true clears any staged image.
        _ = try await live.call("image.attach_bytes", [
            "session_id": .string(session), "content_base64": .string(bytesC), "filename": "clear.png",
        ], timeout: .seconds(5))
        _ = try await live.call("image.detach", ["session_id": .string(session), "all": true], timeout: .seconds(5))
        _ = try await live.call("prompt.submit", [
            "session_id": .string(session), "text": "After clear",
        ], timeout: .seconds(5))
        let afterClear = server.last("chat.send")?["attachments"]?.array ?? []
        #expect(afterClear.isEmpty)
        _ = idB
    }

    // MARK: - M-17: Serialized OpenClaw saveFace & rollback on post-write conflict/storage failure

    @Test func openClawSaveFaceSerializesConcurrentSavesAndRollsBackOnConflict() async throws {
        let initialData = PhotoTest.mirror
        var rawA = HeadRecord()
        rawA.theme = "hq"; rawA.form = "round"; rawA.color = "pink"
        let draftA = rawA.forSaving
        var rawB = HeadRecord()
        rawB.theme = "hq"; rawB.form = "square"; rawB.color = "blue"
        let draftB = rawB.forSaving
        let imageA = try #require(EditHeadModel.mirrorPNG(draftA.head))
        let imageB = try #require(EditHeadModel.mirrorPNG(draftB.head))
        let profile = try #require(RosterProfile(json: ["name": "ivy", "has_avatar": true]))
        let opened = LinkedFaceState(profile, overlay: nil)
        let priorClassified = BotPicture.classify(found: true, dataURL: initialData)

        var memoryState = BotDeviceState()
        var diskState: BotDeviceState? = BotDeviceState()
        var adoptedPhotos: [String?] = []
        var remembered: [JSONValue?] = []
        func revertOverlay(_ written: HeadOverlayEntry, _ previous: HeadOverlayEntry?, _ mapWasNil: Bool) {
            LinkedFaceSaveGate.revertOverlay(
                id: "ivy",
                written: written,
                previous: previous,
                mapWasNil: mapWasNil,
                hasStore: true,
                readMemory: { memoryState },
                writeMemory: { memoryState = $0 },
                persistStore: { diskState = memoryState },
                rebuildStore: {},
                readDisk: { diskState },
                writeDiskUrgent: { diskState = $0 }
            )
        }

        let client = FakeOpenClawNativeClient()
        let firstEntered = Locked(false)
        let avatarWrites = Locked<[JSONValue]>([])
        let pauseState = Locked<(shouldPause: Bool, continuation: CheckedContinuation<Void, Never>?)>((true, nil))
        client.on("profiles.set_asset") { params, _ in
            let data = params["data"]?.string
            let size = data.flatMap { BotPicture.bytes(of: $0)?.count } ?? 0
            let shouldWait = pauseState.mutate { s -> Bool in
                if s.shouldPause {
                    s.shouldPause = false
                    return true
                }
                return false
            }
            avatarWrites.mutate { $0.append(params) }
            if shouldWait {
                firstEntered.set(true)
                await withCheckedContinuation { continuation in
                    pauseState.mutate { $0.continuation = continuation }
                }
            }
            return ["ok": true, "asset": "avatar", "size": .number(Double(size))]
        }
        client.on("profiles.get_asset") { _, _ in
            ["found": true, "data": .string(initialData)]
        }

        // 1. Concurrent saves serialize strictly: second waits and fails with changed once first commits.
        let save1 = Task {
            try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftA, opened: opened,
                existing: priorClassified, image: imageA,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: { memoryState = $0; diskState = $0 },
                revertMemoryState: revertOverlay,
                readDiskState: { diskState },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: {},
                check: { _ in },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        for _ in 0..<80 where !firstEntered.value { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(firstEntered.value)

        let save2 = Task {
            try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftB, opened: opened,
                existing: priorClassified, image: imageB,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: { memoryState = $0; diskState = $0 },
                revertMemoryState: revertOverlay,
                readDiskState: { diskState },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: {},
                check: { _ in },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        try? await Task.sleep(for: .milliseconds(30))
        // Second save has not even written an avatar yet while first holds the lock.
        #expect(avatarWrites.value.count == 1)
        let cont = pauseState.mutate { s -> CheckedContinuation<Void, Never>? in
            defer { s.continuation = nil }
            return s.continuation
        }
        cont?.resume()

        let rev1 = try await save1.value
        #expect(rev1 == 1)
        await #expect(throws: (any Error).self) { _ = try await save2.value }
        #expect(avatarWrites.value.count == 1)
        #expect(memoryState.headOverlay?["ivy"]?.head == draftA.stored)
        #expect(remembered.count == 1)

        // 2. Post-write storage verification failure rolls back remote avatar, local photo, AND in-memory headOverlay.
        let priorOverlayEntry = memoryState.headOverlay?["ivy"]
        let opened2 = LinkedFaceState(profile, overlay: priorOverlayEntry)
        avatarWrites.set([])
        adoptedPhotos.removeAll()
        var failDisk = true
        await #expect(throws: (any Error).self) {
            _ = try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftB, opened: opened2,
                existing: priorClassified, image: imageB,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: { memoryState = $0; if !failDisk { diskState = $0 } },
                revertMemoryState: revertOverlay,
                readDiskState: { failDisk ? nil : diskState },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: {},
                check: { _ in },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        failDisk = false
        let writes = avatarWrites.value
        #expect(writes.count == 2)
        #expect(writes[0]["data"]?.string == imageB)
        #expect(writes[1]["data"]?.string == initialData)
        #expect(adoptedPhotos == [imageB, initialData])
        #expect(memoryState.headOverlay?["ivy"] == priorOverlayEntry)

        // 3. Post-adoption check(client) failure (before headOverlay mutation) also rolls back remote & local photo.
        avatarWrites.set([])
        adoptedPhotos.removeAll()
        var checkCalls = 0
        await #expect(throws: (any Error).self) {
            _ = try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftB, opened: opened2,
                existing: priorClassified, image: imageB,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: { memoryState = $0; diskState = $0 },
                revertMemoryState: revertOverlay,
                readDiskState: { diskState },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: {},
                check: { _ in
                    checkCalls += 1
                    if checkCalls == 4 { throw GatewayFailure.connectionChanged }
                },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        #expect(avatarWrites.value.count == 2)
        #expect(avatarWrites.value[1]["data"]?.string == initialData)
        #expect(adoptedPhotos == [imageB, initialData])
        #expect(memoryState.headOverlay?["ivy"] == priorOverlayEntry)

        // 4. Post-flush check(client) failure uses production LinkedFaceSaveGate.revertOverlay to revert
        // BOTH memory and persisted overlay on disk when failed entry still owns it, calling flush() after rollback.
        let tempDir = FileManager.default.temporaryDirectory.appendingPathComponent("hq-audit-face-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: tempDir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: tempDir) }
        let stateURL = tempDir.appendingPathComponent("botstate-audit.json")
        RosterDisk.write(memoryState, to: stateURL, urgent: true)
        RosterDiskWriter.shared.flush()
        avatarWrites.set([])
        adoptedPhotos.removeAll()
        var flushedAfterWrite = 0
        var checkCalls4 = 0
        let productionRevert: @MainActor (HeadOverlayEntry, HeadOverlayEntry?, Bool) -> Void = { written, previous, mapWasNil in
            LinkedFaceSaveGate.revertOverlay(
                id: "ivy",
                written: written,
                previous: previous,
                mapWasNil: mapWasNil,
                hasStore: true,
                readMemory: { memoryState },
                writeMemory: { memoryState = $0 },
                persistStore: { RosterDisk.write(memoryState, to: stateURL) },
                rebuildStore: {},
                readDisk: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
                writeDiskUrgent: { RosterDisk.write($0, to: stateURL, urgent: true) }
            )
        }
        await #expect(throws: (any Error).self) {
            _ = try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftB, opened: opened2,
                existing: priorClassified, image: imageB,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: {
                    memoryState = $0
                    RosterDisk.write($0, to: stateURL)
                },
                revertMemoryState: productionRevert,
                readDiskState: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: {
                    flushedAfterWrite += 1
                    RosterDiskWriter.shared.flush()
                },
                check: { _ in
                    checkCalls4 += 1
                    if checkCalls4 == 5 { throw GatewayFailure.connectionChanged }
                },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        #expect(flushedAfterWrite == 2)
        #expect(memoryState.headOverlay?["ivy"] == priorOverlayEntry)
        #expect(RosterDisk.read(BotDeviceState.self, from: stateURL)?.headOverlay?["ivy"] == priorOverlayEntry)
        #expect(avatarWrites.value.count == 2)
        #expect(adoptedPhotos == [imageB, initialData])

        // 5. Concurrent newer disk write survives production rollback untouched (hasStore: true).
        let newerEntry = HeadOverlayEntry(head: draftA.stored, revision: 99)
        avatarWrites.set([])
        adoptedPhotos.removeAll()
        await #expect(throws: (any Error).self) {
            _ = try await LinkedFaceSaveGate.saveOpenClawFace(
                lockKey: "acct\0ivy", id: "ivy", record: draftB, opened: opened2,
                existing: priorClassified, image: imageB,
                withClient: { try await $0(client, profile) },
                readPicture: { _, _ in (priorClassified, initialData) },
                readState: { memoryState },
                writeState: {
                    memoryState = $0
                    var concurrent = $0
                    concurrent.headOverlay?["ivy"] = newerEntry
                    RosterDisk.write(concurrent, to: stateURL, urgent: true)
                },
                revertMemoryState: productionRevert,
                readDiskState: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
                adoptLocalPhoto: { adoptedPhotos.append($0) },
                flush: { RosterDiskWriter.shared.flush() },
                check: { _ in },
                rememberFace: { remembered.append($0) },
                needsPreFlush: false
            )
        }
        #expect(memoryState.headOverlay?["ivy"] == priorOverlayEntry)
        #expect(RosterDisk.read(BotDeviceState.self, from: stateURL)?.headOverlay?["ivy"] == newerEntry)

        // 6. Memory-advanced race (hasStore: true): memory already holds newerEntry with a queued non-urgent
        // write pending while disk still holds the failed entry. Urgent rollback must NOT overwrite or cancel
        // the queued newer persistence.
        let failedEntry = HeadOverlayEntry(head: draftB.stored, revision: 2)
        var failedOnDisk = BotDeviceState()
        failedOnDisk.headOverlay = ["ivy": failedEntry]
        RosterDisk.write(failedOnDisk, to: stateURL, urgent: true)
        RosterDiskWriter.shared.flush()
        var advancedMemory = BotDeviceState()
        advancedMemory.headOverlay = ["ivy": newerEntry]
        RosterDisk.write(advancedMemory, to: stateURL) // non-urgent queued write (200ms debounce)
        var persistCalls = 0
        var rebuildCalls = 0
        var urgentCalls = 0
        LinkedFaceSaveGate.revertOverlay(
            id: "ivy",
            written: failedEntry,
            previous: priorOverlayEntry,
            mapWasNil: false,
            hasStore: true,
            readMemory: { advancedMemory },
            writeMemory: { advancedMemory = $0 },
            persistStore: { persistCalls += 1 },
            rebuildStore: { rebuildCalls += 1 },
            readDisk: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
            writeDiskUrgent: {
                urgentCalls += 1
                RosterDisk.write($0, to: stateURL, urgent: true)
            }
        )
        #expect(advancedMemory.headOverlay?["ivy"] == newerEntry)
        #expect(persistCalls == 0)
        #expect(rebuildCalls == 0)
        #expect(urgentCalls == 0)
        RosterDiskWriter.shared.flush()
        #expect(RosterDisk.read(BotDeviceState.self, from: stateURL)?.headOverlay?["ivy"] == newerEntry)

        // 7. Dormant source (hasStore: false): rechecks ownership on the reread file before reverting,
        // and clears empty headOverlay when mapWasNil == true and previous == nil.
        var dormantConcurrent = BotDeviceState()
        dormantConcurrent.headOverlay = ["ivy": newerEntry]
        RosterDisk.write(dormantConcurrent, to: stateURL, urgent: true)
        RosterDiskWriter.shared.flush()
        var dormantUrgent = 0
        LinkedFaceSaveGate.revertOverlay(
            id: "ivy",
            written: failedEntry,
            previous: nil,
            mapWasNil: true,
            hasStore: false,
            readMemory: { BotDeviceState() },
            writeMemory: { _ in },
            persistStore: {},
            rebuildStore: {},
            readDisk: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
            writeDiskUrgent: {
                dormantUrgent += 1
                RosterDisk.write($0, to: stateURL, urgent: true)
            }
        )
        #expect(dormantUrgent == 0)
        #expect(RosterDisk.read(BotDeviceState.self, from: stateURL)?.headOverlay?["ivy"] == newerEntry)

        RosterDisk.write(failedOnDisk, to: stateURL, urgent: true)
        RosterDiskWriter.shared.flush()
        LinkedFaceSaveGate.revertOverlay(
            id: "ivy",
            written: failedEntry,
            previous: nil,
            mapWasNil: true,
            hasStore: false,
            readMemory: { BotDeviceState() },
            writeMemory: { _ in },
            persistStore: {},
            rebuildStore: {},
            readDisk: { RosterDisk.read(BotDeviceState.self, from: stateURL) },
            writeDiskUrgent: {
                dormantUrgent += 1
                RosterDisk.write($0, to: stateURL, urgent: true)
            }
        )
        #expect(dormantUrgent == 1)
        RosterDiskWriter.shared.flush()
        #expect(RosterDisk.read(BotDeviceState.self, from: stateURL)?.headOverlay == nil)
    }

    // MARK: - M-18: Interrupted drawer dismissal returns false (clearing switching, skipping navigation)

    #if !targetEnvironment(macCatalyst)
    @Test func interruptedDrawerCloseReportsFalseAndNormalCloseReportsTrue() async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        let host = DrawerLauncher()
        window.rootViewController = host
        window.makeKeyAndVisible()
        let app = AppModel()
        let links = LinkedBots(app)
        let sourceAccount = FakeOpenClawNativeClient().account
        let source = LinkedBots.Source(account: sourceAccount, title: "Demo · OpenClaw", signedIn: true)
        let otto = Bot(id: "otto", name: "Otto", role: nil, preview: nil, lastActive: nil, isWorking: false, unread: false,
                       pinned: false, pinOrder: nil, sectionName: nil, hidden: false, canonicalSessionId: "agent:otto:main", head: nil)
        let row = LinkedBotRow(destination: "dest-demo", key: ScopedBotKey(accountId: sourceAccount.id, profile: "otto"),
                               openClaw: true, bot: otto)
        let chat = LinkedBotChat(links: links, source: source, row: row, readOnly: false)
        let directory = LinkedChatDirectory(model: chat, origin: host)
        let drawer = PhoneBotChatsDrawer(launcher: host, app: app, linked: directory)
        defer {
            drawer.dismissImmediately()
            window.isHidden = true
            withExtendedLifetime(app) {}
        }

        // Interrupted close fires callback with false exactly once.
        drawer.showChats(profile: "otto")
        var outcomes: [Bool] = []
        let started = drawer.closeLinked { outcomes.append($0) }
        #expect(started)
        // Second close while closing is refused.
        #expect(!drawer.closeLinked { outcomes.append($0) })
        drawer.dismissImmediately()
        #expect(outcomes == [false])

        // Normal close ignores an ongoing dismissal pan started before commitment (never reopens).
        drawer.showChats(profile: "otto")
        var normal: [Bool] = []
        let pan = AuditPanGestureRecognizer()
        pan.fakeState = .began
        drawer.handleDismissPan(pan)
        #expect(drawer.closeLinked { normal.append($0) })
        pan.fakeState = .changed
        pan.fakeTranslation = CGPoint(x: -200, y: 0)
        drawer.handleDismissPan(pan)
        pan.fakeState = .ended
        pan.fakeVelocity = CGPoint(x: -1200, y: 0)
        drawer.handleDismissPan(pan)
        for _ in 0..<80 where normal.isEmpty { try? await Task.sleep(for: .milliseconds(25)) }
        #expect(normal == [true])
    }
    #endif

    // MARK: - H-12: Desktop observe releases observer when liveSocket throws, on cancel, and while gateway locked

    @Test func desktopObserveReleasesObserverWhenCancelledAndAllowsLockedReleaseOfOwnedObserverOnly() async throws {
        // 1. Cancelling caller while desktop.observe awaits reply still releases abandoned observer exactly once.
        let entered = Locked(false)
        let obsCont = Locked<CheckedContinuation<JSONValue, Never>?>(nil)
        let fake = FakeOpenClawNativeClient()
        fake.on("desktop.observe") { _, _ in
            entered.set(true)
            return await withCheckedContinuation { continuation in
                obsCont.set(continuation)
            }
        }
        fake.on("desktop.release") { _, _ in ["ok": true] }
        let model = OpenClawLiveWorkspaceModel(client: fake, account: fake.account)
        model.handshake = fake.openClawHandshake
        let task = Task { await model.observeDesktop() }
        for _ in 0..<80 where !entered.value { try? await Task.sleep(for: .milliseconds(10)) }
        #expect(entered.value)
        task.cancel()
        obsCont.mutate { c -> CheckedContinuation<JSONValue, Never>? in
            defer { c = nil }
            return c
        }?.resume(returning: ["wsPath": "/desktop/ws?token=abandoned", "transport": "rfb", "control": true])
        await task.value
        let abandonedReleases = fake.recordedCalls.filter { $0.method == "desktop.release" }
        #expect(abandonedReleases.count == 1)
        #expect(abandonedReleases[0].params["wsPath"]?.string == "/desktop/ws?token=abandoned")
        #expect(model.desktopDisplay == nil)

        // 2. Gateway lock permits desktop.release ONLY for an observer acquired by this client.
        let server = try AuditClawServer(hello: [
            "type": "hello-ok", "protocol": 4,
            "server": ["version": "2026.12.17", "connId": "c-desk"],
            "features": ["methods": ["desktop.observe", "desktop.release"], "events": []],
            "auth": ["role": "operator", "scopes": ["operator.read", "operator.write", "operator.admin"]],
        ])
        defer { server.stop() }
        let stored = StoredAccount(
            url: "http://127.0.0.1:\(server.port)", username: StoredAccount.openClawUsername,
            label: "Otto Demo", engine: .openclaw,
            openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
        )
        let tag = UUID().uuidString
        let live = OpenClawGatewayClient(stored: stored, vault: AccountVault(service: "test.audit.\(tag)", signedOutKey: "test.audit.so.\(tag)"))
        defer {
            GatewayLock.set(false, key: stored.key)
            live.shutdown()
        }
        for _ in 0..<80 where !live.openClawHandshake.isPopulated { try? await Task.sleep(for: .milliseconds(25)) }
        try #require(live.openClawHandshake.isPopulated)
        _ = try await live.openClawNativeRequest("desktop.observe", params: ["source": ["kind": "host"]], timeout: .seconds(5))
        GatewayLock.set(true, key: stored.key)
        await #expect(throws: RPCError.self) {
            _ = try await live.openClawNativeRequest("desktop.release", params: ["wsPath": "/desktop/ws?token=foreign-99"], timeout: .seconds(5))
        }
        _ = try await live.openClawNativeRequest("desktop.release", params: ["wsPath": "/desktop/ws?token=own-1"], timeout: .seconds(5))
        #expect(server.callCount("desktop.release") == 1)
        #expect(server.last("desktop.release")?["wsPath"]?.string == "/desktop/ws?token=own-1")
    }

    // MARK: - H-12: Desktop observe releases observer when liveSocket throws

    @Test func desktopObserveReleasesObserverWhenLiveSocketThrows() async {
        let client = FakeOpenClawNativeClient()
        client.on("desktop.observe") { _, _ in
            ["wsPath": "/desktop/ws?token=demo-tok", "transport": "rfb", "control": true]
        }
        client.on("desktop.release") { _, _ in ["ok": true] }
        let model = OpenClawLiveWorkspaceModel(client: client, account: client.account)
        model.handshake = client.openClawHandshake
        await model.observeDesktop()
        let releases = client.recordedCalls.filter { $0.method == "desktop.release" }
        #expect(releases.count == 1)
        #expect(releases[0].params["wsPath"]?.string == "/desktop/ws?token=demo-tok")
        #expect(model.desktopDisplay == nil)
        #expect(model.errorMessage != nil)
        // Calling releaseDesktopIfActive again must NOT release a second time (desktopWsPath was never published).
        await model.releaseDesktopIfActive()
        #expect(client.recordedCalls.filter { $0.method == "desktop.release" }.count == 1)
    }

    // MARK: - M-16: Real RunJobIntent.checkAccount TOCTOU validation & invalid defaultId

    @Test func runJobIntentChecksAccountFingerprintScopesAndDefaultId() async {
        let keyA = OpenClawDeviceIdentity.generatePrivateKey()
        let keyB = OpenClawDeviceIdentity.generatePrivateKey()
        let pinA = OpenClawCertificate.normalize(Self.sampleHex)
        let pinB = OpenClawCertificate.normalize(String(repeating: "cd", count: 32))
        func account(key: Data = keyA, scopes: [String]? = ["operator.read", "operator.write"], pin: String? = pinA) -> StoredAccount {
            var creds = OpenClawCredentials(token: "demo-token", devicePrivateKey: key, clientId: "openclaw-ios")
            creds.operatorScopes = scopes
            creds.tlsFingerprint = pin
            return StoredAccount(
                url: "https://claw.tail1234.ts.net",
                username: StoredAccount.openClawUsername,
                label: "Otto Demo",
                engine: .openclaw,
                openclaw: creds
            )
        }
        let stored = account()
        #expect(throws: Never.self) { try RunJobIntent.checkAccount(stored: stored, current: stored) }
        #expect(throws: AskBotError.self) { try RunJobIntent.checkAccount(stored: stored, current: nil) }
        #expect(throws: AskBotError.self) { try RunJobIntent.checkAccount(stored: stored, current: account(pin: pinB)) }
        #expect(throws: AskBotError.self) { try RunJobIntent.checkAccount(stored: stored, current: account(pin: nil)) }
        #expect(throws: AskBotError.self) { try RunJobIntent.checkAccount(stored: stored, current: account(scopes: ["operator.read"])) }
        #expect(throws: AskBotError.self) { try RunJobIntent.checkAccount(stored: stored, current: account(key: keyB)) }

        let client = FakeOpenClawNativeClient()
        client.on("cron.get") { _, _ in ["job": ["id": "j1"]] }
        client.on("agents.list") { _, _ in ["defaultId": "-bad", "agents": []] }
        let record = JobShortcutRecord(key: "-bad|j1", id: "j1", owner: "-bad", name: "Daily", account: client.account.id)
        await #expect(throws: AskBotError.self) {
            _ = try await RunJobIntent.runOpenClaw(record, wait: false, client: client, checkAccount: {
                try RunJobIntent.checkAccount(stored: stored, current: stored)
            })
        }
        #expect(!client.recordedCalls.contains { $0.method == "cron.run" })
    }

    // MARK: - L-2: OpenClaw 64-char IDs and literal "all"/"default"

    @Test func shareRulesAndLinkedDirectoryMatchOpenClawAgentRules() throws {
        let max64 = String(repeating: "a", count: 64)
        #expect(ShareRules.validOpenClawAgentID(max64))
        #expect(ShareRules.validOpenClawAgentID("all"))
        #expect(ShareRules.validOpenClawAgentID("default"))
        #expect(!ShareRules.validOpenClawAgentID(max64 + "a"))
        #expect(!ShareRules.validOpenClawAgentID("ivy.v2"))
        #expect(!ShareRules.validOpenClawAgentID("-ops"))
        #expect(ShareRules.validProfile("ivy.v2-x_1"))
        #expect(!ShareRules.openClawSession("agent:ivy.v2:main", profile: "ivy.v2"))
        #expect(!ShareRules.openClawSession("agent:\(max64)a:main", profile: max64 + "a"))
        #expect(ShareRules.openClawSession("agent:all:main", profile: "all"))
        #expect(ShareRules.openClawSession("agent:default:main", profile: "default"))

        let bots = [
            Bot(id: "all", name: "AllBot", role: nil, preview: nil, lastActive: nil, isWorking: false, unread: false,
                pinned: false, pinOrder: nil, sectionName: nil, hidden: false, canonicalSessionId: "agent:all:main", head: nil),
            Bot(id: "ivy.v2", name: "Dotted", role: nil, preview: nil, lastActive: nil, isWorking: false, unread: false,
                pinned: false, pinOrder: nil, sectionName: nil, hidden: false, canonicalSessionId: "agent:ivy.v2:main", head: nil),
        ]
        #expect(ShareRosterRows.rows(bots, openClaw: true).map(\.profile) == ["all"])

        _ = try LinkedSessionDirectory.parse(["sessions": []], profile: "all", primary: "agent:all:main", engine: .openclaw)
        _ = try LinkedSessionDirectory.parse(["sessions": []], profile: "default", primary: "agent:default:main", engine: .openclaw)
    }

    // MARK: - L-3 & L-5: Production Approvals fallback & More routes / pins / search / Back

    @Test func productionApprovalsFallbackAndMorePlacementRoutes() async throws {
        // L-3: Build ApprovalItem through production FavoritesLiveModel.openApprovals(_:secondary:combined:roster:).
        let server = try AuditClawServer(hello: [
            "type": "hello-ok", "protocol": 4,
            "server": ["version": "2026.12.17", "connId": "c-appr"],
            "features": ["methods": ["agents.list"], "events": []],
            "auth": ["role": "operator", "scopes": ["operator.read", "operator.approvals"]],
        ])
        defer { server.stop() }
        let tag = UUID().uuidString
        let live = OpenClawGatewayClient(
            stored: StoredAccount(
                url: "http://127.0.0.1:\(server.port)", username: StoredAccount.openClawUsername,
                label: "Otto Demo", engine: .openclaw,
                openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(), clientId: "openclaw-ios")
            ),
            vault: AccountVault(service: "test.audit.\(tag)", signedOutKey: "test.audit.so.\(tag)")
        )
        defer { live.shutdown() }
        for _ in 0..<80 where !live.openClawHandshake.isPopulated { try? await Task.sleep(for: .milliseconds(25)) }
        try #require(live.openClawHandshake.isPopulated)

        let center = ServerRequestCenter(client: live, autoStart: false)
        let route = ApprovalSocket.Route(session: "agent:otto:main", profile: "otto")
        center.receive(GatewayEvent(
            type: LocalEvent.serverRequest,
            sessionId: "agent:otto:main",
            payload: [
                "id": "appr-1",
                "method": "approval",
                "params": [
                    "request_id": "req-1",
                    "session_id": "agent:otto:main",
                    "profile": "otto",
                    "command": "echo demo",
                ],
            ],
            route: route
        ))
        let otto = Bot(id: "otto", name: "Otto", role: nil, preview: nil, lastActive: nil, isWorking: false, unread: false,
                       pinned: false, pinOrder: nil, sectionName: nil, hidden: false, canonicalSessionId: "agent:otto:main", head: nil)
        let model = FavoritesLiveModel()
        let items = model.openApprovals(center, secondary: false, combined: false, roster: [otto])
        let first = try #require(items.first)
        #expect(first.respondInOpenClaw)
        #expect(first.approvalTarget == nil)
        #expect(FavoriteApprovalsCard.fallbackText(for: first) == "Respond in OpenClaw")

        var hermesFallback = first
        hermesFallback.respondInOpenClaw = false
        #expect(FavoriteApprovalsCard.fallbackText(for: hermesFallback) == "Status unconfirmed. Open chat to review.")

        // L-5: Neither memory-import nor portals is classified as Settings setup; both live in More.
        let dir = SettingsDirectory(openClaw: true, connected: true, hasConfig: false)
        let allSettings = dir.groups.flatMap(\.items)
        #expect(!allSettings.contains(.openClaw("memory-import")))
        #expect(!allSettings.contains(.openClaw("portals")))
        #expect(!SettingsDirectory.isSetupPage("openclaw-memory-import"))
        #expect(!SettingsDirectory.isSetupPage("openclaw-portals"))

        // Stable tab tags (1-tap pinned route): gbrain stays immediately after openclaw-memory-import; portals appended.
        #expect(TabChoice.page(PluginCatalogEntry.gbrainRowID).tag == TabChoice.page("openclaw-memory-import").tag + 1)
        #expect(TabChoice.page("openclaw-portals").tag > TabChoice.page(PluginCatalogEntry.gbrainRowID).tag)
        #expect(TabChoice.pageIDs.contains("openclaw-portals"))
        #expect(TabChoice.pageIDs.contains("openclaw-memory-import"))
        #expect(TabOrderPage.fallback("openclaw-portals").title == OpenClawPageTitle.portals)
        #expect(TabOrderPage.fallback("openclaw-portals").symbol == "globe")

        // Direct search resolves "Portals" uniquely even when "openclaw-systems" is registered and not excluded.
        let moreRows = [
            MoreSearch.Item(id: "openclaw-portals", title: OpenClawPageTitle.portals,
                            keywords: MoreSearch.pageKeywords["openclaw-portals"] ?? []),
            MoreSearch.Item(id: "openclaw-systems", title: OpenClawPageTitle.systems,
                            keywords: MoreSearch.pageKeywords["openclaw-systems"] ?? []),
            MoreSearch.Item(id: "openclaw-memory-import", title: OpenClawPageTitle.memoryImport,
                            keywords: MoreSearch.pageKeywords["openclaw-memory-import"] ?? []),
        ]
        let settings = SettingsSearch.openClawIndex(
            connected: true,
            excludingMoreIDs: ["openclaw-portals", "openclaw-memory-import"]
        )
        for (query, expectedID) in [("Portals", "openclaw-portals"), ("localhost", "openclaw-portals"),
                                    ("Memory Import", "openclaw-memory-import"), ("backfill", "openclaw-memory-import")] {
            let hits = MoreSearch.results(query: query, pages: moreRows, bots: [], sessions: [], settings: settings, actions: [])
            #expect(hits.map(\.kind) == [.goTo], "query=\(query)")
            #expect(hits.first?.rows.map(\.id) == [expectedID], "query=\(query)")
        }
        let settingsPortals = SettingsSearch.results("Portals", in: SettingsSearch.openClawPages)
        #expect(settingsPortals.map(\.target) == [.root("openclaw:portals")])
        let pinnedPortals = MoreSearch.Item(
            id: "tab-page-openclaw-portals", title: OpenClawPageTitle.portals, detail: "Tab",
            keywords: MoreSearch.pageKeywords["openclaw-portals"] ?? [], tabPageID: "openclaw-portals"
        )
        let pinHits = MoreSearch.results(query: "Portals", pages: [pinnedPortals], bots: [], sessions: [], settings: settings, actions: [])
        #expect(pinHits.map(\.kind) == [.goTo])
        #expect(pinHits.first?.rows.map(\.id) == ["tab-page-openclaw-portals"])

        // 2-tap More -> destination push and Back return to More root.
        let root = UIViewController()
        root.title = "More"
        let nav = UINavigationController(rootViewController: root)
        let portalsVC = OpenClawSystemsWorktreesScreen.make(client: live, account: live.account, initialTab: .portals)
        nav.pushViewController(portalsVC, animated: false)
        #expect(nav.topViewController === portalsVC)
        nav.popViewController(animated: false)
        #expect(nav.topViewController === root)

        let importVC = OpenClawMemoryImportScreen.make(client: live, account: live.account, bots: [otto])
        nav.pushViewController(importVC, animated: false)
        #expect(nav.topViewController === importVC)
        nav.popViewController(animated: false)
        #expect(nav.topViewController === root)
    }
}

private nonisolated final class AuditKeychain: ShareKeychainStore, Sendable {
    private let data: Locked<Data?>
    init(_ data: Data?) { self.data = Locked(data) }
    func read() throws -> Data? { data.value }
    func update(_ data: Data) throws { self.data.set(data) }
}

private final class AuditPanGestureRecognizer: UIPanGestureRecognizer {
    var fakeState: UIGestureRecognizer.State = .possible
    var fakeTranslation: CGPoint = .zero
    var fakeVelocity: CGPoint = .zero
    override var state: UIGestureRecognizer.State {
        get { fakeState }
        set { fakeState = newValue }
    }
    override func translation(in view: UIView?) -> CGPoint { fakeTranslation }
    override func velocity(in view: UIView?) -> CGPoint { fakeVelocity }
}

private nonisolated final class DummyChallengeSender: NSObject, URLAuthenticationChallengeSender {
    func use(_ credential: URLCredential, for challenge: URLAuthenticationChallenge) {}
    func continueWithoutCredential(for challenge: URLAuthenticationChallenge) {}
    func cancel(_ challenge: URLAuthenticationChallenge) {}
}

private nonisolated final class AuditClawServer: @unchecked Sendable {
    let port: UInt16
    private let hello: JSONValue
    private let listener: NWListener
    private let queue = DispatchQueue(label: "hq.tests.audit.openclaw")
    private var connections: [NWConnection] = []
    private struct ServerState {
        var connects = 0
        var calls: [(String, JSONValue)] = []
        var failChat = false
        var holdChat = false
        var failHeldChat = false
        var held: (NWConnection, JSONValue)?
    }
    private let state = Locked(ServerState())
    private let heldReady = DispatchSemaphore(value: 0)

    var connectCount: Int { state.value.connects }
    var callMethods: [String] { state.value.calls.map(\.0) }
    func callCount(_ method: String) -> Int { state.value.calls.filter { $0.0 == method }.count }
    func last(_ method: String) -> JSONValue? { state.value.calls.last { $0.0 == method }?.1 }

    func holdChatSend(failWhenReleased: Bool) {
        state.mutate { $0.holdChat = true; $0.failHeldChat = failWhenReleased; $0.held = nil }
    }

    var isChatSendHeld: Bool { state.value.held != nil }

    func releaseHeldChatSend() {
        let pending = state.mutate { s -> (NWConnection, JSONValue, Bool)? in
            guard let (conn, id) = s.held else { return nil }
            s.held = nil
            s.holdChat = false
            return (conn, id, s.failHeldChat)
        }
        guard let (conn, id, shouldFail) = pending else { return }
        if shouldFail {
            send(conn, ["type": "res", "id": id, "ok": false, "error": ["code": "INTERNAL", "message": "try again"]])
        } else {
            send(conn, ["type": "res", "id": id, "ok": true, "payload": ["ok": true, "runId": "run-held"]])
        }
    }

    init(hello: JSONValue) throws {
        self.hello = hello
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        let up = DispatchSemaphore(value: 0)
        let bound = Locked<UInt16>(0)
        let incoming = Locked<(@Sendable (NWConnection) -> Void)?>(nil)
        listener.stateUpdateHandler = { [weak listener] state in
            if case .ready = state { bound.set(listener?.port?.rawValue ?? 0); up.signal() }
            if case .failed = state { up.signal() }
        }
        listener.newConnectionHandler = { incoming.value?($0) }
        listener.start(queue: queue)
        _ = up.wait(timeout: .now() + 3)
        port = bound.value
        guard port != 0 else { listener.cancel(); throw GatewayFailure.offline }
        incoming.set { [weak self] connection in self?.accept(connection) }
    }

    func stop() {
        listener.cancel()
        queue.sync {
            connections.forEach { $0.cancel() }
            connections.removeAll()
        }
    }

    private func accept(_ connection: NWConnection) {
        connections.append(connection)
        connection.start(queue: queue)
        upgrade(connection, Data())
    }

    private func upgrade(_ connection: NWConnection, _ held: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            let buffer = held + data
            guard let end = buffer.range(of: Data("\r\n\r\n".utf8)) else { self.upgrade(connection, buffer); return }
            let key = String(decoding: buffer[..<end.lowerBound], as: UTF8.self).split(separator: "\r\n")
                .first { $0.lowercased().hasPrefix("sec-websocket-key:") }?
                .split(separator: ":", maxSplits: 1).last.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
            let head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
            connection.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
            self.send(connection, ["type": "event", "event": "connect.challenge", "payload": ["nonce": "n-audit", "ts": 1_770_000_000_000]])
            self.read(connection, Data(buffer[end.upperBound...]))
        }
    }

    private func read(_ connection: NWConnection, _ held: Data) {
        var buffer = held
        while let (opcode, payload, size) = Self.frame(buffer) {
            buffer = Data(buffer.dropFirst(size))
            if opcode == 0x8 { connection.cancel(); return }
            guard opcode == 0x1, let root = try? JSONValue.parse(payload), root["type"]?.string == "req" else { continue }
            let method = root["method"]?.string ?? "", params = root["params"] ?? .object([:])
            let id = root["id"] ?? .null
            enum Action { case reply, fail, hold }
            let action = state.mutate { s -> Action in
                if method == "connect" { s.connects += 1 }
                s.calls.append((method, params))
                if method == "chat.send" && s.holdChat { s.held = (connection, id); return .hold }
                if method == "chat.send" && s.failChat { s.failChat = false; return .fail }
                return .reply
            }
            if action == .hold { heldReady.signal(); continue }
            if action == .fail {
                send(connection, ["type": "res", "id": id, "ok": false, "error": ["code": "INTERNAL", "message": "try again"]])
                continue
            }
            let reply: JSONValue = switch method {
            case "connect": hello
            case "agents.list":
                ["defaultId": "otto", "mainKey": "main",
                 "agents": [
                     ["id": "otto", "model": "openai/gpt-5.5"],
                     ["id": "default", "model": "anthropic/claude-opus-4"],
                     ["id": "all", "model": "google/gemini-2.5-pro"],
                 ]]
            case "desktop.observe": ["wsPath": "/desktop/ws?token=own-1", "transport": "rfb", "control": true]
            case "desktop.release": ["ok": true]
            case "sessions.create": ["ok": true, "key": params["key"] ?? "agent:otto:hq-1"]
            case "agents.update": ["ok": true, "agentId": params["agentId"] ?? "otto"]
            case "agents.files.get": ["file": ["name": "SOUL.md", "content": "Demo"]]
            case "agents.files.set": ["ok": true, "agentId": params["agentId"] ?? "otto"]
            case "skills.status": ["skills": []]
            case "sessions.usage": ["sessions": []]
            case "usage.cost": ["totalCost": 0]
            case "chat.send": ["ok": true, "runId": "run-1"]
            default: [:]
            }
            send(connection, ["type": "res", "id": id, "ok": true, "payload": reply])
        }
        let rest = buffer
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            self.read(connection, rest + data)
        }
    }

    private func send(_ connection: NWConnection, _ message: JSONValue) {
        guard let body = try? message.encoded() else { return }
        var frame = Data([0x81])
        if body.count < 126 { frame.append(UInt8(body.count)) } else {
            frame.append(contentsOf: [126, UInt8(body.count >> 8 & 0xff), UInt8(body.count & 0xff)])
        }
        connection.send(content: frame + body, completion: .contentProcessed { _ in })
    }

    private static func frame(_ data: Data) -> (opcode: UInt8, payload: Data, size: Int)? {
        let bytes = [UInt8](data)
        guard bytes.count >= 2 else { return nil }
        var length = Int(bytes[1] & 0x7f), at = 2
        let wide = length == 126 ? 2 : length == 127 ? 8 : 0
        if wide > 0 {
            guard bytes.count >= at + wide else { return nil }
            length = bytes[at..<(at + wide)].reduce(0) { $0 << 8 | Int($1) }
            at += wide
        }
        let mask = bytes[1] & 0x80 != 0 ? 4 : 0
        guard bytes.count >= at + mask + length else { return nil }
        var payload = Array(bytes[(at + mask)..<(at + mask + length)])
        if mask > 0 { for index in payload.indices { payload[index] ^= bytes[at + index % 4] } }
        return (bytes[0] & 0x0f, Data(payload), at + mask + length)
    }
}
