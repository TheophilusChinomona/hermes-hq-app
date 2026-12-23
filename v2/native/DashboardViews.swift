import Charts
import SwiftUI
import UniformTypeIdentifiers
import WebKit

@MainActor enum InteractiveTile {
    struct Frame {
        let image: UIImage
        let hash: String
    }

    // With content JavaScript disabled, WebKit removes even application/json
    // elements. Read the original file as data and bind only scalar text.
    @concurrent static func source(_ url: URL) async -> String? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let bytes = try? handle.read(upToCount: 2_097_153), bytes.count <= 2_097_152 else { return nil }
        return String(data: bytes, encoding: .utf8)
    }

    static func prepare(_ web: WKWebView, file: URL, full: Bool = false) async -> String? {
        guard let raw = await source(file), !Task.isCancelled, !web.isLoading else { return nil }
        let result = try? await web.callAsyncJavaScript(
            binding, arguments: ["raw": raw, "full": full], in: nil, contentWorld: .defaultClient)
        return result as? Bool == true ? raw : nil
    }

    static let binding = #"""
        const body = document.body
        if (!body) return false
        const blocks = []
        let scripted = false
        for (const [, attrs, text] of raw.matchAll(/<script\b([^>]{0,2048})>([\s\S]*?)<\/script\s*>/gi)) {
          const type = attrs.match(/(?:^|\s)type\s*=\s*["']?([^\s"']+)/i)?.[1]?.toLowerCase() || ''
          if (type === 'application/json') blocks.push({attrs, text})
          else if (/^(?:module|(?:text|application)\/(?:java|ecma)script)?$/.test(type) &&
                   !/(?:^|\s)src\s*=/i.test(attrs) && text.trim()) scripted = true
        }
        if (blocks.length === 1 && blocks[0].text.length <= 64000 &&
            !/(?:^|\s)id\s*=\s*["']?hq-tile(?:["'\s]|$)/i.test(blocks[0].attrs)) {
          let data
          try { data = JSON.parse(blocks[0].text) } catch {}
          if (data && typeof data === 'object' && !Array.isArray(data)) {
            for (const slot of body.querySelectorAll('[data-hq-field]')) {
              const key = slot.getAttribute('data-hq-field')
              if (slot.matches('span,strong,b,td,dd,p,output,em,small,h1,h2,h3,div') &&
                  Object.hasOwn(data, key) && ['number','string'].includes(typeof data[key])) {
                slot.textContent = String(data[key])
              }
            }
          }
        }
        if (full) {
          if (body.querySelector('[data-hermes-send],[onclick*="hermes." i]')) return false
          if (body.querySelector('[onclick],[oninput],[onchange],[onpointerdown],[onkeydown]') ||
              (scripted && body.querySelector('button,input,select,textarea,[role=button],canvas,svg'))) return true
        }
        if (!scripted || body.querySelector('img,svg > *,video,button,input,select,textarea,[data-hermes-send]')) return false
        if (body.querySelector('canvas,svg:empty')) return true
        return /^(?:loading(?:\s+(?:tile|data))?[. …]*)?$/i.test(body.innerText.trim())
        """#

    // A fresh opaque offline document per draw. No file URL, page prelude,
    // message handlers or interaction. The shared snapshot queue bounds concurrency.
    @MainActor final class Drawing {
        private var web: InlinePageWebView?
        private var completion: CheckedContinuation<UIImage?, Never>?
        private var timeout: Task<Void, Never>?

        func render(_ html: String, in window: UIWindow, size: CGSize, dark: Bool,
                    allowed: @escaping @MainActor () -> Bool) async -> UIImage? {
            guard html.utf8.count < 2_097_152, allowed(), !Task.isCancelled else { return nil }
            return await withCheckedContinuation { continuation in
                completion = continuation
                let page = InlinePageWebView(html: html, drawingAllowed: allowed, painted: { [weak self] in
                    self?.capture(allowed)
                }) { [weak self] in self?.finish(nil) }
                page.overrideUserInterfaceStyle = dark ? .dark : .light
                page.frame = CGRect(origin: CGPoint(x: -10_000, y: 0), size: size)
                page.isUserInteractionEnabled = false
                page.accessibilityElementsHidden = true
                page.scrollView.isScrollEnabled = false
                page.setAllMediaPlaybackSuspended(true, completionHandler: nil)
                web = page
                window.addSubview(page)
                // Never wait indefinitely on a busy page, even during capture.
                timeout = Task { [self] in
                    try? await Task.sleep(for: .seconds(4))
                    guard !Task.isCancelled else { return }
                    finish(nil)
                }
            }
        }

        private func capture(_ allowed: @escaping @MainActor () -> Bool) {
            guard let web, allowed() else { finish(nil); return }
            // Let layout, delayed chart draws and fonts settle. Keep the check
            // in a separate content world, with no page-controlled callback.
            let probe = #"""
                for (let attempt = 0; attempt < 14; attempt++) {
                  await new Promise(resolve => setTimeout(resolve, attempt ? 150 : 360))
                  const body = document.body
                  if (body && (body.querySelector('svg > *,canvas,img') ||
                    !/^(?:loading(?:\s+(?:tile|data))?[. …]*)?$/i.test(body.innerText.trim()))) {
                    await new Promise(resolve => setTimeout(resolve, 100))
                    return true
                  }
                }
                return false
                """#
            web.callAsyncJavaScript(probe, arguments: [:], in: nil, in: .defaultClient) { [weak self, weak web] result in
                guard let self, let web, self.web === web else { return }
                guard (try? result.get()) as? Bool == true, allowed() else { finish(nil); return }
                let config = WKSnapshotConfiguration()
                config.rect = web.bounds
                config.afterScreenUpdates = true
                web.takeSnapshot(with: config) { [weak self] image, _ in
                    self?.finish(allowed() ? image : nil)
                }
            }
        }

        private func finish(_ image: UIImage?) {
            timeout?.cancel()
            timeout = nil
            web?.invalidate()
            web?.removeFromSuperview()
            web = nil
            completion?.resume(returning: image)
            completion = nil
        }
    }

    // Reflow the chosen state at the actual tile dimensions. snapshotWidth
    // alone would preserve the full sheet's portrait aspect ratio.
    static func capture(_ web: InlinePageWebView, size: CGSize, edges: [NSLayoutConstraint]) async -> UIImage? {
        let cover = web.snapshotView(afterScreenUpdates: false)
        if let cover {
            cover.frame = web.frame
            web.superview?.addSubview(cover)
        }
        NSLayoutConstraint.deactivate(edges)
        let dimensions = [web.widthAnchor.constraint(equalToConstant: size.width),
                          web.heightAnchor.constraint(equalToConstant: size.height)]
        NSLayoutConstraint.activate(dimensions)
        web.superview?.layoutIfNeeded()
        defer {
            NSLayoutConstraint.deactivate(dimensions)
            NSLayoutConstraint.activate(edges)
            web.superview?.layoutIfNeeded()
            cover?.removeFromSuperview()
        }
        try? await Task.sleep(for: .milliseconds(180))
        guard !Task.isCancelled, web.window != nil, !web.isLoading else { return nil }
        let config = WKSnapshotConfiguration()
        config.rect = web.bounds
        config.afterScreenUpdates = true
        return try? await web.takeSnapshot(configuration: config)
    }

    static func picture(size: CGSize, dark: Bool, title: String, raw: String) async -> UIImage? {
        let card = try? await DashboardEngine.shared.face(raw, title: title)
        let face = Group {
            if let card {
                DashboardCard(card: card)
            } else {
                VStack(spacing: 6) {
                    Text(title).font(.hq(.subheadline, weight: .semibold)).lineLimit(2)
                    Label("Open to run", systemImage: "play.rectangle").font(.hq(.footnote))
                }
            }
        }
        .foregroundStyle(Color.hqLabel)
        .padding(14)
        .frame(width: size.width, height: size.height)
        .background(Color.hqGroupedCard)
        .environment(\.colorScheme, dark ? .dark : .light)
        let renderer = ImageRenderer(content: face)
        renderer.scale = 2
        return renderer.uiImage
    }
}

struct DashboardCard: View {
    let card: JSONValue
    var full = false
    var selectedIDs: [String] = []
    var toggleEmail: ((String) -> Void)?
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
            case "list" where card["selection"]?.string == "email":
                if full { emailRows }
                else if card["items"]?.array?.isEmpty == true {
                    Text("No emails to review.").font(.hq(.callout))
                } else { rows }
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

    @ViewBuilder private var emailRows: some View {
        let items = card["items"]?.array ?? []
        Text(card["mailbox"]?.string ?? "").font(.hq(.footnote)).foregroundStyle(Color.hqLabel2)
        if items.isEmpty {
            Text("No emails to review.").font(.hq(.body))
        } else if toggleEmail != nil {
            Text("Select messages to prepare a draft in chat.").font(.hq(.footnote))
        }
        ForEach(items.indices, id: \.self) { i in
            let item = items[i]
            let sender = item["label"]?.string ?? ""
            let subject = item["value"]?.string ?? ""
            let details = VStack(alignment: .leading, spacing: 2) {
                Text(sender).font(.hq(.subheadline, weight: .semibold))
                Text(subject).font(.hq(.body)).foregroundStyle(Color.hqLabel2)
            }
            if let toggleEmail, let id = item["id"]?.string {
                let selected = selectedIDs.contains(id)
                Button { toggleEmail(id) } label: {
                    HStack(spacing: 10) {
                        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(selected ? Color.hqTintText : Color.hqLabel2)
                        details
                    }
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(sender + ", " + subject)
                .accessibilityAddTraits(selected ? .isSelected : [])
            } else {
                details
            }
        }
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

private struct DashboardEmailActions: View {
    @Binding var selection: DashboardEmailSelection
    let failed: Bool
    let clear: () -> Void
    let review: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text("\(selection.ids.count) selected").fontWeight(.semibold)
                Spacer()
                Button(action: clear) { Text("Clear selection").frame(minHeight: 44) }
            }
            if selection.action == .file {
                LabeledContent("File in") {
                    TextField("Folder or label", text: $selection.folder)
                        .textFieldStyle(.roundedBorder).textInputAutocapitalization(.never)
                        .autocorrectionDisabled().submitLabel(.done)
                        .accessibilityIdentifier("dashboard.email.folder")
                }
                if selection.folderTooLong {
                    Text("Use 120 characters or fewer.").foregroundStyle(Color.hqRed)
                }
            }
            if failed {
                Text("Couldn’t prepare the draft. Check your selection and try again.").foregroundStyle(Color.hqRed)
            }
            ViewThatFits(in: .horizontal) {
                HStack { actions.fixedSize(); Spacer(); reviewButton.fixedSize() }
                VStack(alignment: .leading) {
                    ViewThatFits(in: .horizontal) {
                        actions.fixedSize()
                        VStack(alignment: .leading) {
                            choice(.trash, "Trash", symbol: "trash")
                            choice(.file, "File", symbol: "folder")
                        }
                    }
                    reviewButton
                }
            }
        }
        .font(.hq(.subheadline))
        .padding(.horizontal).padding(.bottom, 8)
        .background(Color.hqGroupedCard)
    }

    private var actions: some View {
        HStack {
            choice(.trash, "Trash", symbol: "trash")
            choice(.file, "File", symbol: "folder")
        }
    }

    private func choice(_ action: DashboardEmailAction, _ title: String, symbol: String) -> some View {
        let selected = selection.action == action
        return Button { selection.action = action } label: {
            Label(title, systemImage: selected ? "checkmark" : symbol)
        }
        .buttonStyle(.bordered).controlSize(.regular)
        .accessibilityAddTraits(selected ? .isSelected : [])
    }

    private var reviewButton: some View {
        Button("Review in chat", action: review)
            .buttonStyle(.borderedProminent).controlSize(.large).disabled(!selection.canReview)
    }
}

struct DashboardReport: View {
    let reading: DashboardReading
    var review: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.verticalSizeClass) private var height
    @State private var exporting = false
    @State private var reviewDraft = DashboardReview()
    @State private var email = DashboardEmailSelection()
    @State private var emailWork: Task<Void, Never>?
    @State private var emailError = false
    @State private var emailChanged = false
    @State private var discard = false
    @FocusState private var editing: Int?
    private var dirty: Bool { reviewDraft.dirty }
    private var reviewing: Bool { reviewDraft.snapshot != nil }
    private var canSelectEmail: Bool {
        review != nil && !reviewing && reading.canSelectEmail
    }
    private var inlineActions: Bool { height == .compact || textSize.isAccessibilitySize }
    private var shouldWatch: Bool {
        phase == .active && reading.activity.isActive && reading.approved && !reviewing && !exporting && email.index == nil
    }

    @State private var refresh: Task<Void, Never>?

    private func reload() {
        refresh?.cancel()
        emailChanged = false
        clearEmail()
        refresh = Task {
            guard !reviewing else { return }
            await reading.load()
        }
    }

    private func clearEmail() {
        emailWork?.cancel()
        emailWork = nil
        email = DashboardEmailSelection()
        emailError = false
    }

    private func reviewEmail(_ document: DashboardDocument) {
        let token = reading.generation
        guard let review, let index = email.index, let action = email.action, email.canReview,
              emailWork == nil, canSelectEmail, !reading.loading, reading.authorized(token),
              reading.document?.raw == document.raw else { return }
        emailError = false
        emailWork = Task { [selection = email] in
            defer { if !Task.isCancelled { emailWork = nil } }
            do {
                await reading.load()
                guard !Task.isCancelled, reading.authorized(token), canSelectEmail,
                      reading.document?.raw == document.raw else { return }
                let prompt = try await DashboardEngine.shared.emailDraft(
                    document, index: index, ids: selection.ids, action: action, folder: selection.destination)
                // A face can refresh the shared reading while JavaScriptCore is busy.
                guard !Task.isCancelled, email == selection, canSelectEmail, !reading.loading,
                      reading.authorized(token), reading.document?.raw == document.raw else { return }
                review(prompt)
            } catch {
                if !Task.isCancelled { emailError = true }
            }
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
            .accessibilityIdentifier("dashboard.report")
            .background(Color.hqGroupedPage)
            .navigationTitle(reading.pin.name).navigationBarTitleDisplayMode(.inline)
            .interactiveDismissDisabled(dirty)
            .confirmationDialog("Discard comments?", isPresented: $discard) {
                Button("Discard comments", role: .destructive) { dismiss() }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Done") { if dirty { discard = true } else { clearEmail(); dismiss() } }.keyboardShortcut(.cancelAction)
                }
                ToolbarItemGroup(placement: .primaryAction) {
                    Button("Refresh", systemImage: "arrow.clockwise", action: reload)
                        .disabled(reviewing || reading.loading || email.index != nil).keyboardShortcut("r")
                    Button("Save password-protected report", systemImage: "lock") { exporting = true }
                        .disabled(displayed == nil || failed || emailWork != nil)
                }
            }
            .safeAreaInset(edge: .bottom) {
                if emailChanged, !failed, displayed != nil {
                    Label("The list changed. Select your emails again.", systemImage: "arrow.clockwise")
                        .font(.hq(.subheadline)).padding().background(Color.hqGroupedCard)
                } else if dirty, let review, displayed != nil {
                    Button("Review in chat") {
                        let pin = reading.pin
                        review("About my tile \(pin.name) at \(pin.value)\n" + reviewDraft.notes)
                    }.buttonStyle(.borderedProminent).padding()
                } else if !inlineActions, email.index != nil, canSelectEmail, let displayed {
                    emailActions(displayed)
                }
            }
            .sheet(isPresented: $exporting) {
                if let document = displayed?.document { ProtectDashboard(reading: reading, document: document) }
            }
            .onDisappear { refresh?.cancel(); clearEmail() }
            .onChange(of: reading.document?.raw) {
                if email.index != nil { emailChanged = true }
                clearEmail()
            }
            .onChange(of: reviewing) { if reviewing { emailChanged = false } }
            .onChange(of: reading.generation) {
                // Backgrounding cancels reads even if this source stays approved.
                emailWork?.cancel()
                emailWork = nil
            }
            .onChange(of: canSelectEmail) { if !canSelectEmail { clearEmail() } }
            .onChange(of: email) { emailError = false }
            .onChange(of: editing) { _, index in
                if index == nil { reviewDraft.finishEditing() }
            }
            .task(id: shouldWatch) {
                if shouldWatch { await reading.watch() }
            }
        }
    }

    private func emailActions(_ displayed: DashboardReview.Snapshot) -> some View {
        DashboardEmailActions(selection: $email, failed: emailError, clear: clearEmail) {
            reviewEmail(displayed.document)
        }
        .disabled(reading.loading || emailWork != nil)
    }

    private func section(_ displayed: DashboardReview.Snapshot, _ index: Int) -> some View {
        let card = displayed.document.cards[index]
        let isEmail = card["kind"]?.string == "list" && card["selection"]?.string == "email"
        let toggle: ((String) -> Void)? = isEmail && canSelectEmail ? { id in
            guard emailWork == nil, !reading.loading, canSelectEmail,
                  reading.document?.raw == displayed.document.raw else { return }
            emailChanged = false
            email.toggle(id, in: index)
        } : nil
        return VStack(alignment: .leading, spacing: 12) {
            DashboardCard(card: card, full: true, selectedIDs: email.index == index ? email.ids : [], toggleEmail: toggle)
                .disabled(isEmail && (reading.loading || emailWork != nil || (email.index != nil && email.index != index)))
            if inlineActions, email.index == index, canSelectEmail { emailActions(displayed) }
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
                    .disabled(email.index != nil)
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
