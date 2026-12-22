import Testing
import UIKit
@testable import HermesHQNative

@MainActor
struct MemoSpacingTests {
    private let now = Date()

    private func memo(_ id: String, words: String, pending: Bool = false) -> ChatMessage {
        let text = MemoText.reference(path: "/fixture/voice-memo-\(id).m4a", said: .text(words))
        var message = ChatMessage(id: id, role: .user, parts: [.text(text)], timestamp: now, rowId: nil)
        message.isPending = pending
        return message
    }

    @Test func threadPreviewSeparatesTheOpeningMemoFromTheLatestTranscript() throws {
        let messages = [memo("1", words: String(repeating: "Sort the books by author. ", count: 9)),
                        memo("2", words: String(repeating: "Keep the atlases together. ", count: 8))]
        let anchor = ChatMessage(id: "anchor", role: .user, parts: [.text("Books")], timestamp: now, rowId: nil)
        for open in [true, false] {
            let thread = ChatThread(id: "books", startedAt: now, messages: messages, running: open, scope: "books")
            var input = ChatRowBuilder.Input(messages: [anchor], isRunning: false, botName: "Ivy", expanded: [])
            input.threads[anchor.id] = [.init(thread: thread, open: open)]
            let row = try #require(ThreadRows.rows(under: anchor, input: input).first)
            for category in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
                for width: CGFloat in [320, 402, 768] {
                    let layout = TextLayout.make(row, width: width, style: .make(category: category))
                    guard case .thread(let preview) = layout.content else { Issue.record("Missing preview"); return }
                    let frames = preview.inner.compactMap { item -> CGRect? in
                        guard case .bubble(let bubble) = item.layout.content else { return nil }
                        return bubble.frame.offsetBy(dx: item.frame.minX, dy: item.frame.minY)
                    }
                    try #require(frames.count == 2)
                    #expect(frames[1].minY - frames[0].maxY == ChatMetrics.runGap)
                }
            }
        }
    }

    @Test func consecutiveTranscriptsStayApartWhileSendingAndAfterDelivery() throws {
        let session = SpyChatSession()
        session.messages = []
        let screen = ChatViewController(session: session)
        let scene = try #require(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = screen
        window.isHidden = false
        defer { window.isHidden = true; window.rootViewController = nil }
        screen.view.layoutIfNeeded()
        let table = screen.tableViewForTests
        let style = ChatStyleCache.shared.style(for: screen.traitCollection.preferredContentSizeCategory)
        let scope = UUID().uuidString
        func show(_ messages: [ChatMessage]) {
            let input = ChatRowBuilder.Input(messages: messages, isRunning: true, botName: "Ivy",
                                             expanded: [], now: now, scope: scope)
            let rows = Array(ChatRowBuilder.build(input).reversed())
            for row in rows { _ = TextLayout.layout(row, width: table.bounds.width, style: style) }
            screen.applyRowsForTests(rows)
        }
        let first = memo("1", words: String(repeating: "Please sort the books by author. ", count: 9), pending: false)
        show([first])
        for pending in [true, false] {
            let words = pending ? "One more thing." : String(repeating: "Keep the atlases together. ", count: 8)
            show([first, memo("2", words: words, pending: pending)])
            let bubbles = table.visibleCells.compactMap { $0 as? ChatBubbleCell }
            try #require(bubbles.count == 2)
            let frames = bubbles.map { $0.contentView.convert($0.bubbleFrame, to: window) }.sorted { $0.minY < $1.minY }
            let gap = frames[1].minY - frames[0].maxY
            #expect(gap >= ChatMetrics.runGap - 0.5)
        }
    }
}
