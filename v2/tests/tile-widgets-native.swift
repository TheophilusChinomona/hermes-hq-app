import Foundation
import WidgetKit

@main struct WidgetTest {
  static func main() throws {
    let store = WidgetStore(folder: URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true))
    let (one, off, two) = (CommandLine.arguments[2], CommandLine.arguments[3], CommandLine.arguments[4])
    let small = CGSize(width: 170, height: 170)
    func entry(_ tile: String?, _ family: WidgetFamily = .systemSmall, note: Bool = false, store other: WidgetStore? = nil) -> TileWidgetEntry {
      TileWidgetProvider.entry(tile, family, small, note: note, store: other ?? store)
    }
    // No choice follows the first tile of Main.
    guard case .picture(let light, let dark, let name) = entry(nil).content, light != nil, dark != nil, light != dark, name == "Tile one"
    else { preconditionFailure("Missing picture") }
    let parts = one.split(separator: ".")
    precondition(entry(nil).link?.absoluteString == "hermes://widget/tile?id=\(parts[1])&account=\(parts[0])")
    guard case .picture = entry(one, .systemExtraLarge).content else { preconditionFailure("No nearest size") }
    guard case .notDrawn(_, "Show its preview in Tiles") = entry(off).content else { preconditionFailure("Drew a hidden preview") }
    guard store.index?.standard == one else { preconditionFailure("No default") }
    guard case .notDrawn(_, "Otto · Drawn when you open HQ") = entry(two).content else { preconditionFailure("Two") }
    guard case .removed = entry("0000000000000000.0000000000000000").content else { preconditionFailure("Removed") }
    guard case .signedOut = entry(nil, store: WidgetStore(folder: store.folder.appendingPathComponent("none"))).content else { preconditionFailure("Signed out") }
    _ = entry(two, .systemLarge, note: true)
    let want = TileWant(tile: two, family: "large", width: 364, height: 382, at: Date().timeIntervalSince1970)
    precondition(store.note(want) && !store.note(want))
    precondition(!store.note(TileWant(tile: "../../x", family: "large", width: 1, height: 1, at: 1)))
    precondition(!store.note(TileWant(tile: nil, family: "../x", width: 1, height: 1, at: 1)))
    precondition(WidgetStore.fills(CGSize(width: 340, height: 340), in: small) && !WidgetStore.fills(CGSize(width: 728, height: 340), in: small))
    // The app's clock in this fixture is fixed, so leave a note of that time.
    precondition(store.note(TileWant(tile: two, family: "large", width: 364, height: 382, at: 1_800_000_000)))
    print("Verified the Tile widget")
  }
}
