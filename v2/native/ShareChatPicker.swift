import SwiftUI
import QuickLookThumbnailing

/// Keep the recipient list independent of the attachment and message editors.
struct ShareChatPicker: View {
    let model: ShareModel
    @State private var query = ""
    @FocusState private var searching: Bool

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
                TextField("Search chats and Bots", text: $query)
                    .focused($searching)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .submitLabel(.search)
                    .onSubmit {
                        if let first = matches.first(where: { $0.bot.canReceive }) { select(first) }
                    }
                    .accessibilityIdentifier("share.search")
                if !query.isEmpty {
                    Button { query = ""; searching = true } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                            .frame(width: 44, height: 44)
                    }
                    .accessibilityLabel("Clear search")
                }
            }
            .padding(.leading, 12)
            .frame(minHeight: 44)
            .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14))
            .padding(.horizontal, 16)
            .padding(.vertical, 6)

            let rows = matches
            List {
                if model.destinations.isEmpty {
                    Text(ShareSheetState.noBots).foregroundStyle(.secondary)
                        .accessibilityIdentifier("share.no-bots")
                } else if rows.isEmpty {
                    Text("No matching chats. Try another title or Bot name.").foregroundStyle(.secondary)
                } else if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    section("Results", rows)
                } else {
                    section("Pinned", rows.filter(\.pinned))
                    section("Recent chats", rows.filter { !$0.pinned })
                }
            }
            .listStyle(.insetGrouped)
            .listSectionSpacing(12)
            .contentMargins(.top, 4, for: .scrollContent)
            .contentMargins(.horizontal, 16, for: .scrollContent)
            .scrollDismissesKeyboard(.interactively)
        }
        .background(Color(.systemGroupedBackground))
    }

    private var matches: [ShareDestination] {
        ShareDestination.matching(model.destinations, query: query)
    }

    private func select(_ row: ShareDestination) {
        model.choose(row)
        searching = false
    }

    @ViewBuilder private func section(_ heading: String, _ rows: [ShareDestination]) -> some View {
        if !rows.isEmpty {
            Section {
                ForEach(rows) { row in
                    let selected = model.selection?.id == row.id
                    Button { select(row) } label: {
                        HStack(spacing: 12) {
                            BotFace(bot: row.bot, picture: model.face(row.bot))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title).font(.body.weight(.medium))
                                HStack(spacing: 4) {
                                    Text(row.owner)
                                    if !row.bot.canReceive {
                                        Text("· " + ShareSheetState.noChat)
                                    } else if let active = row.bot.lastActive, active > 0 {
                                        Text("·")
                                        Text(min(Date(timeIntervalSince1970: active), .now), format: .relative(presentation: .numeric, unitsStyle: .abbreviated))
                                    }
                                }
                                .font(.footnote).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 4)
                            Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                                .font(.title3)
                                .foregroundStyle(selected ? Color.accentColor : Color(.tertiaryLabel))
                                .accessibilityHidden(true)
                        }
                        .padding(.vertical, 8)
                        .frame(minHeight: 56)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .listRowInsets(EdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14))
                    .listRowBackground(selected ? Color.accentColor.opacity(0.10) : Color(.secondarySystemGroupedBackground))
                    .disabled(!row.bot.canReceive)
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier(row.main ? "share.bot." + row.bot.profile : "share.chat." + row.id)
                }
            } header: {
                if heading == "Pinned" { Label(heading, systemImage: "pin.fill") }
                else { Text(heading) }
            }
        }
    }
}

struct ShareSendPanel: View {
    @Bindable var model: ShareModel
    let wide: Bool
    let review: () -> Void
    @FocusState private var typing: Bool

