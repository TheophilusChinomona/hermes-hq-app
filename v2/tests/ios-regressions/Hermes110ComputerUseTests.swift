import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

@Suite("Hermes 1.1.0 Computer Use status and steps", .serialized)
@MainActor
struct Hermes110ComputerUseTests {
    private func store(_ client: BotsFakeGatewayClient) -> CapabilitiesStore {
        let store = CapabilitiesStore(client: client)
        store.pollInterval = .milliseconds(5)
        return store
    }

    @Test func readyAndMissingPermission() throws {
        let ready = try #require(ComputerUseStatus.read(["platform": "darwin", "platform_supported": true, "installed": true, "version": "0.9.1",
                                                         "ready": true, "can_grant": true, "accessibility": true, "screen_recording": true]))
        #expect(!ready.offersGrant && ready.showsPermissions && ready.version == "0.9.1")
        let missing = try #require(ComputerUseStatus.read(["platform": "darwin", "platform_supported": true, "installed": true,
                                                           "ready": false, "can_grant": true, "accessibility": true, "screen_recording": false]))
        #expect(missing.offersGrant && missing.screenRecording == false)
        let absent = try #require(ComputerUseStatus.read(["platform": "darwin", "platform_supported": true, "installed": false, "can_grant": true]))
        #expect(!absent.offersGrant && !absent.showsPermissions, "nothing to give a permission to")
        let linux = try #require(ComputerUseStatus.read(["platform": "linux", "platform_supported": true, "installed": true, "ready": nil, "can_grant": false]))
        #expect(linux.ready == nil && !linux.offersGrant && !linux.showsPermissions)
        #expect(ComputerUseStatus.read(["ok": true]) == nil)
    }

    @Test func nothingOnAnOlderHermesOrAnUnsupportedComputer() async throws {
        let client = BotsFakeGatewayClient()
        #expect(try await store(client).computerUseStatus("ivy") == nil, "404")
        client.onREST { _, _, _, _ in try JSONValue.object(["platform": "freebsd", "platform_supported": false]).encoded() }
        #expect(try await store(client).computerUseStatus("ivy") == nil)
        client.onREST { _, _, _, _ in throw HTTPError(status: 500, body: nil) }
        await #expect(throws: (any Error).self) { try await self.store(client).computerUseStatus("ivy") }
    }

    private func grant(exit code: Int) async throws -> (Bool, BotsFakeGatewayClient) {
        let client = BotsFakeGatewayClient()
        let polls = Mutex(0)
        client.onREST { method, path, _, _ in
            if method == "POST" { return try JSONValue.object(["ok": true, "name": "computer-use-grant", "pid": 4]).encoded() }
            #expect(path == "/api/actions/computer-use-grant/status")
            let count = polls.withLock { $0 += 1; return $0 }
            let done = count > 2
            return try JSONValue.object(["name": "computer-use-grant", "running": .bool(!done), "exit_code": done ? .number(Double(code)) : .null,
                                         "lines": []]).encoded()
        }
        return (try await store(client).grantComputerUse("ivy"), client)
    }

    @Test func askingFollowsTheActionToItsEnd() async throws {
        let (ok, client) = try await grant(exit: 0)
        #expect(ok)
        #expect(client.restCalls.filter { $0.method == "GET" }.count == 3)
        #expect(client.restCalls.allSatisfy { $0.query.contains(URLQueryItem(name: "profile", value: "ivy")) })
        #expect(try await grant(exit: 1).0 == false)
    }

    // MARK: Grouped steps

    private let group: JSONValue = ["action": "run_steps", "app": "Notes", "steps": [
        ["action": "click", "coordinate": [10, 20]], ["action": "type", "text": "hunter2-secret"], ["action": "key", "keys": "cmd+s"],
        ["action": "teleport", "text": "hunter2-secret"],
    ]]

    @Test func stepsAreVerbsNeverWhatWasTyped() {
        let steps = ScreenshotRules.screenSteps(tool: "computer_use", args: group)
        #expect(steps.count == 4)
        #expect(steps.last == "Used the computer", "an action this app doesn't know")
        #expect(!steps.joined().contains("hunter2") && !steps.joined().contains("cmd+s"))
        #expect(ScreenshotRules.screenSteps(tool: "computer_use", args: .string(ChatJSON.stringify(group))) == steps)
        #expect(ScreenshotRules.shotCaption(tool: "computer_use", args: group) == "Did 4 steps in Notes")
    }

    @Test func otherCallsReadAsBefore() {
        #expect(ScreenshotRules.screenSteps(tool: "computer_use", args: ["action": "click"]).isEmpty)
        #expect(ScreenshotRules.screenSteps(tool: "terminal", args: group).isEmpty)
        #expect(ScreenshotRules.shotCaption(tool: "computer_use", args: ["action": "click", "app": "Safari"]) == "Clicked in Safari")
        #expect(ScreenshotRules.shotCaption(tool: "computer_use", args: ["action": "focus_app", "app": "Notes"]) == "Switched to Notes")
        #expect(ScreenshotRules.shotCaption(tool: "computer_use", args: ["action": "run_steps", "steps": [["action": "click"]]]) == "Did 1 step")
    }
}
