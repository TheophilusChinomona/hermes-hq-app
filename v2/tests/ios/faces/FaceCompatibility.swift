import Foundation

#if canImport(UIKit)
import UIKit

// Use the default system face for glyphs, without loading appearance preferences.
enum HQFont {
    static func system(ofSize size: CGFloat, weight: UIFont.Weight) -> UIFont {
        UIFont.systemFont(ofSize: size, weight: weight)
    }
}
#endif

// iPhone and iPad use design points directly. The Catalyst-only scaling helper depends on a running app.
enum MacIdiom {
    static func pt(_ value: CGFloat) -> CGFloat { value }
}

@main struct FaceCompatibility {
    struct Desktop: Decodable {
        var defaults: [String: JSONValue]
        var rolls: [String: [JSONValue]]
        var legacy: [JSONValue]
    }

    static func main() throws {
        let path = URL(fileURLWithPath: CommandLine.arguments[1])
        let desktop = try JSONDecoder().decode(Desktop.self, from: Data(contentsOf: path))
        precondition(Set(desktop.rolls.keys) == Set(HeadLabels.offeredThemes))
        precondition(Set(HQFaceArt.forms.keys) == Set(HeadRecord.hqForms))
        for form in HeadRecord.forms {
            precondition(HeadRecord.form(form, for: "hq") == form)
        }
        for form in HeadRecord.hqForms {
            var face = HeadRecord.defaultRecord(profile: "default")
            face.applyDescribed(HeadDescribe.describe("HQ " + HeadLabels.forms[form]!).parts)
            precondition(face.form == form && face.theme == "hq", "HQ description failed for \(form)")
            precondition(HeadRecord.forms.contains(HeadRecord.form(form, for: "shape")))
            let head = Head.resolve(face.stored, profile: "default")
            for dark in [false, true] {
                let layout = HeadGeometry.motionLayout(head, compact: !dark, darkPage: dark)
                precondition(layout.board == nil && layout.outline.count > 2)
                precondition(layout.outlinePath == HQFaceArt.forms[form]?.path)
                var poses = Set<String>()
                for state in [HeadState.idle, .thinking, .speaking, .done, .offline] {
                    let svg = ThemeHeadSVG.svg(face, state: state, dark: dark)
                    let eyes = svg.components(separatedBy: "class=\"dh-face\"").last!.components(separatedBy: "</g>")[0]
                    precondition(eyes.components(separatedBy: "<rect ").count == 3 && !eyes.contains("<path "))
                    precondition(eyes.contains(layout.eyeColor.description))
                    poses.insert(eyes)
                }
                precondition(poses.count == 5)
            }
        }
        precondition(Set(HQFaceArt.dots.keys) == Set(HeadRecord.patterns))
        var ink = HeadRecord.defaultRecord(profile: "default")
        ink.color = "ink"
        ink.accentDot = false
        for dark in [false, true] {
            let gradient = ThemeHeadSVG.svg(ink, dark: dark)
            let center = dark ? "#ffffff" : "#000000"
            let stops = ThemeHeadSVG.hqPalette("ink", dark: dark)
            precondition(stops[1] == center && stops[2] == center)
            precondition(stops[0] != center && stops[3] != center)
            precondition(gradient.contains("fill=\"url(#dh1body)\""))
            for color in stops.prefix(4) {
                precondition(gradient.contains("stop-color=\"\(color)\""))
            }
        }
        var native = [JSONValue]()
        for (name, raw) in desktop.defaults {
            let expectedDot = name == "default" || name.isEmpty
            precondition(HeadRecord.defaultRecord(profile: name).accentDot == expectedDot)
            precondition(raw == HeadRecord.defaultRecord(profile: name).stored, "Default changed for \(name)")
            precondition(Head.resolve(raw, profile: name) == Head.resolve(nil, profile: name))
            native.append(HeadRecord.defaultMatrixRecord(profile: name).stored)
        }
        for theme in HeadLabels.offeredThemes {
            var random = SeededRandom(seed: 128)
            for raw in desktop.rolls[theme]! {
                let expected = HeadRecord.roll({ random.next() }, theme: theme).forSaving
                if theme == "hq" { precondition(!expected.accentDot) }
                precondition(expected.stored == raw, "Different seeded \(theme) face")
                precondition(HeadRecord.parse(raw)?.forSaving == expected)
                let head = Head.resolve(raw, profile: "ivy")
                precondition(head.theme.rawValue == theme && head.cacheKey == expected.pictureKey)
                for (side, dark) in [(36, false), (96, true)] {
                    guard let image = HeadRenderer.picture(head, side: CGFloat(side), scale: 2, dark: dark),
                          let pixels = image.dataProvider?.data as Data?, pixels.contains(where: { $0 != 0 }) else {
                        fatalError("Missing or blank \(theme) image")
                    }
                    precondition(image.width == side * 2 && image.height == side * 2)
                }
            }
            // Generate independent native edits for the return trip.
            let variants = theme == "hq" ? HeadRecord.hqForms : theme == "dots" ? HeadRecord.patterns : HeadRecord.outlines
            for (index, variant) in variants.enumerated() {
                var record = HeadRecord.roll({ random.next() }, theme: theme)
                if theme == "matrix" || theme == "hq" { record.form = variant }
                if theme == "hq" { record.accentDot = index.isMultiple(of: 2) }
                if theme == "dots" { record.pattern = variant }
                native.append(record.forSaving.stored)
            }
        }
        let upgraded = desktop.legacy.map { HeadRecord.parse($0)?.forSaving.stored ?? .null }
        try JSONEncoder().encode(["native": native, "upgraded": upgraded])
            .write(to: URL(fileURLWithPath: CommandLine.arguments[2]))
    }
}
