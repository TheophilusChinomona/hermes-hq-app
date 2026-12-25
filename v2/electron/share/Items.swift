import AppKit
import UniformTypeIdentifiers

/// Consume provider URLs while the system grant is valid. A text file shared
/// from Finder stays an attachment. A selected passage becomes editable text.
enum ShareItems {
    struct Content {
        var words: [String] = []
        var files: [SharePayload] = []
        var skipped = 0
        mutating func add(_ text: String?) throws {
            guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else {
                throw ShareProblem.unreadable
            }
            if words.contains(text) { return }
            guard !text.utf8.contains(0),
                  text.utf16.count + words.reduce(0, { $0 + $1.utf16.count + 2 }) <= 262144 else {
                throw ShareProblem.message
            }
            words.append(text)
        }
    }

    static func collect(_ items: [NSExtensionItem], in folder: URL) async throws -> Content {
        var result = Content()
        for item in items {
            try Task.checkCancellation()
            if let description = item.attributedContentText?.string,
               !description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { try result.add(description) }
            for provider in item.attachments ?? [] {
                try Task.checkCancellation()
                do {
                    if let type = binaryType(provider) {
                        guard result.files.count < 10 else { throw ShareProblem.limit }
                        let copy = try await attachment(provider, type, folder)
                        let ready = try await copy.prepared(as: type)
                        result.files.append(ready)
                    } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier) {
                        let link = try await readURL(provider, type: .url) { $0 }
                        guard ["http", "https"].contains(link.scheme?.lowercased() ?? ""),
                              link.host?.isEmpty == false else { throw ShareProblem.unreadable }
                        try result.add(link.absoluteString)
                    } else {
                        try result.add(await text(provider))
                    }
                } catch is CancellationError { throw CancellationError() }
                catch ShareProblem.limit { throw ShareProblem.limit }
                catch ShareProblem.message { throw ShareProblem.message }
                catch { result.skipped += 1 }
            }
        }
        try Task.checkCancellation()
        guard !result.words.isEmpty || !result.files.isEmpty else { throw ShareProblem.unreadable }
        return result
    }

    static func binaryType(_ provider: NSItemProvider) -> UTType? {
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
        if let media = types.first(where: { $0.conforms(to: .image) || $0.conforms(to: .movie) }) { return media }
        if types.contains(where: { $0.conforms(to: .fileURL) }) { return .fileURL }
        if types.contains(where: { $0.conforms(to: .url) || $0.conforms(to: .plainText) }) { return nil }
        return types.first { $0.conforms(to: .data) && !$0.conforms(to: .text) }
    }

    // A file URL may expire when the provider callback returns. Finish copying
    // under its grant before resuming the collecting task.
    private static func readURL<T: Sendable>(_ provider: NSItemProvider, type: UTType,
                                             use: @escaping @Sendable (URL) throws -> T) async throws -> T {
        try await withCheckedThrowingContinuation { next in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { raw, error in
                let url: URL?
                if let value = raw as? URL { url = value }
                else if let bytes = raw as? Data, bytes.count <= 1048576 {
                    let ns = try? NSURL.object(withItemProviderData: bytes, typeIdentifier: type.identifier)
                    url = (ns as URL?) ?? URL(dataRepresentation: bytes, relativeTo: nil)
                } else if let value = raw as? String { url = URL(string: value) }
                else { url = nil }
                guard error == nil, let url else { next.resume(throwing: ShareProblem.unreadable); return }
                next.resume(with: Result { try use(url) })
            }
        }
    }
    private static func text(_ provider: NSItemProvider) async -> String? {
        let type = provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) ? UTType.plainText : .text
        return await withCheckedContinuation { next in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { item, _ in
                if let string = item as? String { next.resume(returning: string) }
                else if let value = item as? NSAttributedString { next.resume(returning: value.string) }
                else if let value = item as? Data, value.count <= 1048576 {
                    next.resume(returning: String(data: value, encoding: .utf8))
                } else { next.resume(returning: nil) }
            }
        }
    }
    private static func attachment(_ provider: NSItemProvider, _ type: UTType, _ folder: URL) async throws -> SharePayload {
        let suggested = provider.suggestedName
        if type == .fileURL {
            return try await readURL(provider, type: type) { source in
                let kind = UTType(filenameExtension: source.pathExtension) ?? .data
                return try SharePayload.copy(source, to: folder, proposed: source.lastPathComponent, type: kind)
            }
        }
        if let file: SharePayload = try await withCheckedThrowingContinuation({ next in
            provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { next.resume(returning: nil); return }
                do {
                    let copy = try SharePayload.copy(url, to: folder, proposed: suggested ?? String(localized: "Shared file"), type: type)
                    next.resume(returning: copy)
                } catch { next.resume(throwing: error) }
            }
        }) { return file }
        guard type.conforms(to: .image) else { throw ShareProblem.unreadable }
        let data: Data = try await withCheckedThrowingContinuation { next in
            _ = provider.loadDataRepresentation(for: type) { value, _ in
                if let value { next.resume(returning: value) }
                else { next.resume(throwing: ShareProblem.unreadable) }
            }
        }
        return try SharePayload.stage(data, to: folder, proposed: suggested ?? String(localized: "Photo"), type: type)
    }
}
