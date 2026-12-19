import XCTest

/// Start and end in Ivy's chat. Inspect the profile without writing a face,
/// selecting a model, or changing any shared Hermes settings.
@MainActor func checkPhoneProfile(app: XCUIApplication, appearance: String, shot: (String) -> Void) {
    func capture(_ screen: String) { shot(appearance + " " + screen) }
    let composer = app.textViews["composer.text"].firstMatch
    let draft = composer.value as? String
    let title = app.descendants(matching: .any)["chat.title"].firstMatch
    XCTAssertTrue(title.isHittable)
    title.tap()
    let info = app.buttons["Bot Info"].firstMatch
    XCTAssertTrue(info.waitForExistence(timeout: 5))
    info.tap()

    let tabs = app.descendants(matching: .any)["bot-info.tab"].firstMatch
    func select(_ name: String) {
        let tab = tabs.buttons[name].firstMatch
        if tab.exists {
            tab.tap()
        } else if app.buttons[name].firstMatch.exists {
            app.buttons[name].firstMatch.tap()
        } else {
            // At large text sizes the tabs collapse to a menu.
            let picker = tabs.buttons.firstMatch
            (picker.exists ? picker : tabs).tap()
            app.buttons[name].firstMatch.tap()
        }
    }
    XCTAssertTrue(tabs.waitForExistence(timeout: 6))
    let face = app.descendants(matching: .any)["bot-info.face"].firstMatch
    XCTAssertTrue(face.isHittable)
    capture("Bot Info")
    app.buttons["bot-info.edit"].tap()
    XCTAssertTrue(app.textFields["edit-bot.title"].waitForExistence(timeout: 5))
    XCTAssertFalse(app.buttons["edit-bot.save"].isEnabled)
    capture("Edit Bot")
    app.navigationBars["Edit Bot"].buttons.firstMatch.tap()
    XCTAssertTrue(face.wait(for: \.isHittable, toEqual: true, timeout: 5))
    face.tap()
    let editor = app.buttons.matching(NSPredicate(
        format: "identifier == 'bot-info.face.head' OR label == 'Edit Face'")).firstMatch
    if editor.waitForExistence(timeout: 1.5) { editor.tap() }
    let themes = ["hq", "shape", "matrix", "robot", "dots", "orb", "pixel", "glyph"]
    XCTAssertTrue(app.buttons["edit-head.theme-shape"].waitForExistence(timeout: 6))
    for theme in themes {
        XCTAssertTrue(app.buttons["edit-head.theme-" + theme].exists, "Missing \(theme) face")
    }
    XCTAssertTrue(app.buttons["edit-head.show-description"].exists)
    capture("Face editor")
    app.buttons["Customize"].firstMatch.tap()
    XCTAssertTrue(app.buttons["edit-head.color-teal"].waitForExistence(timeout: 5))
    capture("Customize")
    let cancel = app.navigationBars["Edit Face"].buttons.matching(
        NSPredicate(format: "identifier != 'edit-head.save' AND label != 'Save'")).firstMatch
    XCTAssertTrue(cancel.isHittable)
    cancel.tap()
    XCTAssertTrue(tabs.waitForExistence(timeout: 5))

    select("Chats")
    XCTAssertTrue(app.buttons["bot-info.bot-chat"].waitForExistence(timeout: 5))
    capture("Bot chats")
    select("Settings")
    XCTAssertTrue(app.descendants(matching: .any)["bot-info.mute"].firstMatch.waitForExistence(timeout: 5))
    capture("Bot settings")
    select("Brain")
    let model = app.buttons["bot-info.default-model"].firstMatch
    XCTAssertTrue(model.waitForExistence(timeout: 5))
    capture("Brain")
    model.tap()
    let sonnet = app.buttons["model-option.claude-sonnet-5"].firstMatch
    XCTAssertTrue(sonnet.waitForExistence(timeout: 8))
    capture("Default model")
    if appearance == "Light" {
        let search = app.textFields["model-chooser.search"].firstMatch
        XCTAssertTrue(search.isHittable)
        search.tap()
        search.typeText("haiku")
        XCTAssertTrue(app.buttons["model-option.claude-haiku-5"].waitForExistence(timeout: 5))
        XCTAssertTrue(sonnet.waitForNonExistence(timeout: 4))
        capture("Model search")
    }
    app.navigationBars["Default Model"].buttons.firstMatch.tap()
    XCTAssertTrue(model.waitForExistence(timeout: 5))
    let effort = app.buttons["bot-info.reasoning"].firstMatch
    if effort.exists && effort.isEnabled {
        effort.tap()
        let bar = app.navigationBars["Reasoning Effort"]
        XCTAssertTrue(bar.waitForExistence(timeout: 5))
        capture("Default effort")
        bar.buttons.firstMatch.tap()
        XCTAssertTrue(model.waitForExistence(timeout: 5))
    }
    app.buttons["bot-info.close"].tap()
    XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 5))
    XCTAssertEqual(composer.value as? String, draft)
}

