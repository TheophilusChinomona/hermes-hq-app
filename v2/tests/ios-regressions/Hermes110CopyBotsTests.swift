// Hermes Cloud › an agent › Copy Bots Here…: packing on one gateway, sending in pieces, adding on the other, Undo.

import Foundation
import Testing
@testable import HermesHQNative

/// Two made-up gateways: a studio computer with bots, and a cloud agent that takes them.
private actor CopyGateways {
    let pack = Data((0..<2_500_000).map { UInt8($0 % 251) })
    var log: [String] = []
    var held = Data()
    var uploads = 0
    var discarded: [String] = []
    var keys: [String] = []
    var status: JSONValue = ["profile_import": 1, "config_file_tooling": true]
    var run: JSONValue = ["running": false, "exit_code": 0, "result": [
        "created": [["name": "otto"], ["name": "ivy-studio"]], "failed": [],
        "messaging_off": ["otto": ["telegram"]], "routines_paused": ["otto": 2, "ivy-studio": 0],
    ]]
    /// Answers given once, by "<side> <path>", in place of the usual one.
    var once: [String: [any Error]] = [:]
    var runKnown = true
    var dropUpload = false
    var discardFails = false

    func fail(_ call: String, _ errors: any Error...) { once[call] = errors }
    func set(status: JSONValue) { self.status = status }
    func set(run: JSONValue) { self.run = run }
    func set(runKnown: Bool) { self.runKnown = runKnown }
    func set(discardFails: Bool) { self.discardFails = discardFails }
    func loseBytesOnce() { dropUpload = true }

    private func next(_ call: String) throws {
        log.append(call)
        if var errors = once[call], !errors.isEmpty {
            let error = errors.removeFirst()
            once[call] = errors
            throw error
        }
    }

    func source(_ request: BotCopyRequest) throws -> JSONValue {
        try next("source \(request.path)")
        switch request.path {
        case "/api/profiles": return ["profiles": [["name": "default", "display_name": "Otto"], ["name": "ivy"], ["name": "wren"]]]
        case "/api/ops/transfer/profiles": return ["names": ["default", "ivy", "wren"], "host": "studio"]
        case "/api/ops/transfer/pack":
            return ["archive": "/Users/me/.hermes/backups/transfer-profiles-1.tar", "size": .number(Double(pack.count)),
                    "profiles": [["name": "default", "sign_ins": ["nous", "google"]], ["name": "ivy", "sign_ins": []]]]
        case "/api/ops/backup/chunk":
            let offset = Int(request.query["offset"] ?? "") ?? 0, length = Int(request.query["length"] ?? "") ?? 0
            let part = pack.subdata(in: offset..<min(pack.count, offset + length))
            return ["data": .string(part.base64EncodedString()), "offset": .number(Double(offset)), "size": .number(Double(pack.count)),
                    "done": .bool(offset + part.count >= pack.count)]
        case "/api/ops/transfer/pack/discard":
            if discardFails { throw HTTPError(status: 503, body: nil) }
            discarded.append(request.body?["archive"]?.string ?? "")
            return ["ok": true]
        default: throw HTTPError(status: 404, body: #"{"detail":"Not Found"}"#)
        }
    }

    func target(_ request: BotCopyRequest) throws -> JSONValue {
        try next("target \(request.path)")
        switch request.path {
        case "/api/status": return status
        case "/api/ops/transfer/profiles":
            if request.method == "GET" { return ["names": ["default", "ivy"], "host": "cloud"] }
            keys.append(request.body?["request_key"]?.string ?? "")
            guard request.body?["size"]?.int == held.count, held == pack else { throw HTTPError(status: 409, body: #"{"detail":"Wrong size"}"#) }
            return ["ok": true, "action_id": "run1"]
        case "/api/ops/transfer/chunk":
            guard let data = Data(base64Encoded: request.body?["data"]?.string ?? ""), let offset = request.body?["offset"]?.int else {
                throw HTTPError(status: 400, body: nil)
            }
            if request.body?["upload_id"]?.string == "" { uploads += 1; held = Data() }
            if dropUpload, offset > 0 { dropUpload = false; held = held.prefix(1000) }
            guard offset <= held.count else {
                throw HTTPError(status: 409, body: #"{"detail":{"code":"offset_gap","received":\#(held.count),"message":"offset_gap"}}"#)
            }
            held = held.prefix(offset) + data
            return ["upload_id": .string("u\(uploads)"), "received": .number(Double(held.count))]
        case "/api/ops/transfer/profiles/status":
            guard runKnown else { throw HTTPError(status: 404, body: #"{"detail":{"code":"unknown_action","message":"No record."}}"#) }
            return run
        case "/api/ops/transfer/profiles/undo":
            guard runKnown else { throw HTTPError(status: 404, body: #"{"detail":{"code":"unknown_action","message":"No record."}}"#) }
            return ["ok": true, "removed": ["otto", "ivy-studio"], "failed": []]
        default: throw HTTPError(status: 404, body: #"{"detail":"Not Found"}"#)
        }
    }
}

@MainActor struct Hermes110CopyBotsTests {
    private let defaults: UserDefaults = {
        let name = "copy-bots-\(UUID().uuidString)"
        return UserDefaults(suiteName: name)!
    }()

    private func model(_ gateways: CopyGateways, pause: @escaping @Sendable (Duration) async throws -> Void = { _ in await Task.yield() }) -> BotCopyModel {
        BotCopyModel(target: "cloud", send: { id in
            if id == "cloud" { return { try await gateways.target($0) } }
            return { try await gateways.source($0) }
        }, words: { ($0 as? LocalizedError)?.errorDescription ?? "refused" }, defaults: defaults, pause: pause)
    }

    private func settled(_ model: BotCopyModel) async {
        for _ in 0..<2000 where model.isBusy || model.phase == .loading { try? await Task.sleep(for: .milliseconds(5)) }
    }

    private func ready(_ gateways: CopyGateways) async -> BotCopyModel {
        let model = model(gateways)
        await model.open([.init(id: "studio", name: "Studio")])
        for index in model.choices.indices where model.choices[index].bot != "wren" { model.choices[index].on = true }
        return model
    }

    private func result(_ model: BotCopyModel) -> BotCopyResult? { if case .done(let result) = model.phase { result } else { nil } }

    @Test func namesAreFreeAndNeverGivenTwice() {
        let plan = BotCopyNames.plan([("default", "Work"), ("work", ""), ("ivy", ""), ("default2", "")], taken: ["default", "Ivy"], host: "Studio Mac")
        #expect(plan.map(\.name) == ["work-2", "work", "ivy-studio-mac", "default2"])
        #expect(BotCopyNames.suggest("default", displayName: "", taken: ["studio"], host: "studio") == "studio-2")
        let on = plan.filter { $0.on }
        #expect(on.isEmpty, "nothing is copied until it is chosen")
        for bad in ["", "default", "root", "Otto", "-otto", "ot to", "ötto", String(repeating: "a", count: 65)] { #expect(!BotCopyNames.isValid(bad)) }
        var two = [BotCopyChoice(bot: "ivy", displayName: "", name: "ivy"), BotCopyChoice(bot: "wren", displayName: "", name: "ivy")]
        #expect(BotCopyNames.problem(two[0], in: two, taken: []) == .duplicate)
        two[1].name = "wren"
        #expect(BotCopyNames.problem(two[0], in: two, taken: ["Ivy"]) == .taken)
        #expect(BotCopyNames.problem(two[1], in: two, taken: ["ivy"]) == nil)
    }

    @Test func aCopyArrivesWholeAndSaysWhatToRedo() async throws {
        let gateways = CopyGateways()
        let model = await ready(gateways)
        #expect(model.choices.map(\.name) == ["otto", "ivy-studio", "wren"])
        #expect(model.canStart)
        model.start()
        await settled(model)
        let done = try #require(result(model))
        #expect(done.created == ["otto", "ivy-studio"] && done.stopped == nil)
        #expect(done.signIns == ["otto": ["nous", "google"]])
        #expect(done.messagingOff == ["otto": ["telegram"]] && done.routinesPaused == ["otto": 2])
        #expect(await gateways.discarded == ["/Users/me/.hermes/backups/transfer-profiles-1.tar"])
        #expect(await gateways.held == gateways.pack)
    }

    @Test func anOlderCloudAgentIsNotOffered() async {
        #expect(!BotCopier.receives([:]))
        #expect(!BotCopier.receives(["profile_import": 1, "config_file_tooling": false]))
        #expect(BotCopier.receives(["profile_import": 1]))
        let gateways = CopyGateways()
        await gateways.set(status: ["version": "1.0.0"])
        let model = await ready(gateways)
        #expect(model.phase == .unavailable(BotCopyError.targetTooOld.errorDescription!))
        #expect(await !gateways.log.contains("source /api/ops/transfer/pack"))
    }

    @Test func anOlderSourceSaysItNeedsAnUpdate() async {
        let gateways = CopyGateways()
        await gateways.fail("source /api/ops/transfer/profiles", HTTPError(status: 404, body: #"{"detail":"Not Found"}"#))
        let model = await ready(gateways)
        #expect(model.failure == BotCopyError.sourceTooOld.errorDescription && !model.canStart)
    }

    @Test func itGoesOnFromWhatTheCloudAgentHolds() async throws {
        let gateways = CopyGateways()
        await gateways.loseBytesOnce()
        await gateways.fail("source /api/ops/backup/chunk", HTTPError(status: 502, body: nil), URLError(.networkConnectionLost))
        let model = await ready(gateways)
        model.start()
        await settled(model)
        #expect(result(model) != nil)
        #expect(await gateways.uploads == 1, "the same upload, not a fresh one")
        #expect(await gateways.held == gateways.pack)
    }

    @Test func aRefusedPieceStillDeletesThePack() async {
        let gateways = CopyGateways()
        await gateways.fail("target /api/ops/transfer/chunk", HTTPError(status: 413, body: #"{"detail":"Too large"}"#))
        let model = await ready(gateways)
        model.start()
        await settled(model)
        #expect(model.phase == .choosing && model.failure != nil)
        #expect(await gateways.discarded.count == 1)
        #expect(BotCopyRecord.load("cloud", defaults) == nil)
    }

    @Test func cancellingDeletesThePackAndAddsNothing() async {
        let gateways = CopyGateways()
        await gateways.fail("source /api/ops/backup/chunk", HTTPError(status: 502, body: nil))
        let model = model(gateways, pause: { _ in try await Task.sleep(for: .seconds(30)) })
        await model.open([.init(id: "studio", name: "Studio")])
        model.choices[2].on = true
        model.start()
        for _ in 0..<1000 where model.phase != .working(.sending(0)) { try? await Task.sleep(for: .milliseconds(2)) }
        model.cancel()
        await settled(model)
        #expect(model.phase == .choosing && model.failure == nil)
        #expect(await gateways.discarded.count == 1)
        #expect(await gateways.keys.isEmpty)
    }

    @Test func aLostStartIsAskedAgainWithTheSameKey() async {
        let gateways = CopyGateways()
        let copier = BotCopier(source: { try await gateways.source($0) }, target: { try await gateways.target($0) }, keep: { _ in }, progress: { step in
            if case .sending(1) = step { await gateways.fail("target /api/ops/transfer/profiles", URLError(.timedOut), URLError(.timedOut)) }
        }, pause: { _ in })
        let again = try? await copier.run([BotCopyChoice(bot: "wren", displayName: "", name: "wren")], sourceId: "studio", requestKey: "key")
        #expect(again != nil)
        #expect(await gateways.keys.last == "key")
        #expect(await gateways.log.filter { $0 == "target /api/ops/transfer/chunk" }.count == 3, "the pieces are sent once")
    }

    @Test func aRunWhoseAnswerNeverCameIsFoundAgain() async throws {
        let gateways = CopyGateways()
        let model = await ready(gateways)
        let lost = Array(repeating: URLError(.timedOut) as any Error, count: 11)
        await gateways.failAll("target /api/ops/transfer/profiles/status", lost)
        model.start()
        await settled(model)
        guard case .lost = model.phase else { Issue.record("\(model.phase)"); return }
        // HQ was closed: a new page on the same device follows that run and never packs again.
        let packs = await gateways.log.filter { $0 == "source /api/ops/transfer/pack" }.count
        let later = self.model(gateways)
        await later.open([.init(id: "studio", name: "Studio")])
        await settled(later)
        let done = try #require(result(later))
        #expect(done.created == ["otto", "ivy-studio"] && done.signIns == ["otto": ["nous", "google"]])
        #expect(await gateways.log.filter { $0 == "source /api/ops/transfer/pack" }.count == packs)
        later.finish()
        #expect(BotCopyRecord.load("cloud", defaults) == nil)
    }

    @Test func aStartThatNeverArrivedStartsOver() async {
        let gateways = CopyGateways()
        await gateways.set(runKnown: false)
        BotCopyRecord.save(BotCopyRecord(source: "studio", requestKey: "key"), for: "cloud", defaults)
        let model = model(gateways)
        await model.open([.init(id: "studio", name: "Studio")])
        await settled(model)
        #expect(model.phase == .choosing && BotCopyRecord.load("cloud", defaults) == nil)
    }

    @Test func aPackLeftBehindIsDeletedNextTime() async {
        let gateways = CopyGateways()
        BotCopyRecord.save(BotCopyRecord(source: "studio", archive: "/Users/me/old.tar"), for: "cloud", defaults)
        await gateways.set(discardFails: true)
        await model(gateways).open([])
        #expect(BotCopyRecord.load("cloud", defaults)?.archive == "/Users/me/old.tar")
        await gateways.set(discardFails: false)
        await model(gateways).open([])
        #expect(await gateways.discarded == ["/Users/me/old.tar"])
        #expect(BotCopyRecord.load("cloud", defaults) == nil)
    }

    @Test func aNewCopyKeepsTheNameOfAPackAnEarlierOneCouldNotDelete() async {
        let gateways = CopyGateways()
        BotCopyRecord.save(BotCopyRecord(source: "attic", archive: "/Users/me/old.tar"), for: "cloud", defaults)
        await gateways.set(discardFails: true)
        let first = await ready(gateways)
        first.start()
        await settled(first)
        first.finish()
        let record = BotCopyRecord.load("cloud", defaults)
        #expect(record?.leftovers == [.init(source: "attic", archive: "/Users/me/old.tar")])
        #expect(record?.archive != nil && record?.source == "studio", "this copy's own pack waits too")
        await gateways.set(discardFails: false)
        await model(gateways).open([])
        #expect(await Set(gateways.discarded).contains("/Users/me/old.tar"))
        #expect(await gateways.discarded.count == 2)
        #expect(BotCopyRecord.load("cloud", defaults) == nil)
    }

    @Test func anOlderRecordStillReads() throws {
        let old = Data(#"{"source":"studio","archive":"/Users/me/old.tar","signIns":{}}"#.utf8)
        #expect(try JSONDecoder().decode(BotCopyRecord.self, from: old).leftovers == nil)
    }

    @Test func aPartlyFinishedRunKeepsWhatItAddedAndCanBeUndone() async throws {
        let gateways = CopyGateways()
        await gateways.set(run: ["running": false, "interrupted": true, "result": [
            "created": [["name": "otto"], ["name": "ivy-studio", "pending": true]], "failed": [["name": "wren", "error": "No room left"]],
        ]])
        let model = await ready(gateways)
        model.start()
        await settled(model)
        let done = try #require(result(model))
        #expect(done.created == ["otto"] && done.stopped != nil)
        #expect(done.failed == [.init(name: "wren", error: "No room left")])
        model.undo()
        await settled(model)
        #expect(model.phase == .undone && BotCopyRecord.load("cloud", defaults) == nil)
        await gateways.set(runKnown: false)
        try await BotCopier.undo("gone", on: { try await gateways.target($0) })
    }

    @Test func theRunIdMatchesHermes() {
        // hashlib.sha256(b"default\0key").hexdigest()[:32]
        #expect(BotCopier.runId("key") == "801a84cb0eb5cb3ef3d3c9103acfd070")
        #expect(BotCopier.bytes("QQ==") == 1 && BotCopier.bytes("QUI=") == 2 && BotCopier.bytes("QUJD") == 3 && BotCopier.bytes("") == 0)
    }
}

private extension CopyGateways {
    func failAll(_ call: String, _ errors: [any Error]) { once[call] = errors }
}
