import XCTest

extension PhoneDock {
    /// Only used by check_handoff.py in a temporary copy of the simulator suite.
    @MainActor
    func checkAndroidHandoff(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        let phone = app.frame.width < 600
        // On iPad the first chat can cover the sidebar. Return to the Bot
        // directory just as the native Sessions workflow does.
        let back = app.buttons["BackButton"].firstMatch
        if !phone, back.isHittable { back.tap() }
        let tab = phone ? app.buttons["tab-sessions"] : app.buttons["Sessions"].firstMatch
        XCTAssertTrue(tab.wait(for: \.isHittable, toEqual: true, timeout: 10))
        tab.tap()
        let row = app.cells["session-row-weekly"].firstMatch
        XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 12))
        row.tap()
        let all = app.descendants(matching: .any)
        func bubble(_ text: String) -> XCUIElement {
            all.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        }
        XCTAssertTrue(bubble("Android picked the oak samples").waitForExistence(timeout: 15))
        XCTAssertFalse(bubble("Android draft stays here").exists)
        XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
        XCTAssertFalse((composer.value as? String ?? "").contains("Android draft"))
        shot("Android turn received")
        composer.tap()
        dismissKeyboardTutorial(app)
        composer.typeText("iPhone scheduled the sample review")
        app.buttons["composer.send"].tap()
        XCTAssertTrue(bubble("iPhone scheduled the sample review").waitForExistence(timeout: 12))
        XCTAssertFalse(app.alerts.firstMatch.exists)

        // The conversation is shared. The composer on each device is private.
        let draft = "Apple draft stays here"
        composer.tap()
        composer.typeText(draft)
        XCTAssertEqual(composer.value as? String, draft)
        if app.keyboards.firstMatch.exists {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.32))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: 800, thenHoldForDuration: 0.04)
        }

        // Check shared work using native controls on both clients, independent of chat delivery.
        if !phone, back.isHittable { back.tap() }
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 8))
        more.tap()
        let rowForTasks = all["more-row-tasks"].firstMatch
        XCTAssertTrue(rowForTasks.wait(for: \.isHittable, toEqual: true, timeout: 8))
        rowForTasks.coordinate(withNormalizedOffset: CGVector(dx: 0.36, dy: 0.5)).tap()
        let input = all["tasks.capture"].firstMatch
        XCTAssertTrue(input.wait(for: \.isHittable, toEqual: true, timeout: 10))
        let title = "Sort the fabric swatches"
        input.tap()
        input.typeText(title)
        let save = app.buttons["tasks.capture.action"].firstMatch
        XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 6))
        save.tap()
        XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: false, timeout: 8))
        XCTAssertNotEqual(input.value as? String, title)
        let search = app.buttons["tasks.search"].firstMatch
        XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 8))
        search.tap()
        let field = all["tasks.search.field"].firstMatch
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 8))
        field.tap()
        field.typeText("maple shelves")
        XCTAssertTrue(bubble("Measure the maple shelves").waitForExistence(timeout: 10))
        shot("Shared task received")
    }
}
