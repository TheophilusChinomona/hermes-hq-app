import AppKit
import Foundation
import ImageIO
import UniformTypeIdentifiers

@main struct TestShare {
    static func properties(_ data:Data) -> [CFString:Any] {
        let source = CGImageSourceCreateWithData(data as CFData, nil)!
        return CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as! [CFString:Any]
    }
    static func photo() -> Data {
        let root = CGContext(data:nil,width:120,height:60,bitsPerComponent:8,bytesPerRow:0,
                             space:CGColorSpaceCreateDeviceRGB(),bitmapInfo:CGImageAlphaInfo.noneSkipLast.rawValue)!
        root.setFillColor(gray:0.4,alpha:1)
        root.fill(CGRect(x:0,y:0,width:120,height:60))
        let data = NSMutableData()
        let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)!
        let gps:[CFString:Any] = [kCGImagePropertyGPSLatitude:1.234,
                                  kCGImagePropertyGPSLongitude:0.015,
                                  kCGImagePropertyGPSLatitudeRef:"S",
                                  kCGImagePropertyGPSLongitudeRef:"W"]
        CGImageDestinationAddImage(output, root.makeImage()!,
            [kCGImagePropertyGPSDictionary:gps,kCGImagePropertyOrientation:6] as CFDictionary)
        precondition(CGImageDestinationFinalize(output))
        return data as Data
    }

    static func refuse(_ problem: ShareProblem, _ run: () throws -> Void) throws {
        do {
            try run()
            preconditionFailure("Unexpected Share success")
        } catch let error as ShareProblem {
            precondition(error == problem)
        }
    }

    static func boundaries(_ folder: URL) async throws {
        let manager = FileManager.default
        let bytes = Data("original".utf8)
        let item = try SharePayload.stage(bytes, to: folder, proposed: "Copy.txt", type: .plainText)
        let ticket = UUID()
        let doc = try SharePayload.write(message: "", files: [item], folder: folder, ticket: ticket)
        let first = try Data(contentsOf: doc)
        try refuse(.unreadable) {
            _ = try SharePayload.write(message: "Repeat", files: [item], folder: folder, ticket: ticket)
        }
        let unchanged = try Data(contentsOf: doc)
        precondition(unchanged == first)
        for url in [doc, item.file] {
            let mode = try manager.attributesOfItem(atPath: url.path)[.posixPermissions] as? Int
            precondition(mode == 0o600)
        }
        try manager.removeItem(at: doc)

        // A different inode of the same length, a changed file at the same
        // inode and a symlink all fail before any archive can be handed off.
        func stale(_ file: SharePayload) throws {
            try refuse(.unreadable) {
                _ = try SharePayload.write(message: "", files: [file], folder: folder, ticket: ticket)
            }
            precondition(!manager.fileExists(atPath: doc.path))
        }
        try Data("replaced".utf8).write(to: item.file, options: .atomic)
        try stale(item)
        let edited = try SharePayload.stage(bytes, to: folder, proposed: "Proof.txt", type: .plainText)
        let handle = try FileHandle(forWritingTo: edited.file)
        try handle.write(contentsOf: Data("modified".utf8))
        try handle.close()
        try manager.setAttributes([.modificationDate: Date(timeIntervalSince1970: 100)], ofItemAtPath: edited.file.path)
        try stale(edited)
        try manager.removeItem(at: item.file)
        try manager.createSymbolicLink(at: item.file, withDestinationURL: edited.file)
        try stale(item)
        try refuse(.unreadable) {
            _ = try SharePayload.copy(item.file, to: folder, proposed: nil, type: .data)
        }
        let large = try FileHandle(forWritingTo: edited.file)
        try large.truncate(atOffset: UInt64(SharePayload.maxBytes + 1))
        try large.close()
        try refuse(.limit) {
            _ = try SharePayload.copy(edited.file, to: folder, proposed: nil, type: .data)
        }
        try refuse(.limit) {
            _ = try SharePayload.write(message: "", files: Array(repeating: item, count: 11),
                                       folder: folder, ticket: ticket)
        }
        for text in ["", "  ", "nul\0byte", String(repeating: "x", count: 262145)] {
            try refuse(.message) {
                _ = try SharePayload.write(message: text, files: [], folder: folder, ticket: ticket)
            }
        }
        let cancelled = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            let text = NSExtensionItem()
            text.attributedContentText = NSAttributedString(string: "Cancelled")
            do {
                _ = try await ShareItems.collect([text], in: folder)
                preconditionFailure("Collected a cancelled share")
            } catch is CancellationError {}
            do {
                _ = try SharePayload.write(message: "Cancelled", files: [], folder: folder, ticket: ticket)
                preconditionFailure("Wrote a cancelled share")
            } catch is CancellationError {}
        }
        try await cancelled.value
        precondition(!manager.fileExists(atPath: doc.path))
    }

    @MainActor static func main() async throws {
        let output = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let folder = try SharePayload.newFolder()
        defer { try? FileManager.default.removeItem(at: folder) }
        try await boundaries(folder)
        let source = photo()
        precondition(properties(source)[kCGImagePropertyGPSDictionary] != nil)
        let photoURL = folder.appendingPathComponent("Study.jpeg")
        let proofURL = folder.appendingPathComponent("Proof.txt")
        try source.write(to: photoURL)
        try Data(repeating: 0x41, count: 1048600).write(to: proofURL)
        let plain = NSItemProvider(item:"Choose linen" as NSString, typeIdentifier:UTType.plainText.identifier)
        let webpage = NSItemProvider(item:NSURL(string:"https://example.test/paper")!,typeIdentifier:UTType.url.identifier)
        let photoFile = NSItemProvider(item: photoURL as NSURL, typeIdentifier: UTType.fileURL.identifier)
        let proofFile = NSItemProvider(item: proofURL as NSURL, typeIdentifier: UTType.fileURL.identifier)
        let unsupported = NSItemProvider(item: NSURL(string: "fixture://skip")!, typeIdentifier: UTType.url.identifier)
        let input = NSExtensionItem()
        input.attributedContentText=NSAttributedString(string:"Choose linen")
        input.attachments = [plain, webpage, photoFile, unsupported, proofFile]
        let read = try await ShareItems.collect([input],in:folder)
        precondition(read.words == ["Choose linen","https://example.test/paper"] && read.skipped == 1)
        precondition(read.files.map(\.name) == ["Study.jpg", "Proof.txt"])
        let selection = ShareSelection()
        selection.files = read.files
        precondition(!selection.canContinue)
        selection.loading = false
        precondition(selection.canContinue)
        selection.sending = true
        precondition(!selection.canContinue)
        selection.sending = false
        selection.unconfirmed = true
        precondition(!selection.canContinue)
        selection.unconfirmed = false
        // The exact shape the app writes for the sheet.
        let directory = try JSONDecoder().decode(ShareDirectory.self, from: Data(#"{"choices":[{"id":"one","label":"Local Hermes · Otto @otto · New Chat","title":"New Chat","owner":"Otto","handle":"otto","section":"new"},{"id":"two","label":"Local Hermes · Ivy @ivy · Café plans","title":"Café plans","owner":"Ivy","handle":"ivy","section":"pinned","last":1000,"face":"f0"}],"faces":{"f0":"AQID"}}"#.utf8))
        selection.choices = directory.choices
        selection.faces = directory.faces
        precondition(directory.faces["f0"] == Data([1, 2, 3]) && selection.picture("f0") == nil)
        precondition(ShareOption.matching(directory.choices, query: "CAFE @ivy").map(\.id) == ["two"])
        precondition(ShareOption.matching(directory.choices, query: " ").count == 2)
        precondition(ShareOption.matching(directory.choices, query: "wren").isEmpty)
        precondition(ShareSelection.links("Read https://example.com/linen, then http://example.org and mail me@example.com")
            .map(\.host) == ["example.com", "example.org"])
        precondition(selection.hasPictures && read.files[0].isPicture && !read.files[1].isPicture)
        selection.choice = "one"
        precondition(selection.destination.hasSuffix("New Chat") && selection.canContinue)
        selection.sent = selection.destination
        precondition(!selection.canContinue)
        selection.sent = ""
        let ticket = UUID()
        let direct = try SharePayload.write(message: "Send", files: [], folder: folder, ticket: ticket, choice: "one", send: true)
        precondition(direct.lastPathComponent == "HQBot-Send-" + ticket.uuidString + ".hqshare")
        selection.unavailable = true
        precondition(!selection.canContinue)
        // The providers can revoke their URLs now. Only private copies survive.
        try FileManager.default.removeItem(at: photoURL)
        try FileManager.default.removeItem(at: proofURL)
        let info = properties(try Data(contentsOf:read.files[0].file))
        precondition(info[kCGImagePropertyGPSDictionary] == nil)
        precondition(info[kCGImagePropertyPixelWidth] as? Int == 60 && info[kCGImagePropertyPixelHeight] as? Int == 120)
        let native = try SharePayload.write(message:read.words.joined(separator:"\n"),files:read.files,
                                            folder:output,ticket:UUID())
        print(native.lastPathComponent)
        if CommandLine.arguments.contains("--movie") {
            let input = output.appendingPathComponent("sample.mov")
            let raw = try SharePayload.copy(input,to:folder,proposed:"Clip.mov",type:.quickTimeMovie)
            let video = try await raw.prepared(as:.quickTimeMovie)
            try FileManager.default.copyItem(at:video.file,to:output.appendingPathComponent("shared.mov"))
        }
    }
}
