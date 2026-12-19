import Foundation

@main struct DashboardContract {
    @MainActor static func main() async throws {
        try await sharedLoads()
        let engine = DashboardEngine.shared
        let raw =
            #"{"cards":[{"kind":"metric","title":"Orders","value":37},{"kind":"progress","title":"Complete","shape":"ring","value":18,"max":25}]}"#
        let html = "<script id=\"hq-tile\" type=\"application/json\">" + raw + "</script><script>throw Error()</script>"
        async let first = engine.document(raw, json: true, title: "")
        async let second = engine.document(html, json: false, title: "")
        let (file, page) = try await (first, second)
        guard let file, let page, file.cards == page.cards, page.cards.count == 2, page.seconds == 30 else {
            fatalError("Different tile data")
        }
        let invalid = try? await engine.document(#"{"live":"jobs"}"#, json: true, title: "")
        precondition(invalid == nil)
        let choices = await engine.formats
        precondition(choices.contains { $0.first == "chart" })
        let source = try await engine.liveSource("hq-live://usage/ab020203-bb11-4021-aadd-000000000010.tile.json")
        precondition(source == "usage")
        let malformed = try? await engine.liveSource("hq-live://jobs/untrusted")
        precondition(malformed == nil)
        let canceled = Task { try await engine.export(page, password: "Fixture password") }
        canceled.cancel()
        do {
            _ = try await canceled.value
            fatalError("Canceled export completed")
        } catch is CancellationError {}
        async let export = engine.export(page, password: "Fixture 🔒 passphrase")
        let repeated = try await engine.document(raw, json: true, title: "")
        precondition(repeated?.cards == page.cards)
        let result = try await export
        try result.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
    }

    // The first renderer can disappear while a replacement is already
    // waiting. A canceled transport may still finish after its replacement.
    @MainActor static func sharedLoads() async throws {
        let loads = DashboardLoads()
        let client = NSObject()
        let other = NSObject()
        func source(_ account: String = "studio", _ session: String = "chat", connection: NSObject? = nil) -> DashboardSource {
            DashboardSource(connection: ObjectIdentifier(connection ?? client), account: account, profile: "bot",
                            session: session, path: "orders.tile.json", htmlTitle: nil)
        }
        let doc = try DashboardDocument(#"{"cards":[{"title":"Orders"}]}"#)
        var fetches = 0
        let starts = AsyncStream<CheckedContinuation<Void, Never>>.makeStream()
        var events = starts.stream.makeAsyncIterator()
        func start(_ id: UUID) -> Task<DashboardDocument?, Error> {
            Task.immediate { @MainActor in
                try await loads.read(source(), id: id) {
                    fetches += 1
                    await withCheckedContinuation { starts.continuation.yield($0) }
                    return Task.isCancelled ? nil : doc
                }
            }
        }
        let first = start(UUID())
        let replacement = start(UUID())
        let firstReady = await events.next()
        first.cancel()
        do {
            _ = try await first.value
            fatalError("Canceled waiter consumed a result")
        } catch is CancellationError {}
        precondition(fetches == 1)
        for isolated in [source("other"), source("studio", "other"), source(connection: other)] {
            let legacy = try await loads.read(isolated, id: UUID()) { nil }
            precondition(legacy == nil)
        }
        firstReady?.resume()
        let received = try await replacement.value
        precondition(received?.raw == doc.raw && fetches == 1)

        let id = UUID()
        let revoked = start(id)
        let late = await events.next()
        loads.cancel(source(), id: id)
        do {
            _ = try await revoked.value
            fatalError("Revoked waiter received a result")
        } catch is CancellationError {}
        let reopened = start(UUID())
        let reopenedReady = await events.next()
        late?.resume()
        await Task.yield()
        reopenedReady?.resume()
        let fresh = try await reopened.value
        precondition(fresh?.raw == doc.raw && fetches == 3)
        do {
            _ = try await loads.read(source(), id: UUID()) { throw DashboardEngine.Failure.invalid }
            fatalError("Failed load was cached as a success")
        } catch DashboardEngine.Failure.invalid {}
        let retry = try await loads.read(source(), id: UUID()) { doc }
        precondition(retry?.raw == doc.raw)
    }
}
