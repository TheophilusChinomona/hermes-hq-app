import Foundation

@main struct PageQuickActionTests {
    static func main() {
        let suite = "hqbot.quick-actions." + UUID().uuidString
        let defaults = UserDefaults(suiteName: suite)!
        defer { defaults.removePersistentDomain(forName: suite) }
        let pages = QuickActionPage.allCases
        precondition(pages == [.bots, .sessions, .jobs, .tasks, .kanban, .tiles, .artifacts, .connectApps, .more])
        precondition(Set(pages.map(\.key)).count == pages.count)
        precondition(pages.allSatisfy { $0.resting(in: defaults) == .hidden })
        // Simulate an upgrade from the existing device switch.
        defaults.set(true, forKey: "hq.showInputOutsideChats")
        precondition(pages.map { $0.resting(in: defaults) } ==
                     [.chat, .search, .create, .create, .create, .create, .search, .search, .search])
        for page in pages {
            precondition(page.choices.first == page.original)
            precondition(Set(page.choices) == (page.original == .create
                ? [.create, .search, .chat, .hidden] : [.search, .chat, .hidden]))
            for choice in page.choices {
                defaults.set(choice.rawValue, forKey: page.key)
                precondition(page.resting(in: defaults) == choice)
                precondition(pages.filter { $0 != page }.allSatisfy { $0.resting(in: defaults) == $0.original })
                let readOnly = page.resting(in: defaults, canCreate: false, canChat: false)
                precondition(readOnly == (choice == .hidden ? .hidden : .search))
                defaults.set(false, forKey: PageInputPreference.key)
                precondition(page.resting(in: defaults) == .hidden)
                defaults.set(true, forKey: PageInputPreference.key)
                precondition(page.resting(in: defaults) == choice)
            }
            for invalid in ["future-action", "create"] {
                defaults.set(invalid, forKey: page.key)
                precondition(page.resting(in: defaults) == page.original)
            }
            defaults.removeObject(forKey: page.key)
        }
        print("Passed quick action defaults, page isolation, hide and restore, and read-only fallback")
    }
}
