import SwiftUI
import UIKit

/// Used in the existing More stack and in the private chat's sheet. The only
/// value that may leave the sheet for the composer is the typed question.
struct GBrainReader: View {
    let api: GBrainAPI
    var revision = 0
    var advanced: (() -> Void)?
    var draft: ((String) -> Void)?
    let open: (GBrainAPI.Page) -> Void

    @State private var status: GBrainAPI.Status?
    @State private var text = ""
    @State private var tab = GBrainAPI.Collection.pages
    @State private var query = ""
    @State private var attempt = 0
    @State private var results: GBrainAPI.Results?
    @State private var failure: String?
    @State private var loading = false
    private struct Editor: Identifiable {
        let id = UUID()
        let original: GBrainAPI.Fact?
    }
    @State private var editor: Editor?
    @State private var changingRecall = false
    @State private var recallIssue: String?
    @FocusState private var focused: Bool

    private var asking: Bool { draft != nil }
    private var words: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: dp(4)) {
                    Label(api.botName, systemImage: "brain").font(.hq(.headline))
                    if let status {
                        if let issue = status.unavailable {
                            Text(issue)
                        } else if asking {
                            Text(status.enabled == true ? "Search pages and facts available to this Bot." :
                                    "Check Bot access in More → GBrain → Advanced Setup.")
                        } else {
                            Text(statusLine(status))
                        }
                    } else if loading {
                        ProgressView("Checking GBrain…")
                    }
                }
                .font(.hq(.subheadline)).foregroundStyle(Color.hqLabel2)
                if let advanced {
                    if let status, status.ready, status.enabled == true, let auto = status.autoRecall {
                        Toggle("Auto-recall in private chats", isOn: Binding(get: { auto }, set: updateRecall))
                            .accessibilityIdentifier("gbrain.recall")
                            .disabled(changingRecall || !api.writable)
                        if let recallIssue { Text(recallIssue).foregroundStyle(Color.hqRed) }
                    }
                    Button(action: advanced) {
                        Label("Advanced Setup", systemImage: "slider.horizontal.3")
                    }
                    .accessibilityIdentifier("gbrain.advanced")
                }
            }
            if let status, status.ready, !asking || status.enabled == true {
                Section {
                    if !asking {
                        Picker("Browse GBrain", selection: $tab) {
                            Text("Pages").tag(GBrainAPI.Collection.pages)
                            Text("Facts").tag(GBrainAPI.Collection.facts)
                        }
                        .pickerStyle(.segmented)
                        .onChange(of: tab) { submit() }
                    }
                    searchField
                    if !asking, status.supportsPrivateFacts, api.writable {
                        Button { edit(nil) } label: { Label("Add Fact", systemImage: "plus") }
                            .accessibilityIdentifier("gbrain.add")
                    }
                } footer: {
                    if asking {
                        Text("Only your question goes into a chat draft. You decide when to send it.")
                    }
                }
                if let draft, !query.isEmpty, words == query {
                    Section {
                        Button { draft(query) } label: {
                            Label("Draft Question for \(api.botName)", systemImage: "square.and.pencil")
                        }
                        .accessibilityIdentifier("gbrain.draft")
                    }
                }
                if loading { ProgressView("Looking up sources…") }
                if let results, words == query {
                    if results.empty {
                        Text(query.isEmpty ? "No \(tab == .facts ? "facts" : "pages") yet." : "No matches. Try another search.")
                            .foregroundStyle(Color.hqLabel2)
                    }
                    if !results.pages.isEmpty {
                        GBrainSources(title: asking ? "Sources" : "Pages", pages: results.pages, open: open)
                    }
                    if !results.facts.isEmpty {
                        Section {
                            ForEach(results.facts.indices, id: \.self) { index in
                                let fact = results.facts[index]
                                VStack(alignment: .leading, spacing: dp(5)) {
                                    Text(fact.text).textSelection(.enabled)
                                    Text([fact.visibility?.label, fact.entity].compactMap { $0 }.joined(separator: " · "))
                                        .font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                                    if !asking, status.supportsCorrections, fact.correctable, api.writable {
                                        Button("Correct Fact") { edit(fact) }
                                            .buttonStyle(.borderless)
                                            .accessibilityIdentifier("gbrain.correct.\(index)")
                                    }
                                }
                            }
                        } header: { HQSectionLabel { Text("Facts") } }
                    }
                }
            }
            if let failure {
                Section {
                    Label(failure, systemImage: "exclamationmark.triangle").foregroundStyle(Color.hqRed)
                    Button("Try Again") { refresh() }
                }
            } else if let status, !status.ready || (asking && status.enabled != true) {
                Button("Check Again") { refresh() }
            }
        }
        .settingsList()
        .scrollDismissesKeyboard(.interactively)
        .refreshable { refresh() }
        .onChange(of: revision) { refresh() }
        .task(id: attempt) { await load() }
        .sheet(item: $editor) { selection in
            GBrainFactEditor(api: api, original: selection.original, refresh: refresh)
        }
    }

    private func edit(_ fact: GBrainAPI.Fact?) {
        focused = false
        editor = Editor(original: fact)
    }

    private func updateRecall(_ enabled: Bool) {
        guard !changingRecall else { return }
        changingRecall = true
        recallIssue = nil
        Task {
            defer { changingRecall = false }
            do {
                try await api.setRecall(enabled)
                status = try await api.status()
            } catch {
                recallIssue = GBrainAPI.reason(error)
            }
        }
    }

    private func statusLine(_ status: GBrainAPI.Status) -> String {
        var parts = ["Ready"]
        if let count = status.pageCount { parts.append(count == 1 ? "1 page" : "\(count) pages") }
        if status.enabled == false { parts.append("Bot access off") }
        else {
            if let value = status.allowWrites { parts.append(value ? "Bot writes on" : "Bot writes off") }
        }
        return parts.joined(separator: " · ")
    }

    private var searchField: some View {
        HStack {
            let label = asking ? "Ask GBrain" : (tab == .facts ? "Search facts" : "Search pages and facts")
            TextField(label, text: $text)
                .accessibilityIdentifier("gbrain.search")
                .focused($focused)
                .submitLabel(.search)
                .onSubmit { submit() }
                .onChange(of: text) { if words.isEmpty && !query.isEmpty { submit() } }
            Button { submit() } label: {
                Image(systemName: "magnifyingglass").frame(width: 44, height: 44)
            }
            .buttonStyle(.borderless)
            .accessibilityLabel(label)
            .accessibilityIdentifier("gbrain.submit")
            .disabled(words.isEmpty && asking)
        }
    }

    private func submit() {
        focused = false
        query = words
        results = nil
        failure = nil
        attempt += 1
    }

    // Refresh only the last submitted query. Text still being edited is local.
    private func refresh() {
        status = nil
        results = nil
        failure = nil
        attempt += 1
    }

    private func load() async {
        // Pushing a citation and going Back must not repeat a question.
        guard results == nil, failure == nil else { return }
        loading = true
        defer { if !Task.isCancelled { loading = false } }
        do {
            if status == nil { status = try await api.status() }
            guard let status, status.ready, !asking || (status.enabled == true && !query.isEmpty) else { return }
            results = try await api.lookup(asking ? .ask : tab, query: query)
        } catch {
            guard !Task.isCancelled else { return }
            failure = GBrainAPI.reason(error)
        }
    }
}

