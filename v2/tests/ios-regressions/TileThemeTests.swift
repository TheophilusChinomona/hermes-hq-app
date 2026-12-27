import Foundation
import Testing
import UIKit
import WebKit
@testable import HermesHQNative

// The owner, 2026-12-26: a tile whose page draws itself kept its own white or grey card in every theme. It now gets
// the same colors a still page gets, in the picture on the board, in widgets and while it runs.
@Suite("Tile theme") @MainActor
struct TileThemeTests {
    /// A tile as the add-on's kit makes it.
    private static let kit = """
    <!doctype html><html class="look-soft"><head><title>Orders</title><style>
    :root{--page:var(--card,#fefefe);--ink:var(--foreground,#17191e);--tint:var(--accent,#2563eb)}
    body{margin:0;background:var(--page);color:var(--ink);font:20px system-ui}b{color:var(--tint)}</style></head>
    <body><main id="tile"></main><script>
    var n=48;tile.innerHTML='<b>Orders</b><p id=count>48</p>';window.next=function(){count.textContent=++n}
    </script></body></html>
    """
    /// The same page with a look of its own.
    private static let fixed = kit.replacingOccurrences(of: "</style>", with:
        ":root.look-soft{color-scheme:dark;--page:#0b1222;--ink:#eaf0ff;--tint:#62a3ff}</style>")

    private func theme(_ skin: String) -> ThemeSet {
        ThemeResolver.resolve(ThemeState(skinID: skin, desktopLook: false, highContrast: false, uiScalePercent: 100))
    }

    private func rgb(_ color: UIColor, _ traits: UITraitCollection) -> [Int] {
        var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
        color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
        return [r, g, b].map { Int((min(1, max(0, $0)) * 255).rounded()) }
    }

    /// Ground, words and accent as the page shows them.
    private func look(_ web: WKWebView) async throws -> [[Int]] {
        let read = """
        JSON.stringify([getComputedStyle(document.body).backgroundColor,getComputedStyle(document.body).color,
        getComputedStyle(document.querySelector('b')).color].map(c=>c.match(/[\\d.]+/g).slice(0,3).map(Number)))
        """
        let text = try #require(try await web.evaluateJavaScript(read) as? String)
        return try JSONDecoder().decode([[Int]].self, from: Data(text.utf8))
    }

