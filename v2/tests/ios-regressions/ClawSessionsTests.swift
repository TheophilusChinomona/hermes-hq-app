// The OpenClaw Sessions page: what a folded section says, and what a short list has under it. Fictional stand-ins only.
import Foundation
import Testing
@testable import HermesHQNative

@MainActor
struct ClawSessionsTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func chat(_ id: String, _ title: String, minutes: Double, zone: String) -> SessionSummary {
        var chat = SessionSummary(id: id, profile: "otto", title: title, preview: nil,
                                  lastActive: now.addingTimeInterval(-minutes * 60), source: "desktop", unread: false, isRunning: false)
        chat.openClawZone = zone
        return chat
    }

    @Test func aFoldedSectionSaysItsNewestChatAndWhen() throws {
        let live = [chat("agent:otto:a", "Older chat", minutes: 90, zone: "other"), chat("agent:otto:b", "Newer chat", minutes: 5, zone: "other"),
                    chat("agent:otto:c", "Ivy", minutes: 30, zone: "messages")]
        let groups = SessionListPipeline.groups(SessionListInput(
            live: live, collapsedGroups: [SessionListPipeline.openClawSessionsId], openClaw: true, now: now))
        let side = try #require(groups.first { $0.id == SessionListPipeline.openClawSessionsId })
        #expect(side.collapsed)
        #expect(side.latestTitle == "Newer chat")
        #expect(side.newest == now.addingTimeInterval(-300))
        for group in groups { #expect(ClawTile.symbol(group.id) != nil) }
    }

    @Test func onlyAShortListOffersPlacesInPairs() {
        #expect(ClawSessionsFootModel.isShort(rows: 4, folded: 2))
        #expect(!ClawSessionsFootModel.isShort(rows: 5, folded: 2))
        let all = ClawSessionsFootModel.places(handshake: .empty, canChat: true, hasMessages: false, hasJobs: false)
        #expect(all == [.chat, .channels, .automate, .skills])
        let settled = ClawSessionsFootModel.places(handshake: .empty, canChat: true, hasMessages: true, hasJobs: true)
        #expect(settled == [.chat, .skills])
        let readOnly = ClawSessionsFootModel.places(handshake: .empty, canChat: false, hasMessages: true, hasJobs: true)
        #expect(readOnly == [.skills, .memory])
    }

    @Test func aPlaceTheGatewayLacksIsNotOffered() {
        let gateway = OpenClawHandshakeInfo(advertisedMethods: ["sessions.create", "cron.list"], isPopulated: true)
        let places = ClawSessionsFootModel.places(handshake: gateway, canChat: true, hasMessages: false, hasJobs: false)
        #expect(places == [.chat, .automate])
    }

    @Test func aTurnThatEndsChangesOnlyAnOpenClawList() {
        func list(_ active: Bool, zone: String?) -> JSONValue {
            var row: [String: JSONValue] = ["id": "a", "last_active": 10, "is_active": .bool(active)]
            if let zone { row["oc_zone"] = .string(zone) }
            let empty: JSONValue = ["sessions": []]
            return ["recents": ["sessions": [.object(row)]], "cron": empty, "messaging": empty]
        }
        #expect(SidebarFingerprint.of(list(true, zone: "other")) != nil)
        #expect(SidebarFingerprint.of(list(true, zone: "other")) != SidebarFingerprint.of(list(false, zone: "other")))
        #expect(SidebarFingerprint.of(list(true, zone: nil)) == SidebarFingerprint.of(list(false, zone: nil)))
    }
}
