import Foundation
import Testing
@testable import HermesHQNative

@Suite("Hermes110GatewayListsTests", .serialized)
struct Hermes110GatewayListsTests {
    private static let base = "https://hermes.example.com"

    private func request(_ path: String, method: String = "GET") throws -> URLRequest {
        var request = URLRequest(url: try #require(URL(string: Self.base + path)))
        request.httpMethod = method
        return request
    }

    private func response(_ status: Int, etag: String?) throws -> HTTPURLResponse {
        let url = try #require(URL(string: Self.base + "/api/sessions"))
        return try #require(HTTPURLResponse(url: url, statusCode: status, httpVersion: nil,
                                     headerFields: etag.map { ["ETag": $0, "Content-Type": "application/json"] }))
    }

    @Test func onlyTheListsHermesRevalidatesAreKept() throws {
        let sessions = try #require(ETagCache.key(request("/api/sessions?limit=20&profile=ivy")))
        #expect(sessions == "/api/sessions?limit=20&profile=ivy")
        #expect(try ETagCache.key(request("/api/sessions?limit=20&profile=wren")) != sessions, "one bot's list never answers another's")
        #expect(try ETagCache.key(request("/api/profiles/sessions/sidebar")) != nil)
        #expect(try ETagCache.key(request("/hermes/api/profiles/projects/tree")) != nil, "a gateway under a path")
        #expect(try ETagCache.key(request("/api/sessions/s_1/messages?limit=50")) != nil)
        #expect(try ETagCache.key(request("/api/sessions/s_1")) == nil)
        #expect(try ETagCache.key(request("/api/config")) == nil)
        #expect(try ETagCache.key(request("/api/sessions", method: "DELETE")) == nil)
    }

    @Test func anUnchangedListIsTheKeptOne() throws {
        let cache = ETagCache()
        cache.keep("k", body: Data("[1]".utf8), response: try response(200, etag: "\"abc-gzip\""))
        let kept = try #require(cache.entry("k"))
        #expect(kept.tag == "\"abc-gzip\"", "sent back as it came")
        let (body, answer) = try #require(ETagCache.answer(try response(304, etag: "\"abc-gzip\""), kept: kept))
        #expect(body == Data("[1]".utf8) && answer.statusCode == 200)
        #expect(ETagCache.answer(try response(200, etag: "\"new\""), kept: kept) == nil)
        #expect(ETagCache.answer(try response(401, etag: nil), kept: kept) == nil, "a refusal stays one")
    }

    @Test func aGatewayWithoutTagsIsNeverCached() throws {
        let cache = ETagCache()
        cache.keep("k", body: Data("[1]".utf8), response: try response(200, etag: nil))
        #expect(cache.count == 0)
        cache.keep("k", body: Data("[1]".utf8), response: try response(200, etag: "\"a\""))
        cache.keep("k", body: Data(), response: try response(500, etag: "\"b\""))
        #expect(cache.entry("k") == nil, "an error replaces what was kept")
    }

    @Test func itStaysSmall() throws {
        let cache = ETagCache()
        for index in 0..<40 { cache.keep("k\(index)", body: Data([1]), response: try response(200, etag: "\"\(index)\"")) }
        #expect(cache.count == ETagCache.maxEntries && cache.entry("k0") == nil && cache.entry("k39") != nil)
        cache.keep("big", body: Data(count: ETagCache.maxBody + 1), response: try response(200, etag: "\"big\""))
        #expect(cache.entry("big") == nil)
        cache.clear()
        #expect(cache.count == 0)
    }
}
