import SwiftUI
import UIKit

/// Session actions come from saved tool results. The working copy and the
/// current PR are separate snapshots and have no implicit session timestamp.
nonisolated struct CodingEvent: Sendable {
    enum Kind: Sendable {
        case commit(String), checks, request, edit([String: String])
    }
    let kind: Kind
    let time: Date
    let title: String
    let note: String

    private static func visible(_ row: JSONValue) -> Bool {
        let metadata = row["display_metadata"]?.looseObject
        return !["hidden", "internal", "auto_continue", "content_refused", "failed_turn"].contains(row["display_kind"]?.string ?? "")
            && !["model_only", "modelOnly", "archived", "compacted", "content_truncated", "truncated",
                 "pending", "is_error", "commentary_withheld"].contains { row[$0]?.bool == true }
            && row["active"]?.bool != false && row["active"]?.int != 0 && row["display_content"] == nil
            && !row["display_payload_ref"].isTruthy && metadata?["model_only"]?.bool != true
            && metadata?["commentary_withheld"]?.bool != true
            && row["channel"]?.string != "analysis" && row["phase"]?.string?.lowercased() != "analysis"
    }

    @concurrent static func read(_ page: HistoryPage, profile: String, id: String, started: Date?) async throws -> [Self] {
        guard page.profile == profile, page.sessionId == id, page.isLatestTail, page.rows.count <= 500
        else { throw URLError(.badServerResponse) }
        var calls: [String: JSONValue] = [:]
        var events: [Self] = []
        for row in page.rows {
            if let cut = page.forkAfterRowId, (HistoryPage.rowId(row) ?? 0) <= cut { continue }
            guard (row["profile"]?.string ?? profile) == profile,
                  (row["profile_name"]?.string ?? profile) == profile else { throw URLError(.badServerResponse) }
            guard (row["session_id"]?.string ?? id) == id, visible(row) else { continue }
            if page.forkAfterRowId == nil, let started, let stamp = row["timestamp"]?.double,
               (stamp < 1e11 ? stamp : stamp / 1000) < started.timeIntervalSince1970 { continue }
            if row["role"]?.string == "assistant" {
                for call in row["tool_calls"]?.array ?? [] where visible(call) {
                    if let key = call["id"]?.nonEmptyString, let fn = call["function"], visible(fn) { calls[key] = fn }
                }
                continue
            }
            guard row["role"]?.string == "tool", let stamp = row["timestamp"]?.double, stamp > 0, stamp.isFinite else { continue }
            let time = Date(timeIntervalSince1970: stamp < 1e11 ? stamp : stamp / 1000)
            let call = calls.removeValue(forKey: row["tool_call_id"]?.string ?? "")
            if row["tool_call_id"].isTruthy && call == nil { continue }
            let meta = row["display_metadata"]?.looseObject?["tool_result_metadata"]?.looseObject
            if meta?["error"]?.isTruthy == true || meta?["is_error"]?.isTruthy == true { continue }
            let name = row["tool_name"]?.string ?? row["name"]?.string ?? call?["name"]?.string ?? ""
            if let call, call["name"]?.string != name { continue }
            let args = Hydration.parseMaybeJSONObject(call?["arguments"] ?? row["args"])
            let result = Hydration.parseStoredToolResult(row["content"] ?? row["result"])
            guard visible(result), !result["error"].isTruthy else { continue }
            if name == "terminal", let command = args["command"]?.string?.trimmingCharacters(in: .whitespacesAndNewlines), let raw = result["output"]?.string,
               raw.utf8.count <= 24000, result["background"]?.bool != true, result["interrupted"]?.bool != true,
               !result["truncated"].isTruthy {
                let lines = ChangedFiles.plain(raw).components(separatedBy: .newlines).filter { !$0.isEmpty }
                let exit = result["exit_code"]?.int
                if exit == 0, command.range(of: #"(?:^|&&\s*|;\s*|\n\s*)git\s+(?:-C\s+\S+\s+)?commit(?:\s|$)"#, options: .regularExpression) != nil {
                    for (i, line) in lines.enumerated() {
                        guard let hit = line.wholeMatch(of: /^\[([^\x00-\x1F]{1,512}?)(?: \(root-commit\))? ([a-fA-F0-9]{7,64})\] (.+)$/),
                              hit.2.contains(where: { $0 != "0" }) else { continue }
                        let next = i + 1 < lines.count ? lines[i+1].trimmingCharacters(in: .whitespaces) : ""
                        var stats = ""
                        if let counts = next.wholeMatch(of: /^(\d+ files?) changed(?:, (\d+) insertions?\(\+\))?(?:, (\d+) deletions?\(-\))?$/) {
                            stats = " · \(counts.1)  +\(counts.2 ?? "0")  −\(counts.3 ?? "0")"
                        }
                        events.append(Self(kind: .commit(String(hit.2)), time: time, title: String(hit.3.prefix(300)), note: String(hit.1) + " · " + String(hit.2) + stats))
                        break
                    }
                } else if exit == 0, command.range(of: #"^gh\s+pr\s+create(?:\s|$)"#, options: .regularExpression) != nil,
                          let hit = lines.last?.wholeMatch(of: /https:\/\/github\.com\/[\w-]+\/[\w.-]+\/pull\/([1-9]\d*)/) {
                    events.append(Self(kind: .request, time: time, title: "Opened pull request #\(hit.1)", note: "GitHub"))
                } else if exit == 1, command.range(of: #"^gh\s+pr\s+checks(?:\s|$)"#, options: .regularExpression) != nil {
                    let checks = lines.map { $0.components(separatedBy: "\t") }
                    guard checks.allSatisfy({ parts in
                        parts.count > 1 && !parts[0].isEmpty && parts[0].utf16.count <= 512 &&
                        !parts[0].unicodeScalars.contains { $0.value < 32 } &&
                        ["pass", "fail", "skipping", "pending", "cancel"].contains(parts[1])
                    }) else { continue }
                    let failed = checks.filter { $0[1] == "fail" }.map { String($0[0].prefix(120)) }
                    if !failed.isEmpty {
                        let passed = checks.filter { $0[1] == "pass" }.count
                        events.append(Self(kind: .checks, time: time, title: failed.count == 1 ? "1 check failed" : "\(failed.count) checks failed",
                                           note: "\(passed) passed · " + failed.joined(separator: " · ")))
                    }
                }
            } else if ChangedFiles.isEditTool(name) || name == "apply_patch" {
                guard result["success"]?.bool != false, result["verified"]?.bool != false, result["no_change"]?.bool != true,
                      result["success"]?.bool == true || result["ok"]?.bool == true || result["bytes_written"]?.int != nil else { continue }
                let preview = row["inline_diff"]?.string ?? meta?["inline_diff"]?.string
                let diff = ChangedFiles.plain(preview ?? result["inline_diff"]?.string ?? result["diff"]?.string ?? "")
                var paths = Set(["files_modified", "files_created", "files_deleted"].flatMap { key in
                    (result[key]?.array ?? []).compactMap(\.nonEmptyString)
                })
                if paths.isEmpty, let path = ChangedFiles.path(args: args, diff: diff) ?? result["resolved_path"]?.string {
                    paths.insert(path)
                }
                guard !paths.isEmpty else { continue }
                var files: [String: String] = [:]
                for path in paths.prefix(100) { files[path] = paths.count == 1 && diff.utf8.count <= 24000 ? diff : "" }
                events.append(Self(kind: .edit(files), time: time, title: files.count == 1 ? "Edited 1 file" : "Edited \(files.count) files",
                                   note: files.keys.sorted().prefix(2).map(ChangedFiles.basename).joined(separator: ", ")))
            }
        }
        return events.reversed().sorted { $0.time > $1.time }
    }
}

struct CodingHistory: View {
    let store: SessionStore
    let session: SessionSummary
    let owner: String
    let review: () -> Void
    let open: () -> Void
    @State private var events: [CodingEvent] = []
    @State private var card: PullRequestCard?
    @State private var loading = true
    @State private var partial = false
    @State private var failed = false
    @State private var reviewFailed = false
    @State private var limit = 120
    @State private var retry = 0
    @State private var tab = 0

    private var title: String { SessionRowView.title(session) }
    private var commits: [CodingEvent] { events.filter { if case .commit = $0.kind { true } else { false } } }
    private var edits: [String: String] {
        var files: [String: String] = [:]
        for event in events {
            if case .edit(let changed) = event.kind { files.merge(changed) { latest, _ in latest } }
        }
        return files
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                VStack(alignment: .leading) {
                    Text(title).font(Font.hq(.headline)).lineLimit(2)
                    Text([owner, card?.place ?? session.branch].compactMap { $0 }.joined(separator: " · "))
                        .font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2).lineLimit(2)
                }
                Spacer()
                if let number = card?.shown.number {
                    Button("#\(number)", action: review).frame(minHeight: 44).accessibilityLabel("Pull request \(number)")
                }
            }.padding(.horizontal)
            Picker("Session activity", selection: $tab) {
                Text("History").tag(0)
                Text("Commits \(commits.count)").tag(1)
                Text("Files \(card?.fileRows.isEmpty == false ? card?.fileRows.count ?? 0 : edits.count)").tag(2)
            }
            .pickerStyle(.segmented).padding(.horizontal).accessibilityIdentifier("coding.history.tabs")
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 6) {
                    if loading { ProgressView().frame(maxWidth: .infinity) }
                    if failed || reviewFailed {
                        Button(failed ? "History unavailable. Try again" : "Review unavailable. Try again") { retry += 1 }
                            .frame(minHeight: 44)
                    }
                    if tab == 0 {
                        if let card {
                            Button(action: review) {
                                if card.isLeadManual {
                                    row("Closed in HQ", card.name, "checkmark.circle", .hqLabel2)
                                } else if card.shown.state == .open && card.checksRow?.state == .passed {
                                    row("Ready for review", card.checksRow?.words ?? card.name, "checkmark.circle", .hqGreen)
                                } else if card.checksRow?.state == .failed {
                                    row("Checks failed", card.checksRow?.words ?? card.name, "exclamationmark.circle", .hqOrange)
                                } else {
                                    row(card.stateWords, card.checksRow?.words ?? card.name, "arrow.triangle.pull", .hqTintText)
                                }
                            }
                        }
                        timeline(events)
                        if let time = session.startedAt {
                            Button(action: open) { row("\(owner) started the session", "Open chat", "bubble.left", .hqLabel2, time) }
                        }
                        if !loading && events.isEmpty && !failed { Text("No recorded coding activity in these messages.") }
                    } else if tab == 1 {
                        timeline(commits)
                        if commits.isEmpty && !loading && !failed { Text("No commits recorded in these messages.") }
                        if card != nil { Button("Review pull request", action: review).frame(minHeight: 44) }
                    } else {
                        if let card, !card.fileRows.isEmpty {
                            Text("Pull request #\(card.shown.number.map(String.init) ?? "")").font(Font.hq(.headline))
                            ForEach(card.fileRows, id: \.path) { file in
                                if case .patch(let patch) = file.body { fileView(file.path, file.counts, patch) }
                                else { fileView(file.path, file.note ?? file.counts, "") }
                            }
                            if let more = card.moreFilesWords { Text(more) }
                        }
                        if !edits.isEmpty {
                            Text("Latest session edits").font(Font.hq(.headline))
                            ForEach(edits.keys.sorted(), id: \.self) { path in fileView(path, nil, edits[path] ?? "") }
                        } else if card?.fileRows.isEmpty != false && !loading { Text("No file changes available.") }
                    }
                    if partial {
                        if limit == 120 { Button("Load older activity") { limit = 500 }.frame(minHeight: 44) }
                        else { Text("Only recent session activity is available.").foregroundStyle(Color.hqLabel2) }
                    }
                }.padding(.horizontal).buttonStyle(.plain)
            }
            Button(action: open) { Label("Open Chat", systemImage: "bubble.left").frame(maxWidth: .infinity, minHeight: 44) }
                .padding(.bottom, 4)
        }
        .task(id: [limit, retry]) {
            loading = true
            failed = false
            do {
                let request = HistoryRequest(storedSessionId: session.id, profile: session.profile, limit: limit, inlineImages: false)
                let (page, _) = try await HistoryAPI.fetch(client: store.client, request: request, features: nil)
                let found = try await CodingEvent.read(page, profile: session.profile, id: session.id, started: session.startedAt)
                guard !Task.isCancelled else { return }
                events = found
                partial = page.possiblyTruncated
            } catch { if !Task.isCancelled { failed = true } }
            if !Task.isCancelled { loading = false }
        }
        .task(id: retry) {
            reviewFailed = false
            do {
                let status = try await store.pullRequestDetailResult(profile: session.profile, id: session.id, manualRetry: retry > 0)
                guard !Task.isCancelled else { return }
                let unmatched = status?.state == .unknown && status?.unknownReason == .unmatched
                card = unmatched ? nil : PullRequestCard(status: status, chatTitle: title, botName: owner)
            } catch { if !Task.isCancelled { reviewFailed = true } }
        }
    }

    @ViewBuilder private func timeline(_ list: [CodingEvent]) -> some View {
        ForEach(Array(list.enumerated()), id: \.offset) { _, event in
            switch event.kind {
            case .commit(let sha):
                Button { UIPasteboard.general.string = sha; HQToast.copied() } label: {
                    row(event.title, event.note, "point.3.connected.trianglepath.dotted", .hqTintText, event.time)
                }.accessibilityHint("Copy commit ID")
            case .edit:
                Button { tab = 2 } label: { row(event.title, event.note, "doc.on.doc", .hqLabel2, event.time) }
            case .request:
                row(event.title, event.note, "arrow.triangle.pull", .hqTintText, event.time)
            case .checks:
                if card?.fileRows.isEmpty == false || !edits.isEmpty {
                    Button { tab = 2 } label: { row(event.title, event.note, "exclamationmark.circle", .hqOrange, event.time) }
                        .accessibilityHint("Inspect changes")
                } else {
                    row(event.title, event.note, "exclamationmark.circle", .hqOrange, event.time)
                }
            }
        }
    }

    private func row(_ title: String, _ subtitle: String, _ icon: String, _ color: Color, _ time: Date? = nil) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon).foregroundStyle(color).frame(width: 32, height: 32)
                .background(color.opacity(0.1), in: Circle()).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(Font.hq(.subheadline, weight: .semibold))
                Text(subtitle).font(Font.hq(.footnote)).foregroundStyle(Color.hqLabel2)
            }
            Spacer(minLength: 0)
            if let time {
                Text(time.formatted(date: Calendar.current.isDateInToday(time) ? .omitted : .abbreviated, time: .shortened))
                    .font(Font.hq(.caption)).foregroundStyle(Color.hqLabel2)
            } else { Text("Current").font(Font.hq(.caption)).foregroundStyle(Color.hqLabel2) }
        }.frame(minHeight: 52).padding(.vertical, 3).contentShape(Rectangle())
    }

    @ViewBuilder private func fileView(_ path: String, _ detail: String?, _ patch: String) -> some View {
        let label = VStack(alignment: .leading) {
            Text(path).font(Font.hq(.subheadline))
            if let detail { Text(detail).font(Font.hq(.caption)).foregroundStyle(Color.hqLabel2) }
        }.frame(minHeight: 44)
        if patch.isEmpty { label }
        else {
            DisclosureGroup {
                Text(verbatim: patch).font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
            } label: { label }
        }
    }
}
