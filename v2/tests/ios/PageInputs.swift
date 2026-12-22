import UIKit
import XCTest

extension PhoneDock {
    @MainActor
    private var compactPageHeight: CGFloat { UIDevice.current.userInterfaceIdiom == .phone ? 46 : 48 }

    @MainActor
    private func brightnessRange(_ app: XCUIApplication, in rect: CGRect) -> UInt8 {
        guard let image = app.screenshot().image.cgImage else {
            XCTFail("Missing screenshot")
            return 0
        }
        let scale = CGFloat(image.width) / app.frame.width
        var area = rect.applying(CGAffineTransform(scaleX: scale, y: scale))
        area.size.height = max(1, area.height)
        guard let sample = image.cropping(to: area),
              let bitmap = CGContext(data: nil, width: sample.width, height: sample.height, bitsPerComponent: 8,
                                     bytesPerRow: sample.width, space: CGColorSpaceCreateDeviceGray(),
                                     bitmapInfo: CGImageAlphaInfo.none.rawValue), let data = bitmap.data else {
            XCTFail("Unable to sample the page beside the tabs")
            return 0
        }
        bitmap.draw(sample, in: CGRect(x: 0, y: 0, width: sample.width, height: sample.height))
        let pixels = UnsafeBufferPointer(start: data.assumingMemoryBound(to: UInt8.self), count: sample.width * sample.height)
        return withExtendedLifetime(bitmap) { pixels.max()! - pixels.min()! }
    }

    @MainActor
    func checkDockRim(_ app: XCUIApplication, visible: Bool) {
        guard app.frame.width < 600 else { return }
        // Cross the outer rim above an inactive icon, clear of its glyph,
        // badge and the selected tab's own fill. An unframed row is flat here.
        let jobs = app.buttons["tab-jobs"].firstMatch
        XCTAssertTrue(jobs.wait(for: \.isHittable, toEqual: true, timeout: 5))
        let tab = jobs.frame
        let rim = CGRect(x: tab.midX - 4, y: tab.minY - 2, width: 8, height: 7)
        let contrast = brightnessRange(app, in: rim)
        if visible {
            XCTAssertGreaterThan(contrast, 5, "Missing glass around the tabs when the field is hidden")
        } else {
            XCTAssertLessThanOrEqual(contrast, 5, "Glass surrounds the tabs while the field is visible")
        }
    }

