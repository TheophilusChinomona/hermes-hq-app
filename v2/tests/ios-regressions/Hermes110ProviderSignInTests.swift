import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes 1.1.0 provider sign-ins")
struct Hermes110ProviderSignInTests {
    private func json(_ text: String) throws -> JSONValue { try JSONValue.parse(Data(text.utf8)) }

    private func entry(_ provider: String, _ status: String, at: Double, reason: String? = nil, profile: String? = nil) throws -> ProviderAuthEntry {
        var value: [String: JSONValue] = ["provider": .string(provider), "provider_label": .string(provider.capitalized),
                                          "status": .string(status), "cli_command": "hermes auth add", "checked_at": .number(at)]
        if let reason { value["reason"] = .string(reason) }
        if let profile { value["profile"] = .string(profile) }
        return try #require(ProviderAuthEntry(.object(value)))
    }

    // MARK: Health

    @Test func anOlderEventNeverWins() throws {
        var state = ProviderAuthState()
        #expect(state.apply(try entry("nous", "stale", at: 20), account: "a"))
        #expect(!state.apply(try entry("nous", "healthy", at: 10), account: "a"))
        #expect(state.entry(account: "a", profile: nil, provider: "nous")?.expired == true)
        #expect(state.apply(try entry("nous", "healthy", at: 30), account: "a"))
        #expect(state.entry(account: "a", profile: nil, provider: "nous")?.line == nil)
    }

    @Test func absentLeavesItsTimeBehind() throws {
        var state = ProviderAuthState()
        state.apply(try entry("nous", "stale", at: 20), account: "a")
        state.apply(try entry("nous", "absent", at: 25), account: "a")
        #expect(state.entry(account: "a", profile: nil, provider: "nous") == nil)
        #expect(!state.apply(try entry("nous", "stale", at: 22), account: "a"))
        #expect(state.entry(account: "a", profile: nil, provider: "nous") == nil)
    }

    @Test func aFullReadKeepsWhatAnEventSaidMeanwhile() throws {
        var state = ProviderAuthState()
        state.apply(try entry("nous", "stale", at: 10), account: "a")
        state.apply(try entry("anthropic", "stale", at: 10), account: "a")
        state.apply(try entry("nous", "stale", at: 10), account: "b")
        state.apply(try entry("nous", "stale", at: 10, profile: "otto"), account: "a")
        let before = state.checkedAt
        state.apply(try entry("anthropic", "stale", at: 12), account: "a")
        state.hydrate([], account: "a", profile: nil, before: before)
        #expect(state.entry(account: "a", profile: nil, provider: "nous") == nil)
        #expect(state.entry(account: "a", profile: nil, provider: "anthropic") != nil)
        #expect(state.entry(account: "b", profile: nil, provider: "nous") != nil)
        #expect(state.entry(account: "a", profile: "otto", provider: "nous") != nil)
    }

    @Test func unreachableIsNotExpired() throws {
        let unchecked = try entry("nous", "stale", at: 1, reason: "probe_unreachable")
        #expect(!unchecked.expired)
        #expect(unchecked.line == "Could not check")
        #expect(try entry("nous", "stale", at: 1).line == "Sign-in expired")
    }

    @Test @MainActor func olderGatewayShowsNothing() async {
        let client = BotsFakeGatewayClient()   // answers -32601 to an unknown method
        let health = ProviderAuthHealth()
        await health.read(client, account: "a")
        #expect(health.state == ProviderAuthState())
        #expect(client.calls("provider.auth.status").count == 1)
    }

    @Test @MainActor func refreshSaysWhatHappened() async {
        let client = BotsFakeGatewayClient()
        let health = ProviderAuthHealth()
        client.on("provider.auth.refresh") { params in
            ["health": ["provider": params["provider"] ?? .null, "provider_label": "Nous", "status": "healthy", "cli_command": "x", "checked_at": 5]]
        }
        #expect(await health.refresh(client, account: "a", profile: "otto", provider: "nous") == nil)
        #expect(client.calls("provider.auth.refresh").first?.params["profile"]?.string == "otto")
        client.on("provider.auth.refresh") { _ in
            ["health": ["provider": "nous", "provider_label": "Nous", "status": "stale", "cli_command": "x", "checked_at": 6]]
        }
        #expect(await health.refresh(client, account: "a", profile: nil, provider: "nous") != nil)
        #expect(health.entry(account: "a", provider: "nous")?.expired == true)
    }

    // MARK: Which sign-ins HQ offers

