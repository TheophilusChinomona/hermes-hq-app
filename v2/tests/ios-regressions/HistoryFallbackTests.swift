import Foundation
import Testing
@testable import HermesHQNative

/// A chat still opens when Hermes can't run the performance plugin for its bot (1.1.1 answers 502 there).
@MainActor struct HistoryFallbackTests {
    private let ready: JSONValue = ["replay_epoch": "e1", "performance": ["version": 1, "history_display": 1,
                                                                          "history_path": "hermes-hq-performance.v1"]]
    private let plugin = "/api/plugins/hermes-hq-performance/sessions/s1/messages"
    private let core = "/api/sessions/s1/messages"

    @Test func aFailedPluginReadsTheNormalHistoryAndStaysOnForOtherBots() async throws {
        let features = try #require(PerformanceFeatures(ready: ready))
        let client = FakeGatewayClient(ready: ready)
        let page = try ChatFixtures.data("perf-page-latest-24.json")
        client.onRest { path, query in
            if path.hasPrefix("/api/plugins/"), query.contains(URLQueryItem(name: "profile", value: "wren")) {
                throw HTTPError(status: 502, body: "plugin could not run in this profile's plugin host")
            }
            return page
        }
        let gate = PluginRouteGate()
        let wren = HistoryRequest(storedSessionId: "s1", profile: "wren", limit: 24)
        let (got, usedPlugin) = try await HistoryAPI.fetch(client: client, request: wren, features: features, gate: gate)
        #expect(!usedPlugin && !got.rows.isEmpty)
        #expect(client.restLog.map(\.path) == [plugin, core])

        let otto = HistoryRequest(storedSessionId: "s1", profile: "otto", limit: 24)
        let (_, ottoUsedPlugin) = try await HistoryAPI.fetch(client: client, request: otto, features: features, gate: gate)
        #expect(ottoUsedPlugin)
        #expect(client.restLog.map(\.path) == [plugin, core, plugin])
    }

    @Test func aGatewayThatIsDownStillSaysSo() async throws {
        let features = try #require(PerformanceFeatures(ready: ready))
        let client = FakeGatewayClient(ready: ready)
        client.onRest { _, _ in throw HTTPError(status: 502, body: "Bad Gateway") }
        await #expect(throws: HTTPError.self) {
            _ = try await HistoryAPI.fetch(client: client, request: HistoryRequest(storedSessionId: "s1", profile: "wren", limit: 24),
                                           features: features, gate: PluginRouteGate())
        }
        #expect(client.restLog.map(\.path) == [plugin, core])
    }
}
