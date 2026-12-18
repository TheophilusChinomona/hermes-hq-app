import UIKit
import XCTest

extension PhoneDock {
    /// Begin and end on More. The caller checks that the original chat draft survives.
    @MainActor
    func checkUsagePlacement(_ app: XCUIApplication, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let all = app.descendants(matching: .any)
        let gear = app.buttons["more.settings"].firstMatch
        let rings = app.buttons["more.usage.stack"].firstMatch
        let toggle = app.switches["settings.usage-placement"].firstMatch
        func tap(_ element: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(element.wait(for: \.isHittable, toEqual: true, timeout: 6), file: file, line: line)
            element.tap()
        }
        func tab(_ title: String) {
            tap(app.buttons[phone ? "tab-" + title.lowercased() : title].firstMatch)
            if title == "Bots", !app.buttons["bots.search"].firstMatch.isHittable,
               app.navigationBars.buttons["BackButton"].firstMatch.isHittable {
                tap(app.navigationBars.buttons["BackButton"].firstMatch)
            }
        }
        func setPlacement(_ onLists: Bool) {
            let appearance = app.navigationBars["Appearance"].firstMatch
            XCTAssertTrue(appearance.waitForExistence(timeout: 6))
            if onLists { revealPageAction(toggle, in: app) }
            XCTAssertTrue(toggle.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertTrue(toggle.label.contains("Usage on Bots & Sessions"), toggle.label)
            XCTAssertEqual(toggle.value as? String, onLists ? "0" : "1")
            toggle.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
                .withOffset(CGVector(dx: -26, dy: 0)).tap()
            XCTAssertEqual(toggle.value as? String, onLists ? "1" : "0")
            if onLists { shot("Usage placement in Appearance") }
            // Exercise the default Sessions header with both Search and New Chat.
            // The rest of the More fixture uses the optional bottom search field.
            let inputs = app.switches["settings.page-input"].firstMatch
            revealPageAction(inputs, in: app)
            inputs.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
                .withOffset(CGVector(dx: -26, dy: 0)).tap()
            XCTAssertEqual(inputs.value as? String, onLists ? "0" : "1")
            tap(appearance.buttons["settings.close"].firstMatch)
            XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 6))
        }
        func checkList(_ title: String) {
            tab(title)
            XCTAssertTrue(rings.wait(for: \.isHittable, toEqual: true, timeout: 8), title)
            XCTAssertEqual(rings.label, "Usage limits")
            XCTAssertTrue((rings.value as? String ?? "").contains("72% left"))
            XCTAssertGreaterThanOrEqual(rings.frame.width, 44)
            XCTAssertGreaterThanOrEqual(rings.frame.height, 44)
            let bar = app.navigationBars[title].firstMatch
            let heading = bar.staticTexts[title].firstMatch
            let gateway = bar.staticTexts["gateway-name"].firstMatch
            XCTAssertTrue(heading.waitForExistence(timeout: 4), title)
            XCTAssertTrue(gateway.exists, title)
            XCTAssertLessThanOrEqual(heading.frame.maxX, rings.frame.minX)
            XCTAssertLessThanOrEqual(gateway.frame.maxX, rings.frame.minX)
            let compact = phone || bar.frame.width < 408
            let actions = title == "Bots" ? ["bots.search", compact ? "bots.actions" : "bots.compose"]
                                          : ["sessions.search", "sessions.compose"]
            for id in actions {
                let action = app.buttons[id].firstMatch
                XCTAssertTrue(action.isHittable, id)
                XCTAssertLessThanOrEqual(rings.frame.maxX, action.frame.minX, id)
            }
            tap(rings)
            let provider = app.buttons["more.usage.provider.openai"].firstMatch
            XCTAssertTrue(provider.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertTrue(provider.label.contains("72% left"))
            XCTAssertTrue(app.buttons["more.usage.provider.anthropic"].firstMatch.exists)
            tap(app.buttons["sheet.close"].firstMatch)
            XCTAssertTrue(provider.waitForNonExistence(timeout: 5))
            shot("Usage rings on " + title)
            if title == "Bots", !phone, compact {
                tap(app.buttons["bots.actions"].firstMatch)
                XCTAssertTrue(app.buttons["All Chats"].firstMatch.waitForExistence(timeout: 4))
                XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Filter and Sort'")).firstMatch.exists)
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.7)).tap()
            }
        }

        XCTAssertTrue(rings.wait(for: \.isHittable, toEqual: true, timeout: 8))
        tap(gear)
        tap(app.buttons["settings.appearance-row"].firstMatch)
        setPlacement(true)
        XCTAssertTrue(rings.waitForNonExistence(timeout: 5))
        checkList("Bots")
        checkList("Sessions")
        tab("More")
        XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(rings.exists)

        let field = all["more.search.field"].firstMatch
        for _ in 0..<4 where !field.isHittable {
            app.collectionViews["more.list"].firstMatch.swipeDown()
            if field.waitForExistence(timeout: 1) { break }
        }
        tap(field)
        field.typeText("usage rings")
        tap(all["more.result.settings.app:usage-placement"].firstMatch)
        setPlacement(false)
        XCTAssertTrue(rings.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(field.value as? String, "usage rings")
        tap(app.buttons["more.search.cancel"].firstMatch)
        for title in ["Bots", "Sessions"] {
            tab(title)
            XCTAssertTrue(app.collectionViews[title.lowercased() + ".list"].firstMatch.waitForExistence(timeout: 6))
            XCTAssertFalse(rings.exists)
            if !phone && title == "Bots" {
                XCTAssertTrue(app.buttons["bots.compose"].firstMatch.isHittable)
                XCTAssertTrue(app.buttons["bots.all-chats"].firstMatch.isHittable)
            }
        }
        tab("More")
        XCTAssertTrue(rings.wait(for: \.isHittable, toEqual: true, timeout: 6))
    }
}
