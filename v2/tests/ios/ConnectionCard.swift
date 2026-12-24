import XCTest

extension PhoneDock {
    /// A Bot asks for an app in a chat. One tap opens the sign-in, and the Bot carries on by itself.
    @MainActor func checkConnectionCard(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 12), "Missing control", file: file, line: line)
            item.tap()
        }
        func say(_ text: String) {
            tap(composer)
            composer.typeText(text)
            tap(app.buttons["composer.send"])
        }
        func text(_ words: String) -> XCUIElement {
            all.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
        }
        /// The system asks before it shows a sign-in page, then the page has its own close button.
        func finishSignIn(_ name: String) {
            let allow = system.alerts.buttons["Continue"].firstMatch
            XCTAssertTrue(allow.waitForExistence(timeout: 15))
            allow.tap()
            // The page belongs to the system browser, outside the app's own tree.
            let page = XCUIApplication(bundleIdentifier: "com.apple.SafariViewService")
            let named = NSPredicate(format: "label IN {'Close', 'Cancel', 'Done'}")
            let closes = [page, app].map { $0.buttons.matching(named).firstMatch }
            var close: XCUIElement?
            for _ in 0..<20 where close == nil {
                close = closes.first { $0.waitForExistence(timeout: 1) && $0.isHittable }
            }
            XCTAssertNotNil(close, "Missing the sign-in page's close button")
            shot(name)
            close?.tap()
        }

        say("Am I free on Friday?")
        let connect = app.buttons["connection-card.connect-googlecalendar"].firstMatch
        let skip = app.buttons["connection-card.skip-googlecalendar"].firstMatch
        XCTAssertTrue(connect.wait(for: \.isHittable, toEqual: true, timeout: 12))
        XCTAssertEqual(connect.label, "Connect")
        XCTAssertEqual(skip.label, "Not now")
        XCTAssertGreaterThanOrEqual(connect.frame.height, 44)
        XCTAssertEqual(connect.frame.width, skip.frame.width, accuracy: 1)
        XCTAssertLessThan(connect.frame.maxY, composer.frame.minY)
        XCTAssertFalse(system.alerts.firstMatch.exists, "Nothing opens before the tap")
        XCTAssertTrue(text("Via Nous").exists)
        shot("Connection card")
        tap(connect)
        finishSignIn("Connection sign-in")
        XCTAssertTrue(connect.waitForNonExistence(timeout: 12))
        XCTAssertTrue(text("Google Calendar connected").waitForExistence(timeout: 8))
        XCTAssertTrue(text("1:30 to 4:00").waitForExistence(timeout: 8))
        shot("Connection finished")

        say("Share the plan")
        let slack = app.buttons["connection-card.connect-slack"].firstMatch
        XCTAssertTrue(slack.wait(for: \.isHittable, toEqual: true, timeout: 12))
        XCTAssertTrue(app.buttons["connection-card.connect-notion"].firstMatch.isHittable)
        shot("Several connections")
        tap(app.buttons["connection-card.continue"].firstMatch)
        XCTAssertTrue(slack.waitForNonExistence(timeout: 8))
        XCTAssertTrue(text("leave that for now").waitForExistence(timeout: 8))

        say("Use my notes")
        let link = app.buttons["connection-card.connect-link"].firstMatch
        XCTAssertTrue(link.wait(for: \.isHittable, toEqual: true, timeout: 12))
        XCTAssertTrue(text("Connect Notion").exists)
        XCTAssertTrue(text("Via Composio").exists)
        shot("Sign-in link")
    }
}
