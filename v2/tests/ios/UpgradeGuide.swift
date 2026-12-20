import XCTest

extension PhoneDock {
    @MainActor
    func checkWelcomeGuide(_ app: XCUIApplication, shot: (String) -> Void) {
        let link = app.buttons["hq2.open"].firstMatch
        for _ in 0..<4 where !link.isHittable { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(link.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertEqual(link.label, "HQ 2 guide")
        XCTAssertGreaterThanOrEqual(link.frame.height, 44)
        link.tap()
        let next = app.buttons["hq2.next"]
        XCTAssertTrue(next.waitForExistence(timeout: 6))
        XCTAssertEqual(next.label, "Start guide")
        XCTAssertGreaterThanOrEqual(next.frame.height, 44)
        XCTAssertFalse(app.buttons["hq2.topic.import"].exists)
        shot("HQ 2 topics")
        app.buttons["hq2.topic.start"].tap()
        XCTAssertTrue(app.staticTexts["Keep your existing work"].waitForExistence(timeout: 5))
        XCTAssertEqual(app.buttons["hq2.topics"].label, "Topics")
        XCTAssertEqual(app.buttons["hq2.close"].label, "Close")
        shot("HQ 2 first topic")
        next.tap()
        XCTAssertTrue(app.staticTexts["Reconnect to your Bots"].waitForExistence(timeout: 5))
        app.buttons["hq2.close"].tap()
        XCTAssertTrue(next.waitForNonExistence(timeout: 5))
        XCTAssertFalse(app.textFields["sign-in-address"].exists)
    }

    @MainActor
    func checkUpgradeGuide(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let all = app.descendants(matching: .any)
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 7), file: file, line: line)
            item.tap()
        }
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Keep this sample")
        dismissMarketplaceKeyboard(app)
        if !phone, app.buttons["BackButton"].firstMatch.isHittable { app.buttons["BackButton"].firstMatch.tap() }
        tap(phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch)
        let list = app.collectionViews["more.list"].firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 7))
        let row = all["more-row-hq2-guide"].firstMatch
        for _ in 0..<10 where !row.isHittable { list.swipeUp(velocity: .fast) }
        tap(row)
        let next = app.buttons["hq2.next"]
        XCTAssertTrue(next.waitForExistence(timeout: 6))
        XCTAssertEqual(next.label, "Resume guide")
        tap(next)
        XCTAssertTrue(app.staticTexts["Reconnect to your Bots"].waitForExistence(timeout: 5))
        tap(next)
        XCTAssertTrue(app.staticTexts["Find an old conversation"].waitForExistence(timeout: 5))
        tap(next)
        XCTAssertTrue(app.staticTexts["Put shortcuts where you want them"].waitForExistence(timeout: 5))
        tap(app.buttons["hq2.back"])
        XCTAssertTrue(app.staticTexts["Find an old conversation"].waitForExistence(timeout: 5))
        tap(app.buttons["hq2.topics"])
        tap(app.buttons["hq2.topic.start"])
        for _ in 0..<8 { tap(next) }
        XCTAssertTrue(app.staticTexts["Check delivery and recover safely"].waitForExistence(timeout: 5))
        XCTAssertEqual(next.label, "Finish")
        shot("HQ 2 recovery")
        tap(next)
        XCTAssertTrue(next.waitForNonExistence(timeout: 6))

        let field = all["more.search.field"].firstMatch
        for _ in 0..<8 where !field.isHittable { list.swipeDown(velocity: .fast) }
        tap(field)
        field.typeText("walkthrough")
        tap(all["more.result.goTo.hq2-guide"].firstMatch)
        XCTAssertTrue(next.waitForExistence(timeout: 6))
        XCTAssertEqual(next.label, "Start guide")
        tap(app.buttons["hq2.close"])
        tap(app.buttons["more.search.cancel"])
        tap(app.buttons["more.settings"])
        let about = app.buttons["settings.about"]
        for _ in 0..<8 where !about.isHittable { all["settings.list"].firstMatch.swipeUp(velocity: .slow) }
        tap(about)
        tap(app.buttons["about.whats-new"])
        shot("HQ 2 update")
        tap(app.buttons["hq2.open"])
        XCTAssertTrue(next.waitForExistence(timeout: 5))
        tap(app.buttons["hq2.close"])
        tap(app.buttons["whats-new.close"])
        tap(app.buttons["settings.close"])
        tap(phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch)
        if !composer.exists || app.buttons["chat.start.bot"].firstMatch.exists {
            tap(app.cells["bot-tile-default"].firstMatch)
        }
        XCTAssertTrue(composer.waitForExistence(timeout: 6))
        XCTAssertEqual(composer.value as? String, "Keep this sample")
    }
}
