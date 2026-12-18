import UIKit
import XCTest

extension PhoneDock {
    /// Exercise the first launch before the normal loopback sign-in. Inspect the
    /// instructions on screen without opening an external link or running a command.
    @MainActor func checkSetupGuide(_ app: XCUIApplication, shot: (String) -> Void) {
        let all = app.descendants(matching: .any)
        func check(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
            let item = all["onboarding." + id].firstMatch
            XCTAssertTrue(item.exists || item.waitForExistence(timeout: 6), id, file: file, line: line)
        }
        func tap(_ id: String, file: StaticString = #filePath, line: UInt = #line) {
            let button = app.buttons["onboarding." + id]
            // On an SE XCTest can report a disclosure as hittable even
            // though the pinned footer would receive the tap.
            if id == "mac-2.trouble", button.frame.maxY >= app.buttons["onboarding.mac-2.next"].frame.minY {
                app.swipeUp(velocity: .slow)
            }
            tapSetupControl(button, in: app, file: file, line: line)
        }
        func back(to id: String) {
            tapSetupControl(app.navigationBars.buttons.firstMatch, in: app)
            check(id)
        }

        check("welcome")
        XCTAssertTrue(app.buttons["onboarding.welcome.address"].label.contains("I have an address"))
        XCTAssertTrue(app.buttons["onboarding.welcome.computer"].label.contains("Help me connect my Bot"))
        XCTAssertTrue(app.buttons["onboarding.welcome.new"].label.contains("starting from scratch"))
        XCTAssertTrue(app.buttons["onboarding.welcome.start"].label.contains("Advanced setup"))
        XCTAssertFalse(all["hq-phone-dock"].exists)
        XCTAssertFalse(app.textFields["sign-in-address"].exists)
        if app.frame.width >= 600 {
            XCUIDevice.shared.orientation = .landscapeLeft
            let address = app.buttons["onboarding.welcome.address"]
            XCTAssertTrue(address.wait(for: \.isHittable, toEqual: true, timeout: 6))
            XCTAssertGreaterThan(app.frame.width, app.frame.height)
            XCTAssertGreaterThan(address.frame.midX, app.frame.midX)
            XCTAssertLessThanOrEqual(address.frame.maxX, app.frame.maxX)
            // XCTest can keep cropping an app screenshot to the old portrait
            // bounds during rotation. Capture the full, settled display.
            let screen = XCUIScreen.main
            let landscape = NSPredicate { _, _ in
                let size = screen.screenshot().image.size
                return size.width > size.height
            }
            let rotated = XCTNSPredicateExpectation(predicate: landscape, object: nil)
            XCTAssertEqual(XCTWaiter.wait(for: [rotated], timeout: 8), .completed)
            let capture = XCTAttachment(screenshot: screen.screenshot())
            capture.name = "Landscape welcome"
            capture.lifetime = .keepAlways
            add(capture)
            XCUIDevice.shared.orientation = .portrait
            // Wait for the portrait layout before measuring the touch targets.
            let portrait = NSPredicate { _, _ in
                let size = screen.screenshot().image.size
                return size.height > size.width && app.frame.height > app.frame.width
                    && abs(address.frame.midX - app.frame.midX) < 2
            }
            let restored = XCTNSPredicateExpectation(predicate: portrait, object: nil)
            XCTAssertEqual(XCTWaiter.wait(for: [restored], timeout: 8), .completed)
        }
        for id in ["address", "openclaw", "computer", "new", "start"] {
            let row = app.buttons["onboarding.welcome." + id]
            XCTAssertTrue(row.exists, id)
            XCTAssertFalse(row.label.isEmpty)
            XCTAssertGreaterThanOrEqual(row.frame.height, 44)
            XCTAssertGreaterThanOrEqual(row.frame.minX, 0)
            XCTAssertLessThanOrEqual(row.frame.maxX, app.frame.maxX)
        }

        tap("welcome.openclaw")
        let scan = app.buttons["sign-in-openclaw-scan-qr"]
        XCTAssertTrue(scan.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["sign-in-openclaw-discovery"].exists)
        back(to: "welcome")
        tap("welcome.address")
        XCTAssertTrue(app.textFields["sign-in-address"].waitForExistence(timeout: 6))
        XCTAssertFalse(scan.exists)
        back(to: "welcome")

        tap("welcome.start")
        for id in ["cloud", "openclaw", "ssh", "cloudflare"] { check("start." + id) }
        shot("More connection options")
        tap("start.ssh")
        check("ssh.host")
        back(to: "start")
        tap("start.cloudflare")
        let access = app.secureTextFields["sign-in-access-secret"]
        tapSetupControl(access, in: app)
        access.typeText("discard")
        back(to: "start")
        tap("start.cloudflare")
        XCTAssertTrue(access.waitForExistence(timeout: 5))
        XCTAssertTrue(isEmpty(access), "Back should discard the Access secret")
        back(to: "start")
        back(to: "welcome")

        tap("welcome.new")
        check("get-hermes.install")
        check("get-hermes.cloud")
        shot("Get Hermes")
        tap("get-hermes.installed")
        check("hermes")
        back(to: "get-hermes")
        back(to: "welcome")

        tap("welcome.computer")
        check("hermes.copy")
        check("hermes.share")
        let toggle = app.switches["onboarding.hermes.tailnet"]
        XCTAssertEqual(toggle.value as? String, "1", "The guide should start on a private network")
        let copy = app.buttons["onboarding.hermes.copy"]
        XCTAssertEqual(copy.label, "Copy message for Hermes")
        XCTAssertTrue(copy.isHittable)
        shot("Find your address")
        tap("hermes.copy")
        XCTAssertTrue(copy.wait(for: \.label, toEqual: "Copy again", timeout: 5))
        XCTAssertEqual(all["onboarding.hermes"].firstMatch.label, "Message copied")
        shot("Message copied")
        tap("hermes.show-message")
        let message = all["onboarding.hermes.message"].firstMatch
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertTrue(message.label.contains("--agent --private"))
        tap("hermes.show-message")

        // Public exposure needs an explicit choice. Switch back to private
        // before checking the Mac and Linux instructions.
        tapSetupControl(toggle, in: app)
        XCTAssertEqual(toggle.value as? String, "0")
        XCTAssertTrue(copy.wait(for: \.label, toEqual: "Copy message for Hermes", timeout: 5))
        tap("hermes.show-message")
        XCTAssertTrue(message.waitForExistence(timeout: 5))
        XCTAssertTrue(message.label.contains("--agent"))
        XCTAssertFalse(message.label.contains("--private"))
        tap("hermes.show-message")
        tapSetupControl(toggle, in: app)
        XCTAssertEqual(toggle.value as? String, "1")
        tap("hermes.myself")
        check("where.mac")
        shot("Choose your computer")
        tap("where.windows")
        check("other-1.next")
        tap("other-1.next")
        check("other-2.myself")
        back(to: "other-1")
        back(to: "where")
        tap("where.linux")
        check("linux-1.command")
        XCTAssertTrue(all["onboarding.linux-1.command"].firstMatch.label.contains("--private"))
        back(to: "where")
        tap("where.mac")
        check("mac-1.command")
        XCTAssertTrue(all["onboarding.mac-1.command"].firstMatch.label.contains("--private"))
        shot("Mac instructions")
        tap("mac-1.next")
        tap("mac-2.trouble")
        check("mac-2.trouble.0")
        tap("mac-2.next")
        check("mac-3.type-address")
        shot("Scan or type")
        tap("mac-3.type-address")
        let input = app.textFields["sign-in-address"]
        XCTAssertTrue(input.waitForExistence(timeout: 6))
        XCTAssertFalse(access.exists)
        XCTAssertFalse(app.buttons["sign-in-continue"].isEnabled)
        tapSetupControl(app.buttons["sign-in-help"], in: app)
        check("hermes")
        back(to: "welcome")
    }

