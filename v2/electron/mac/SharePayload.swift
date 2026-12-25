import AVFoundation
import Darwin
import Foundation
import ImageIO
import UniformTypeIdentifiers

/// Data carried from a system picker. Never grant the renderer or a remote
/// gateway access to a provider's URL or its security-scoped bookmark.
enum ShareProblem: LocalizedError {
    case unreadable, limit, type, message, transport
    var errorDescription: String? {
        switch self {
        case .unreadable: return String(localized: "Some items couldn’t be read. Try sharing them separately.")
        case .limit: return String(localized: "Choose up to 10 files of 100 MB each.")
        case .type: return String(localized: "The photo or movie couldn’t be prepared without its location.")
        case .message: return String(localized: "Enter a shorter message or share fewer items.")
        case .transport: return String(localized: "Couldn’t confirm receipt. Check the app before trying again.")
        }
    }
}

struct SharePayload: Identifiable, Sendable {
    let id = UUID()
    let name: String
    let file: URL
    private let snapshot: Snapshot
    var bytes: Int { snapshot.bytes }
    static let maxBytes = 100 * 1024 * 1024

    private init(name: String, file: URL) throws {
        self.name = name
        self.file = file
        snapshot = try Snapshot(file)
    }

    static func newFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory
            .appendingPathComponent("HQBot-Share-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        return folder
    }

    // A provider can replace an item without changing its length. Compare the
    // selected file, the open descriptor and the path again after streaming.
    private struct Snapshot: Equatable, Sendable {
        let device: dev_t
        let inode: ino_t
        let bytes: Int
        let modified, modifiedNanos, changed, changedNanos: Int

        init(_ url: URL, descriptor: Int32? = nil) throws {
            guard url.isFileURL, !url.path.utf8.contains(0) else { throw ShareProblem.unreadable }
            var info = stat()
            let result = descriptor.map { fstat($0, &info) } ?? lstat(url.path, &info)
            guard result == 0, info.st_mode & S_IFMT == S_IFREG else { throw ShareProblem.unreadable }
            guard info.st_size > 0, info.st_size <= maxBytes else { throw ShareProblem.limit }
            device = info.st_dev
            inode = info.st_ino
            bytes = Int(info.st_size)
            modified = info.st_mtimespec.tv_sec
            modifiedNanos = info.st_mtimespec.tv_nsec
            changed = info.st_ctimespec.tv_sec
            changedNanos = info.st_ctimespec.tv_nsec
        }
    }

