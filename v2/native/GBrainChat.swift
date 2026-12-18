import SwiftUI
import UIKit

extension ChatMenus {
    /// Bind to the original chat, even while a sheet, a context menu or the
    /// existing Insert into Draft alert is up. Never infer a Bot from More.
    private func gbrainAPI() -> GBrainAPI? {
        guard let live, let context = MorePages.context, live.client === context.client,
              !live.account.isOpenClaw, live.account.id == context.account.id,
              !isTaskChat, !(session is ChatRoomSurface), !ChatSource.hasFolder(live.sessionSource),
              live.sessionSource != CronInboxAPI.sessionSource, context.canWrite, !offline,
              let screen, screen.menus === self, screen.composer.viewOnlyReason == nil, screen.sendOverride == nil
        else { return nil }
        let profile = live.profile.isEmpty ? "default" : live.profile
        let api = GBrainAPI(context: context, profile: profile) { [weak self, weak live, weak screen] in
            guard let self, let screen, let live else { return false }
            return screen.menus === self && self.live === live && !self.isTaskChat && !self.offline &&
                screen.composer.viewOnlyReason == nil && screen.sendOverride == nil &&
                MorePages.context?.client === live.client && context.canWrite
        }
        return api.current ? api : nil
    }

    func openGBrainSource(_ url: URL) {
        guard let api = gbrainAPI(), let source = GBrainAPI.Page(citation: url),
              let screen, screen.presentedViewController == nil else { return }
        let reader = GBrainDetail(api: api, page: source) { [weak screen] link in
            GBrainDetail.push(link, api: api, in: screen?.presentedViewController as? UINavigationController)
        }
        let page = MorePageController(title: "GBrain Source", identifier: "gbrain.page", reader)
        screen.present(ChatSheet.wrap(page, title: "GBrain Source", detents: [.large()]), animated: true)
    }

    func askGBrainAction() -> UIAction? {
        guard let api = gbrainAPI() else { return nil }
        let action = UIAction(title: "Ask GBrain", image: UIImage(systemName: "brain")) { [weak self] _ in
            guard let self, let screen, api.current, screen.presentedViewController == nil else { return }
            let reader = GBrainReader(api: api, draft: { [weak self, weak screen] question in
                guard let screen, api.current else { return }
                screen.dismiss(animated: true) {
                    guard api.current else { return }
                    self?.useInDraft("Ask GBrain · " + question + "\nPlease link the GBrain sources you used.",
                                     canInsert: { api.current })
                }
            }, open: { [weak screen] source in
                GBrainDetail.push(source, api: api, in: screen?.presentedViewController as? UINavigationController)
            })
            let page = MorePageController(title: "Ask GBrain", identifier: "gbrain.ask", reader)
            screen.present(ChatSheet.wrap(page, title: "Ask GBrain", detents: [.large()]), animated: true)
        }
        action.accessibilityIdentifier = "composer.plus.gbrain"
        return action
    }

    func saveGBrainAction(_ message: ChatMessage, words: String) -> UIAction? {
        guard !words.isEmpty, (message.role == .assistant || message.role == .user),
              message.sender == nil, !message.isPending, !message.isStreaming, !message.interrupted,
              message.error == nil, !CardWire.isAnswer(ChatTranscript.messageText(message)),
              let api = gbrainAPI() else { return nil }
        let action = UIAction(title: "Save to GBrain", image: UIImage(systemName: "brain")) { [weak self] _ in
            guard let self, let screen, api.current, session.messages.contains(message),
                  screen.presentedViewController == nil else { return }
            let editor = GBrainSave(api: api, text: words) { [weak screen] saving in
                guard let sheet = screen?.presentedViewController as? UINavigationController else { return }
                sheet.isModalInPresentation = saving
                sheet.topViewController?.navigationItem.leftBarButtonItem?.isEnabled = !saving
            }
            let page = MorePageController(title: "Save to GBrain", identifier: "gbrain.save", editor)
            screen.present(ChatSheet.wrap(page, title: "Save to GBrain", detents: [.large()]), animated: true)
        }
        action.accessibilityIdentifier = "message.saveGBrain"
        return action
    }
}

