import SwiftUI
import UIKit

/// The project's working folder may differ from the repository used for PRs.
/// This checkout is shared by chats. Never attribute its HEAD to the latest chat.
struct ProjectCheckout: View {
    let client: any GatewayClient
    let profile: String
    let folder: String
    let refreshPullRequests: () -> Void
    @State private var snapshot: Snapshot?
    @State private var loading = true
    @State private var revision = 0
    @Environment(\.scenePhase) private var phase

    private struct Snapshot {
        let branch: String
        let sha: String?
        let details: [String]
    }

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "arrow.triangle.branch").accessibilityHidden(true)
            if let snapshot {
                VStack(alignment: .leading, spacing: 2) {
                    Text(snapshot.branch)
                        .lineLimit(1)
                        .truncationMode(.middle)
                        .accessibilityLabel("Checked out branch, \(snapshot.branch)")
                    if !snapshot.details.isEmpty {
                        Text(snapshot.details.joined(separator: " · "))
                            .font(Font.hq(.caption))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 0)
                if let sha = snapshot.sha {
                    Button {
                        UIPasteboard.general.string = sha
                        HQToast.copied()
                    } label: {
                        Text(String(sha.prefix(8))).monospaced()
                            .lineLimit(1).minimumScaleFactor(0.8)
                            .frame(minHeight: 44).contentShape(Rectangle())
                    }
                    .foregroundStyle(Color.hqTintText)
                    .accessibilityLabel("Copy commit \(sha.prefix(8))")
                    .accessibilityIdentifier("sessions.projectPage.commit")
                }
            } else {
                Text(loading ? "Checking Git…" : "Git status unavailable")
                Spacer(minLength: 0)
            }
            Button {
                revision += 1
                refreshPullRequests()
            } label: {
                Image(systemName: "arrow.clockwise")
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .disabled(loading)
            .accessibilityLabel("Refresh project status")
            .accessibilityIdentifier("sessions.projectPage.refreshGit")
        }
        .buttonStyle(.plain)
        .font(Font.hq(.footnote))
        .foregroundStyle(Color.hqLabel2)
        .task(id: revision) {
            loading = true
            let next = try? await readCheckout()
            guard !Task.isCancelled else { return }
            snapshot = next
            loading = false
        }
        .onChange(of: phase) { _, next in
            if next == .active { revision += 1 }
        }
    }

    private func readCheckout() async throws -> Snapshot? {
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
        var details = [String]()
        if let n = status["conflicted"]?.int, n > 0 { details.append(n == 1 ? "1 conflict" : "\(n) conflicts") }
        if let n = status["changed"]?.int, n >= 0 {
            details.append(n == 0 ? "Clean" : (n == 1 ? "1 changed file" : "\(n) changed files"))
        }
        if let n = status["ahead"]?.int, n > 0 { details.append("\(n) ahead") }
        if let n = status["behind"]?.int, n > 0 { details.append("\(n) behind") }
        if sha == nil { details.append("Commit unavailable") }
        return Snapshot(branch: branch, sha: sha, details: details)
    }
}
