// Proof tests for confirmed OpenClaw configuration bugs in the iPhone and iPad app. Each `bug_…` test asserts the
// correct behaviour, so it fails today and passes once the bug is fixed. Each `control_…` test runs the same setup on
// a neighbouring case that already works, so a `bug_…` failure next to a passing control comes from the bug.
//
// The models, views and clients are the app's own. Only the gateway is stubbed: `GatewayConfigBook` keeps a config in
// memory and answers `config.get` / `config.patch` by the gateway's own rules (JSON merge patch; null deletes a key; a
// patch that drops entries from a list is refused unless `replacePaths` names that list).

import CryptoKit
import Foundation
import Network
import SwiftUI
import Synchronization
import Testing
import UIKit
@testable import HermesHQNative

@MainActor
@Suite(.serialized)
struct ProofClawConfigTests {

    // MARK: r2-40 Sign-in options of a model provider

    /// The option as the gateway sends it: `id`, `brandId`, `label`, `kind`… and no `authChoice`.
    @Test func bug_r2_40_gatewaySignInOptionsAreOfferedAndStarted() async throws {
        let client = StubClawClient()
        client.on("models.authStatus") { _ in
            Self.signInStatus(option: [
                "id": "openai/chatgpt", "brandId": "openai", "label": "ChatGPT", "hint": "Sign in with your browser",
                "kind": "oauth", "featured": true,
            ])
        }
        client.on("models.authLogin") { _ in ["done": true, "status": "done"] }
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)

        // Wrong today: [] on both, so neither Connect a provider nor Add account lists a sign-in.
        #expect(model.capabilities.first?.loginOptions.map(\.label) == ["ChatGPT"])
        let provider = try #require(model.providers.first, "setup: the provider row is there")
        #expect(provider.loginOptions.map(\.label) == ["ChatGPT"])

