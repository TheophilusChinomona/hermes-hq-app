import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes 1.1.0 model pickers")
struct Hermes110ModelsTests {
    private func options(_ json: String) throws -> ModelOptions { ModelOptions(json: try JSONValue.parse(Data(json.utf8))) }

    @Test func persistentNeedsTheModelsOwnFlag() throws {
        let all = try options(#"""
        {"providers":[{"slug":"openai-codex","name":"OpenAI Codex","authenticated":true,
          "models":["astra","astra-900k","plain","plain-900k"],
          "capabilities":{"astra":{"reasoning":true,"persistent_reasoning":true},
                          "plain":{"reasoning":true},"plain-900k":{"reasoning":true,"persistent_reasoning":false}}}]}
        """#)
        #expect(all.offersPersistent(provider: "openai-codex", model: "astra"))
        #expect(all.offersPersistent(provider: "openai-codex", model: "astra-900k"))
        #expect(!all.offersPersistent(provider: "openai-codex", model: "plain"))
        #expect(!all.offersPersistent(provider: "openai-codex", model: "plain-900k"))
        #expect(!all.offersPersistent(provider: "nous", model: "astra"))
    }

    @Test func persistentGoesAfterTheHighestLevelOnce() {
        #expect(PersistentReasoning.adding(to: ["low", "high"], when: true) == ["low", "high", "persistent"])
        #expect(PersistentReasoning.adding(to: ["low", "persistent"], when: true) == ["low", "persistent"])
        #expect(PersistentReasoning.adding(to: ["low", "high"], when: false) == ["low", "high"])
        #expect(PersistentReasoning.adding(to: [], when: true).isEmpty)
    }

    @Test func providersKeepOneOrder() {
        let rows = [("zeta", "Zeta"), ("alpha", "alpha"), ("nous", "Nous Portal"), ("beta", "Beta")]
        #expect(ModelProviderOrder.sorted(rows, slug: \.0, name: \.1).map(\.0) == ["nous", "alpha", "beta", "zeta"])
    }

    @Test func pendingUsageSaysSoUntilItSettles() throws {
        let row = try #require(try options(#"""
        {"providers":[{"slug":"openai-codex","name":"OpenAI Codex","authenticated":true,"models":["astra"],"usage_pending":true}]}
        """#).providers.first)
        #expect(row.usagePending)
        #expect(PickerUsage.lines(row) == [UsageLimitsModel.checkingLimits])
        #expect(!PickerUsage.lines(row, settled: true).contains(UsageLimitsModel.checkingLimits))
    }

    @Test func olderGatewayAsksNothingAgain() throws {
        let all = try options(#"{"providers":[{"slug":"nous","name":"Nous Portal","authenticated":true,"models":["demo-1"]}]}"#)
        #expect(!all.providers[0].usagePending)
        #expect(!UsageCatchUp.needed(all))
    }

    @Test @MainActor func catchUpIsBounded() async throws {
        let pending = try options(#"{"providers":[{"slug":"nous","name":"Nous Portal","authenticated":true,"models":["demo-1"],"usage_pending":true}]}"#)
        let done = try options(#"{"providers":[{"slug":"nous","name":"Nous Portal","authenticated":true,"models":["demo-1"]}]}"#)
        var reads = 0
        var slept: [Duration] = []
        let gaveUp = await UsageCatchUp.run(options: { pending }, sleep: { slept.append($0) }, read: { reads += 1 })
        #expect(gaveUp)
        #expect(reads == UsageCatchUp.delays.count)
        #expect(slept == UsageCatchUp.delays)

        reads = 0
        let stillPending = await UsageCatchUp.run(options: { reads < 2 ? pending : done }, sleep: { _ in }, read: { reads += 1 })
        #expect(!stillPending)
        #expect(reads == 2)
    }
}
