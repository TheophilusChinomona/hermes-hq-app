import XCTest

extension PhoneDock {
    @MainActor func checkLinkedBots(_ app: XCUIApplication, shot: (String) -> Void) throws {
        let stress = app.launchArguments.contains("-HQDemoLinkedStress")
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
        let actions = all.matching(NSPredicate(format: "identifier == 'bots.actions' OR identifier == 'bots.compose'")).firstMatch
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
        let send = app.buttons["bots.linked.send"].firstMatch
        let latest = "All clear — nothing urgent right now."
        let draft = "Save the sensor readings for Friday"
        expectText(latest)
        if stress {
            let chat = item("chat")
            let end = all.matching(NSPredicate(format: "label == %@", latest)).firstMatch
            XCTAssertTrue(end.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertTrue(composer.isHittable)
            XCTAssertEqual(send.label, "Send")
            XCTAssertFalse(send.isEnabled)
            for _ in 0..<5 { chat.swipeDown(velocity: .fast) }
            XCTAssertFalse(end.exists && end.isHittable)
            let reviews = all.matching(NSPredicate(format: "label BEGINSWITH 'Review '"))
            let visible = try XCTUnwrap(reviews.allElementsBoundByIndex.first(where: { $0.isHittable }))
            let number = try XCTUnwrap(visible.label.split(separator: " ").dropFirst().first)
            let row = try XCTUnwrap(Int(number))
            XCTAssertLessThan(row, 980)
            print("Linked scroll reached row \(row) of 1000")
            shot("Linked earlier messages")
            for _ in 0..<10 {
                if end.exists && end.isHittable { break }
                chat.swipeUp(velocity: .fast)
            }
            // The latest label can be hittable a few rows before the bottom of the scroll view.
            chat.swipeUp(velocity: .fast)
            XCTAssertTrue(end.wait(for: \.isHittable, toEqual: true, timeout: 5))
            if app.launchArguments.contains("-HQA11yAudit") {
                let probe = app.staticTexts["debug.a11y"].firstMatch
                XCTAssertTrue(probe.waitForExistence(timeout: 5))
                let raw = try XCTUnwrap(probe.value as? String)
                let audit = try JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any]
                let settings = try XCTUnwrap(audit?["settings"] as? [String: String])
                XCTAssertEqual(settings["size"], "UICTContentSizeCategoryXXXL")
                for flag in ["reduceMotion", "reduceTransparency", "contrast"] {
                    XCTAssertEqual(settings[flag], "1", flag)
                }
                print("Linked accessibility overrides verified")
            }
        }
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Check triage")
        XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        tap(send)
        if stress {
            // A reply can extend below the keyboard on a small phone. Observe the live status
            // here and require actual interleaved updates in the app's timing report.
            expectText("Waiting for a reply.")
            tap(composer)
            composer.typeText(draft)
            XCTAssertEqual(composer.value as? String, draft)
            XCTAssertEqual(composer.label, "Message", "The field needs a name while editing")
            XCTAssertFalse(send.isEnabled)
            if let keyboard = app.keyboards.allElementsBoundByIndex.first {
                XCTAssertLessThanOrEqual(composer.frame.maxY, keyboard.frame.minY + 1)
            }
            shot("Linked draft during updates")
            XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: true, timeout: 25))
            XCTAssertEqual(composer.value as? String, draft)
            item("chat").swipeUp(velocity: .fast)
        }
        expectText("Triage checked on Home Server.")
        shot("Linked conversation")
        func leaveChat() {
            let back = app.navigationBars.buttons["BackButton"].firstMatch
            let dismiss = app.navigationBars.buttons["Close"].firstMatch
            if back.isHittable { back.tap() }
            else if dismiss.isHittable { dismiss.tap() }
            else if !actions.isHittable { tap(app.navigationBars.buttons.element(boundBy: 0)) }
        }
        leaveChat()
        tap(maple)
        expectText("Sketch is ready.")
        expectText("This gateway hasn’t granted permission to send messages.")
        if stress {
            XCTAssertFalse(send.isEnabled)
            XCTAssertNotEqual(composer.value as? String, draft)
        }
        leaveChat()
        if stress {
            tap(app.buttons["bots.search"].firstMatch)
            let search = all["bots.search.field"].firstMatch
            XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
            search.typeText("Ivy")
            XCTAssertTrue(maple.waitForNonExistence(timeout: 5))
            tap(ivy)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 12))
            XCTAssertEqual(composer.value as? String, draft)
            try app.performAccessibilityAudit(for: .sufficientElementDescription) { issue in
                // Limit the check to this workflow, excluding the system keyboard and adjacent iPad panes.
                issue.element?.identifier.hasPrefix("bots.linked.") != true
            }
            print("Linked accessibility descriptions checked")
            leaveChat()
            let cancel = app.buttons["bots.search.cancel"].firstMatch
            if cancel.isHittable {
                print("Linked search still active on return")
                tap(cancel)
            }
        }
        picker()
        select(item("all."))
        select(item("toggle.", ".ivy"))
        tap(close)
        XCTAssertTrue(ivy.waitForNonExistence(timeout: 5))
        XCTAssertFalse(maple.exists)
    }
}