    private func run(_ html: String, _ traits: UITraitCollection, _ body: (InlinePageWebView) async throws -> Void) async throws {
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(x: 0, y: 0, width: 200, height: 200)
        let web = InlinePageWebView(html: html, theme: TileTheme.script(traits)) {}
        web.overrideUserInterfaceStyle = traits.userInterfaceStyle
        web.frame = window.bounds
        window.addSubview(web)
        window.isHidden = false
        defer { web.invalidate(); window.isHidden = true }
        for _ in 0..<100 {
            if (try? await web.evaluateJavaScript("document.readyState==='complete'&&!!document.querySelector('b,p')")) as? Bool == true { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try await body(web)
    }

    @Test(arguments: ["ios", "midnight", "nous"], [UIUserInterfaceStyle.light, .dark])
    func aTileThatDrawsItselfWearsTheTheme(_ skin: String, _ style: UIUserInterfaceStyle) async throws {
        let traits = UITraitCollection(userInterfaceStyle: style)
        try await ThemeTable.$testSet.withValue(theme(skin)) {
            try await run(Self.kit, traits) { web in
                let seen = try await look(web)
                #expect(seen[0] == rgb(ChatPalette.elevated, traits))
                #expect(seen[2] == rgb(ChatPalette.tint, traits))
                #expect(!web.isOpaque)
            }
            try await run(Self.fixed, traits) { web in
                let seen = try await look(web)
                let own: [[Int]] = [[11, 18, 34], [234, 240, 255], [98, 163, 255]]
                #expect(seen == own)
            }
        }
    }

    @Test func aRunningTileTakesANewThemeAndKeepsItsPlace() async throws {
        let light = UITraitCollection(userInterfaceStyle: .light), dark = UITraitCollection(userInterfaceStyle: .dark)
        try await run(Self.kit, light) { web in
            _ = try await web.evaluateJavaScript("next();next();0")
            _ = try await web.evaluateJavaScript(TileTheme.apply(dark))
            let seen = try await look(web)
            #expect(seen[0] == rgb(ChatPalette.elevated, dark))
            let count = try await web.evaluateJavaScript("count.textContent") as? String
            #expect(count == "50")
        }
    }

    /// The web view can learn that the app went dark after the page got its new look.
    @Test func aPageWithADarkSideOfItsOwnReadsWhicheverComesFirst() async throws {
        let light = UITraitCollection(userInterfaceStyle: .light), dark = UITraitCollection(userInterfaceStyle: .dark)
        let page = "<style>body{background:#fff3db;color:var(--foreground)}@media(prefers-color-scheme:dark){body{background:#102638}}</style><b>12</b>"
        let turns: [(UITraitCollection, UITraitCollection, [Int])] = [(light, dark, [16, 38, 56]), (dark, light, [255, 243, 219])]
        for (from, to, ground) in turns {
            try await run(page, from) { web in
                _ = try await web.evaluateJavaScript(TileTheme.apply(to))
                web.overrideUserInterfaceStyle = to.userInterfaceStyle
                var seen = try await look(web)
                for _ in 0..<50 {
                    if seen[0] == ground { break }
                    try await Task.sleep(for: .milliseconds(100))
                    seen = try await look(web)
                }
                #expect(seen[0] == ground)
                #expect(seen[1] == rgb(ChatPalette.label, to))
            }
        }
    }

    /// A face-down card's words match the card on purpose.
    @Test func aTilesOwnColorsAreNeverChanged() async throws {
        let page = "<style>body{color:var(--foreground)}b{background:#2563eb;color:#2563eb}</style><b>Seven</b>"
        try await run(page, UITraitCollection(userInterfaceStyle: .dark)) { web in
            try await Task.sleep(for: .milliseconds(500))
            let seen = try await look(web)
            #expect(seen[2] == [37, 99, 235])
        }
    }

    private typealias Page = (html: String, dark: [Bool])
    nonisolated private static let written: [Page] = [
        ("<p>Order #1042</p><script>1</script>", [false, true]),
        ("<p>12</p><canvas></canvas><script>1</script>", [false, false]),
        ("<div></div><p>12</p><script>const c=document.createElement('canvas')</script>", [false, false]),
        ("<style>:root{color-scheme:light}</style><p>12</p>", [false, false]),
        ("<style>:root{color-scheme:dark}</style><p>12</p>", [true, true]),
        ("<style>body{background:linear-gradient(#fff,#eee)}</style><p>12</p>", [false, false]),
        ("<style>html{--card:#0b1222;--foreground:#eaf0ff}body{background:var(--card);color:var(--foreground)}</style><p>12</p>", [true, true]),
        ("<style>body{background:#fff}p{color:var(--foreground,#111)}</style><p>12</p><canvas></canvas>", [false, false]),
        ("<p style='color:#222'>12</p><script>1</script>", [false, false]),
        ("<style>body{color:#1f2937}a{color:var(--accent,#2563eb)}</style><p>12</p>", [false, false]),
        ("<style>.c{background:#fff}a{color:var(--accent)}</style><p class=c>12</p>", [false, false]),
        ("<style>.k{background:#fff}b{color:var(--foreground)}</style><p>12</p><b class=k></b>", [false, true]),
        ("<style>:root{color-scheme:light dark}body{background:light-dark(#fff,#111)}</style><p>12</p>", [false, true]),
    ]

    /// Which side a page ends up on in a light and in a dark app. The desktop reads the same pages in
    /// tests/page-theme.test.ts.
    @Test(arguments: written)
    func aPageKeepsTheSideItIsWrittenFor(_ html: String, _ expected: [Bool]) async throws {
        for (style, dark) in zip([UIUserInterfaceStyle.light, .dark], expected) {
            try await run(html, UITraitCollection(userInterfaceStyle: style)) { web in
                // The words the page ends with, and what is behind them.
                let read = """
                (()=>{const l=c=>{const m=c.match(/[\\d.]+/g).map(Number);return m.length>3&&m[3]<.5?null:(m[0]*3+m[1]*6+m[2])/2550};
                const at=e=>l(getComputedStyle(e).backgroundColor);
                return JSON.stringify([l(getComputedStyle(document.querySelector('p')).color),at(document.body)??at(document.documentElement)])})()
                """
                let text = try #require(try await web.evaluateJavaScript(read) as? String)
                let seen = try JSONDecoder().decode([Double?].self, from: Data(text.utf8))
                let words = try #require(seen[0])
                #expect((words > 0.5) == dark, "words in \(style == .dark ? "dark" : "light")")
                if let ground = seen[1] { #expect((ground < 0.5) == dark) }
            }
        }
    }

    @Test func onlyADrawingKeepsTheLookItStartedIn() {
        #expect(TileTheme.redraws("<canvas id=c></canvas>"))
        #expect(TileTheme.redraws("<script>getComputedStyle(r).getPropertyValue('--card')</script>"))
        #expect(!TileTheme.redraws(Self.kit))
    }
}
