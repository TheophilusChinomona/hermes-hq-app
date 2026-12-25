import AppKit
import SwiftUI
import Darwin

@MainActor final class ShareSelection: ObservableObject {
    @Published var choices: [ShareOption] = []
    @Published var choice = ""
    @Published var query = ""
    var faces: [String: Data] = [:]
    /// Each face is decoded once. The list draws again on every key.
    var pictures: [String: NSImage] = [:]
    @Published var finding = false
    @Published var message = ""
    @Published var files: [SharePayload] = []
    @Published var skipped = 0
    @Published var loading = true
    @Published var sending = false
    @Published var failure = ""
    @Published var unavailable = false
    /// How this sheet's own Send is going.
    @Published var step = ""
    @Published var sent = ""
    /// The Bot may have it. Another Send could deliver it twice.
    @Published var unconfirmed = false
    @Published var retry = false
    var destination: String { choices.first { $0.id == choice }?.label ?? "" }
    var appName = "HQ Bot"
    var canContinue: Bool {
        !loading && !sending && !unavailable && !unconfirmed && sent.isEmpty && message.utf16.count <= 262144 &&
            (!files.isEmpty || !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }
}

private struct SharePreview: View {
    @ObservedObject var model: ShareSelection
    var cancel: () -> Void
    var choose: () -> Void
    var proceed: () -> Void
    var send: () -> Void

    var body: some View {
        if model.sent.isEmpty { form } else { success }
    }

    private var success: some View {
        VStack(spacing: 14) {
            Spacer()
            Image(systemName: "checkmark.circle.fill").font(.system(size: 44)).foregroundStyle(.green).accessibilityHidden(true)
            Text("Sent to \(model.sent)").font(.headline).multilineTextAlignment(.center)
            Spacer()
            HStack {
                Spacer()
                Button("Done", action: cancel).keyboardShortcut(.defaultAction)
            }
        }.padding(18).frame(width: ShareSheet.size.width, height: ShareSheet.size.height)
    }

    private var form: some View {
        HStack(spacing: 0) {
            Group {
                if model.choices.isEmpty { finder } else { ShareChatList(model: model) }
            }.frame(width: 300)
            Divider()
            details
        }.frame(width: ShareSheet.size.width, height: ShareSheet.size.height)
    }

