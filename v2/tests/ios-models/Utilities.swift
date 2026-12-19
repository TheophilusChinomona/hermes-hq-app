// Stand-ins for the host types. The harness compiles the production page,
// index and navigation code, without a gateway, WebKit process or live UI.
nonisolated struct ChatMessage: Sendable {
    enum Role: Sendable { case user, assistant, system }
    let id: String
    let text: String
    var revision = 0
    var role = Role.assistant
    var isStreaming = false
    var isPending = false
}

nonisolated enum ChatTranscript {
    static func blocks(_ message: ChatMessage) -> String { message.text }
    static func readableText(_ value: String) -> String { value }
}

nonisolated struct ComposioToolkit: Sendable { var slug: String }
nonisolated struct ToolkitPage: Sendable { var items: [ComposioToolkit]; var next: String }
nonisolated struct PageError: Error { let message = "Page unavailable" }

actor ComposioClient {
    var calls = [String]()
    private var slow: CheckedContinuation<Void, Never>?
    private var failed = false

    func resume() { slow?.resume(); slow = nil }

    func toolkits(session: String, search: String, cursor: String, limit: Int, connectedOnly: Bool) async throws(PageError) -> ToolkitPage {
        calls.append(session + "|" + search + "|" + cursor)
        if session == "old" { await withCheckedContinuation { slow = $0 } }
        if session == "later-error", cursor == "second", !failed { failed = true; throw PageError() }
        let first = ComposioToolkit(slug: session + search)
        let items = cursor.isEmpty ? [first] : [first, ComposioToolkit(slug: "last")]
        let next = cursor.isEmpty || session == "repeat" ? "second" : ""
        return ToolkitPage(items: items, next: next)
    }
}

class UICollectionView {}
@MainActor class BotChatInput {
    @MainActor init(page: String) {}
    let textView = TextView()
    class TextView { var isFirstResponder = true; var markedTextRange: Int? }
    class Highlight { func show(_ path: Int?, in list: UICollectionView) {} }
    var resultHighlight = Highlight()
    var available = true
    var opened: String?
    func submit() { if available { opened = text } }
    var text = ""
}

enum UIApplication { static let didReceiveMemoryWarningNotification = Notification.Name("memory") }
enum WKNavigationActionPolicy { case allow, cancel }
struct WKNavigationAction {
    struct Frame { let isMainFrame = true }
    let request: URLRequest
    var targetFrame: Frame? = Frame()
}
class WKNavigation {}
protocol WKNavigationDelegate: AnyObject {}
class WKWebViewConfiguration {
    enum Store { case ephemeral; static func nonPersistent() -> Store { .ephemeral } }
    enum Media { case all }
    var mediaTypesRequiringUserActionForPlayback = Media.all
    var websiteDataStore = Store.ephemeral
}
class WKWebView {
    var url: URL?
    weak var navigationDelegate: (any WKNavigationDelegate)?
    var interacted = false
    var stopped = false
    init(frame: CGRect, configuration: WKWebViewConfiguration) {}
    func stopLoading() { stopped = true }
    func setAllMediaPlaybackSuspended(_ suspended: Bool) {}
}
typealias ReadingWebView = WKWebView
class PhoneBrowser { func updatePage() {} }

@main struct UtilityTests {
    static func main() async {
        await library()
        await paging()
        await replacement()
        browser()
        print("Passed Library, pagination, search replacement and browser recovery")
    }

    static func library() async {
        let index = PhoneLibraryIndex()
        let first = ChatMessage(id: "one", text: "https://a.invalid/path")
        let second = ChatMessage(id: "two", text: "https://a.invalid/path https://b.invalid/path")
        let live = ChatMessage(id: "stream", text: "https://partial.invalid", isStreaming: true)
        let rows = [first, second, live, ChatMessage(id: "system", text: "https://system.invalid", role: .system)]
        let initial = await index.read(rows, scope: "chat", saved: ["one"])
        precondition(initial?.links.compactMap(\.host) == ["a.invalid", "b.invalid"])
        precondition(initial?.bookmarks == [first.text])
        let edited = ChatMessage(id: "two", text: "https://c.invalid/document", revision: 1)
        let update = await index.read([edited], scope: "chat", saved: ["one"])
        precondition(update?.links.compactMap(\.host) == ["c.invalid"] && update?.bookmarks.isEmpty == true)
        let other = await index.read([ChatMessage(id: "two", text: "No links", revision: 1)], scope: "other", saved: [])
        precondition(other?.links.isEmpty == true)
        precondition(safeReadingURL(URL(string: "http://example.invalid")) == nil)
        precondition(safeReadingURL(URL(string: "https://demo:example@example.invalid")) == nil)
    }

