import Foundation
import UIKit

enum GatewayFailure: Error { case nousFailed, nousCancelled, invalidURL, timeout }
enum AppLog { static func note(_ category: String, _ message: String) {} }
@MainActor enum NousSheetLogin { static let isPrivate = true }
extension UIApplication { var hqKeyWindow: UIWindow? { nil } }

@MainActor final class WebAuthBrowser {
    static var fail = false
    var presentationFailed: Bool { Self.fail }
    init(anchor: UIWindow?, isPrivate: Bool) { precondition(isPrivate) }
    func open(_ url: URL, redirectURI: URL?, userCancelled: @escaping @MainActor () -> Void) -> Bool {
        if Self.fail { Task { userCancelled() } }
        return true
    }
    func close() {}
}

@main @MainActor enum BrowserTests {
    static let gateway = URL(string: "https://example.invalid:10000")!

    static func main() async throws {
        let relay = LoopbackRelay()
        var earlierState: String?
        // Both real URL constructors must round-trip the exact challenge, state and loopback.
        for site in ["studio", "cloud", "wrong-state"] {
            var challenge: String?
            let browser = PreviewBrowser(external: true) { url, opened in
                let items = URLComponents(url: url, resolvingAgainstBaseURL: false)!.queryItems!
                func field(_ name: String) -> String { items.first { $0.name == name }!.value! }
                let redirect = field("redirect_uri")
                precondition(redirect.hasPrefix("http://127.0.0.1:"))
                precondition(url.host == (site == "cloud" ? Portal.base.host : gateway.host))
                precondition(earlierState != field("state"))
                earlierState = field("state")
                challenge = field("code_challenge")
                let state = site == "wrong-state" ? "invalid" : field("state")
                let callback = URL(string: redirect + "?state=" + state + "&code=fixture")!
                opened(true)
                Task {
                    do { _ = try await URLSession.shared.data(from: callback) }
                    catch { fatalError("Local callback could not reach the relay") }
                }
            }
            do {
                let result = try await NousSignIn.run(browser: browser, relay: relay) { redirect, challenge, state in
                    if site == "cloud" {
                        return PortalAuth().authorizeURL(clientId: "fixture", redirect: redirect, challenge: challenge, state: state)
                    }
                    return NousGatewayProtocol.authorizeURL(gateway: gateway, challenge: challenge, redirect: redirect, state: state)
                }
                precondition(site != "wrong-state" && result.outcome.code == "fixture")
                precondition(NousPKCE.challenge(for: result.outcome.verifier) == challenge)
            } catch GatewayFailure.nousFailed {
                precondition(site == "wrong-state")
            }
            precondition(!browser.waiting && relay.liveListeners == 0)
        }
        for scenario in ["declined", "stalled", "sheet", "presentation"] {
            var reply: (@MainActor (Bool) -> Void)?
            WebAuthBrowser.fail = scenario == "presentation"
            let browser = PreviewBrowser(external: scenario == "declined" || scenario == "stalled") { _, opened in
                reply = opened
                if scenario == "declined" { opened(false) }
            }
            let task = Task { try await NousSignIn.run(gateway: gateway, browser: browser, relay: relay) }
            if scenario == "stalled" || scenario == "sheet" {
                while !browser.waiting { await Task.yield() }
                browser.cancel()
                browser.cancel()
                reply?(false)
            }
            do { _ = try await task.value; fatalError("Unverified account accepted") }
            catch GatewayFailure.nousFailed { precondition(browser.failedToOpen) }
            catch GatewayFailure.nousCancelled { precondition(!browser.failedToOpen) }
            precondition(browser.failedToOpen == (scenario == "declined" || scenario == "presentation"))
            precondition(!browser.waiting && relay.liveListeners == 0)
        }
        let correct = URL(string: "http://127.0.0.1:51234/callback")!
        let request = NousGatewayProtocol.authorizeURL(gateway: gateway, challenge: "x", redirect: correct.absoluteString, state: "s")!
        let raw = request.absoluteString
        for bad in [raw.replacingOccurrences(of: "https:", with: "http:"),
                    raw.replacingOccurrences(of: "51234", with: "51235"),
                    raw.replacingOccurrences(of: "S256", with: "plain"),
                    raw + "&state=again", raw + "#fragment",
                    raw.replacingOccurrences(of: "/auth/native/authorize", with: "/unrelated")] {
            precondition(!PreviewBrowser.allows(URL(string: bad)!, redirect: correct))
        }
        let unanswered = await withCheckedContinuation { continuation in
            _ = AlertAnswer(continuation, unanswered: false)
        }
        precondition(!unanswered)
        print("Passed Studio and Cloud callbacks, PKCE, incorrect state, failed launches, cancellation, late replies, URL checks and dismissed alerts.")
    }
}