    /// The list comes from the open app. Without it, Continue still works.
    private var finder: some View {
        VStack(spacing: 10) {
            if model.finding { ProgressView("Finding chats…") }
            else {
                Text("Choose a chat here while \(model.appName) is open, or continue to choose in the app.")
                    .foregroundStyle(.secondary).multilineTextAlignment(.center)
                Button("Choose from open gateways…", action: choose)
                    .disabled(model.loading || model.sending || model.unavailable)
            }
        }.padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    /// Return picks the first result while a search is open. It never sends in the same press.
    private var confirm: KeyboardShortcut? { model.query.isEmpty ? .defaultAction : nil }

    private var details: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Share with a Bot").font(.headline)
            Text(model.choice.isEmpty ? String(localized: "Continue to review in \(model.appName). Nothing is sent yet.") : String(localized: "Send to \(model.destination)"))
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if model.loading {
                ProgressView("Preparing items…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !model.unavailable {
                if !model.files.isEmpty || !ShareSelection.links(model.message).isEmpty { SharedItems(model: model) }
                TextEditor(text: $model.message).font(.body)
                    .accessibilityLabel("Message")
                    .padding(5).background(.background, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(.separator))
                    .frame(minHeight: 64)
                    .disabled(model.sending)
                if model.skipped > 0 {
                    Text("Items that couldn’t be prepared were left out (\(model.skipped)).")
                        .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            if !model.failure.isEmpty {
                Text(model.failure).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 0)
            HStack {
                Spacer()
                if model.sending {
                    ProgressView().controlSize(.small)
                    if !model.step.isEmpty { Text(model.step).foregroundStyle(.secondary) }
                }
                Button(model.unconfirmed ? String(localized: "Close") : String(localized: "Cancel"), action: cancel).keyboardShortcut(.cancelAction)
                if model.choice.isEmpty {
                    Button("Continue", action: proceed).keyboardShortcut(confirm).disabled(!model.canContinue)
                } else {
                    Button("Review in \(model.appName)", action: proceed).disabled(!model.canContinue)
                    Button(model.retry ? String(localized: "Try again") : String(localized: "Send"), action: send).keyboardShortcut(confirm)
                        .disabled(!model.canContinue)
                }
            }
        }.padding(18).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

enum ShareSheet { static let size = NSSize(width: 720, height: 460) }

/// No network, keychain or app-group entitlement. Launch Services opens a
/// single temporary document in the containing app. The app asks the user
/// where it belongs, and sends only to a destination that this sheet asked
/// for and the person chose here.
@objc(HQShareViewController)
final class ShareViewController: NSViewController {
    private let model = ShareSelection()
    private var observers: [NSObjectProtocol] = []
    private var work: Task<Void, Never>?
    private var lookup: Task<Void, Never>?
    private var timeout: Task<Void, Never>?
    private var folder: URL?
    private var document: URL?
    private var closed = false
    private var ticket: UUID?
    private var parentURL: URL {
        // <app>/Contents/PlugIns/<extension>.appex
        Bundle(for: ShareViewController.self).bundleURL.deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
    }

    override func loadView() {
        if let name = Bundle(url: parentURL)?.object(forInfoDictionaryKey: "CFBundleName") as? String {
            model.appName = name
        }
        let sheet = SharePreview(model: model, cancel: { [weak self] in self?.close(false) },
                                 choose: { [weak self] in
                                     self?.model.failure = ""
                                     self?.chooseChat()
                                 },
                                 proceed: { [weak self] in self?.handoff() },
                                 send: { [weak self] in self?.handoff(send: true) })
        view = NSHostingView(rootView: sheet)
        preferredContentSize = ShareSheet.size
    }

    override func viewDidAppear() {
        super.viewDidAppear()
        guard !closed, work == nil, let items = extensionContext?.inputItems as? [NSExtensionItem] else { return }
        work = Task {
            guard !closed else { return }
            defer { model.loading = false }
            do {
                let temp = try SharePayload.newFolder()
                folder = temp
                let content = try await ShareItems.collect(items, in: temp)
                guard !closed else { return }
                model.message = content.words.joined(separator: "\n\n")
                model.files = content.files
                model.skipped = content.skipped
                model.loading = false
                // The destinations come from the open app. Never launch it just to look.
                if let id = Bundle(url: parentURL)?.bundleIdentifier,
                   !NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty { chooseChat() }
            } catch {
                guard !closed else { return }
                model.unavailable = true
                model.failure = ((error as? ShareProblem) ?? .unreadable).localizedDescription
            }
        }
    }

    private func chooseChat() {
        guard let folder, !closed, !model.finding, !model.sending else { return }
        model.finding = true
        lookup = Task {
            defer { model.finding = false }
            let request = folder.appendingPathComponent("HQBot-Picker-" + UUID().uuidString + ".hqshare")
            do {
                let fd = Darwin.open(request.path, O_CREAT | O_EXCL | O_RDWR | O_CLOEXEC, 0o600)
                guard fd >= 0 else { throw ShareProblem.transport }
                defer {
                    Darwin.close(fd)
                    try? FileManager.default.removeItem(at: request)
                }
                var lock = flock()
                lock.l_type = Int16(F_WRLCK)
                lock.l_whence = Int16(SEEK_SET)
                guard fcntl(fd, F_SETLK, &lock) == 0 else { throw ShareProblem.transport }
                let config = NSWorkspace.OpenConfiguration()
                config.activates = false
                config.addsToRecentItems = false
                _ = try await NSWorkspace.shared.open([request], withApplicationAt: parentURL, configuration: config)
                let file = FileHandle(fileDescriptor: fd, closeOnDealloc: false)
                for _ in 0..<80 {
                    try Task.checkCancellation()
                    try file.seek(toOffset: 0)
                    if let bytes = try file.read(upToCount: ShareDirectory.limit + 1), bytes.last == UInt8(ascii: "}"),
                       let directory = try? JSONDecoder().decode(ShareDirectory.self, from: bytes) {
                        guard !directory.choices.isEmpty else { break }
                        model.faces = directory.faces
                        model.pictures = [:]
                        model.choices = directory.choices
                        return
                    }
                    try await Task.sleep(for: .milliseconds(125))
                }
                throw ShareProblem.transport
            } catch {
                if !Task.isCancelled { model.failure = String(localized: "No chats available. Continue to choose in the app.") }
            }
        }
    }

    private func handoff(send: Bool = false) {
        guard let folder, !closed, model.canContinue, !send || !model.choice.isEmpty else { return }
        lookup?.cancel()
        let choice = model.choice.isEmpty ? nil : model.choice
        let id = UUID(), message = model.message, files = model.files
        ticket = id
        model.sending = true
        model.step = send ? String(localized: "Connecting…") : ""
        model.failure = ""
        work = Task {
            do {
                guard let appID = Bundle(url: parentURL)?.bundleIdentifier,
                      Bundle(for: ShareViewController.self).bundleIdentifier == appID + ".share" else {
                    throw ShareProblem.transport
                }
                let writing = Task.detached(priority: .userInitiated) {
                    try SharePayload.write(message: message, files: files, folder: folder, ticket: id, choice: choice, send: send)
                }
                let doc = try await withTaskCancellationHandler {
                    try await writing.value
                } onCancel: { writing.cancel() }
                guard ticket == id, !closed else { return }
                document = doc
                for result in send ? ["sending", "sent", "busy", "failed", "expired", "uncertain"] : ["received", "failed"] {
                    let name = Notification.Name("com.hqbot.share." + result + "." + id.uuidString)
                    let token = DistributedNotificationCenter.default().addObserver(forName: name, object: nil, queue: .main) { [weak owner = self] _ in
                        Task { @MainActor in
                            guard let owner, owner.ticket == id, !owner.closed else { return }
                            if send { owner.heard(result) }
                            else if result == "received" { owner.close(true) }
                            else { owner.fail() }
                        }
                    }
                    observers.append(token)
                }
                timeout = Task {
                    try? await Task.sleep(for: .seconds(60))
                    guard !Task.isCancelled, ticket == id, !closed else { return }
                    if send { heard("failed") } else { fail() }
                }
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = !send
                configuration.addsToRecentItems = false
                _ = try await NSWorkspace.shared.open([doc], withApplicationAt: parentURL, configuration: configuration)
            } catch {
                if ticket == id && !closed { fail((error as? ShareProblem) ?? .transport) }
            }
        }
    }

    /// The app answers with one word for each step. It never begins a send this sheet stopped waiting for.
    private func heard(_ step: String) {
        guard ticket != nil, !closed else { return }
        switch step {
        case "sending":
            model.step = model.files.isEmpty ? String(localized: "Sending…") : String(localized: "Uploading…")
            timeout?.cancel()
            timeout = Task {
                try? await Task.sleep(for: .seconds(300))
                if !Task.isCancelled { heard("uncertain") }
            }
        case "sent":
            let name = model.destination
            endHandoff()
            model.sending = false
            model.sent = name
            NSAccessibility.post(element: view.window ?? view, notification: .announcementRequested,
                                 userInfo: [.announcement: String(localized: "Sent to \(name)"), .priority: NSAccessibilityPriorityLevel.high.rawValue])
            timeout = Task {
                try? await Task.sleep(for: .seconds(NSWorkspace.shared.isVoiceOverEnabled ? 5 : 1.2))
                if !Task.isCancelled { close(true) }
            }
        case "uncertain":
            endHandoff()
            model.sending = false
            model.unconfirmed = true
            model.failure = String(localized: "HQ couldn’t confirm the share arrived. Check the chat before sending again.")
        case "expired":
            endHandoff()
            model.sending = false
            model.choice = ""
            model.choices = []
            model.query = ""
            model.failure = String(localized: "Choose the destination again.")
            chooseChat()
        default:
            endHandoff()
            model.sending = false
            model.retry = true
            model.failure = step == "busy" ? String(localized: "This chat is busy. Try again when the Bot has finished.")
                : String(localized: "HQ couldn’t send this. Check its connection and try again.")
        }
    }

    private func endHandoff() {
        timeout?.cancel()
        ticket = nil
        for token in observers { DistributedNotificationCenter.default().removeObserver(token) }
        observers.removeAll()
        // Keep the reviewed private copies for a retry, but retire this
        // ticket's document so a delayed open cannot import it again.
        if let document { try? FileManager.default.removeItem(at: document) }
        document = nil
    }

    private func fail(_ problem: ShareProblem = .transport) {
        endHandoff()
        model.choice = ""
        model.failure = problem.localizedDescription
        model.sending = false
    }

    private func close(_ received: Bool) {
        guard !closed else { return }
        closed = true
        lookup?.cancel()
        work?.cancel()
        endHandoff()
        if let folder { try? FileManager.default.removeItem(at: folder) }
        if received || !model.sent.isEmpty { extensionContext?.completeRequest(returningItems: nil) }
        else { extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) }
    }
}
