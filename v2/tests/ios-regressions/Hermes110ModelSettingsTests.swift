import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes 1.1.0 settings, route rules and Apply to Other Bots", .serialized)
@MainActor
struct Hermes110ModelSettingsTests {
    private static let keys = [
        "compression.prepare_ahead", "compression.codex_responses_native", "compression.codex_app_server_auto", "agent.offline_wait_minutes",
        "cron.proactive", "display.prompt_suggestions", "approvals.shared_chat_always", "privacy.private_account_usage",
    ]

    @Test func newSettingsAreNamedAndHaveAPage() {
        for key in Self.keys {
            #expect(ConfigCopy.labels[key] != nil, "\(key) has a label")
            #expect(ConfigCatalog.sections.contains { $0.keys.contains(key) && ConfigCatalog.page(forField: key, in: $0.id) != nil }, "\(key) has a page")
        }
        #expect(ConfigCatalog.page(forField: "privacy.private_account_usage", in: "safety")?.id == "privacy")
    }

    @Test func codexCompactionWritesTrueAndFalseAsBooleans() {
        let key = "compression.codex_responses_native"
        #expect(ConfigRenderer.choiceValue(key: key, "true", current: "auto") == .bool(true))
        #expect(ConfigRenderer.choiceValue(key: key, "false", current: "auto") == .bool(false))
        #expect(ConfigRenderer.choiceValue(key: key, "auto", current: .bool(true)) == "auto")
        #expect(ConfigRenderer.optionLabel(key: key, "auto") == "Automatic")
        #expect(ConfigRenderer.optionLabel(key: "compression.codex_app_server_auto", "hermes") == "Hermes Decides")
        #expect(ConfigUnits.unitWord(key: "agent.offline_wait_minutes", value: 1) == "minute")
    }

    // MARK: Route rules

    private let stored: JSONValue = ["name": "research", "description": "Reading", "provider": "anthropic", "model": "claude-sonnet-5",
                                     "instructions": "Cite sources.\nBe brief.", "toolsets": [" web ", "browser", "web"], "request_overrides": ["x": 1]]

    @Test func aRoutesRulesComeBackAsTheyWere() throws {
        let route = try #require(DelegationModelRoute(stored))
        #expect(route.instructions == "Cite sources.\nBe brief." && route.toolsets == ["web", "browser"])
        let wire = route.wireJSON()
        #expect(wire["instructions"] == "Cite sources.\nBe brief." && wire["toolsets"] == ["web", "browser"])
        #expect(wire["request_overrides"] == ["x": 1])
    }

    @Test func clearedRulesLeaveNoKey() throws {
        var route = try #require(DelegationModelRoute(stored))
        route.instructions = ""
        route.toolsets = []
        #expect(route.wireJSON()["instructions"] == nil && route.wireJSON()["toolsets"] == nil)
    }

    @Test func aShapeThisAppDoesntKnowIsKept() throws {
        let odd = try #require(DelegationModelRoute(["name": "odd", "model": "m", "provider": "p", "toolsets": "web"]))
        #expect(odd.toolsets.isEmpty && odd.wireJSON()["toolsets"] == "web")
    }

    @Test func whereTheRulesShow() throws {
        let route = try #require(DelegationModelRoute(stored))
        let plain = try #require(DelegationModelRoute(["name": "a", "model": "m", "provider": "p"]))
        let profile = try #require(DelegationModelRoute(["name": "b", "profile": "wren", "model": "m", "instructions": "x"]))
        #expect(DelegationRouteRules.editable(route, usesDedicatedAPI: false))
        #expect(!DelegationRouteRules.editable(plain, usesDedicatedAPI: false))
        #expect(DelegationRouteRules.editable(plain, usesDedicatedAPI: true))
        #expect(!DelegationRouteRules.editable(profile, usesDedicatedAPI: true), "the profile decides its own")
    }

