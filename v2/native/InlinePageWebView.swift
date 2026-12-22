import UIKit
import WebKit

/// One locally approved HTML string per view. No file access or chat message handlers.
@MainActor final class InlinePageWebView: WKWebView, WKNavigationDelegate, WKUIDelegate {
    private var onFailure: (() -> Void)?
    private var initialLoad: WKNavigation?
    private var started = false

    private var painted: (() -> Void)?

    init(html: String, drawingAllowed: (@MainActor () -> Bool)? = nil, painted: (() -> Void)? = nil,
         onFailure: @escaping () -> Void) {
        self.painted = painted
        self.onFailure = onFailure
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.allowsInlineMediaPlayback = true
        config.allowsAirPlayForMediaPlayback = false
        config.allowsPictureInPictureMediaPlayback = false
        config.setURLSchemeHandler(Document(html), forURLScheme: Document.scheme)

        // Peer connections can use sockets outside URL filtering. Older iOS versions
        // also lack a geolocation delegate. Disable both before any page script runs.
        config.userContentController.addUserScript(WKUserScript(source: """
            for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'])
                Object.defineProperty(window, key, { value: undefined, writable: false, configurable: false });
            Object.defineProperty(Navigator.prototype, 'geolocation', { value: undefined, configurable: false });
            for (const type of ['drop', 'paste'])
                window.addEventListener(type, event => {
                    if ((event.dataTransfer ?? event.clipboardData)?.files.length) {
                        event.preventDefault();
                        event.stopImmediatePropagation();
                    }
                }, true);
            """, injectionTime: .atDocumentStart, forMainFrameOnly: false))

        super.init(frame: .zero, configuration: config)
        navigationDelegate = self
        uiDelegate = self
        allowsLinkPreview = false
        scrollView.contentInsetAdjustmentBehavior = .never

        // The delegate only sees navigations. Install the resource filter before
        // starting the document, and leave the view empty if compilation fails.
        Task { [weak self] in
            let rules = try? await WKContentRuleListStore.default()?.compileContentRuleList(
                forIdentifier: "hq-inline-page-v1", encodedContentRuleList: Self.rules)
            guard let self, self.onFailure != nil else { return }
            guard let rules, drawingAllowed?() != false else { fail(); return }
            configuration.userContentController.add(rules)
            initialLoad = load(URLRequest(url: Document.url))
            if initialLoad == nil { fail() }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private static let rules = """
        [
          {"trigger":{"url-filter":".*"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^\(Document.url.absoluteString)$"},"action":{"type":"ignore-previous-rules"}},
          {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}}
        ]
        """

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard !started, action.targetFrame?.isMainFrame == true, action.navigationType == .other,
              action.request.url == Document.url else { return .cancel }
        started = true
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard navigation === initialLoad else { return }
        let callback = painted
        painted = nil
        callback?()
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if navigation === initialLoad { fail() }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if navigation === initialLoad { fail() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { fail() }

    func invalidate() {
        painted = nil
        onFailure = nil
        navigationDelegate = nil
        uiDelegate = nil
        stopLoading()
    }

    private func fail() {
        let callback = onFailure
        onFailure = nil
        callback?()
    }

    func webView(_ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType) async -> WKPermissionDecision { .deny }

    func webView(_ webView: WKWebView, requestDeviceOrientationAndMotionPermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, decisionHandler: @escaping @MainActor @Sendable (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }

    @available(iOS 27.0, *)
    func webView(_ webView: WKWebView, requestGeolocationPermissionFor origin: WKSecurityOrigin,
                 initiatedBy frame: WKFrameInfo) async -> WKPermissionDecision { .deny }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo) async -> [URL]? { nil }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

    func webView(_ webView: WKWebView, contextMenuConfigurationFor elementInfo: WKContextMenuElementInfo)
        async -> UIContextMenuConfiguration? { nil }

    // A response header applies before parsing and supports sandbox, unlike a CSP meta tag.
    private final class Document: NSObject, WKURLSchemeHandler {
        static let scheme = "hq-inline"
        static let url = URL(string: "\(scheme)://game/")!
        private var body: Data?

        init(_ html: String) {
            let viewport = #"<meta name="viewport" content="width=device-width, initial-scale=1">"#
            body = Data(("<!doctype html>" + viewport + html).utf8)
        }

        func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
            let headers = [
                "Content-Type": "text/html; charset=utf-8",
                "Cache-Control": "no-store",
                "X-DNS-Prefetch-Control": "off",
                "Permissions-Policy": "camera=(), microphone=(), geolocation=(), accelerometer=(), gyroscope=(), magnetometer=()",
                "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; " +
                    "style-src 'unsafe-inline'; img-src data:; media-src data:; connect-src 'none'; worker-src 'none'; " +
                    "frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
            ]
            guard task.request.url == Self.url, let body,
                  let response = HTTPURLResponse(url: Self.url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)
            else {
                task.didFailWithError(URLError(.unsupportedURL))
                return
            }
            self.body = nil
            task.didReceive(response)
            task.didReceive(body)
            task.didFinish()
        }

        func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
    }
}
