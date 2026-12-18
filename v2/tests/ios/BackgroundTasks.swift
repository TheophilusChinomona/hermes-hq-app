import XCTest

extension PhoneDock {
    @MainActor func checkBackgroundTask(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            item.tap()
        }

        let draft = "Keep these samples"
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText(draft)
        let keyboard = app.keyboards.firstMatch
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        tap(element("chat.shelf.summary"))
        tap(element("chat.shelf.background"))
        let scroll = app.scrollViews["chat.shelf.detail.background"].firstMatch
        XCTAssertTrue(scroll.waitForExistence(timeout: 5))
        let listHeight = scroll.frame.height
        let row = element("chat.background.title")
        let title = element("chat.background.detail.title")
        // A wide iPad already shows the first job alongside the list.
        let compact = scroll.frame.width < 600
        if compact {
            XCTAssertFalse(title.exists)
            shot("Background list with keyboard")
            tap(row)
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        } else {
            XCTAssertTrue(row.isHittable)
        }
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        shot("Background task detail")
        if compact {
            XCTAssertGreaterThan(scroll.frame.height, listHeight)
            XCTAssertTrue(element("chat.background.back").isHittable)
        }
        let output = element("chat.background.detail.output")
        XCTAssertGreaterThanOrEqual(title.frame.minY, scroll.frame.minY)
        XCTAssertLessThanOrEqual(title.frame.maxY, scroll.frame.maxY)
        XCTAssertTrue(element("chat.background.detail.stop").isHittable)
        XCTAssertTrue(output.exists)
        XCTAssertLessThanOrEqual(output.frame.minY + 20, scroll.frame.maxY)
        let copyOutput = element("chat.background.copy-output")
        XCTAssertGreaterThan(copyOutput.frame.width, copyOutput.frame.height)
        XCTAssertLessThanOrEqual(scroll.frame.maxY, composer.frame.minY)
        XCTAssertEqual(composer.value as? String, draft)

        let toggle = element("chat.background.output-toggle")
        for _ in 0..<4 where !toggle.isHittable { scroll.swipeUp(velocity: .slow) }
        let previousTop = output.frame.minY - scroll.frame.minY
        tap(toggle)
        XCTAssertTrue(output.label.hasPrefix("Lighting sample 1 ready"))
        XCTAssertEqual(output.frame.minY - scroll.frame.minY, previousTop, accuracy: 1)
        let command = element("chat.background.copy-command")
        for _ in 0..<4 where !command.isHittable { scroll.swipeUp(velocity: .slow) }
        XCTAssertTrue(command.isHittable)
        XCTAssertGreaterThan(command.frame.width, command.frame.height)
        if compact {
            let back = element("chat.background.back")
            for _ in 0..<4 where !back.isHittable { scroll.swipeDown(velocity: .slow) }
            tap(back)
            XCTAssertTrue(row.isHittable)
        }
        tap(element("chat.shelf.collapse"))
        XCTAssertEqual(composer.value as? String, draft)
    }
}
