import Charts
import SwiftUI
import UniformTypeIdentifiers

struct DashboardCard: View {
    let card: JSONValue
    var full = false
    @Environment(\.dynamicTypeSize) private var textSize
    private var heading: String { card["title"]?.string ?? "" }
    private var kind: String { card["kind"]?.string ?? "" }
    private var values: [Double] { card["points"]?.array?.compactMap(\.double) ?? [] }
    private var labels: [String] { card["labels"]?.array?.compactMap(\.string) ?? [] }

    private static func ink(_ card: JSONValue) -> Color {
        Color(uiColor: HQNavigation.tileTints[card["kind"]?.string ?? ""] ?? HQNavigation.tiles.moreTint)
    }

    static func wash(_ card: JSONValue) -> LinearGradient {
        LinearGradient(colors: [ink(card).opacity(0.08), .clear], startPoint: .topLeading, endPoint: .bottomTrailing)
    }

    private func tone(_ value: JSONValue) -> Color {
        switch value["tone"]?.string {
        case "good": .hqGreen
        case "bad": .hqRed
        default: .hqLabel
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: full ? 12 : 6) {
            Text(heading).font(full ? .hq(.headline) : .hq(.subheadline, weight: .semibold))
                .lineLimit(full ? nil : 2).accessibilityAddTraits(.isHeader)
            switch kind {
            case "metric", "trend":
                HStack(alignment: .firstTextBaseline) {
                    Text(card["value"]?.pgString ?? "").font(.hq(.title, weight: .bold)).monospacedDigit()
                    if let change = card["change"]?.pgString {
                        Text(change).foregroundStyle(tone(card)).font(.hq(.subheadline, weight: .bold))
                    }
                }.lineLimit(1).minimumScaleFactor(0.5)
                if !values.isEmpty { plot }
            case "chart": plot
            case "progress": progress
            case "text": Text(card["text"]?.string ?? "").font(.hq(full ? .body : .callout))
            default: rows
            }
            if let caption = card["caption"]?.string {
                Text(caption).font(.hq(.caption)).foregroundStyle(Color.hqLabel2).lineLimit(full ? nil : 2)
            }
        }
        .foregroundStyle(Color.hqLabel)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var plot: some View {
        let points = values
        let names = labels
        let bar = card["style"]?.string == "bar"
        Chart(points.indices, id: \.self) { i in
            let x = PlottableValue.value("Position", i)
            let y = PlottableValue.value("Value", points[i])
            if bar {
                BarMark(x: x, y: y).cornerRadius(3).foregroundStyle(Self.ink(card))
                    .accessibilityLabel(names.indices.contains(i) ? names[i] : String(i + 1))
            } else {
                LineMark(x: x, y: y).foregroundStyle(Self.ink(card))
                    .accessibilityLabel(names.indices.contains(i) ? names[i] : String(i + 1))
            }
        }
        .chartXAxis(.hidden).chartYAxis(full ? .visible : .hidden)
        .chartYScale(domain: .automatic(includesZero: bar))
        .frame(minHeight: full ? 160 : 32, maxHeight: full ? 210 : .infinity)
        if let first = names.first, let last = names.last {
            HStack {
                Text(first)
                Spacer()
                Text(last)
            }.font(.hq(.caption)).foregroundStyle(Color.hqLabel2)
        }
        if full {
            DisclosureGroup("Chart values") {
                ForEach(points.indices, id: \.self) { i in
                    LabeledContent(names.indices.contains(i) ? names[i] : String(i + 1), value: points[i].formatted())
                }
            }
        }
    }

    @ViewBuilder private var progress: some View {
        let value = card["value"]?.double ?? 0
        let maximum = card["max"]?.double ?? 1
        let ratio = min(value / maximum, 1)
        let percent = Text(ratio, format: .percent.precision(.fractionLength(0))).font(.hq(.title2, weight: .bold))
            .minimumScaleFactor(0.55)
        if card["shape"]?.string == "ring" {
            ZStack {
                Circle().stroke(Color.hqLabel2.opacity(0.18), lineWidth: 9)
                Circle().trim(from: 0, to: ratio).stroke(
                    Self.ink(card), style: StrokeStyle(lineWidth: 9, lineCap: .round)
                ).rotationEffect(.degrees(-90))
                percent
            }.padding(6).frame(maxWidth: .infinity, maxHeight: full ? 180 : .infinity)
        } else {
            percent
            ProgressView(value: ratio).tint(Self.ink(card))
        }
        Text("\(value.formatted()) of \(maximum.formatted())").font(.hq(.caption)).foregroundStyle(Color.hqLabel2)
    }

    @ViewBuilder private var rows: some View {
        let items = card["items"]?.array ?? []
        let metrics = kind == "metrics"
        let columns = Array(repeating: GridItem(.flexible(), alignment: .leading), count: metrics && !textSize.isAccessibilitySize ? 2 : 1)
        LazyVGrid(columns: columns, spacing: full ? 14 : 7) {
            ForEach(items.indices, id: \.self) { index in
                let item = items[index]
                let layout =
                    metrics
                    ? AnyLayout(VStackLayout(alignment: .leading, spacing: 1)) : AnyLayout(HStackLayout(spacing: 4))
                layout {
                    Text(item["label"]?.string ?? "").foregroundStyle(Color.hqLabel2)
                    if !metrics { Spacer(minLength: 0) }
                    if kind == "status" { Circle().fill(tone(item)).frame(width: 6, height: 6) }
                    Text(item["value"]?.pgString ?? "").fontWeight(.semibold).foregroundStyle(tone(item))
                        .font(metrics ? .hq(.headline) : nil).monospacedDigit()
                }.font(.hq(full ? .body : .caption)).lineLimit(full ? nil : 2).minimumScaleFactor(0.75)
            }
        }
    }
}

struct DashboardFace: View {
    let reading: DashboardReading
    var insideMonitor = false
    var editing = false
    private var shouldWatch: Bool {
        reading.approved && reading.activity.isActive && (insideMonitor || reading.activity.visible)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: HQSpace.s6) {
            if !reading.approved {
                Image(systemName: "rectangle.grid.2x2").font(.hq(.title2)).foregroundStyle(Color(uiColor: HQNavigation.tiles.moreTint))
                Text(reading.pin.name).font(.hq(.subheadline, weight: .semibold)).lineLimit(2)
                if !editing {
                    Label("Show preview", systemImage: "eye").font(.hq(.caption)).foregroundStyle(Color.hqTintText)
                }
            } else if let document = reading.document, let card = document.cards.first {
                DashboardCard(card: card)
                if document.cards.count > 1 {
                    Text("+ \(document.cards.count - 1) more").font(.hq(.caption)).foregroundStyle(Color.hqLabel2)
                }
            } else if !reading.failed {
                ProgressView()
            }
            if reading.failed {
                Label("Refresh failed", systemImage: "exclamationmark.circle").font(.hq(.caption)).foregroundStyle(Color.hqRed)
            }
        }
        .padding(12).frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(Color.hqLabel)
        .animation(HQMotion.sandEase(HQMotion.fade, fades: true), value: reading.approved)
        .animation(HQMotion.sandEase(HQMotion.fade, fades: true), value: reading.document != nil)
        .animation(HQMotion.sandEase(HQMotion.fade, fades: true), value: reading.failed)
        .background {
            if reading.approved, let card = reading.document?.cards.first { DashboardCard.wash(card) }
        }
        .background(insideMonitor ? Color.clear : Color.hqGroupedCard)
        .clipped().allowsHitTesting(false)
        .task(id: shouldWatch ? ObjectIdentifier(reading) : nil) {
            if shouldWatch { await reading.watch() }
        }
    }
}

