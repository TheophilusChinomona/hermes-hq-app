#if targetEnvironment(macCatalyst) || HQ_WORKSPACE_ROUTE_TEST
import Foundation

// A link may open a page. An account, profile, session, file, credential or
// action must never be supplied by the caller. Accept only canonical URLs.
nonisolated enum WorkspaceLink {
    static let scheme = "hqbot-workspace"
    static let places: Set<String> = [/* HQ_BOT_PLACES */]

    static func destination(_ url: URL) -> String? {
        guard let id = url.pathComponents.last, places.contains(id),
              url.absoluteString == scheme + "://open/" + id else { return nil }
        return id
    }

    static func needsOpenClaw(_ id: String) -> Bool { id.hasPrefix("openclaw:") }

    static func pageID(_ id: String) -> String {
        needsOpenClaw(id) ? "openclaw-" + id.dropFirst("openclaw:".count) : id
    }
}
#endif

#if targetEnvironment(macCatalyst)
import UIKit

@MainActor
enum WorkspaceRoute {
    private static var pending: Task<Void, Never>?

    static func handle(_ url: URL) -> Bool {
        guard url.scheme == WorkspaceLink.scheme else { return false }
        guard let id = WorkspaceLink.destination(url) else { return true }

        pending?.cancel()
        if id == "home" { return true }
        pending = Task { @MainActor in
            // A cold launch can be waiting for sign-in or a native edit.
            // Once an account owns a request, never replay it on another.
            var owner: String?
            for _ in 0..<480 {
                do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
                guard let root = KeyCommands.root, let account = root.services.account else {
                    if owner != nil { return }
                    continue
                }
                if let owner, owner != account.id { return }
                owner = account.id
                guard root.viewIfLoaded?.window != nil, root.presentedViewController == nil else { continue }
                if id == "gateway" || id == "workspace-gateways" {
                    MacSettingsWindow.open(section: .gateway)
                    return
                }
                if WorkspaceLink.needsOpenClaw(id) && !account.isOpenClaw {
                    unavailable(root, message: "Choose an OpenClaw account in Gateways, then open this tool again.")
                    return
                }
                if id == "settings" { MacSettingsWindow.open(); return }
                if let section = SettingsDestination(storageKey: id),
                   SettingsDirectory(services: root.services).contains(section),
                   MacSettingsWindow.open(section: section) { return }

                // Native tabs use tab- IDs. More and the sidebar use bare IDs.
                let pageID = WorkspaceLink.pageID(id)
                let tabID = "tab-" + pageID
                let isTab = root.placedTabs.contains { MoreSearchUI.tabID($0) == tabID }
                let item = MoreSearch.Item(id: isTab ? tabID : pageID, title: pageID)
                let row = root.pages?.moreSections().flatMap({ $0.rows() }).first(where: { $0.id == pageID })
                // Settings omits unavailable rows. Asking it to open one
                // silently selects Appearance. The native page itself explains
                // the missing route and provides the correct recovery steps.
                if row?.dimmed != true, MacOpenQuickly.openOnOwnTab(root, .goTo, item) { return }
                // Some OpenClaw pages (Agent Files and Channels, for example)
                // live inside another page. Use the same guarded native factory.
                let makeDetail: () -> UIViewController? = {
                    guard account.isOpenClaw, WorkspaceLink.needsOpenClaw(id),
                          let app = root.services as? AppModel else { return nil }
                    return SettingsNavigator.openClawPage(id, app: app)
                }
                if let controller = row?.make() ?? makeDetail() {
                    let nav = UINavigationController(rootViewController: controller)
                    controller.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close,
                        primaryAction: UIAction { [weak nav] _ in nav?.dismiss(animated: true) })
                    root.present(nav, animated: true)
                    return
                }
                unavailable(root, message: "Check the selected gateway and its available tools.")
                return
            }
        }
        return true
    }

    private static func unavailable(_ root: UIViewController, message: String) {
        let alert = UIAlertController(title: "Tool unavailable", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Open Gateways", style: .default) { _ in
            MacSettingsWindow.open(section: .gateway)
        })
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        root.present(alert, animated: true)
    }
}
#endif
