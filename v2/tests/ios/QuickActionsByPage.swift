import XCTest

extension PhoneDock {
    // An iPhone SE can expose two points of a row and mark it hittable even
    // though the switch itself is still below the edge of the sheet.
    @MainActor
    func revealPageAction(_ row: XCUIElement, in app: XCUIApplication) {
        let list = app.descendants(matching: .any)["settings.appearance-list"].firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 6))
        let bottom = min(list.frame.maxY, app.frame.maxY)
        for _ in 0..<7 {
            if row.isHittable, row.frame.height >= 30, row.frame.maxY <= bottom - 8 { return }
            let start = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.76))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -180)),
                        withVelocity: 300, thenHoldForDuration: 0.2)
        }
        XCTFail("Could not reveal the full quick action row")
    }

    /// Run after the toggle scenario has created a Jobs draft and chosen Ivy as the Main Bot.
    @MainActor
    func checkQuickActionsByPage(_ app: XCUIApplication, draft: String, prompt: String,
                                 tab: (String, String) -> Void, choose: (String) -> Void, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        let settings = app.buttons["more.settings"].firstMatch
        let toggle = app.switches["settings.page-input"].firstMatch
        let jobs = all["jobs.capture.field"].firstMatch
        let find = all["jobs.search.field"].firstMatch
        let close = app.buttons["settings.close"].firstMatch
        func showOptions() {
            tab("more", "More")
            choose("more.settings")
            choose("settings.appearance-row")
            let target = app.buttons["settings.page-action.jobs"].firstMatch
            revealPageAction(target, in: app)
            XCTAssertEqual(toggle.label, "Show Quick Action Field")
            XCTAssertLessThan(toggle.frame.midY, target.frame.midY)
        }
        func pick(_ page: String, _ title: String) {
            choose("settings.page-action." + page)
            let option = app.buttons[title].firstMatch
            XCTAssertTrue(option.wait(for: \.isHittable, toEqual: true, timeout: 5), title)
            option.tap()
        }
        showOptions()
        shot("Quick actions by page")
        pick("jobs", "Search jobs")
        pick("sessions", "Hide field")
        close.tap()
        XCTAssertTrue(settings.waitForExistence(timeout: 6))
        tab("sessions", "Sessions")
        XCTAssertFalse(all["sessions.search.field"].firstMatch.exists)
        checkDockRim(app, visible: false)
        choose("sessions.search")
        choose("sessions.search.cancel")
        tab("jobs", "Jobs")
        XCTAssertTrue(find.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(jobs.exists)
        find.tap()
        find.typeText("review")
        shot("Search jobs above the tabs")
        choose("jobs.new")
        choose("jobs.capture.quick")
        XCTAssertTrue(jobs.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(jobs.value as? String, prompt)
        XCTAssertFalse(find.exists)
        choose("jobs.capture.close")
        XCTAssertTrue(find.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(find.value as? String, "review")
        choose("jobs.search.cancel")

        showOptions()
        pick("jobs", "Chat with Main Bot")
        close.tap()
        tab("jobs", "Jobs")
        let launch = app.buttons["jobs.openChat"].firstMatch
        XCTAssertTrue(launch.wait(for: \.label, toEqual: "Chat with Ivy", timeout: 6))
        shot("Chat with Ivy from Jobs")
        launch.tap()
        let chat = app.textViews["composer.text"].firstMatch
        XCTAssertTrue(chat.waitForExistence(timeout: 6))
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 6))
        XCTAssertEqual(chat.value as? String, draft)
    }
}
