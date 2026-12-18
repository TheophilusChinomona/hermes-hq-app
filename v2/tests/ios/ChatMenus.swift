import XCTest

extension PhoneDock {
    @MainActor
    func checkNameChat(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 10), file: file, line: line)
            item.tap()
        }
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        tap(app.buttons["chat.more"].firstMatch)
        tap(app.buttons.matching(NSPredicate(format: "identifier == 'chat.more.newChat' OR label == 'New Chat'")).firstMatch)
        let name = app.buttons["chat.intro.name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Check samples")
        tap(name)
        let field = app.textFields["rename.field"]
        XCTAssertTrue(field.waitForExistence(timeout: 5))
        field.typeText("Studio review")
        tap(app.buttons["chat.intro.name.save"])
        let title = app.descendants(matching: .any).matching(NSPredicate(
            format: "identifier == 'chat.title' AND label CONTAINS 'Studio review'"
        )).firstMatch
        XCTAssertTrue(title.waitForExistence(timeout: 8))
        XCTAssertEqual(composer.value as? String, "Check samples")
        XCTAssertFalse(name.exists)
        shot("Named before sending")
        tap(app.buttons["composer.send"])
        let reply = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "I'm ")).firstMatch
        XCTAssertTrue(reply.waitForExistence(timeout: 12))
        XCTAssertFalse(app.alerts.firstMatch.exists)
        XCTAssertTrue(title.exists)
    }

    @MainActor
    func checkChatMenus(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        let more = app.buttons["chat.more"].firstMatch
        XCTAssertTrue(more.waitForExistence(timeout: 6))
        more.tap()
        func action(_ id: String, _ title: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", id, title)).firstMatch
        }
        XCTAssertTrue(action("chat.more.info", "Info").waitForExistence(timeout: 5))
        shot("Chat menu")
        let browser = action("chat.more.browser", "Watch Browser")
        let screen = action("chat.more.screen", "View Screen")
        XCTAssertTrue(browser.exists && screen.exists)
        XCTAssertLessThan(browser.frame.midY, screen.frame.midY)
        XCTAssertLessThan(screen.frame.midY, action("chat.more.pin", "Unpin").frame.midY)
        let outside = app.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.55))
        if app.frame.width < 600 {
            app.buttons["Inspector"].firstMatch.tap()
        } else {
            outside.tap()
            app.buttons["chat.inspector"].firstMatch.tap()
        }
        XCTAssertTrue(app.buttons["Library"].firstMatch.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["Files"].firstMatch.exists)
        XCTAssertTrue(app.buttons["Changes"].firstMatch.exists)
        XCTAssertFalse(app.buttons["Chat Info"].firstMatch.exists)
        shot("Inspector menu")
        outside.tap()
        composer.tap()
        dismissKeyboardTutorial(app)
        composer.typeText("Keep my draft")
        let question = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Question 3 in this synthetic chat'")).firstMatch
        XCTAssertTrue(question.waitForExistence(timeout: 5))
        for choice in ["Cancel", "Insert"] {
            question.press(forDuration: 0.8)
            let reuse = action("message.useInDraft", "Use in Draft…")
            XCTAssertTrue(reuse.waitForExistence(timeout: 4))
            shot("Message menu")
            reuse.tap()
            let alert = app.alerts["Insert into draft?"]
            XCTAssertTrue(alert.waitForExistence(timeout: 4))
            alert.buttons[choice].tap()
            let expected = choice == "Cancel" ? "Keep my draft" : "Keep my draft\nQuestion 3"
            XCTAssertTrue((composer.value as? String)?.hasPrefix(expected) == true)
        }
    }
}