    static func paging() async {
        let pages = ComposioPages()
        let client = ComposioClient()
        func target(_ session: String, _ search: String = "") -> ComposioPages.Request {
            .init(session: session, search: search, connected: false, revision: 0)
        }
        let first = target("later-error")
        await pages.load(first, client: client, all: false)
        await pages.load(first, client: client, all: false)
        let initialCalls = await client.calls
        precondition(initialCalls == ["later-error||"] && !pages.complete)
        pages.more()
        await pages.load(first, client: client, all: false)
        precondition(pages.error != nil && pages.items.map(\.slug) == ["later-error"])
        pages.more()
        await pages.load(first, client: client, all: false)
        precondition(pages.complete && pages.items.map(\.slug) == ["later-error", "last"])
        await pages.load(target("repeat"), client: client, all: true)
        precondition(pages.error != nil && pages.items.map(\.slug) == ["repeat", "last"])
        let late = Task { await pages.load(target("old"), client: client, all: false) }
        for _ in 0..<1000 {
            if await client.calls.last == "old||" { break }
            await Task.yield()
        }
        let started = await client.calls.last
        precondition(started == "old||")
        let superseded = Task { await pages.load(target("new", "unused"), client: client, all: false) }
        await Task.yield()
        superseded.cancel()
        await pages.load(target("new", "latest"), client: client, all: false)
        await client.resume()
        await late.value
        await superseded.value
        let calls = await client.calls
        precondition(!calls.contains("new|unused|") && pages.items.map(\.slug) == ["newlatest"])
        await pages.load(nil, client: client, all: false)
        precondition(pages.request == nil && pages.items.isEmpty)
        await pages.load(first, client: client, all: true)
        precondition(pages.complete && pages.items.map(\.slug) == ["later-error", "last"])
        precondition(!ComposioFilters().needsAllPages && ComposioFilters(order: .ascending).needsAllPages)
        precondition(ComposioFilters(scope: .noAuth).needsAllPages && ComposioFilters(letter: "A").needsAllPages)
    }

    static func replacement() async {
        let input = WorkSearchInput(page: "tasks")
        var applied = [String]()
        func edit(_ text: String) {
            input.text = text
            input.refreshResults(for: text, in: UICollectionView()) {
                applied.append(text)
                input.available = !text.isEmpty
            }
        }
        edit("A"); edit("B"); edit("A")
        precondition(!input.available)
        try? await Task.sleep(for: .milliseconds(150))
        precondition(applied == ["A"])
        edit("keyboard")
        input.submit()
        precondition(input.opened == "keyboard" && applied == ["A", "keyboard"])
        edit("unseen"); edit("")
        input.textView.isFirstResponder = false
        edit("restored")
        precondition(applied == ["A", "keyboard", "", "restored"])
    }

    static func browser() {
        let first = PhoneReadingPage(scope: "first")
        let owner = PhoneBrowser()
        first.browser = owner
        let view = first.attach()
        let url = URL(string: "https://example.invalid/page")!
        let old = WKNavigation()
        let current = WKNavigation()
        first.webView(view, decidePolicyFor: .init(request: URLRequest(url: url))) { precondition($0 == .allow) }
        first.webView(view, didStartProvisionalNavigation: old)
        first.webView(view, didStartProvisionalNavigation: current)
        first.webView(view, didFailProvisionalNavigation: old, withError: PageError())
        precondition(first.retry == nil)
        first.webView(view, didFail: current, withError: PageError())
        precondition(first.ready == nil && first.retry == url)
        first.webView(view, didStartProvisionalNavigation: current)
        view.url = url
        first.webView(view, didFinish: current)
        precondition(first.ready == url && first.retry == nil)
        first.webViewWebContentProcessDidTerminate(view)
        precondition(first.ready == nil && first.retry == url)
        var post = URLRequest(url: url)
        post.httpMethod = "POST"
        first.webView(view, decidePolicyFor: .init(request: post)) { precondition($0 == .allow) }
        first.webView(view, didStartProvisionalNavigation: current)
        first.webView(view, didFailProvisionalNavigation: current, withError: PageError())
        precondition(first.retry == nil && first.ready == nil)
        first.webView(view, didStartProvisionalNavigation: current)
        first.webView(view, didFinish: current)
        first.webViewWebContentProcessDidTerminate(view)
        precondition(first.retry == nil)
        let unsafe = URLRequest(url: URL(string: "https://user:demo@example.invalid")!)
        first.webView(view, decidePolicyFor: .init(request: unsafe)) { precondition($0 == .cancel) }
        first.hide(owner)
        let second = PhoneReadingPage(scope: "second")
        second.browser = owner
        let form = second.attach()
        form.interacted = true
        second.hide(owner)
        NotificationCenter.default.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        precondition(view.stopped && !form.stopped)
        precondition(first.attach() !== view && second.attach() === form)
        let chats = (1...20).map { PhoneReadingPage(scope: String($0)) }
        let hidden = chats.map { page in
            page.browser = owner
            let content = page.attach()
            page.hide(owner)
            return content
        }
        precondition(hidden.filter { !$0.stopped }.count == 1 && !hidden.last!.stopped)
        let active = chats.last!.attach()
        chats.last!.browser = owner
        NotificationCenter.default.post(name: UIApplication.didReceiveMemoryWarningNotification, object: nil)
        precondition(!active.stopped && !form.stopped)
    }
}