    /// Exercise the page action itself, as well as the shared composer's
    /// resting and raised positions. The fixture never contacts a real Bot.
    @MainActor
    func checkPageInputs(_ app: XCUIApplication, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let dock = app.descendants(matching: .any)["hq-phone-dock"]
        let keyboard = app.keyboards.firstMatch
        let chatAction = app.buttons["composer.talk"].firstMatch
        let referenceEdge = chatAction.exists ? chatAction.frame.midX : nil
        func tab(_ key: String, _ label: String) {
            let item = app.buttons["tab-" + key].firstMatch
            let target = item.exists && item.isHittable ? item : app.buttons[label].firstMatch
            XCTAssertTrue(target.wait(for: \.isHittable, toEqual: true, timeout: 6))
            target.tap()
        }
        @discardableResult
        func input(_ id: String) -> XCUIElement {
            let field = app.descendants(matching: .any)[id == "tasks.capture" ? id : id + ".field"].firstMatch
            XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 10), id)
            let arrow = app.buttons[id + ".action"]
            XCTAssertTrue(arrow.waitForExistence(timeout: 3), id)
            XCTAssertTrue(arrow.isHittable, id)
            XCTAssertNotEqual(arrow.label, "Send")
            XCTAssertTrue(app.buttons[id + ".voice"].isHittable)
            XCTAssertEqual(field.frame.height, compactPageHeight, accuracy: 1, id)
            XCTAssertGreaterThanOrEqual(arrow.frame.height, 44, id)
            XCTAssertGreaterThanOrEqual(arrow.frame.width, 44, id)
            XCTAssertEqual(arrow.frame.midY, field.frame.midY, accuracy: 0.5, id)
            if let referenceEdge, app.frame.width < 800 {
                XCTAssertEqual(arrow.frame.midX, referenceEdge, accuracy: 1, id)
            }
            if phone {
                XCTAssertEqual(dock.frame.minY - field.frame.maxY, 8, accuracy: 1, id)
                XCTAssertEqual(app.frame.maxX - arrow.frame.midX, 20 + 25, accuracy: 0.5, id)
                XCTAssertFalse(app.textViews["composer.text"].exists)
            }
            return field
        }
        func open(_ id: String) {
            let row = app.descendants(matching: .any)["more-row-" + id].firstMatch
            let list = app.collectionViews["more.list"].firstMatch
            let search = app.descendants(matching: .any)["more.search.field"].firstMatch
            // XCTest considers a sliver of the row hittable even when the
            // intended tap lands on the floating field or the tabs.
            func covered() -> Bool {
                guard phone, row.exists else { return false }
                let bottom = search.exists ? search.frame.minY : dock.frame.minY
                return row.frame.midY >= bottom
            }
            for _ in 0..<5 {
                if row.isHittable && !covered() { break }
                let start = list.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.65))
                start.press(forDuration: 0.05, thenDragTo: start.withOffset(CGVector(dx: 0, dy: -200)),
                            withVelocity: 300, thenHoldForDuration: 0.2)
            }
            XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertFalse(covered(), id)
            row.coordinate(withNormalizedOffset: CGVector(dx: 0.36, dy: 0.5)).tap()
        }
        func back() {
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(app.descendants(matching: .any)["more.search.field"].firstMatch.waitForExistence(timeout: 5))
        }
        func choose(_ label: String) {
            let option = app.buttons[label].firstMatch
            XCTAssertTrue(option.wait(for: \.isHittable, toEqual: true, timeout: 5), label)
            option.tap()
        }
        func checkJobFilters() {
            let filter = app.buttons["jobs.states"].firstMatch
            let inbox = app.buttons["jobs.inbox"].firstMatch
            XCTAssertTrue(inbox.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(inbox.frame.midY, filter.frame.midY, accuracy: 2)
            XCTAssertLessThan(filter.frame.maxX, inbox.frame.minX)
            if phone {
                let bar = app.navigationBars["Jobs"]
                let title = bar.staticTexts["Jobs"]
                XCTAssertTrue(title.isHittable)
                XCTAssertLessThan(title.frame.maxX, bar.buttons["jobs.search"].frame.minX)
                checkPageHeader(app, title: "Jobs")
                XCTAssertEqual(bar.buttons.count, 2)
            }
            XCTAssertFalse(app.navigationBars.buttons["pages.scope"].exists)
            let browse = app.buttons["Browse Blueprints"].firstMatch
            XCTAssertFalse(browse.exists)
            shot("Jobs filters at rest")

            // A catalog-only match belongs in New Job, even when browsing All jobs.
            choose("jobs.new")
            let catalog = app.descendants(matching: .any)["job.editor.card.orchard"].firstMatch
            XCTAssertTrue(catalog.waitForExistence(timeout: 8))
            choose("sheet.close")
            choose("jobs.search")
            let search = app.descendants(matching: .any)["jobs.search.field"].firstMatch
            XCTAssertTrue(search.wait(for: \.isHittable, toEqual: true, timeout: 5))
            search.tap()
            search.typeText("orchard")
            XCTAssertTrue(app.staticTexts["No Results for “orchard”"].waitForExistence(timeout: 6))
            XCTAssertFalse(app.cells["blueprint-row-orchard"].exists)
            XCTAssertFalse(browse.exists)
            choose("jobs.search.cancel")

            choose("jobs.states")
            // The dock also exposes a Bots button behind the menu.
            let bots = app.buttons.matching(NSPredicate(
                format: "label BEGINSWITH 'Bots' AND identifier != 'tab-bots' AND identifier != 'Bots'"
            )).firstMatch
            XCTAssertTrue(bots.wait(for: \.isHittable, toEqual: true, timeout: 5))
            shot("Job status and Bots")
            bots.tap()
            choose("Ivy")
            XCTAssertTrue(filter.wait(for: \.label, toEqual: "All jobs · Ivy", timeout: 5))
            choose("Browse Blueprints")
            XCTAssertTrue(app.navigationBars["Blueprints"].waitForExistence(timeout: 5))
            XCTAssertTrue(app.descendants(matching: .any)["job.editor.start.orchard"].firstMatch.exists)
            choose("job.editor.start.custom")
            choose("sheet.close")
            choose("jobs.states")
            bots.tap()
            choose("All Bots")
            XCTAssertTrue(filter.wait(for: \.label, toEqual: "All jobs", timeout: 5))
        }
        func checkTaskOptions() {
            let picker = app.buttons["tasks.view"].firstMatch
            checkPageHeader(app, title: "Tasks", picker: picker)
            XCTAssertEqual(picker.label, "Today")
            shot("Tasks header")
            XCTAssertFalse(app.navigationBars.buttons["pages.scope"].exists)
            XCTAssertFalse(app.navigationBars.buttons["tasks.more"].exists)
            choose("tasks.view")
            choose("Filters and Options")
            XCTAssertTrue(app.buttons["Sort By"].firstMatch.waitForExistence(timeout: 6))
            shot("Task filters and options")
            choose("Sort By")
            choose("Default")

            // The overview pushes a second Tasks controller, unlike the view menu.
            choose("tasks.view")
            choose("All Lists")
            choose("tasks.view.today")
            XCTAssertTrue(picker.wait(for: \.label, toEqual: "Today", timeout: 5))
            checkPageHeader(app, title: "Tasks", picker: picker)
            shot("Today from All Lists")
            app.navigationBars["Tasks"].buttons.element(boundBy: 0).tap()
            XCTAssertTrue(picker.wait(for: \.label, toEqual: "All Lists", timeout: 5))
            checkPageHeader(app, title: "Tasks", picker: picker)
        }
        func checkTilesFromArtifacts() {
            open("artifacts")
            XCTAssertTrue(app.navigationBars["Artifacts"].waitForExistence(timeout: 6))
            choose("pins.view")
            choose("pins.open-page")
            let layout = app.buttons["pins.view"].firstMatch
            XCTAssertTrue(layout.wait(for: \.label, toEqual: "Grid", timeout: 6))
            checkPageHeader(app, title: "Tiles", picker: layout)
            shot("Tiles from Artifacts")
            layout.tap()
            choose("pins.view.list")
            XCTAssertTrue(layout.wait(for: \.label, toEqual: "List", timeout: 5))
            checkPageHeader(app, title: "Tiles", picker: layout)
            shot("Tiles list header")
            app.navigationBars["Tiles"].buttons.element(boundBy: 0).tap()
            XCTAssertTrue(app.navigationBars["Artifacts"].waitForExistence(timeout: 5))
            if !app.descendants(matching: .any)["more-row-quick-actions"].firstMatch.isHittable { back() }
        }
        func checkFavorites() {
            open("quick-actions")
            XCTAssertTrue(app.buttons["quick-actions.add"].firstMatch.waitForExistence(timeout: 6))
            XCTAssertFalse(app.navigationBars.buttons["quick-actions.edit"].exists)
            shot("Favorites toolbar")
            choose("quick-actions.more")
            XCTAssertTrue(app.buttons["Search Favorites"].firstMatch.waitForExistence(timeout: 5))
            shot("Favorites options")
            if app.buttons["Edit Favorites"].firstMatch.exists {
                choose("Edit Favorites")
                choose("quick-actions.edit")
            } else {
                choose("Search Favorites")
            }
        }
        func checkBoardHelp() {
            XCTAssertFalse(app.navigationBars.buttons["How Kanban Works"].exists)
            choose("kanban.board")
            choose("How Kanban Works")
            XCTAssertTrue(app.navigationBars["How Kanban Works"].waitForExistence(timeout: 5))
            choose("sheet.close")
        }
        func undo(_ name: String) {
            let undo = app.buttons["undo-pill.undo"].firstMatch
            // Undo expires. Avoid waiting for another poll when it is already visible.
            XCTAssertTrue(undo.isHittable || undo.wait(for: \.isHittable, toEqual: true, timeout: 8), name)
            shot(name)
            undo.tap()
            XCTAssertTrue(undo.waitForNonExistence(timeout: 6))
        }

        shot("Reference chat")
        checkDockRim(app, visible: false)
        if Bundle(for: PhoneDock.self).url(forResource: "task-help", withExtension: "txt") != nil {
            let backToTabs = app.buttons["BackButton"].firstMatch
            if !phone, backToTabs.isHittable { backToTabs.tap() }
            tab("more", "More")
            open("tasks")
            let field = input("tasks.capture")
            field.tap()
            dismissKeyboardTutorial(app)
            field.typeText("Review the samples")
            choose("tasks.capture.leading")
            choose("Task Details…")
            let send = app.buttons["tasks.new.send-help"]
            choose("tasks.new.person.you")
            XCTAssertFalse(send.exists)
            choose("tasks.new.person.ivy")
            XCTAssertTrue(app.buttons["tasks.new.add"].exists)
            XCTAssertTrue(send.waitForExistence(timeout: 4))
            if !send.isHittable { app.collectionViews.firstMatch.swipeUp() }
            shot("Shared task choices")
            let saved = Bundle(for: PhoneDock.self).url(forResource: "saved-task", withExtension: "txt") != nil
            choose(saved ? "tasks.new.add" : "tasks.new.send-help")
            XCTAssertTrue(app.descendants(matching: .any)["task.page"].firstMatch.waitForExistence(timeout: 10))
            if saved {
                let request = app.buttons["task.send-help"].firstMatch
                XCTAssertTrue(request.waitForExistence(timeout: 6))
                if !request.isHittable { app.swipeUp() }
                XCTAssertFalse(app.textViews["composer.text"].firstMatch.isHittable)
                shot("Saved task awaiting a request")
                choose("task.send-help")
            }
            XCTAssertTrue(app.textViews["composer.text"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 10))
            shot("Sent task request")
            return
        }
        if Bundle(for: PhoneDock.self).url(forResource: "toolbars", withExtension: "txt") != nil {
            if !phone {
                // A compact iPad opens the first chat over the tab bar.
                let backToTabs = app.buttons["BackButton"].firstMatch
                if backToTabs.isHittable { backToTabs.tap() }
                tab("jobs", "Jobs")
                checkJobFilters()
                choose("jobs.states")
                choose("Paused")
                XCTAssertEqual(app.buttons["jobs.states"].label, "Paused")
                tab("kanban", "Kanban")
                input("kanban.capture")
                shot("Tablet Kanban toolbar")
                checkBoardHelp()
                tab("more", "More")
                open("tasks")
                input("tasks.capture")
                shot("Tablet Tasks toolbar")
                checkTaskOptions()
                if !app.descendants(matching: .any)["more-row-quick-actions"].firstMatch.isHittable { back() }
                checkTilesFromArtifacts()
                checkFavorites()
                return
            }
            tab("jobs", "Jobs")
            input("jobs.capture")
            checkJobFilters()
            tab("more", "More")
            open("tasks")
            input("tasks.capture")
            checkTaskOptions()
            back()
            open("kanban")
            input("kanban.capture")
            checkBoardHelp()
            back()
            checkTilesFromArtifacts()
            checkFavorites()
            return
        }
        if !phone, app.buttons["BackButton"].firstMatch.isHittable {
            app.buttons["BackButton"].firstMatch.tap()
        } else {
            tab("bots", "Bots")
            checkPageHeader(app, title: "Bots")
        }
        if Bundle(for: PhoneDock.self).url(forResource: "page-toggle", withExtension: "txt") != nil {
            checkPageInputToggle(app, tab: tab, open: open, choose: choose, shot: shot)
            return
        }
        let send = Bundle(for: PhoneDock.self).url(forResource: "main-bot", withExtension: "txt") != nil
        checkMainBot(app, send: send, shot: shot)
        if send { return }

        tab("sessions", "Sessions")
        let sessions = input("sessions.search")
        checkPageHeader(app, title: "Sessions")
        shot("Find a session")
        if phone {
            // The fixture puts a heading or session behind the glass. Allow a soft shadow.
            let gap = CGRect(x: 60, y: sessions.frame.maxY + 1, width: app.frame.width - 120, height: 0)
            XCTAssertLessThanOrEqual(brightnessRange(app, in: gap), 8, "List content shows between search and the tabs")
            sessions.tap()
            sessions.typeText("Finish samples")
            XCTAssertTrue(app.cells["session-row-finish"].waitForExistence(timeout: 5))
            app.buttons["sessions.search.action"].tap()
            XCTAssertTrue(app.textViews["composer.text"].waitForExistence(timeout: 7))
            tab("sessions", "Sessions")
            XCTAssertTrue(sessions.waitForExistence(timeout: 6))
        }

        tab("jobs", "Jobs")
        checkJobFilters()
        let jobs = input("jobs.capture")
        shot("New job")
        choose("jobs.states")
        choose("Paused")
        XCTAssertEqual(app.buttons["jobs.states"].label, "Paused")
        choose("jobs.states")
        choose("All jobs")
        if phone {
            let arrow = app.buttons["jobs.capture.action"]
            jobs.tap()
            jobs.typeText("   ")
            XCTAssertFalse(arrow.isEnabled)
            let prompt = "Summarize my emails"
            let phrase = prompt + " every morning at 8"
            jobs.typeText(phrase)
            XCTAssertTrue(arrow.isEnabled)
            XCTAssertEqual(app.frame.maxX - arrow.frame.midX, 8 + 25, accuracy: 0.5)
            let schedule = app.buttons["jobs.capture.chip.schedule"]
            XCTAssertTrue(schedule.waitForExistence(timeout: 4))
            XCTAssertTrue(schedule.label.contains("8:00"))
            shot("Job prompt")
            schedule.tap()
            choose("Weekdays")
            XCTAssertTrue(schedule.label.contains("Weekdays"))
            arrow.tap()
            let promptField = app.descendants(matching: .any)["job.editor.prompt"].firstMatch
            XCTAssertTrue(promptField.waitForExistence(timeout: 8))
            XCTAssertEqual(promptField.value as? String, prompt)
            shot("Job review")
            app.buttons["sheet.close"].tap()
            XCTAssertTrue(promptField.waitForNonExistence(timeout: 6))
            XCTAssertTrue((jobs.value as? String)?.contains(phrase) == true)
            XCTAssertTrue(schedule.label.contains("Weekdays"))
            choose("jobs.capture.leading")
            XCTAssertTrue(app.buttons["Set Schedule"].firstMatch.waitForExistence(timeout: 4))
            shot("Job options")
            choose("Review Job…")
            choose("job.editor.save")
            undo("Job scheduled")
            XCTAssertTrue(schedule.waitForExistence(timeout: 6))
        }

        tab("more", "More")
        let more = input("more.search")
        checkPageHeader(app, title: "More")
        shot("Find a page")
        func checkToday() {
            let picker = app.buttons["tasks.view"]
            XCTAssertTrue(picker.waitForExistence(timeout: 8))
            XCTAssertEqual(picker.label, "Today")
            checkPageHeader(app, title: "Tasks", picker: picker)
            XCTAssertFalse(app.buttons["Upcoming"].firstMatch.exists)
            picker.tap()
            XCTAssertTrue(app.buttons["Upcoming"].firstMatch.waitForExistence(timeout: 5))
            shot("Task views")
            checkFeatureInk(app.buttons["Upcoming"].firstMatch, "Indigo Upcoming") { r, g, b in
                b > max(r, g) + 35 && abs(r - g) < 28
            }
            choose("Upcoming")
            XCTAssertEqual(picker.label, "Upcoming")
            checkPageHeader(app, title: "Tasks", picker: picker)
            let firstDay = app.buttons.matching(
                NSPredicate(format: "identifier LIKE 'tasks.week.????-??-??'")).firstMatch
            XCTAssertTrue(firstDay.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertTrue((firstDay.value as? String)?.contains("task") == true)
            shot("Upcoming tasks")
            firstDay.tap()
            XCTAssertTrue(firstDay.wait(for: \.isSelected, toEqual: true, timeout: 4))
            picker.tap()
            choose("Today")
            let waiting = app.buttons["tasks.today.waiting"]
            let progress = app.staticTexts["tasks.today.progress"]
            XCTAssertTrue(waiting.wait(for: \.isHittable, toEqual: true, timeout: 8))
            let totals = progress.label
            XCTAssertTrue(totals.contains(" of ") && totals.hasSuffix(" completed"), totals)
            // If midnight passed during the switch, the fixture's former
            // Today rows now precede today's tasks in an Overdue group.
            let overdue = app.descendants(matching: .any)["tasks.section.Overdue"].firstMatch
            let today = app.descendants(matching: .any)["tasks.section.Today"].firstMatch
            XCTAssertEqual(today.exists, overdue.exists, "Only repeat Today after an Overdue section")
            func checkSummaryRow() {
                let menu = picker.frame, count = progress.frame, action = waiting.frame
                XCTAssertEqual(count.midY, menu.midY, accuracy: 2)
                XCTAssertEqual(action.midY, menu.midY, accuracy: 2)
                XCTAssertLessThan(menu.maxX, count.minX)
                XCTAssertLessThan(count.maxX, action.minX)
                // A wrapped label can still be centered on the menu.
                XCTAssertEqual(action.height, 44, accuracy: 1)
                XCTAssertGreaterThanOrEqual(action.width, 44)
                XCTAssertLessThanOrEqual(action.maxX, app.frame.maxX)
            }
            checkSummaryRow()
            shot("Compact Tasks header")
            let regular = app.descendants(matching: .any).matching(
                NSPredicate(format: "label CONTAINS 'Go through the open job applications'")).firstMatch
            XCTAssertTrue(regular.exists)
            waiting.tap()
            XCTAssertTrue(regular.waitForNonExistence(timeout: 4))
            XCTAssertTrue(app.descendants(matching: .any).matching(
                NSPredicate(format: "label CONTAINS 'Reply to Ivy about the venue'")).firstMatch.waitForExistence(timeout: 4))
            XCTAssertEqual(progress.label, totals)
            XCTAssertEqual(waiting.label, "Show all of Today")
            checkSummaryRow()
            shot("Waiting on you")
            waiting.tap()
            XCTAssertTrue(regular.waitForExistence(timeout: 4))
        }
        func checkFileTypes() {
            let picker = app.buttons["artifacts.filter"]
            choose("artifacts.filter")
            choose("Images")
            XCTAssertEqual(picker.label, "Images")
            picker.tap()
            choose("All types")
            XCTAssertEqual(picker.label, "All types")
        }
        if !phone {
            open("artifacts")
            input("artifacts.search")
            checkFileTypes()
            shot("Tablet Artifacts")
            // In split view the More list stays beside the detail. Its first
            // navigation button hides the list instead of going back.
            if !more.isHittable { back() }
            open("tasks")
            input("tasks.capture")
            checkToday()
            shot("Tablet Tasks")
            if app.buttons["Kanban"].firstMatch.isHittable {
                tab("kanban", "Kanban")
            } else {
                tab("more", "More")
                open("kanban")
            }
            input("kanban.capture")
            shot("Tablet Kanban")
            checkBoardHelp()
            return
        }
        more.tap()
        more.typeText("Tasks\n")
        let task = input("tasks.capture")
        checkToday()
        shot("Add a task")
        task.tap()
        let taskTitle = "Confirm sample colors"
        let taskDraft = taskTitle + " tomorrow at 3"
        task.typeText(taskDraft)
        let due = app.buttons["tasks.capture.chip.due"]
        XCTAssertTrue(due.waitForExistence(timeout: 4))
        XCTAssertTrue(due.label.contains("Tomorrow"))
        shot("Task date")
        let options = app.buttons["tasks.capture.leading"]
        XCTAssertEqual(options.label, "New task options")
        options.tap()
        XCTAssertTrue(app.buttons["Due Date"].firstMatch.waitForExistence(timeout: 4))
        shot("Task options")
        choose("Task Details…")
        let taskField = app.descendants(matching: .any)["tasks.new.title"].firstMatch
        XCTAssertTrue(taskField.waitForExistence(timeout: 6))
        XCTAssertEqual(taskField.value as? String, taskTitle)
        app.buttons["sheet.close"].tap()
        XCTAssertTrue(taskField.waitForNonExistence(timeout: 6))
        XCTAssertEqual(task.value as? String, taskDraft)
        task.tap()
        due.tap()
        // The task view menu behind the due-date menu is also called Today.
        let todayOption = app.buttons.matching(
            NSPredicate(format: "label == %@ AND identifier != %@", "Today", "tasks.view")).firstMatch
        XCTAssertTrue(todayOption.wait(for: \.isHittable, toEqual: true, timeout: 5))
        todayOption.tap()
        XCTAssertTrue(due.label.contains("Today"))
        XCTAssertEqual(task.value as? String, taskTitle)
        let save = app.buttons["tasks.capture.action"]
        XCTAssertEqual(save.label, "Save task")
        save.tap()
        XCTAssertTrue(keyboard.exists || keyboard.waitForExistence(timeout: 4))
        let savedTask = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", taskTitle)).firstMatch
        XCTAssertTrue(savedTask.exists || savedTask.waitForExistence(timeout: 8))
        XCTAssertTrue(!save.isEnabled || save.wait(for: \.isEnabled, toEqual: false, timeout: 5))
        XCTAssertNotEqual(task.value as? String, taskTitle)
        undo("Task saved with keyboard")
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        task.typeText("Order new samples\n")
        XCTAssertTrue(!save.isEnabled || save.wait(for: \.isEnabled, toEqual: false, timeout: 5))
        XCTAssertTrue(app.keyboards.firstMatch.exists)
        undo("Second task saved")
        back()
        XCTAssertEqual(more.value as? String, "Tasks")
        app.buttons["more.search.cancel"].tap()

        open("kanban")
        let card = input("kanban.capture")
        shot("New Kanban task")
        card.tap()
        let title = "Check studio drawings"
        card.typeText(title + ", assign to Research, high priority")
        let priority = app.buttons["kanban.capture.chip.priority"]
        XCTAssertTrue(priority.waitForExistence(timeout: 5))
        XCTAssertEqual(priority.label, "High")
        XCTAssertTrue(app.buttons["kanban.capture.chip.assignee"].exists)
        shot("Card details")
        priority.tap()
        choose("Medium priority")
        XCTAssertEqual(priority.label, "Medium")
        if !app.keyboards.firstMatch.exists { card.tap() }
        card.typeText("\n")
        let review = app.textFields["kanban.new.title"]
        XCTAssertTrue(review.waitForExistence(timeout: 8))
        XCTAssertEqual(review.value as? String, title)
        XCTAssertEqual(app.buttons["kanban.new.add"].label, "Save task")
        shot("Kanban review")
        app.buttons["sheet.close"].tap()
        XCTAssertTrue(review.waitForNonExistence(timeout: 6))
        XCTAssertEqual(card.value as? String, title)
        XCTAssertEqual(priority.label, "Medium")
        choose("kanban.capture.leading")
        XCTAssertTrue(app.buttons["Assign To"].firstMatch.waitForExistence(timeout: 4))
        shot("Card options")
        choose("New Card…")
        choose("kanban.new.add")
        undo("Card saved")
        back()
        open("artifacts")
        let artifactSearch = input("artifacts.search")
        checkFileTypes()
        shot("Find artifacts")
        artifactSearch.tap()
        artifactSearch.typeText("No such result")
        XCTAssertFalse(app.buttons["artifacts.search.action"].isEnabled)
        app.buttons["artifacts.search.cancel"].tap()
        back()
        open("pinned")
        input("tiles.capture")
        shot("Describe a new tile")
        back()
        tab("jobs", "Jobs")
        XCTAssertTrue(jobs.waitForExistence(timeout: 5))
        XCTAssertTrue((jobs.value as? String)?.contains("Summarize") == true)
        if phone {
            tab("bots", "Bots")
            checkThreeTabInput(app, shot: shot)
        }
    }

    /// HQ_SIM_PAGE_INPUTS=toggle exercises both previously loaded and newly opened pages.
    @MainActor
    private func checkPageInputToggle(_ app: XCUIApplication, tab: (String, String) -> Void,
                                      open: (String) -> Void, choose: (String) -> Void, shot: (String) -> Void) {
        let phone = app.frame.width < 600
        let keyboard = app.keyboards.firstMatch
        // Start with a real, unsent chat draft. The gateway fixture also checks
        // that opening a page input never creates a session or sends a prompt.
        let composer = app.textViews["composer.text"].firstMatch
        let launch = app.buttons["bots.openChat"].firstMatch
        let draft = "Check the new samples"
        func leaveChat() {
            if app.frame.width >= 768 && app.frame.height > 500 {
                app.cells["bot-tile-default"].tap()
            } else {
                choose("BackButton")
            }
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        }
        let all = app.descendants(matching: .any)
        let more = all["more.search.field"].firstMatch
        func setInputs(_ show: Bool) {
            let appearance = app.navigationBars["Appearance"]
            XCTAssertTrue(appearance.waitForExistence(timeout: 6))
            let toggle = app.switches["settings.page-input"].firstMatch
            revealPageAction(toggle, in: app)
            XCTAssertEqual(toggle.label, "Show Quick Action Field")
            XCTAssertEqual(toggle.value as? String, show ? "0" : "1")
            let edge = toggle.coordinate(withNormalizedOffset: CGVector(dx: 1, dy: 0.5))
            edge.withOffset(CGVector(dx: -26, dy: 0)).tap()
            XCTAssertEqual(toggle.value as? String, show ? "1" : "0")
            if !show { shot("Bottom text field switched off") }
            appearance.buttons["settings.close"].tap()
        }
        // Check a fresh installation before opting in for the draft and toggle checks.
        tab("more", "More")
        XCTAssertTrue(app.buttons["more.settings"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(app.buttons["more.search"].exists)
        XCTAssertFalse(more.exists)
        shot("More with search on demand by default")
        choose("more.settings")
        choose("settings.appearance-row")
        setInputs(true)
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(more.frame.height, compactPageHeight, accuracy: 1)
        checkDockRim(app, visible: false)
        shot("More with bottom search")
        tab("bots", "Bots")
        choose("bots.mainBot")
        choose("Ivy")
        XCTAssertTrue(launch.wait(for: \.label, toEqual: "Chat with Ivy", timeout: 5))
        launch.tap()
        dismissKeyboardTutorial(app)
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        composer.typeText(draft)
        leaveChat()

        tab("more", "More")
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 6))
        choose("more.settings")
        choose("settings.appearance-row")
        setInputs(false)
        XCTAssertTrue(app.buttons["more.settings"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertFalse(app.buttons["more.search"].exists)
        XCTAssertFalse(more.exists)
        shot("More without a page input")
        checkDockRim(app, visible: true)
        if phone {
            // The More fixture has a row icon beside the floating tabs. A full-width
            // footer would cover it, even when the capsule itself is solid.
            let dock = all["hq-phone-dock"].firstMatch.frame
            let edge = CGRect(x: 16, y: dock.minY + 2, width: app.buttons["tab-bots"].firstMatch.frame.minX - 17,
                              height: dock.height - 2)
            XCTAssertGreaterThan(brightnessRange(app, in: edge), 32, "The dock covers the page outside its capsule")
        }
        // A cold launch should use the same device preference and leave the
        // gateway's existing tab order and unsent conversation intact.
        app.terminate()
        app.launch()
        tab("more", "More")
        XCTAssertTrue(app.buttons["more.settings"].firstMatch.waitForExistence(timeout: 6))
        XCTAssertFalse(app.buttons["more.search"].exists)
        XCTAssertFalse(more.exists)
        for (page, action, id) in [
            ("tasks", "tasks.new", "tasks.capture"),
            ("kanban", "kanban.new", "kanban.capture"),
            ("artifacts", "artifacts.search", "artifacts.search"),
            ("pinned", "tile.new", "tiles.capture")
        ] {
            // On iPad the default fourth pin already owns the Kanban stack.
            let pinned = !phone && page == "kanban" && app.buttons["Kanban"].firstMatch.isHittable
            if pinned { tab("kanban", "Kanban") } else { open(page) }
            XCTAssertTrue(app.buttons[action].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 8), page)
            let field = all[page == "tasks" ? id : id + ".field"].firstMatch
            XCTAssertFalse(field.exists, page)
            if page == "tasks" {
                XCTAssertTrue(app.staticTexts["tasks.today.progress"].waitForExistence(timeout: 8))
            }
            choose(action)
            if page != "artifacts" { choose(id + ".quick") }
            XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 6), page)
            choose(id + (page == "artifacts" ? ".cancel" : ".close"))
            XCTAssertTrue(field.waitForNonExistence(timeout: 5))
            if page == "artifacts" {
                let file = all["artifact-row-brief.json"].firstMatch
                XCTAssertTrue(file.wait(for: \.isHittable, toEqual: true, timeout: 12))
                file.tap()
                let ask = app.textViews["artifact.ask.field"].firstMatch
                XCTAssertTrue(app.buttons["artifact.ask.toggle"].firstMatch.waitForExistence(timeout: 8))
                XCTAssertFalse(ask.exists)
                choose("artifact.ask.toggle")
                XCTAssertTrue(ask.wait(for: \.isHittable, toEqual: true, timeout: 5))
                ask.typeText("What time on Friday?")
                choose("artifact.ask.toggle")
                XCTAssertTrue(ask.waitForNonExistence(timeout: 5))
                choose("artifact.ask.toggle")
                XCTAssertEqual(ask.value as? String, "What time on Friday?")
                choose("artifact.ask.toggle")
                choose("BackButton")
            }
            if pinned {
                tab("more", "More")
            } else if !app.buttons["more.settings"].firstMatch.isHittable {
                app.navigationBars.buttons.element(boundBy: 0).tap()
            }
            XCTAssertTrue(app.buttons["more.settings"].firstMatch.wait(for: \.isHittable, toEqual: true, timeout: 6))
        }

        tab("sessions", "Sessions")
        let sessions = all["sessions.search.field"].firstMatch
        let weekly = app.cells["session-row-weekly"]
        XCTAssertTrue(weekly.waitForExistence(timeout: 8))
        XCTAssertFalse(sessions.exists)
        choose("sessions.search")
        XCTAssertTrue(sessions.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertTrue(app.buttons["sessions.filter"].firstMatch.isHittable)
        shot("Sessions with search and filters")
        sessions.typeText("Finish samples")
        XCTAssertTrue(app.cells["session-row-finish"].waitForExistence(timeout: 6))
        XCTAssertTrue(weekly.waitForNonExistence(timeout: 5))
        choose("sessions.search.cancel")
        XCTAssertTrue(sessions.waitForNonExistence(timeout: 5))
        XCTAssertTrue(weekly.waitForExistence(timeout: 5))

        tab("jobs", "Jobs")
        let jobs = all["jobs.capture.field"].firstMatch
        func quickAdd() {
            choose("jobs.new")
            choose("jobs.capture.quick")
            XCTAssertTrue(jobs.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertTrue(app.buttons["jobs.capture.voice"].isHittable)
        }
        XCTAssertFalse(jobs.exists)
        quickAdd()
        let prompt = "Check samples every morning at 8"
        jobs.typeText(prompt)
        let schedule = app.buttons["jobs.capture.chip.schedule"]
        XCTAssertTrue(schedule.waitForExistence(timeout: 5))
        choose("jobs.capture.close")
        XCTAssertTrue(jobs.waitForNonExistence(timeout: 5))
        shot("Jobs with the quick draft hidden")
        quickAdd()
        XCTAssertEqual(jobs.value as? String, prompt)
        XCTAssertTrue(schedule.isHittable)
        XCTAssertEqual(app.buttons["jobs.capture.action"].label, "Review new job")
        shot("Reopened job draft")
        choose("jobs.capture.close")
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        choose("jobs.new")
        shot("Quick Add menu")
        choose("New Job…")
        let review = all["job.editor.prompt"].firstMatch
        XCTAssertTrue(review.waitForExistence(timeout: 8))
        XCTAssertEqual(review.value as? String, "Check samples")
        choose("sheet.close")
        XCTAssertTrue(review.waitForNonExistence(timeout: 6))
        XCTAssertFalse(jobs.exists)

        tab("bots", "Bots")
        XCTAssertFalse(launch.exists)
        choose(phone ? "bots.actions" : "bots.compose")
        XCTAssertTrue(app.buttons["Main Bot"].firstMatch.waitForExistence(timeout: 5))
        shot("Bot actions with the main conversation")
        choose("Chat with Ivy")
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        XCTAssertEqual(composer.value as? String, draft)
        shot("Chat still has the original draft")
        leaveChat()

        // The normal search route must work even when the search field
        // itself is one of the controls the preference has hidden.
        tab("more", "More")
        let menu = app.collectionViews["more.list"].firstMatch
        for _ in 0..<4 where !more.isHittable {
            menu.swipeDown()
            if more.waitForExistence(timeout: 1) { break }
        }
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 5))
        more.typeText("input outside chats")
        let result = all["more.result.settings.app:page-input"].firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 6))
        more.typeText("\n")
        setInputs(true)
        XCTAssertTrue(more.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(more.value as? String, "input outside chats")
        choose("more.search.cancel")
        XCTAssertTrue(more.isHittable)
        XCTAssertFalse(app.buttons["more.search"].firstMatch.exists)
        tab("jobs", "Jobs")
        XCTAssertTrue(jobs.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertEqual(jobs.value as? String, prompt)
        shot("Jobs after restoring the page input")
        checkQuickActionsByPage(app, draft: draft, prompt: prompt, tab: tab, choose: choose, shot: shot)
    }

    /// Typing immediately after opening a draft exercises the handoff to the real
    /// chat field. Only the dedicated send test submits a fixture message.
    @MainActor
    private func checkMainBot(_ app: XCUIApplication, send: Bool, shot: (String) -> Void) {
        let launch = app.buttons["bots.openChat"].firstMatch
        let picker = app.buttons["bots.mainBot"].firstMatch
        XCTAssertTrue(picker.waitForExistence(timeout: 6))
        XCTAssertEqual(picker.label, "Main Bot")
        let composer = app.textViews["composer.text"].firstMatch
        let keyboard = app.keyboards.firstMatch
        let search = app.buttons["bots.search"].firstMatch
        let field = app.descendants(matching: .any)["bots.search.field"].firstMatch
        let hermes = app.cells["bot-tile-default"]
        let inbox = app.cells["bot-tile-inbox"]
        let research = app.cells["bot-row-research"]
        let split = app.frame.width >= 768 && app.frame.height > 500
        func expectLaunch(_ title: String) {
            XCTAssertTrue(launch.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertTrue(launch.wait(for: \.label, toEqual: title, timeout: 5), launch.label)
            XCTAssertFalse(field.isHittable)
            XCTAssertTrue(picker.isHittable)
        }
        func chooseIvy() {
            picker.tap()
            let option = app.buttons["Ivy"].firstMatch
            XCTAssertTrue(option.wait(for: \.isHittable, toEqual: true, timeout: 5))
            option.tap()
        }
        func leaveChat() {
            if split {
                // Opening a different Bot in the detail pane must save the draft.
                XCTAssertGreaterThan(composer.frame.minX, hermes.frame.maxX)
                hermes.tap()
            } else {
                XCTAssertFalse(launch.isHittable)
                app.navigationBars.buttons["BackButton"].firstMatch.tap()
            }
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        }

        expectLaunch("Chat with Hermes")
        XCTAssertEqual(picker.value as? String, "Hermes")
        let pickerFrame = picker.frame
        XCTAssertGreaterThanOrEqual(pickerFrame.width, 44)
        XCTAssertGreaterThanOrEqual(pickerFrame.height, 44)
        XCTAssertTrue(hermes.waitForExistence(timeout: 5))
        XCTAssertLessThan(hermes.frame.midX, inbox.frame.midX)
        XCTAssertEqual(launch.frame.height, compactPageHeight, accuracy: 1)
        if app.frame.width < 600 {
            let dock = app.descendants(matching: .any)["hq-phone-dock"]
            XCTAssertEqual(dock.frame.minY - launch.frame.maxY, 8, accuracy: 1)
        }
        let ivy = app.cells["bot-row-ivy"]
        XCTAssertTrue(ivy.waitForExistence(timeout: 5))
        XCTAssertTrue(research.waitForExistence(timeout: 5))
        XCTAssertGreaterThanOrEqual(ivy.frame.height, 56)
        XCTAssertEqual(ivy.frame.height, research.frame.height, accuracy: 1)
        XCTAssertLessThanOrEqual(ivy.frame.maxY, research.frame.minY)
        shot("Primary chat from Bots")
        launch.tap()
        dismissKeyboardTutorial(app)
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        let hermesReply = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", "All set for today.")).firstMatch
        XCTAssertTrue(hermesReply.waitForExistence(timeout: 10), "Expected Hermes’s primary chat")
        if split {
            keyboard.buttons["Hide keyboard"].firstMatch.tap()
            XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        } else {
            leaveChat()
        }
        chooseIvy()
        expectLaunch("Chat with Ivy")
        XCTAssertEqual(picker.value as? String, "Ivy")
        XCTAssertEqual(picker.frame, pickerFrame)
        shot("Ivy selected on Bots")
        XCTAssertTrue(app.cells["bot-row-ivy"].exists)
        XCTAssertLessThan(hermes.frame.midX, inbox.frame.midX)
        launch.tap()
        dismissKeyboardTutorial(app)
        XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        let history = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS %@", "Bring the finish samples")).firstMatch
        XCTAssertTrue(history.waitForExistence(timeout: 10), "Expected Ivy’s existing primary conversation")
        let draft = "Check the new samples"
        composer.typeText(draft)
        XCTAssertEqual(composer.value as? String, draft)
        XCTAssertLessThanOrEqual(composer.frame.maxY, keyboard.frame.minY)
        shot("Chat with Ivy")
        leaveChat()
        expectLaunch("Chat with Ivy")

        if send {
            // A one-off choice must open the same local draft without
            // changing the preference. Sending must stay in the primary chat.
            picker.tap()
            app.buttons["Ask Every Time"].firstMatch.tap()
            expectLaunch("Chat with…")
            launch.tap()
            let once = app.buttons["Ivy"].firstMatch
            XCTAssertTrue(once.wait(for: \.isHittable, toEqual: true, timeout: 6))
            once.tap()
            XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
            XCTAssertEqual(composer.value as? String, draft)
            leaveChat()
            expectLaunch("Chat with…")
            chooseIvy()
            expectLaunch("Chat with Ivy")
            launch.tap()
            XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
            XCTAssertEqual(composer.value as? String, draft)
            app.buttons["composer.send"].firstMatch.tap()
            let reply = app.descendants(matching: .any).matching(
                NSPredicate(format: "label CONTAINS %@", "I'm Ivy")).firstMatch
            XCTAssertTrue(reply.waitForExistence(timeout: 15))
            shot("Reply to Ivy")
            if split {
                // A docked keyboard covers the bottom of the other pane.
                XCTAssertEqual(launch.label, "Chat with Ivy")
                if keyboard.exists { keyboard.buttons["Hide keyboard"].firstMatch.tap() }
            } else {
                leaveChat()
            }
            expectLaunch("Chat with Ivy")
            return
        }

        research.press(forDuration: 1)
        let setMain = app.buttons["bot-menu.main-bot"].firstMatch
        XCTAssertTrue(setMain.wait(for: \.isHittable, toEqual: true, timeout: 5))
        setMain.tap()
        expectLaunch("Chat with Research")
        launch.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 6))
        XCTAssertNotEqual(composer.value as? String, draft)
        leaveChat()
        expectLaunch("Chat with Research")
        chooseIvy()
        expectLaunch("Chat with Ivy")
        launch.tap()
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        XCTAssertEqual(composer.value as? String, draft)
        leaveChat()
        expectLaunch("Chat with Ivy")

        // The magnifier enters roster search directly. Cancel and opening a
        // result both restore the prior recipient without touching its draft.
        search.tap()
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertFalse(launch.isHittable)
        let action = app.buttons["bots.search.action"]
        XCTAssertFalse(action.isEnabled)
        XCTAssertTrue(app.buttons["bots.search.voice"].isHittable)
        XCTAssertNotEqual(action.label, "Send")
        shot("Find a Bot")
        field.typeText("No such bot")
        XCTAssertFalse(action.isEnabled)
        app.buttons["bots.search.cancel"].tap()
        expectLaunch("Chat with Ivy")
        XCTAssertTrue(research.waitForExistence(timeout: 5))
        search.tap()
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 5))
        field.typeText("research")
        XCTAssertTrue(action.wait(for: \.isEnabled, toEqual: true, timeout: 5))
        XCTAssertFalse(app.cells["bot-row-ivy"].exists)
        XCTAssertLessThanOrEqual(field.frame.maxY, keyboard.frame.minY)
        XCTAssertEqual(field.frame.height, compactPageHeight, accuracy: 1)
        if app.frame.width < 600 {
            XCTAssertEqual(app.frame.maxX - action.frame.midX, 8 + 25, accuracy: 0.5)
        }
        shot("Bot match")
        action.tap()
        XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 7))
        if !split {
            XCTAssertTrue(research.waitForNonExistence(timeout: 5))
            app.navigationBars.buttons["BackButton"].firstMatch.tap()
        }
        expectLaunch("Chat with Ivy")
        XCTAssertTrue(app.cells["bot-row-ivy"].waitForExistence(timeout: 5))
    }

    /// Removing a pin rebuilds the tab controller while the Bots page stays open.
    @MainActor
    func checkThreeTabInput(_ app: XCUIApplication, shot: (String) -> Void) {
        let dock = app.descendants(matching: .any)["hq-phone-dock"]
        let launch = app.buttons["bots.openChat"].firstMatch
        let field = app.descendants(matching: .any)["bots.search.field"].firstMatch
        let keyboard = app.keyboards.firstMatch
        func checkGap() {
            XCTAssertTrue(launch.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertEqual(dock.frame.minY - launch.frame.maxY, 8, accuracy: 1)
        }
        checkGap()
        let jobs = app.buttons["tab-jobs"]
        jobs.press(forDuration: 0.85)
        app.buttons["dock.unpin"].tap()
        XCTAssertTrue(jobs.waitForNonExistence(timeout: 5))
        checkGap()
        shot("Bots with three tabs")
        app.buttons["bots.search"].firstMatch.tap()
        XCTAssertTrue(field.wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertTrue(keyboard.waitForExistence(timeout: 5))
        field.typeText("ivy")
        // XCTest's Keyboard frame excludes the system's prediction strip.
        let assistant = app.otherElements["SystemInputAssistantView"].firstMatch
        let top = assistant.exists ? min(assistant.frame.minY, keyboard.frame.minY) : keyboard.frame.minY
        XCTAssertEqual(top - field.frame.maxY, 8, accuracy: 1)
        app.buttons["bots.search.cancel"].tap()
        XCTAssertTrue(keyboard.waitForNonExistence(timeout: 5))
        checkGap()
        app.buttons["tab-sessions"].tap()
        app.buttons["tab-bots"].tap()
        checkGap()
    }
}