private struct GBrainFactEditor: View {
    let api: GBrainAPI
    let original: GBrainAPI.Fact?
    let refresh: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var saved = false

    var body: some View {
        NavigationStack {
            GBrainSave(api: api, text: original?.text ?? "", original: original,
                       onSaved: { saved = true; refresh() }, lock: { saving = $0 })
                .navigationTitle(original == nil ? "Add Fact" : "Correct Fact")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(saved ? "Done" : "Cancel") { dismiss() }.disabled(saving)
                    }
                }
        }.interactiveDismissDisabled(saving)
    }
}

private struct GBrainSources: View {
    let title: String
    let pages: [GBrainAPI.Page]
    let open: (GBrainAPI.Page) -> Void

    var body: some View {
        Section {
            ForEach(pages.indices, id: \.self) { index in
                let page = pages[index]
                Button { open(page) } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: dp(5)) {
                            Text(page.title).font(.hq(.body, weight: .medium)).foregroundStyle(Color.hqLabel)
                            if let snippet = page.snippet {
                                Text(snippet).font(.hq(.subheadline)).lineLimit(5)
                            }
                            Text([page.source, page.slug].compactMap { $0 }.joined(separator: " · "))
                                .font(.hq(.footnote))
                        }
                        Spacer()
                        Image(systemName: "chevron.forward").font(.hq(.footnote)).accessibilityHidden(true)
                    }
                    .foregroundStyle(Color.hqLabel2).frame(minHeight: 44).contentShape(Rectangle())
                }
                .accessibilityIdentifier("gbrain.source.\(index)")
            }
        } header: { HQSectionLabel { Text(title) } }
    }
}

