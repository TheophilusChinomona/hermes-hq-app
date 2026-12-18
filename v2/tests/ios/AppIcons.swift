import XCTest

extension PhoneDock {
    @MainActor
    func checkAppIcons(_ app: XCUIApplication, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        func open(_ id: String) {
            let item = all[id].firstMatch
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 8), id)
            item.tap()
        }

        let phone = app.frame.width < 600
        if phone {
            open("tab-more")
            XCTAssertTrue(all["more.search.field"].firstMatch.waitForExistence(timeout: 6))
        } else {
            let back = app.buttons["BackButton"].firstMatch
            if back.isHittable { back.tap() }
            app.buttons["More"].firstMatch.tap()
        }
        if app.buttons["more.settings"].exists {
            open("more.settings")
        } else {
            let settings = all["more-row-settings"].firstMatch
            for _ in 0..<8 where !settings.isHittable { app.swipeUp(velocity: .slow) }
            open("more-row-settings")
        }
        open("settings.appearance-row")
        let list = all["settings.appearance-list"].firstMatch
        XCTAssertTrue(list.waitForExistence(timeout: 6))
        for _ in 0..<6 where !all["settings.app-icon"].firstMatch.isHittable {
            list.swipeUp(velocity: .slow)
        }
        XCTAssertFalse(all["theme.topEdge"].firstMatch.exists)
        XCTAssertFalse(app.staticTexts["Top Edge"].exists)
        open("settings.app-icon")
        let primary = app.buttons["app-icon.AppIcon"]
        XCTAssertTrue(primary.waitForExistence(timeout: 6))
        XCTAssertEqual(primary.label, "HQ Bot")
        XCTAssertTrue(primary.isSelected)
        for title in ["Lagoon", "Mint", "Ember", "Rose", "Slate", "Halo"] {
            let tile = app.buttons["app-icon.AppIcon-" + title]
            XCTAssertEqual(tile.label, title)
            XCTAssertFalse(tile.isSelected)
        }
        shot("App Icon choices")
        open("app-icon.AppIcon-Lagoon")
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let ok = system.alerts.buttons["OK"].firstMatch
        if ok.waitForExistence(timeout: 4) { ok.tap() }
        XCTAssertFalse(app.alerts["Couldn’t Change the Icon"].exists)
        let lagoon = app.buttons["app-icon.AppIcon-Lagoon"]
        XCTAssertTrue(lagoon.isSelected)
        XCTAssertFalse(primary.isSelected)
        shot("Lagoon selected")
        let look = app.segmentedControls["app-icon.look"].firstMatch
        for mode in ["Dark", "Light", "System"] {
            let option = look.buttons[mode]
            option.tap()
            if ok.waitForExistence(timeout: 4) { ok.tap() }
            XCTAssertFalse(app.alerts["Couldn’t Change the Icon"].exists)
            XCTAssertTrue(option.isSelected)
            XCTAssertTrue(lagoon.isSelected)
            shot(mode + " icon")
        }

        if !phone {
            open("app-icon.AppIcon")
            if ok.waitForExistence(timeout: 4) { ok.tap() }
            XCTAssertTrue(primary.wait(for: \.isSelected, toEqual: true, timeout: 6))
            XCTAssertFalse(lagoon.isSelected)
            return
        }
        // Reopen through direct search. The new page reads the choice from iOS.
        for title in ["App Icon", "Appearance"] {
            let bar = app.navigationBars[title]
            XCTAssertTrue(bar.waitForExistence(timeout: 6))
            bar.buttons.element(boundBy: 0).tap()
        }
        let settings = app.navigationBars["Settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 6))
        if app.buttons["settings.close"].exists {
            open("settings.close")
        } else {
            settings.buttons.element(boundBy: 0).tap()
        }
        let field = all["more.search.field"].firstMatch
        open("more.search.field")
        dismissKeyboardTutorial(app)
        field.typeText("lagoon")
        open("more.result.settings.app:app-icon")
        XCTAssertTrue(lagoon.wait(for: \.isSelected, toEqual: true, timeout: 6))
    }
}
