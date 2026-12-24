// Settings › Gateway › Machines (`/api/gateway-connections`, Hermes 1.1).

import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

@MainActor struct Hermes110AgentMachinesTests {
    nonisolated private static let studio: JSONValue = [
        "id": "studio", "kind": "ssh", "label": "Studio", "host": "studio.example.com", "user": "wren", "port": 2222,
        "keyPath": "/Users/me/.ssh/studio", "remoteProfile": "ivy",
    ]
    nonisolated private static let registry: JSONValue = [
        "version": 1, "connections": [["id": "local", "kind": "local", "label": "This Mac"], studio,
                                      ["id": "cloud", "kind": "remote", "label": "Cloud", "url": "https://hermes.example.com"]],
    ]

    @Test func aGatewayWithoutTheRouteHasNoSection() async {
        let model = AgentMachinesModel(client: PagesFakeClient { _ in throw httpError(404, "Not Found") })
        await model.load()
        #expect(model.machines == nil && model.failure == nil)
    }

    @Test func onlySSHMachinesAreListed() async throws {
        let model = AgentMachinesModel(client: PagesFakeClient { _ in Self.registry })
        await model.load()
        let machine = try #require(model.machines?.first)
        #expect(model.machines?.count == 1)
        #expect(machine.target == "wren@studio.example.com:2222" && !machine.allowed)
    }

    @Test func allowingKeepsEveryField() async throws {
        let client = PagesFakeClient { request in request.method == "GET" ? Self.registry : ["ok": true, "registry": Self.registry] }
        let model = AgentMachinesModel(client: client)
        await model.load()
        let shown = try #require(model.machines?.first)
        var machine = shown
        machine.allowed = true
        #expect(await model.save(machine, shown: shown))
        let body = try #require(client.log.last?.body)
        #expect(client.log.last?.path == "/api/gateway-connections" && client.log.last?.method == "POST")
        #expect(body["id"]?.string == "studio" && body["kind"]?.string == "ssh" && body["label"]?.string == "Studio")
        #expect(body["host"]?.string == "studio.example.com" && body["user"]?.string == "wren" && body["port"]?.int == 2222)
        #expect(body["keyPath"]?.string == "/Users/me/.ssh/studio" && body["remoteProfile"]?.string == "ivy")
        #expect(body["agentExec"]?.bool == true)
        machine.keyPath = " "
        #expect(machine.body["keyPath"]?.string == "", "a cleared field is sent, or the gateway keeps the old one")
    }

    @Test func namesHermesUsesAreRefusedBeforeSending() async {
        let client = PagesFakeClient { _ in Self.registry }
        let model = AgentMachinesModel(client: client)
        var machine = AgentMachine()
        machine.label = "User"
        machine.host = "studio.example.com"
        #expect(!machine.complete)
        #expect(await model.save(machine, shown: nil) == false)
        #expect(model.failure != nil && client.log.isEmpty)
        machine.label = "Studio"
        #expect(machine.complete)
        machine.port = 0
        #expect(!machine.complete)
    }

    @Test func aRefusedSaveKeepsTheListAndSaysWhy() async {
        let client = PagesFakeClient { request in
            if request.method == "GET" { return Self.registry }
            throw httpError(400, "A connection to this SSH host already exists (\"Studio\").")
        }
        let model = AgentMachinesModel(client: client)
        await model.load()
        var machine = AgentMachine()
        machine.label = "Studio Two"
        machine.host = "studio.example.com"
        #expect(await model.save(machine, shown: nil) == false)
        #expect(model.failure?.contains("already exists") == true && model.machines?.count == 1 && model.busy == nil)
    }

    @Test func testAndRemoveUseTheMachinesOwnRoute() async throws {
        let client = PagesFakeClient { request in
            switch request.method {
            case "GET": return Self.registry
            case "DELETE": return ["ok": true, "registry": ["connections": []]]
            default: return ["ok": true, "baseUrl": "http://127.0.0.1:9000", "version": "1.1.0"]
            }
        }
        let model = AgentMachinesModel(client: client)
        await model.load()
        let machine = try #require(model.machines?.first)
        await model.test(machine)
        #expect(client.log.last?.path == "/api/gateway-connections/studio/test")
        #expect(model.tests["studio"] == .init(ok: true, text: "Connected. It runs Hermes 1.1.0."))
        #expect(await model.remove(machine))
        #expect(client.log.last?.path == "/api/gateway-connections/studio" && model.machines == [])
    }

    /// The gateway's machine was changed elsewhere after the page was drawn.
    @Test func aMachineThatChangedElsewhereIsNotWritten() async throws {
        let now = Mutex(Self.registry)
        let client = PagesFakeClient { request in
            let registry = now.withLock { $0 }
            return request.method == "GET" ? registry : ["ok": true, "registry": registry]
        }
        let model = AgentMachinesModel(client: client)
        await model.load()
        let shown = try #require(model.machines?.first)
        now.withLock {
            $0 = ["connections": [["id": "studio", "kind": "ssh", "label": "Studio", "host": "other.example.com", "user": "wren",
                                   "port": 2222, "agentExec": true]]]
        }
        var machine = shown
        machine.allowed = true
        #expect(await model.save(machine, shown: shown) == false)
        #expect(model.failure == AgentMachinesWire.moved && model.machines?.first?.host == "other.example.com")
        #expect(await model.remove(shown) == false)
        await model.test(shown)
        #expect(model.tests["studio"] == .init(ok: false, text: AgentMachinesWire.moved))
        #expect(!client.log.contains { $0.method != "GET" })

        // Taking the permission away needs no match, and keeps the machine as it is now.
        var allowed = shown
        allowed.allowed = true
        #expect(await model.save(shown, shown: allowed))
        let body = try #require(client.log.last?.body)
        #expect(body["agentExec"]?.bool == false && body["host"]?.string == "other.example.com")
    }

    @Test func aYesCoversOneAddressUserPortAndKey() {
        var machine = AgentMachine()
        machine.host = "studio.example.com"
        machine.user = "wren"
        var other = machine
        other.port = 22
        other.label = "Studio"
        #expect(machine.runsWhere(other))
        other.keyPath = "/Users/me/.ssh/studio"
        #expect(!machine.runsWhere(other))
        other = machine
        other.host = "other.example.com"
        #expect(!machine.runsWhere(other))
    }
}