    /// A rejected attempt can be corrected after visiting Help. The app should
    /// restore the gateway and user, but require the password to be entered again.
    @MainActor func checkSetupRecovery(_ app: XCUIApplication, local: Fixture) {
        let password = app.secureTextFields["sign-in-password"]
        password.tap()
        password.typeText("invalid-test-value\n")
        let error = app.descendants(matching: .any)["sign-in-error"].firstMatch
        XCTAssertTrue(error.waitForExistence(timeout: 10))
        XCTAssertFalse(error.label.isEmpty)
        tapSetupControl(app.buttons["sign-in-help"], in: app)
        tapSetupControl(app.buttons["onboarding.hermes.have-address"], in: app)
        XCTAssertTrue(password.waitForExistence(timeout: 8))
        XCTAssertEqual(app.textFields["sign-in-address"].value as? String, local.url)
        XCTAssertEqual(app.textFields["sign-in-username"].value as? String, local.username)
        XCTAssertTrue(isEmpty(password))
    }

    /// The harness also checks the server's prompt history after the chat closes.
    @MainActor func checkStarterDraft(_ app: XCUIApplication, composer: XCUIElement, shot: (String) -> Void) {
        let starter = app.buttons["chat.firstRun.starter.0"]
        XCTAssertTrue(starter.waitForExistence(timeout: 12))
        XCTAssertEqual(starter.label, "What can you do for me?")
        let model = app.buttons["chat.firstRun.model.action"]
        if Bundle(for: PhoneDock.self).url(forResource: "setup-missing-model", withExtension: "txt") != nil {
            XCTAssertTrue(model.waitForExistence(timeout: 10))
            XCTAssertEqual(model.label, "Choose a model")
            shot("Model guidance")
            tapSetupControl(app.buttons["chat.firstRun.model.close"], in: app)
            XCTAssertTrue(model.waitForNonExistence(timeout: 5))
        } else {
            let ready = app.staticTexts["chat.firstRun.readiness"]
            XCTAssertTrue(ready.waitForExistence(timeout: 10))
            XCTAssertTrue(ready.label.contains("Model ready"))
            XCTAssertFalse(model.exists)
        }
        shot("First chat")
        tapSetupControl(starter, in: app)
        XCTAssertEqual(composer.value as? String, "What can you do for me?")
        XCTAssertFalse(starter.exists)
        shot("Starter draft")
        composer.tap()
        dismissKeyboardTutorial(app)
        composer.typeText("!")
        XCTAssertTrue((composer.value as? String)?.contains("!") == true)
    }

    @MainActor private func isEmpty(_ field: XCUIElement) -> Bool {
        let value = field.value as? String ?? ""
        return value.isEmpty || value == field.placeholderValue
    }

    @MainActor private func tapSetupControl(_ control: XCUIElement, in app: XCUIApplication,
                                            file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertTrue(control.exists || control.waitForExistence(timeout: 6), file: file, line: line)
        for _ in 0..<5 where !control.isHittable {
            if control.frame.midY < app.frame.midY { app.swipeDown(velocity: .slow) }
            else { app.swipeUp(velocity: .slow) }
        }
        XCTAssertTrue(control.isHittable, file: file, line: line)
        control.tap()
    }
}
