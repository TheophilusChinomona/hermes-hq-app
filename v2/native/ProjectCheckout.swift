import SwiftUI
import UIKit

/// Git facts about a coding project's working folder, read once and shared by the header line and Project Details.
/// The folder may differ from the repository used for PRs, and chats share this checkout. Never attribute its HEAD to
/// the latest chat.
@MainActor @Observable final class ProjectCheckout {
    struct Snapshot: Equatable {
        var branch: String
        var sha: String?
        /// Conflicts, changed files, ahead and behind, in full words.
        var details: [String]
        /// The one fact with room in the header: "2 conflicts", "102 changed" or "Clean".
        var brief: String?
    }

    let client: any GatewayClient
    let profile: String
    let folder: String
    private let refreshPullRequests: () -> Void
    private(set) var snapshot: Snapshot?
    private(set) var loading = false
    @ObservationIgnored private var revision = 0

    init(client: any GatewayClient, profile: String, folder: String, refreshPullRequests: @escaping () -> Void) {
        self.client = client
        self.profile = profile
        self.folder = folder
        self.refreshPullRequests = refreshPullRequests
    }

    func matches(client: any GatewayClient, profile: String, folder: String) -> Bool {
        self.client === client && self.profile == profile && self.folder == folder
    }

    /// The last answer stays up while a newer one loads, so the line never blinks. The newest request wins.
    func load() async {
        revision += 1
        let mine = revision
        loading = true
        let next = try? await read()
        guard mine == revision else { return }
        loading = false
        if !Task.isCancelled { snapshot = next }
    }

    func refresh() {
        refreshPullRequests()
        Task { await load() }
    }

    private func read() async throws -> Snapshot? {
        let query = [URLQueryItem(name: "profile", value: profile), URLQueryItem(name: "path", value: folder)]
        let data = try await client.rest("GET", "/api/git/status", query: query, body: nil)
        let status = try JSONValue.parseFast(data)
        let detached = status["detached"]?.bool == true
        let branch = detached ? "Detached HEAD" : status["branch"]?.string ?? ""
        guard !branch.isEmpty, !branch.unicodeScalars.contains(where: CharacterSet.controlCharacters.contains)
        else { return nil }
        try Task.checkCancellation()
        let ref = URLQueryItem(name: "ref", value: detached ? "HEAD" : "refs/heads/" + branch)
        var sha: String?
        if let result = try? await client.rest("GET", "/api/git/review/rev-parse", query: query + [ref], body: nil),
           let value = try? JSONValue.parseFast(result)["sha"]?.string,
           [40, 64].contains(value.count), value.allSatisfy(\.isHexDigit), value.contains(where: { $0 != "0" }) {
            sha = value
        }
        let words = Self.words(conflicted: status["conflicted"]?.int, changed: status["changed"]?.int,
                               ahead: status["ahead"]?.int, behind: status["behind"]?.int)
        return Snapshot(branch: branch, sha: sha, details: words.details, brief: words.brief)
    }

    nonisolated static func words(conflicted: Int?, changed: Int?, ahead: Int?, behind: Int?) -> (details: [String], brief: String?) {
        var details = [String](), brief: String?
        if let n = conflicted, n > 0 {
            details.append(n == 1 ? "1 conflict" : "\(n) conflicts")
            brief = details[0]
        }
        if let n = changed, n >= 0 {
            details.append(n == 0 ? "Clean" : (n == 1 ? "1 changed file" : "\(n) changed files"))
            brief = brief ?? (n == 0 ? "Clean" : "\(n) changed")
        }
        if let n = ahead, n > 0 { details.append("\(n) ahead") }
        if let n = behind, n > 0 { details.append("\(n) behind") }
        return (details, brief)
    }
}

/// The header's one line under the project's name: folder, branch and what changed. It opens Project Details, which
/// has the full path, the linked repository, the commit and Refresh.
struct ProjectCheckoutLine: View {
    /// The working folder's own name ("hermes-ios"), its full path for VoiceOver.
    var name: String
    var path: String
    var checkout: ProjectCheckout?
    var open: () -> Void
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var typeSize

