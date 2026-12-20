import Testing
import UIKit
import WebKit
@testable import HermesHQNative

extension OnePasswordAllowTests {
    // Run in the serialized suite that owns the simulated add-on status. This uses
    // the same local WKWebView as a device, with no password provider or network.
    @Test func firstSiteFillStaysVisibleUntilConfirmed() async throws {
        final class Recorder: PromptSheetDelegate {
            var answers: [String] = []
            func promptSheet(_ sheet: PromptSheetController, answer value: String) { answers.append(value) }
            func promptSheetTucked(_ sheet: PromptSheetController) {}
        }
        let previous = OnePasswordAllowModel.known
        OnePasswordAllowModel.known = Wire.Status(supported: true)
        defer { OnePasswordAllowModel.known = previous }
        let prompt = ValuePrompt(id: "demo-login", kind: .vaultSaveLogin,
                                 params: ["origin": "https://shop.example.com", "site": "shop.example.com"])
        let (sheet, navigation) = PromptSheetController.make(prompt, botName: "Ivy")
        let recorder = Recorder()
        sheet.delegate = recorder
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = navigation
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        window.layoutIfNeeded()
        func formViews(_ view: UIView) -> [UIView] {
            if view is WKWebView || view is UITextField { return [view] }
            return view.subviews.flatMap(formViews)
        }
        let views = formViews(sheet.view)
        #expect(views.count == 1)
        let web = try #require(views.first as? WKWebView)
        let save = try #require(sheet.navigationItem.rightBarButtonItem)
        func waitFor(_ ready: () -> Bool) async throws {
            let deadline = ContinuousClock.now + .seconds(8)
            while !ready(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
            try #require(ready())
        }
        try await waitFor { !web.isLoading && web.bounds.width > 0 }
        #expect(!save.isEnabled && !web.configuration.websiteDataStore.isPersistent)
        // Keep fixture variables local to each evaluation, including across a form reset.
        func run(_ script: String) async throws -> Bool {
            let result = try await web.evaluateJavaScript("""
                (() => {
                  const u = document.getElementById('u'), p = document.getElementById('p');
                  \(script)
                })()
                """) as? Bool
            return result == true
        }

        // Only the first field reports input. The provider finishes both in the same turn.
        let visible = try await run("""
            u.value = 'ivy@example.com';
            u.dispatchEvent(new Event('input'));
            p.value = 'demo-password';
            return u.offsetWidth > 0 && p.offsetWidth > 0 && p.type === 'password';
            """)
        #expect(visible)
        try await waitFor { save.isEnabled }
        #expect(recorder.answers.isEmpty)
        #expect(sheet.value == #"{"identifier":"ivy@example.com","password":"demo-password"}"#)

        // A correction invalidates the pair. The next pick returns without a change event.
        _ = try await run("p.value = ''; return p.dispatchEvent(new Event('change'))")
        try await waitFor { !save.isEnabled }
        _ = try await run("p.value = 'updated-password'; return window.dispatchEvent(new Event('focus'))")
        try await waitFor { save.isEnabled }
        #expect(recorder.answers.isEmpty)
        _ = try await run("return p.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter'}))")
        try await waitFor { !recorder.answers.isEmpty }
        #expect(recorder.answers == [#"{"identifier":"ivy@example.com","password":"updated-password"}"#])
        sheet.clear()
        let cleared = try await run("return u.value === '' && p.value === ''")
        #expect(cleared && sheet.value == nil && !save.isEnabled)
    }
}
