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
        let drawer = "bot-chats-drawer."
        let mainChat = app.cells[drawer + "bot"].firstMatch
        let ink = app.cells[drawer + "chat.agent:maple:ink"].firstMatch
        let paper = app.cells[drawer + "chat.agent:maple:paper"].firstMatch
        let closeChats = app.buttons[drawer + "close"].firstMatch
        func checkMaple() {
            XCTAssertTrue(ink.wait(for: \.isHittable, toEqual: true, timeout: 10))
            XCTAssertTrue(paper.exists)
            for key in ["ivy:ink", "maple:private", "maple:main", "maple:cron:report"] {
                XCTAssertFalse(app.cells[drawer + "chat.agent:" + key].exists)
            }
            XCTAssertFalse(app.cells[drawer + "chat.home-ivy-extra"].exists)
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
        func leaveChat() {
            let back = app.navigationBars.buttons["BackButton"].firstMatch
            let dismiss = app.navigationBars.buttons["Close"].firstMatch
            if back.isHittable { back.tap() }
            else if dismiss.isHittable { dismiss.tap() }
            else if !actions.isHittable { tap(app.navigationBars.buttons.element(boundBy: 0)) }
        }
        func choose(_ row: XCUIElement, _ action: String) {
            XCTAssertTrue(row.wait(for: \.isHittable, toEqual: true, timeout: 8))
            row.press(forDuration: 1)
            tap(app.buttons[action].firstMatch)
        }
        let stage = all["edit-head.stage"].firstMatch
        let saveFace = app.buttons["edit-head.save"].firstMatch
        func draw(_ caption: String) throws -> String {
            XCTAssertTrue(stage.waitForExistence(timeout: 10))
            XCTAssertFalse(saveFace.isEnabled)
            tap(app.buttons["edit-head.shuffle"].firstMatch)
            XCTAssertTrue(saveFace.wait(for: \.isEnabled, toEqual: true, timeout: 4))
            let result = try XCTUnwrap(stage.value as? String)
            shot(caption)
            tap(saveFace)
            if !stage.waitForNonExistence(timeout: 14) {
                shot("Linked face save failure")
                XCTFail("Couldn’t save face. \(all["edit-head.notice"].firstMatch.label)")
            }
            return result
        }
        let done = app.navigationBars["Bot Info"].buttons["Done"].firstMatch
        let faceLink = item("info.face")
        let modelLink = item("info.model")
        let instructionsLink = item("info.instructions")
        func revealInfo(_ row: XCUIElement) {
            for _ in 0..<3 where !row.isHittable {
                if row.wait(for: \.isHittable, toEqual: true, timeout: 1) { break }
                app.collectionViews.containing(.any, identifier: "bots.linked.info.source").firstMatch.swipeUp()
            }
            tap(row)
        }
        picker()
        select(item("all."))
        select(item("toggle.", ".ivy"))
        shot("Linked picker")
        tap(close)
        for _ in 0..<3 where !ivy.isHittable { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(maple.waitForExistence(timeout: 5))
        shot("Linked list")
        if stress {
            let start = maple.coordinate(withNormalizedOffset: CGVector(dx: 0.94, dy: 0.5))
            let end = maple.coordinate(withNormalizedOffset: CGVector(dx: 0.06, dy: 0.5))
            start.press(forDuration: 0.03, thenDragTo: end, withVelocity: .fast, thenHoldForDuration: 0.05)
            checkMaple()
            XCTAssertFalse(app.keyboards.firstMatch.exists)
            shot("Linked Bot chat directory")
            tap(app.buttons[drawer + "search"].firstMatch)
            let query = all[drawer + "query"].firstMatch
            XCTAssertTrue(query.waitForExistence(timeout: 5))
            query.typeText("Ink")
            XCTAssertTrue(paper.waitForNonExistence(timeout: 5))
            XCTAssertTrue(ink.isHittable)
            shot("Linked Bot chat search")
            tap(ink)
            expectText("Three inks are ready for proofing.")
            leaveChat()
            XCTAssertTrue(ivy.wait(for: \.isHittable, toEqual: true, timeout: 8))
            print("Linked swipe, filtered second page, search, selection and return verified")
        }
        tap(ivy)
        let composer = app.textViews["composer.text"].firstMatch
        let send = app.buttons["composer.send"].firstMatch
        let mic = app.buttons["composer.mic"].firstMatch
        let stopRecording = app.buttons["memo.stop"].firstMatch
        let play = app.buttons["memo.review.play"].firstMatch
        func recordMemo() {
            XCTAssertTrue(mic.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(mic.label, "Record Voice Memo")
            mic.press(forDuration: 0.3)
            XCTAssertTrue(stopRecording.waitForExistence(timeout: 5))
            Thread.sleep(forTimeInterval: 1.6)
            tap(stopRecording)
            XCTAssertTrue(play.waitForExistence(timeout: 5))
        }
        func verifySentMemo() {
            expectText("Voice memo (no transcript)")
            XCTAssertFalse(app.buttons["memo.play"].exists)
            XCTAssertFalse(app.buttons["memo.speed"].exists)
            XCTAssertFalse(all.matching(NSPredicate(format: "label CONTAINS 'voice-memo.wav'")).firstMatch.exists)
        }
        let plus = app.buttons["composer.plus"].firstMatch
        let chat = app.tables["chat.table"].firstMatch
        let more = app.buttons["chat.more"].firstMatch
        func verifyNativeChat() {
            XCTAssertTrue(chat.waitForExistence(timeout: 8))
            XCTAssertTrue(composer.waitForExistence(timeout: 8))
            XCTAssertTrue(more.waitForExistence(timeout: 5))
            XCTAssertFalse(app.textFields["bots.linked.message"].exists)
            XCTAssertFalse(app.buttons["Main chat"].exists)
        }
        func chats() {
            tap(more)
            tap(app.buttons.matching(NSPredicate(format: "identifier == 'chat.more.bot-chats' OR identifier == 'bots.linked.sessions' OR label BEGINSWITH 'Chats with '")).firstMatch)
        }
        let latest = "All clear — nothing urgent right now."
        let draft = "Save the sensor readings for Friday"
        expectText(latest)
        verifyNativeChat()
        if stress {
            let end = all.matching(NSPredicate(format: "label CONTAINS %@", latest)).firstMatch
            XCTAssertTrue(end.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertTrue(composer.isHittable)
            XCTAssertTrue(plus.isHittable)
            XCTAssertFalse(send.exists && send.isEnabled)
            recordMemo()
            tap(app.buttons["memo.delete"].firstMatch)
            XCTAssertTrue(mic.wait(for: \.isHittable, toEqual: true, timeout: 5))
            XCTAssertFalse(send.isEnabled)
            print("Linked Hermes recording discarded")
            for _ in 0..<5 { chat.swipeDown(velocity: .fast) }
            XCTAssertFalse(end.exists && end.isHittable)
            let reviews = all.matching(NSPredicate(format: "label CONTAINS 'Review '"))
            let visible = try XCTUnwrap(reviews.allElementsBoundByIndex.first(where: { $0.isHittable }))
            let number = try XCTUnwrap(visible.label.components(separatedBy: "Review ").last?.split(separator: " ").first)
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
            // The native input remains editable during streaming. The timing report checks overlap.
            XCTAssertTrue(app.buttons["composer.stop"].firstMatch.waitForExistence(timeout: 8))
            tap(composer)
            composer.typeText(draft)
            XCTAssertEqual(composer.value as? String, draft)
            XCTAssertEqual(composer.label, "Message", "The field needs a name while editing")
            if let keyboard = app.keyboards.allElementsBoundByIndex.first {
                XCTAssertLessThanOrEqual(composer.frame.maxY, keyboard.frame.minY + 1)
            }
            shot("Linked draft during updates")
            XCTAssertTrue(all.matching(NSPredicate(format: "label CONTAINS 'Triage checked on Home Server.'")).firstMatch.waitForExistence(timeout: 25))
            XCTAssertEqual(composer.value as? String, draft)
            chat.swipeUp(velocity: .fast)
        }
        expectText("Triage checked on Home Server.")
        shot("Linked conversation")
        if stress {
            chats()
            XCTAssertFalse(app.cells[drawer + "chat.home-otto-extra"].exists)
            tap(app.cells[drawer + "chat.home-ivy-extra"].firstMatch)
            expectText("Sensor notes")
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertNotEqual(composer.value as? String, draft)
            expectText("echo lights")
            shot("Linked approval")
            let deny = app.buttons.matching(NSPredicate(
                format: "identifier == 'approval.reject' OR identifier == 'chat.approval.dock.reject'"
            )).firstMatch
            XCTAssertTrue(deny.wait(for: \.isEnabled, toEqual: true, timeout: 8))
            tap(deny)
            XCTAssertTrue(deny.waitForNonExistence(timeout: 8))
            tap(plus)
            tap(app.buttons.matching(NSPredicate(format: "identifier == 'composer.plus.files' OR label == 'Files'")).firstMatch)
            expectText("linked-check.txt")
            XCTAssertTrue(send.wait(for: \.isEnabled, toEqual: true, timeout: 8))
            tap(send)
            expectText("Sensor file received.")
            print("Linked denial and file-only send verified")
            recordMemo()
            tap(send)
            expectText("Voice memo received at Home.")
            verifySentMemo()
            print("Linked Hermes audio upload and side-chat delivery verified")
            tap(composer)
            composer.typeText("Side draft")
            chats()
            tap(app.buttons[drawer + "new"].firstMatch)
            expectText("New Chat")
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertNotEqual(composer.value as? String, "Side draft")
            chats()
            tap(app.cells[drawer + "chat.home-ivy-extra"].firstMatch)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(composer.value as? String, "Side draft")
            chats()
            tap(mainChat)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(composer.value as? String, draft)
            XCTAssertTrue(plus.isEnabled)
            print("Linked session isolation verified")
        }
        leaveChat()
        tap(maple)
        expectText("Sketch is ready.")
        verifyNativeChat()
        shot("OpenClaw linked into Hermes")
        XCTAssertNotEqual(composer.value as? String, draft)
        if !stress {
            tap(more)
            tap(app.buttons.matching(NSPredicate(format: "identifier == 'bots.linked.info' OR label == 'Bot Info'")).firstMatch)
            expectText("Read-only on this gateway")
            XCTAssertFalse(faceLink.exists || modelLink.exists || instructionsLink.exists)
            shot("Linked read-only Bot Info")
            tap(done)
        }
        if stress {
            tap(composer)
            composer.typeText("Review the sketch")
            tap(send)
            expectText("is approved.")
            shot("OpenClaw reply on Hermes")
            recordMemo()
            shot("Linked OpenClaw voice memo review")
            tap(play)
            XCTAssertTrue(app.buttons["Pause Voice Memo"].waitForExistence(timeout: 4))
            tap(send)
            expectText("Voice memo received at the print shop.")
            XCTAssertTrue(mic.wait(for: \.isHittable, toEqual: true, timeout: 8))
            verifySentMemo()
            shot("Linked OpenClaw voice memo sent")
            print("Linked OpenClaw voice memo preview and audio delivery verified")
            tap(composer)
            composer.typeText("Keep this drawing")
            tap(all["chat.title"].firstMatch)
            let menuInfo = app.buttons["chat.title.info"].firstMatch
            if menuInfo.waitForExistence(timeout: 2) { tap(menuInfo) }
            XCTAssertTrue(faceLink.waitForExistence(timeout: 8))
            shot("Linked OpenClaw Bot Info from chat")
            revealInfo(instructionsLink)
            let instructions = app.textViews["bots.linked.instructions.text"].firstMatch
            XCTAssertTrue(instructions.waitForExistence(timeout: 8))
            XCTAssertEqual(instructions.value as? String, "Draft maple.")
            tap(app.navigationBars["Instructions"].buttons["Cancel"].firstMatch)
            tap(done)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(composer.value as? String, "Keep this drawing")
            chats()
            checkMaple()
            tap(ink)
            expectText("Three inks are ready for proofing.")
            XCTAssertNotEqual(composer.value as? String, "Keep this drawing")
            chats()
            tap(mainChat)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(composer.value as? String, "Keep this drawing")
            chats()
            tap(app.buttons[drawer + "new"].firstMatch)
            expectText("New Chat")
            XCTAssertNotEqual(composer.value as? String, "Keep this drawing")
            chats()
            tap(mainChat)
            XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 8))
            XCTAssertEqual(composer.value as? String, "Keep this drawing")
            print("Linked OpenClaw creation, main and side chat drafts verified")
        } else {
            expectText("Read-only on this gateway")
            chats()
            checkMaple()
            XCTAssertFalse(app.buttons[drawer + "new"].exists)
            shot("Linked read-only chat directory")
            tap(closeChats)
            XCTAssertEqual(composer.label, "Read-only on this gateway")
            XCTAssertFalse(plus.exists && plus.isHittable)
            XCTAssertFalse(mic.exists && mic.isHittable)
            XCTAssertFalse(send.exists && send.isEnabled)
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
                guard let id = issue.element?.identifier else { return true }
                return !["bots.linked.", "composer.", "chat."].contains(where: id.hasPrefix)
            }
            print("Linked accessibility descriptions checked")
            leaveChat()
            let cancel = app.buttons["bots.search.cancel"].firstMatch
            if cancel.isHittable {
                print("Linked search still active on return")
                tap(cancel)
            }
            let tile = item("tile.", ".maple")
            let second = item("tile.", ".ivy")
            choose(maple, "Pin")
            XCTAssertTrue(tile.waitForExistence(timeout: 5))
            choose(ivy, "Pin")
            XCTAssertTrue(second.waitForExistence(timeout: 5))
            choose(tile, "Change Face")
            let mapleFace = try draw("Linked OpenClaw face")
            choose(second, "Bot Info")
            XCTAssertTrue(faceLink.waitForExistence(timeout: 10))
            shot("Linked Hermes Bot Info")
            revealInfo(faceLink)
            let ivyFace = try draw("Linked Hermes face")
            revealInfo(modelLink)
            tap(app.buttons["Pastel"].firstMatch)
            tap(app.navigationBars["Default Model"].buttons["Save"].firstMatch)
            expectText("Pastel")
            revealInfo(instructionsLink)
            let text = app.textViews["bots.linked.instructions.text"].firstMatch
            tap(text)
            text.typeText(" Revised")
            tap(app.navigationBars["Instructions"].buttons["Save"].firstMatch)
            XCTAssertTrue(text.waitForNonExistence(timeout: 10))
            revealInfo(instructionsLink)
            XCTAssertTrue(text.waitForExistence(timeout: 8))
            XCTAssertTrue((text.value as? String)?.contains("Revised") == true)
            tap(app.navigationBars["Instructions"].buttons["Cancel"].firstMatch)
            revealInfo(item("info.source"))
            tap(app.alerts.buttons["Cancel"].firstMatch)
            tap(done)
            choose(tile, "Bot Info")
            revealInfo(item("info.chats"))
            checkMaple()
            tap(closeChats)
            XCTAssertTrue(ink.waitForNonExistence(timeout: 5))
            choose(tile, "View Chats")
            checkMaple()
            tap(closeChats)
            XCTAssertTrue(ink.waitForNonExistence(timeout: 5))
            choose(tile, "Move Earlier")
            func slot(_ element: XCUIElement) -> CGFloat {
                let origin = element.frame.origin
                return origin.y * app.frame.width + origin.x
            }
            XCTAssertLessThan(slot(tile), slot(second))
            shot("Linked pinned Bots")
            // A synthetic long press leaves UIKit's drag lift pending in XCUITest.
            // Run the real drag separately and check that positions survive both launches.
            func relaunch(drag: Bool) throws {
                app.terminate()
                let flag = try XCTUnwrap(app.launchArguments.firstIndex(of: "-HQDebugNoDrag"))
                app.launchArguments[flag + 1] = drag ? "NO" : "YES"
                app.launch()
                if !actions.waitForExistence(timeout: 5) {
                    tap(phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch)
                }
                XCTAssertTrue(tile.wait(for: \.isHittable, toEqual: true, timeout: 8))
                XCTAssertTrue(second.wait(for: \.isHittable, toEqual: true, timeout: 8))
            }
            try relaunch(drag: true)
            XCTAssertLessThan(slot(tile), slot(second))
            tile.press(forDuration: 0.55, thenDragTo: second, withVelocity: .slow, thenHoldForDuration: 0.8)
            XCTAssertGreaterThan(slot(tile), slot(second))
            try relaunch(drag: false)
            XCTAssertGreaterThan(slot(tile), slot(second))
            choose(second, "Change Face")
            XCTAssertTrue(stage.waitForExistence(timeout: 8))
            XCTAssertEqual(stage.value as? String, ivyFace)
            tap(app.buttons["edit-head.shuffle"].firstMatch)
            tap(app.buttons["edit-head.undo"].firstMatch)
            XCTAssertEqual(stage.value as? String, ivyFace)
            XCTAssertFalse(saveFace.isEnabled)
            tap(app.navigationBars["Edit Face"].buttons["Cancel"].firstMatch)
            choose(second, "Unpin")
            choose(tile, "Unpin")
            XCTAssertTrue(ivy.waitForExistence(timeout: 5))
            choose(maple, "Edit Bot")
            let name = app.textFields["bots.linked.edit.name"].firstMatch
            tap(name)
            name.typeText(" Studio")
            tap(item("edit.face"))
            XCTAssertTrue(stage.waitForExistence(timeout: 8))
            XCTAssertEqual(stage.value as? String, mapleFace)
            tap(app.navigationBars["Edit Face"].buttons["Cancel"].firstMatch)
            XCTAssertTrue(name.waitForExistence(timeout: 5))
            XCTAssertEqual(name.value as? String, "Maple Studio")
            print("Linked Hermes and OpenClaw faces survived relaunch. Verified model, instructions and preserved name draft.")
            shot("Linked source editor")
            tap(app.buttons["Save"].firstMatch)
            XCTAssertTrue(name.waitForNonExistence(timeout: 8))
            expectText("Maple Studio")
            shot("Linked renamed Bot")
            choose(maple, "Remove Link")
            tap(app.alerts.buttons["Remove Link"].firstMatch)
            XCTAssertTrue(maple.waitForNonExistence(timeout: 5))
            XCTAssertTrue(ivy.exists)
            print("Linked long-press, pin, move, drag, unpin, edit and individual removal verified")
        }
        picker()
        select(item("all."))
        select(item("toggle.", ".ivy"))
        tap(close)
        XCTAssertTrue(ivy.waitForNonExistence(timeout: 5))
        XCTAssertFalse(maple.exists)
        if stress {
            picker()
            select(item("all."))
            tap(close)
            choose(maple, "Bot Info")
            revealInfo(item("info.source"))
            tap(app.alerts.buttons["Switch Gateway"].firstMatch)
            XCTAssertTrue(all["bot-info.face"].firstMatch.waitForExistence(timeout: 12))
            expectText("Maple Studio")
            shot("Linked full Bot Info after switch")
        }
    }
}
