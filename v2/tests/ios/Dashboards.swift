import UIKit
import XCTest

extension PhoneDock {
    // Sample only the named fixture element. The rest of the screen can contain colored Bot faces.
    @MainActor func checkFeatureInk(_ element: XCUIElement, _ name: String, matches: (Int, Int, Int) -> Bool) {
        let side = 128
        guard let image = element.screenshot().image.cgImage,
              let bitmap = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: side * 4,
                                     space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                                         CGBitmapInfo.byteOrder32Big.rawValue), let data = bitmap.data else {
            return XCTFail("Could not sample \(name)")
        }
        bitmap.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
        let pixels = data.assumingMemoryBound(to: UInt8.self)
        let count = withExtendedLifetime(bitmap) {
            stride(from: 0, to: side * side * 4, by: 4).filter { i in
                matches(Int(pixels[i]), Int(pixels[i + 1]), Int(pixels[i + 2]))
            }.count
        }
        XCTAssertGreaterThan(count, 8, name)
    }

    @MainActor func checkDashboards(_ app: XCUIApplication, appearance: String, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        let phone = app.frame.width < 600
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        if !phone, app.buttons["BackButton"].firstMatch.isHittable { app.buttons["BackButton"].firstMatch.tap() }
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 8))
        more.tap()
        let destination = all["more-row-pinned"].firstMatch
        XCTAssertTrue(destination.waitForExistence(timeout: 8))
        for _ in 0..<4 where !destination.isHittable { app.collectionViews["more.list"].firstMatch.swipeUp() }
        destination.tap()
        let tile = all["pin-card-Studio launch"].firstMatch
        XCTAssertTrue(tile.waitForExistence(timeout: 15))
        XCTAssertTrue(tile.wait(for: \.isHittable, toEqual: true, timeout: 10))
        let menu = app.buttons["pins.view"].firstMatch
        checkPageHeader(app, title: "Tiles", picker: menu)
        XCTAssertEqual(menu.label, "Grid")
        let mainPage = all["dashboard.page.main"].firstMatch
        let pageActions = app.buttons["dashboard.page.menu"].firstMatch
        XCTAssertTrue(mainPage.isHittable && pageActions.isHittable)
        XCTAssertEqual(mainPage.frame.midY, menu.frame.midY, accuracy: 2)
        XCTAssertEqual(pageActions.frame.midY, menu.frame.midY, accuracy: 2)
        XCTAssertLessThanOrEqual(mainPage.frame.maxX, menu.frame.minX)
        XCTAssertLessThanOrEqual(menu.frame.maxX, pageActions.frame.minX)
        XCTAssertFalse(app.buttons["dashboard.page.add"].exists)
        pageActions.tap()
        let newPage = app.buttons["dashboard.page.new"].firstMatch
        XCTAssertTrue(newPage.waitForExistence(timeout: 4))
        shot(appearance + " dashboard page actions")
        newPage.tap()
        XCTAssertTrue(app.buttons["Cancel"].firstMatch.waitForExistence(timeout: 4))
        app.buttons["Cancel"].firstMatch.tap()
        XCTAssertTrue(app.buttons["tile.new"].firstMatch.isHittable)
        XCTAssertFalse(app.navigationBars.buttons["pages.scope"].exists)
        let edit = app.buttons["tiles.edit"].firstMatch
        XCTAssertEqual(tile.value as? String, "Show preview")
        shot(appearance + " dashboard before approval")
        menu.tap()
        XCTAssertTrue(edit.wait(for: \.isHittable, toEqual: true, timeout: 5))
        shot(appearance + " tile options")
        edit.tap()
        let done = app.buttons["pins.done"].firstMatch
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        shot(appearance + " edit tiles")
        done.tap()
        checkPageHeader(app, title: "Tiles", picker: menu)
        tile.tap()
        let loaded = NSPredicate(format: "value CONTAINS 'Launch checklist'")
        let result = XCTWaiter().wait(for: [XCTNSPredicateExpectation(predicate: loaded, object: tile)], timeout: 10)
        XCTAssertEqual(all["pin-card-New leads"].firstMatch.value as? String, "Show preview")
        XCTAssertTrue(menu.waitForExistence(timeout: 8))
        menu.tap()
        let previews = app.buttons["Show previews"].firstMatch
        XCTAssertTrue(previews.waitForExistence(timeout: 5))
        previews.tap()
        let leads = all["pin-card-New leads"].firstMatch
        let jobs = all["pin-card-Scheduled jobs"].firstMatch
        expectation(for: NSPredicate(format: "value CONTAINS '148'"), evaluatedWith: leads)
        expectation(for: NSPredicate(format: "value CONTAINS 'Scheduled jobs'"), evaluatedWith: jobs)
        waitForExpectations(timeout: 10)
        shot(appearance + " dashboard cards")
        checkFeatureInk(tile, "Teal progress ring") { r, g, b in min(g, b) > r + 30 && abs(b - g) < 45 }
        XCTAssertTrue(String(describing: all["pin-card-New leads"].firstMatch.value).contains("148"))
        XCTAssertTrue(String(describing: all["pin-card-Scheduled jobs"].firstMatch.value).contains("Scheduled jobs"))
        menu.tap()
        let monitor = app.buttons["Page report"].firstMatch
        XCTAssertTrue(monitor.waitForExistence(timeout: 5))
        monitor.tap()
        XCTAssertTrue(app.staticTexts["Weekly signups"].firstMatch.waitForExistence(timeout: 6))
        shot(appearance + " page report")
        app.buttons["Done"].firstMatch.tap()
        let filesPage = all["dashboard.page.Files"].firstMatch
        XCTAssertTrue(filesPage.waitForExistence(timeout: 5))
        filesPage.tap()
        let emptyAdd = app.buttons["+ Add Tile"].firstMatch
        XCTAssertTrue(emptyAdd.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(edit.exists)
        shot(appearance + " empty tiles")
        let draft = app.textViews["tiles.capture.field"].firstMatch
        XCTAssertTrue(draft.wait(for: \.isHittable, toEqual: true, timeout: 6))
        draft.tap()
        dismissKeyboardTutorial(app)
        draft.typeText("Weekly studio totals")
        app.buttons["tiles.capture.action"].firstMatch.tap()
        let description = all["tile.new.what"].firstMatch
        XCTAssertTrue(description.waitForExistence(timeout: 6))
        XCTAssertEqual(description.value as? String, "Weekly studio totals")
        XCTAssertTrue(app.buttons["tile.new.make"].firstMatch.isEnabled)
        let sources = app.segmentedControls.firstMatch
        let files = sources.buttons["Files"].firstMatch
        XCTAssertTrue(files.waitForExistence(timeout: 6))
        files.tap()
        let record = app.buttons.matching(NSPredicate(format: "label CONTAINS 'summary.tile.json'")).firstMatch
        XCTAssertTrue(record.waitForExistence(timeout: 15))
        shot(appearance + " shared files")
        record.tap()
        let pinned = all["pin-card-summary.tile.json"].firstMatch
        XCTAssertTrue(pinned.waitForExistence(timeout: 8))
        XCTAssertEqual(pinned.value as? String, "Show preview")
        pinned.tap()
        expectation(for: NSPredicate(format: "value CONTAINS 'Open projects'"), evaluatedWith: pinned)
        waitForExpectations(timeout: 10)
        all["dashboard.page.main"].firstMatch.tap()
        XCTAssertTrue(tile.waitForExistence(timeout: 5))
        let add = app.buttons["tile.new"].firstMatch
        XCTAssertTrue(add.wait(for: \.isHittable, toEqual: true, timeout: 5))
        add.tap()
        let ask = sources.buttons["Ask a Bot"].firstMatch
        let prompt = all["tile.new.what"].firstMatch
        let make = app.buttons["tile.new.make"].firstMatch
        XCTAssertTrue(prompt.waitForExistence(timeout: 6))
        XCTAssertTrue(ask.isSelected)
        XCTAssertFalse(make.isEnabled)
        let bots = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'tile.new.bot.'"))
        XCTAssertGreaterThan(bots.count, 1)
        let ideas = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'tile.new.idea.'"))
        XCTAssertTrue(ideas.firstMatch.waitForExistence(timeout: 6))
        shot(appearance + " add tile")
        let other = bots.element(boundBy: 1)
        other.tap()
        XCTAssertTrue(other.wait(for: \.isSelected, toEqual: true, timeout: 4))
        let idea = ideas.firstMatch
        let suggestion = idea.label.components(separatedBy: ", Fit").first ?? idea.label
        idea.tap()
        dismissKeyboardTutorial(app)
        XCTAssertTrue(make.wait(for: \.isEnabled, toEqual: true, timeout: 6))
        XCTAssertTrue(String(describing: prompt.value).contains(suggestion))
        shot(appearance + " tile idea")
        files.tap()
        XCTAssertTrue(app.textFields["Find a file or link"].firstMatch.waitForExistence(timeout: 6))
        ask.tap()
        XCTAssertTrue(prompt.waitForExistence(timeout: 6))
        XCTAssertTrue(String(describing: prompt.value).contains(suggestion))
        XCTAssertTrue(other.isSelected)
        sources.buttons["Live data"].firstMatch.tap()
        let usageSource = app.buttons["Token usage"].firstMatch
        let jobsSource = app.buttons["Scheduled jobs"].firstMatch
        XCTAssertTrue(usageSource.waitForExistence(timeout: 6))
        XCTAssertFalse(app.staticTexts["Live data source"].firstMatch.exists)
        jobsSource.tap()
        XCTAssertTrue(jobsSource.wait(for: \.isSelected, toEqual: true, timeout: 4))
        usageSource.tap()
        XCTAssertTrue(usageSource.wait(for: \.isSelected, toEqual: true, timeout: 4))
        bots.firstMatch.tap()
        shot(appearance + " live tile options")
        XCTAssertTrue(make.wait(for: \.isHittable, toEqual: true, timeout: 6))
        make.tap()
        let added = all["pin-card-Token usage"].firstMatch
        XCTAssertTrue(added.waitForExistence(timeout: 8))
        let metric = NSPredicate(format: "value CONTAINS 'Tokens'")
        expectation(for: metric, evaluatedWith: added)
        waitForExpectations(timeout: 10)
        shot(appearance + " live usage")
        tile.tap()
        let comment = app.buttons["Comment on Launch checklist"].firstMatch
        XCTAssertTrue(comment.waitForExistence(timeout: 8))
        XCTAssertTrue(app.staticTexts["Weekly signups"].firstMatch.exists)
        shot(appearance + " dashboard report")
        app.buttons["Save password-protected report"].firstMatch.tap()
        XCTAssertTrue(app.secureTextFields["Password"].waitForExistence(timeout: 6))
        app.buttons["Cancel"].firstMatch.tap()
        comment.tap()
        dismissKeyboardTutorial(app)
        // The comment is focused on insertion. The tile input remains in the hierarchy behind the sheet.
        app.typeText("List blockers")
        let review = app.buttons["Review in chat"].firstMatch
        XCTAssertTrue(review.wait(for: \.isHittable, toEqual: true, timeout: 6))
        review.tap()
        let composer = app.textViews["composer.text"]
        XCTAssertTrue(composer.waitForExistence(timeout: 8))
        XCTAssertTrue(String(describing: composer.value).contains("List blockers"))
        XCTAssertEqual(result, .completed, "The card should expose the loaded section to VoiceOver")
    }
}
