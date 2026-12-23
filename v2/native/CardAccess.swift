import SwiftUI
import UniformTypeIdentifiers

/// Only an acknowledgement from this gateway counts. A working draft card says
/// nothing about which external services can deliver the draft.
struct CardAccessReport: Equatable {
    let message: String
    var rows: [Entry] = []
    struct Entry: Equatable {
        let title: String
        let state: String
    }

    static let locked = Self(message: "Reconnect to this gateway with write access to check cards.")
    static let missing = Self(message: "Install or update the HQ add-on on this gateway to use rich cards.")
    static let offline = Self(message: "Couldn’t reach the HQ add-on. Check your connection and retry.")

    static func status(_ body: [String: Any], restored: Set<String> = []) -> Self {
        let families = [
            ("Message drafts", "draftCards", DraftCards.cardsPath),
            ("Action choices", "actCards", AskCards.cardsPath),
            ("Message alerts", "alertCards", MessageAlertCards.cardsPath),
            ("Products and orders", "shoppingCards", ShoppingCards.cardsPath),
            ("Flights and hotels", "travelCards", TravelCards.cardsPath),
        ]
        let rows = families.map { title, key, path -> Entry in
            let state: String
            if body[key] as? Bool == false { state = "Off" }
            else if body[key] as? Bool != true { state = "Unavailable" }
            else if restored.contains(path) { state = "Restored" }
            else if body[key + "Shown"] as? Bool == true { state = "Working" }
            else { state = "Needs repair" }
            return Entry(title: title, state: state)
        }
        var notes = [String]()
        if rows.contains(where: { $0.state == "Needs repair" }) { notes.append("Tap Fix cards to retry.") }
        if rows.contains(where: { $0.state == "Off" }) { notes.append("Cards switched off on the gateway stay off.") }
        if rows.contains(where: { $0.state == "Unavailable" }) { notes.append("Update the HQ add-on for missing types.") }
        if !restored.isEmpty { notes.insert("Card support refreshed. Ask for a new draft if a previous reply was plain text.", at: 0) }
        return Self(message: notes.isEmpty ? "Rich cards are working." : notes.joined(separator: " "), rows: rows)
    }
}

struct CardAccessSection: View {
    let account: GatewayAccount
    weak var app: AppModel?
    var registrar = PushRegistrar.shared
    var requestDraft: (() -> Void)?
    @State private var report: CardAccessReport?
    @State private var checking = false
    @State private var request = 0
    @State private var expanded = false

    var body: some View {
        Section {
            DisclosureGroup(isExpanded: $expanded) {
                if let report {
                    ForEach(report.rows, id: \.title) { entry in
                        LabeledContent(entry.title, value: entry.state)
                    }
                }
            } label: {
                Label("Rich cards", systemImage: "rectangle.stack")
            }
            if let report {
                Text(report.message).font(.subheadline).foregroundStyle(Color.hqLabel2)
            }
            if report == nil || report?.rows.isEmpty == true || report?.rows.contains(where: { $0.state == "Needs repair" }) == true {
                Button {
                    request += 1
                } label: {
                    Label(checking ? "Checking…" : report?.rows.isEmpty == true ? "Check again" : "Fix cards",
                          systemImage: "wrench.and.screwdriver")
                }
                .disabled(checking)
                .accessibilityIdentifier("bot-info.fix-cards")
            }
            if let requestDraft, let first = report?.rows.first, ["Working", "Restored"].contains(first.state) {
                Button(action: requestDraft) {
                    Label("Prepare a draft request", systemImage: "square.and.pencil")
                }
                .disabled(checking)
            }
        } header: {
            Text("What this bot can do")
        } footer: {
            Text("Type /cards in chat to check again. Sharing a draft needs separate access to the destination app.")
        }
        .task(id: request) {
            checking = true
            let owner = PushPolicy.owner(account, storedUsername: app?.signIn.store.stored(account)?.username)
            let result = await registrar.checkCards(owner: owner, repair: request > 0)
            guard !Task.isCancelled else { return }
            report = result
            expanded = requestDraft != nil || result.rows.contains { $0.state == "Needs repair" }
            checking = false
        }
    }
}

