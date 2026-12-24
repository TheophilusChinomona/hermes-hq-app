// Built by regenerate.py alongside the pinned BackdropPresets.swift.
import CoreGraphics
import Foundation
import ImageIO

private struct Failure: Error, CustomStringConvertible {
    let description: String
    init(_ message: String) { description = message }
}

@main
enum Export {
    static let width = 1000, height = 1800
    static let noAccent = BackdropPreset.Ink(r: 0, g: 0, b: 0)

    static func catalog() throws {
        let presets = BackdropPreset.Group.allCases.flatMap(\.presets)
        let entries = try presets.map { preset in
            var row = ["id": preset.rawValue, "title": preset.label, "group": preset.group.title]
            if preset.isSolid && !preset.usesAccent {
                for dark in [false, true] {
                    guard let ink = preset.solidBase(dark: dark, accent: noAccent) else {
                        throw Failure("Missing pigment for \(preset.rawValue)")
                    }
                    let rgb = [ink.r, ink.g, ink.b].map { Int(($0 * 255).rounded()) }
                    row[dark ? "dark" : "light"] = String(format: "#%02X%02X%02X", rgb[0], rgb[1], rgb[2])
                }
            }
            return row
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: entries))
    }

    static func render(_ id: String, _ mode: String, _ qualities: [String]) throws {
        guard let preset = BackdropPreset(rawValue: id), !preset.usesAccent, !preset.isSolid,
              ["light", "dark"].contains(mode), !qualities.isEmpty,
              let image = preset.render(width: width, height: height, dark: mode == "dark", accent: noAccent),
              image.width == width, image.height == height, image.colorSpace?.model == .rgb else {
            throw Failure("Cannot draw \(id) \(mode)")
        }

        // Each candidate is encoded directly from the same original pixels, never from another JPEG.
        for quality in qualities {
            guard let q = Int(quality), (1...100).contains(q) else { throw Failure("Invalid JPEG quality") }
            let path = URL(fileURLWithPath: "\(id)_\(mode)_\(q).jpg")
            guard let dest = CGImageDestinationCreateWithURL(path as CFURL, "public.jpeg" as CFString, 1, nil) else {
                throw Failure("Cannot open \(path.lastPathComponent)")
            }
            CGImageDestinationAddImage(dest, image, [
                kCGImageDestinationLossyCompressionQuality: Double(q) / 100.0
            ] as CFDictionary)
            guard CGImageDestinationFinalize(dest) else { throw Failure("JPEG encode failed for \(id) \(mode)") }
        }
    }

    static func verify(_ file: String) throws {
        let url = URL(fileURLWithPath: file)
        let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
              CGImageSourceGetType(src) as String? == "public.jpeg", CGImageSourceGetCount(src) == 1,
              let image = CGImageSourceCreateImageAtIndex(src, 0, options),
              CGImageSourceGetStatusAtIndex(src, 0) == .statusComplete,
              image.width == width, image.height == height, image.bitsPerComponent == 8,
              image.colorSpace?.model == .rgb else { throw Failure("Invalid JPEG \(file)") }
    }

    static func main() {
        let args = Array(CommandLine.arguments.dropFirst())
        do {
            if args == ["catalog"] {
                try catalog()
            } else if args.count >= 4, args[0] == "render" {
                try render(args[1], args[2], Array(args.dropFirst(3)))
            } else if args.count >= 2, args[0] == "verify" {
                for path in args.dropFirst() { try autoreleasepool { try verify(path) } }
            } else {
                throw Failure("Run this helper through regenerate.py")
            }
        } catch {
            FileHandle.standardError.write(Data("Backdrop export failed. \(error)\n".utf8))
            exit(1)
        }
    }
}