    private func stream(to output: FileHandle) throws {
        try Task.checkCancellation()
        let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw ShareProblem.unreadable }
        let input = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? input.close() }
        guard try Snapshot(file, descriptor: fd) == snapshot else { throw ShareProblem.unreadable }
        var left = bytes
        while left > 0 {
            try Task.checkCancellation()
            guard let part = try input.read(upToCount: min(left, 1024 * 1024)), !part.isEmpty else {
                throw ShareProblem.unreadable
            }
            try output.write(contentsOf: part)
            left -= part.count
        }
        guard try Snapshot(file, descriptor: fd) == snapshot, try Snapshot(file) == snapshot else {
            throw ShareProblem.unreadable
        }
    }

    private static func writeNew(_ url: URL, body: (FileHandle) throws -> Void) throws {
        try Task.checkCancellation()
        let fd = open(url.path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw ShareProblem.unreadable }
        let output = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        do {
            try body(output)
            try Task.checkCancellation()
            try output.close()
        } catch {
            try? output.close()
            try? FileManager.default.removeItem(at: url)
            throw error
        }
    }

    static func named(_ proposed: String?, type: UTType) -> String {
        let base = ((proposed ?? "") as NSString).lastPathComponent
        let permitted = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))
        var value = base.components(separatedBy: permitted).joined(separator: "-")
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        let ext = (value as NSString).pathExtension
        if !ext.isEmpty { value = (value as NSString).deletingPathExtension }
        while value.utf8.count > 140 || value.utf16.count > 96 { value.removeLast() }
        if value.isEmpty { value = String(localized: "Shared file") }
        let suffix = type == .jpeg ? "jpg" : ext.isEmpty ? (type.preferredFilenameExtension ?? "") : ext
        if !suffix.isEmpty && suffix.utf8.count <= 16 { value += "." + suffix }
        return value
    }

    static func copy(_ url: URL, to folder: URL, proposed: String?, type: UTType) throws -> SharePayload {
        let host = url.host ?? ""
        guard url.isFileURL, host.isEmpty || host.lowercased() == "localhost" else { throw ShareProblem.unreadable }
        let accessed = url.startAccessingSecurityScopedResource()
        defer { if accessed { url.stopAccessingSecurityScopedResource() } }
        let source = try SharePayload(name: named(proposed ?? url.lastPathComponent, type: type), file: url)
        let target = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(type.preferredFilenameExtension ?? "data")
        try writeNew(target) { try source.stream(to: $0) }
        return try SharePayload(name: source.name, file: target)
    }

    static func stage(_ data: Data, to folder: URL, proposed: String?, type: UTType) throws -> SharePayload {
        guard !data.isEmpty, data.count <= maxBytes else { throw ShareProblem.limit }
        let url = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(type.preferredFilenameExtension ?? "data")
        try writeNew(url) { try $0.write(contentsOf: data) }
        return try SharePayload(name: named(proposed, type: type), file: url)
    }

    private static func sniffImage(_ url: URL) -> Bool {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let identifier = CGImageSourceGetType(source) as String?,
              let detected = UTType(identifier),
              detected.conforms(to: .image),
              CGImageSourceGetCount(source) > 0
        else { return false }
        return true
    }

    private static func sniffMovieExtension(_ url: URL) -> String? {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { Darwin.close(fd) }
        var bytes = [UInt8](repeating: 0, count: 16)
        let count = read(fd, &bytes, bytes.count)
        guard count >= 12 else { return nil }
        let box = String(bytes: bytes[4..<8], encoding: .ascii)
        if box == "ftyp" {
            let brand = String(bytes: bytes[8..<12], encoding: .ascii)
            return brand == "qt  " ? "mov" : "mp4"
        }
        if box == "moov" || box == "mdat" || box == "wide" || box == "free" || box == "skip" {
            return "mov"
        }
        if bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46 &&
           bytes[8] == 0x41 && bytes[9] == 0x56 && bytes[10] == 0x49 && bytes[11] == 0x20 {
            return "avi"
        }
        if bytes[0] == 0x1A && bytes[1] == 0x45 && bytes[2] == 0xDF && bytes[3] == 0xA3 {
            return "webm"
        }
        return nil
    }

    func prepared(as type: UTType) async throws -> SharePayload {
        try Task.checkCancellation()
        guard try Snapshot(file) == snapshot else { throw ShareProblem.unreadable }
        let folder = file.deletingLastPathComponent()
        let namedType = UTType(filenameExtension: (name as NSString).pathExtension)
        if type.conforms(to: .image) || namedType?.conforms(to: .image) == true || Self.sniffImage(file) {
            let data = try Self.picture(file)
            guard try Snapshot(file) == snapshot else { throw ShareProblem.unreadable }
            return try Self.stage(data, to: folder, proposed: name, type: .jpeg)
        }
        let declaredMovie = type.conforms(to: .movie) || namedType?.conforms(to: .movie) == true
        let fileExt = file.pathExtension.lowercased()
        let fileType = UTType(filenameExtension: fileExt)
        var probeLink: URL?
        defer {
            if let probeLink { try? FileManager.default.removeItem(at: probeLink) }
        }
        let mediaURL: URL
        let hintedExt: String?
        if fileType?.conforms(to: .movie) == true {
            mediaURL = file
            hintedExt = fileExt
        } else if let magicExt = Self.sniffMovieExtension(file) {
            let link = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(magicExt)
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
            probeLink = link
            mediaURL = link
            hintedExt = magicExt
        } else if declaredMovie {
            let ext = (name as NSString).pathExtension.lowercased()
            let fallbackExt = ext == "mp4" || ext == "m4v" || ext == "mov" ? ext : "mov"
            let link = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(fallbackExt)
            try FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
            probeLink = link
            mediaURL = link
            hintedExt = fallbackExt
        } else {
            mediaURL = file
            hintedExt = nil
        }
        let asset = AVURLAsset(url: mediaURL)
        let isMovie: Bool
        if declaredMovie {
            isMovie = true
        } else {
            let tracks = try? await asset.loadTracks(withMediaType: .video)
            try Task.checkCancellation()
            isMovie = tracks?.isEmpty == false
        }
        if isMovie {
            let ext = (name as NSString).pathExtension.lowercased()
            let resolvedExt = ext == "mp4" || ext == "m4v" ? ext : (hintedExt == "mp4" ? "mp4" : "mov")
            let output: AVFileType = resolvedExt == "mp4" ? .mp4 : resolvedExt == "m4v" ? .m4v : .mov
            let suffix = output == .mov ? "mov" : resolvedExt
            let url = folder.appendingPathComponent(UUID().uuidString).appendingPathExtension(suffix)
            guard let exporter = AVAssetExportSession(asset: asset, presetName: AVAssetExportPresetPassthrough) else {
                throw ShareProblem.type
            }
            exporter.metadataItemFilter = .forSharing()
            exporter.metadata = []
            do {
                if #available(macOS 15, *) { try await exporter.export(to: url, as: output) }
                else { try await Self.exportLegacy(exporter, url: url, type: output) }
            } catch {
                try Task.checkCancellation()
                throw ShareProblem.type
            }
            try Task.checkCancellation()
            guard try Snapshot(file) == snapshot else { throw ShareProblem.unreadable }
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
            let stem = (name as NSString).deletingPathExtension
            let cleanName = (stem.isEmpty ? String(localized: "Shared file") : stem) + "." + suffix
            return try SharePayload(name: cleanName, file: url)
        }
        return self
    }

    @available(macOS, introduced: 10.15, deprecated: 15.0)
    private static func exportLegacy(_ exporter: AVAssetExportSession, url: URL, type: AVFileType) async throws {
        exporter.outputURL = url
        exporter.outputFileType = type
        await exporter.export()
        guard exporter.status == .completed else { throw ShareProblem.type }
    }

    /// Decode directly to an oriented thumbnail. A new RGB bitmap strips
    /// source metadata and supplies a white background for transparent images.
    static func picture(_ url: URL) throws -> Data {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 3072, kCGImageSourceShouldCache: false
        ]
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
              let ctx = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
        else { throw ShareProblem.type }
        let rect = CGRect(x: 0, y: 0, width: image.width, height: image.height)
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(rect)
        ctx.draw(image, in: rect)
        let result = NSMutableData()
        guard let flattened = ctx.makeImage(),
              let target = CGImageDestinationCreateWithData(result, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw ShareProblem.type }
        CGImageDestinationAddImage(target, flattened, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
        guard CGImageDestinationFinalize(target) else { throw ShareProblem.type }
        return result as Data
    }

    // Write a bounded header followed by raw bytes, in manifest order.
    // This is a document, not an archive with extractable file-system paths.
    static func write(message: String, files: [SharePayload], folder: URL, ticket: UUID, choice: String? = nil,
                      send: Bool = false) throws -> URL {
        guard files.count <= 10 else { throw ShareProblem.limit }
        guard message.utf16.count <= 262144, !message.contains("\0"),
              !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !files.isEmpty else {
            throw ShareProblem.message
        }
        let info: [[String: Any]] = files.map { ["name": $0.name, "bytes": $0.bytes] }
        var manifest: [String: Any] = ["format": "HQBotShare1", "message": message, "files": info]
        manifest["choice"] = choice
        let header = try JSONSerialization.data(withJSONObject: manifest)
        guard header.count <= 2 * 1024 * 1024 else { throw ShareProblem.message }
        let target = folder.appendingPathComponent((send ? "HQBot-Send-" : "HQBot-") + ticket.uuidString + ".hqshare")
        var length = UInt32(header.count).bigEndian
        let prefix = withUnsafeBytes(of: &length) { Data($0) }
        try writeNew(target) { output in
            try output.write(contentsOf: prefix)
            try output.write(contentsOf: header)
            for file in files { try file.stream(to: output) }
        }
        return target
    }
}
