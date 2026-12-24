import Foundation
import Testing
@testable import HermesHQNative

/// Plugin permissions before an install, plugins that run a bot elsewhere, and the updates switch (Hermes 1.1.0).
@MainActor struct Hermes110PluginsTests {
    private func inspected(_ declared: JSONValue) -> PluginResult {
        .read(["ok": true, "sha": "abc", "capabilities": ["declared": declared, "hash": "h1", "descriptions": ["network": "Reaches the internet"]]])
    }

    @Test func theQuestionNamesWhatThePluginMayDo() {
        let some = inspected(["network", "files"])
        let words = PluginInstallWords.message(what: "Notes", bot: "Otto", host: "your computer", inspected: some, sayUnlisted: true)
        #expect(words.contains("• network: Reaches the internet") && words.contains("• files"))
        #expect(PluginInstallWords.action(some) == "Grant & Install")
        #expect(PluginInstallWords.action(inspected([])) == "Install")
        #expect(some.capabilityConsent == PluginCapabilityConsent(sha: "abc", hash: "h1"))
    }

    @Test func anOlderGatewaySaysThePermissionsAreNotListed() {
        func words(_ unlisted: Bool, moved: Bool = false) -> String {
            PluginInstallWords.message(what: "Notes", bot: "Otto", host: "your computer", inspected: nil, sayUnlisted: unlisted, moved: moved)
        }
        #expect(words(true).contains(PluginInstallWords.unlisted))
        #expect(!words(false).contains(PluginInstallWords.unlisted))
        #expect(PluginInstallWords.action(nil) == "Install")
        #expect(words(true, moved: true).hasPrefix(PluginInstallWords.moved))
    }

    @Test func aRefusalIsReadFromItsMarkerNotItsWords() {
        #expect(PluginRefusal.sourceMoved(RPCError(code: 5026, message: "x", data: ["reason": "source_moved"])))
        #expect(!PluginRefusal.sourceMoved(RPCError(code: 5026, message: "source_moved", data: nil)))
        #expect(PluginRefusal.exists(RPCError(code: 5026, message: "x", data: ["reason": "exists"])))
    }

    @Test func onlyAPluginRunningABotElsewhereMayBeForced() {
        let refused = "Cannot disable plugin 'relay' while it is running profile(s) wren elsewhere. Bring it back first, or pass --force."
        #expect(PluginRefusal.runsElsewhere(RPCError(code: 5026, message: refused, data: nil))
                == "Cannot disable plugin 'relay' while it is running profile(s) wren elsewhere. Bring it back first.")
        #expect(PluginRefusal.runsElsewhere(RPCError(code: 5026, message: "Blocked: dangerous verdict", data: nil)) == nil)
        #expect(PluginRefusal.runsElsewhere(RPCError(code: 4021, message: refused, data: nil)) == nil)
        #expect(PluginAction.toggle(key: "relay", enable: false).params(profile: "p")["force"] == nil)
        #expect(PluginAction.toggle(key: "relay", enable: false, force: true).params(profile: "p")["force"] == true)
        #expect(PluginAction.remove(name: "relay", force: true).params(profile: "p")["force"] == true)
    }

    @Test func theUpdatesSwitchIsReadAndSet() {
        #expect(PluginAction.autoUpdate(enable: nil).params(profile: "wren") == ["action": "auto_update", "profile": "wren"])
        #expect(PluginAction.autoUpdate(enable: false).params(profile: "wren") == ["action": "auto_update", "profile": "wren", "enable": false])
        #expect(PluginAutoUpdate.read(["auto_apply": true, "check_hours": 24])?.footer.contains("every 24 hours") == true)
        #expect(PluginAutoUpdate.read(["auto_apply": false, "check_hours": 1])?.footer.contains("every hour ") == true)
        #expect(PluginAutoUpdate.read(["auto_apply": false])?.on == false)
        #expect(PluginAutoUpdate.read(["ok": true]) == nil)
    }
}