    @Test func onlyWhatTheGatewayCanRun() throws {
        func row(_ text: String) throws -> OAuthProviderRow { try #require(OAuthProviderRow(json(text))) }
        #expect(try row(#"{"id":"nous","flow":"device_code"}"#).signsInHere)
        #expect(try row(#"{"id":"demo","flow":"pkce"}"#).signsInHere)
        #expect(try row(#"{"id":"demo","flow":"external","cli_login":{"accounts":true}}"#).cliLoginAccounts)
        #expect(try !row(#"{"id":"demo","flow":"external","cli_command":"demo login"}"#).signsInHere)
        let missing = try row(#"{"id":"demo","flow":"external","cli_login":{"accounts":false},"cli_missing":"Install the demo app first."}"#)
        #expect(!missing.signsInHere)
        #expect(missing.cliMissing == "Install the demo app first.")
    }

    // MARK: The sheet's steps

    private func started(_ text: String) throws -> ProviderSignInProgress { ProviderSignInProgress(try #require(OAuthStartSession(json(text)))) }

    @Test func deviceCodeShowsItsCode() throws {
        let progress = try started(#"{"session_id":"s1","flow":"device_code","user_code":"ABCD-1234","verification_url":"https://example.com/device","expires_in":600,"poll_interval":5}"#)
        #expect(progress.flow == .deviceCode)
        #expect(!progress.flow.takesCode)
        #expect(progress.page == "https://example.com/device")
        #expect(progress.userCode == "ABCD-1234")
        #expect(progress.every == 5)
        #expect(progress.lifetime == 600)
    }

    @Test func commandLinePageArrivesLater() throws {
        var progress = try started(#"{"session_id":"s1","flow":"cli_login","expires_in":900,"poll_interval":1}"#)
        #expect(progress.page == nil)
        #expect(progress.every == 2)
        #expect(!progress.take(OAuthPollResult(try json(#"{"status":"pending","auth_url":null}"#))))
        #expect(progress.take(OAuthPollResult(try json(#"{"status":"pending","auth_url":"https://example.com/login"}"#))))
        #expect(!progress.take(OAuthPollResult(try json(#"{"status":"pending","auth_url":"https://example.com/login","cli_message":"Invalid code"}"#))))
        #expect(progress.note == "Invalid code")
        #expect(progress.end == nil)
        _ = progress.take(OAuthPollResult(try json(#"{"status":"approved"}"#)))
        #expect(progress.end == .signedIn)
    }

    @Test func failureUsesTheGatewaysWords() throws {
        var progress = try started(#"{"session_id":"s1","flow":"cli_login"}"#)
        _ = progress.take(OAuthPollResult(try json(#"{"status":"error","error_message":"The account has no plan."}"#)))
        #expect(progress.end == .failed("The account has no plan."))
        progress = try started(#"{"session_id":"s1","flow":"device_code"}"#)
        _ = progress.take(OAuthPollResult(try json(#"{"status":"expired"}"#)))
        #expect(progress.end == .failed(ProviderSignInProgress.timedOut))
    }

    @Test func aPageThatIsNotSecureIsNeverOpened() throws {
        var progress = try started(#"{"session_id":"s1","flow":"cli_login"}"#)
        #expect(!progress.take(OAuthPollResult(try json(#"{"status":"pending","auth_url":"http://localhost:9000/cb"}"#))))
        #expect(progress.page == nil)
    }

    // MARK: Several accounts

    @Test func requestsNameTheAccount() async throws {
        let client = BotsFakeGatewayClient()
        client.onREST { method, path, _, _ in
            path.hasSuffix("/start") ? Data(#"{"session_id":"s1","flow":"cli_login"}"#.utf8)
                : method == "GET" ? Data(#"{"provider":"demo","accounts":[{"id":"x1","label":"Work","state":"signed_out","can_sign_in":true}]}"#.utf8)
                : Data(#"{"ok":true}"#.utf8)
        }
        let api = GatewaySettingsAPI(client: client)
        _ = try await api.startOAuthLogin("demo", account: "new")
        _ = try await api.startOAuthLogin("demo", account: "x1")
        _ = try await api.startOAuthLogin("demo")
        let bodies = try client.restCalls.map { try JSONValue.parse($0.body ?? Data("{}".utf8))["account"]?.string }
        #expect(bodies == ["new", "x1", nil])
        let logins = try #require(try await api.providerLogins("demo"))
        #expect(logins.first?.offersSignIn == true)
        try await api.removeProviderLogin("demo", account: "x1")
        let last = try #require(client.restCalls.last)
        #expect(last.method == "DELETE")
        #expect(last.path == "/api/providers/oauth/demo/accounts/x1")
        #expect(last.query.contains(URLQueryItem(name: "profile", value: "default")))
    }

    @Test func olderGatewayHasNoAccountList() async throws {
        let client = BotsFakeGatewayClient()
        client.onREST { _, _, _, _ in throw HTTPError(status: 404, body: nil) }
        #expect(try await GatewaySettingsAPI(client: client).providerLogins("demo") == nil)
    }

    @Test func noAccountIsListedTwice() throws {
        let pool = CredentialPoolSupport.accountViews(
            providerId: "demo", entries: [CredentialPoolEntry(index: 1, id: "x1", label: "Work", authType: "oauth")], direction: .left)
        let logins = try json(#"[{"id":"x1","label":"Work","state":"signed_out","can_sign_in":true},{"id":"x2","label":"Home","state":"active"}]"#)
            .array?.compactMap { ProviderLoginAccount($0) } ?? []
        let merged = CredentialPoolSupport.merging(pool, logins: logins)
        #expect(merged.map(\.id) == ["x1", "x2"])
        #expect(merged[0].tone == .expired)
        #expect(merged[0].detailLine == "Signed out")
        #expect(!merged[0].isPrimary)
        #expect(merged[1].isPrimary)
        #expect(CredentialPoolSupport.merging(pool, logins: []) == pool)
    }
}