/// Exercise both layouts and reopen the saved HQ face on the disposable gateway.
@MainActor func checkFaceEditor(app: XCUIApplication, shot: (String) -> Void) {
    let composer = app.textViews["composer.text"].firstMatch
    let draft = composer.value as? String
    let title = app.descendants(matching: .any)["chat.title"].firstMatch
    XCTAssertTrue(title.wait(for: \.isHittable, toEqual: true, timeout: 6))
    title.tap()
    let info = app.buttons["chat.title.info"].firstMatch
    XCTAssertTrue(info.waitForExistence(timeout: 5))
    info.tap()
    let face = app.descendants(matching: .any)["bot-info.face"].firstMatch
    XCTAssertTrue(face.wait(for: \.isHittable, toEqual: true, timeout: 6))
    let edit = app.buttons["bot-info.face.head"].firstMatch
    func openEditor() {
        face.tap()
        if edit.waitForExistence(timeout: 2) { edit.tap() }
    }
    openEditor()

    let phone = app.navigationBars["Edit Face"].waitForExistence(timeout: 2)
    let bar = app.navigationBars[phone ? "Edit Face" : "Edit Head"]
    XCTAssertTrue(bar.waitForExistence(timeout: 5))
    func button(_ id: String) -> XCUIElement { app.buttons["edit-head." + id].firstMatch }
    // XCTest can't compute a hit point until the option is within the horizontal strip.
    func reveal(_ item: XCUIElement) {
        guard let row = app.scrollViews.containing(.button, identifier: item.identifier).allElementsBoundByIndex.last else { return }
        // A flick can skip a whole screen of choices. Stop each drag before releasing.
        let left = row.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5))
        let right = row.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        for _ in 0..<8 {
            let bounds = row.frame.insetBy(dx: 16, dy: 0)
            let x = item.frame.midX
            if bounds.minX...bounds.maxX ~= x { break }
            let (from, to) = x > bounds.maxX ? (right, left) : (left, right)
            from.press(forDuration: 0.05, thenDragTo: to, withVelocity: 600, thenHoldForDuration: 0.25)
        }
    }
    func select(_ id: String) {
        let item = button(id)
        XCTAssertTrue(item.waitForExistence(timeout: 5), id)
        if id.hasPrefix("shape-") || id.hasPrefix("expression-") { reveal(item) }
        item.tap()
        XCTAssertTrue(item.wait(for: \.isSelected, toEqual: true, timeout: 4), id)
    }
    func theme(_ key: String) {
        if phone && !button("theme-" + key).exists { app.buttons["Themes"].firstMatch.tap() }
        select("theme-" + key)
        if phone { app.buttons["Customize"].firstMatch.tap() }
    }
    XCTAssertTrue(button("theme-hq").waitForExistence(timeout: 5))
    XCTAssertTrue(button("theme-hq").isSelected)
    let stage = app.descendants(matching: .any)["edit-head.stage"].firstMatch
    XCTAssertTrue((stage.value as? String)?.contains("HQ Cloud") == true)
    shot("Face themes")
    theme("hq")
    select("shape-heart")
    select("color-teal")
    XCTAssertTrue((stage.value as? String)?.contains("HQ Heart") == true)
    shot("HQ Heart")
    if button("motion").exists {
        button("motion").tap()
        XCTAssertEqual(button("motion").label, "Stop animation")
        let first = stage.screenshot().pngRepresentation
        shot("HQ Heart working")
        XCTAssertNotEqual(stage.screenshot().pngRepresentation, first, "The working face should move")
        button("motion").tap()
    }
    select("color-ink")
    shot("HQ Ink")
    let accent = app.descendants(matching: .any)["edit-head.accent-dot"].firstMatch
    XCTAssertTrue(accent.waitForExistence(timeout: 5))
    XCTAssertTrue(accent.buttons["On"].firstMatch.isSelected, "The main Bot starts with the companion dot")
    accent.buttons["Off"].firstMatch.tap()
    XCTAssertTrue(accent.buttons["Off"].firstMatch.wait(for: \.isSelected, toEqual: true, timeout: 4))
    shot("HQ without accent")
    theme("shape")
    select("shape-heart")
    XCTAssertTrue(button("shape-blob").exists)
    shot("V1 Heart")
    theme("dots")
    select("expression-grid")
    XCTAssertTrue((stage.value as? String)?.contains("Happy") == true)
    shot("Happy Dots")
    select("expression-spark")
    shot("Winking Dots")
    theme("hq")
    XCTAssertTrue((stage.value as? String)?.contains("Ink HQ Heart") == true)
    select("shape-bunny")
    XCTAssertTrue((stage.value as? String)?.contains("Ink HQ Bunny") == true)
    shot("HQ Bunny")
    select("shape-star")
    XCTAssertTrue((stage.value as? String)?.contains("Ink HQ Star") == true)
    button("save").tap()
    XCTAssertTrue(face.wait(for: \.isHittable, toEqual: true, timeout: 8))
    openEditor()
    XCTAssertTrue(stage.waitForExistence(timeout: 6))
    XCTAssertTrue((stage.value as? String)?.contains("Ink HQ Star") == true)
    shot("Saved HQ face")
    if phone { app.buttons["Customize"].firstMatch.tap() }
    XCTAssertTrue(accent.buttons["Off"].firstMatch.wait(for: \.isSelected, toEqual: true, timeout: 4))
    let cancel = bar.buttons.matching(NSPredicate(format: "identifier != 'edit-head.save' AND label != 'Save'")).firstMatch
    cancel.tap()
    let discard = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Discard'")).firstMatch
    if discard.waitForExistence(timeout: 2) { discard.tap() }
    XCTAssertTrue(face.waitForExistence(timeout: 5))
    app.buttons["bot-info.close"].firstMatch.tap()
    XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 5))
    XCTAssertEqual(composer.value as? String, draft)
}

