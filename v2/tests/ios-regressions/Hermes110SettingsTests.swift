import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

/// The approval and privacy settings of Hermes 1.1.0, and its tool rules.
@MainActor struct Hermes110SettingsTests {
    private let newDefaults: JSONValue = ["approvals": ["tools": [:], "shared_chat_always": "off"], "cron": ["proactive": "auto"]]

    // MARK: The rule grammar

    @Test func aRuleIsReadAsHermesReadsIt() {
        #expect(ToolRules.parse("terminal")?.tool == "terminal")
        #expect(ToolRules.parse("mcp_gmail_*")?.argument == nil)
        let one = ToolRules.parse("send_message(target=telegram:*)")
        #expect(one?.tool == "send_message" && one?.argument == "target" && one?.value == "telegram:*")
        for bad in ["", "   ", "send_message(", "send_message(target)", "(target=x)", "a(1b=x)", "a(b=c) d"] {
            #expect(ToolRules.parse(bad) == nil, "\(bad)")
        }
    }

    @Test func aNewRuleIsCheckedBeforeItIsSaved() {
        func made(_ tool: String, _ argument: String = "", _ value: String = "") -> String? { try? ToolRules.make(tool: tool, argument: argument, value: value).get() }
        #expect(made(" terminal ") == "terminal")
        #expect(made("send_message", "target", "telegram:*") == "send_message(target=telegram:*)")
        #expect(made("") == nil)
        #expect(made("two words") == nil)
        #expect(made("send_message(x=y)") == nil)
        #expect(made("send_message", "", "telegram:*") == nil)
        #expect(made("send_message", "target", "") == nil)
        #expect(made("send_message", "my target", "x") == nil)
        #expect(made("send_message", "target", "a\nb") == nil)
    }

    @Test func aRuleHermesCantReadIsMarked() {
        let config: JSONValue = ["approvals": ["tools": ["terminal": "Deny", "read_file": "maybe", "broken(": "ask", "write_file": true]]]
        guard case .rules(let rules) = ToolRules.listing(config) else { Issue.record("not a list"); return }
        #expect(rules.first { $0.key == "terminal" }?.verb == .deny)
        #expect(Set(rules.filter(\.broken).map(\.key)) == ["read_file", "broken(", "write_file"])
        #expect(rules.first { $0.key == "broken(" }?.badKey == true)
        #expect(ToolRules.summary(config) == "Needs Attention")
        #expect(ToolRules.listing(["approvals": ["tools": "deny"]]) == .unreadable)
        #expect(ToolRules.summary(["approvals": [:]]) == "None")
    }

    @Test func anOlderHermesOffersNoRules() {
        #expect(ToolRules.supported(defaults: newDefaults))
        #expect(!ToolRules.supported(defaults: ["approvals": ["mode": "smart"]]))
        #expect(!ToolRules.supported(defaults: nil))
    }

    // MARK: Saving a rule

    private func answer(_ client: PagesFakeClient, _ file: FileBox, keeps: Bool = true) {
        client.respond { request in
            switch (request.method, request.path) {
            case ("GET", "/api/config"): return file.value
            case ("GET", _): return [:]
            default:
                if keeps, let sent = request.body, let rules = (sent["config"] ?? sent)["approvals"]?["tools"]?.object { file.merge(rules) }
                return ["ok": true]
            }
        }
    }

    private func rules(_ client: PagesFakeClient) -> [JSONValue] {
        client.log.filter { $0.method != "GET" }.compactMap { request in request.body.flatMap { ($0["config"] ?? $0)["approvals"] } }
    }

    @Test func onlyTheOneRuleIsSentForThisBot() async throws {
        let client = PagesFakeClient(), file = FileBox(["terminal": "ask"])
        answer(client, file)
        let store = GatewayConfigStore(api: GatewaySettingsAPI(client: client, profile: "wren"))
        await store.load()
        try await ToolRules.save("send_message(target=a.b:*)", .deny, expected: nil, store: store)
        #expect(rules(client) == [["tools": ["send_message(target=a.b:*)": "deny"]]])
        #expect(client.log.filter { $0.method != "GET" }.allSatisfy { $0.query["profile"] == "wren" })
    }

    @Test func aRuleChangedElsewhereIsNotOverwritten() async throws {
        let client = PagesFakeClient(), file = FileBox(["terminal": "deny"])
        answer(client, file)
        let store = GatewayConfigStore(api: GatewaySettingsAPI(client: client, profile: "wren"))
        await #expect(throws: ToolRules.Problem(ToolRules.changedElsewhere)) {
            try await ToolRules.save("terminal", .allow, expected: "ask", store: store)
        }
        #expect(rules(client).isEmpty)
    }

    @Test func aRuleTheGatewayDidNotKeepIsSaid() async throws {
        let client = PagesFakeClient(), file = FileBox([:])
        answer(client, file, keeps: false)
        let store = GatewayConfigStore(api: GatewaySettingsAPI(client: client, profile: "wren"))
        await #expect(throws: ToolRules.Problem(ToolRules.unconfirmed)) {
            try await ToolRules.save("terminal", .deny, expected: nil, store: store)
        }
    }

    // MARK: The other settings

    private func keys(_ config: JSONValue, schema: [String: ConfigFieldSchema], defaults: JSONValue?) -> Set<String> {
        let section = ConfigCatalog.sections.first { $0.id == "safety" }
        return Set((section?.pages ?? []).flatMap { ConfigRenderer.fields(page: $0, schema: schema, config: config, defaults: defaults) }.map(\.key))
    }

    @Test func theNewSettingsShowOnlyWhereHermesHasThem() {
        let new = keys(["cron": ["proactive": "auto"], "approvals": ["shared_chat_always": "off"], "privacy": ["private_account_usage": true]],
                       schema: [:], defaults: newDefaults)
        #expect(new.isSuperset(of: ["cron.proactive", "approvals.shared_chat_always", "privacy.private_account_usage", GroupRecallScope.key]))
        let old = keys(["approvals": ["mode": "smart"]], schema: [:], defaults: ["approvals": ["mode": "smart"]])
        #expect(old.isDisjoint(with: ["cron.proactive", "approvals.shared_chat_always", "privacy.private_account_usage", GroupRecallScope.key]))
    }

    @Test func anUnsetRecallScopeReadsAsShared() {
        #expect(GroupRecallScope.field(value: nil, config: [:], defaults: newDefaults)?.value == "shared")
        #expect(GroupRecallScope.field(value: " Sender ", config: [:], defaults: newDefaults)?.value == "sender")
        #expect(GroupRecallScope.field(value: "typo", config: [:], defaults: newDefaults)?.value == "shared")
    }
}

/// The bot's rules as the pretend gateway keeps them.
private nonisolated final class FileBox: Sendable {
    private let rules: Mutex<[String: JSONValue]>
    init(_ rules: [String: JSONValue]) { self.rules = Mutex(rules) }
    var value: JSONValue { ["approvals": ["mode": "smart", "tools": .object(rules.withLock { $0 })]] }
    func merge(_ more: [String: JSONValue]) { rules.withLock { $0.merge(more) { _, new in new } } }
}
