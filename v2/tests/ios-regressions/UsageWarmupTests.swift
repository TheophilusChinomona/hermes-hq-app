import Foundation
import Testing
import UIKit
@testable import HermesHQNative

@Suite("Usage refresh limits")
struct UsageWarmupTests {
    private func catalog(_ slug: String = "anthropic", usage: JSONValue? = nil) -> ModelOptions {
        var row: [String: JSONValue] = ["slug": .string(slug), "name": "Example provider", "authenticated": true, "models": ["example-model"]]
        if let usage { row["usage"] = usage }
        return ModelOptions(json: ["providers": [.object(row)]])
    }

    @Test(arguments: ["anthropic", "claude", "claude-code", "claude-subscription", "claude-subscription-directsdk-experimental"])
    func missingUsageKeepsSubscriptionVisible(slug: String) {
        for usage: JSONValue? in [nil, .null, [:], ["windows": []]] {
            let options = catalog(slug, usage: usage)
            let blocks = UsageLimitsModel.blocks(options, currentProvider: "")
            #expect(blocks.first?.provider == slug)
            #expect(blocks.first?.notes == [UsageLimitsModel.limitsUnavailable])
            #expect(blocks.first?.gauges.isEmpty == true)
            #expect(!UsageLimitsModel.worthAskingAgain(options))
            #expect(!SidebarUsage.hasPendingUsage(options.providers[0]))
        }
    }

    @Test func unknownKeysClearPreviousGaugesEvenProvisionally() {
        let old = catalog("openrouter", usage: ["windows": [["label": "API key quota", "used_percent": 0]]])
        for usage: JSONValue? in [nil, .null, ["windows": [], "details": ["Credits balance: $12.34"]],
                                 ["accounts": [["id": "example-key", "label": "API key", "state": "unknown", "windows": []]]]] {
            let incoming = catalog("openrouter", usage: usage)
            for provisional in [false, true] {
                let merged = SidebarUsage.stabilized(incoming: incoming, sameProfile: old, displayed: old, isProvisional: provisional)
                let blocks = UsageLimitsModel.blocks(merged, currentProvider: "")
                #expect(blocks.flatMap(\.gauges).isEmpty)
                if usage?["accounts"] != nil { #expect(blocks.first?.notes == [UsageLimitsModel.notReported]) }
                #expect(!UsageLimitsModel.worthAskingAgain(merged))
            }
        }
    }

    @MainActor @Test func failedSubscriptionUsesOneReadAndKeepsNormalThrottle() async {
        for usage: JSONValue? in [nil, .null, ["windows": []], ["unavailable": true]] {
            let engine = SidebarUsageEngine()
            var reads = 0
            var sleeps = 0
            engine.currentAccount = { "example-gateway" }
            engine.sleep = { _ in sleeps += 1; await Task.yield() }
            engine.fetchCatalog = { _ in reads += 1; return catalog(usage: usage) }
            engine.refresh(reason: .initial)
            await engine.waitForIdle()
            #expect(reads == 1)
            #expect(sleeps == 0)
            #expect(engine.blocks.first?.notes == [usage?["unavailable"]?.bool == true ? "Usage temporarily unavailable" : UsageLimitsModel.limitsUnavailable])
            engine.refresh(reason: .foreground)
            await engine.waitForIdle()
            #expect(reads == 1)
            engine.forget()
        }
    }

    @MainActor @Test func failedColdReadbackStopsTheBurst() async {
        let engine = SidebarUsageEngine()
        var reads = 0
        engine.currentAccount = { "example-gateway" }
        engine.sleep = { _ in await Task.yield() }
        engine.fetchCatalog = { _ in
            reads += 1
            if reads > 1 { throw CancellationError() }
            return catalog("openai-codex")
        }
        engine.refresh(reason: .initial)
        await engine.waitForIdle()
        #expect(reads == 2)
        engine.forget()
    }

    @MainActor @Test func unavailablePanelSimulatorEvidence() async throws {
        let options = ModelOptions(providers:
            catalog("nous", usage: ["windows": [["label": "Weekly", "used_percent": 25]]]).providers
            + catalog().providers
            + catalog("openrouter", usage: ["accounts": [["id": "example-key", "label": "API key", "state": "unknown", "windows": []]]]).providers
            + catalog("openai-codex", usage: ["windows": [["label": "Weekly", "used_percent": 68]]]).providers)
        let blocks = UsageLimitsModel.blocks(options, currentProvider: "anthropic")
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 375, height: 500)
        window.rootViewController = UsageAvailabilityFixture.make(blocks)
        window.makeKeyAndVisible()
        defer { window.isHidden = true }
        for (name, style) in [("light", UIUserInterfaceStyle.light), ("dark", .dark)] {
            window.overrideUserInterfaceStyle = style
            window.rootViewController?.view.setNeedsLayout()
            window.layoutIfNeeded()
            try await Task.sleep(for: .milliseconds(300))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            let data = try #require(image.pngData())
            try data.write(to: URL.documentsDirectory.appendingPathComponent("usage-unavailable-\(name).png"))
        }
    }