private struct ProtectedTileFile: FileDocument {
    static let readableContentTypes: [UTType] = [.html]
    let bytes: Data
    init(_ bytes: Data) { self.bytes = bytes }
    init(configuration: ReadConfiguration) throws { bytes = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: bytes)
    }
}

private struct ProtectDashboard: View {
    let reading: DashboardReading
    let document: DashboardDocument
    @State private var work: Task<Void, Never>?
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var repeatPassword = ""
    @State private var copy: ProtectedTileFile?
    @State private var saving = false
    @State private var exporting = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    SecureField("Password", text: $password)
                    SecureField("Repeat password", text: $repeatPassword)
                } footer: {
                    Text(
                        "Use at least 10 characters. Anyone with this file and password can open all sections offline. HQ cannot recover the password."
                    )
                }
                .disabled(saving)
                Button("Save copy") {
                    let token = reading.generation
                    guard reading.authorized(token) else { return }
                    saving = true
                    failed = false
                    work = Task { [password] in
                        defer { saving = false }
                        do {
                            let bytes = try await DashboardEngine.shared.export(document, password: password)
                            guard !Task.isCancelled, reading.authorized(token) else { return }
                            copy = ProtectedTileFile(bytes)
                            exporting = true
                        } catch { if !Task.isCancelled { failed = true } }
                    }
                }.disabled(password.utf16.count < 10 || password != repeatPassword || saving)
                if saving { ProgressView() }
                if failed { Text("Couldn’t save this report. Try again.").foregroundStyle(Color.hqRed) }
            }
            .hqGroupedPage()
            .navigationTitle("Save protected report").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { work?.cancel(); dismiss() } } }
            .onDisappear { work?.cancel() }
            .onChange(of: reading.generation) { work?.cancel() }
            .onChange(of: reading.approved) { if !reading.approved { dismiss() } }
            .fileExporter(
                isPresented: $exporting, document: copy, contentType: .html, defaultFilename: "Protected report"
            ) { result in
                if case .success = result { dismiss() } else { failed = true }
            }
        }
    }
}