/// Run the same interaction against two isolated accounts, including the
/// actual catalog read. Opening Brain alone can't catch a failed model load.
@MainActor func checkGatewayParity(_ app: XCUIApplication, shot: (String) -> Void) {
    let all = app.descendants(matching: .any)
    let tip = app.buttons["memo.tip.close"]
    if tip.waitForExistence(timeout: 2) { tip.tap() }
    let title = all["chat.title"].firstMatch
    let composer = app.textViews["composer.text"].firstMatch
    XCTAssertTrue(title.wait(for: \.isHittable, toEqual: true, timeout: 8))
    let response = all.matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", "white card", "white card")).firstMatch
    XCTAssertTrue(response.waitForExistence(timeout: 8))
    shot("Shared chat")
    composer.tap()
    let tutorial = app.buttons["Continue"].firstMatch
    if app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Speed up your typing by sliding'")).firstMatch.waitForExistence(timeout: 1) {
        tutorial.tap()
    }
    composer.typeText("Bring the samples")
    title.tap()
    let info = app.buttons["Bot Info"].firstMatch
    XCTAssertTrue(info.waitForExistence(timeout: 5))
    info.tap()
    let tabs = all["bot-info.tab"].firstMatch
    XCTAssertTrue(tabs.waitForExistence(timeout: 6))
    shot("Shared Bot Info")
    let summary = app.buttons["bot-info.model-summary"].firstMatch
    if summary.exists && summary.isHittable {
        summary.tap()
    } else {
        let brain = tabs.buttons["Brain"].firstMatch
        if brain.exists && brain.isHittable { brain.tap() }
        else if app.buttons["Brain"].firstMatch.exists { app.buttons["Brain"].firstMatch.tap() }
        else {
            let picker = tabs.buttons.firstMatch
            (picker.exists ? picker : tabs).tap()
            app.buttons["Brain"].firstMatch.tap()
        }
    }
    let model = all["bot-info.default-model"].firstMatch
    XCTAssertTrue(model.wait(for: \.isHittable, toEqual: true, timeout: 6))
    shot("Shared Brain")
    model.tap()
    let choice = app.buttons["model-option.claude-haiku-4"].firstMatch
    XCTAssertTrue(choice.waitForExistence(timeout: 12))
    shot("Shared default model")
    app.navigationBars["Default Model"].buttons.firstMatch.tap()
    XCTAssertTrue(model.wait(for: \.isHittable, toEqual: true, timeout: 6))
    // Reopen after cancelling. A single deliberate selection should change
    // Otto's default without editing this chat or sending its draft.
    model.tap()
    XCTAssertTrue(choice.wait(for: \.isHittable, toEqual: true, timeout: 10))
    choice.tap()
    let saved = all.matching(NSPredicate(format: "identifier == %@ AND (label CONTAINS[c] %@ OR value CONTAINS[c] %@)",
                                         "bot-info.default-model", "Haiku", "Haiku")).firstMatch
    XCTAssertTrue(saved.waitForExistence(timeout: 10))
    shot("Shared saved model")
    app.buttons["bot-info.close"].tap()
    XCTAssertTrue(composer.wait(for: \.isHittable, toEqual: true, timeout: 6))
    XCTAssertEqual(composer.value as? String, "Bring the samples")
}