    private var spoken: String {
        guard let snapshot = checkout?.snapshot else { return "Working folder, \(path)" }
        return (["Working folder, \(path)", "branch \(snapshot.branch)"] + snapshot.details).joined(separator: ", ")
    }

    var body: some View {
        Button(action: open) {
            Group {
                if typeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: dp(2)) {
                        Text(name).lineLimit(2)
                        if let snapshot = checkout?.snapshot {
                            Text(snapshot.branch).lineLimit(2)
                            if let brief = snapshot.brief { Text(brief) }
                        }
                    }
                } else {
                    // A long branch takes the folder's room before it is cut: the title usually names the folder.
                    ViewThatFits(in: .horizontal) {
                        line(folder: true).fixedSize(horizontal: true, vertical: false)
                        line(folder: checkout?.snapshot == nil)
                    }
                }
            }
            .font(Font.hq(.footnote))
            .foregroundStyle(Color.hqLabel2)
            .frame(minHeight: dp(28), alignment: .top)
            .contentShape(Rectangle())
            .contentShape(.interaction, LoweredHitShape(below: dp(8)))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(spoken)
        .accessibilityHint("Show project details")
        .accessibilityIdentifier("sessions.projectPage.workingFolder")
        .task(id: checkout.map(ObjectIdentifier.init)) { await checkout?.load() }
        .onChange(of: phase) { _, next in
            if next == .active, let checkout { Task { await checkout.load() } }
        }
    }

    private func line(folder: Bool) -> some View {
        HStack(spacing: dp(4)) {
            if folder { Text(name).truncationMode(.middle) }
            if let snapshot = checkout?.snapshot {
                if folder { Text(verbatim: "·") }
                Image(systemName: "arrow.triangle.branch").imageScale(.small)
                Text(snapshot.branch).truncationMode(.middle)
                if let brief = snapshot.brief {
                    Text(verbatim: "·")
                    Text(brief).monospacedDigit().fixedSize()
                }
            }
        }
        .lineLimit(1)
    }
}

/// A touch reaching `below` the drawn line and never up into the project's name.
nonisolated struct LoweredHitShape: Shape {
    var below: CGFloat
    func path(in rect: CGRect) -> Path {
        Path(CGRect(x: rect.minX, y: rect.minY, width: rect.width, height: rect.height + below))
    }
}

/// Project Details' Git rows: branch and changes with Refresh, then the commit with Copy.
struct ProjectCheckoutDetails: View {
    var checkout: ProjectCheckout

    var body: some View {
        HStack(spacing: dp(8)) {
            VStack(alignment: .leading, spacing: dp(4)) {
                Text("Branch").font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                if let snapshot = checkout.snapshot {
                    Text(snapshot.branch).textSelection(.enabled)
                    if !snapshot.details.isEmpty {
                        Text(snapshot.details.joined(separator: " · "))
                            .font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                    }
                } else {
                    Text(checkout.loading ? "Checking Git…" : "Git status unavailable")
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            Button { checkout.refresh() } label: {
                Image(systemName: "arrow.clockwise").frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .disabled(checkout.loading)
            .foregroundStyle(Color.hqTintText)
            .accessibilityLabel("Refresh project status")
            .accessibilityIdentifier("sessions.projectPage.refreshGit")
        }
        .buttonStyle(.borderless)
        if let snapshot = checkout.snapshot {
            HStack(spacing: dp(8)) {
                VStack(alignment: .leading, spacing: dp(4)) {
                    Text("Commit").font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                    if let sha = snapshot.sha { Text(String(sha.prefix(8))).monospaced() } else { Text("Commit unavailable") }
                }
                .accessibilityElement(children: .combine)
                Spacer(minLength: 0)
                if let sha = snapshot.sha {
                    Button {
                        UIPasteboard.general.string = sha
                        HQToast.copied()
                    } label: {
                        Image(systemName: "doc.on.doc").frame(width: 44, height: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(Color.hqTintText)
                    .accessibilityLabel("Copy commit \(sha.prefix(8))")
                    .accessibilityIdentifier("sessions.projectPage.commit")
                }
            }
            .buttonStyle(.borderless)
        }
    }
}
