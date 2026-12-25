import AppKit
import QuickLookThumbnailing
import SwiftUI
import UniformTypeIdentifiers

/// One place the open app offered. Its id works once and names nothing.
struct ShareOption: Decodable, Identifiable, Equatable {
    enum Section: String, Decodable, CaseIterable {
        case pinned, recent, new
        var title: String {
            switch self {
            case .pinned: return String(localized: "Pinned")
            case .recent: return String(localized: "Recent chats")
            case .new: return String(localized: "New chat")
            }
        }
    }
    let id: String
    /// The whole destination, as Send says it.
    let label: String
    let title: String
    let owner: String
    let handle: String
    let section: Section
    /// When it was last active, in milliseconds.
    var last: Double?
    var face: String?

    static func matching(_ rows: [ShareOption], query: String) -> [ShareOption] {
        let words = query.split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return rows }
        return rows.filter { row in
            let text = row.owner + " · " + row.title + " @" + row.handle
            return words.allSatisfy { text.localizedStandardContains(String($0)) }
        }
    }
}

struct ShareDirectory: Decodable {
    let choices: [ShareOption]
    let faces: [String: Data]
    static let limit = 2_000_000
}

struct ShareChatList: View {
    @ObservedObject var model: ShareSelection
    @FocusState private var searching: Bool

    var body: some View {
        let rows = ShareOption.matching(model.choices, query: model.query)
        VStack(spacing: 0) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                TextField("Search chats and Bots", text: $model.query)
                    .textFieldStyle(.plain)
                    .focused($searching)
                    .onSubmit {
                        guard !model.query.isEmpty, let first = rows.first else { return }
                        model.choice = first.id
                        model.query = ""
                    }
                if !model.query.isEmpty {
                    Button { model.query = ""; searching = true } label: {
                        Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                    }.buttonStyle(.plain).accessibilityLabel("Clear search")
                }
            }
            .padding(.horizontal, 10).frame(height: 30)
            .background(.quaternary, in: Capsule())
            .padding(12)
            if rows.isEmpty {
                Text("No matching chats. Try another title or Bot name.")
                    .foregroundStyle(.secondary).multilineTextAlignment(.center)
                    .padding().frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                // A list selects with the arrow keys as well.
                List(selection: Binding(get: { model.choice.isEmpty ? nil : model.choice }, set: { model.choice = $0 ?? "" })) {
                    if model.query.trimmingCharacters(in: .whitespaces).isEmpty {
                        ForEach(ShareOption.Section.allCases, id: \.self) { section in
                            let items = rows.filter { $0.section == section }
                            if !items.isEmpty { Section(section.title) { ForEach(items, content: row) } }
                        }
                    } else {
                        Section("Results") { ForEach(rows, content: row) }
                    }
                }.listStyle(.inset)
            }
        }
        .disabled(model.sending || model.unconfirmed)
        .onAppear { searching = true }
    }

    private func row(_ option: ShareOption) -> some View {
        HStack(spacing: 10) {
            ShareFace(picture: option.face.flatMap { model.picture($0) }, name: option.owner)
            VStack(alignment: .leading, spacing: 1) {
                Text(option.title).lineLimit(1).truncationMode(.middle)
                HStack(spacing: 4) {
                    Text(option.owner).lineLimit(1)
                    if option.section != .new, let last = option.last, last > 0 {
                        Text(verbatim: "·")
                        Text(min(Date(timeIntervalSince1970: last / 1000), .now), format: .relative(presentation: .numeric, unitsStyle: .abbreviated))
                    }
                }.font(.caption).foregroundStyle(.secondary)
            }
            Spacer(minLength: 0)
        }
        .padding(.vertical, 3)
        .accessibilityElement(children: .combine)
        .tag(option.id)
    }
}

/// The Bot's own face, or its first letter when the app had none to give.
private struct ShareFace: View {
    let picture: NSImage?
    let name: String
    var body: some View {
        Group {
            if let picture {
                Image(nsImage: picture).resizable().scaledToFit()
            } else {
                Circle().fill(.tertiary).overlay(Text(name.prefix(1)).font(.headline))
            }
        }.frame(width: 30, height: 30).accessibilityHidden(true)
    }
}

/// Everything the share brings: its links, and its files with the system's own small pictures.
struct SharedItems: View {
    @ObservedObject var model: ShareSelection

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            List {
                ForEach(ShareSelection.links(model.message), id: \.self) { link in
                    HStack(spacing: 10) {
                        Image(systemName: "link").foregroundStyle(.tint).frame(width: 36, height: 36).accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(link.host ?? link.absoluteString).lineLimit(1)
                            Text(link.absoluteString).font(.caption).foregroundStyle(.secondary).lineLimit(1).truncationMode(.middle)
                        }
                    }.accessibilityElement(children: .combine)
                }
                ForEach(model.files) { file in
                    HStack(spacing: 10) {
                        ShareThumbnail(file: file)
                        VStack(alignment: .leading, spacing: 1) {
                            Text(file.name).lineLimit(1).truncationMode(.middle)
                            Text(ByteCountFormatter.string(fromByteCount: Int64(file.bytes), countStyle: .file))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer(minLength: 0)
                        Button { model.files.removeAll { $0.id == file.id } } label: {
                            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                        }.buttonStyle(.borderless).accessibilityLabel("Remove \(file.name)")
                    }
                }
            }.listStyle(.bordered).frame(minHeight: 60, maxHeight: 150)
            if model.hasPictures {
                Label("Sent without location or camera details", systemImage: "location.slash")
                    .font(.caption).foregroundStyle(.secondary)
            }
        }.disabled(model.sending)
    }
}

/// Drawn from the sheet's own copy, never the original.
private struct ShareThumbnail: View {
    let file: SharePayload
    @State private var picture: NSImage?
    @Environment(\.displayScale) private var scale
    var body: some View {
        Group {
            if let picture { Image(nsImage: picture).resizable().scaledToFit() }
            else { Image(systemName: file.isPicture ? "photo" : "doc").foregroundStyle(.secondary) }
        }
        .frame(width: 36, height: 36).accessibilityHidden(true)
        .task(id: file.id) {
            let request = QLThumbnailGenerator.Request(
                fileAt: file.file, size: CGSize(width: 36, height: 36), scale: scale, representationTypes: .thumbnail)
            let made = try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: request)
            if !Task.isCancelled { picture = made?.nsImage }
        }
    }
}

extension SharePayload {
    var isPicture: Bool { UTType(filenameExtension: (name as NSString).pathExtension)?.conforms(to: .image) == true }
}

extension ShareSelection {
    var hasPictures: Bool { files.contains(where: \.isPicture) }
    func picture(_ key: String) -> NSImage? {
        if let known = pictures[key] { return known }
        guard let data = faces[key], let image = NSImage(data: data) else { return nil }
        pictures[key] = image
        return image
    }
    static func links(_ message: String) -> [URL] {
        guard message.contains("://"), let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return [] }
        var found: [URL] = []
        for match in detector.matches(in: message, range: NSRange(message.startIndex..., in: message)) {
            guard let url = match.url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil,
                  !found.contains(url) else { continue }
            found.append(url)
            if found.count == 3 { break }
        }
        return found
    }
}
