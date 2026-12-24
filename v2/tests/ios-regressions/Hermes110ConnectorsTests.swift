import Foundation
import SwiftUI
import Testing
@testable import HermesHQNative

/// Since Hermes 1.1.0 turning an app off is one bot's setting, while a disconnect still takes the account from every bot.
struct Hermes110ConnectorsTests {
    private func account(_ id: String, _ label: String, active: Bool = true, created: String = "2026-12-01") -> ConnectorAccountRow {
        ConnectorAccountRow(connectionId: id, connector: "gmail", status: "active", statusReason: nil, label: label, alias: nil,
                            active: active, createdAt: created, updatedAt: created)
    }

    private func app(_ accounts: [ConnectorAccountRow], label: String? = nil) -> ManagedApp {
        ManagedApp(slug: "gmail", name: "Gmail", description: "", category: "", logoURL: nil, inCatalog: true, connected: true,
                   connectionStatus: "active", statusReason: nil, accountLabel: label, connectedAt: nil, disabledTools: [],
                   enabled: true, orgLocked: false, accounts: accounts)
    }

    @Test func theSwitchSaysWhoItChanges() {
        #expect(ManagedAppWords.accessFooter(bot: "Otto", offForAccount: false).hasPrefix("Only Otto changes."))
        #expect(ManagedAppWords.accessFooter(bot: "Otto", offForAccount: true).hasPrefix("Off for every bot"))
    }

    @Test func disconnectNamesTheAccountItRemoves() {
        let one = app([account("conn-0001", "otto@example.com")])
        #expect(ManagedAppWords.disconnectTitle(app: one) == "Disconnect otto@example.com from Gmail?")
        #expect(ManagedAppWords.disconnectMessage(app: one).contains("Every bot on the same Nous account"))
        #expect(!ManagedAppWords.disconnectMessage(app: one).contains("other"))
        let two = app([account("conn-0002", "wren@example.com", active: false), account("conn-0001", "otto@example.com")])
        #expect(ManagedAppWords.disconnectTitle(app: two).contains("otto@example.com"))
        #expect(ManagedAppWords.disconnectMessage(app: two).contains("Your other account for Gmail stays connected."))
    }

    @Test func anAccountWithNoNameIsToldApartByItsId() {
        #expect(ManagedAppWords.disconnectTitle(app: app([account("conn-9f31", "Gmail")])) == "Disconnect the account ending 9f31 from Gmail?")
        #expect(ManagedAppWords.disconnectTitle(app: app([])) == "Disconnect Gmail?")
        #expect(ManagedAppWords.disconnectTitle(app: app([], label: "otto@example.com")) == "Disconnect otto@example.com from Gmail?")
    }

    // MARK: Server cards

    private func card(_ more: [String: JSONValue]) throws -> ConnectionAsk.Target {
        var row: [String: JSONValue] = ["name": "notes", "display": "Notes", "kind": "mcp", "action": "install", "state": "pending"]
        row.merge(more) { _, new in new }
        return try #require(ConnectionAsk(["op_id": "op", "seq": 1, "targets": [.object(row)]])?.targets.first)
    }

    @Test func aServerCardShowsEverythingItRuns() throws {
        let command = "node server.js " + String(repeating: "--flag ", count: 100) + "end"
        let target = try card(["update": true, "launch": ["kind": "stdio", "target": .string(command), "previous_target": "node old.js",
                                                          "cwd": "/Users/me/notes", "env": ["NOTES_KEY", "HOME"]]])
        #expect(target.isUpdate)
        #expect(target.launch?.facts.map(\.caption) == ["Runs a command on the Hermes computer", "Was", "Folder", "Environment variables"])
        #expect(target.launch?.facts.map(\.text) == [command, "node old.js", "/Users/me/notes", "NOTES_KEY, HOME"])
        #expect(target.launch?.facts.first?.isLong == true)
        let remote = try card(["launch": ["kind": "remote", "target": "https://notes.example.com/mcp"]])
        #expect(remote.launch?.facts == [LaunchFact(caption: "Contacts a web address", text: "https://notes.example.com/mcp")])
    }

    @Test func anOlderServerCardIsShownAsBefore() throws {
        #expect(try card(["launch": ["target": "npx notes"]]).launch?.facts == [LaunchFact(caption: "", text: "npx notes")])
        #expect(try card([:]).launch == nil && !(try card([:]).isUpdate))
    }

    @Test func aServerTurnedOffIsNotCalledConnected() throws {
        func title(_ more: [String: JSONValue], working: Bool = false) throws -> String {
            shape(ConnectionCardView.words(try card(more), bot: "Otto", waiting: false, working: working).title)
        }
        // Two keys built from the same words are not always `==`, so their format and values are compared.
        func shape(_ key: LocalizedStringKey) -> String {
            var text = ""
            dump(key, to: &text)
            return text
        }
        let name = "Notes"
        #expect(try title(["action": "disable", "state": "connected"]) == shape("\(name) is off"))
        #expect(try title(["action": "remove"], working: true) == shape("Removing \(name)…"))
        #expect(try title(["update": true, "state": "failed"]) == shape("\(name) couldn’t be updated"))
        #expect(try title([:]) == shape("Add the \(name) server"))
        #expect(try title(["kind": "connector", "action": "connect", "state": "connected"]) == shape("\(name) connected"))
    }
}
