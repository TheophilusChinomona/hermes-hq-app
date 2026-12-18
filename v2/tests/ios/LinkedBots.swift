import XCTest

extension PhoneDock {
    @MainActor func checkLinkedBots(_ app: XCUIApplication, shot: (String) -> Void) throws {
        let phone = app.frame.width < 600
        let all = app.descendants(matching: .any)
        func item(_ prefix: String, _ suffix: String = "") -> XCUIElement {
            let key = "bots.linked." + prefix
            let predicate = suffix.isEmpty
                ? NSPredicate(format: "identifier BEGINSWITH %@", key)
                : NSPredicate(format: "identifier BEGINSWITH %@ AND identifier ENDSWITH %@", key, suffix)
            return all.matching(predicate).firstMatch
        }
        func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            guard element.wait(for: \.isHittable, toEqual: true, timeout: 8) else {
                shot("Linked failure")
                return XCTFail("Missing \(element)", file: file, line: line)
            }
            element.tap()
        }
        func expectText(_ text: String, file: StaticString = #filePath, line: UInt = #line) {
            let result = all.matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
            if !result.waitForExistence(timeout: 12) {
                shot("Linked missing message")
                XCTFail("Missing \(text)", file: file, line: line)
            }
        }
        let actions = all[phone ? "bots.actions" : "bots.compose"].firstMatch
        let close = app.buttons["sheet.close"].firstMatch
        let ivy = item("row.", ".ivy")
        let maple = item("row.", ".maple")
        func picker() {
            tap(actions)
            tap(app.buttons.matching(NSPredicate(format: "identifier == 'bots.linked.add' OR label == 'Add Bots from gateways'")).firstMatch)
            XCTAssertTrue(close.waitForExistence(timeout: 8))
        }
        func select(_ toggle: XCUIElement) {
            for _ in 0..<4 where !toggle.isHittable {
                if toggle.wait(for: \.isHittable, toEqual: true, timeout: 1) { break }
                app.swipeUp(velocity: .slow)
            }
            XCTAssertTrue(toggle.isHittable)
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5)).withOffset(CGVector(dx: -24, dy: 0)).tap()
        }
        if !actions.waitForExistence(timeout: 5) {
            tap(phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch)
        }
        picker()
        select(item("all."))
        select(item("toggle.", ".ivy"))
        shot("Linked picker")
        tap(close)
        for _ in 0..<3 where !ivy.isHittable { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(maple.waitForExistence(timeout: 5))
        shot("Linked list")
        tap(ivy)
        let composer = app.textFields["bots.linked.message"].firstMatch
        expectText("All clear — nothing urgent right now.")
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Check triage")
        tap(item("send"))
        expectText("Triage checked on Home Server.")
        shot("Linked conversation")
        func leaveChat() {
            let back = app.navigationBars.buttons["BackButton"].firstMatch
            if back.isHittable { back.tap() }
            else if !actions.isHittable { tap(app.navigationBars.buttons.element(boundBy: 0)) }
        }
        leaveChat()
        tap(maple)
        expectText("Sketch is ready.")
        expectText("This gateway hasn’t granted permission to send messages.")
        leaveChat()
        picker()
        select(item("all."))
        select(item("toggle.", ".ivy"))
        tap(close)
        XCTAssertTrue(ivy.waitForNonExistence(timeout: 5))
        XCTAssertFalse(maple.exists)
    }
}