struct GBrainDetail: View {
    let api: GBrainAPI
    let page: GBrainAPI.Page
    let open: (GBrainAPI.Page) -> Void
    @State private var detail: GBrainAPI.Detail?
    @State private var failure: String?
    @State private var attempt = 0
    @State private var finished = false

    static func push(_ page: GBrainAPI.Page, api: GBrainAPI, in navigation: UINavigationController?) {
        guard let navigation, api.current else { return }
        let view = GBrainDetail(api: api, page: page) { [weak navigation] link in
            push(link, api: api, in: navigation)
        }
        navigation.pushViewController(MorePageController(title: page.title, identifier: "gbrain.page", view), animated: true)
    }

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: dp(6)) {
                    Text(detail?.title ?? page.title).font(.hq(.title2, weight: .semibold))
                    Text([api.botName, page.source, page.slug].compactMap { $0 }.joined(separator: " · "))
                        .font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                }
                if let summary = detail?.summary { Text(summary).textSelection(.enabled) }
                if let content = detail?.content, content != detail?.summary { Text(content).textSelection(.enabled) }
            }
            if let detail {
                if !detail.links.isEmpty { GBrainSources(title: "Links", pages: detail.links, open: open) }
                if !detail.backlinks.isEmpty { GBrainSources(title: "Backlinks", pages: detail.backlinks, open: open) }
                if !detail.timeline.isEmpty {
                    Section {
                        ForEach(detail.timeline.indices, id: \.self) { index in
                            let event = detail.timeline[index]
                            VStack(alignment: .leading, spacing: dp(4)) {
                                if let date = event.date { Text(date).font(.hq(.footnote)).foregroundStyle(Color.hqLabel2) }
                                Text(event.text).textSelection(.enabled)
                            }
                        }
                    } header: { HQSectionLabel { Text("Timeline") } }
                }
            }
            if let failure {
                Label(failure, systemImage: "exclamationmark.triangle").foregroundStyle(Color.hqRed)
                Button("Try Again") { attempt += 1 }
            } else if !finished {
                ProgressView(detail == nil ? "Loading page…" : "Loading links and timeline…")
            }
        }
        .settingsList()
        .task(id: attempt) {
            guard !finished else { return }
            failure = nil
            do {
                if detail == nil { detail = try await api.detail(page, brief: true) }
                if detail?.includesLinks != true { detail = try await api.detail(page, brief: false) }
                finished = true
            } catch {
                if !Task.isCancelled { failure = GBrainAPI.reason(error) }
            }
        }
    }
}
