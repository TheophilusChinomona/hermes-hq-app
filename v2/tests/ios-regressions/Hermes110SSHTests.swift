import CryptoKit
import Foundation
import Testing
@testable import HermesHQNative

/// Hermes 1.1.0 and SSH: no page prints the session token any more, so the SSH sign-in reads the file Hermes leaves
/// for its own user. An older Hermes still answers with its page.
@Suite("Hermes110SSHTests", .serialized)
struct Hermes110SSHTests {
    nonisolated enum Page: Sendable { case token, withheld, missing }

    nonisolated static func fingerprint(_ token: String) -> String {
        String(SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined().prefix(16))
    }

    nonisolated static func record(_ token: String, port: Int, role: String = "serve", version: Int = 1, fingerprint: String? = nil) -> Data {
        Data("""
        {
          "role": "\(role)", "home": "/Users/me/.hermes", "pid": 4242, "host": "127.0.0.1", "port": \(port),
          "protocolVersion": \(version), "tokenFingerprint": "\(fingerprint ?? Self.fingerprint(token))", "profiles": ["default", "otto"]
        }
        """.utf8)
    }

    nonisolated static func printed(_ token: String, port: Int, role: String = "serve", fingerprint: String? = nil) -> Data {
        Data("\nhq-record \(role)\n".utf8) + record(token, port: port, role: role, fingerprint: fingerprint)
            + Data("\nhq-token\n\(token)\nhq-end\n".utf8)
    }

    // MARK: The file (pure)

    @Test func aTokenIsTakenOnlyWithItsOwnRecord() {
        let token = "tok-run-one-12345678"
        func read(_ record: Data, _ text: String = token, port: Int = 9119, role: String = "serve") -> String? {
            LoopbackSession.hostToken(record: record, token: text, port: port, role: role)
        }
        #expect(read(Self.record(token, port: 9119)) == token)
        #expect(read(Self.record(token, port: 9119), token + "\n") == token)
        #expect(read(Self.record(token, port: 9120)) == nil)
        #expect(read(Self.record(token, port: 9119, version: 2)) == nil)
        #expect(read(Self.record(token, port: 9119, role: "gateway")) == nil)
        #expect(read(Self.record(token, port: 9119, fingerprint: "0000000000000000")) == nil)
        #expect(read(Self.record("tok-run-two-87654321", port: 9119)) == nil)      // caught in the middle of a restart
        #expect(read(Data("not json".utf8)) == nil && read(Data("{}".utf8)) == nil)
        for bad in ["short", "has a space in it", "", String(repeating: "a", count: 513), "tok\u{7}12345678"] {
            #expect(read(Self.record(bad, port: 9119), bad) == nil)
        }
    }

    @Test func theServerOnTheTunnelsPortIsPicked() {
        let both = Self.printed("tok-serve-12345678", port: 9119) + Self.printed("tok-desk-12345678", port: 50123, role: "desktop-serve")
        #expect(LoopbackSession.hostToken(inOutput: both, port: 9119) == "tok-serve-12345678")
        #expect(LoopbackSession.hostToken(inOutput: both, port: 50123) == "tok-desk-12345678")
        #expect(LoopbackSession.hostToken(inOutput: both, port: 9120) == nil)
        #expect(LoopbackSession.hostToken(inOutput: Data(), port: 9119) == nil)
        // A greeting printed by the login shell is not part of it.
        #expect(LoopbackSession.hostToken(inOutput: Data("Welcome\n".utf8) + both, port: 9119) == "tok-serve-12345678")
    }

    @Test func theCommandIsConstantAndRefusesLinksAndSharedFiles() {
        let command = LoopbackSession.hostTokenCommand
        #expect(command.hasPrefix("sh -c '") && command.hasSuffix("'") && command.filter { $0 == "'" }.count == 2)
        #expect(!command.contains("\n") && command.contains("! -L") && command.contains("-r?-------*"))
        #expect(command.contains("HERMES_GATEWAY_LOCK_DIR") && command.contains("XDG_STATE_HOME") && command.contains("/.local/state"))
    }

    // MARK: Through the tunnel

