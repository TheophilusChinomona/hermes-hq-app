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
        let empty = Bundle(for: PhoneDock.self).url(forResource: "usage-empty", withExtension: "txt") != nil
        var slowPicker = !empty && Bundle(for: PhoneDock.self).url(forResource: "usage-placement", withExtension: "txt") != nil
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
            // Only the full More suite opts into the bottom field. The focused
            // tests leave all other installation defaults untouched.
            if Bundle(for: PhoneDock.self).url(forResource: "usage-placement", withExtension: "txt") == nil {
                let inputs = app.switches["settings.page-input"].firstMatch
                revealPageAction(inputs, in: app)
                inputs.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
                    .withOffset(CGVector(dx: -26, dy: 0)).tap()
                XCTAssertEqual(inputs.value as? String, onLists ? "0" : "1")
            }
            tap(appearance.buttons["settings.close"].firstMatch)
            XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 6))
        }
        func checkButton(_ title: String) {
            XCTAssertTrue(rings.wait(for: \.isHittable, toEqual: true, timeout: 8), title)
            XCTAssertEqual(rings.label, "Usage limits")
            if !empty {
                let reading = app.buttons.matching(NSPredicate(
                    format: "identifier == %@ AND value CONTAINS %@", "more.usage.stack", "72% left"))
                XCTAssertTrue(reading.firstMatch.waitForExistence(timeout: 8), title)
            }
            // XCTest sometimes reports a 44 pt frame as 43.99999999999997 after conversion.
            XCTAssertGreaterThanOrEqual(rings.frame.width + 1e-9, 44)
            XCTAssertGreaterThanOrEqual(rings.frame.height + 1e-9, 44)
        }
        func checkPanel() {
            tap(rings)
            let provider = app.buttons["more.usage.provider.openai"].firstMatch
            let close = app.buttons["sheet.close"].firstMatch
            if empty {
                let message = app.staticTexts["No usage reported"].firstMatch
                XCTAssertTrue(message.waitForExistence(timeout: 12))
                XCTAssertFalse(provider.exists)
                tap(app.buttons["more.usage.refresh"].firstMatch)
                XCTAssertTrue(message.waitForExistence(timeout: 12))
            } else {
                XCTAssertTrue(provider.wait(for: \.isHittable, toEqual: true, timeout: 6))
                XCTAssertTrue(provider.label.contains("72% left"))
                tap(provider)
                let session = all.matching(NSPredicate(format:
                    "identifier BEGINSWITH %@ AND label CONTAINS %@", "more.usage.window.", "72% left")).firstMatch
                XCTAssertTrue(session.waitForExistence(timeout: 6))
                XCTAssertFalse(session.label.contains("used"), session.label)
                shot("Expanded allowance left")
                tap(provider)
                let anthropic = app.buttons["more.usage.provider.anthropic"].firstMatch
                if slowPicker {
                    // The cold Codex reading arrives while Google is still loading.
                    // Claude should display a note without a tappable percentage.
                    let codex = app.buttons["more.usage.provider.openai-codex"].firstMatch
                    XCTAssertTrue(codex.waitForExistence(timeout: 5))
                    XCTAssertTrue(codex.label.contains("63% left"))
                    let unavailable = all.matching(NSPredicate(format: "label CONTAINS %@", "Limits unavailable")).firstMatch
                    XCTAssertTrue(unavailable.waitForExistence(timeout: 5))
                    XCTAssertFalse(anthropic.exists)
                    let google = app.buttons["more.usage.provider.google"].firstMatch
                    let refresh = app.buttons["more.usage.refresh"].firstMatch
                    XCTAssertFalse(google.exists)
                    XCTAssertTrue(refresh.exists && !refresh.isEnabled)
                    shot("Usage before the slow provider responds")
                    releaseUsagePicker()
                    slowPicker = false
                    XCTAssertTrue(google.waitForExistence(timeout: 5))
                    XCTAssertTrue(google.label.contains("60.6% left"))
                    XCTAssertTrue(provider.label.contains("72% left"))
                    XCTAssertTrue(refresh.wait(for: \.isEnabled, toEqual: true, timeout: 5))
                    shot("Usage after the slow provider responds")
                    tap(refresh)
                }
                XCTAssertTrue(anthropic.waitForExistence(timeout: 5))
                XCTAssertTrue(anthropic.label.contains("19% left"))
            }
            tap(close)
            XCTAssertTrue(close.waitForNonExistence(timeout: 5))
        }
        func checkList(_ title: String) {
            tab(title)
            checkButton(title)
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
            checkPanel()
            shot("Usage rings on " + title)
            if title == "Bots", !phone, compact {
                tap(app.buttons["bots.actions"].firstMatch)
                XCTAssertTrue(app.buttons["All Chats"].firstMatch.waitForExistence(timeout: 4))
                XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Filter and Sort'")).firstMatch.exists)
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.88, dy: 0.7)).tap()
            }
        }

        func showUsed() {
            let field = all["more.search.field"].firstMatch
            for _ in 0..<4 where !field.isHittable {
                app.collectionViews["more.list"].firstMatch.swipeDown()
            }
            tap(field)
            field.typeText("usage bars")
            tap(all["more.result.settings.app:usage-bars"].firstMatch)
            let bars = app.buttons["settings.usage-bars"].firstMatch
            XCTAssertTrue(bars.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertEqual(bars.value as? String, "Show Left")
            tap(bars)
            tap(app.buttons["Show Used"].firstMatch)
            XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier == %@ AND value == %@", "settings.usage-bars", "Show Used")).firstMatch.waitForExistence(timeout: 5))
            shot("Allowance setting")
            tap(app.navigationBars["Appearance"].buttons["settings.close"].firstMatch)
            tap(app.buttons["more.search.cancel"].firstMatch)
            let switched = app.buttons.matching(NSPredicate(
                format: "identifier == %@ AND value CONTAINS %@", "more.usage.stack", "28% used"))
            XCTAssertTrue(switched.firstMatch.waitForExistence(timeout: 6))
        }

        if Bundle(for: PhoneDock.self).url(forResource: "limits", withExtension: "txt") != nil {
            let favorites = all["more-row-quick-actions"].firstMatch
            for _ in 0..<5 where !favorites.isHittable { app.collectionViews["more.list"].firstMatch.swipeUp() }
            tap(favorites)
            tap(app.buttons["quick-actions.add"].firstMatch)
            let search = app.searchFields.firstMatch
            tap(search)
            search.typeText("Limits")
            let add = app.buttons["Add Limits"].firstMatch
            let found = add.waitForExistence(timeout: 4)
            shot("Limits gallery")
            XCTAssertTrue(found)
            guard found else { return }
            tap(add)
            guard add.waitForNonExistence(timeout: 6) else {
                shot("Limits gallery after Add")
                return XCTFail("Adding the Limits card did not close the gallery.")
            }
            let grid = app.collectionViews["quick-actions.grid"].firstMatch
            let tile = all.matching(NSPredicate(format: "label BEGINSWITH %@", "Limits")).firstMatch
            func checkTile(_ expected: String, shotName name: String) {
                XCTAssertTrue(grid.wait(for: \.isHittable, toEqual: true, timeout: 6))
                for _ in 0..<6 where !tile.isHittable { grid.swipeUp() }
                guard tile.wait(for: \.isHittable, toEqual: true, timeout: 6) else {
                    shot("Limits missing")
                    return XCTFail("New Limits card missing from Favorites. \(grid.debugDescription)")
                }
                let reading = NSPredicate(format: "value CONTAINS %@", expected)
                let loaded = expectation(for: reading, evaluatedWith: tile)
                let result = XCTWaiter.wait(for: [loaded], timeout: 12)
                shot(name)
                XCTAssertEqual(result, .completed, tile.debugDescription)
            }
            checkTile("58% left", shotName: "Limits tile")
            let leftValue = tile.value as? String
            XCTAssertTrue(leftValue?.contains("resets ") == true)
            tap(tile)
            let sheet = app.navigationBars.matching(identifier: "Usage & Limits")
            let opened = sheet.firstMatch.waitForExistence(timeout: 6)
            shot("Limits sheet")
            XCTAssertTrue(opened)
            XCTAssertEqual(sheet.count, 1)
            XCTAssertFalse(app.buttons["usage.report"].exists)
            XCTAssertTrue(all["usage.list"].firstMatch.waitForExistence(timeout: 6))
            tap(app.buttons["sheet.close"].firstMatch)
            XCTAssertTrue(sheet.firstMatch.waitForNonExistence(timeout: 6))
            XCTAssertTrue(tile.isHittable)
            tap(app.navigationBars.buttons["BackButton"].firstMatch)
            XCTAssertTrue(gear.waitForExistence(timeout: 6))

            // Changing the preference must update the same saved card and its VoiceOver value.
            showUsed()
            for _ in 0..<5 where !favorites.isHittable { app.collectionViews["more.list"].firstMatch.swipeUp() }
            tap(favorites)
            checkTile("42% used", shotName: "Limits used")
            XCTAssertEqual(tile.value as? String, leftValue?.replacingOccurrences(of: "58% left", with: "42% used"))
            tap(app.navigationBars.buttons["BackButton"].firstMatch)
            XCTAssertTrue(gear.waitForExistence(timeout: 6))
            return
        }

        // The untouched installation must offer usage before Settings is ever opened.
        if Bundle(for: PhoneDock.self).url(forResource: "usage-openrouter", withExtension: "txt") != nil {
            let reading = app.buttons.matching(NSPredicate(
                format: "identifier == %@ AND value CONTAINS %@", "more.usage.stack", "$12.34 credits left")).firstMatch
            tap(reading)
            let summary = all.matching(NSPredicate(format: "label CONTAINS %@", "$7.66 spent on this key")).firstMatch
            XCTAssertTrue(summary.waitForExistence(timeout: 8))
            XCTAssertTrue(summary.label.contains("OpenRouter"))
            XCTAssertTrue(summary.label.contains("$0.20 today"))
            XCTAssertFalse(summary.label.contains("% left"))
            shot("OpenRouter prepaid usage")
            tap(app.buttons["sheet.close"].firstMatch)
            return
        }
        checkButton("More")
        checkPanel()
        shot("Usage on More before changing settings")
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
        checkButton("More")
        checkPanel()

        // Open the preference through search, then check the existing rings and panel in place.
        guard !empty, Bundle(for: PhoneDock.self).url(forResource: "usage-placement", withExtension: "txt") != nil else { return }
        showUsed()
        tap(rings)
        let provider = app.buttons["more.usage.provider.openai"].firstMatch
        XCTAssertTrue(provider.waitForExistence(timeout: 6))
        XCTAssertTrue(provider.label.contains("28% used"), provider.label)
        tap(provider)
        let session = all.matching(NSPredicate(format:
            "identifier BEGINSWITH %@ AND label CONTAINS %@", "more.usage.window.", "28% used")).firstMatch
        XCTAssertTrue(session.waitForExistence(timeout: 6))
        XCTAssertFalse(session.label.contains("left"), session.label)
        shot("Expanded allowance used")
        tap(app.buttons["sheet.close"].firstMatch)
    }

    private func releaseUsagePicker() {
        guard let file = Bundle(for: PhoneDock.self).url(forResource: "fixture", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let fixture = try? JSONDecoder().decode(Fixture.self, from: data),
              let endpoint = URL(string: fixture.url + "/__usage/release"), endpoint.host == "127.0.0.1"
        else { return XCTFail("Missing local usage fixture") }
        let released = expectation(description: "Release the pending usage request")
        URLSession.shared.dataTask(with: endpoint) { _, response, _ in
            XCTAssertEqual((response as? HTTPURLResponse)?.statusCode, 200)
            released.fulfill()
        }.resume()
        wait(for: [released], timeout: 5)
    }
}