struct GBrainSave: View {
    let api: GBrainAPI
    @State var text: String
    var original: GBrainAPI.Fact? = nil
    var onSaved: (() -> Void)? = nil
    let lock: (Bool) -> Void
    @State private var visibility = GBrainAPI.Visibility.private
    @State private var status: GBrainAPI.Status?
    @State private var attempt = 0
    @State private var failure: String?
    @State private var confirming = false
    @State private var saving = false
    @State private var saved = false
    @FocusState private var editing: Bool

    private var audience: GBrainAPI.Visibility { original?.visibility ?? visibility }
    private var confirm: String {
        if original != nil { return "Save Correction" }
        return visibility == .private ? "Save Private Fact" : "Share with Connected Agents"
    }

    var body: some View {
        List {
            if saved {
                Section {
                    Label("Saved to GBrain", systemImage: "checkmark.circle.fill").font(.hq(.headline))
                        .accessibilityIdentifier("gbrain.receipt")
                    Text("\(api.botName) · \(audience.label)")
                    Text(audience.explanation).foregroundStyle(Color.hqLabel2)
                    Text(text).textSelection(.enabled)
                }
            } else {
                Section {
                    TextField("Fact", text: $text, axis: .vertical)
                        .lineLimit(3...10).focused($editing)
                        .accessibilityIdentifier("gbrain.fact")
                } header: { HQSectionLabel { Text("Fact for \(api.botName)’s GBrain") } }
                Section {
                    if original != nil {
                        Text(audience.label)
                    } else {
                        Picker("Visibility", selection: $visibility) {
                            Text("Private").tag(GBrainAPI.Visibility.private)
                            Text("Shared").tag(GBrainAPI.Visibility.shared)
                        }.pickerStyle(.segmented)
                    }
                } header: { HQSectionLabel { Text("Visibility") } } footer: { Text(audience.explanation) }
                Section {
                    if let reason = failure ?? status?.saveIssue {
                        Label(reason, systemImage: "exclamationmark.triangle").foregroundStyle(Color.hqRed)
                    }
                    if let status, status.saveIssue == nil {
                        Button {
                            editing = false
                            confirming = true
                        } label: {
                            HStack {
                                if saving { ProgressView() }
                                Text(saving ? "Saving…" : confirm)
                            }.frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || text == original?.text || saving)
                        .accessibilityIdentifier("gbrain.review")
                        .alert(original != nil ? "Replace this fact?" : (visibility == .private ? "Save a private fact?" : "Share this fact?"), isPresented: $confirming) {
                            Button("Cancel", role: .cancel) {}
                            Button(confirm) { save() }
                        } message: { Text("\(api.botName)’s GBrain · \(audience.explanation)") }
                    } else if status != nil || failure != nil {
                        Button("Check Again") { attempt += 1 }
                    } else {
                        ProgressView("Checking GBrain…")
                    }
                }
            }
        }
        .settingsList()
        .disabled(saving)
        .scrollDismissesKeyboard(.interactively)
        .task(id: attempt) {
            failure = nil
            status = nil
            do { status = try await api.status() }
            catch { if !Task.isCancelled { failure = GBrainAPI.reason(error) } }
        }
    }

    private func save() {
        guard !saving, !saved else { return }
        saving = true
        lock(true)
        failure = nil
        Task {
            defer { saving = false; lock(false) }
            do {
                try await api.save(text, visibility: audience, replacing: original)
                saved = true
                onSaved?()
                Haptics.play(.success)
                HQAnnounce.say("Saved to GBrain. " + audience.explanation)
            } catch {
                failure = GBrainAPI.reason(error)
            }
        }
    }
}
