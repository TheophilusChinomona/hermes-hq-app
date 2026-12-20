import UIKit
import Testing
@testable import HermesHQNative

@MainActor struct SessionReferenceTests {
    private let style = ChatStyleCache.shared.style(for: .large)

    @Test func replyLinksTheWholeStoredIdAndPreservesCopy() async throws {
        let id = "local-" + String(repeating: "ab12", count: 16)
        let token = "@session:ivy-lab/" + id
        let source = "**Next** \(token). Then (@session:prior_1)."
        let rendered = MarkdownRenderer.render(source, style: style, filePaths: true)
        guard case .text(let text) = try #require(rendered.blocks.first) else { Issue.record("Missing text"); return }
        #expect(text.string == "Next Open chat · @ivy-lab. Then (Open chat).")
        #expect(rendered.plainText == source)
        let first = try #require(text.attribute(.chatLink, at: 5, effectiveRange: nil) as? URL)
        #expect(text.attribute(.chatCopy, at: 5, effectiveRange: nil) as? String == token)
        let ref = try #require(SessionReference(first.absoluteString))
        #expect(ref.profile == "ivy-lab")
        #expect(ref.id == id)
        let last = try #require(text.attribute(.chatLink, at: text.length - 3, effectiveRange: nil) as? URL)
        #expect(SessionReference(last.absoluteString)?.profile == nil)
        #expect(SessionReference(last.absoluteString)?.id == "prior_1")
        let client = FakeGatewayClient()
        client.onRest { _, _ in Data("{\"session_id\":\"\(id)\",\"profile\":\"ivy-lab\",\"messages\":[]}".utf8) }
        let target = RouteSession(client: client, profile: try #require(ref.profile), stored: ref.id)
        #expect(await target.verify(timeout: 1) == .opened)
        #expect(client.restLog.last?.path == "/api/sessions/\(id)/messages")
        #expect(client.restLog.last?.query.contains(URLQueryItem(name: "profile", value: "ivy-lab")) == true)
        #expect(client.calls.isEmpty)
    }

    @Test func preservesCodeAndLinksAndRejectsPartialMatches() throws {
        let source = """
        `@session:ivy/code` [@session:ivy/web](https://example.com) me@session:ivy/email
        @session:ivy/bad/path @session:ivy/ @session:ivy/abc?wrong @session:ivy/\(String(repeating: "x", count: 161))
        [Review](@session:ivy/example) [Earlier](#session/ivy%2Fold)
        """
        let rendered = MarkdownRenderer.render(source, style: style, filePaths: true)
        guard case .text(let text) = try #require(rendered.blocks.first) else { Issue.record("Missing text"); return }
        var destinations: [String] = []
        text.enumerateAttribute(.chatLink, in: NSRange(location: 0, length: text.length)) { value, _, _ in
            if let url = value as? URL { destinations.append(url.absoluteString) }
        }
        #expect(destinations == ["https://example.com", "#session/ivy/example", "#session/ivy/old"])
        #expect(SessionReference("#session/ivy%2F..%2Fother") == nil)
        #expect(SessionReference("#session/ivy/abc?profile=other") == nil)
    }
}
