import XCTest

extension PhoneDock {
    @MainActor func checkQuestionDismissal(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        func tap(_ item: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(item.wait(for: \.isHittable, toEqual: true, timeout: 10), "Missing control", file: file, line: line)
            item.tap()
        }
        let other = app.buttons["ask.other"]
        XCTAssertTrue(other.wait(for: \.isHittable, toEqual: true, timeout: 10))
        let visit = app.buttons["ask.dismiss"]
        XCTAssertTrue(visit.waitForExistence(timeout: 6))
        XCTAssertGreaterThanOrEqual(visit.frame.height, 44)
        XCTAssertFalse(visit.frame.intersects(other.frame))
        shot("Ask and unanswered questions")
        tap(visit)
        let ask = app.buttons["ask.toggle"]
        XCTAssertTrue(ask.waitForExistence(timeout: 5))
        XCTAssertTrue(ask.label.contains("Dismissed"))
        XCTAssertTrue(ask.label.contains("Schedule a visit?"))
        XCTAssertFalse(other.exists)
        tap(ask)
        XCTAssertEqual(ask.value as? String, "Expanded")
        XCTAssertFalse(other.exists)
        tap(ask)
        let answer = app.buttons["clarify.answerNow"]
        XCTAssertTrue(answer.waitForExistence(timeout: 5))
        tap(app.buttons["clarify.dismiss"])
        XCTAssertFalse(answer.exists)
        let settled = app.buttons["clarify.toggle"].firstMatch
        XCTAssertTrue(settled.waitForExistence(timeout: 5))
        XCTAssertTrue(settled.label.contains("Dismissed"))
        XCTAssertTrue(settled.label.contains("Which finish?"))
        shot("Two dismissed questions")
        tap(composer)
        composer.typeText("Check samples")
        tap(app.buttons["composer.send"])
        let skip = app.buttons["question.skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 12))
        XCTAssertEqual(skip.label, "Dismiss question")
        let context = app.staticTexts["question.context"].firstMatch
        XCTAssertTrue(context.waitForExistence(timeout: 5))
        XCTAssertEqual(context.label, "The studio charges per sample for Friday’s review.")
        XCTAssertLessThan(context.frame.minY, app.buttons["question.choice.0"].frame.minY)
        tap(app.buttons["question.choice.0"])
        tap(app.buttons["question.minimize"])
        tap(app.buttons["question.resume"])
        shot("Live question")
        tap(skip)
        XCTAssertTrue(composer.waitForExistence(timeout: 8))
        let live = app.buttons.matching(NSPredicate(
            format: "identifier == 'clarify.toggle' AND label CONTAINS 'How many samples?' AND label CONTAINS 'Walnut'"
        )).firstMatch
        XCTAssertTrue(live.waitForExistence(timeout: 8))
        XCTAssertTrue(live.label.contains("Dismissed"))
        XCTAssertEqual(app.buttons.matching(identifier: "clarify.toggle").count, 2)
        tap(live)
        XCTAssertEqual(live.value as? String, "Expanded")
        XCTAssertFalse(answer.exists)
        shot("Dismissed question with a saved answer")
        tap(live)
        XCTAssertEqual(live.value as? String, "Collapsed")
        shot("Dismissed live question")

        tap(composer)
        composer.typeText("Check delivery")
        tap(app.buttons["composer.send"])
        let review = app.buttons["question.resume"]
        XCTAssertTrue(review.waitForExistence(timeout: 12))
        XCTAssertEqual(review.label, "Review question")
        let prose = app.descendants(matching: .any).matching(NSPredicate(
            format: "label CONTAINS %@", "Express arrives Friday."
        )).firstMatch
        XCTAssertTrue(prose.waitForExistence(timeout: 5))
        XCTAssertLessThan(prose.frame.minY, review.frame.minY)
        XCTAssertFalse(skip.exists)
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", "Which one?")).firstMatch.exists)
        shot("Waiting for explicit review")
        tap(review)
        XCTAssertTrue(context.waitForExistence(timeout: 5))
        XCTAssertTrue(context.label.contains("Check the chat above for context."))
        tap(app.buttons["question.explain"])
        XCTAssertTrue(skip.waitForNonExistence(timeout: 8))
    }
}