    @Test func rulesTheGatewayDroppedAreSaid() throws {
        var sent = DelegationModelMap(), saved = DelegationModelMap()
        let route = try #require(DelegationModelRoute(stored))
        var bare = route
        bare.toolsets = []
        sent.options = [route]
        saved.options = [route]
        #expect(DelegationRouteRules.dropped(sent: sent, saved: saved) == nil)
        saved.options = [bare]
        #expect(DelegationRouteRules.dropped(sent: sent, saved: saved) == "research")
    }

    // MARK: Apply to Other Bots

    @Test func aStoredKeyNeverLeavesItsBot() {
        let config: JSONValue = [
            "fallback_providers": [["provider": "custom", "model": "m", "base_url": "https://llm.example.com", "api_key": "kept-here"]],
            "delegation": ["max_iterations": 40, "provider": "p", "model": "m", "base_url": "https://llm.example.com", "api_key": "kept-here"],
        ]
        guard case .config(let fallbacks) = ApplyToBots.Payload.fallbacks(config),
              case .config(let subagents) = ApplyToBots.Payload.subagents(config) else { Issue.record("a config payload"); return }
        #expect(!ChatJSON.stringify(fallbacks).contains("kept-here"))
        #expect(fallbacks["fallback_providers"]?.array?.first?["base_url"] == "https://llm.example.com")
        #expect(subagents == ["delegation": ["max_iterations": 40]], "a direct endpoint's model stays with its bot")
    }

    @Test func onlyWhatDiffersIsSent() {
        let wanted: JSONValue = ["delegation": ["max_iterations": 40, "provider": "p", "model": "m"]]
        #expect(ApplyToBots.patch(wanted, over: wanted) == nil)
        let patch = ApplyToBots.patch(wanted, over: ["delegation": ["max_iterations": 40, "provider": "", "model": "", "base_url": "https://llm.example.com"]])
        #expect(patch?["delegation"]?["max_iterations"] == nil)
        #expect(patch?["delegation"]?["model"] == "m" && patch?["delegation"]?["base_url"] == "")
    }

    @Test func helperModelsSkipJobsABotLacks() {
        let wanted = [AuxiliaryAssignment(task: "vision", provider: "p", model: "m"), AuxiliaryAssignment(task: "new_job", provider: "p", model: "m"),
                      AuxiliaryAssignment(task: "review", provider: "auto", model: "")]
        let current = [AuxiliaryAssignment(task: "vision", provider: "auto", model: ""), AuxiliaryAssignment(task: "review", provider: "", model: "")]
        #expect(ApplyToBots.changes(wanted, over: current).map(\.task) == ["vision"])
    }

    @Test func oneBotsFailureStopsNoOther() async throws {
        let client = BotsFakeGatewayClient()
        client.onREST { method, _, query, _ in
            let bot = query.first { $0.name == "profile" }?.value
            if method == "GET" { return try JSONValue.object(["fallback_providers": bot == "juno" ? [["provider": "p", "model": "m"]] : []]).encoded() }
            if bot == "ivy" { throw HTTPError(status: 409, body: nil) }
            return try JSONValue.object(["ok": true]).encoded()
        }
        let model = ApplyToBotsModel(targets: ["ivy", "wren", "juno"].map { .init(id: $0, name: $0) },
                                     payload: { .config(["fallback_providers": [["provider": "p", "model": "m"]]]) },
                                     api: { GatewaySettingsAPI(client: client, profile: $0) })
        await model.apply()
        #expect(client.restCalls.isEmpty, "nobody chosen")
        for bot in ["ivy", "wren", "juno"] { model.toggle(bot) }
        await model.apply()
        guard case .failed? = model.outcomes["ivy"] else { Issue.record("ivy failed"); return }
        #expect(model.outcomes["wren"] == .changed && model.outcomes["juno"] == .same)
        #expect(model.chosen == ["ivy"], "Apply again retries only the one that failed")
        #expect(model.summary == "Applied to 2 bots. 1 failed.")
        #expect(client.restCalls.filter { $0.method == "PUT" }.count == 2, "nothing written where nothing differs")
    }
}
