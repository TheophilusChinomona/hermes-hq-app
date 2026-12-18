import XCTest

extension PhoneDock {
    @MainActor func checkHelpers(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
        func button(_ prefix: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", prefix)).firstMatch
        }
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 10), "Missing control", file: file, line: line)
            item.tap()
        }
        tap(composer)
        composer.typeText("Check the studio plan")
        tap(element("composer.send"))
        let summary = element("chat.shelf.summary")
        XCTAssertTrue(summary.waitForExistence(timeout: 10))
        if app.keyboards.firstMatch.exists {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25))
            let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.96))
            start.press(forDuration: 0.05, thenDragTo: end, withVelocity: 800, thenHoldForDuration: 0.04)
        }
        if ["detail", "collapsed"].contains(summary.value as? String ?? "") { tap(summary) }
        let categories = app.scrollViews["chat.shelf.scroll"]
        let helpers = categories.buttons["chat.shelf.subagents"]
        XCTAssertTrue(helpers.waitForExistence(timeout: 5))
        XCTAssertTrue(helpers.label.hasPrefix("1 helper"))
        tap(helpers)
        let row = button("Check the floor plan")
        XCTAssertTrue(row.waitForExistence(timeout: 5))
        XCTAssertLessThanOrEqual(row.frame.maxY, composer.frame.minY)
        shot("Activity helpers")
        tap(row)
        let field = element("chat.subagent.steer-field")
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        XCTAssertLessThanOrEqual(field.frame.maxY, composer.frame.minY)
        shot("Activity detail")
        tap(field)
        field.typeText("Start with lighting")
        tap(element("chat.subagent.steer"))
        XCTAssertTrue(element("chat.subagent.feedback").wait(for: \.label, toEqual: "Queued for the next checkpoint", timeout: 10))
        let stop = element("chat.subagent.stop")
        let detail = app.scrollViews["chat.shelf.detail.subagents"]
        for _ in 0..<4 where !stop.isHittable && detail.exists { detail.swipeDown() }
        tap(stop)
        let collapse = element("chat.shelf.collapse")
        if collapse.isHittable { collapse.tap() }
        let line = app.tables["chat.table"].buttons.matching(NSPredicate(format: "label CONTAINS 'helper working'")).firstMatch
        let jump = element("chat.jump")
        for _ in 0..<3 where !line.wait(for: \.isHittable, toEqual: true, timeout: 2) {
            if jump.isHittable { jump.tap() } else { app.tables["chat.table"].swipeUp() }
        }
        shot("Helper in chat")
        tap(line)
        let reports = element("chat.helpers.reports")
        XCTAssertTrue(reports.waitForExistence(timeout: 5))
        shot("Helpers list")
        tap(button("Compare the finish samples"))
        let fold = element("chat.helper.assignment")
        tap(fold)
        XCTAssertEqual(fold.label, "Show less")
        tap(fold)
        XCTAssertLessThan(reports.frame.minY, app.frame.height * 0.4)
        shot("Helper detail")
        tap(field)
        field.typeText("Start with lighting")
        let keyboard = app.keyboards.firstMatch
        if keyboard.exists { XCTAssertLessThanOrEqual(field.frame.maxY, keyboard.frame.minY) }
        tap(element("chat.subagent.back"))
        tap(button("Compare the finish samples"))
        XCTAssertEqual(field.value as? String, "Start with lighting")
        tap(reports)
        XCTAssertTrue(app.tables["updates.list"].waitForExistence(timeout: 5))
        shot("Helper reports")
    }
}
