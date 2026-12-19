import SwiftUI
import UIKit

private extension QuickActionPage {
    var title: String { self == .connectApps ? ConnectAppsScreens.directoryTitle : rawValue.capitalized }

    var icon: HQNavigation {
        switch self {
        case .bots: .bots
        case .sessions: .sessions
        case .jobs: .jobs
        case .tasks: .tasks
        case .kanban: .board
        case .tiles: .tiles
        case .artifacts: .artifacts
        case .connectApps: .apps
        case .more: .more
        }
    }

    func label(for choice: PageQuickAction) -> String {
        switch choice {
        case .chat: return "Chat with Main Bot"
        case .hidden: return "Hide field"
        case .search:
            switch self {
            case .sessions: return "Search chats"
            case .kanban: return "Search board"
            case .connectApps: return "Search apps"
            case .more: return "Search anything"
            default: return "Search " + rawValue
            }
        case .create:
            switch self {
            case .jobs: return "New job"
            case .tasks: return "Add a task"
            case .kanban: return "Add a card"
            case .tiles: return "Add a tile"
            default: return "Quick Add"
            }
        }
    }
}

struct PageActionSettings: View {
    let services: any AppServices
    let revealed: String?
    @AppStorage(PageInputPreference.key) private var enabled = PageInputPreference.defaultShowsInputs
    @State private var expanded = true

    private var pages: [QuickActionPage] {
        if services.account?.isOpenClaw == true { return [.bots, .sessions, .jobs, .more] }
        return QuickActionPage.allCases.filter { $0 != .connectApps || ConnectAppsFeature.isOn }
    }

    var body: some View {
        Section {
            Toggle(isOn: $enabled) {
                SettingsRowLabel(title: SettingsSearch.pageInputLabel, systemImage: "rectangle.bottomthird.inset.filled")
                    .lineLimit(1)
                    .minimumScaleFactor(0.75)
            }
            .accessibilityIdentifier("settings.page-input")
            .revealRow(AppearanceRows.pageInput, revealed)
            .onChange(of: enabled) {
                expanded = true
                NotificationCenter.default.post(name: PageInputPreference.didChange, object: nil)
            }
            if enabled && expanded {
                ForEach(pages, id: \.self) { page in
                    PageActionPicker(page: page, services: services)
                }
            }
        } header: {
            if enabled {
                Button { expanded.toggle() } label: {
                    HStack {
                        HQSectionLabel { Text("Quick Actions by Page") }
                        Spacer()
                        Image(systemName: expanded ? "chevron.down" : "chevron.right")
                            .font(.hq(.footnote, weight: .semibold)).foregroundStyle(Color.hqLabel2)
                    }.frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityValue(expanded ? "Expanded" : "Collapsed")
            } else {
                HQSectionLabel { Text("Quick Actions by Page") }
            }
        } footer: {
            HQSectionFooter {
                if enabled {
                    Text("Choose what the text field does on each page. Changes apply on this \(DeviceWord.name) only.")
                } else {
                    Text("Turn this on to choose a quick action for each page. Your choices are saved. Chats always keep their message field.")
                }
            }
        }
    }
}

private struct PageActionPicker: View {
    let page: QuickActionPage
    let services: any AppServices
    @AppStorage private var choice: PageQuickAction

    init(page: QuickActionPage, services: any AppServices) {
        self.page = page
        self.services = services
        _choice = AppStorage(wrappedValue: page.original, page.key)
    }

    private var selectedLabel: String {
        if choice == .chat, let bot = MainChatBot.resolve(in: services) { return "Chat with " + bot.name }
        return page.label(for: choice)
    }

    var body: some View {
        Menu {
            Picker(page.title, selection: $choice) {
                ForEach(page.choices, id: \.self) { option in
                    let label = page.label(for: option)
                    Text(option == page.original ? label + " (Default)" : label)
                        .tag(option)
                        .accessibilityIdentifier("page-action.\(page.rawValue).\(option.rawValue)")
                }
            }.pickerStyle(.inline)
        } label: {
            HStack(spacing: 10) {
                Image(uiImage: page.icon.image(selected: false)).resizable().scaledToFit()
                    .frame(width: 22, height: 22).foregroundStyle(Color(uiColor: page.icon.moreTint))
                    .frame(width: 29).accessibilityHidden(true)
                Text(page.title).foregroundStyle(Color.hqLabel).layoutPriority(1)
                Spacer(minLength: 0)
                Text(selectedLabel).foregroundStyle(Color.hqLabel2).multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down").font(.hq(.caption, weight: .semibold))
                    .foregroundStyle(Color.hqLabel2).accessibilityHidden(true)
            }.frame(minHeight: 44).contentShape(Rectangle())
        }
        .menuIndicator(.hidden)
        .accessibilityLabel(page.title)
        .accessibilityValue(selectedLabel)
        .accessibilityIdentifier("settings.page-action." + page.rawValue)
        .onChange(of: choice) {
            NotificationCenter.default.post(name: PageInputPreference.didChange, object: page.rawValue)
        }
    }
}
