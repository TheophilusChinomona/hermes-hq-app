import AppIntents
import AppKit
import SwiftUI
import WidgetKit

// One of your Tiles on the desktop or in Notification Center, as its picture edge to edge. HQ draws the pictures while
// it is open. This extension only reads them, notes what each placed widget is, and never reaches a gateway.

struct TileEntity: AppEntity {
    static let typeDisplayRepresentation = TypeDisplayRepresentation(name: "Tile")
    static let defaultQuery = TileEntityQuery()
    let id: String
    let name: String
    let bot: String
    init(_ tile: TileIndex.Tile) { id = tile.id; name = tile.name; bot = tile.bot }
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(bot)") }
}

struct TileEntityQuery: EntityQuery {
    private func tiles() -> [TileIndex.Tile] {
        guard let index = WidgetStore.shared?.index, index.state == .live else { return [] }
        return index.tiles
    }
    func entities(for identifiers: [String]) async throws -> [TileEntity] {
        let all = tiles()
        return identifiers.compactMap { id in all.first { $0.id == id }.map(TileEntity.init) }
    }
    /// By Dashboard page, in the order of Tiles.
    func suggestedEntities() async throws -> IntentItemCollection<TileEntity> {
        var sections: [(name: String, tiles: [TileEntity])] = []
        for tile in tiles() {
            if sections.last?.name == tile.pageName { sections[sections.count - 1].tiles.append(TileEntity(tile)) }
            else { sections.append((tile.pageName, [TileEntity(tile)])) }
        }
        if sections.count <= 1 { return IntentItemCollection(items: sections.first?.tiles ?? []) }
        return IntentItemCollection(sections: sections.map {
            IntentItemSection(LocalizedStringResource("\($0.name)"), items: $0.tiles)
        })
    }
    // No default: a widget left unchosen follows the first tile of Main.
}

struct TileWidgetIntent: WidgetConfigurationIntent {
    static let title: LocalizedStringResource = "Tile"
    static let description = IntentDescription("Choose the tile this widget shows. With none chosen it shows the first tile on Main.")
    @Parameter(title: "Tile") var tile: TileEntity?
}

struct TileWidgetEntry: TimelineEntry {
    enum Content {
        case picture(light: Data?, dark: Data?, name: String)
        case notDrawn(name: String, line: String)
        case signedOut, noTiles, removed, sample
    }
    let date: Date
    let content: Content
    var link: URL?
}

struct TileWidgetProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> TileWidgetEntry { TileWidgetEntry(date: .now, content: .sample) }

    func snapshot(for configuration: TileWidgetIntent, in context: Context) async -> TileWidgetEntry {
        let entry = Self.entry(configuration.tile?.id, context.family, context.displaySize, note: !context.isPreview)
        // The gallery shows a real tile once one is drawn, and never an empty state.
        if context.isPreview {
            guard case .picture = entry.content else { return TileWidgetEntry(date: .now, content: .sample) }
        }
        return entry
    }

    func timeline(for configuration: TileWidgetIntent, in context: Context) async -> Timeline<TileWidgetEntry> {
        // HQ reloads the widget when a picture changes. Coming back now and then only says that it is still placed.
        Timeline(entries: [Self.entry(configuration.tile?.id, context.family, context.displaySize, note: true)],
                 policy: .after(.now + 6 * 3600))
    }

    static func name(_ family: WidgetFamily) -> String {
        switch family {
        case .systemMedium: return "medium"
        case .systemLarge: return "large"
        case .systemExtraLarge: return "extraLarge"
        default: return "small"
        }
    }

    static func entry(_ chosen: String?, _ widget: WidgetFamily, _ size: CGSize, note: Bool,
                      store: WidgetStore? = .shared) -> TileWidgetEntry {
        let now = Date(), family = name(widget)
        if note {
            store?.note(TileWant(tile: chosen, family: family, width: size.width, height: size.height, at: now.timeIntervalSince1970))
        }
        let open = URL(string: "hermes://widget/open"), tiles = URL(string: "hermes://widget/tiles")
        guard let store, let index = store.index, index.state == .live else {
            return TileWidgetEntry(date: now, content: .signedOut, link: open)
        }
        guard !index.tiles.isEmpty else { return TileWidgetEntry(date: now, content: .noTiles, link: tiles) }
        guard let tile = index.tile(chosen) else { return TileWidgetEntry(date: now, content: .removed, link: tiles) }
        let link = WidgetStore.link(tile: tile.id)
        if tile.off == true {
            return TileWidgetEntry(date: now, content: .notDrawn(name: tile.name, line: String(localized: "Show its preview in Tiles")), link: tiles)
        }
        let light = store.best(tile.id, family, dark: false), dark = store.best(tile.id, family, dark: true)
        guard light != nil || dark != nil else {
            return TileWidgetEntry(date: now, content: .notDrawn(name: tile.name, line: String(localized: "\(tile.bot) · Drawn when you open HQ")), link: link)
        }
        return TileWidgetEntry(date: now, content: .picture(light: light, dark: dark, name: tile.name), link: link)
    }
}

