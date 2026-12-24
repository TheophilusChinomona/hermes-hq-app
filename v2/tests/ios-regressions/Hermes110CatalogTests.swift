import Foundation
import Synchronization
import Testing
@testable import HermesHQNative

/// Hermes 1.1.0 moved its public plugin and skill lists; the old address stays as a second try.
struct Hermes110CatalogTests {
    @Test func theNewAddressComesFirstAndTheOldOneStays() {
        for urls in [PublishedLists.plugins, PublishedLists.skillsPage, PublishedLists.allSkills] {
            #expect(urls.count == 2)
            #expect(urls.first?.host != "hermes-agent.nousresearch.com")
            #expect(urls.last?.host == "hermes-agent.nousresearch.com")
            #expect(urls.allSatisfy { $0.scheme == "https" })
        }
    }

    @Test func theSecondAddressIsAskedOnlyWhenTheFirstFails() async throws {
        let urls = [URL(string: "https://new.example.com/a")!, URL(string: "https://old.example.com/a")!]
        let asked = Mutex<[String]>([])
        let first = try await PublishedLists.first(urls) { url in asked.withLock { $0.append(url.host!) }; return url.host! }
        #expect(first == "new.example.com")
        #expect(asked.withLock { $0 } == ["new.example.com"])
        let second = try await PublishedLists.first(urls) { url in
            guard url.host == "old.example.com" else { throw URLError(.cannotFindHost) }
            return url.host!
        }
        #expect(second == "old.example.com")
    }

    @Test func bothFailingTellsTheFirstFailureAndACancelStops() async {
        let urls = [URL(string: "https://new.example.com/a")!, URL(string: "https://old.example.com/a")!]
        await #expect(throws: URLError(.timedOut)) {
            try await PublishedLists.first(urls) { url -> Int in throw URLError(url.host == "new.example.com" ? .timedOut : .badServerResponse) }
        }
        let asked = Mutex(0)
        await #expect(throws: CancellationError.self) {
            try await PublishedLists.first(urls) { _ -> Int in asked.withLock { $0 += 1 }; throw CancellationError() }
        }
        #expect(asked.withLock { $0 } == 1)
    }
}
