// Compiled only into the disposable Catalyst fixture by check-mac-workspace.py.
// Use the real URL receiver, native tab placement, settings and detail factories.
#if DEBUG && targetEnvironment(macCatalyst)
@MainActor
enum WorkspaceTour {
    static var outcome = ""

    private static func write(_ line: String) {
        print("HQ-ROUTE " + line)
        fflush(stdout)
    }
    private static func pause(_ milliseconds: Int) async {
        try? await Task.sleep(for: .milliseconds(milliseconds))
    }
    private static func screen(_ window: UIWindow) -> String {
        var view = window.rootViewController
        var result: [String] = []
        while let controller = view, result.count < 10 {
            var name = String(describing: type(of: controller))
            if let table = controller as? MoreWorkspaceController {
                name += "." + (table.tableView.accessibilityIdentifier ?? "missing")
            }
            result.append(name)
            if let presented = controller.presentedViewController {
                view = presented
            } else if let split = controller as? RootSplitController, !split.isShowingMacSettings {
                // In a two-pane layout the secondary column can legitimately
                // be empty while the chosen tool occupies the primary pane.
                view = split.tabs
            } else if let nav = controller as? UINavigationController {
                view = nav.visibleViewController
            } else if let tabs = controller as? UITabBarController {
                view = tabs.selectedViewController
            } else {
                view = controller.children.last(where: { $0.viewIfLoaded?.window != nil && $0.viewIfLoaded?.isHidden == false })
            }
        }
        return result.joined(separator: "/")
    }
    static func start(_ window: UIWindow) {
        if ProcessInfo.processInfo.environment["HQ_TOUR_WRITE_CACHE"] == "1",
           Bundle.main.bundleIdentifier == "com.hqbot.testing.workspacetour" {
            do { try MigrationFixture.write(); exit(0) } catch { exit(40) }
        }
        guard let launch = ProcessInfo.processInfo.environment["HQN_SIGNIN_URL"],
              let url = URL(string: launch), url.host == "127.0.0.1",
              Bundle.main.bundleIdentifier == "com.hqbot.testing.workspacetour" else { exit(21) }
        write("START")
        Task { @MainActor in
            for _ in 0..<180 {
                if let root = KeyCommands.root, root.services.account != nil, root.viewIfLoaded?.window != nil { break }
                await pause(150)
            }
            await pause(750)
            guard let root = KeyCommands.root, let initial = root.services.account,
                  initial.baseURL.host == "127.0.0.1" else {
                write("NO-ACCOUNT " + screen(window))
                exit(22)
            }
            let claw = initial.isOpenClaw
            write("READY " + (claw ? "OpenClaw" : "Hermes") + " " + screen(window))
            let legacy = ProcessInfo.processInfo.environment["HQ_TOUR_LEGACY"] == "1"
            let routes = legacy ? ["messaging", "webhooks"] :
                WorkspaceLink.places.filter { WorkspaceLink.needsOpenClaw($0) == claw }.sorted()
            if legacy {
                for _ in 0..<60 {
                    if MoreAvailability.unavailable(initial).isSuperset(of: routes) { break }
                    await pause(100)
                }
            }
            var failures = 0
            for id in routes {
                if root.presentedViewController != nil {
                    root.dismiss(animated: false)
                    await pause(250)
                }
                if root.split?.isShowingMacSettings == true {
                    MacSettingsWindow.close()
                    await pause(450)
                }
                guard root.services.account?.id == initial.id, root.viewIfLoaded?.window != nil else {
                    write("OWNER-CHANGED " + id)
                    exit(23)
                }
                outcome = ""
                guard let link = URL(string: WorkspaceLink.scheme + "://open/" + id),
                      WorkspaceRoute.handle(link) else { exit(24) }
                for _ in 0..<32 {
                    if !outcome.isEmpty { break }
                    await pause(100)
                }
                await pause(520)
                window.layoutIfNeeded()
                let result = outcome.isEmpty ? "timeout" : outcome
                let tree = screen(window)
                if result == "timeout" || result == "unavailable" || result == "declined" ||
                    tree.isEmpty || tree.hasSuffix("PlaceholderViewController") || tree.contains("UIAlertController") ||
                    (["messaging", "webhooks"].contains(id) && result != (legacy ? "detail" : "navigation")) ||
                    root.services.account?.id != initial.id {
                    failures += 1
                }
                write("OPEN " + id + " " + result + " " + tree)
            }
            write("DONE \(routes.count) routes, \(failures) failed")
            exit(failures == 0 ? 0 : 25)
        }
    }
}
#endif
