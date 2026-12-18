import UIKit
import XCTest

extension PhoneDock {
    /// Sign in through the real form and exercise the gateway on a clean simulator.
    /// The gateway checks the signed challenge. Neither route uses a debug account.
    @MainActor func checkOpenClawGateway(_ app: XCUIApplication, shot: (String) -> Void) throws {
        let file = try XCTUnwrap(Bundle(for: PhoneDock.self).url(forResource: "claw-address", withExtension: "txt"))
        let endpoint = try String(contentsOf: file, encoding: .utf8)
        guard let url = URL(string: endpoint), url.scheme == "ws", url.host == "127.0.0.1", url.port != nil else {
            return XCTFail("OpenClaw QA needs the disposable loopback fixture.")
        }
        let all = app.descendants(matching: .any)
        let phone = app.frame.width < 600
        let start = app.buttons["onboarding.welcome.openclaw"]
        let manual = app.buttons["sign-in-openclaw-manual-toggle"]
        let address = app.textFields["OpenClaw Address"]
        let secret = app.secureTextFields["Gateway Token"]
        let main = app.cells["session-row-agent:otto:main"].firstMatch
        let more = phone ? app.buttons["tab-more"] : app.buttons["More"].firstMatch
        let bots = phone ? app.buttons["tab-bots"] : app.buttons["Bots"].firstMatch
        let chats = phone ? app.buttons["tab-sessions"] : app.buttons["Sessions"].firstMatch
        let otto = app.cells["bot-row-otto"].firstMatch
        let composer = app.textViews["composer.text"].firstMatch
        func tap(_ button: XCUIElement, file: StaticString = #filePath, line: UInt = #line) {
            XCTAssertTrue(button.isHittable || button.wait(for: \.isHittable, toEqual: true, timeout: 8), file: file, line: line)
            button.tap()
        }
        func message(_ text: String) -> XCUIElement {
            all.matching(NSPredicate(format: "label CONTAINS %@ OR value CONTAINS %@", text, text)).firstMatch
        }

        tap(start)
        XCTAssertTrue(manual.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["sign-in-openclaw-scan-qr"].exists)
        XCTAssertTrue(app.buttons["sign-in-openclaw-paste-toggle"].exists)
        XCTAssertEqual(app.buttons["sign-in-openclaw-discovery"].label, "Find nearby gateways")
        XCTAssertFalse(app.buttons["sign-in-continue"].exists)
        shot("OpenClaw connection options")
        if phone {
            tap(manual)
            tap(address)
            dismissKeyboardTutorial(app)
            XCTAssertTrue(app.staticTexts["Gateway name"].exists)
            address.typeText(endpoint + "\n")
            XCTAssertTrue(secret.waitForExistence(timeout: 6))
            secret.typeText("incorrect")
            secret.typeText("\n")
            XCTAssertTrue(message("OpenClaw didn’t accept").waitForExistence(timeout: 12))
            tap(app.navigationBars.buttons.firstMatch)
            tap(app.buttons["onboarding.welcome.address"])
            let hermesAddress = app.textFields["Hermes Address"]
            XCTAssertTrue(hermesAddress.waitForExistence(timeout: 6))
            XCTAssertFalse((hermesAddress.value as? String ?? "").contains("127.0.0.1"))
            XCTAssertFalse(secret.exists)
            tap(app.navigationBars.buttons.firstMatch)
            tap(start)
            tap(manual)
            tap(address)
            address.typeText(endpoint + "\n")
            XCTAssertTrue(secret.waitForExistence(timeout: 6))
            XCTAssertTrue([nil, "", secret.placeholderValue].contains(secret.value as? String))
            secret.typeText("demo-token-123")
            secret.typeText("\n")
        } else {
            tap(app.buttons["sign-in-openclaw-paste-toggle"])
            let field = app.textFields["Paste Setup Code"]
            tap(field)
            dismissKeyboardTutorial(app)
            let data = try JSONSerialization.data(withJSONObject: ["url": endpoint, "bootstrapToken": "demo-bootstrap-456"])
            field.typeText(data.base64EncodedString())
            tap(app.buttons["Connect with Setup Code"])
        }
        XCTAssertTrue(otto.waitForExistence(timeout: 30))
        XCTAssertFalse(app.buttons["onboarding.here.hello"].exists)
        XCTAssertTrue(bots.exists)
        if phone { XCTAssertTrue(bots.isSelected) }
        shot("OpenClaw Bots")
        if Bundle(for: PhoneDock.self).url(forResource: "parity", withExtension: "txt") != nil {
            // Start the comparison in chat without preloading Bot Info via
            // the separate long-press workflow exercised below.
            tap(chats)
            tap(main)
            XCTAssertTrue(composer.waitForExistence(timeout: 10))
            checkGatewayParity(app, shot: shot)
            return
        }
        otto.press(forDuration: 1)
        tap(app.buttons["Bot Info"].firstMatch)
        XCTAssertTrue(all["bot-info.tab"].firstMatch.waitForExistence(timeout: 6))
        shot("OpenClaw Bot Info")
        if phone {
            tap(app.buttons["bot-info.model-summary"])
            XCTAssertTrue(all["bot-info.default-model"].firstMatch.waitForExistence(timeout: 6))
            XCTAssertTrue(all["bot-info.agent-files"].firstMatch.exists)
            shot("OpenClaw Brain")
        }
        tap(app.buttons["bot-info.close"])
        tap(chats)
        XCTAssertTrue(main.waitForExistence(timeout: 12))
        XCTAssertTrue(all["sessions.search.field"].firstMatch.exists)
        XCTAssertTrue(app.buttons["sessions.filter"].exists)
        if phone { XCTAssertTrue(chats.isSelected) }
        shot("OpenClaw Sessions")

        tap(main)
        // The fixture may already have a question waiting. Leave it unanswered.
        let minimize = app.buttons["question.minimize"]
        if minimize.waitForExistence(timeout: 4) { tap(minimize) }
        XCTAssertTrue(composer.waitForExistence(timeout: 10))
        XCTAssertTrue(message("Ready to help.").waitForExistence(timeout: 8))
        let tip = app.buttons["memo.tip.close"]
        if tip.waitForExistence(timeout: 2) { tip.tap() }
        tap(composer)
        dismissKeyboardTutorial(app)
        composer.typeText("Check in")
        tap(app.buttons["composer.send"].firstMatch)
        XCTAssertTrue(message("Hello from OpenClaw: Check in").waitForExistence(timeout: 12))
        shot("OpenClaw reply in HQ")
        tap(composer)
        composer.typeText("Keep this draft")
        dismissMarketplaceKeyboard(app)
        if !phone, app.buttons["BackButton"].firstMatch.isHittable {
            app.buttons["BackButton"].firstMatch.tap()
            // The iPad tab bar can become hittable while the chat is still popping.
            XCTAssertTrue(composer.waitForNonExistence(timeout: 8))
            XCTAssertTrue(main.wait(for: \.isHittable, toEqual: true, timeout: 8))
        }
        tap(more)
        let board = all["more-row-openclaw-workboard"].firstMatch
        let settings = app.buttons["more.settings"]
        XCTAssertTrue(settings.waitForExistence(timeout: 8))
        let installed = Bundle(for: PhoneDock.self).url(forResource: "claw-installed-only", withExtension: "txt") != nil
        let update = all["more-row-update-openclaw"].firstMatch
        let plugins = all["more-row-update-plugins"].firstMatch
        XCTAssertTrue(update.wait(for: \.isHittable, toEqual: true, timeout: 8))
        XCTAssertEqual(plugins.label, "Plugin updates")
        XCTAssertEqual(plugins.value as? String, "1 available")
        XCTAssertLessThanOrEqual(update.frame.maxY, plugins.frame.minY)
        XCTAssertLessThanOrEqual(plugins.frame.maxY, all["more-row-openclaw-skills"].firstMatch.frame.minY)
        XCTAssertFalse(all["more-row-update-hermes"].firstMatch.exists)
        for (row, target) in [(update, "openclaw.updates.check"), (plugins, "openclaw.plugins.refresh")] {
            tap(row)
            XCTAssertTrue(all[target].firstMatch.waitForExistence(timeout: 8))
            tap(app.navigationBars.buttons["BackButton"].firstMatch)
            XCTAssertTrue(row.waitForExistence(timeout: 6))
        }
        shot(installed ? "OpenClaw Installed" : "OpenClaw Marketplace")
        checkMarketplace(app, gateway: installed ? .installed : .openClaw, shot: shot)
        for _ in 0..<4 where !board.isHittable { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(board.waitForExistence(timeout: 8))
        XCTAssertFalse(all["more-row-kanban"].firstMatch.exists)
        XCTAssertFalse(all["more-row-openclaw-models"].firstMatch.exists)
        shot("OpenClaw work in More")
        tap(settings)
        let close = app.navigationBars["Settings"].buttons["settings.close"].firstMatch
        XCTAssertTrue(close.waitForExistence(timeout: 6))
        XCTAssertTrue(app.buttons["settings.edit-tabs"].exists)
        shot("OpenClaw settings")
        let query = phone ? "Channels" : "MCP Servers"
        let row = phone ? "messaging" : "openclaw-mcp"
        let duplicate = phone ? "channels" : "mcp"
        let search = app.searchFields["settings.search"]
        if !search.exists { tap(app.navigationBars.buttons["settings.search"]) }
        tap(search)
        search.typeText(query)
        let result = app.buttons["settings.result.more:" + row]
        XCTAssertTrue(result.waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["settings.result.openclaw:" + duplicate].exists)
        tap(result)
        XCTAssertTrue(app.navigationBars[query].waitForExistence(timeout: 8))
        tap(app.navigationBars[query].buttons.element(boundBy: 0))
        tap(close)
        tap(board)
        XCTAssertTrue(all["openclaw.workboard.board"].firstMatch.waitForExistence(timeout: 12))
        shot("OpenClaw Workboard")
        tap(app.navigationBars.buttons.element(boundBy: 0))
        tap(chats)
        if !composer.exists { tap(main) }
        XCTAssertTrue(composer.waitForExistence(timeout: 5))
        XCTAssertEqual(composer.value as? String, "Keep this draft")
        shot("OpenClaw draft after returning")
    }
}
