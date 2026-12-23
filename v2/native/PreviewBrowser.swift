#if targetEnvironment(macCatalyst)
import AuthenticationServices
import Observation
import SwiftUI
import UIKit

/// One instance per attempt, owned by the initiating form. Both routes use HQ's
/// normal loopback relay, fresh PKCE verifier, state check and credential exchange.
@MainActor @Observable final class PreviewBrowser: NousBrowser {
    typealias Launch = @MainActor (URL, @escaping @MainActor (Bool) -> Void) -> Void
    let external: Bool
    let gateway: URL?
    private(set) var waiting = false
    private(set) var failedToOpen = false
    private(set) var wasCancelled = false
    var failureMessage: String {
        external ? NSLocalizedString("Workspace couldn’t open your default browser. Check your browser settings and try again.", comment: "Sign-in")
            : NSLocalizedString("Workspace couldn’t open the sign-in window. Try Sign In via Browser.", comment: "Sign-in")
    }
    @ObservationIgnored private var cancelled: (@MainActor () -> Void)?
    @ObservationIgnored private let launch: Launch
    @ObservationIgnored private var sheet: WebAuthBrowser?

    init(external: Bool, gateway: URL? = nil, launch: @escaping Launch = { url, completion in
        UIApplication.shared.open(url, options: [:]) { opened in completion(opened) }
    }) {
        self.external = external
        self.gateway = gateway
        self.launch = launch
    }

    // Only the two native authorization URLs constructed by HQ may go to the
    // default browser. Service headers stay in the original Access controller.
    static func allows(_ url: URL, redirect: URL?, gateway: URL? = nil) -> Bool {
        guard let redirect, redirect.scheme == "http", redirect.host == "127.0.0.1",
              let port = redirect.port, (1...65535).contains(port),
              redirect.absoluteString == "http://127.0.0.1:\(port)/callback",
              url.scheme == "https", url.host?.isEmpty == false,
              url.user == nil, url.password == nil, url.fragment == nil,
              let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return false }
        let matchesGateway: Bool
        if let gateway {
            matchesGateway = gateway.scheme?.lowercased() == "https" &&
                gateway.host?.isEmpty == false &&
                url.host?.lowercased() == gateway.host?.lowercased() &&
                (url.port ?? 443) == (gateway.port ?? 443) &&
                url.path.hasSuffix("/auth/native/authorize")
        } else {
            matchesGateway = url.path.hasSuffix("/auth/native/authorize")
        }
        let portal = gateway == nil && url.host == Portal.base.host && url.port == Portal.base.port && url.path == "/oauth/authorize"
        guard matchesGateway || portal else { return false }
        func unique(_ name: String) -> String? {
            let matches = items.filter { $0.name == name }
            return matches.count == 1 ? matches.first?.value : nil
        }
        return unique("redirect_uri") == redirect.absoluteString &&
            unique("code_challenge_method") == "S256" &&
            unique("code_challenge")?.isEmpty == false && unique("state")?.isEmpty == false
    }

    func open(_ url: URL, userCancelled: @escaping @MainActor () -> Void) -> Bool {
        open(url, redirectURI: nil, userCancelled: userCancelled)
    }

    func open(_ url: URL, redirectURI: URL?, userCancelled: @escaping @MainActor () -> Void) -> Bool {
        guard !waiting else { return false }
        cancelled = userCancelled
        waiting = true
        if external {
            guard Self.allows(url, redirect: redirectURI, gateway: gateway) else {
                failedToOpen = true
                close()
                return false
            }
            launch(url) { [weak self] opened in
                guard let self, self.waiting else { return }
                AppLog.note("auth", opened ? "default browser opened" : "default browser unavailable")
                if !opened { self.failedToOpen = true; self.cancel() }
            }
            return true
        }
        let auth = WebAuthBrowser(anchor: UIApplication.shared.hqKeyWindow, isPrivate: NousSheetLogin.isPrivate)
        sheet = auth
        guard auth.open(url, redirectURI: redirectURI, userCancelled: { [weak self] in
            guard let self, self.waiting else { return }
            self.failedToOpen = self.sheet?.presentationFailed == true
            self.cancel()
        }) else {
            failedToOpen = true
            close()
            return false
        }
        return true
    }

    func cancel() {
        guard waiting else { return }
        wasCancelled = !failedToOpen
        let finish = cancelled
        close()
        finish?()
    }

    func close() {
        waiting = false
        cancelled = nil
        sheet?.close()
        sheet = nil
    }
}

struct PreviewBrowserControls: View {
    let browser: PreviewBrowser?
    let canOpen: Bool
    let signIn: () -> Void

    var body: some View {
        if let browser, browser.waiting {
            VStack(spacing: dp(4)) {
                Text(browser.external
                     ? NSLocalizedString("Finish signing in with your browser, then return to Workspace.", comment: "Sign-in")
                     : NSLocalizedString("If the sign-in window didn’t open, cancel and try your browser.", comment: "Sign-in"))
                    .font(Font.hq(.footnote))
                    .foregroundStyle(Color.hqLabel2)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                Button("Cancel Sign-In", role: .cancel) { browser.cancel() }
                    .keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("preview.cancel-sign-in")
            }
            .frame(maxWidth: .infinity)
        } else if canOpen {
            Button(action: signIn) {
                Label("Sign In via Browser", systemImage: "arrow.up.right.square")
                    .font(Font.hq(.subheadline))
                    .frame(maxWidth: .infinity, minHeight: dp(34))
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .foregroundStyle(Color.hqTintText)
            .help("Opens your default browser and uses its signed-in account.")
            .accessibilityHint("Uses the account in your default browser.")
            .accessibilityIdentifier("preview.browser-sign-in")
        }
    }
}
#endif
