import Foundation
import Testing
@testable import HermesHQNative

/// What became of a run's message, a new job saved paused, and the random delay (Hermes 1.1.0).
@MainActor struct Hermes110JobsTests {
    private static let bots: [(id: String, name: String)] = [("otto", "Otto"), ("wren", "Wren")]

    private func job(_ extra: [String: JSONValue] = [:]) -> CronJob {
        var base: [String: JSONValue] = ["id": "j1", "name": "Morning notes", "prompt": "Write notes", "profile": "otto", "enabled": true,
                                         "state": "scheduled", "schedule": ["kind": "cron", "expr": "0 9 * * *"], "deliver": "telegram"]
        for (key, value) in extra { base[key] = value }
        return CronJob(json: .object(base))!
    }

    // MARK: Delivery

    @Test func anOlderJobSaysNothingAboutDelivery() {
        #expect(JobWords.deliveryIssue(job()) == nil)
        #expect(JobWords.deliveryIssue(job(["last_status": "ok", "latest_execution": ["status": "completed"]])) == nil)
        for quiet in ["delivered", "not_configured", "suppressed", "suppressed_acked", "something new"] {
            #expect(JobDeliveryNote(outcome: quiet) == nil)
        }
    }

    @Test func eachOutcomeHasItsOwnWords() {
        func note(_ outcome: String) -> JobDeliveryNote? {
            JobWords.deliveryIssue(job(["last_status": "ok", "latest_execution": ["status": "completed", "delivery_outcome": .string(outcome)]]))?.note
        }
        #expect(note("failed")?.words == "Not delivered")
        #expect(note("unknown")?.words == "May have arrived")
        #expect(note("unverified")?.words == "Delivery not confirmed")
        #expect(note("queued")?.words == "Delivery pending")
        #expect(note("suppressed") == nil)
    }

    @Test func theErrorAndThePlacesAreTheDetail() {
        let failed = JobWords.deliveryIssue(job(["last_status": "ok", "last_delivery_error": "chat not found"]))
        #expect(failed?.note == .failed && failed?.detail?.contains("chat not found") == true)
        let places = JobWords.deliveryIssue(job(["last_status": "ok", "last_delivery_unverified": ["telegram"]]))
        #expect(places?.note == .unverified && places?.detail?.isEmpty == false)
        #expect(JobWords.statusWord(job(["last_status": "ok", "last_delivery_error": "chat not found"])) == "Not delivered")
    }

    @Test func aFailedRunIsSaidInsteadOfItsDelivery() {
        let both = job(["last_status": "error", "last_error": "boom", "last_delivery_error": "chat not found"])
        #expect(JobWords.deliveryIssue(both) == nil)
        #expect(JobWords.rowLead(running: false, failed: true, paused: false, delivery: .failed) == .failed)
        #expect(JobWords.rowLead(running: false, failed: false, paused: true, delivery: .failed) == .paused)
        #expect(JobWords.rowLead(running: false, failed: false, paused: false, delivery: .unknown) == .maybeDelivered)
        #expect(JobWords.rowLead(running: false, failed: false, paused: false) == .none)
    }

    @Test func aRunRowNamesItsDelivery() throws {
        func run(_ outcome: JSONValue) throws -> CronRun {
            try #require(CronRun(json: ["id": "s1", "message_count": 3, "execution_outcome": outcome]))
        }
        #expect(JobWords.cronRunLabel(try run(["status": "completed", "delivery_outcome": "unknown"])).detail.hasPrefix("May have arrived"))
        #expect(JobWords.cronRunLabel(try run(["status": "failed", "delivery_outcome": "failed"])).detail.hasPrefix("Failed"))
        #expect(!JobWords.cronRunLabel(try run(.null)).detail.contains("arrived"))
    }

    // MARK: Save Paused

    private func creator(_ client: PagesFakeClient) -> JobEditorModel {
        let model = JobEditorModel(store: JobsStore(client: client, account: client.account, directory: nil), mode: .create, bots: Self.bots, profile: "otto")
        model.form.prompt = "Write notes"
        return model
    }

    private func made(_ outcome: JobEditorModel.Outcome) -> Bool { if case .created = outcome { true } else { false } }

    private nonisolated static func gateway(paused: Bool = true,
                                            write: (@Sendable (PagesFakeClient.Request) throws -> JSONValue)? = nil) -> PagesFakeClient {
        PagesFakeClient { request in
            if request.path.hasPrefix("/api/cron/jobs/paused/"), !paused { throw httpError(404, "Not Found") }
            if request.method != "GET", let write { return try write(request) }
            if request.method == "POST" { return ["id": "made", "profile": "otto", "state": "scheduled"] }
            if request.path.hasPrefix("/api/cron/jobs/paused/") { return ["install_id": "install-1", "profile": "otto"] }
            if request.path == "/api/cron/jobs" { return .array([]) }
            return .object([:])
        }
    }

    @Test func aPausedJobGoesToItsOwnRouteWithTheMachineItWasOfferedFor() async throws {
        let client = Self.gateway()
        let model = creator(client)
        #expect(!model.offersSavePaused)
        await model.load()
        await waitUntil { model.canSavePaused }
        model.form.runNow = true
        #expect(made(await model.save(paused: true)))
        let posts = client.log.filter { $0.method == "POST" }
        let post = try #require(posts.first)
        #expect(posts.count == 1)
        #expect(post.path == client.log.first { $0.method == "GET" && $0.path.contains("/paused/") }?.path)
        #expect(post.query["profile"] == "otto" && post.query["expected_profile"] == "otto" && post.query["expected_install"] == "install-1")
        #expect(post.body?["paused"] == true && post.body?["prompt"] == "Write notes")
        #expect(model.createdPaused && !model.form.runNow, "a job saved off is not run")
    }

    @Test func anOlderGatewayNeverGetsAPausedJob() async {
        let client = Self.gateway(paused: false)
        let model = creator(client)
        await model.load()
        try? await Task.sleep(for: .milliseconds(100))
        #expect(!model.offersSavePaused)
        #expect(await model.save(paused: true) == .failed)
        #expect(!client.log.contains { $0.method == "POST" })
    }

    @Test func aSecondTryNamesTheSameJob() async throws {
        let client = Self.gateway { _ in throw httpError(409, "The gateway changed") }
        let model = creator(client)
        await model.load()
        await waitUntil { model.canSavePaused }
        #expect(await model.save(paused: true) == .failed)
        #expect(model.failure?.isEmpty == false)
        #expect(await model.save(paused: true) == .failed)
        let paths = client.log.filter { $0.method == "POST" }.map(\.path)
        #expect(paths.count == 2 && Set(paths).count == 1 && !paths.contains("/api/cron/jobs"))
    }

    // MARK: Random delay

    @Test func aDelayIsShownAndNeverSent() {
        // Hermes 1.1.0 answers 400 to a whole edit that names it.
        #expect(JobDelay.words(60) == "1 minute" && JobDelay.words(900) == "15 minutes" && JobDelay.words(90) == "90 seconds")
        let client = Self.gateway()
        let model = JobEditorModel(store: JobsStore(client: client, account: client.account, directory: nil),
                                   mode: .edit(job(["jitter_seconds": 60])), bots: Self.bots, profile: "otto")
        #expect(model.delay == 60)
        model.form.name = "Evening notes"
        #expect(model.updates()?["name"] == "Evening notes" && model.updates()?["jitter_seconds"] == nil)
        #expect(creator(client).delay == 0)
    }
}
