import Darwin
import Foundation

/// The tiles a widget can show, as the app last saw them. Written by the app (electron/tileWidgets.ts), read here.
struct TileIndex: Codable, Equatable {
    enum State: String, Codable { case live, signedOut }
    struct Tile: Codable, Equatable, Identifiable {
        /// "<account>.<tile>", both hashes, so no path or address is in a widget's settings.
        var id: String
        var name: String
        var bot: String
        /// Its Dashboard page, with the gateway's name when tiles come from several.
        var pageName: String
        var main: Bool
        /// Its preview is off in HQ, so nothing is drawn.
        var off: Bool?
    }
    var version: Int
    var state: State
    var tiles: [Tile]
    /// What a widget with no tile chosen shows. HQ picks it, so it is the one it draws.
    var standard: String?

    var first: Tile? { tiles.first { $0.id == standard } ?? tiles.first }
    func tile(_ id: String?) -> Tile? {
        guard let id else { return first }
        return tiles.first { $0.id == id }
    }
}

/// What a placed widget is, so the app knows what to draw.
struct TileWant: Codable, Equatable {
    var tile: String?
    var family: String
    var width: Double
    var height: Double
    /// Seconds since 1970.
    var at: Double
}

/// One folder beside the app's own, open to this app and its widget only by the widget's entitlement.
struct WidgetStore {
    static let families = ["small", "medium", "large", "extraLarge"]
    let folder: URL

    static var shared: WidgetStore? {
        // The sandbox's home is a container. The folder is in the person's own Library.
        guard let id = Bundle.main.bundleIdentifier, id.hasSuffix(".widgets"),
              let home = getpwuid(getuid())?.pointee.pw_dir else { return nil }
        return WidgetStore(folder: URL(fileURLWithPath: String(cString: home), isDirectory: true)
            .appendingPathComponent("Library/Application Support/" + id, isDirectory: true))
    }

    static func valid(_ id: String) -> Bool {
        id.range(of: #"\A[0-9a-f]{16}\.[0-9a-f]{16}\z"#, options: .regularExpression) != nil
    }
    func read(_ name: String, limit: Int) -> Data? {
        guard let file = try? FileHandle(forReadingFrom: folder.appendingPathComponent(name)) else { return nil }
        defer { try? file.close() }
        guard let data = try? file.read(upToCount: limit + 1), data.count <= limit else { return nil }
        return data
    }

    var index: TileIndex? {
        guard let data = read("index.json", limit: 1_000_000), let index = try? JSONDecoder().decode(TileIndex.self, from: data),
              index.version == 1 else { return nil }
        return index
    }

    static func picture(_ tile: String, _ family: String, dark: Bool) -> String {
        tile + "." + family + (dark ? ".d" : ".l") + ".jpg"
    }
    /// This widget's own size in its look, else the other look, else the nearest size, until the app draws this one.
    func best(_ tile: String, _ family: String, dark: Bool) -> Data? {
        guard Self.valid(tile) else { return nil }
        let others = ["large", "medium", "extraLarge", "small"].filter { $0 != family }
        let order = [(family, dark), (family, !dark)] + [dark, !dark].flatMap { look in others.map { ($0, look) } }
        for (size, look) in order {
            if let data = read("pictures/" + Self.picture(tile, size, dark: look), limit: 2_000_000) { return data }
        }
        return nil
    }

    /// Written only when it says something new, or is an hour old.
    @discardableResult
    func note(_ want: TileWant) -> Bool {
        guard Self.families.contains(want.family), want.tile.map(Self.valid) ?? true else { return false }
        let name = "wants/" + want.family + "." + (want.tile ?? "default") + ".json"
        if let data = read(name, limit: 4096), let kept = try? JSONDecoder().decode(TileWant.self, from: data),
           kept.width == want.width, kept.height == want.height, abs(want.at - kept.at) < 3600 { return false }
        guard let data = try? JSONEncoder().encode(want) else { return false }
        return (try? data.write(to: folder.appendingPathComponent(name), options: .atomic)) != nil
    }

    /// The same links as the iPhone's widgets.
    static func link(tile id: String) -> URL? {
        let parts = id.split(separator: ".")
        guard valid(id), parts.count == 2 else { return nil }
        return URL(string: "hermes://widget/tile?id=\(parts[1])&account=\(parts[0])")
    }

    /// Whether a picture fills the widget edge to edge. Another shape is fitted whole.
    static func fills(_ picture: CGSize, in frame: CGSize) -> Bool {
        guard picture.width > 0, picture.height > 0, frame.width > 0, frame.height > 0 else { return false }
        let ratio = (picture.width / picture.height) / (frame.width / frame.height)
        return ratio <= 1 / 0.88 && ratio >= 0.88
    }
}