private struct CardAccessSheet: View {
    let section: CardAccessSection
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            List { section }
                .navigationTitle("Rich cards")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Done") { dismiss() } }
        }
    }
}

extension ChatViewController {
    func showCardAccess(account: GatewayAccount, registrar: PushRegistrar = .shared) {
        let origin = scope
        let section = CardAccessSection(account: account, app: menus?.host as? AppModel, registrar: registrar) { [weak self] in
            self?.dismiss(animated: true) { [weak self] in
                guard let self, self.scope == origin else { return }
                guard self.composer.text.isEmpty, self.sendOverride == nil, !self.sendHasAttachments() else {
                    MenusHUD.show("Finish your current message first.", in: self.view.window)
                    return
                }
                self.composer.text = "Show the previous message as a draft card with the same destination and file. Don’t send anything."
                self.focusComposer()
            }
        }
        present(UIHostingController(rootView: CardAccessSheet(section: section)), animated: true)
    }

    func presentSlackDraft(_ card: DraftCardRow, approve: @escaping () -> Void) {
        let review = SlackDraftReview(card: card) { [weak self] in
            self?.dismiss(animated: true, completion: approve)
        }
        let host = UIHostingController(rootView: review)
        host.sheetPresentationController?.detents = [.large()]
        host.sheetPresentationController?.prefersGrabberVisible = true
        present(host, animated: true)
    }
}

/// Never open a bot-supplied path. A file name in a draft is a reminder, and
/// only the person reviewing it can pick a file to hand to the system sheet.
private struct SlackDraftReview: View {
    let card: DraftCardRow
    let approve: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var choosing = false
    @State private var sharing = false
    @State private var selected: URL?
    @State private var fileError = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(DraftCards.fields(card.draft), id: \.label) { field in
                        LabeledContent(field.label, value: field.value)
                    }
                    Text(card.body).textSelection(.enabled)
                    if !card.draft.fileName.isEmpty {
                        Button { choosing = true } label: {
                            Label(selected?.lastPathComponent ?? "Choose " + card.draft.fileName, systemImage: "paperclip")
                        }
                    }
                    if fileError { Text("Couldn’t open that file. Choose it again.").foregroundStyle(.red) }
                } footer: {
                    Text(card.draft.accessNote)
                }
                Section {
                    if !card.draft.shareOnly && !card.draft.to.isEmpty {
                        Button("Ask bot to send", action: approve)
                    }
                    Button { sharing = true } label: { Label("Share…", systemImage: "square.and.arrow.up") }
                        .disabled(!card.draft.fileName.isEmpty && selected == nil)
                } footer: {
                    Text("Choose Slack in the share sheet, then check the destination and attached file before sending.")
                }
            }
            .navigationTitle("Slack draft")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Keep draft") { dismiss() } } }
            .fileImporter(isPresented: $choosing, allowedContentTypes: [.data]) { result in
                guard let file = try? result.get(), file.startAccessingSecurityScopedResource() else {
                    fileError = true
                    return
                }
                selected?.stopAccessingSecurityScopedResource()
                selected = file
                fileError = false
            }
            .sheet(isPresented: $sharing) { DraftShareSheet(bodyText: card.body, file: selected) }
        }
        .onDisappear {
            selected?.stopAccessingSecurityScopedResource()
            selected = nil
        }
    }
}

private struct DraftShareSheet: UIViewControllerRepresentable {
    let bodyText: String
    let file: URL?
    func makeUIViewController(context: Context) -> UIActivityViewController {
        var items: [Any] = [bodyText]
        if let file { items.append(file) }
        return UIActivityViewController(activityItems: items, applicationActivities: nil)
    }
    func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