    nonisolated final class Hermes: Sendable {
        let token = Locked("tok-run-one-12345678")
        let page = Locked(Page.withheld)
        let gated = Locked(false)
        let server: LoopbackHTTP

        init() throws {
            let token = self.token, page = self.page, gated = self.gated
            server = try LoopbackHTTP { request in
                switch (request.method, request.path) {
                case ("GET", "/"):
                    switch page.value {
                    case .token: return (200, Data("<script>window.__HERMES_SESSION_TOKEN__=\"\(token.value)\";</script>".utf8))
                    case .withheld: return (200, Data("<script>window.__HERMES_AUTH_REQUIRED__=\(gated.value);</script>".utf8))
                    case .missing: return (404, Data(#"{"detail":"Not Found"}"#.utf8))
                    }
                case ("GET", "/api/status"):
                    return (200, Data(#"{"version":"1.1.0","auth_required":\#(gated.value),"auth_providers":[],"auth_flows":[]}"#.utf8))
                case ("GET", "/api/auth/me"), ("GET", "/api/sessions"):
                    guard !gated.value, request.authorization == "Bearer " + token.value else { return (401, Data(#"{"detail":"Unauthorized"}"#.utf8)) }
                    return (200, Data(#"{"user_id":"local","provider":"loopback"}"#.utf8))
                default: return (404, Data(#"{"detail":"Not Found"}"#.utf8))
                }
            }
        }
    }

    @MainActor struct Bench {
        let ssh = SSHStandIn()
        let hermes: Hermes
        let target: SSHTarget
        let vault: AccountVault
        let tunnels = SSHTunnels(observesForeground: false)
        let identity: SSHIdentity
        let service: SignInService

        init(_ name: String) async throws {
            hermes = try Hermes()
            let port = Int(try await hermes.server.start())
            target = SSHTarget(host: "127.0.0.1", port: try ssh.start(), user: "tester", remotePort: port)
            vault = Fixtures.testVault("ssh110-\(name)")
            vault.removeAll()
            identity = SSHIdentity(service: "ai.hermes.hqnative.gateway.tests.ssh110-\(name)")
            identity.remove()
            service = SignInService(store: AccountStore(vault: vault), tunnels: tunnels, identity: identity)
        }

        func publish(_ token: String? = nil, port: Int? = nil, fingerprint: String? = nil) {
            ssh.printHostFile(Hermes110SSHTests.printed(token ?? hermes.token.value, port: port ?? target.remotePort, fingerprint: fingerprint))
        }

        func signIn() async throws -> GatewayAccount {
            try await service.signInOverSSH(target, hostKey: ssh.hostKey, password: "open sesame")
        }

        var filesRead: Int { ssh.commands.count { $0 == LoopbackSession.hostTokenCommand } }

        func end() {
            service.signOut()
            tunnels.stopAll()
            ssh.stop()
            hermes.server.stop()
            vault.removeAll()
            identity.remove()
        }
    }

    @MainActor @Test(arguments: [Page.withheld, .missing]) func aPageWithoutATokenFallsBackToTheFile(_ page: Page) async throws {
        let bench = try await Bench("file-\(page)")
        defer { bench.end() }
        bench.hermes.page.set(page)
        bench.publish()
        let account = try await bench.signIn()
        #expect(account.provider == LoopbackSession.provider)
        #expect(bench.vault.peek()?.nous?.accessToken == "tok-run-one-12345678")
        #expect(bench.hermes.server.requests.contains { $0.path == "/api/auth/me" && $0.authorization == "Bearer tok-run-one-12345678" })
    }

    @MainActor @Test func anOlderHermesIsStillReadFromItsPage() async throws {
        let bench = try await Bench("older")
        defer { bench.end() }
        bench.hermes.page.set(.token)
        _ = try await bench.signIn()
        #expect(bench.filesRead == 0 && bench.vault.peek()?.nous?.accessToken == "tok-run-one-12345678")
    }

    @MainActor @Test func aHermesWithItsOwnSignInNeverHasItsFileRead() async throws {
        let bench = try await Bench("gated")
        defer { bench.end() }
        bench.hermes.gated.set(true)
        bench.publish()
        await #expect(throws: GatewayFailure.sshGated) { _ = try await bench.signIn() }
        #expect(bench.filesRead == 0 && bench.vault.peek() == nil)
    }

    @MainActor @Test func aFileThatIsMissingOrNotItsOwnSaysSo() async throws {
        let bench = try await Bench("unreadable")
        defer { bench.end() }
        await #expect(throws: GatewayFailure.sshTokenUnreadable) { _ = try await bench.signIn() }
        bench.publish(port: 9)
        await #expect(throws: GatewayFailure.sshTokenUnreadable) { _ = try await bench.signIn() }
        bench.publish(fingerprint: "0123456789abcdef")
        await #expect(throws: GatewayFailure.sshTokenUnreadable) { _ = try await bench.signIn() }
        #expect(bench.vault.peek() == nil && !GatewayFailure.sshTokenUnreadable.isRejection)
        #expect(GatewayFailure.sshTokenUnreadable.message.contains("hermes dashboard --no-open"))
    }

    /// The upgrade itself: saved while the page still had the token, then Hermes restarts as 1.1.0. The saved gateway is
    /// kept while the file is missing, and carries on with the new token once it is there.
    @MainActor @Test func aSavedGatewaySurvivesTheUpgradeAndEachRestart() async throws {
        let bench = try await Bench("upgrade")
        defer { bench.end() }
        bench.hermes.page.set(.token)
        _ = try await bench.signIn()
        let saved = try #require(bench.vault.peek())
        let base = try #require(URL(string: saved.url))
        let transport = HTTPTransport(cookies: false, sshRoute: SSHTunnelRoute(tunnels: bench.tunnels, savedLocalPort: try #require(saved.ssh?.localPort)))
        defer { transport.invalidate() }
        let auth = GatewayAuth(stored: saved, base: base, transport: transport, vault: bench.vault, verified: true, tunnels: bench.tunnels)
        bench.hermes.page.set(.missing)
        bench.hermes.token.set("tok-run-two-87654321")
        await #expect(throws: (any Error).self) { _ = try await auth.mintTicket(timeout: .seconds(8)) }
        #expect(await auth.rejection == nil && bench.vault.peek()?.hasSession == true)
        bench.publish()
        // A failed renewal rests a moment before the next one may ask.
        var ticket: String?
        for _ in 0..<40 where ticket == nil {
            ticket = try? await auth.mintTicket(timeout: .seconds(8))
            if ticket == nil { try await Task.sleep(for: .milliseconds(500)) }
        }
        #expect(ticket == LoopbackSession.ticket("tok-run-two-87654321"))
        #expect(bench.vault.peek()?.nous?.accessToken == "tok-run-two-87654321")
    }
}
