import UIKit
import XCTest

extension PhoneDock {
    @MainActor
    func checkPageHeader(_ app: XCUIApplication, title: String, picker: XCUIElement? = nil) {
        let bar = app.navigationBars[title].firstMatch
        let heading = bar.staticTexts[title].firstMatch
        let gateway = bar.staticTexts["gateway-name"].firstMatch
        XCTAssertTrue(heading.waitForExistence(timeout: 5), title)
        XCTAssertTrue(gateway.waitForExistence(timeout: 5), title)
        XCTAssertFalse(bar.buttons["gateway-switcher"].exists, title)
        XCTAssertFalse(gateway.label.isEmpty)
        XCTAssertLessThan(heading.frame.midX, bar.frame.midX, title)
        // At the fixture's default text size, Bots uses a 27-point line on both devices.
        XCTAssertEqual(heading.frame.height, 27, accuracy: 2, title)
        XCTAssertEqual(heading.frame.minX, gateway.frame.minX, accuracy: 2, title)
        XCTAssertLessThan(heading.frame.midY, gateway.frame.minY, title)
        guard let picker else { return }
        XCTAssertTrue(picker.wait(for: \.isHittable, toEqual: true, timeout: 5))
        // Catch a large title on a second line, even when it is left aligned.
        XCTAssertLessThanOrEqual(heading.frame.midY, bar.frame.midY + 2, title)
        if title == "Tiles", app.buttons["dashboard.page.menu"].firstMatch.exists {
            XCTAssertGreaterThan(picker.frame.midX, bar.frame.midX, title)
        } else {
            XCTAssertLessThan(picker.frame.midX, bar.frame.midX, title)
        }
        XCTAssertGreaterThanOrEqual(picker.frame.height, 44, title)
        XCTAssertLessThanOrEqual(gateway.frame.maxY, picker.frame.minY, title)
    }

