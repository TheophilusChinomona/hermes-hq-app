import UIKit
import XCTest

extension PhoneDock {
    @MainActor
    func checkNativeThemes(_ app: XCUIApplication, dark: Bool, openClaw: Bool, shot: (String) -> Void) throws {
        let phone = app.frame.width < 600
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        let bots = phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch
        let ivy = app.cells["bot-row-ivy"].firstMatch
        let close = app.buttons["settings.close"].firstMatch
        let theme = app.buttons["settings.theme-row"]
        let sample = app.buttons[openClaw ? "theme.skin.oc-tide" : "theme.skin.portal"]
        let sampleName = openClaw ? "Tide" : "Portal"
        let initial = app.buttons["theme.skin.nous"]

        func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(element.isHittable || element.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            element.tap()
        }
        func openAppearance() {
            tap(more)
            tap(app.buttons["more.settings"])
            tap(app.buttons["settings.appearance-row"])
            XCTAssertTrue(theme.waitForExistence(timeout: 6))
            XCTAssertFalse(app.buttons["theme.desktopLook.ios"].exists)
            XCTAssertFalse(app.buttons["theme.desktopLook.desktop"].exists)
            shot("Appearance")
        }
        func openThemes() {
            tap(theme)
            XCTAssertTrue(initial.waitForExistence(timeout: 6))
        }

        // Read the clear gutter beside the list. The card previews and the actual page use
        // different drawing paths, so a selected checkmark alone cannot establish a color change.
        func checkPage(beside row: XCUIElement, expected: [Int]) throws {
            XCTAssertTrue(row.waitForExistence(timeout: 10))
            let image = try XCTUnwrap(app.screenshot().image.cgImage)
            let scale = CGFloat(image.width) / app.frame.width
            let sample = try XCTUnwrap(image.cropping(to: CGRect(x: (row.frame.minX + 4) * scale,
                                                               y: row.frame.midY * scale, width: 1, height: 1)))
            let bitmap = try XCTUnwrap(CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                    CGBitmapInfo.byteOrder32Big.rawValue))
            bitmap.draw(sample, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            let pixel = try XCTUnwrap(bitmap.data).assumingMemoryBound(to: UInt8.self)
            withExtendedLifetime(bitmap) {
                for channel in 0..<3 { XCTAssertEqual(Int(pixel[channel]), expected[channel], accuracy: 2) }
            }
        }

        if !phone, app.buttons["BackButton"].firstMatch.isHittable {
            app.buttons["BackButton"].firstMatch.tap()
        } else {
            tap(bots)
        }
        let defaultPage = dark ? [0, 0, 0] : [250, 249, 246]
        let samplePage = openClaw ? (dark ? [15, 19, 24] : [247, 249, 250]) : (dark ? [13, 13, 35] : [249, 249, 249])
        try checkPage(beside: ivy, expected: defaultPage)
        shot("Default roster")
        openAppearance()
        openThemes()
        XCTAssertTrue(initial.isSelected)
        XCTAssertEqual(initial.label.components(separatedBy: ", ").first, "HQ")
        for _ in 0..<8 where !sample.isHittable { app.swipeUp() }
        tap(sample)
        XCTAssertTrue(sample.wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(initial.isSelected)
        shot(sampleName + " theme")
        tap(close)
        if phone {
            let jobs = app.descendants(matching: .any)["more-row-jobs"].firstMatch
            try checkPage(beside: jobs, expected: samplePage)
        }
        shot(sampleName + " More")
        tap(bots)
        try checkPage(beside: ivy, expected: samplePage)
        shot(sampleName + " roster")
        tap(ivy)
        let composer = app.textViews["composer.text"]
        XCTAssertTrue(composer.waitForExistence(timeout: 6))
        shot(sampleName + " conversation")
        if !phone && !more.isHittable { tap(app.buttons["BackButton"].firstMatch) }
        tap(phone ? app.buttons["tab-sessions"] : app.buttons["Sessions"].firstMatch)
        checkSessionList(app, appearance: sampleName, shot: shot)
        openAppearance()
        XCTAssertTrue(theme.label.contains(sampleName) || (theme.value as? String)?.contains(sampleName) == true)
        openThemes()
        XCTAssertTrue(sample.isSelected)

        // Visit every card in display order. Some themes change the font or force Dark.
        let cards = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'theme.skin.'"))
        let ids = cards.allElementsBoundByIndex.map(\.identifier)
        XCTAssertEqual(Set(ids).count, openClaw ? 32 : 21)
        var previous = sample
        for id in ids {
            let card = app.buttons[id]
            for _ in 0..<8 where !card.isHittable {
                if card.frame.midY < app.frame.midY { app.swipeDown(velocity: .slow) }
                else { app.swipeUp(velocity: .slow) }
            }
            tap(card)
            XCTAssertTrue(card.isSelected || card.wait(for: \.isSelected, toEqual: true, timeout: 4), id)
            XCTAssertFalse(previous.isSelected, id)
            XCTAssertFalse(card.label.isEmpty)
            shot("Theme " + id.dropFirst("theme.skin.".count))
            previous = card
        }
        tap(close)
        app.terminate()
        app.launch()
        openAppearance()
        let last = openClaw ? "Miami" : "Lobster"
        XCTAssertTrue(theme.label.contains(last) || theme.value as? String == last)
        openThemes()
        for _ in 0..<10 where !initial.isHittable { app.swipeDown() }
        tap(initial)
        XCTAssertTrue(initial.wait(for: \.isSelected, toEqual: true, timeout: 4))
        tap(close)
        tap(bots)
        try checkPage(beside: ivy, expected: defaultPage)
        shot("Restored roster")
    }
}