    var body: some View {
        VStack(spacing: 10) {
            if let failure = model.failure {
                Label(failure.message, systemImage: "exclamationmark.triangle.fill")
                    .font(.footnote).foregroundStyle(.red)
                    .accessibilityIdentifier("share.failure")
            }
            if model.phase == .loading {
                HStack { ProgressView(); Text(ShareSheetState.preparing) }
                    .accessibilityIdentifier("share.preparing")
            } else if !model.items.isEmpty || !model.unreadable.isEmpty || ShareSheetState.overCap(model.skipped) != nil {
                Button { typing = false; review() } label: {
                    HStack(spacing: 12) {
                        if let item = model.items.first {
                            ShareFileThumbnail(item: item, limit: model.limit, size: wide ? 80 : 46)
                        }
                        VStack(alignment: .leading, spacing: 3) {
                            if let first = model.items.first {
                                Text(summary(first)).lineLimit(2).truncationMode(.middle)
                                    .font(.subheadline.weight(.medium))
                            }
                            if let large = model.oversized.first {
                                Text(ShareSheetState.oversized(large.name, limit: model.limit))
                                    .foregroundStyle(.red)
                            } else if !model.unreadable.isEmpty {
                                Text("Some items couldn’t be read. Tap to review.").foregroundStyle(.orange)
                            } else if let cap = ShareSheetState.overCap(model.skipped) {
                                Text(cap).foregroundStyle(.secondary)
                            } else if let first = model.items.first {
                                if model.items.contains(where: { $0.kind == .image }) {
                                    Text(ShareSheetState.photoPrivacy).foregroundStyle(.secondary)
                                } else if first.file != nil && model.items.count == 1 {
                                    Text(ByteCountFormatter.string(fromByteCount: Int64(first.bytes), countStyle: .file))
                                        .foregroundStyle(.secondary)
                                }
                            }
                        }
                        .font(.footnote)
                        Spacer(minLength: 4)
                        Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    }
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Review shared items")
                .accessibilityIdentifier("share.review")
            }
            TextField(ShareSheetState.messagePlaceholder(imagesOnly: !model.items.isEmpty && model.items.allSatisfy { $0.kind == .image }),
                      text: $model.message, axis: .vertical)
                .lineLimit(wide ? 4...8 : 1...3)
                .focused($typing)
                .padding(.horizontal, 12).padding(.vertical, 10)
                .frame(minHeight: 44, alignment: .leading)
                .background(Color(.tertiarySystemFill), in: RoundedRectangle(cornerRadius: 14))
                .accessibilityIdentifier("share.message")
            if wide {
                if let row = model.selection {
                    HStack {
                        BotFace(bot: row.bot, picture: model.face(row.bot))
                        VStack(alignment: .leading) {
                            Text(row.title).font(.headline)
                            Text(row.owner).font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                    }
                }
                Spacer(minLength: 0)
            }
            let retry = model.failure?.retryable == true
            Button { typing = false; model.send() } label: {
                HStack {
                    if model.selection != nil { Image(systemName: retry ? "arrow.clockwise" : "arrow.up") }
                    Text(model.selection.map { (retry ? "Try again · " : "Send to ") + $0.label } ?? "Select a chat to send")
                        .font(.body.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, minHeight: 36)
            }
            .buttonStyle(.borderedProminent)
            .buttonBorderShape(.capsule)
            .disabled(!model.canSend)
            .accessibilityIdentifier(retry ? "share.try-again" : "share.send")
        }
        .padding(16)
    }

    private func summary(_ item: SharedItem) -> String {
        if model.items.count > 1 { return "\(model.items.count) items" }
        switch item.kind {
        case .link(let url): return url.host() ?? url.absoluteString
        case .text(let text): return String(text.prefix(120))
        case .file, .image: return item.name
        }
    }
}

/// Generate a small preview of the extension's staged file, never an oversized original.
struct ShareFileThumbnail: View {
    let item: SharedItem
    let limit: Int
    let size: CGFloat
    @State private var thumbnail: UIImage?
    @Environment(\.displayScale) private var scale

    var body: some View {
        Group {
            if let image = item.thumbnail {
                Image(decorative: image, scale: 1).resizable().scaledToFit()
            } else if let thumbnail {
                Image(uiImage: thumbnail).resizable().scaledToFit()
            } else {
                Image(systemName: item.file == nil ? "text.quote" : "doc").font(.title2).foregroundStyle(.secondary)
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
        .task(id: item.id) {
            thumbnail = nil
            guard item.kind == .file, let url = item.file, item.bytes <= limit else { return }
            let request = QLThumbnailGenerator.Request(fileAt: url, size: CGSize(width: size, height: size),
                                                       scale: scale, representationTypes: .thumbnail)
            let result = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
            if !Task.isCancelled { thumbnail = result?.uiImage }
        }
    }
}
