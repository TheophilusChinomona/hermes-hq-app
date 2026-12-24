// Hermes 1.1: one saved project can belong to several bots (`agents`, `projects.set_agents`).

import Foundation
import Testing
@testable import HermesHQNative

@MainActor struct Hermes110ProjectAgentsTests {
    nonisolated final class Shared: @unchecked Sendable {
        private let lock = NSLock()
        private var value: [String]
        init(_ value: [String]) { self.value = value }
        var agents: [String] { get { lock.withLock { value } } set { lock.withLock { value = newValue } } }
    }

    nonisolated private static let saved: JSONValue = ["id": "p_app", "label": "App", "path": "/h/app", "repos": []]
    nonisolated private static let found: JSONValue = ["id": "/h/app", "label": "app", "path": "/h/app", "isAuto": true, "repos": []]

    private func gateway(_ shared: Shared, names agents: Bool = true) -> BotsFakeGatewayClient {
        let client = BotsFakeGatewayClient()
        client.on("projects.tree") { params in
            ["projects": [shared.agents.contains(params["profile"]?.string ?? "") ? Self.saved : Self.found]]
        }
        client.on("projects.list") { _ in
            var row: [String: JSONValue] = ["id": "p_app", "name": "App"]
            if agents { row["agents"] = .array(shared.agents.map(JSONValue.string)) }
            return ["projects": [.object(row)]]
        }
        client.on("projects.set_agents") { params in
            let next = params["agents"]?.array?.compactMap(\.string) ?? []
            guard !next.isEmpty else { throw RPCError(code: 4000, message: "agents must be a non-empty list", data: nil) }
            shared.agents = next
            return ["project": ["id": "p_app", "agents": .array(next.map(JSONValue.string))]]
        }
        client.on("projects.create") { params in
            ["project": ["id": "p_new", "name": params["name"] ?? .null, "primary_path": params["folders"]?[0] ?? .null]]
        }
        return client
    }

    private func store(_ client: BotsFakeGatewayClient) -> SessionStore {
        SessionStore(client: client, account: .botsTestAccount, cacheDirectory: BotsTest.tempDirectory(), timing: .fast)
    }

    @Test func aProjectWithoutAgentsIsNotShareable() {
        #expect(ProjectSharing.read(["projects": [["id": "p_app", "name": "App"]]], id: "p_app") == nil)
        #expect(ProjectSharing.read(["projects": [["id": "p_app", "agents": ["ivy"]]]], id: "p_other") == nil)
        let sharing = ProjectSharing.read(["projects": [["id": "p_app", "agents": ["ivy", "wren"]]]], id: "p_app")
        #expect(sharing == ProjectSharing(id: "p_app", agents: ["ivy", "wren"]))
    }

    @Test func theLastBotCannotLeave() {
        let one = ProjectSharing(id: "p", agents: ["ivy"])
        #expect(one.switching("ivy", on: false) == nil)
        #expect(one.switching("ivy", on: true) == nil)
        #expect(one.switching("wren", on: true) == ["ivy", "wren"])
        #expect(ProjectSharing(id: "p", agents: ["ivy", "wren"]).switching("ivy", on: false) == ["wren"])
    }

    @Test func switchingABotSendsTheWholeListAndReadsThatBotAgain() async throws {
        let shared = Shared(["ivy"]), client = gateway(shared), store = store(client)
        defer { store.stop() }
        _ = try await store.projects(for: "ivy")
        _ = try await store.projects(for: "wren")
        // Another device added a bot meanwhile: it is kept.
        shared.agents = ["ivy", "juno"]
        let after = try await store.setProjectBot(key: "/h/app", profile: "wren", on: true)
        #expect(after?.agents == ["ivy", "juno", "wren"])
        let call = try #require(client.calls("projects.set_agents").last)
        #expect(call.params["id"]?.string == "p_app" && call.params["profile"]?.string == "ivy")
        #expect(call.params["agents"] == ["ivy", "juno", "wren"])
        #expect(store.projectsByProfile["wren"]?.first?.id == "p_app", "read again")

        _ = try await store.setProjectBot(key: "/h/app", profile: "wren", on: false)
        #expect(shared.agents == ["ivy", "juno"])
        #expect(store.projectsByProfile["wren"]?.contains { $0.id == "p_app" } == false)
    }

    @Test func aNewBotJoinsTheSavedProject() async throws {
        let shared = Shared(["ivy"]), client = gateway(shared), store = store(client)
        defer { store.stop() }
        _ = try await store.projects(for: "ivy")
        let project = try await store.sharedOrNewProject(name: "App", folder: "/h/app", profile: "wren")
        #expect(project.id == "p_app" && shared.agents == ["ivy", "wren"])
        #expect(client.calls("projects.create").isEmpty)
    }

    @Test func anOlderGatewayMakesOneProjectPerBotAsBefore() async throws {
        let shared = Shared(["ivy"]), client = gateway(shared, names: false), store = store(client)
        defer { store.stop() }
        _ = try await store.projects(for: "ivy")
        #expect(await store.projectSharing(key: "/h/app") == nil, "no Bots section")
        let project = try await store.sharedOrNewProject(name: "App", folder: "/h/app", profile: "wren")
        #expect(project.id == "p_new")
        #expect(client.calls("projects.set_agents").isEmpty)
        #expect(client.calls("projects.create").last?.params["profile"]?.string == "wren")
    }
}
