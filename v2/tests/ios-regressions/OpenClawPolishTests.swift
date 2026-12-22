// OpenClaw overview, "Needs you" and the gateway page address. Fictional stand-ins only.
import Foundation
import Testing
@testable import HermesHQNative

@MainActor
struct OpenClawPolishTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private var soon: JSONValue { .number((now.timeIntervalSince1970 + 60) * 1000) }

    @Test func needsYouListsOnlyWhatWaitsMostUrgentFirst() {
        var reads = OpenClawAttention.Reads()
        reads.approvals = [["items": [
            ["id": "one", "request": ["command": "print proof"], "expiresAtMs": soon],
            ["id": "old", "request": ["command": "expired"], "expiresAtMs": 1],
        ]]]
        reads.questions = ["questions": [
            ["id": "q", "questions": [["questionId": "a", "question": "Which paper?"]]],
            ["id": "done", "status": "answered", "questions": [["questionId": "a", "question": "Done?"]]],
        ]]
        reads.devices = ["pending": [["requestId": "d", "displayName": "iPad", "remoteIp": "192.0.2.4"]]]
        reads.nodes = ["pending": [["requestId": "n", "displayName": "iPad", "remoteIp": "192.0.2.4"]]]
        reads.channels = ["channelLabels": ["slack": "Slack"], "statusIssues": [
            ["channel": "slack", "message": "Token rejected."], ["channel": "slack", "message": "Again."],
        ]]
        let items = OpenClawAttention.items(reads, now: now)
        #expect(items.map(\.kind) == [.approvals, .questions, .devices, .channel])
        #expect(items.map(\.count) == [1, 1, 1, 1])
        #expect(items.map(\.detail) == ["print proof", "Which paper?", "iPad", "Token rejected."])
        #expect(OpenClawAttention.items(.init(), now: now).isEmpty)
    }

    @Test func controlPageNeverCarriesALoginOrAnUnreachableLoopback() throws {
        let base = try #require(URL(string: "wss://studio.example.com/"))
        #expect(OpenClawControlUI.url(advertised: nil, baseURL: base)?.absoluteString == "https://studio.example.com/")
        #expect(OpenClawControlUI.url(advertised: "https://a:b@claw.example.com/ui?token=x#y", baseURL: base)?.absoluteString
                == "https://claw.example.com/ui")
        #expect(OpenClawControlUI.url(advertised: "http://127.0.0.1:18789/ui?token=x", baseURL: base)?.absoluteString
                == "https://studio.example.com/ui")
        #expect(OpenClawControlUI.url(advertised: "javascript:alert(1)", baseURL: base)?.absoluteString == "https://studio.example.com/")
    }

    @Test func overviewShowsTheNextEnabledJobsAndWhatIsLeft() {
        let jobs = OpenClawOverview.Model.next([
            ["id": "late", "name": "Late", "state": ["nextRunAtMs": .number((now.timeIntervalSince1970 + 900) * 1000)]],
            ["id": "soon", "name": "Soon", "state": ["nextRunAtMs": soon]],
            ["id": "off", "name": "Off", "enabled": false, "state": ["nextRunAtMs": soon]],
            ["id": "past", "name": "Past", "state": ["nextRunAtMs": 1]],
        ], now: now)
        #expect(jobs.map(\.id) == ["soon", "late"])
        let limits = OpenClawOverview.Model.limits(["providers": [["provider": "studio", "windows": [["label": "Week", "usedPercent": 25]]]]])
        #expect(limits.map(\.left) == [0.75])
    }
}
