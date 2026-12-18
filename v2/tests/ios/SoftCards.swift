import UIKit
import XCTest

extension PhoneDock {
    // Read the rendered row, including the material behind the text. A checkmark in
    // the picker would also pass if the controller had kept its original backing.
    @MainActor private func rowColors(_ row: XCUIElement) throws -> [Int] {
        XCTAssertTrue(row.waitForExistence(timeout: 8))
        let image = try XCTUnwrap(row.screenshot().image.cgImage)
        return try colors(in: image)
    }

    private func colors(in image: CGImage) throws -> [Int] {
        let context = try XCTUnwrap(CGContext(data: nil, width: 12, height: 4, bitsPerComponent: 8, bytesPerRow: 48,
            space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                CGBitmapInfo.byteOrder32Big.rawValue))
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: 12, height: 4))
        let pixels = try XCTUnwrap(context.data).assumingMemoryBound(to: UInt8.self)
        return withExtendedLifetime(context) {
            (0..<192).compactMap { $0 % 4 == 3 ? nil : Int(pixels[$0]) }
        }
    }

    @MainActor
    func checkSoftCards(_ app: XCUIApplication, dark: Bool, shot: (String) -> Void) throws {
        let phone = app.frame.width < 600
        let all = app.descendants(matching: .any)
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        let bots = phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch
        let sessions = phone ? app.buttons["tab-sessions"] : app.buttons["Sessions"].firstMatch
        let views = app.segmentedControls["sessions.views"].firstMatch
        let chats = phone ? views.buttons["Chats"] : app.buttons["sessions.pills.bots"]
        let projects = phone ? views.buttons["Projects"] : app.buttons["sessions.pills.projects"]
        let close = app.buttons["settings.close"].firstMatch
        let ivy = app.cells["bot-row-ivy"].firstMatch
        let picker = app.segmentedControls["theme.backgroundCards"].firstMatch
        let reduced = Bundle(for: PhoneDock.self).url(forResource: "reduce-transparency", withExtension: "txt") != nil
        var rows: [String: [String: [Int]]] = [:]

        // Aurora has colored ribbons across the foot of the screen. Sample
        // below the field and above the icons, clear of text and badges.
        func checkFooter(picture: Bool) throws {
            let field = all["more.search.field"].firstMatch
            XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 6))
            let image = try XCTUnwrap(app.screenshot().image.cgImage)
            let scale = CGFloat(image.width) / app.frame.width
            if phone && picture && !reduced {
                let tab = more.frame
                let dock = all["hq-phone-dock"].firstMatch.frame
                func sample(_ rect: CGRect) throws -> [Int] {
                    let pixels = rect.applying(CGAffineTransform(scaleX: scale, y: scale))
                    return try colors(in: XCTUnwrap(image.cropping(to: pixels)))
                }
                // Check adjacent strips across the join. A gradual change in the
                // blurred wallpaper is expected, a sharp change at the dock is not.
                func band(_ y: CGFloat) throws -> [Int] {
                    try sample(CGRect(x: 0, y: y, width: app.frame.width, height: 2))
                }
                let above = try band(dock.minY - 2)
                let below = try band(dock.minY)
                XCTAssertLessThan(zip(above, below).map { abs($0 - $1) }.max() ?? 0, 12,
                                  "Visible seam below the input")

                // The bottom of the capsule is clear of the More glyph and badges.
                func average(at x: CGFloat) throws -> Int {
                    let rgb = try sample(CGRect(x: x - 3, y: tab.midY + 14, width: 6, height: 3))
                    return rgb.reduce(0, +) / rgb.count
                }
                let selected = try average(at: tab.midX)
                let ground = try average(at: tab.minX)
                XCTAssertGreaterThan(dark ? selected - ground : ground - selected, 20,
                                     "The current tab needs a distinct background")
                let icon = try sample(CGRect(x: tab.midX - 10, y: tab.midY - 10, width: 20, height: 20))
                let brightest = stride(from: 0, to: icon.count, by: 3).map { i in
                    min(icon[i], icon[i + 1], icon[i + 2])
                }.max() ?? 0
                XCTAssertGreaterThan(brightest, 190, "The selected icon should stay light")
            }
            var lines = [field.frame.maxY + 4]
            if phone { lines.append(all["hq-phone-dock"].firstMatch.frame.minY + 2) }
            for y in lines {
                let strip = CGRect(x: 0, y: y * scale, width: CGFloat(image.width), height: 2 * scale)
                let rgb = try colors(in: XCTUnwrap(image.cropping(to: strip)))
                let chroma = stride(from: 0, to: rgb.count, by: 3).map { i in
                    max(rgb[i], rgb[i + 1], rgb[i + 2]) - min(rgb[i], rgb[i + 1], rgb[i + 2])
                }.max() ?? 0
                if picture && !reduced {
                    XCTAssertGreaterThan(chroma, 12, "Wallpaper lost at y=\(y)")
                } else {
                    XCTAssertLessThan(chroma, 10, "Expected a plain footer at y=\(y)")
                }
            }
        }

        func check(_ row: XCUIElement, _ page: String, _ style: String) throws {
            let actual = try rowColors(row)
            let material = style == "Glass" && reduced ? "Solid" : style
            for (previous, pixels) in rows[page, default: [:]] where previous != material {
                let delta = zip(pixels, actual).reduce(0) { $0 + abs($1.0 - $1.1) }
                XCTAssertGreaterThan(delta, pixels.count, "\(page) looks unchanged from \(previous) to \(style)")
            }
            rows[page, default: [:]][material] = actual
            shot(style + " " + page)
        }
        func tap(_ e: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(e.isHittable || e.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            e.tap()
        }
        func open(_ place: String = "app", after style: String? = nil, large: Bool = false) throws {
            tap(more)
            tap(app.buttons["more.settings"])
            let appearance = app.buttons["settings.appearance-row"]
            if let style { try check(appearance, "Settings", style) }
            tap(appearance)
            let background = app.buttons["theme.background." + place].firstMatch
            let list = all["settings.appearance-list"].firstMatch
            XCTAssertTrue(list.waitForExistence(timeout: 6))
            if style == "Tinted" {
                let scale = app.segmentedControls["theme.uiScale"].firstMatch
                if !scale.isHittable { list.swipeUp(velocity: .slow) }
                XCTAssertTrue(scale.buttons["100%"].isSelected)
                shot("Tinted scale picker")
            }
            if large {
                let scale = app.buttons["150%"].firstMatch
                if !scale.isHittable { list.swipeUp(velocity: .slow) }
                tap(scale)
            }
            for _ in 0..<5 where !background.isHittable { list.swipeUp(velocity: .slow) }
            if style == nil && place == "app" && !large { shot("Appearance backgrounds") }
            tap(background)
        }
        if !phone, app.buttons["BackButton"].firstMatch.isHittable {
            app.buttons["BackButton"].firstMatch.tap()
        } else { tap(bots) }
        let original = try rowColors(ivy)
        shot("Original Bots")
        tap(sessions)
        let originalTrack = try rowColors(projects)
        XCTAssertTrue(chats.isSelected)
        try open()
        XCTAssertFalse(app.buttons["theme.backgroundRemove.app"].exists)
        XCTAssertTrue(app.buttons["theme.backgroundTile.app.photo"].isHittable)
        shot("No picture")
        XCTAssertFalse(picker.exists)
        tap(app.buttons["theme.backgroundTile.app.aurora"])
        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        XCTAssertTrue(picker.buttons["Off"].isSelected)
        let blur = app.buttons["theme.backgroundBlur"]
        tap(blur)
        XCTAssertTrue(blur.isSelected)
        tap(blur)
        XCTAssertFalse(blur.isSelected)
        let wash = app.sliders["theme.backgroundDim"]
        let previous = wash.value as? String
        wash.adjust(toNormalizedSliderPosition: 0.15)
        XCTAssertNotEqual(wash.value as? String, previous)
        shot("Wallpaper")
        for style in ["Tinted", "Solid", "Glass", "Off"] {
            tap(picker.buttons[style])
            XCTAssertTrue(picker.buttons[style].wait(for: \.isSelected, toEqual: true, timeout: 5))
            shot(style + " preview")
            tap(close)
            shot(style + " More")
            if style == "Tinted" { try checkFooter(picture: true) }
            tap(bots)
            try check(ivy, "Bots", style)
            tap(sessions)
            try check(app.cells["session-row-weekly"], "Sessions", style)
            // Sample the unselected side so the thumb can't hide an opaque track.
            XCTAssertTrue(chats.isSelected)
            try check(projects, "Sessions switch", style)
            if style == "Tinted" {
                tap(projects)
                XCTAssertTrue(projects.wait(for: \.isSelected, toEqual: true, timeout: 5))
                shot("Tinted Projects")
                tap(chats)
                XCTAssertTrue(chats.wait(for: \.isSelected, toEqual: true, timeout: 5))
            }
            try open(after: style)
            XCTAssertTrue(picker.buttons[style].wait(for: \.isSelected, toEqual: true, timeout: 5))
        }
        // Switch directly from Off to a different material, then cold-start on that selection.
        tap(picker.buttons["Solid"])
        tap(close)
        app.terminate()
        app.launch()
        try open("chats")
        let follow = app.switches["theme.backgroundSame"].firstMatch
        let sunset = app.buttons["theme.backgroundTile.chats.sunset"]
        func followApp(_ enabled: Bool) {
            let edge = follow.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
            edge.withOffset(CGVector(dx: -30, dy: 0)).tap()
            XCTAssertEqual(follow.value as? String, enabled ? "1" : "0")
        }
        XCTAssertTrue(follow.waitForExistence(timeout: 6))
        XCTAssertEqual(follow.value as? String, "1")
        XCTAssertFalse(picker.exists)
        followApp(false)
        tap(sunset)
        XCTAssertTrue(sunset.isSelected)
        shot("Independent chat background")
        followApp(true)
        XCTAssertFalse(sunset.exists)
        XCTAssertFalse(app.buttons["theme.backgroundRemove.chats"].exists)
        shot("Shared chat background")
        followApp(false)
        XCTAssertTrue(sunset.wait(for: \.isSelected, toEqual: true, timeout: 5))
        tap(app.buttons["theme.backgroundRemove.chats"])
        followApp(true)
        tap(close)
        try open()
        XCTAssertTrue(picker.buttons["Solid"].wait(for: \.isSelected, toEqual: true, timeout: 5))
        let solids = app.buttons["Solids"].firstMatch
        tap(solids)
        XCTAssertTrue(solids.wait(for: \.isSelected, toEqual: true, timeout: 4))
        XCTAssertTrue(app.buttons["theme.backgroundTile.app.photo"].isHittable)
        XCTAssertTrue(app.buttons["theme.backgroundRemove.app"].isHittable)
        shot("Remove from another collection")
        tap(app.buttons["theme.backgroundRemove.app"])
        XCTAssertTrue(app.buttons["theme.backgroundRemove.app"].waitForNonExistence(timeout: 4))
        XCTAssertFalse(picker.exists)
        tap(close)
        try checkFooter(picture: false)
        tap(bots)
        let restored = try rowColors(ivy)
        XCTAssertLessThan(zip(original, restored).reduce(0) { $0 + abs($1.0 - $1.1) }, original.count * 2)
        shot("Restored Bots")
        tap(sessions)
        let restoredTrack = try rowColors(projects)
        XCTAssertLessThan(zip(originalTrack, restoredTrack).reduce(0) { $0 + abs($1.0 - $1.1) }, originalTrack.count * 2)

        // A search for removal must open the same editor without changing a setting.
        tap(more)
        let search = all["more.search.field"].firstMatch
        tap(search)
        dismissKeyboardTutorial(app)
        search.typeText("remove app background")
        tap(all["more.result.settings.app:app-background"].firstMatch)
        XCTAssertTrue(app.navigationBars["App Background"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["theme.backgroundRemove.app"].exists)
        tap(app.navigationBars["App Background"].buttons["BackButton"])
        XCTAssertTrue(app.navigationBars["Appearance"].waitForExistence(timeout: 5))
        tap(close)
        XCTAssertTrue(search.waitForExistence(timeout: 5))
        tap(app.buttons["more.search.cancel"].firstMatch)
        tap(sessions)

        // On the smallest phone the pinned preview and controls must leave the wallpaper grid reachable.
        try open(large: true)
        tap(app.buttons["theme.backgroundTile.app.aurora"])
        tap(picker.buttons["Tinted"])
        XCTAssertTrue(picker.buttons["Tinted"].isSelected)
        shot("Large Soft Cards")
        tap(app.buttons["theme.backgroundRemove.app"])
        XCTAssertTrue(app.buttons["theme.backgroundRemove.app"].waitForNonExistence(timeout: 4))
        XCTAssertFalse(picker.exists)
        tap(close)
    }
}