/// A tile face and its open report can share a loader. Capture the revision
/// actually rendered by the Comment button, even if a load has already started.
struct DashboardReview {
    struct Snapshot {
        let document: DashboardDocument
        let checked: Date?
        let failed: Bool
    }

    private(set) var snapshot: Snapshot?
    private(set) var comments: [Int: String] = [:]
    var dirty: Bool { comments.values.contains { !$0.pgTrim.isEmpty } }

    mutating func begin(_ index: Int, on displayed: Snapshot) {
        if snapshot == nil { snapshot = displayed }
        if comments[index] == nil { comments[index] = "" }
    }

    mutating func edit(_ index: Int, _ text: String) {
        guard comments[index] != nil else { return }
        comments[index] = String(text.prefix(1500))
    }

    mutating func finishEditing() {
        if !dirty { self = Self() }
    }

    var notes: String {
        guard let cards = snapshot?.document.cards else { return "" }
        return cards.indices.compactMap { i -> String? in
            guard let text = comments[i]?.pgTrim, !text.isEmpty else { return nil }
            let title = cards[i]["title"]?.string ?? "Section"
            let repeated = cards.filter { ($0["title"]?.string ?? "Section") == title }.count > 1
            let label = repeated ? "\(title) (section \(i + 1))" : title
            return "On " + label + " — " + text
        }.joined(separator: "\n")
    }
}

struct DashboardReport: View {
    let reading: DashboardReading
    var review: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var exporting = false
    @State private var reviewDraft = DashboardReview()
    @State private var discard = false
    @FocusState private var editing: Int?
    private var dirty: Bool { reviewDraft.dirty }
    private var reviewing: Bool { reviewDraft.snapshot != nil }
    private var shouldWatch: Bool {
        phase == .active && reading.activity.isActive && reading.approved && !reviewing && !exporting
    }

    @State private var refresh: Task<Void, Never>?

    private func reload() {
        refresh?.cancel()
        refresh = Task {
            guard !reviewing else { return }
            await reading.load()
        }
    }

