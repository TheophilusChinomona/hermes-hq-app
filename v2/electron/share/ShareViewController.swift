import AppKit
import SwiftUI
import Darwin

struct ShareOption: Decodable, Identifiable {
    let id: String
    let label: String
}

@MainActor final class ShareSelection: ObservableObject {
    @Published var choices: [ShareOption] = []
    @Published var choice = ""
    @Published var finding = false
    @Published var message = ""
    @Published var files: [SharePayload] = []
    @Published var skipped = 0
    @Published var loading = true
    @Published var sending = false
    @Published var failure = ""
    @Published var unavailable = false
    var appName = "HQ Bot"
    var canContinue: Bool {
        !loading && !sending && !unavailable && message.utf16.count <= 262144 &&
            (!files.isEmpty || !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    }
}

private struct SharePreview: View {
    @ObservedObject var model: ShareSelection
    var cancel: () -> Void
    var choose: () -> Void
    var proceed: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("Share with a Bot").font(.headline)
            if model.choices.isEmpty {
                Button(model.finding ? "Finding chats…" : "Choose from open gateways…", action: choose)
                    .disabled(model.loading || model.sending || model.finding || model.unavailable)
            } else {
                Picker("Destination", selection: $model.choice) {
                    Text("Choose in \(model.appName)").tag("")
                    ForEach(model.choices) { option in
                        Text(option.label).tag(option.id)
                    }
                }.disabled(model.sending)
            }
            Text("Continue to review in \(model.appName). Nothing is sent yet.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            if model.loading {
                ProgressView("Preparing items…").frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if !model.unavailable {
                TextEditor(text: $model.message).font(.body)
                    .accessibilityLabel("Message")
                    .padding(5).background(.background, in: RoundedRectangle(cornerRadius: 6))
                    .overlay(RoundedRectangle(cornerRadius: 6).stroke(.separator))
                    .frame(minHeight: 64)
                    .disabled(model.sending)
                if !model.files.isEmpty {
                    List(model.files) { file in
                        HStack {
                            Image(systemName: "doc").foregroundStyle(.secondary)
                            Text(file.name).lineLimit(1).truncationMode(.middle)
                            Spacer()
                            Text(ByteCountFormatter.string(fromByteCount: Int64(file.bytes), countStyle: .file))
                                .font(.caption).foregroundStyle(.secondary)
                            Button { model.files.removeAll { $0.id == file.id } } label: {
                                Image(systemName: "xmark.circle")
                            }.buttonStyle(.borderless).accessibilityLabel("Remove " + file.name)
                        }
                    }.listStyle(.bordered).frame(minHeight: 66, maxHeight: 108).disabled(model.sending)
                }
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
                if model.sending { ProgressView().controlSize(.small) }
                Button("Cancel", action: cancel).keyboardShortcut(.cancelAction)
                Button("Continue", action: proceed).keyboardShortcut(.defaultAction).disabled(!model.canContinue)
            }
        }.padding(18).frame(width: 420, height: 440)
    }
}

/// No network, keychain or app-group entitlement. Launch Services opens a
/// single temporary document in the containing app. The app asks the user
/// where it belongs and never treats an open-document event as a send.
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
                                 choose: { [weak self] in self?.chooseChat() },
                                 proceed: { [weak self] in self?.handoff() })
        view = NSHostingView(rootView: sheet)
        preferredContentSize = NSSize(width: 420, height: 440)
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
        model.failure = ""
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
                    if let bytes = try file.read(upToCount: 250001),
                       let rows = try? JSONDecoder().decode([ShareOption].self, from: bytes) {
                        guard !rows.isEmpty else { break }
                        model.choices = rows
                        return
                    }
                    try await Task.sleep(for: .milliseconds(125))
                }
                throw ShareProblem.transport
            } catch {
                if !Task.isCancelled { model.failure = "No chats available. Continue to choose in the app." }
            }
        }
    }

    private func handoff() {
        guard let folder, !closed, model.canContinue else { return }
        lookup?.cancel()
        let choice = model.choice.isEmpty ? nil : model.choice
        let id = UUID(), message = model.message, files = model.files
        ticket = id
        model.sending = true
        model.failure = ""
        work = Task {
            do {
                guard let appID = Bundle(url: parentURL)?.bundleIdentifier,
                      Bundle(for: ShareViewController.self).bundleIdentifier == appID + ".share" else {
                    throw ShareProblem.transport
                }
                let writing = Task.detached(priority: .userInitiated) {
                    try SharePayload.write(message: message, files: files, folder: folder, ticket: id, choice: choice)
                }
                let doc = try await withTaskCancellationHandler {
                    try await writing.value
                } onCancel: { writing.cancel() }
                guard ticket == id, !closed else { return }
                document = doc
                for result in ["received", "failed"] {
                    let name = Notification.Name("com.hqbot.share." + result + "." + id.uuidString)
                    let token = DistributedNotificationCenter.default().addObserver(forName: name, object: nil, queue: .main) { [weak owner = self] _ in
                        Task { @MainActor in
                            guard let owner, owner.ticket == id, !owner.closed else { return }
                            if result == "received" { owner.close(true) }
                            else { owner.fail() }
                        }
                    }
                    observers.append(token)
                }
                timeout = Task {
                    try? await Task.sleep(for: .seconds(60))
                    if !Task.isCancelled && ticket == id && !closed { fail() }
                }
                let configuration = NSWorkspace.OpenConfiguration()
                configuration.activates = true
                configuration.addsToRecentItems = false
                _ = try await NSWorkspace.shared.open([doc], withApplicationAt: parentURL, configuration: configuration)
            } catch {
                if ticket == id && !closed { fail((error as? ShareProblem) ?? .transport) }
            }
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
        if received { extensionContext?.completeRequest(returningItems: nil) }
        else { extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) }
    }
}
