import XCTest

extension PhoneDock {
    @MainActor
    func checkGBrain(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        let phone = app.frame.width < 600
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        func element(_ id: String) -> XCUIElement { all[id].firstMatch }
        func action(_ id: String, _ label: String) -> XCUIElement {
            app.buttons.matching(NSPredicate(format: "identifier == %@ OR label == %@", id, label)).firstMatch
        }
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            guard item.wait(for: \.isHittable, toEqual: true, timeout: 8) else {
                shot("GBrain failure")
                return XCTFail("Could not reach \(item)", file: file, line: line)
            }
            item.tap()
        }
        let first = element("gbrain.source.0")
        let back = app.navigationBars.buttons["BackButton"].firstMatch
        let close = app.buttons["sheet.close"].firstMatch
        let message = all.matching(NSPredicate(format: "label CONTAINS 'The Atlas demo starts'")).firstMatch
        guard message.waitForExistence(timeout: 8) else { shot("GBrain chat"); return XCTFail("Missing fixture message") }
        message.press(forDuration: 0.8)
        tap(action("message.saveGBrain", "Save to GBrain"))
        let review = element("gbrain.review")
        XCTAssertTrue(review.waitForExistence(timeout: 8))
        XCTAssertEqual(review.label, "Save Private Fact")
        shot("GBrain save")
        tap(review)
        tap(app.alerts.buttons["Save Private Fact"].firstMatch)
        XCTAssertTrue(element("gbrain.receipt").waitForExistence(timeout: 8))
        tap(close)
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Keep my draft")
        tap(app.buttons["composer.plus"])
        tap(action("composer.plus.gbrain", "Ask GBrain"))
        let question = app.textFields["gbrain.search"].firstMatch
        tap(question)
        question.typeText("Why did we move the Atlas launch?\n")
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'The Atlas demo starts'")).firstMatch.isHittable)
        shot("GBrain ask")
        tap(first)
        XCTAssertTrue(app.staticTexts["Schedule approved."].firstMatch.waitForExistence(timeout: 8))
        shot("GBrain source")
        tap(back)
        tap(element("gbrain.draft"))
        tap(app.alerts.buttons["Cancel"].firstMatch)
        XCTAssertEqual(composer.value as? String, "Keep my draft")

        dismissKeyboardTutorial(app)
        dismissMarketplaceKeyboard(app)
        if !phone, app.buttons["BackButton"].firstMatch.isHittable {
            app.buttons["BackButton"].firstMatch.tap()
        }
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        tap(more)
        let id = "plugin-page.hermes-hq-gbrain"
        let row = element("more-row-" + id)
        let list = app.collectionViews["more.list"].firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 8))
        for _ in 0..<10 where !row.isHittable { list.swipeUp(velocity: .slow) }
        tap(row)
        XCTAssertTrue(first.waitForExistence(timeout: 10))
        shot("GBrain browse")
        tap(app.buttons["Facts"].firstMatch)
        let edit = element("gbrain.correct.0")
        tap(edit)
        let fact = element("gbrain.fact")
        XCTAssertTrue(app.navigationBars["Correct Fact"].waitForExistence(timeout: 6))
        XCTAssertTrue((fact.value as? String)?.contains("The Atlas demo starts") == true)
        XCTAssertFalse(app.segmentedControls.buttons["Shared"].firstMatch.exists)
        shot("GBrain correct")
        tap(fact)
        fact.typeText(" Bring slides. ")
        // The tablet's form sheet recenters as the software keyboard closes.
        let keyboard = app.keyboards.firstMatch
        if !phone && keyboard.buttons["Hide keyboard"].firstMatch.isHittable {
            keyboard.buttons["Hide keyboard"].firstMatch.tap()
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        } else if !review.isHittable {
            dismissMarketplaceKeyboard(app)
        }
        XCTAssertTrue(review.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        tap(review)
        let confirm = app.alerts.buttons["Save Correction"].firstMatch
        if !phone && !confirm.waitForExistence(timeout: 3) && !app.alerts.firstMatch.exists {
            tap(review)
        }
        tap(confirm)
        XCTAssertTrue(element("gbrain.receipt").waitForExistence(timeout: 8))
        tap(app.navigationBars.buttons["Done"].firstMatch)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'Bring slides'")).firstMatch.waitForExistence(timeout: 8))
        shot("GBrain facts")
        tap(back)
        let field = element("more.search.field")
        tap(field)
        field.typeText("GBrain")
        tap(element("more.result.goTo." + id))
        XCTAssertTrue(element("gbrain.search").waitForExistence(timeout: 8))
        tap(back)
        if app.buttons["more.search.cancel"].isHittable { tap(app.buttons["more.search.cancel"]) }
        if phone {
            for _ in 0..<10 where !row.isHittable { list.swipeUp(velocity: .slow) }
            row.swipeLeft()
            tap(app.buttons["Pin"].firstMatch)
            tap(app.buttons["tab-page-" + id])
        } else {
            tap(app.buttons["more.settings"])
            tap(app.buttons["settings.edit-tabs"])
            let pin = element("tab-order.page." + id)
            for _ in 0..<16 where !pin.isHittable { app.swipeUp(velocity: .slow) }
            tap(pin)
            if app.buttons["Replace Jobs"].firstMatch.waitForExistence(timeout: 3) {
                tap(app.buttons["Replace Jobs"].firstMatch)
            }
            tap(app.buttons["settings.close"])
            tap(app.buttons["GBrain"].firstMatch)
        }
        XCTAssertTrue(element("gbrain.search").waitForExistence(timeout: 8))
        shot("GBrain pinned")
    }
}