    var body: some View {
        let displayed = reading.approved ? reviewDraft.snapshot ?? reading.document.map {
            DashboardReview.Snapshot(document: $0, checked: reading.checked, failed: reading.failed)
        } : nil
        let failed = displayed?.failed ?? reading.failed
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if failed {
                        Label(
                            displayed == nil
                                ? "Couldn’t load this tile." : "Refresh failed. Showing the last available data.",
                            systemImage: "exclamationmark.triangle")
                        Button("Try again", action: reload).disabled(reviewing || reading.loading)
                    }
                    if let displayed {
                        let document = displayed.document
                        ForEach(document.cards.indices, id: \.self) { index in
                            section(displayed, index)
                        }
                        if let source = document.source { Text(source).font(.hq(.footnote)).foregroundStyle(Color.hqLabel2) }
                        if let asOf = document.asOf {
                            Text("As of \(asOf)").font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                        }
                        if let date = displayed.checked {
                            Text("Checked \(date.formatted())").font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
                        }
                    } else if reading.loading {
                        ProgressView()
                    }
                }.padding()
            }
            .background(Color.hqGroupedPage)
            .navigationTitle(reading.pin.name).navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(dirty)
            .confirmationDialog("Discard comments?", isPresented: $discard) {
                Button("Discard comments", role: .destructive) { dismiss() }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { if dirty { discard = true } else { dismiss() } }.keyboardShortcut(.cancelAction)
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Refresh", systemImage: "arrow.clockwise", action: reload)
                        .disabled(reviewing || reading.loading).keyboardShortcut("r")
                    Button("Save password-protected report", systemImage: "lock") { exporting = true }
                        .disabled(displayed == nil || failed)
                }
            }
            .safeAreaInset(edge: .bottom) {
                if dirty, let review, displayed != nil {
                    Button("Review in chat") {
                        review(reviewDraft.notes)
                    }.buttonStyle(.borderedProminent).padding()
                }
            }
            .sheet(isPresented: $exporting) {
                if let document = displayed?.document { ProtectDashboard(reading: reading, document: document) }
            }
            .onDisappear { refresh?.cancel() }
            .onChange(of: editing) { _, index in
                if index == nil { reviewDraft.finishEditing() }
            }
            .task(id: shouldWatch) {
                if shouldWatch { await reading.watch() }
            }
        }
    }

    private func section(_ displayed: DashboardReview.Snapshot, _ index: Int) -> some View {
        let card = displayed.document.cards[index]
        return VStack(alignment: .leading, spacing: 12) {
            DashboardCard(card: card, full: true)
            if review != nil {
                if reviewDraft.comments[index] != nil {
                    TextField(
                        "Comment",
                        text: Binding(
                            get: { reviewDraft.comments[index] ?? "" }, set: { reviewDraft.edit(index, $0) }),
                        axis: .vertical
                    )
                    .focused($editing, equals: index).textFieldStyle(.roundedBorder)
                } else {
                    Button("Comment", systemImage: "text.bubble") {
                        reviewDraft.begin(index, on: displayed)
                        editing = index
                    }
                    .accessibilityLabel("Comment on " + (card["title"]?.string ?? "section"))
                }
            }
        }.padding()
            .background(DashboardCard.wash(card), in: RoundedRectangle(cornerRadius: 18))
            .background(Color.hqGroupedCard, in: RoundedRectangle(cornerRadius: 18))
    }
}

/// The chat index is only read when Files is selected.
struct DashboardFiles: View {
    let model: NewTileModel
    let board: ArtifactsViewController
    @State private var query = ""

    var body: some View {
        List { sharedFiles }
            .hqGroupedPage()
            .onAppear { board.store.pageShown() }
    }

    @ViewBuilder private var sharedFiles: some View {
        let store = board.store
        let matches = store.artifacts.filter { record in
            !store.unavailable.contains(record.id) && !board.pins.isPinned(record)
                && (query.isEmpty || record.label.localizedCaseInsensitiveContains(query)
                    || record.sessionTitle.localizedCaseInsensitiveContains(query))
        }
        Section {
            TextField("Find a file or link", text: $query)
            if store.refreshing { ProgressView("Checking chats…") }
            if let message = store.loadError {
                Text(message)
                Button("Retry") { store.refresh(explicit: true) }
            } else if matches.isEmpty && !store.refreshing {
                Text(query.isEmpty ? "No new files or links in these chats." : "No matches.")
            }
            ForEach(matches) { record in
                Button {
                    guard store.artifacts.contains(record), !store.unavailable.contains(record.id),
                          board.services?.account?.id == store.account.id,
                          board.services?.readOnlyGateway == false, !board.pins.isPinned(record) else { return }
                    var pin = ArtifactPin(record)
                    pin.page = model.pageId
                    guard board.pins.pin(pin) else {
                        if let host = model.controller { PagesHUD.show(PinActions.fullWords, symbol: "exclamationmark.circle", from: host) }
                        return
                    }
                    board.showPage(model.pageId)
                    model.controller?.dismiss(animated: true)
                } label: {
                    VStack(alignment: .leading) {
                        Text(record.label.isEmpty ? record.value : record.label).lineLimit(2)
                        Text([store.displayName(record.profile ?? "default"), record.sessionTitle]
                            .filter { !$0.isEmpty }.joined(separator: " · "))
                            .font(.hq(.caption)).foregroundStyle(Color.hqLabel2)
                    }
                }
            }
        } header: { HQSectionLabel { Text("Shared in chat") } }
        .hqSheetRows()
    }
}
