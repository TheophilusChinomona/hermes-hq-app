import Foundation
import Testing
@testable import HermesHQNative

@MainActor
struct CardDiscoveryTests {
    private let root = PushPolicy.route

    @Test func checkAndRepairOnlyMissingCards() async {
        let push = registrar(available: false, authorized: false, enabled: false)
        var writes = [String]()
        push.call = { path, method, _ in
            if method == "GET" {
                return (200, ["ok": true, "draftCards": true, "actCards": false,
                              "shoppingCards": true, "shoppingCardsShown": true, "travelCards": true])
            }
            writes.append(path)
            return path.hasSuffix("/travel/cards") ? (503, nil) : (200, ["ok": true])
        }
        let other = await push.checkCards(owner: "other", repair: true)
        #expect(other == .locked)
        let before = await push.checkCards(owner: "fixture", repair: false)
        #expect(before.rows.first?.state == "Needs repair")
        #expect(writes.isEmpty)
        let after = await push.checkCards(owner: "fixture", repair: true)
        #expect(writes == [root + "/drafts/cards", root + "/travel/cards"])
        #expect(after.rows.map(\.state) == ["Restored", "Off", "Unavailable", "Working", "Needs repair"])
    }

    @Test func draftDeliveryHintsCanOnlyRestrictSending() throws {
        let args: JSONValue = ["app": "Slack (Studio)", "to": "#design", "body": "Please review.",
                               "delivery": "read_only", "file_name": "Launch.pdf"]
        let call = ToolCall(id: "launch", name: DraftCards.tool, title: "Draft message",
                            argsText: ChatJSON.stringify(args), summary: nil, state: .done, durationSeconds: 0.1)
        var draft = try #require(DraftCards.draft(call))
        #expect(draft.isSlack && draft.shareOnly)
        #expect(PromptLayout.draftButtonTitle(.send, draft: draft) == "Share…")
        draft.delivery = ""
        #expect(draft.shareOnly)
        draft.fileName = ""
        #expect(PromptLayout.draftButtonTitle(.send, draft: draft) == "Review…")
        #expect(PromptLayout.draftButtonTitle(.send) == "Send")
    }

    private func registrar(available: Bool, authorized: Bool, enabled: Bool) -> PushRegistrar {
        let suite = "hq.cards." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        var prefs = NotificationPrefs()
        prefs.enabled = enabled
        prefs.save(defaults)
        let push = PushRegistrar(defaults: defaults, answersVault: PushAnswersVault(service: suite, account: "fixture"))
        push.availableOverride = available
        push.isAuthorized = { authorized }
        push.setOwner("fixture")
        return push
    }

    @Test func cardsWorkIndependentlyOfDeviceDelivery() async {
        for (available, authorized, enabled) in [(false, true, true), (true, false, true),
                                                  (true, true, false), (true, true, true)] {
            let push = registrar(available: available, authorized: authorized, enabled: enabled)
            var requests = [String]()
            push.call = { path, method, body in
                #expect(body == nil)
                requests.append(method + " " + path)
                if method == "GET" {
                    return (200, ["ok": true, "delivery": NSNull(), "seal": false, "draftCards": true,
                                  "actCards": true, "alertCards": true, "shoppingCards": true, "travelCards": true])
                }
                return path.hasSuffix("/asks/cards") ? (503, nil) : (200, ["ok": true])
            }
            await push.register()
            if !available || !authorized || !enabled { await push.register() }
            let expected = ["GET " + root + "/status"] + ["drafts", "asks", "alerts", "shopping", "travel"].map {
                "PUT " + root + "/" + $0 + "/cards"
            }
            #expect(requests == expected)
            #expect(!push.active)
        }
    }

    @Test func disabledAcknowledgedLegacyAndFailedStatusAreRespected() async {
        for status in [200, 404, 503] {
            let push = registrar(available: false, authorized: false, enabled: false)
            var writes = [String]()
            push.call = { path, method, _ in
                if method == "PUT" { writes.append(path) }
                return (status, ["ok": true, "draftCards": false, "askCards": true,
                                 "alertCards": true, "alertCardsShown": true, "travelCards": true])
            }
            await push.register()
            #expect(writes == (status == 200 ? [root + "/travel/cards"] : []))
        }
    }

    @Test func repairTargetsOnlyTheSelectedWritableGateway() async {
        let push = registrar(available: false, authorized: false, enabled: false)
        var methods = [String]()
        let call: PushRegistrar.Call = { _, method, _ in
            methods.append(method)
            return (200, ["ok": true, "draftCards": true])
        }
        push.reconcileOwners(["fixture": call, "other": { _, _, _ in
            Issue.record("Contacted an unrelated gateway")
            return (500, nil)
        }])
        let wrong = await push.checkCards(owner: "other", repair: true)
        #expect(wrong == .locked)
        let repaired = await push.checkCards(owner: "fixture", repair: true)
        #expect(repaired.rows.first?.state == "Restored")
        push.registrations["fixture"]?.registrationAllowed = { false }
        let locked = await push.checkCards(owner: "fixture", repair: true)
        #expect(locked == .locked)
        #expect(methods == ["GET", "PUT"])
    }

    @Test func noWritesAfterSwitchOrLock() async {
        for switchAfter in [0, 1, 2] {
            let push = registrar(available: false, authorized: false, enabled: false)
            var methods = [String]()
            let call: PushRegistrar.Call = { [weak push] _, method, _ in
                methods.append(method)
                if methods.count == switchAfter { push?.setOwner("other") }
                return (200, ["ok": true, "draftCards": true, "actCards": true])
            }
            push.call = call
            push.registrationAllowed = { switchAfter != 0 }
            await push.register()
            #expect(methods == Array(["GET", "PUT"].prefix(switchAfter)))
        }
    }
}
