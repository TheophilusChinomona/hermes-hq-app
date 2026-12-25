// Draws the wallpapers that come with the iPhone app for the Mac app, from the same source.
//   work=$(mktemp -d); art=../Packages/WallpaperArt/Sources/WallpaperArt
//   xcrun swiftc -O -wmo -parse-as-library -emit-module -emit-library -static -module-name WallpaperArt \
//     $(find $art -name '*.swift') -o $work/libWallpaperArt.a -emit-module-path $work/WallpaperArt.swiftmodule
//   xcrun swiftc -O -parse-as-library -I $work -L $work -lWallpaperArt ../App/Theme/BackdropPresets.swift \
//     scripts/export-wallpapers.swift -o $work/export
//   $work/export assets/wallpapers
// Solids, Theme Tint, Theme Glow and Custom are drawn by the app itself (src/shared/backdrops.ts).
import CoreGraphics
import CoreImage
import Foundation
import ImageIO

@main
struct ExportWallpapers {
  static let size = (width: 2048, height: 1280)

  /// Drawn smaller: a tile in Settings, and the copy that Blur shows, softened as the iPhone softens it.
  static func resized(_ image: CGImage, width: Int, blur: Double = 0) throws -> CGImage {
    let scale = Double(width) / Double(image.width)
    let height = Int((Double(image.height) * scale).rounded())
    let small = CIImage(cgImage: image).transformed(by: .init(scaleX: scale, y: scale))
    let soft = blur > 0 ? small.clampedToExtent().applyingGaussianBlur(sigma: blur) : small
    guard let made = CIContext().createCGImage(soft, from: CGRect(x: 0, y: 0, width: width, height: height))
    else { throw CocoaError(.fileWriteUnknown) }
    return made
  }

  static func write(_ image: CGImage, to url: URL, quality: Double) throws {
    guard let file = CGImageDestinationCreateWithURL(url as CFURL, "public.avif" as CFString, 1, nil)
    else { throw CocoaError(.fileWriteUnknown) }
    CGImageDestinationAddImage(file, image, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
    guard CGImageDestinationFinalize(file) else { throw CocoaError(.fileWriteUnknown) }
  }

  static func main() async throws {
    let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    for name in ["", "tiles", "soft"] {
      try FileManager.default.createDirectory(at: folder.appendingPathComponent(name), withIntermediateDirectories: true)
    }
    let only = Set(CommandLine.arguments.dropFirst(2))
    let presets = BackdropPreset.allCases.filter { !$0.isSolid && !$0.usesAccent && (only.isEmpty || only.contains($0.rawValue)) }
    try await withThrowingTaskGroup(of: Void.self) { group in
      var waiting = presets.flatMap { [($0, false), ($0, true)] }[...]
      func next() {
        guard let (preset, dark) = waiting.popFirst() else { return }
        group.addTask {
          guard let image = preset.render(width: size.width, height: size.height, dark: dark, accent: .init(hex: 0x3A73E8))
          else { throw CocoaError(.fileWriteUnknown) }
          let name = preset.rawValue + (dark ? "-dark" : "-light") + ".avif"
          try write(image, to: folder.appendingPathComponent(name), quality: 0.55)
          try write(resized(image, width: 320), to: folder.appendingPathComponent("tiles/" + name), quality: 0.5)
          try write(resized(image, width: 720, blur: 18), to: folder.appendingPathComponent("soft/" + name), quality: 0.5)
          print(preset.rawValue, dark ? "dark" : "light")
        }
      }
      for _ in 0..<4 { next() }
      while try await group.next() != nil { next() }
    }
  }
}