    // With Marketplace first, the SE may not load the last workspace rows until a scroll.
    // Keep the preceding rows on screen so their frames can still be compared.
    @MainActor
    private func loadWorkspaceRow(_ row: XCUIElement, in list: XCUIElement) {
        guard !row.exists else { return }
        let start = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.68))
        start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -200)),
                    withVelocity: 300, thenHoldForDuration: 0.2)
    }

    @MainActor
    func checkMore(_ app: XCUIApplication, appearance: String, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        let gear = app.buttons["more.settings"]
        func openMoreFromChat() {
            if !phone, app.buttons["BackButton"].firstMatch.isHittable {
                app.buttons["BackButton"].firstMatch.tap()
            }
            XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 6))
            more.tap()
            XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 6))
        }
        let composer = app.textViews["composer.text"].firstMatch
        let draft = "Keep this marketplace draft"
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        composer.tap()
        dismissKeyboardTutorial(app)
        composer.typeText(draft)
        dismissMarketplaceKeyboard(app)
        openMoreFromChat()
        let all = app.descendants(matching: .any)
        let field = all["more.search.field"].firstMatch
        let checkingUpdates = Bundle(for: PhoneDock.self).url(forResource: "updates", withExtension: "txt") != nil
        let usageOnly = Bundle(for: PhoneDock.self).url(forResource: "usage-placement", withExtension: "txt") != nil
        let watcherOnly = Bundle(for: PhoneDock.self).url(forResource: "task-watcher", withExtension: "txt") != nil
        if watcherOnly {
            let tasks = all["more-row-tasks"].firstMatch
            XCTAssertTrue(tasks.wait(for: \.isHittable, toEqual: true, timeout: 6))
            tasks.tap()
            let row = all["task-row-Review the studio proof"].firstMatch
            let ready = row.wait(for: \.isHittable, toEqual: true, timeout: 12)
            shot("Watcher list")
            XCTAssertTrue(ready)
            row.tap()
            let who = all["task.who"].firstMatch
            XCTAssertTrue(who.waitForExistence(timeout: 6))
            shot("Watcher task")
            XCTAssertTrue(who.label.contains("watched by Ivy"), who.label)
            let message = all["task.message"].firstMatch
            XCTAssertTrue(message.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertEqual(message.label, "Message Ivy")
            message.tap()
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 6))
            composer.tap()
            composer.typeText("Which proof should I review?")
            XCTAssertEqual(composer.value as? String, "Which proof should I review?")
            shot("Watcher draft")
            return
        } else if checkingUpdates {
            let gateway = all["more-row-update-hermes"].firstMatch
            let plugins = all["more-row-update-plugins"].firstMatch
            let market = all["more-row-connect-apps"].firstMatch
            XCTAssertTrue(gateway.wait(for: \.isHittable, toEqual: true, timeout: 10))
            XCTAssertTrue(plugins.wait(for: \.isHittable, toEqual: true, timeout: 35))
            XCTAssertFalse(all["more-row-update-openclaw"].firstMatch.exists)
            XCTAssertEqual(plugins.label, "Plugin updates")
            XCTAssertEqual(plugins.value as? String, "6 available")
            XCTAssertEqual(plugins.frame.height, gateway.frame.height, accuracy: 1)
            XCTAssertLessThanOrEqual(gateway.frame.maxY, plugins.frame.minY)
            XCTAssertLessThanOrEqual(plugins.frame.maxY, market.frame.minY)
            shot(appearance + " More updates")
            for (row, sheet) in [(gateway, "hermes-update"), (plugins, "addon-update")] {
                XCTAssertGreaterThanOrEqual(row.frame.height, 44)
                row.tap()
                XCTAssertTrue(all[sheet + ".go"].firstMatch.waitForExistence(timeout: 10))
                let close = all[sheet + ".close"].firstMatch
                close.tap()
                XCTAssertTrue(close.waitForNonExistence(timeout: 6))
                XCTAssertTrue(row.isHittable)
            }
            XCTAssertEqual(gateway.label, "Update Hermes")
        } else {
            XCTAssertFalse(all["more-row-update-hermes"].firstMatch.exists)
            shot(appearance + " More destinations")
            if !usageOnly {
                let list = app.collectionViews["more.list"].firstMatch
                let discord = list.buttons["more.link.discord"]
                for _ in 0..<8 where !discord.isHittable { list.swipeUp(velocity: .fast) }
                for title in ["Website", "GitHub", "Discord"] {
                    let button = list.buttons["more.link." + title.lowercased()]
                    XCTAssertTrue(button.isHittable, title)
                    XCTAssertEqual(button.label, title)
                    XCTAssertGreaterThanOrEqual(button.frame.height, 44, title)
                    XCTAssertGreaterThanOrEqual(button.frame.width, 44, title)
                    if field.isHittable { XCTAssertLessThanOrEqual(button.frame.maxY, field.frame.minY, title) }
                }
                shot(appearance + " More links")
                let first = all["more-row-connect-apps"].firstMatch
                for _ in 0..<8 where !first.isHittable { list.swipeDown(velocity: .fast) }
                XCTAssertTrue(first.isHittable)
            }
            checkUsagePlacement(app, shot: shot)
            if !usageOnly { checkMarketplace(app, gateway: .hermes, shot: shot) }
        }
        let bots = phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch
        bots.tap()
        // Sessions opens its own New Chat beside the list in split view.
        // Return to the original bot before checking its saved draft.
        let newChat = app.buttons["chat.start.bot"].firstMatch
        if !composer.exists || newChat.exists {
            app.cells["bot-tile-default"].firstMatch.tap()
            XCTAssertTrue(newChat.waitForNonExistence(timeout: 6))
        }
        XCTAssertTrue(composer.waitForExistence(timeout: 6))
        XCTAssertEqual(composer.value as? String, draft)
        if checkingUpdates || usageOnly { return }
        openMoreFromChat()
        let jobs = all["more-row-jobs"].firstMatch
        XCTAssertTrue(jobs.waitForExistence(timeout: 8))
        XCTAssertTrue(all["more-row-kanban"].firstMatch.waitForExistence(timeout: 8))
        for id in ["gateway", "settings", "profiles", "messaging", "capabilities", "passwords", "shopping"] {
            XCTAssertFalse(all["more-row-" + id].firstMatch.exists)
        }
        XCTAssertFalse(app.buttons["more.pin.jobs"].exists)
        let stack = app.buttons["more.usage.stack"]
        XCTAssertTrue(stack.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertGreaterThanOrEqual(stack.frame.width, 44)
        XCTAssertLessThan(stack.frame.width, 3 * 34)
        XCTAssertGreaterThanOrEqual(stack.frame.height, 44)
        XCTAssertEqual(stack.frame.midY, gear.frame.midY, accuracy: 1)
        XCTAssertLessThan(stack.frame.maxX, gear.frame.minX)
        XCTAssertLessThan(stack.frame.maxY, all["more-row-tasks"].firstMatch.frame.minY)
        let readings = stack.value as? String ?? ""
        XCTAssertFalse(readings.contains("Ollama"))
        for reading in ["72% left", "58% left", "19% left", "60.6% left"] {
            XCTAssertTrue(readings.contains(reading), readings)
        }
        shot(appearance + " More stacked usage")
        stack.coordinate(withNormalizedOffset: CGVector(dx: 0.24, dy: 0.5)).tap()
        let refresh = app.buttons["more.usage.refresh"].firstMatch
        XCTAssertTrue(refresh.waitForExistence(timeout: 4))
        let session = app.buttons["more.usage.window.openai.0"].firstMatch
        let weekly = app.buttons["more.usage.window.openai.1"].firstMatch
        let openAI = app.buttons["more.usage.provider.openai"].firstMatch
        let anthropic = app.buttons["more.usage.provider.anthropic"].firstMatch
        let google = app.buttons["more.usage.provider.google"].firstMatch
        let sort = app.buttons["more.usage.sort"].firstMatch
        for button in [openAI, anthropic, google, sort] {
            XCTAssertTrue(button.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
        }
        XCTAssertTrue(openAI.label.contains("72% left") && openAI.label.contains("58% left"), openAI.label)
        XCTAssertTrue(anthropic.label.contains("19% left"), anthropic.label)
        XCTAssertTrue(google.label.contains("60.6% left"), google.label)
        XCTAssertTrue(all["more.usage.next"].firstMatch.label.contains("OpenAI"))
        XCTAssertLessThan(openAI.frame.midY, anthropic.frame.midY)
        shot(appearance + " More meters")
        sort.tap()
        XCTAssertTrue(sort.wait(for: \.isSelected, toEqual: true, timeout: 4))
        XCTAssertLessThan(anthropic.frame.midY, openAI.frame.midY)
        XCTAssertLessThan(openAI.frame.midY, google.frame.midY)
        sort.tap()
        XCTAssertTrue(sort.wait(for: \.isSelected, toEqual: false, timeout: 4))
        XCTAssertLessThan(openAI.frame.midY, anthropic.frame.midY)
        openAI.tap()
        XCTAssertTrue(openAI.wait(for: \.isSelected, toEqual: true, timeout: 4))
        for button in [openAI, anthropic, session, weekly] {
            XCTAssertTrue(button.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertGreaterThanOrEqual(button.frame.height, 44)
            XCTAssertGreaterThanOrEqual(button.frame.width, 44)
        }
        XCTAssertTrue(session.label.contains("72% left"), session.label)
        XCTAssertTrue(session.label.contains("28% used"), session.label)
        XCTAssertTrue(weekly.label.contains("58% left"), weekly.label)
        XCTAssertTrue(weekly.label.contains("Resets in"), weekly.label)
        XCTAssertTrue(session.label.contains("Resets in"), session.label)
        XCTAssertTrue(app.staticTexts["Share of usage by model"].firstMatch.exists)
        shot(appearance + " More usage")
        session.tap()
        XCTAssertTrue(session.wait(for: \.isSelected, toEqual: true, timeout: 4))
        XCTAssertTrue(session.label.contains("Resets "), session.label)
        XCTAssertFalse(session.label.contains("Resets in"), session.label)
        XCTAssertTrue(weekly.label.contains("Resets in"), weekly.label)
        if !refresh.isHittable { session.swipeUp() }
        refresh.tap()
        XCTAssertTrue(session.isSelected)
        session.tap()
        XCTAssertTrue(session.wait(for: \.isSelected, toEqual: false, timeout: 4))
        let other = all["more.usage.window.anthropic.0"].firstMatch
        anthropic.tap()
        XCTAssertTrue(other.waitForExistence(timeout: 4))
        XCTAssertTrue(other.label.contains("19% left"), other.label)
        XCTAssertFalse(other.label.contains("Resets"))
        XCTAssertTrue(anthropic.isSelected)
        XCTAssertFalse(session.exists)
        XCTAssertTrue(openAI.label.contains("72% left"))
        XCTAssertTrue(google.label.contains("60.6% left"))
        shot(appearance + " More usage switched")
        openAI.tap()
        XCTAssertTrue(session.waitForExistence(timeout: 4))
        XCTAssertTrue(app.buttons["sheet.close"].firstMatch.waitForExistence(timeout: 4))
        app.buttons["sheet.close"].firstMatch.tap()
        XCTAssertTrue(refresh.waitForNonExistence(timeout: 4))
        XCTAssertTrue(stack.wait(for: \.isHittable, toEqual: true, timeout: 4))
        stack.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(anthropic.waitForExistence(timeout: 4))
        XCTAssertTrue(openAI.exists && google.exists)
        anthropic.tap()
        XCTAssertTrue(other.waitForExistence(timeout: 4))
        app.buttons["sheet.close"].firstMatch.tap()
        XCTAssertTrue(refresh.waitForNonExistence(timeout: 4))
        XCTAssertTrue(stack.wait(for: \.isHittable, toEqual: true, timeout: 4))
        stack.coordinate(withNormalizedOffset: CGVector(dx: 0.76, dy: 0.5)).tap()
        XCTAssertTrue(google.waitForExistence(timeout: 4))
        XCTAssertTrue(anthropic.exists && openAI.exists)
        google.tap()
        XCTAssertTrue(google.wait(for: \.isSelected, toEqual: true, timeout: 4))
        shot(appearance + " More usage Google")
        app.buttons["sheet.close"].firstMatch.tap()
        XCTAssertTrue(refresh.waitForNonExistence(timeout: 4))
        // Crop the leading column so a badge or status cannot supply the color.
        // The corners of the glass controls show the scrolling list behind
        // them. Sample the centered magnifier and mic inside their discs.
        for id in ["more-row-kanban", "more-row-jobs", "more.search.leading", "more.search.voice"] {
            let icon = all[id].firstMatch.screenshot().image
            let bounds = CGRect(origin: .zero, size: icon.size)
            let sample = id.hasPrefix("more.search.")
                ? CGRect(x: bounds.midX - 12, y: bounds.midY - 12, width: 24, height: 24)
                : CGRect(x: 0, y: 0, width: min(52, bounds.width), height: bounds.height)
            let column = sample.applying(CGAffineTransform(scaleX: icon.scale, y: icon.scale))
            guard let image = icon.cgImage?.cropping(to: column),
                  let bitmap = CGContext(data: nil, width: 52, height: 48, bitsPerComponent: 8, bytesPerRow: 52 * 4,
                      space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                          CGBitmapInfo.byteOrder32Big.rawValue) else {
                return XCTFail("Unable to read the More icon for \(id)")
            }
            bitmap.draw(image, in: CGRect(x: 0, y: 0, width: 52, height: 48))
            let colored = withExtendedLifetime(bitmap) {
                let pixels = bitmap.data!.assumingMemoryBound(to: UInt8.self)
                return (0..<(52 * 48)).filter { i in
                    let r = Int(pixels[i * 4]), g = Int(pixels[i * 4 + 1]), b = Int(pixels[i * 4 + 2])
                    return max(r, g, b) - min(r, g, b) > 30
                }.count
            }
            if id.hasPrefix("more.search.") {
                XCTAssertLessThan(colored, 10, id)
            } else {
                XCTAssertGreaterThan(colored, 10, id)
            }
        }
        if phone {
            XCTAssertTrue(app.navigationBars["More"].exists)
            XCTAssertFalse(app.buttons["more.layout"].exists)
            XCTAssertGreaterThan(gear.frame.midX, app.frame.width * 0.8)
            let list = app.collectionViews["more.list"].firstMatch
            var previous: XCUIElement?
            for id in ["tasks", "kanban", "jobs", "terminal", "files", "artifacts", "pinned", "quick-actions", "review"] {
                let row = all["more-row-" + id].firstMatch
                loadWorkspaceRow(row, in: list)
                XCTAssertTrue(row.waitForExistence(timeout: 5), id)
                XCTAssertGreaterThan(row.frame.width, app.frame.width * 0.9, id)
                XCTAssertGreaterThanOrEqual(row.frame.height, 44, id)
                XCTAssertGreaterThanOrEqual(row.frame.minY, (previous?.frame.maxY ?? 0) - 1, id)
                if id == "terminal" { XCTAssertLessThan(row.frame.maxY, field.frame.minY) }
                previous = row
            }
            if !all["more-row-connect-apps"].firstMatch.isHittable { list.swipeDown() }
            XCTAssertFalse(app.staticTexts["0 pinned"].exists)
            XCTAssertFalse(app.staticTexts["5 actions"].exists)
            let tasks = all["more-row-tasks"].firstMatch
            tasks.press(forDuration: 0.85)
            XCTAssertTrue(app.buttons["Pin to Tab Bar"].firstMatch.waitForExistence(timeout: 5))
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.7)).tap()
            XCTAssertTrue(tasks.wait(for: \.isHittable, toEqual: true, timeout: 5))
            tasks.swipeLeft()
            let pin = app.buttons["Pin"].firstMatch
            XCTAssertTrue(pin.wait(for: \.isHittable, toEqual: true, timeout: 5))
            shot(appearance + " More swipe to pin")
            pin.tap()
            let pinned = app.buttons["tab-page-tasks"]
            XCTAssertTrue(pinned.waitForExistence(timeout: 5))
            app.buttons["undo-pill.undo"].firstMatch.tap()
            XCTAssertTrue(pinned.waitForNonExistence(timeout: 5))
            jobs.tap()
            XCTAssertTrue(app.buttons["tab-jobs"].wait(for: \.isSelected, toEqual: true, timeout: 5))
            more.tap()
            XCTAssertTrue(gear.waitForExistence(timeout: 5))
        }
        let terminal = all["more-row-terminal"].firstMatch
        let list = app.collectionViews["more.list"].firstMatch
        for _ in 0..<4 where !terminal.isHittable { list.swipeUp(velocity: .slow) }
        XCTAssertTrue(terminal.isHittable)
        shot(appearance + " Terminal in More")
        gear.tap()
        let close = app.buttons["settings.close"]
        let edit = app.buttons["settings.edit-tabs"]
        XCTAssertTrue(close.waitForExistence(timeout: 6))
        XCTAssertTrue(edit.isHittable)
        XCTAssertFalse(all["settings.groups"].firstMatch.exists)
        XCTAssertFalse(app.buttons["App preferences"].firstMatch.exists)
        let appearanceRow = app.buttons["settings.appearance-row"]
        XCTAssertTrue(appearanceRow.isHittable)
        XCTAssertFalse(more.isHittable)
        XCTAssertFalse(field.isHittable)
        shot(appearance + " Settings sheet")
        appearanceRow.tap()
        XCTAssertTrue(all["settings.appearance-list"].firstMatch.waitForExistence(timeout: 6))
        let toggle = app.switches["settings.page-input"].firstMatch
        for _ in 0..<4 where !toggle.isHittable {
            let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.72))
            start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -180)),
                        withVelocity: 300, thenHoldForDuration: 0.2)
        }
        XCTAssertTrue(toggle.isHittable)
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5)).withOffset(CGVector(dx: -26, dy: 0)).tap()
        XCTAssertEqual(toggle.value as? String, "0")
        app.navigationBars["Appearance"].buttons["BackButton"].tap()
        XCTAssertTrue(edit.wait(for: \.isHittable, toEqual: true, timeout: 5))
        edit.tap()
        let tabs = app.navigationBars["Tabs"]
        XCTAssertTrue(tabs.waitForExistence(timeout: 6))
        XCTAssertFalse(more.isHittable)
        XCTAssertFalse(field.isHittable)
        XCTAssertTrue(tabs.buttons["settings.close"].waitForExistence(timeout: 5))
        shot(appearance + " Nested settings")
        XCTAssertFalse(app.switches["settings.page-input"].exists)
        tabs.buttons["BackButton"].tap()
        let settings = all["settings.list"].firstMatch
        XCTAssertTrue(settings.waitForExistence(timeout: 5))
        let about = app.buttons["settings.about"]
        for _ in 0..<8 where !about.isHittable { settings.swipeUp(velocity: .slow) }
        XCTAssertTrue(about.isHittable)
        about.tap()
        let copy = app.buttons["about.copy-version"]
        XCTAssertTrue(copy.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertEqual(copy.label, "Copy Version Details")
        XCTAssertGreaterThanOrEqual(copy.frame.height, 44)
        copy.tap()
        XCTAssertTrue(all["toast.copied"].firstMatch.waitForExistence(timeout: 2))
        shot(appearance + " About version copied")
        XCTAssertTrue(close.wait(for: \.isHittable, toEqual: true, timeout: 5))
        close.tap()
        XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertTrue(terminal.isHittable)
        XCTAssertFalse(app.buttons["more.search"].exists)
        XCTAssertFalse(field.exists)
        XCTAssertTrue(stack.isHittable)
        XCTAssertLessThan(stack.frame.maxX, gear.frame.minX)
        shot(appearance + " More usage with the input hidden")
        for _ in 0..<4 where !field.isHittable {
            list.swipeDown()
            if field.waitForExistence(timeout: 1) { break }
        }
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 5))
        field.tap()
        dismissKeyboardTutorial(app)
        field.typeText("speech")
        let speechResults = all.matching(NSPredicate(format: "identifier BEGINSWITH 'more.result.settings.'"))
        XCTAssertTrue(speechResults.element(boundBy: 1).waitForExistence(timeout: 6))
        shot(appearance + " More grouped search results")
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: "speech".count))
        field.typeText("tabs")
        let result = all["more.result.settings.app:tab-order"].firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 6))
        field.typeText("\n")
        XCTAssertTrue(tabs.waitForExistence(timeout: 6))
        XCTAssertFalse(more.isHittable)
        XCTAssertFalse(field.isHittable)
        let resultClose = tabs.buttons["settings.close"]
        XCTAssertTrue(resultClose.waitForExistence(timeout: 5))
        shot(appearance + " Search result")
        resultClose.tap()
        XCTAssertTrue(result.waitForExistence(timeout: 5))
        XCTAssertEqual(field.value as? String, "tabs")
    }

    @MainActor
    func checkWorkspaces(_ app: XCUIApplication, appearance: String, shot: (String) -> Void) {
        // Sample the unobstructed gutter beside the grouped rows, away from
        // navigation bars, the home indicator and rounded screen corners.
        func checkCanvas() {
            guard appearance == "Dark", app.frame.width < 600 else { return }
            let screenshot = app.screenshot().image
            guard let image = screenshot.cgImage,
                  let sample = image.cropping(to: CGRect(x: 4 * screenshot.scale, y: CGFloat(image.height / 2), width: 1, height: 1)),
                  let bitmap = CGContext(data: nil, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                         space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue |
                                            CGBitmapInfo.byteOrder32Big.rawValue) else {
                return XCTFail("Unable to read the workspace background")
            }
            bitmap.draw(sample, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            let pixel = bitmap.data!.assumingMemoryBound(to: UInt8.self)
            XCTAssertEqual([pixel[0], pixel[1], pixel[2]], [0, 0, 0])
        }
        func open(_ id: String) {
            let row = app.descendants(matching: .any)["more-row-" + id].firstMatch
            for _ in 0..<5 where !row.isHittable { app.swipeUp(velocity: .slow) }
            XCTAssertTrue(row.waitForExistence(timeout: 5))
            row.coordinate(withNormalizedOffset: CGVector(dx: 0.4, dy: 0.5)).tap()
        }
        let gear = app.buttons["more.settings"]
        func back() {
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(gear.waitForExistence(timeout: 5))
        }
        if app.frame.width < 600 {
            XCTAssertFalse(app.buttons["more.layout"].exists)
            XCTAssertTrue(gear.isHittable)
            XCTAssertEqual(gear.label, "Settings")
            XCTAssertGreaterThan(gear.frame.midX, app.frame.width * 0.8)
            XCTAssertFalse(app.buttons["more.edit-tabs"].exists)
            let field = app.descendants(matching: .any)["more.search.field"].firstMatch
            let voice = app.buttons["more.search.voice"]
            XCTAssertTrue(field.waitForExistence(timeout: 5))
            XCTAssertTrue(voice.isHittable)
            XCTAssertLessThan(voice.frame.maxY, app.buttons["tab-more"].frame.minY)
            XCTAssertGreaterThan(voice.frame.midY, app.frame.height * 0.75)
            let tasks = app.descendants(matching: .any)["more-row-tasks"].firstMatch
            let favorites = app.descendants(matching: .any)["more-row-quick-actions"].firstMatch
            let list = app.collectionViews["more.list"].firstMatch
            loadWorkspaceRow(favorites, in: list)
            XCTAssertTrue(favorites.waitForExistence(timeout: 5))
            XCTAssertEqual(tasks.frame.width, favorites.frame.width, accuracy: 1)
            XCTAssertGreaterThan(tasks.frame.width, app.frame.width * 0.9)
            if !app.descendants(matching: .any)["more-row-connect-apps"].firstMatch.isHittable { list.swipeDown() }
            XCTAssertFalse(app.buttons["more.options.tasks"].exists)
            XCTAssertFalse(app.staticTexts["Hold to pin"].exists)
            XCTAssertFalse(app.descendants(matching: .any)["more-row-discord-invite"].firstMatch.exists)
            shot(appearance + " More rows")
            if appearance == "Light" {
                tasks.press(forDuration: 0.85)
                XCTAssertTrue(app.buttons["Pin to Tab Bar"].firstMatch.waitForExistence(timeout: 5))
                shot("More pin menu")
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.7)).tap()
            }
            for id in ["settings", "gateway", "profiles", "messaging", "webhooks", "capabilities", "passwords", "shopping"] {
                XCTAssertFalse(app.descendants(matching: .any)["more-row-" + id].firstMatch.exists)
            }
            gear.tap()
            XCTAssertTrue(app.navigationBars["Settings"].waitForExistence(timeout: 6))
            XCTAssertTrue(app.buttons["settings.gateway-card"].firstMatch.waitForExistence(timeout: 6))
            XCTAssertTrue(app.buttons["settings.edit-tabs"].isHittable)
            XCTAssertFalse(app.buttons["tab-more"].isHittable)
            XCTAssertFalse(field.isHittable)
            shot(appearance + " Settings")
            app.buttons["settings.close"].tap()
            XCTAssertTrue(gear.wait(for: \.isHittable, toEqual: true, timeout: 5))
            // A second tap on More returns the list to the top on smaller phones.
            app.buttons["tab-more"].tap()
        }
        checkPageHeader(app, title: "More")
        open("tasks")
        let input = app.textViews["tasks.capture"]
        XCTAssertTrue(input.waitForExistence(timeout: 10))
        checkPageHeader(app, title: "Tasks", picker: app.buttons["tasks.view"])
        shot(appearance + " Tasks")
        checkCanvas()
        if appearance == "Light" {
            input.tap()
            input.typeText("Check the new floor plan\n")
            XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Check the new floor plan'")).firstMatch.waitForExistence(timeout: 6))
            shot("Task saved")
            app.buttons["tasks.view"].tap()
            app.buttons["Upcoming"].firstMatch.tap()
            shot("Upcoming")
            app.buttons["tasks.view"].tap()
            app.buttons["Today"].firstMatch.tap()
        }
        back()
        open("kanban")
        let assignee = app.buttons["kanban.assignee"]
        XCTAssertTrue(assignee.wait(for: \.isHittable, toEqual: true, timeout: 10))
        XCTAssertTrue(assignee.wait(for: \.isEnabled, toEqual: true, timeout: 4))
        let columns = app.scrollViews["kanban.board.columns"]
        XCTAssertTrue(columns.waitForExistence(timeout: 10))
        shot(appearance + " Kanban")
        checkCanvas()
        if appearance == "Light" {
            app.buttons["kanban.new"].firstMatch.tap()
            let title = app.textFields["kanban.new.title"]
            XCTAssertTrue(title.waitForExistence(timeout: 6))
            title.tap()
            title.typeText("Review the studio samples")
            let save = app.buttons["kanban.new.add"]
            XCTAssertTrue(save.wait(for: \.isEnabled, toEqual: true, timeout: 5))
            XCTAssertEqual(save.label, "Save task")
            shot("Blocked by default")
            save.tap()
            XCTAssertTrue(title.waitForNonExistence(timeout: 8))
            XCTAssertTrue(assignee.wait(for: \.isHittable, toEqual: true, timeout: 6))
            assignee.tap()
            let unassigned = app.buttons["Unassigned"].firstMatch
            XCTAssertTrue(unassigned.waitForExistence(timeout: 4))
            shot("Assignees")
            unassigned.tap()
            app.buttons["kanban.layout"].tap()
            shot("Kanban list")
        }
        back()
    }
}