struct TileWidget: Widget {
    static let kind = "hq.tile"
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: Self.kind, intent: TileWidgetIntent.self, provider: TileWidgetProvider()) {
            TileWidgetView(entry: $0)
        }
        .configurationDisplayName("Tile")
        .description("One of your Tiles from HQ.")
        .contentMarginsDisabled()
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge])
    }
}

struct TileWidgetView: View {
    let entry: TileWidgetEntry
    @Environment(\.colorScheme) private var scheme

    var body: some View {
        content
            .widgetURL(entry.link)
            .containerBackground(for: .widget) {
                if case .sample = entry.content { TileSampleView.page(scheme == .dark) } else { Color(nsColor: .windowBackgroundColor) }
            }
    }

    @ViewBuilder private var content: some View {
        switch entry.content {
        case .picture(let light, let dark, let name):
            if let data = scheme == .dark ? dark ?? light : light ?? dark, let image = NSImage(data: data) {
                TilePictureFill(image: image).privacySensitive().accessibilityLabel(Text(name))
            } else {
                TileQuietView(symbol: "chart.xyaxis.line", title: name, line: nil, sensitive: true)
            }
        case .notDrawn(let name, let line):
            TileQuietView(symbol: "chart.xyaxis.line", title: name, line: line, sensitive: true)
        case .signedOut: TileQuietView(symbol: "app.badge", title: String(localized: "Open HQ"), line: nil)
        case .noTiles: TileQuietView(symbol: "rectangle.3.group", title: String(localized: "No Tiles Yet"), line: String(localized: "Pin a page as a Tile in HQ"))
        case .removed: TileQuietView(symbol: "questionmark.square.dashed", title: String(localized: "Tile Removed"), line: String(localized: "Choose another tile, or open Tiles"))
        case .sample: TileSampleView()
        }
    }
}

struct TilePictureFill: View {
    let image: NSImage
    var body: some View {
        GeometryReader { geometry in
            if WidgetStore.fills(image.size, in: geometry.size) {
                picture.scaledToFill()
                    .frame(width: geometry.size.width, height: geometry.size.height, alignment: .top).clipped()
            } else {
                picture.scaledToFit().padding(6).frame(width: geometry.size.width, height: geometry.size.height)
            }
        }
    }
    /// A tinted desktop would turn a chart into one flat colour.
    @ViewBuilder private var picture: some View {
        if #available(macOS 15, *) { Image(nsImage: image).resizable().widgetAccentedRenderingMode(.fullColor) }
        else { Image(nsImage: image).resizable() }
    }
}

struct TileQuietView: View {
    let symbol: String
    let title: String
    let line: String?
    var sensitive = false
    var body: some View {
        VStack(spacing: 6) {
            Image(systemName: symbol).font(.title2).foregroundStyle(.tint).widgetAccentable().accessibilityHidden(true)
            Text(title).font(.headline).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.8).privacySensitive(sensitive)
            if let line {
                Text(line).font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).lineLimit(3)
                    .fixedSize(horizontal: false, vertical: true).privacySensitive(sensitive)
            }
        }.padding(14).frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// The gallery before any tile is drawn: a made-up one in the manner of the tile kit.
struct TileSampleView: View {
    @Environment(\.colorScheme) private var scheme
    static func page(_ dark: Bool) -> Color {
        dark ? Color(red: 0.07, green: 0.08, blue: 0.10) : Color(red: 0.97, green: 0.97, blue: 0.98)
    }
    private static let bars: [Double] = [0.42, 0.55, 0.48, 0.62, 0.58, 0.71, 0.66, 0.8, 0.74, 0.9, 0.84, 1.0]
    var body: some View {
        let green = scheme == .dark ? Color(red: 0.29, green: 0.85, blue: 0.47) : Color(red: 0.11, green: 0.6, blue: 0.3)
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text("Revenue").font(.subheadline.weight(.semibold))
                Spacer()
                Text("This week").font(.caption2.weight(.medium))
            }.foregroundStyle(.secondary)
            Text(verbatim: "$12,480").font(.system(.title, design: .rounded).weight(.bold)).minimumScaleFactor(0.7).lineLimit(1)
            Text(verbatim: "▲ 8.2%").font(.caption.weight(.semibold)).foregroundStyle(green)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Self.bars.indices, id: \.self) { index in
                    RoundedRectangle(cornerRadius: 2, style: .continuous)
                        .fill(index == Self.bars.count - 1 ? green : green.opacity(0.35))
                        .scaleEffect(x: 1, y: Self.bars[index], anchor: .bottom)
                }
            }.frame(maxHeight: .infinity)
            Text("Updated 5 min ago").font(.caption2).foregroundStyle(.secondary)
        }.padding(14).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
}
