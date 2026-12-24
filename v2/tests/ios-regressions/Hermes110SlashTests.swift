import Foundation
import Testing
@testable import HermesHQNative

/// Preapproved Only for one chat.
@Suite("Hermes 1.1.0 approvals mode", .serialized)
@MainActor
struct Hermes110SlashTests {
    private func catalog(_ extra: [String: JSONValue] = [:]) -> CommandsCatalog {
        var json: [String: JSONValue] = ["pairs": [["/approvals", ""], ["/goal", ""]], "skills": ["/trip-notes": ["name": "trip-notes"]]]
        json.merge(extra) { $1 }
        return CommandsCatalog(json: .object(json))
    }

    // MARK: Preapproved Only

    @Test func offeredWhereTheGatewayListsIt() {
        #expect(!PreapprovedOnly.offered(nil))
        #expect(!PreapprovedOnly.offered(catalog()))
        #expect(!PreapprovedOnly.offered(catalog(["sub": ["/approvals": ["manual", "smart", "off"]]])))
        #expect(PreapprovedOnly.offered(catalog(["sub": ["/approvals": ["manual", "smart", "preapproved"]]])))
    }

    @Test func hermesWordsSayWhereTheChatStands() {
        #expect(PreapprovedOnly.read("This chat now runs only preapproved commands.") == true)
        #expect(PreapprovedOnly.read("Approval mode: smart\nThis chat: preapproved-only") == true)
        #expect(PreapprovedOnly.read("Preapproved-only is off. Skipped: 2 commands.") == false)
        #expect(PreapprovedOnly.read("Approval mode: smart") == false)
        #expect(PreapprovedOnly.read("Only the owner can change this.") == nil, "a refusal changes nothing")
    }
}
