import XCTest

extension PhoneDock {
    @MainActor
    func checkNewSessionDraft(_ app: XCUIApplication, shot: (String) -> Void) {
        let split = app.frame.width >= 768 && app.frame.height > 500
        let row = app.cells["session-row-weekly"]
        let recipient = app.buttons["chat.start.bot"].firstMatch
        let composer = app.textViews["composer.text"].firstMatch
        let project = app.buttons["chat.start.project"].firstMatch
        let first = app.buttons["chat.intro.starter.0"]
        func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(element.isHittable || element.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            element.tap()
        }
        func expect(_ name: String) {
            XCTAssertTrue(recipient.wait(for: \.label, toEqual: "Chat with " + name, timeout: 8))
            XCTAssertGreaterThanOrEqual(recipient.frame.height, 44)
            // XCTest can report a 44 pt frame as 43.99999999999994 after coordinate conversion.
            XCTAssertGreaterThanOrEqual(project.frame.height + 1e-9, 44)
            XCTAssertTrue(composer.isHittable)
            XCTAssertEqual(row.exists && row.isHittable, split)
            if split { XCTAssertLessThanOrEqual(row.frame.maxX, composer.frame.minX) }
        }
        if !split {
            XCTAssertFalse(recipient.exists)
            tap(app.buttons["sessions.compose"].firstMatch)
        }
        expect("Hermes")
        for index in 0..<3 {
            let item = app.buttons["chat.intro.starter.\(index)"]
            XCTAssertTrue(item.isHittable || item.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertGreaterThanOrEqual(item.frame.height, 44)
        }
        shot("New session with Main Bot")
        tap(first)
        dismissKeyboardTutorial(app)
        let draft = composer.value as? String ?? ""
        XCTAssertTrue(draft.hasPrefix("Help me plan today."))
        XCTAssertFalse(first.exists)
        XCTAssertTrue(app.buttons["composer.send"].isEnabled)
        if app.keyboards.firstMatch.exists {
            XCTAssertLessThanOrEqual(composer.frame.maxY, app.keyboards.firstMatch.frame.minY)
        }
        shot("Editable starter")
        tap(recipient)
        tap(app.buttons["Ivy"].firstMatch)
        expect("Ivy")
        XCTAssertNotEqual(composer.value as? String, draft)
        tap(project)
        tap(app.buttons["new-chat-project-Studio renovation"].firstMatch)
        XCTAssertTrue(first.wait(for: \.label, toEqual: "Pick the next step", timeout: 6))
        XCTAssertEqual(project.value as? String, "Studio renovation")
        shot("Project starter")
        tap(recipient)
        tap(app.buttons["Hermes"].firstMatch)
        expect("Hermes")
        XCTAssertEqual(composer.value as? String, draft)
        XCTAssertFalse(first.exists)
        // Continue into the existing folder picker regression.
        tap(project)
    }

    @MainActor
    func checkSessionDraftSearch(_ app: XCUIApplication, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            item.tap()
        }
        tap(phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch)
        if phone, !app.buttons["bots.mainBot"].firstMatch.isHittable {
            tap(app.navigationBars.buttons["BackButton"].firstMatch)
        }
        tap(app.buttons["bots.mainBot"].firstMatch)
        tap(app.buttons["Ask Every Time"].firstMatch)
        tap(phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch)
        let all = app.descendants(matching: .any)
        let search = all["more.search.field"].firstMatch
        tap(search)
        search.typeText("New Chat")
        tap(all["more.result.actions.new-chat"].firstMatch)
        let recipient = app.buttons["chat.start.bot"].firstMatch
        XCTAssertTrue(recipient.wait(for: \.label, toEqual: "Choose a Bot", timeout: 8))
        XCTAssertFalse(app.textViews["composer.text"].exists)
        shot("Choose a Bot from search")
        tap(recipient)
        tap(app.buttons["Ivy"].firstMatch)
        XCTAssertTrue(recipient.wait(for: \.label, toEqual: "Chat with Ivy", timeout: 8))
        XCTAssertTrue(app.textViews["composer.text"].firstMatch.isHittable)
    }
}
