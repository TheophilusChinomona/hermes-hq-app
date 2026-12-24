import Foundation
import Testing
import UIKit
@testable import HermesHQNative

@MainActor private final class FolderPages: PagesServices {
    let client: MoreFakeClient
    init(_ client: MoreFakeClient) { self.client = client }
    var account: GatewayAccount? { client.account }
    var gateway: (any GatewayClient)? { client }
    var bots: [Bot] = []
    var readOnlyGateway = false
    func chat(for session: SessionSummary) -> ChatSessionModel { fatalError("No chat in this test") }
    var onSignOutPages: (() -> Void)?
}

/// Choose Folder on a Docker gateway, which shows "/opt/data" and nothing above it.
@MainActor struct FolderPickerTests {
    /// Answers as a hosted gateway does: 403 for a folder outside the one it keeps to.
    private nonisolated static func gateway(saysRoot: Bool = true, locked: String? = "/opt/data") -> MoreFakeClient {
        MoreFakeClient { request in
            switch request.path {
            case "/api/files":
                guard saysRoot else { throw HTTPError(status: 404, body: #"{"detail":"Not Found"}"#) }
                return ["path": "/opt/data", "entries": [], "locked_root": locked.map { .string($0) } ?? .null]
            case "/api/fs/default-cwd": return ["cwd": "/opt/data"]
            case "/api/fs/list":
                let path = request.query["path"] ?? ""
                if let locked, !MoreWorkspaceRoot.within(path, locked) {
                    throw HTTPError(status: 403, body: #"{"detail":"Path is outside the managed read boundary"}"#)
                }
                return ["entries": [["name": "site", "path": .string(path + "/site"), "isDirectory": true]]]
            default: return [:]
            }
        }
    }

    /// Opens Files at `folder`, taps Choose Folder, and returns the chooser once it has settled.
    private func chooser(_ client: MoreFakeClient, at folder: String) async throws -> (UINavigationController, MoreWorkspaceController) {
        let services = FakeAppServices()
        let context = MorePages.Context(services: services, pages: FolderPages(client), client: client,
                                        account: client.account, makeChat: { _ in UIViewController() })
        let space = MoreWorkspace(context: context, kind: .files)
        space.setChosen(folder)
        defer { space.setChosen(nil) }
        _ = try await space.resolveRoot()
        let files = MoreWorkspaceController(space: space, mode: .root)
        let navigation = UINavigationController(rootViewController: files)
        files.loadViewIfNeeded()
        files.chooseFolder()
        navigation.loadViewIfNeeded()
        let page = try #require(navigation.viewControllers.last as? MoreWorkspaceController)
        #expect(page !== files)
        page.loadViewIfNeeded()
        #expect(await BotsTest.waitUntil { self.rows(page).contains("site") || self.identifiers(page).contains("workspace.state") })
        return (navigation, page)
    }

    private func cells(_ page: MoreWorkspaceController) -> [UITableViewCell] {
        (0..<page.tableView(page.tableView, numberOfRowsInSection: 0)).map {
            page.tableView(page.tableView, cellForRowAt: IndexPath(row: $0, section: 0))
        }
    }
    private func rows(_ page: MoreWorkspaceController) -> [String] {
        cells(page).compactMap { ($0.contentConfiguration as? UIListContentConfiguration)?.text }
    }
    private func identifiers(_ page: MoreWorkspaceController) -> [String] { cells(page).compactMap(\.accessibilityIdentifier) }

    @Test func aLockedGatewayOpensAtItsOwnFolder() async throws {
        let (_, page) = try await chooser(Self.gateway(), at: "/opt/data")
        #expect(page.title == "data")
        #expect(rows(page) == ["site"], "no Enclosing Folder above the one the gateway keeps to")
        #expect(page.navigationItem.rightBarButtonItem?.isEnabled == true)
    }

    @Test func aFolderInsideTheLockedOneStillOpensOneUp() async throws {
        let (_, page) = try await chooser(Self.gateway(), at: "/opt/data/work/app")
        #expect(page.title == "work")
        #expect(rows(page) == ["Enclosing Folder", "site"])
    }

    @Test func aRefusedParentFallsBackWhenTheGatewayCannotSay() async throws {
        let (_, page) = try await chooser(Self.gateway(saysRoot: false), at: "/opt/data")
        #expect(page.title == "data")
        #expect(rows(page) == ["site"], "the refused folder is not offered again")
    }

    @Test func aChosenFolderOutsideTheLockedOneOpensAtIt() async throws {
        let (_, page) = try await chooser(Self.gateway(), at: "/srv/old")
        #expect(page.title == "data")
        #expect(rows(page) == ["site"])
    }

    @Test func anyOtherGatewayStillOpensTheEnclosingFolder() async throws {
        let (_, page) = try await chooser(Self.gateway(locked: nil), at: "/Users/me/Projects")
        #expect(page.title == "me")
        #expect(rows(page) == ["Enclosing Folder", "site"])
    }

    @Test func newProjectStopsAtTheLockedFolder() async throws {
        let client = Self.gateway()
        let browser = ProjectFolderBrowser(workspace: ChatWorkspace(client: client, profile: nil), typed: "/srv/old")
        await browser.start()
        #expect(browser.path == "/opt/data" && browser.phase == .listed && browser.parent == nil)
        browser.open("/opt/data/site")
        #expect(browser.parent == "/opt/data")
        let open = ProjectFolderBrowser(workspace: ChatWorkspace(client: Self.gateway(locked: nil), profile: nil), typed: "/srv/site")
        await open.start()
        #expect(open.path == "/srv/site" && open.parent == "/srv")
    }

    @Test func foldersAreComparedByWholeNames() {
        typealias R = MoreWorkspaceRoot
        #expect(R.within("/opt/data", "/opt/data") && R.within("/opt/data/a", "/opt/data") && R.within("/a", "/"))
        #expect(!R.within("/opt/database", "/opt/data") && !R.within("/opt", "/opt/data"))
        #expect(R.lockedRoot(files: ["locked_root": .null]) == nil && R.lockedRoot(files: ["locked_root": "/opt/data/"]) == "/opt/data")
        #expect(R.chooserFallback(refused: "/opt/data/x", root: "/opt/data", lockedRoot: "/opt/data") == nil)
        #expect(R.chooserFallback(refused: "/srv", root: "/srv", lockedRoot: nil) == nil)
    }
}