    @Test func explicitLastKnownRetainsDateAndExpires() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let options = catalog(usage: ["last_known": [
            "as_of": .string(now.addingTimeInterval(-300).ISO8601Format()),
            "expires_at": .string(now.addingTimeInterval(3600).ISO8601Format()),
            "reason": "throttled", "windows": [["label": "Session", "used_percent": 40]]
        ]])
        let block = UsageLimitsModel.blocks(options, currentProvider: "", now: now).first
        #expect(block?.gauges.first?.stale == true)
        #expect(block?.gauges.first?.left == 0.6)
        #expect(block?.notes.first?.contains("Last read 5m ago") == true)
        #expect(!UsageLimitsModel.worthAskingAgain(options))
        #expect(UsageLimitsModel.blocks(options, currentProvider: "", now: now.addingTimeInterval(3600)).flatMap(\.gauges).isEmpty)
    }

    @Test func builtInSubscriptionBackendsWarmAndFetchModeOnDemandParses() {
        for slug in ["opencode-go", "github-copilot", "kimi-coding", "minimax-oauth", "openai-codex"] {
            let missing = catalog(slug, usage: nil)
            let empty = catalog(slug, usage: ["windows": []])
            #expect(UsageLimitsModel.canWarmUsage(missing.providers[0]))
            #expect(UsageLimitsModel.worthAskingAgain(missing))
            #expect(UsageLimitsModel.worthAskingAgain(empty))
            #expect(SidebarUsage.hasPendingUsage(empty.providers[0]))
        }
        // Pay-as-you-go Nous with empty windows array does not spin catalog warm retries.
        let nousEmpty = catalog("nous", usage: ["windows": []])
        #expect(!UsageLimitsModel.worthAskingAgain(nousEmpty))
        #expect(ModelOptions(json: ["provider": "nous-portal", "providers": []]).needsNousBars)

        let rowDemand = ModelOptions(json: [
            "providers": [
                ["slug": "studio", "name": "Studio", "authenticated": true, "fetch_mode": "on_demand", "models": ["demo"]]
            ]
        ])
        #expect(rowDemand.providers[0].usage?.isOnDemand == true)
        #expect(rowDemand.demandProviders.count == 1)

        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let lastKnownWithUnavailable = catalog("anthropic", usage: [
            "unavailable": true,
            "windows": [],
            "last_known": [
                "as_of": .string(now.addingTimeInterval(-120).ISO8601Format()),
                "expires_at": .string(now.addingTimeInterval(600).ISO8601Format()),
                "reason": "throttled",
                "windows": [["label": "Session", "used_percent": 30]],
            ],
        ])
        let stale = UsageLimitsModel.blocks(lastKnownWithUnavailable, currentProvider: "anthropic", now: now).first
        #expect(stale?.gauges.first?.left == 0.7)
        let expired = UsageLimitsModel.blocks(lastKnownWithUnavailable, currentProvider: "anthropic", now: now.addingTimeInterval(600)).first
        #expect(expired?.gauges.isEmpty == true)
        #expect(expired?.notes == ["Usage temporarily unavailable"])

        let openRouter = OpenRouterUsage.notes([
            "nous_route": false,
            "lines": ["Provider: openrouter", "Credits balance: $1,234.50", "API key usage: $1,000.00 total • $12.34 today"],
        ])
        #expect(openRouter == ["$1,234.50 credits left", "$1,000.00 spent on this key • $12.34 today"])
        #expect(OpenRouterUsage.notes(["nous_route": false, "lines": ["Provider: openrouter", "Credits balance: unlimited"]]) == ["unlimited credits left"])

        let claw = OpenClawUsageStatusSnapshot.parse([
            "providers": [
                ["provider": "anthropic", "display_name": "Claude", "error": "raw-secret", "windows": []],
                ["provider": "openai-codex", "display_name": "Codex", "windows": [["label": "Session", "used_percent": 20]]],
            ],
        ])
        let clawBlocks = claw.toUsageBlocks(now: now)
        #expect(clawBlocks.count == 2)
        #expect(clawBlocks[0].notes == ["Some usage couldn’t be refreshed"])
        #expect(abs((clawBlocks[1].gauges.first?.left ?? 0) - 0.8) < 0.001)
    }
}