        // Only reached once the option is listed: choosing it must start that sign-in on the gateway.
        guard let option = provider.loginOptions.first else { return }
        model.startProviderLogin(providerLabel: provider.displayName, option: option)
        await model.wizardModel?.start()
        #expect(client.calls("models.authLogin").first?["authChoice"] == "openai/chatgpt")
    }

    @Test func control_r2_40_anOptionThatCarriesAuthChoiceIsOfferedAndStarted() async throws {
        let client = StubClawClient()
        client.on("models.authStatus") { _ in
            Self.signInStatus(option: ["authChoice": "openai/chatgpt", "label": "ChatGPT"])
        }
        client.on("models.authLogin") { _ in ["done": true, "status": "done"] }
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)

        let option = try #require(model.providers.first?.loginOptions.first)
        #expect(option.label == "ChatGPT")
        model.startProviderLogin(providerLabel: "OpenAI", option: option)
        await model.wizardModel?.start()
        #expect(client.calls("models.authLogin").first?["authChoice"] == "openai/chatgpt")
    }

    private nonisolated static func signInStatus(option: JSONValue) -> JSONValue {
        [
            "providerCapabilities": [
                ["provider": "openai", "apiKeySupported": false, "quickApiKeySetup": false, "loginOptions": [option]],
            ],
            "providers": [["provider": "openai", "displayName": "OpenAI", "status": "missing", "profiles": []]],
        ]
    }

    // MARK: r2-42 Reset to gateway default

    private static let toolsConfig: JSONValue = [
        "tools": ["deny": ["browser"], "exec": ["ask": "always", "safeBins": ["ls", "cat"]]],
        "logging": ["level": "debug"],
    ]

    /// `patchPath(path, value: .null)` is exactly what "Reset <Section> to gateway default" and a field's
    /// "Reset to default" call.
    @Test func bug_r2_42_resettingAConfigValueThatHoldsAListReachesTheGateway() async throws {
        // A whole section.
        let sectionBook = GatewayConfigBook(Self.toolsConfig)
        let sectionClient = StubClawClient(config: sectionBook)
        let section = OpenClawConfigModel(client: sectionClient, account: sectionClient.account)
        await section.load()
        try #require(section.canWriteForm, "setup: the form can save")
        let sectionSaved = await section.patchPath(["tools"], value: .null, note: "config: reset tools")
        // Wrong today: false, with "config.patch would remove entries from array path(s): tools.deny, tools.exec.safeBins".
        #expect(sectionSaved, "\(section.errorMessage ?? "no error")")
        // Wrong today: the section is still there.
        #expect(!sectionBook.has("tools"))

        // One list field.
        let fieldBook = GatewayConfigBook(Self.toolsConfig)
        let fieldClient = StubClawClient(config: fieldBook)
        let field = OpenClawConfigModel(client: fieldClient, account: fieldClient.account)
        await field.load()
        let fieldSaved = await field.patchPath(["tools", "deny"], value: .null, note: "config: reset tools.deny")
        // Wrong today: false, and tools.deny is still ["browser"].
        #expect(fieldSaved, "\(field.errorMessage ?? "no error")")
        #expect(!fieldBook.has("tools", "deny"))
    }

    @Test func control_r2_42_resettingASectionWithoutAListWorks() async throws {
        let book = GatewayConfigBook(Self.toolsConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawConfigModel(client: client, account: client.account)
        await model.load()
        let saved = await model.patchPath(["logging"], value: .null, note: "config: reset logging")
        #expect(saved)
        #expect(model.errorMessage == nil)
        #expect(!book.has("logging"))
        #expect(book.config["tools"] == Self.toolsConfig["tools"], "the other section is untouched")
    }

    // MARK: r2-43 Fallback models

    private static let fallbackConfig: JSONValue = [
        "agents": ["defaults": ["model": ["primary": "openai/gpt-5.5", "fallbacks": ["openai/gpt-5.5-mini", "google/gemini-3"]]]],
    ]

    @Test func bug_r2_43_swappingOneFallbackForAnotherIsSaved() async throws {
        let book = GatewayConfigBook(Self.fallbackConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        model.openFallbackEditor()
        try #require(model.fallbackDraft == ["openai/gpt-5.5-mini", "google/gemini-3"], "setup: the stored list is loaded")

        model.fallbackDraft.removeAll { $0 == "google/gemini-3" }
        model.newFallbackModel = "mistral/large-4"
        model.addFallbackDraft()
        await model.saveFallbacks()

        // Wrong today: still ["openai/gpt-5.5-mini", "google/gemini-3"]; the gateway refused the save.
        #expect(book.config["agents"]?["defaults"]?["model"]?["fallbacks"] == ["openai/gpt-5.5-mini", "mistral/large-4"])
        // Wrong today: the gateway's "would remove entries from array path(s)" message, with the sheet still open.
        #expect(model.errorMessage == nil)
        #expect(model.showingDefaultsEditor == false)
    }

    @Test func control_r2_43_removingOrAddingAFallbackAloneIsSaved() async throws {
        let book = GatewayConfigBook(Self.fallbackConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        model.openFallbackEditor()
        model.fallbackDraft = ["openai/gpt-5.5-mini"]
        await model.saveFallbacks()
        #expect(book.config["agents"]?["defaults"]?["model"]?["fallbacks"] == ["openai/gpt-5.5-mini"])

        model.openFallbackEditor()
        model.newFallbackModel = "mistral/large-4"
        model.addFallbackDraft()
        await model.saveFallbacks()
        #expect(book.config["agents"]?["defaults"]?["model"]?["fallbacks"] == ["openai/gpt-5.5-mini", "mistral/large-4"])
        #expect(model.errorMessage == nil)
    }

    // MARK: r2-44 Allowed hosts of a protected secret

    @Test func bug_r2_44_clearingTheAllowedHostsLiftsTheRestriction() async throws {
        let (client, hosts) = Self.secretsGateway()
        let model = OpenClawSecretsModel(client: client, account: client.account)
        await model.load()
        let entry = try #require(model.entries.first, "setup: the secret is listed")
        model.openEdit(entry)
        try #require(model.draftAllowedHosts == "api.example.com", "setup: the hosts are filled in")

        model.draftAllowedHosts = ""
        model.draftValue = "demo-value-for-otto"
        await model.saveEntry()

        try #require(client.calls("secrets.store.set").count == 1, "setup: the save was sent")
        // Wrong today: ["api.example.com"]; the request has no `allowedHosts`, which the gateway reads as "keep them".
        #expect(hosts.value == [])
        #expect(model.entries.first?.allowedHosts == [])
    }

    @Test func control_r2_44_replacingTheAllowedHostsIsSaved() async throws {
        let (client, hosts) = Self.secretsGateway()
        let model = OpenClawSecretsModel(client: client, account: client.account)
        await model.load()
        model.openEdit(try #require(model.entries.first))
        model.draftAllowedHosts = "files.example.com"
        model.draftValue = "demo-value-for-otto"
        await model.saveEntry()
        #expect(hosts.value == ["files.example.com"])
        #expect(model.entries.first?.allowedHosts == ["files.example.com"])
        #expect(model.errorMessage == nil)
    }

    /// One protected secret. As on the gateway, its hosts change only when a save carries `allowedHosts`.
    private static func secretsGateway() -> (StubClawClient, Locked<[String]>) {
        let client = StubClawClient()
        let hosts = Locked<[String]>(["api.example.com"])
        client.on("secrets.store.list") { _ in
            ["entries": [["name": "OTTO_DEMO_KEY", "kind": "secret", "allowedHosts": .array(hosts.value.map(JSONValue.string))]]]
        }
        client.on("secrets.store.set") { params in
            if let sent = params["allowedHosts"]?.array { hosts.set(sent.compactMap(\.string)) }
            return ["ok": true, "reloaded": true, "warningCount": 0]
        }
        return (client, hosts)
    }

    // MARK: r2-46 Removing an MCP server

    private static let mcpConfig: JSONValue = [
        "mcp": ["servers": [
            "notes": ["command": "notes-server", "args": ["--stdio"], "toolFilter": ["include": ["read"], "exclude": ["erase"]]],
            "plain": ["command": "plain-server", "args": ["--stdio", "--quiet"]],
        ]],
    ]

    @Test func bug_r2_46_anMCPServerWithAToolFilterCanBeRemoved() async throws {
        let book = GatewayConfigBook(Self.mcpConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawMCPModel(client: client, account: client.account)
        await model.load()
        let server = try #require(model.servers.first { $0.id == "notes" }, "setup: the server is listed")
        await model.removeServer(server)
        // Wrong today: the server is still in the config, and the list still shows it.
        #expect(!book.has("mcp", "servers", "notes"))
        #expect(!model.servers.contains { $0.id == "notes" })
        // Wrong today: "… array path(s): mcp.servers.notes.toolFilter.exclude, mcp.servers.notes.toolFilter.include …".
        #expect(model.errorMessage == nil)
    }

    @Test func control_r2_46_anMCPServerWithOnlyArgumentsCanBeRemoved() async throws {
        let book = GatewayConfigBook(Self.mcpConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawMCPModel(client: client, account: client.account)
        await model.load()
        await model.removeServer(try #require(model.servers.first { $0.id == "plain" }))
        #expect(!book.has("mcp", "servers", "plain"))
        #expect(model.servers.map(\.id) == ["notes"])
        #expect(model.errorMessage == nil)
    }

    // MARK: r2-47 and openclaw-x2 The channel's JSON editor

    private static let channelConfig: JSONValue = [
        "channels": ["telegram": ["enabled": true, "dmPolicy": "allowlist", "allowFrom": ["1001", "1002"]]],
    ]

    /// Drives the real detail sheet: the text of its editor is replaced and its Save button is pressed.
    @Test func bug_r2_47_removingAnAllowFromEntryIsSaved() async throws {
        let book = GatewayConfigBook(Self.channelConfig)
        try await editChannelConfig(in: book, to: """
        { "enabled": true, "dmPolicy": "allowlist", "allowFrom": ["1001"] }
        """)
        _ = await settles { book.config["channels"]?["telegram"]?["allowFrom"] == ["1001"] }
        // Wrong today: ["1001", "1002"]; the gateway refused the save, naming channels.telegram.allowFrom.
        #expect(book.config["channels"]?["telegram"]?["allowFrom"] == ["1001"])
        // Wrong today: one refusal.
        #expect(book.refusals == [])
    }

    /// `enabled` changes in the same edit, so it shows that the edit itself was accepted.
    @Test func bug_openclaw_x2_aKeyDeletedFromTheJSONIsDeletedOnTheGateway() async throws {
        let book = GatewayConfigBook(Self.channelConfig)
        try await editChannelConfig(in: book, to: """
        { "enabled": false, "allowFrom": ["1001", "1002"] }
        """)
        try #require(await settles { book.config["channels"]?["telegram"]?["enabled"] == false },
                     "setup: the same edit's other change was saved")
        // Wrong today: "allowlist"; a key that is missing from the merge patch means "no change".
        #expect(!book.has("channels", "telegram", "dmPolicy"))
    }

    @Test func control_r2_47_openclaw_x2_changingAValueAndAddingAnEntryIsSaved() async throws {
        let book = GatewayConfigBook(Self.channelConfig)
        try await editChannelConfig(in: book, to: """
        { "enabled": true, "dmPolicy": "open", "allowFrom": ["1001", "1002", "1003"] }
        """)
        let saved = await settles { book.config["channels"]?["telegram"]?["dmPolicy"] == "open" }
        #expect(saved)
        #expect(book.config["channels"]?["telegram"]?["allowFrom"] == ["1001", "1002", "1003"])
        #expect(book.refusals == [])
    }

    /// Opens the Telegram sheet, replaces the JSON in its editor and presses Save. Returns once the gateway was asked
    /// to write. A failed `#require` here is a setup problem, not the bug.
    private func editChannelConfig(in book: GatewayConfigBook, to json: String) async throws {
        let client = StubClawClient(config: book)
        let model = OpenClawChannelsModel(client: client, account: client.account)
        await model.load()
        try #require(model.isAdmin, "setup: the editor only shows to an administrator")
        let row = OpenClawChannelsModel.ChannelRow(id: "telegram", label: "Telegram", configured: true, linked: false,
                                                   running: true, connected: true, accounts: [])
        let screen = try #require(HostedScreen(OpenClawChannelDetailSheet(model: model, channel: row)), "setup: no window scene")
        defer { screen.close() }

        let shown = await settles { screen.editor(containing: "allowFrom") != nil }
        try #require(shown, "setup: the editor never showed the stored channel config")
        let editor = try #require(screen.editor(containing: "allowFrom"))
        editor.text = json
        editor.delegate?.textViewDidChange?(editor)
        try? await Task.sleep(for: .milliseconds(150))   // the new text reaches the view's state

        let pressed = await settles { screen.press("Save channel configuration") }
        try #require(pressed, "setup: the Save button could not be found or pressed")
        let wrote = await settles { book.writeAttempts > 0 }
        try #require(wrote, "setup: Save did not reach the gateway")
        let sent = try #require(book.lastWrite?["channels"]?["telegram"], "setup: the write names the channel")
        try #require(sent != Self.channelConfig["channels"]?["telegram"], "setup: the edited text did not reach the view")
    }

    // MARK: r2-48 and openclaw-x1 The order of a provider's accounts

    @Test func bug_r2_48_accountsShowAndMoveInTheirSavedPriority() async throws {
        let (client, order) = Self.accountsGateway(order: ["openai:work", "openai:home", "openai:lab"])
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        let provider = try #require(model.providers.first, "setup: the provider row is there")
        // Wrong today: ["openai:home", "openai:lab", "openai:work"], the order of the ids.
        #expect(provider.profiles.map(\.id) == ["openai:work", "openai:home", "openai:lab"])

        // The first account moves down one place.
        await model.moveProfile(provider, at: 0, direction: 1)
        // Wrong today: ["openai:lab", "openai:home", "openai:work"]; work, saved as first, is now last.
        #expect(order.value == ["openai:home", "openai:work", "openai:lab"])
        // Wrong today: back in the order of the ids, so the move seems undone.
        #expect(model.providers.first?.profiles.map(\.id) == ["openai:home", "openai:work", "openai:lab"])
    }

    @Test func control_r2_48_aMoveFromTheShownOrderIsStoredByTheGateway() async throws {
        // The saved order is the order of the ids, so the list shown today is right.
        let (client, order) = Self.accountsGateway(order: ["openai:home", "openai:lab", "openai:work"])
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        let provider = try #require(model.providers.first)
        #expect(provider.profiles.map(\.id) == ["openai:home", "openai:lab", "openai:work"])
        await model.moveProfile(provider, at: 0, direction: 1)
        #expect(order.value == ["openai:lab", "openai:home", "openai:work"])
        #expect(model.errorMessage == nil)
    }

    @Test(arguments: ["auth-config", "provider-config"])
    func bug_openclaw_x1_anOrderSetByConfigurationIsLocked(_ lock: String) async throws {
        let (client, _) = Self.accountsGateway(order: ["openai:home", "openai:lab", "openai:work"], lock: .string(lock))
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        let provider = try #require(model.providers.first, "setup: the provider row is there")
        // Wrong today: false, so Move and drag are offered although the gateway refuses every order.
        #expect(provider.profileOrderLocked)
    }

    @Test func control_openclaw_x1_anOrderWithoutALockIsNotLocked() async throws {
        let (client, _) = Self.accountsGateway(order: ["openai:home", "openai:lab", "openai:work"])
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        #expect(try #require(model.providers.first).profileOrderLocked == false)
    }

    /// Three accounts. As on the gateway, `profiles` comes sorted by id and the priority comes apart, in
    /// `profileOrder`; a lock is a word, not a Bool.
    private static func accountsGateway(order first: [String], lock: JSONValue? = nil) -> (StubClawClient, Locked<[String]>) {
        let client = StubClawClient()
        let order = Locked<[String]>(first)
        client.on("models.authStatus") { _ in
            let profiles = order.value.sorted().map { id -> JSONValue in
                ["profileId": .string(id), "type": "oauth", "status": "ok", "source": "saved", "logoutSupported": true]
            }
            var row: [String: JSONValue] = [
                "provider": "openai", "displayName": "OpenAI", "status": "ok",
                "profiles": .array(profiles), "profileOrder": .array(order.value.map(JSONValue.string)),
            ]
            if let lock { row["profileOrderLocked"] = lock }
            return ["providers": [.object(row)]]
        }
        client.on("models.authOrderSet") { params in
            if let sent = params["profileIds"]?.array { order.set(sent.compactMap(\.string)) }
            return ["ok": true]
        }
        return (client, order)
    }

    // MARK: gap-x2 A model whose id starts with another vendor's name

    /// Two rows as `models.list` sends them: the provider and the id apart.
    private static func catalogGateway(config: GatewayConfigBook) -> StubClawClient {
        let client = StubClawClient(config: config)
        client.on("models.list") { _ in
            ["models": [
                ["id": "moonshotai/kimi-k2", "name": "Kimi K2", "provider": "openrouter"],
                ["id": "gpt-5.5", "name": "GPT-5.5", "provider": "openai"],
            ]]
        }
        return client
    }

    /// The Bot's Default Model page posts the provider and the id to `/api/model/set`. The real client answers it, over
    /// a socket to a stub gateway inside this process.
    @Test func bug_gap_x2_aBotsDefaultModelKeepsItsProvider() async throws {
        // Wrong today: "moonshotai/kimi-k2", which the gateway reads as the provider moonshotai.
        #expect(try await savedBotModel(provider: "openrouter", model: "moonshotai/kimi-k2") == "openrouter/moonshotai/kimi-k2")
    }

    @Test func control_gap_x2_aBotsDefaultModelWithAPlainIdIsSaved() async throws {
        #expect(try await savedBotModel(provider: "openai", model: "gpt-5.5") == "openai/gpt-5.5")
        #expect(try await savedBotModel(provider: "openrouter", model: "openrouter/auto") == "openrouter/auto")
    }

    private func savedBotModel(provider: String, model: String) async throws -> String? {
        let server = try ProofLocalClawGateway(job: [:])
        defer { server.stop() }
        let base = "http://127.0.0.1:\(server.port)"
        let tag = UUID().uuidString
        let client = OpenClawGatewayClient(
            stored: StoredAccount(
                url: base, username: StoredAccount.openClawUsername, label: "Demo OpenClaw", engine: .openclaw,
                openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(),
                                              clientId: "openclaw-ios")
            ),
            // Never written: the stub gateway hands out no device token.
            vault: AccountVault(service: "test.proof.claw.\(tag)", signedOutKey: "test.proof.claw.signedOut.\(tag)"),
            timing: OpenClawConnection.Timing(handshakeTimeout: .seconds(4), pingInterval: .seconds(60), maxReconnectSeconds: 1,
                                              baseReconnectSeconds: 0.2, backgroundGrace: 60)
        )
        defer { client.shutdown() }
        try #require(await settles(seconds: 5) { client.openClawHandshake.isPopulated }, "setup: the stub gateway was not reached")

        let body: JSONValue = ["model": .string(model), "provider": .string(provider)]
        _ = try await client.rest("POST", "/api/model/set", query: [URLQueryItem(name: "profile", value: "otto")],
                                  body: try body.encoded(), timeout: 5)
        let sent = try #require(server.last("agents.update"), "setup: the change was not sent")
        #expect(sent["agentId"] == "otto")
        return sent["model"]?.string
    }

    /// The job editor sends the provider beside the model, for a new job and for an edited one.
    @Test func bug_gap_x2_aScheduledJobsModelKeepsItsProvider() {
        // Wrong today: "moonshotai/kimi-k2" in both.
        #expect(Self.newJobModel(provider: "openrouter", model: "moonshotai/kimi-k2") == "openrouter/moonshotai/kimi-k2")
        #expect(Self.editedJobModel(provider: "openrouter", model: "moonshotai/kimi-k2") == "openrouter/moonshotai/kimi-k2")
    }

    @Test func control_gap_x2_aScheduledJobsPlainModelIsSent() {
        #expect(Self.newJobModel(provider: "openai", model: "gpt-5.5") == "openai/gpt-5.5")
        #expect(Self.editedJobModel(provider: "openai", model: "gpt-5.5") == "openai/gpt-5.5")
        #expect(Self.newJobModel(provider: "openrouter", model: "openrouter/auto") == "openrouter/auto")
        #expect(Self.editedJobModel(provider: "openrouter", model: "openrouter/auto") == "openrouter/auto")
    }

    private static func newJobModel(provider: String, model: String) -> String? {
        let params = OpenClawTranslation.openClawCronAddParams(from: [
            "name": "Morning notes", "prompt": "Summarize the notes", "schedule": "0 9 * * *", "deliver": "local",
            "model": .string(model), "provider": .string(provider),
            "oc_session_target": "isolated", "oc_payload_kind": "agentTurn", "oc_wake_mode": "now",
        ], profile: "otto")
        return params["payload"]?["model"]?.string
    }

    private static func editedJobModel(provider: String, model: String) -> String? {
        let result = OpenClawTranslation.openClawCronUpdatePatch(from: [
            "updates": ["model": .string(model), "provider": .string(provider)],
        ])
        return result.patch["payload"]?["model"]?.string
    }

    @Test func bug_gap_x2_theModelsPageDefaultKeepsItsProvider() async throws {
        let book = GatewayConfigBook(["agents": ["defaults": ["model": ["primary": "openai/gpt-5.5"]]]])
        let client = Self.catalogGateway(config: book)
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        let choice = try #require(model.catalogModels.first, "setup: the catalog is loaded")
        // Wrong today: "moonshotai/kimi-k2", under a provider "moonshotai" in the picker.
        #expect(choice == "openrouter/moonshotai/kimi-k2")
        await model.setPrimary(choice)
        try #require(client.calls("config.patch").count == 1, "setup: the pick was saved")
        // Wrong today: "moonshotai/kimi-k2".
        #expect(book.config["agents"]?["defaults"]?["model"]?["primary"] == "openrouter/moonshotai/kimi-k2")
    }

    @Test func bug_gap_x2_theWebSearchModelChoiceKeepsItsProvider() async throws {
        let client = Self.catalogGateway(config: GatewayConfigBook([:]))
        let model = OpenClawWebSearchModel(client: client, account: client.account)
        await model.load()
        // Wrong today: "moonshotai/kimi-k2".
        #expect(try #require(model.modelChoices.first, "setup: the choices are loaded").id == "openrouter/moonshotai/kimi-k2")
    }

    @Test func control_gap_x2_aPlainCatalogModelIsSavedWithItsProvider() async throws {
        let book = GatewayConfigBook(["agents": ["defaults": ["model": ["primary": "google/gemini-3"]]]])
        let client = Self.catalogGateway(config: book)
        let model = OpenClawModelsModel(client: client, account: client.account)
        await model.load(refresh: false)
        #expect(model.catalogModels.last == "openai/gpt-5.5")
        await model.setPrimary("openai/gpt-5.5")
        #expect(book.config["agents"]?["defaults"]?["model"]?["primary"] == "openai/gpt-5.5")

        let search = OpenClawWebSearchModel(client: client, account: client.account)
        await search.load()
        #expect(search.modelChoices.last?.id == "openai/gpt-5.5")
    }

    // MARK: gap-x7 Unsaved Web Search options

    private static let searchConfig: JSONValue = [
        "tools": ["web": ["search": ["enabled": true, "maxResults": 5, "timeoutSeconds": 30, "cacheTtlMinutes": 15]]],
    ]

    @Test func bug_gap_x7_typedSearchOptionsSurviveAnotherChangeOnThePage() async throws {
        let book = GatewayConfigBook(Self.searchConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawWebSearchModel(client: client, account: client.account)
        await model.load()
        try #require(model.maxResultsDraft == "5", "setup: the saved options are loaded")

        model.maxResultsDraft = "7"
        model.timeoutSecondsDraft = "45"
        model.cacheTtlMinutesDraft = "60"
        await model.setEnabled(false)
        try #require(book.config["tools"]?["web"]?["search"]?["enabled"] == false, "setup: the switch was saved")

        // Wrong today: "5", "30" and "15", the saved values, with no warning.
        #expect(model.maxResultsDraft == "7")
        #expect(model.timeoutSecondsDraft == "45")
        #expect(model.cacheTtlMinutesDraft == "60")
    }

    @Test func control_gap_x7_untouchedSearchOptionsFollowTheGateway() async throws {
        let book = GatewayConfigBook(Self.searchConfig)
        let client = StubClawClient(config: book)
        let model = OpenClawWebSearchModel(client: client, account: client.account)
        await model.load()
        #expect(model.maxResultsDraft == "5")
        #expect(model.timeoutSecondsDraft == "30")
        #expect(model.cacheTtlMinutesDraft == "15")

        // Another device saves new options; nothing was typed here.
        book.replace(with: ["tools": ["web": ["search": ["enabled": true, "maxResults": 8, "timeoutSeconds": 20, "cacheTtlMinutes": 5]]]])
        await model.load()
        #expect(model.maxResultsDraft == "8")
        #expect(model.timeoutSecondsDraft == "20")
        #expect(model.cacheTtlMinutesDraft == "5")
    }
}

// MARK: - Helpers

/// Polls on the main actor until `condition` holds, at most `seconds`.
@MainActor
private func settles(seconds: Double = 3, _ condition: () -> Bool) async -> Bool {
    let end = ContinuousClock.now + .seconds(seconds)
    while ContinuousClock.now < end {
        if condition() { return true }
        try? await Task.sleep(for: .milliseconds(40))
    }
    return condition()
}

/// The gateway's configuration, kept in memory. `config.patch` follows OpenClaw 2026.10.2: an RFC 7396 merge patch that
/// is refused when it would drop entries of a list that `replacePaths` does not name (`collectDestructiveArrayPatchPaths`).
private nonisolated final class GatewayConfigBook: Sendable {
    private struct State {
        var config: JSONValue
        var revision = 1
        var attempts = 0
        var lastWrite: JSONValue?
        var refusals: [String] = []
    }
    private let state: Mutex<State>

    init(_ config: JSONValue) { state = Mutex(State(config: config)) }

    var config: JSONValue { state.withLock { $0.config } }
    var writeAttempts: Int { state.withLock { $0.attempts } }
    /// The body of the latest save, accepted or not.
    var lastWrite: JSONValue? { state.withLock { $0.lastWrite } }
    /// The messages of the saves the gateway refused.
    var refusals: [String] { state.withLock { $0.refusals } }

    /// Whether the config holds something at this path.
    func has(_ path: String...) -> Bool {
        var node: JSONValue? = config
        for key in path { node = node?.object?[key] }
        return node.map { !$0.isNull } ?? false
    }

    /// A change made somewhere else.
    func replace(with config: JSONValue) {
        state.withLock { $0.config = config; $0.revision += 1 }
    }

    func snapshot() -> JSONValue {
        state.withLock { s in
            ["path": "/Users/me/openclaw.json", "exists": true, "valid": true, "hash": .string("rev-\(s.revision)"), "sourceConfig": s.config]
        }
    }

    /// `config.patch` (merge) and `config.set` / `config.apply` (the whole file).
    func write(_ params: JSONValue, merges: Bool) throws -> JSONValue {
        let raw = try JSONValue.parse(Data((params["raw"]?.string ?? "").utf8))
        let allowed = Set((params["replacePaths"]?.array ?? []).compactMap(\.string))
        let outcome: Result<JSONValue, RPCError> = state.withLock { s in
            s.attempts += 1
            s.lastWrite = raw
            guard params["baseHash"]?.string == "rev-\(s.revision)" else {
                return .failure(Self.refusal("config changed since last load; re-run config.get and retry"))
            }
            if merges {
                let lost = Self.lostLists(base: s.config, patch: raw, at: "").filter { !allowed.contains($0) }.sorted()
                guard lost.isEmpty else {
                    let message = "config.patch would remove entries from array path(s): \(lost.joined(separator: ", ")). Pass replacePaths with the exact path(s) when this is intentional."
                    s.refusals.append(message)
                    return .failure(Self.refusal(message))
                }
                s.config = Self.merged(s.config, raw)
            } else {
                s.config = raw
            }
            s.revision += 1
            return .success(["ok": true, "hash": .string("rev-\(s.revision)")])
        }
        return try outcome.get()
    }

    private static func refusal(_ message: String) -> RPCError {
        RPCError(code: -32602, message: message, data: nil, openClaw: OpenClawErrorMeta(code: "INVALID_REQUEST"))
    }

    private static func merged(_ base: JSONValue, _ patch: JSONValue) -> JSONValue {
        guard let changes = patch.object else { return patch }
        var result = base.object ?? [:]
        for (key, value) in changes {
            // Not `= nil`: JSONValue takes a nil literal itself, and would store a null.
            if value.isNull { result.removeValue(forKey: key) } else { result[key] = merged(result[key] ?? .null, value) }
        }
        return .object(result)
    }

    private static func lostLists(base: JSONValue, patch: JSONValue, at parent: String) -> [String] {
        guard let old = base.object, let changes = patch.object else { return [] }
        return changes.flatMap { key, value -> [String] in
            let path = parent.isEmpty ? key : "\(parent).\(key)"
            guard let before = old[key] else { return [] }
            if let entries = before.array {
                guard var left = value.array else { return [path] }
                for entry in entries {
                    guard let index = left.firstIndex(of: entry) else { return [path] }
                    left.remove(at: index)
                }
                return []
            }
            if before.object != nil, value.object == nil { return listPaths(in: before, at: path) }
            return lostLists(base: before, patch: value, at: path)
        }
    }

    private static func listPaths(in value: JSONValue, at path: String) -> [String] {
        if value.array != nil { return [path] }
        return (value.object ?? [:]).flatMap { listPaths(in: $1, at: "\(path).\($0)") }
    }
}

/// An administrator's OpenClaw client with no connection: it records each request and answers from its handlers
/// (`{"ok": true}` where there is none).
private nonisolated final class StubClawClient: OpenClawNativeRPC, Sendable {
    typealias Handler = @Sendable (JSONValue) throws -> JSONValue

    let account = GatewayAccount(
        id: "https://gateway.example.com|openclaw", baseURL: URL(string: "https://gateway.example.com")!, kind: .openclaw,
        username: nil, label: "Demo OpenClaw", engine: .openclaw
    )
    let capabilities: GatewayCapabilities = .openClawStock
    let openClawHandshake = OpenClawHandshakeInfo(
        serverVersion: "2026.10.2-demo", connId: "conn-demo-1", authMethod: "token", authRole: "operator",
        grantedScopes: ["operator.read", "operator.write", "operator.admin"],
        advertisedMethods: [], advertisedEvents: [], serverCapabilities: [], isPopulated: true
    )

    private let handlers = Mutex<[String: Handler]>([:])
    private let recorded = Mutex<[(method: String, params: JSONValue)]>([])
    private let gatewayEvents = Broadcast<GatewayEvent>()
    private let serverEvents = Broadcast<OpenClawServerEvent>()
    private let handshakes = Broadcast<OpenClawHandshakeInfo>()
    private let terminalData = OpenClawTerminalDataHub()
    private let states = StateHub(.ready)

    init(config book: GatewayConfigBook = GatewayConfigBook([:])) {
        on("config.get") { _ in book.snapshot() }
        on("config.patch") { try book.write($0, merges: true) }
        on("config.set") { try book.write($0, merges: false) }
        on("config.apply") { try book.write($0, merges: false) }
    }

    func on(_ method: String, _ handler: @escaping Handler) { handlers.withLock { $0[method] = handler } }

    /// The params of every request for `method`, in order.
    func calls(_ method: String) -> [JSONValue] {
        recorded.withLock { list in list.filter { $0.method == method }.map(\.params) }
    }

    private func answer(_ method: String, _ params: JSONValue) throws -> JSONValue {
        recorded.withLock { $0.append((method, params)) }
        let handler = handlers.withLock { $0[method] }
        return try handler?(params) ?? ["ok": true]
    }

    // OpenClawNativeRPC
    func openClawRequest(_ method: String, params: JSONValue, timeout: Duration, requestId: String?) async throws -> JSONValue {
        try answer(method, params)
    }
    func handshakeUpdates() -> AsyncStream<OpenClawHandshakeInfo> { handshakes.subscribe(first: openClawHandshake) }
    func openClawEvents(matching names: Set<String>) -> AsyncStream<OpenClawServerEvent> { serverEvents.subscribe() }
    func terminalDataStream() -> AsyncStream<OpenClawTerminalDataChunk> { terminalData.subscribe() }
    func openClawRecentEvents() -> [JSONValue] { [] }

    // GatewayClient
    var latestReady: JSONValue? { ["engine": "openclaw"] }
    var connectionState: ConnectionState { states.value }
    func rest(_ method: String, _ path: String, query: [URLQueryItem], body: Data?) async throws -> Data {
        throw HTTPError(status: 404, body: "not stubbed: \(method) \(path)")
    }
    func call(_ method: String, _ params: JSONValue, timeout: Duration) async throws -> JSONValue { try answer(method, params) }
    func events() -> AsyncStream<GatewayEvent> { gatewayEvents.subscribe() }
    func events(matching types: Set<String>) -> AsyncStream<GatewayEvent> { gatewayEvents.subscribe() }
    func events(where predicate: @escaping @Sendable (GatewayEvent) -> Bool) -> AsyncStream<GatewayEvent> { gatewayEvents.subscribe(where: predicate) }
    func connectionStates() -> AsyncStream<ConnectionState> { states.subscribe() }
    func appDidBecomeActive() {}
    func appDidEnterBackground() {}
    func holdThroughBackground(_ on: Bool) {}
    func shutdown() {}
}

/// A SwiftUI screen in a real window. Its text editor is the UITextView SwiftUI makes for it, and its buttons are
/// pressed through their accessibility elements, as VoiceOver does.
@MainActor
private final class HostedScreen {
    private let window: UIWindow
    private let previousKeyWindow: UIWindow?
    private let automationWasOn: Int32?

    init?(_ view: some View) {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return nil }
        previousKeyWindow = scene.keyWindow
        // SwiftUI builds its accessibility elements only while something uses them, as a UI test would.
        automationWasOn = AutomationSwitch.turnOn()
        window = UIWindow(windowScene: scene)
        // Tall, so that nothing has to be scrolled to.
        window.frame = CGRect(x: 0, y: 0, width: 600, height: 2400)
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
    }

    func close() {
        window.endEditing(true)
        window.isHidden = true
        window.rootViewController = nil
        previousKeyWindow?.makeKey()
        if let automationWasOn { AutomationSwitch.set(automationWasOn) }
    }

    func editor(containing text: String) -> UITextView? {
        func search(_ view: UIView) -> UITextView? {
            if let field = view as? UITextView, field.isEditable, field.text.contains(text) { return field }
            for child in view.subviews { if let found = search(child) { return found } }
            return nil
        }
        return search(window)
    }

    /// Presses the enabled control with this accessibility label. False when it is not there (yet).
    func press(_ label: String) -> Bool {
        window.layoutIfNeeded()
        var queue: [NSObject] = [window]
        var seen: Set<ObjectIdentifier> = [ObjectIdentifier(window)]
        var next = 0
        while next < queue.count, queue.count < 20_000 {   // the queue keeps each element alive, so identifiers stay unique
            let node = queue[next]
            next += 1
            if node.accessibilityLabel == label, !node.accessibilityTraits.contains(.notEnabled), node.accessibilityActivate() {
                return true
            }
            var children = (node.accessibilityElements ?? []).compactMap { $0 as? NSObject }
            if children.isEmpty {
                let count = node.accessibilityElementCount()
                if count != NSNotFound, count > 0, count < 5_000 {
                    children = (0..<count).compactMap { node.accessibilityElement(at: $0) as? NSObject }
                }
            }
            if let view = node as? UIView { children += view.subviews }
            for child in children where seen.insert(ObjectIdentifier(child)).inserted { queue.append(child) }
        }
        return false
    }
}

/// The simulator's "an automation client is attached" setting, put back when the screen closes.
@MainActor
private enum AutomationSwitch {
    private static func symbol(_ name: String) -> UnsafeMutableRawPointer? {
        let root = ProcessInfo.processInfo.environment["IPHONE_SIMULATOR_ROOT"] ?? ""
        guard let library = dlopen(root + "/usr/lib/libAccessibility.dylib", RTLD_NOW) ?? dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW) else { return nil }
        return dlsym(library, name)
    }

    /// Turns it on and returns what it was, or nil when the setting is not there.
    static func turnOn() -> Int32? {
        typealias Read = @convention(c) () -> Int32
        guard let read = symbol("_AXSAutomationEnabled"), symbol("_AXSSetAutomationEnabled") != nil else { return nil }
        let was = unsafeBitCast(read, to: Read.self)()
        set(1)
        return was
    }

    static func set(_ value: Int32) {
        typealias Write = @convention(c) (Int32) -> Void
        guard let write = symbol("_AXSSetAutomationEnabled") else { return }
        unsafeBitCast(write, to: Write.self)(value)
    }
}

extension ProofClawConfigTests {
    @Test func replacingAListCannotSilentlyDeleteItsOnlyMaskedAccount() async throws {
        let book = GatewayConfigBook(["channels": ["telegram": ["accounts": [["token": "[redacted]"]], "enabled": true]]])
        let client = StubClawClient(config: book)
        let snapshot = try await OpenClawConfigPatcher.fetch(client: client)
        let editor = try OpenClawConfigObjectEditor(snapshot: snapshot, path: ["channels", "telegram"])
        for replacement in ["[]", "false", "{}"] {
            do {
                try await editor.save("{\"accounts\":\(replacement)}", client: client, note: "masked list")
                Issue.record("An implicit replacement of a masked list was accepted.")
            } catch is RPCError {}
        }
        #expect(book.writeAttempts == 0)
        try await editor.save("{\"enabled\":false}", client: client, note: "unrelated edit")
        #expect(book.config["channels"]?["telegram"]?["accounts"]?.array?.count == 1)
        #expect(book.config["channels"]?["telegram"]?["enabled"] == false)
    }
}

extension ProofClawConfigTests {
    @Test func aPausedShortcutRunsOnlyOnceAndOnlyForItsLiveOwner() async throws {
        let client = StubClawClient()
        let job = JobShortcutRecord(key: "ivy|daily", id: "daily", owner: "ivy", name: "Daily", account: "demo")
        client.on("cron.get") { _ in ["id": "daily", "agentId": "someone-else", "enabled": false] }
        do {
            _ = try await RunJobIntent.runOpenClaw(job, wait: false, client: client) {}
            Issue.record("A different Bot's job was accepted.")
        } catch is AskBotError {}
        #expect(client.calls("cron.run").isEmpty)
        client.on("cron.get") { _ in ["id": "daily", "agentId": "ivy", "enabled": false] }
        client.on("cron.run") { _ in ["ok": true, "ran": true, "jobId": "daily"] }
        _ = try await RunJobIntent.runOpenClaw(job, wait: false, client: client) {}
        #expect(client.calls("cron.run") == [["id": "daily", "mode": "force"]])
        #expect(client.calls("cron.update").isEmpty)
    }
}
