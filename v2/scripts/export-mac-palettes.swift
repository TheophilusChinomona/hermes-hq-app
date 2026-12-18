// One-time import from the v1 Mac theme resolver at 83273eb8. To regenerate,
// swiftc -parse-as-library scripts/export-mac-palettes.swift "$HQ_V1"/HermesKit/Theme/*.swift -o /tmp/hq-palettes
// /tmp/hq-palettes > src/shared/macPalettes.json
import Foundation

@main
struct ExportMacPalettes {
  static func colors(_ value: ThemeTokens) -> [String: String] {
    func hex(_ color: RGBA) -> String { color.over(value.page).hexString.lowercased() }
    return [
      "page": hex(value.page), "text": hex(value.label), "muted": hex(value.label2),
      "accent": hex(value.tint), "bubble": hex(value.botBubble), "outgoing": hex(value.meBubble),
      "outgoingText": hex(value.meText), "surface": hex(value.groupedCard),
      "sidebar": hex(value.sidebar),
      "pop": hex(value.elevated), "code": hex(value.codeFill), "codeText": hex(value.codeText),
      "positive": hex(value.green), "danger": hex(value.red),
    ]
  }

  static func main() throws {
    var rows: [[String: Any]] = []
    for side in ThemeSide.allCases {
      for skin in SkinCatalog.list(for: side) {
        var item: [String: Any] = [
          "id": skin.id, "label": skin.label, "engine": side.rawValue,
          "primary": skin.id == SkinCatalog.defaultID(for: side),
        ]
        for desktop in [false, true] {
          var state = ThemeState()
          state.skinID = skin.id
          state.side = side
          state.desktopLook = desktop
          let resolved = ThemeResolver.resolve(state)
          item[desktop ? "desktop" : "native"] = [
            "light": colors(resolved.light), "dark": colors(resolved.dark),
          ]
        }
        rows.append(item)
      }
    }
    let json = try JSONSerialization.data(
      withJSONObject: rows, options: [.sortedKeys, .prettyPrinted, .withoutEscapingSlashes])
    print(String(decoding: json, as: UTF8.self))
  }
}

// The native target supplies these two platform-specific strings to the catalog.
enum DeviceWord {
  static let isMac = true
  static let settingsApp = "System Settings"
}
