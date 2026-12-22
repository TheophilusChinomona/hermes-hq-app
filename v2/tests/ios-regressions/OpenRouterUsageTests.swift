import Foundation
import Testing
@testable import HermesHQNative

@MainActor
struct OpenRouterUsageTests {
    private let report: JSONValue = ["nous_route": false, "lines": [
        "Provider: openrouter", "Credits balance: $12.34",
        "API key usage: $7.66 total • $0.20 today • $2.20 this week • $3.50 this month",
        "Unavailable: private message"
    ]]

    @Test func creditsStandAloneOrJoinOneKeyQuota() {
        let notes = OpenRouterUsage.notes(report)
        #expect(notes == ["$12.34 credits left", "$7.66 spent on this key • $0.20 today • $2.20 this week • $3.50 this month"])
        var uncapped: [UsageBlock] = []
        OpenRouterUsage.merge(notes, into: &uncapped)
        #expect(uncapped.count == 1 && uncapped.first?.gauges.isEmpty == true)
        let options = ModelOptions(json: ["provider": "openrouter", "providers": [
            ["slug": "openrouter", "name": "OpenRouter", "usage": [
                "windows": [["label": "API key quota", "used_percent": 25]]
            ]]
        ]])
        var blocks = UsageLimitsModel.blocks(options, currentProvider: options.provider)
        OpenRouterUsage.merge(notes, into: &blocks)
        #expect(blocks.count == 1 && blocks.first?.gauges.first?.left == 0.75)
        #expect(blocks.first?.notes == notes)
        #expect(OpenRouterUsage.provider(in: options, current: "other") == nil)
    }

    @Test func ignoresOtherProvidersAndUnrecognizedText() {
        #expect(OpenRouterUsage.notes(["nous_route": false, "lines": [
            "Provider: openai-codex", "Credits balance: $2.00"
        ]]).isEmpty)
        #expect(OpenRouterUsage.notes(["nous_route": false, "lines": [
            "Provider: openrouter", "Credits balance: $0.00", "API key usage: $0.00 total • private"
        ]]) == ["$0.00 credits left"])
        let options = ModelOptions(json: ["provider": "openrouter", "providers": [
            ["slug": "openrouter", "usage": ["accounts": [["id": "a", "state": "unknown"]]]]
        ]])
        #expect(OpenRouterUsage.provider(in: options, current: "") == nil)
    }

    @Test func coldCatalogRetriesShareOneReadAndSignOutClearsIt() async throws {
        let options = ModelOptions(json: ["provider": "openrouter", "providers": [["slug": "openrouter"]]])
        let row = try #require(OpenRouterUsage.provider(in: options, current: ""))
        let extras = UsageSupplements()
        var reads = 0
        let ready = AsyncStream<Void>.makeStream()
        var events = ready.stream.makeAsyncIterator()
        for _ in 0..<2 {
            extras.loadOpenRouter(row, generation: 1, request: {
                reads += 1
                return report
            }, valid: { true }, changed: { ready.continuation.yield() })
        }
        _ = await events.next()
        #expect(reads == 1 && extras.routerNotes == OpenRouterUsage.notes(report))
        extras.forget()
        #expect(extras.routerNotes.isEmpty && extras.routerExpiry == nil)
    }
}
