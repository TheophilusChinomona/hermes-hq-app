import Foundation
import Testing
@testable import HermesHQNative

/// Hermes 1.1.0 refuses a cookie-signed write from another website. The app is no website: it sends no `Origin`, which
/// Hermes accepts, on a write and on the socket's handshake.
@Suite("Hermes110OriginTests", .serialized)
struct Hermes110OriginTests {
    @Test func aWriteSignedWithTheCookieNamesNoOrigin() async throws {
        let server = try LoopbackHTTP { _ in (200, Data("{}".utf8)) }
        let base = try #require(URL(string: "http://127.0.0.1:\(try await server.start())"))
        defer { server.stop() }
        let transport = HTTPTransport()
        defer { transport.invalidate() }
        transport.jar?.setCookie(try #require(HTTPCookie(properties: [.name: "hermes_session_at", .value: "made-up", .domain: "127.0.0.1", .path: "/"])))
        for method in ["POST", "PUT", "DELETE"] {
            var request = URLRequest(url: base.appending(path: "api/config"))
            request.httpMethod = method
            request.httpBody = Data("{}".utf8)
            _ = try await transport.data(for: request, pool: .bulk, ceiling: 1_000)
        }
        let writes = server.requests
        #expect(writes.count == 3)
        #expect(writes.allSatisfy { $0.headers["cookie"]?.contains("hermes_session_at") == true && $0.headers["origin"] == nil })
    }

    @Test func theSocketsHandshakeNamesNoOrigin() async throws {
        let server = try LoopbackHTTP { _ in (403, Data()) }
        let port = try await server.start()
        defer { server.stop() }
        let transport = HTTPTransport()
        defer { transport.invalidate() }
        let task = try transport.webSocketTask(with: URLRequest(url: try #require(URL(string: "ws://127.0.0.1:\(port)/api/ws"))))
        task.resume()
        await #expect(throws: (any Error).self) { _ = try await task.receive() }
        let handshake = try #require(server.requests.first)
        #expect(handshake.headers["upgrade"]?.lowercased() == "websocket" && handshake.headers["origin"] == nil)
    }
}
