import XCTest

extension PhoneDock {
    @MainActor
    func checkAppearanceControls(_ app: XCUIApplication, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        let sessions = phone ? app.buttons["tab-sessions"] : app.buttons["Sessions"].firstMatch
        let weekly = app.cells["session-row-weekly"].firstMatch
        let close = app.buttons["settings.close"].firstMatch
        let all = app.descendants(matching: .any)
        let list = all["settings.appearance-list"].firstMatch
        let ring = app.switches["theme.workingRing"].firstMatch
        let appearance = app.buttons["settings.appearance"].firstMatch
        let font = app.buttons["settings.interface-font"].firstMatch
        let drive = app.buttons["settings.thinking-drive"].firstMatch
        let compact = app.buttons["Compact"].firstMatch
        let connectors = app.buttons["settings.chats-under-row"].firstMatch

        func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(element.isHittable || element.wait(for: \.isHittable, toEqual: true, timeout: 6), file: file, line: line)
            element.tap()
        }
        func open() {
            tap(more)
            tap(app.buttons["more.settings"])
            tap(app.buttons["settings.appearance-row"])
            XCTAssertTrue(app.buttons["settings.theme-row"].waitForExistence(timeout: 6))
        }
        func reveal(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            // Expanded quick actions can take several screens on an iPhone SE.
            for _ in 0..<14 {
                // A partially visible row can be hittable while its switch is below the screen.
                if item.isHittable && item.frame.midY < app.frame.maxY - 24 { return }
                let start = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.76))
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -180)),
                            withVelocity: 300, thenHoldForDuration: 0.2)
            }
            if !item.isHittable {
                shot("Settings scroll")
                XCTFail("Could not reach \(item)", file: file, line: line)
            }
        }
        func choose(_ menu: XCUIElement, _ option: String) {
            tap(menu)
            tap(app.buttons[option].firstMatch)
            XCTAssertEqual(menu.value as? String, option)
        }
        func toggle(_ control: XCUIElement) {
            // SwiftUI exposes the entire labeled row as a switch. Tap the actual switch.
            XCTAssertTrue(control.wait(for: \.isHittable, toEqual: true, timeout: 5))
            let edge = control.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
            edge.withOffset(CGVector(dx: -26, dy: 0)).tap()
        }
        func rowHeight() -> CGFloat {
            tap(sessions)
            XCTAssertTrue(weekly.waitForExistence(timeout: 8))
            return weekly.frame.height
        }
        // The fixture starts with the saved layout of an older client.
        let field = app.textViews["composer.text"].firstMatch
        let plus = app.buttons["composer.plus"].firstMatch
        XCTAssertTrue(plus.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(field.frame.midY, plus.frame.midY, accuracy: 1)
        XCTAssertFalse(app.buttons["composer.commands"].exists)
        shot("Single-row message bar")
        tap(plus)
        let commands = app.buttons["composer.plus.commands"].firstMatch
        XCTAssertTrue(commands.waitForExistence(timeout: 6))
        XCTAssertTrue(commands.isEnabled)
        shot("Composer actions")
        tap(app.buttons["sheet.close"].firstMatch)
        XCTAssertTrue(commands.waitForNonExistence(timeout: 6))
        if !phone, app.buttons["BackButton"].firstMatch.isHittable { app.buttons["BackButton"].firstMatch.tap() }
        let standard = rowHeight()
        open()
        XCTAssertEqual(appearance.value as? String, "System")
        for mode in ["Dark", "Light", "System"] {
            choose(appearance, mode)
            shot(mode + " appearance")
        }
        XCTAssertFalse(app.buttons["theme.desktopLook.desktop"].exists)
        XCTAssertFalse(app.buttons["theme.desktopLook.ios"].exists)
        XCTAssertFalse(app.switches["theme.highContrast"].firstMatch.exists)
        XCTAssertFalse(app.sliders["theme.desktopRadius"].firstMatch.exists)

        reveal(font)
        XCTAssertEqual(font.value as? String, "Default")
        for option in ["System", "Monospaced", "Avenir Next", "Barlow Condensed", "Bebas Neue", "Nous"] {
            choose(font, option)
        }
        shot("Nous font")
        let larger = app.buttons["150%"].firstMatch
        reveal(larger)
        tap(larger)
        shot("Scaled text")
        let normal = app.buttons["100%"].firstMatch
        if phone && app.frame.height < 800 { reveal(normal) }
        tap(normal)
        reveal(app.switches["settings.page-input"].firstMatch)
        reveal(drive)
        XCTAssertFalse(app.buttons["settings.composer-style"].exists)
        XCTAssertFalse(app.staticTexts["Message Bar"].exists)
        choose(drive, "Afterburner")
        choose(drive, "Calm")
        for id in ["settings.file-browser", "settings.session-strip", "settings.intro-splash"] {
            reveal(app.switches[id].firstMatch)
        }
        shot("Chat layout")
        reveal(compact)
        tap(compact)
        XCTAssertTrue(compact.isSelected)
        reveal(ring)
        let before = ring.value as? String
        toggle(ring)
        XCTAssertNotEqual(before, ring.value as? String)
        shot("Compact settings")
        tap(connectors)
        let arrows = app.buttons["chats-under.style.arrows"].firstMatch
        tap(arrows)
        XCTAssertTrue(arrows.wait(for: \.isSelected, toEqual: true, timeout: 5))
        shot("Swept arrows")
        tap(close)
        let reduced = rowHeight()
        XCTAssertLessThan(reduced, standard)
        shot("Compact sessions")

        app.terminate()
        app.launch()
        open()
        reveal(font)
        XCTAssertEqual(font.value as? String, "Nous")
        reveal(drive)
        XCTAssertEqual(drive.value as? String, "Calm")
        reveal(ring)
        XCTAssertNotEqual(before, ring.value as? String)
        XCTAssertTrue(compact.isSelected)
        XCTAssertTrue(connectors.label.contains("Swept Arrows") || connectors.value as? String == "Swept Arrows")
        XCTAssertFalse(app.buttons["theme.topEdge"].exists)
        let reset = app.buttons["settings.appearance-reset"].firstMatch
        reveal(reset)
        tap(reset)
        tap(app.buttons["Reset Appearance"].firstMatch)
        tap(close)
        XCTAssertEqual(rowHeight(), standard, accuracy: 1)
        shot("Reset sessions")

        open()
        reveal(font)
        XCTAssertEqual(font.value as? String, "Default")
        let chat = app.buttons["settings.chat-bubbles-row"]
        reveal(drive)
        XCTAssertEqual(drive.value as? String, "Lightspeed")
        reveal(connectors)
        XCTAssertTrue(connectors.label.contains("Curved Elbows") || connectors.value as? String == "Curved Elbows")
        for _ in 0..<3 where !chat.isHittable { list.swipeDown(velocity: .slow) }
        tap(chat)
        let corner = app.sliders["theme.bubbleCorners"]
        XCTAssertTrue(corner.waitForExistence(timeout: 6))
        let radius = corner.value as? String
        corner.adjust(toNormalizedSliderPosition: 0.9)
        XCTAssertNotEqual(radius, corner.value as? String)
        tap(app.buttons["theme.bubbleCornersReset"])
        XCTAssertEqual(radius, corner.value as? String)
        for material in ["Glass", "Tinted", "Card", "Solid"] {
            let button = app.buttons[material].firstMatch
            tap(button)
            XCTAssertTrue(button.isSelected)
            shot(material + " bubbles")
        }
        let replies = app.switches["theme.replyBubbles"].firstMatch
        let initial = replies.value as? String
        toggle(replies)
        XCTAssertNotEqual(initial, replies.value as? String)
        toggle(replies)
        XCTAssertEqual(initial, replies.value as? String)
        let green = app.buttons["theme.messageColour.green"].firstMatch
        if !green.isHittable { app.swipeUp(velocity: .slow) }
        tap(green)
        XCTAssertTrue(green.isSelected)
        shot("Green messages")
        for source in ["Bot’s Face", "Custom", "Theme"] {
            let button = app.buttons[source].firstMatch
            tap(button)
            XCTAssertTrue(button.isSelected)
        }
        tap(close)
    }
}
