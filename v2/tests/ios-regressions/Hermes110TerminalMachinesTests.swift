// A Terminal tab on another saved gateway's computer, without switching to it.

import Foundation
import Testing
import UIKit
@testable import HermesHQNative

@MainActor struct Hermes110TerminalMachinesTests {
    nonisolated final class Sockets: GatewayTerminalSockets, @unchecked Sendable {
        private let lock = NSLock()
        private var made: [FakeTerminalSocket] = []
        var all: [FakeTerminalSocket] { lock.withLock { made } }
        func terminalSocket(query: [URLQueryItem]) async throws -> any TerminalSocketing {
            let socket = FakeTerminalSocket()
            socket.ready(offset: 0)
            lock.withLock { made.append(socket) }
            return socket
        }
        var typed: String {
            all.flatMap(\.sent).compactMap { if case .binary(let data) = $0 { String(data: data, encoding: .utf8) } else { nil } }.joined()
        }
    }

    private static func account(_ host: String) -> GatewayAccount {
        GatewayAccount(id: "https://\(host)|me", baseURL: URL(string: "https://\(host)")!, kind: .password, username: "me", label: host)
    }

    private static func row(_ account: GatewayAccount, title: String, signedIn: Bool = true) -> GatewayAccountRow {
        GatewayAccountRow(id: account.id, account: account, title: title, subtitle: "", label: nil, hostAndPort: account.label,
                          accountName: "me", isCurrent: false, hasSession: signedIn, news: 0)
    }

    @MainActor final class Rig {
        let home: GatewayAccount, studio: GatewayAccount
        let homeSockets = Sockets(), studioSockets = Sockets()
        var choices: [TerminalMachineChoice]
        var changed: (@MainActor () -> Void)?
        var addOn: JSONValue = ["terminal": true, "terminalOff": false]
        private(set) var page: TerminalViewController!
        private let window: UIWindow
        private let locked = TerminalSettings.requiresUnlock

        init() throws {
            // Without a scene the page never appears, and it opens its shell when it does.
            let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
            window = UIWindow(windowScene: scene)
            window.frame = CGRect(x: 0, y: 0, width: 390, height: 844)
            let tag = UUID().uuidString.prefix(8).lowercased()
            home = Hermes110TerminalMachinesTests.account("home-\(tag).example.com")
            studio = Hermes110TerminalMachinesTests.account("studio-\(tag).example.com")
            choices = [TerminalMachineChoice(account: studio, name: "Studio")]
            TerminalSettings.requiresUnlock = false
            TerminalSettings.setAllowed(true, account: home.id)
            TerminalSettings.setAllowed(true, account: studio.id)
        }

        func open() {
            let ready = PagesFakeClient { _ in ["terminal": true, "terminalOff": false] }
            page = TerminalViewController(account: home, client: ready, sockets: homeSockets, machines: TerminalMachineSource(
                choices: { [weak self] in self?.choices ?? [] },
                open: { [weak self] choice in
                    guard let self else { return nil }
                    let answer = addOn
                    return TerminalMachine(account: choice.account, name: choice.name, client: PagesFakeClient { _ in answer },
                                           sockets: studioSockets, owned: true)
                },
                observe: { [weak self] change in
                    self?.changed = change
                    return { self?.changed = nil }
                }))
            window.rootViewController = UINavigationController(rootViewController: page)
            window.isHidden = false
        }

        func close() {
            window.isHidden = true
            window.rootViewController = nil
            TerminalSettings.requiresUnlock = locked
            for key in UserDefaults.standard.dictionaryRepresentation().keys where key.contains(home.id) || key.contains(studio.id) {
                UserDefaults.standard.removeObject(forKey: key)
            }
        }
    }

    @Test func onlySignedInHermesGatewaysAreOffered() {
        let home = Self.account("home.example.com"), studio = Self.account("studio.example.com"), away = Self.account("away.example.com")
        let rows = [Self.row(home, title: "Home"), Self.row(studio, title: "Studio"), Self.row(away, title: "Away", signedIn: false)]
        #expect(TerminalMachineChoice.others(rows, than: home.id).map(\.name) == ["Studio"])
    }

    @Test func keysGoToTheTabsOwnComputer() async throws {
        let rig = try Rig()
        defer { rig.close() }
        rig.open()
        #expect(await waitUntil { rig.page.tabs.first?.phase == .live })
        rig.page.newTab(on: rig.choices[0])
        #expect(await waitUntil { rig.page.tabs.count == 2 && rig.page.tabs[1].phase == .live })
        rig.page.send(source: rig.page.tabs[1].view, data: ArraySlice(Array("uptime\n".utf8)))
        rig.page.select(0)
        rig.page.send(source: rig.page.tabs[0].view, data: ArraySlice(Array("whoami\n".utf8)))
        #expect(await waitUntil { rig.studioSockets.typed.contains("uptime") && rig.homeSockets.typed.contains("whoami") })
        #expect(!rig.studioSockets.typed.contains("whoami") && !rig.homeSockets.typed.contains("uptime"))
        #expect(TerminalSettings.tabMachines(rig.home.id) == ["", rig.studio.id], "the tab comes back on its computer")
    }

    @Test func aGatewayThatGoesTakesItsTabs() async throws {
        let rig = try Rig()
        defer { rig.close() }
        rig.open()
        #expect(await waitUntil { rig.page.tabs.first?.phase == .live })
        rig.page.newTab(on: rig.choices[0])
        #expect(await waitUntil { rig.page.tabs.count == 2 && rig.page.tabs[1].phase == .live })
        rig.choices = []
        rig.changed?()
        #expect(rig.page.tabs.count == 1 && rig.page.tabs[0].machine == nil)
        #expect(await waitUntil { rig.studioSockets.all.allSatisfy(\.isClosed) })
        #expect(TerminalSettings.tabMachines(rig.home.id).isEmpty)
    }

    @Test func anAddOnWithoutTheTerminalIsSaidOnThatTabOnly() async throws {
        let rig = try Rig()
        defer { rig.close() }
        rig.addOn = ["version": "0.9.1"]
        rig.open()
        #expect(await waitUntil { rig.page.tabs.first?.phase == .live })
        rig.page.newTab(on: rig.choices[0])
        #expect(await waitUntil { rig.page.state == .machineNeedsAddOn })
        #expect(rig.studioSockets.all.isEmpty)
        rig.page.select(0)
        #expect(rig.page.state == .connection(.live))
    }
}
