import Foundation

/// These preferences belong to the device. Pin order, gateway and the chosen Main Bot
/// have separate lifetimes. Keep the original switch key for existing installations.
enum PageInputPreference {
    static let key = "hq.showInputOutsideChats"
    static let didChange = Notification.Name(key + ".didChange")
    static let defaultShowsInputs = false
    static var showsInputs: Bool { UserDefaults.standard.object(forKey: key) as? Bool ?? defaultShowsInputs }
}

enum PageQuickAction: String {
    case create, search, chat, hidden
}

enum QuickActionPage: String, CaseIterable {
    case bots, sessions, jobs, tasks, kanban, tiles, artifacts
    case connectApps = "connect-apps"
    case more

    var key: String { "hq.pageQuickAction." + rawValue }

    var original: PageQuickAction {
        switch self {
        case .bots: .chat
        case .sessions, .artifacts, .connectApps, .more: .search
        case .jobs, .tasks, .kanban, .tiles: .create
        }
    }

    var choices: [PageQuickAction] {
        switch original {
        case .chat: [.chat, .search, .hidden]
        case .create: [.create, .search, .chat, .hidden]
        default: [.search, .chat, .hidden]
        }
    }

    func preference(in defaults: UserDefaults = .standard) -> PageQuickAction {
        guard let raw = defaults.string(forKey: key), let choice = PageQuickAction(rawValue: raw),
              choices.contains(choice) else { return original }
        return choice
    }

    /// Unsupported actions fall back to search without rewriting the saved choice.
    func resting(in defaults: UserDefaults = .standard, canCreate: Bool = true,
                 canChat: @autoclosure () -> Bool = true) -> PageQuickAction {
        guard defaults.bool(forKey: PageInputPreference.key) else { return .hidden }
        let action = preference(in: defaults)
        if action == .create && !canCreate { return .search }
        if action == .chat && !canChat() { return .search }
        return action
    }
}
