// Proof tests for confirmed bugs in gateway access (Share, Shortcuts, push registration) and OpenClaw jobs.
// Each `bug_…` test asserts the correct behaviour, so it fails while the bug exists; each `control_…` test passes today
// and shows the setup is sound. The jobs tests run the app's own form, store and OpenClaw client against a stand-in
// gateway on this device's loopback, and look at what reaches that gateway.

import CryptoKit
import Foundation
import Network
import Testing
import UIKit
@testable import HermesHQNative

@MainActor
@Suite(.serialized)
struct ProofAccessJobsTests {
    // MARK: - r1-17: the share sheet

    @Test func sharingToAPinnedChatResumesThatExactChat() async throws {
        let gateway = ShareStubGateway()
        var roster = gateway.roster()
        roster.chats = ["ivy": [ShareChat(id: "plan-123456", title: "Planning"),
                                 ShareChat(id: "team-123456", title: "Planning", pinned: true)]]
        let matches = ShareDestination.matching(ShareDestination.directory(roster), query: "Planning @ivy")
        let chosen = try #require(matches.first)
        #expect(matches.count == 2)
        #expect(Set(matches.map(\.label)).count == 2)
        #expect(chosen.pinned && chosen.bot.profile == "ivy" && chosen.bot.session == "team-123456")
        let request = ShareRequest(bot: chosen.bot, message: "Review this plan")
        let result = try await gateway.sender(gateway.keychain()).send(request, roster: roster)
        #expect(gateway.event("session.resume")?.text == "team-123456")
        #expect(gateway.event("prompt.submit")?.text == "Review this plan")
        #expect(result.session == "team-123456")
    }

    /// What the share sheet asks before it shows anything (`ShareModel.init` blocks on exactly this call).
    @Test func bug_r1_17_shareSheetDoesNotCallASignedInOpenClawAccountSignedOut() throws {
        let account = ShareSetup.openClaw
        #expect(account.hasSession, "setup: the app itself counts this account as signed in")
        do {
            let found = try ShareSender.account(keychain: try ShareSetup.keychain(account), roster: ShareSetup.roster(account), inExtension: true)
            #expect(found.key == account.key)
        } catch let failure as ShareFailure {
            // Today: .signedOut, "Open HQ and sign in to your gateway, then share again."
            #expect(failure != .signedOut, "the sheet says: \(failure.message)")
        }
    }

    @Test func control_r1_17_aHermesAccountPassesAndNobodySignedInIsSignedOut() throws {
        let account = ShareSetup.hermes
        let found = try ShareSender.account(keychain: try ShareSetup.keychain(account), roster: ShareSetup.roster(account), inExtension: true)
        #expect(found.key == account.key)
        #expect(throws: ShareFailure.signedOut) {
            try ShareSender.account(keychain: ProofKeychain(nil), roster: ShareSetup.roster(account), inExtension: true)
        }
    }

    // MARK: - r1-21: Siri, Shortcuts and Quick Actions

    /// Ask Bot (and a Quick Action's background send): the bot comes from `AskRoster`, the send goes through `ShareSender`.
    @Test func bug_r1_21_askBotCanReachTheOpenClawBotItOffers() async throws {
        let account = ShareSetup.openClaw
        let roster = AskRoster.make(bots: [ShareSetup.bot(session: "agent:ivy:main")], stored: account, limit: 1_000_000)
        // Not offering the bot at all is a correct answer too.
        guard let ivy = roster.bots.first else { return }
        let failure = await ShareSetup.send(to: ivy, roster: roster, keychain: try ShareSetup.keychain(account))
        // Today: .noChat, "Open Ivy’s chat in HQ once, then run the shortcut again." (opening it never helps).
        #expect(failure != .noChat && failure != .signedOut,
                "the shortcut says: \(failure.map { AskBotError.words($0, bot: ivy.name).errorDescription ?? "" } ?? "nothing")")
    }

    /// Run Job, Add Task, Get Tasks and Complete Task: one REST request through `ShareSender.rest`.
    @Test func bug_r1_21_runJobDoesNotTellASignedInOpenClawUserToSignIn() async throws {
        let account = ShareSetup.openClaw
        let roster = AskRoster.make(bots: [ShareSetup.bot(session: "agent:ivy:main")], stored: account, limit: 1_000_000)
        let failure = await ShareSetup.rest("/api/cron/jobs/j1", roster: roster, keychain: try ShareSetup.keychain(account))
        // Today: .signedOut, "Open HQ and sign in to your gateway, then run the shortcut again."
        #expect(failure != .signedOut,
                "the shortcut says: \(failure.map { AskBotError.words($0, bot: "").errorDescription ?? "" } ?? "nothing")")
    }

    /// The same two calls for a Hermes account get past every check and stop only at the (blocked) network.
    @Test func control_r1_21_aHermesAccountGetsAsFarAsTheNetwork() async throws {
        let account = ShareSetup.hermes
        let roster = AskRoster.make(bots: [ShareSetup.bot(session: "20260929_120000_aabbcc02")], stored: account, limit: 1_000_000)
        let ivy = try #require(roster.bots.first)
        #expect(ivy.canReceive)
        let sent = await ShareSetup.send(to: ivy, roster: roster, keychain: try ShareSetup.keychain(account))
        let asked = await ShareSetup.rest("/api/cron/jobs/j1", roster: roster, keychain: try ShareSetup.keychain(account))
        #expect(sent?.name == "transport" && asked?.name == "transport", "sent: \(sent?.name ?? "ok"), asked: \(asked?.name ?? "ok")")
    }

    // MARK: - r1-25: the roster itself

    /// The roster the app writes for the share sheet, from the writer it uses, read back as the sheet reads it: a bot in
    /// it has a chat that can be shared to (or an OpenClaw account's bots are not in it).
    @Test func bug_r1_25_everyOpenClawBotInTheShareSheetCanReceive() async throws {
        let offered = try await ShareSetup.writtenRoster(for: ShareSetup.openClaw, session: "agent:ivy:main")?.bots ?? []
        for bot in offered {
            // Today: session "" and canReceive false, although Ivy's chat exists ("agent:ivy:main").
            #expect(bot.canReceive, "\(bot.name) is offered with session “\(bot.session)” and can never receive")
        }
    }

    @Test func control_r1_25_aHermesBotInTheShareSheetCanReceive() async throws {
        let roster = try #require(try await ShareSetup.writtenRoster(for: ShareSetup.hermes, session: "20260929_120000_aabbcc02"))
        #expect(roster.bots.map(\.name) == ["Ivy"])
        #expect(roster.bots.allSatisfy { $0.canReceive })
    }

    // MARK: - access-x1: Settings › Notifications

    /// The open page reads the add-on again after each registration (`NotificationsSettingsController` observes
    /// `didRegister` and calls `refresh()`, which asks `pluginState()`). One registration settles it.
    @Test func bug_access_x1_openPageDoesNotRegisterForeverWithEveryAlertTypeOff() async {
        let page = OpenNotificationsPage(kindsOn: false)
        defer { page.close() }
        await page.open()
        // Today: it never ends; the stand-in page stops answering at 25 registrations.
        #expect(page.registrations <= 1, "\(page.registrations) registrations while the page only stayed open")
    }

    @Test func bug_access_x1_openPageDoesNotRetryAFailingRegistrationWithoutDelay() async {
        let page = OpenNotificationsPage(kindsOn: true, deviceStatus: 500)
        defer { page.close() }
        await page.open()
        // Today: it never ends; the stand-in page stops answering at 25 registrations.
        #expect(page.registrations <= 2, "\(page.registrations) registrations in under a second against a gateway that refuses them")
    }

    @Test func control_access_x1_openPageRegistersOnceWithAlertsOn() async {
        let page = OpenNotificationsPage(kindsOn: true)
        defer { page.close() }
        await page.open()
        #expect(page.push.lastPluginState == .ready)
        #expect(page.registrations == 1)
        #expect(page.push.active)
    }

    // MARK: - gap-x1: a Custom schedule in words

    @Test func bug_gap_x1_everyTwoWeeksIsNotEveryTwoMinutes() async throws {
        // nil: the form refused the phrase and nothing was sent, which is correct too.
        let twoWeeks = try await Self.scheduleSent(for: "every 2 weeks")
        // Today: everyMs 120000 (two minutes).
        #expect(twoWeeks == nil || twoWeeks?["everyMs"]?.int == 14 * 86_400_000, "sent \(String(describing: twoWeeks))")
        let oneWeek = try await Self.scheduleSent(for: "every 1 week")
        // Today: everyMs 60000 (one minute).
        #expect(oneWeek == nil || oneWeek?["everyMs"]?.int == 7 * 86_400_000, "sent \(String(describing: oneWeek))")
        let threeMonths = try await Self.scheduleSent(for: "every 3 months")
        // Today: everyMs 180000 (three minutes).
        #expect(threeMonths == nil || Self.isCronLine(threeMonths) || (threeMonths?["everyMs"]?.int ?? 0) >= 84 * 86_400_000,
                "sent \(String(describing: threeMonths))")
    }

    /// The phrases the field itself suggests ("every hour", "weekdays at 9am").
    @Test func bug_gap_x1_theSuggestedPhrasesAreNotSentAsCronLines() async throws {
        let hourly = try await Self.scheduleSent(for: "every hour")
        // Today: {kind: cron, expr: "every hour"}, which the gateway refuses.
        #expect(hourly == nil || hourly?["everyMs"]?.int == 3_600_000 || Self.isCronLine(hourly), "sent \(String(describing: hourly))")
        let weekdays = try await Self.scheduleSent(for: "weekdays at 9am")
        // Today: {kind: cron, expr: "weekdays at 9am"}, which the gateway refuses.
        #expect(weekdays == nil || Self.isCronLine(weekdays), "sent \(String(describing: weekdays))")
    }

    @Test func control_gap_x1_daysHoursAndCronLinesAreSentAsTyped() async throws {
        #expect(try await Self.scheduleSent(for: "every 2 days")?["everyMs"]?.int == 2 * 86_400_000)
        #expect(try await Self.scheduleSent(for: "every 2h")?["everyMs"]?.int == 2 * 3_600_000)
        #expect(try await Self.scheduleSent(for: "0 9 * * 1-5")?["expr"]?.string == "0 9 * * 1-5")
    }

    // MARK: - gap-x3: Session Target

    @Test func bug_gap_x3_mainToIsolatedSendsAnAgentTurn() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.main) { $0.form.ocSessionTarget = "isolated" }
        #expect(patch["sessionTarget"]?.string == "isolated", "setup: the change itself is sent")
        // Today: no payload at all, so the job would stay a systemEvent and the gateway refuses the change.
        #expect(patch["payload"]?["kind"]?.string == "agentTurn")
        #expect(patch["payload"]?["message"]?.string == JobSetup.prompt)
    }

    @Test func bug_gap_x3_mainToIsolatedWithAPromptEditSendsAnAgentTurn() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.main) {
            $0.form.ocSessionTarget = "isolated"
            $0.form.prompt = "Check the calendar"
        }
        // Today: kind "systemEvent" with a text, which an isolated job may not have.
        #expect(patch["payload"]?["kind"]?.string == "agentTurn")
        #expect(patch["payload"]?["message"]?.string == "Check the calendar")
    }

    @Test func bug_gap_x3_isolatedToMainSendsASystemEvent() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.isolated(["mode": "none"])) { $0.form.ocSessionTarget = "main" }
        #expect(patch["sessionTarget"]?.string == "main", "setup: the change itself is sent")
        // Today: no payload at all, so the job would stay an agentTurn and the gateway refuses the change.
        #expect(patch["payload"]?["kind"]?.string == "systemEvent")
        #expect(patch["payload"]?["text"]?.string == JobSetup.prompt)
    }

    @Test func control_gap_x3_isolatedToMainWithAPromptEditSendsASystemEvent() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.isolated(["mode": "none"])) {
            $0.form.ocSessionTarget = "main"
            $0.form.prompt = "Check the calendar"
        }
        #expect(patch["sessionTarget"]?.string == "main")
        #expect(patch["payload"]?["kind"]?.string == "systemEvent")
        #expect(patch["payload"]?["text"]?.string == "Check the calendar")
    }

    // MARK: - gap-x4: delivery

    @Test func bug_gap_x4_1_choosingTelegramWithATargetAnnouncesThere() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.isolated(["mode": "none"])) {
            $0.toggleDelivery("telegram")
            $0.form.ocDeliveryTo = "999"
        }
        // Today: {mode: none, to: 999}, so nothing is ever sent.
        #expect(patch["delivery"]?["mode"]?.string == "announce")
        #expect(patch["delivery"]?["channel"]?.string == "telegram")
        #expect(patch["delivery"]?["to"]?.string == "999")
    }

    @Test func bug_gap_x4_2_runHistoryOnlyStopsSendingEvenWithTheTargetCleared() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.telegram) {
            $0.toggleDelivery("local")
            $0.form.ocDeliveryTo = ""
        }
        // Today: mode "announce", so the job keeps sending to Telegram.
        #expect(patch["delivery"]?["mode"]?.string == "none")
    }

    @Test func bug_gap_x4_3_clearedTargetAndThreadAreClearedOnTheGateway() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.telegram) {
            $0.form.ocDeliveryTo = ""
            $0.form.ocDeliveryThreadId = ""
        }
        #expect(patch["delivery"] != nil, "setup: a delivery change is sent")
        // Today: both keys are left out, which the gateway reads as "no change". Only null clears them.
        #expect(patch["delivery"]?["to"]?.isNull == true, "sent \(String(describing: patch["delivery"]))")
        #expect(patch["delivery"]?["threadId"]?.isNull == true, "sent \(String(describing: patch["delivery"]))")
    }

    @Test func bug_gap_x4_4_thePlacesTheFormShowsAreThePlacesSaved() async throws {
        var shown: [String] = []
        let patch = try await Self.patchSent(editing: JobSetup.isolated(["mode": "none"]), orRefused: true) {
            $0.toggleDelivery("telegram")
            $0.toggleDelivery("discord")
            shown = JobDelivery.parse($0.form.deliver)
        }
        // A refused save (nothing sent, the form says why) is a correct answer too.
        guard patch != .null else { return }
        // Today: the form shows ["telegram", "discord"] and only "telegram" is sent.
        #expect([patch["delivery"]?["channel"]?.string ?? ""] == shown)
    }

    @Test func control_gap_x4_aPlaceChangedOnItsOwnIsSaved() async throws {
        let toTelegram = try await Self.patchSent(editing: JobSetup.isolated(["mode": "none"])) { $0.toggleDelivery("telegram") }
        #expect(toTelegram["delivery"] == ["mode": "announce", "channel": "telegram"])
        let toHistory = try await Self.patchSent(editing: JobSetup.telegram) { $0.toggleDelivery("local") }
        #expect(toHistory["delivery"]?["mode"]?.string == "none")
        let newTarget = try await Self.patchSent(editing: JobSetup.telegram) { $0.form.ocDeliveryTo = "999" }
        #expect(newTarget["delivery"]?["channel"]?.string == "telegram" && newTarget["delivery"]?["to"]?.string == "999")
    }

    // MARK: - gap-x5: the default delivery

    @Test func bug_gap_x5_cloneKeepsTheDefaultDeliveryWithoutAChannel() async throws {
        let sent = try await Self.cloneSent(of: JobSetup.isolated(["mode": "announce"]))
        // Today: channel "announce" (the mode word), which the gateway refuses as an unknown channel.
        #expect(sent["delivery"]?["channel"] == nil, "sent \(String(describing: sent["delivery"]))")
    }

    @Test func bug_gap_x5_editingTheTargetOfADefaultDeliveryNamesNoChannel() async throws {
        let patch = try await Self.patchSent(editing: JobSetup.isolated(["mode": "announce"])) { $0.form.ocDeliveryTo = "999" }
        #expect(patch["delivery"]?["to"]?.string == "999", "setup: the change itself is sent")
        // Today: channel "announce" (the mode word), which the gateway refuses as an unknown channel.
        #expect(patch["delivery"]?["channel"] == nil, "sent \(String(describing: patch["delivery"]))")
    }

    @Test func control_gap_x5_cloneOfATelegramJobKeepsItsChannel() async throws {
        let sent = try await Self.cloneSent(of: JobSetup.telegram)
        #expect(sent["name"]?.string == "Morning mail (Copy)")
        #expect(sent["payload"]?["message"]?.string == JobSetup.prompt)
        #expect(sent["delivery"] == ["mode": "announce", "channel": "telegram", "to": "12345", "threadId": "77"])
    }

    // MARK: - gap-x6: turned off by the gateway

    @Test func bug_gap_x6_theReasonAJobWasTurnedOffIsRead() async throws {
        let job = try await Self.jobRead(JobSetup.turnedOff(["autoDisabled": ["reason": "consecutive-failures", "atMs": 1_770_000_000_000,
                                                                              "consecutiveErrors": 10]]))
        // Today: nil, so the job page shows neither its notice nor its Auto-Disabled row.
        #expect(job.ocAutoDisabledReason?.isEmpty == false)
    }

    @Test func control_gap_x6_theRestOfThatJobIsReadAndTheOldFieldNameWorks() async throws {
        let job = try await Self.jobRead(JobSetup.turnedOff(["autoDisabledReason": "consecutive-failures"]))
        #expect(job.enabled == false && job.ocConsecutiveErrors == 10 && job.lastError == "boom")
        #expect(job.ocAutoDisabledReason?.isEmpty == false)
    }

    // MARK: - Driving the jobs screens' models

    /// Edit Job with `change` made and Save tapped: the `patch` the gateway's `cron.update` got. `.null` only when
    /// `orRefused` and nothing was sent.
    private static func patchSent(editing raw: JSONValue, orRefused: Bool = false,
                                  _ change: (JobEditorModel) -> Void) async throws -> JSONValue {
        let bench = try await JobsBench(job: raw)
        defer { bench.close() }
        let job = try await bench.readJob()
        let editor = JobEditorModel(store: bench.store, mode: .edit(job), bots: [(id: "otto", name: "Otto")], profile: job.owner)
        #expect(editor.isOpenClaw)
        change(editor)
        let outcome = await editor.save()
        guard let sent = bench.gateway.last("cron.update") else {
            try #require(orRefused && outcome == .failed, "nothing was sent: \(editor.failure ?? "no reason")")
            return .null
        }
        return try #require(sent["patch"])
    }

    /// New Job with a Custom schedule and Create tapped: the schedule the gateway's `cron.add` got, nil when the form
    /// refused it and nothing was sent.
    private static func scheduleSent(for phrase: String) async throws -> JSONValue? {
        let bench = try await JobsBench(job: JobSetup.isolated(["mode": "none"]))
        defer { bench.close() }
        let editor = JobEditorModel(store: bench.store, mode: .create, bots: [(id: "otto", name: "Otto")], profile: "otto")
        editor.form.prompt = JobSetup.prompt
        editor.setFrequency(.custom)
        editor.setCustomSchedule(phrase)
        let outcome = await editor.save()
        guard let sent = bench.gateway.last("cron.add") else {
            try #require(outcome == .failed && editor.failure != nil)
            return nil
        }
        let schedule: JSONValue = try #require(sent["schedule"])
        return schedule
    }

    /// The job page's Clone: what the gateway's `cron.add` got.
    private static func cloneSent(of raw: JSONValue) async throws -> JSONValue {
        let bench = try await JobsBench(job: raw)
        defer { bench.close() }
        let services = JobPageServices(bench.client)
        let job = try await bench.readJob()
        let page = JobDetailModel(jobKey: job.key, store: bench.store, actions: JobActions(store: bench.store), services: services,
                                  makeChat: { _ in UIViewController() })
        page.lastJob = job
        await page.cloneOpenClawJob()
        #expect(page.cloneError == nil)
        return try #require(bench.gateway.last("cron.add"))
    }

    private static func jobRead(_ raw: JSONValue) async throws -> CronJob {
        let bench = try await JobsBench(job: raw)
        defer { bench.close() }
        return try await bench.readJob()
    }

    /// Five to seven fields of cron characters: what the gateway's parser takes at all.
    private static func isCronLine(_ schedule: JSONValue?) -> Bool {
        guard schedule?["kind"]?.string == "cron", let expr = schedule?["expr"]?.string else { return false }
        let fields = expr.split(separator: " ")
        return (5...7).contains(fields.count) && fields.first?.contains(where: { $0.isNumber || $0 == "*" }) == true
    }
}

// MARK: - Share and Shortcuts

/// The app's Keychain item, in memory.
private nonisolated final class ProofKeychain: ShareKeychainStore, Sendable {
    private let data: Locked<Data?>
    init(_ data: Data?) { self.data = Locked(data) }
    func read() throws -> Data? { data.value }
    func update(_ data: Data) throws { self.data.set(data) }
}

/// Refuses every request, so nothing leaves the test whatever the sender gets to.
private nonisolated final class NoNetwork: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() { client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost)) }
    override func stopLoading() {}
}

@MainActor private enum ShareSetup {
    /// The discard port on this device: even a sender that gets around the stubs below reaches nobody.
    static let url = "http://127.0.0.1:9"
    static let openClaw = StoredAccount(url: url, username: StoredAccount.openClawUsername, label: "Otto’s gateway", engine: .openclaw,
                                        openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: Data(repeating: 7, count: 32),
                                                                      clientId: "openclaw-ios"))
    static let hermes = StoredAccount(url: url, username: "wren",
                                      cookies: [SavedCookie(name: "hermes_session_at", value: "a1", domain: "127.0.0.1")])

    /// The Keychain item exactly as the app writes it, with `account` current.
    static func keychain(_ account: StoredAccount) throws -> ProofKeychain {
        var saved = SavedAccounts()
        saved.save(account)
        return ProofKeychain(try JSONEncoder().encode(saved))
    }

    static func bot(session: String) -> Bot {
        Bot(id: "ivy", name: "Ivy", role: nil, preview: nil, lastActive: nil, isWorking: false, unread: false, pinned: false,
            pinOrder: nil, sectionName: nil, hidden: false, canonicalSessionId: session, head: nil)
    }

    static func roster(_ account: StoredAccount) -> ShareRoster {
        ShareRoster(account: account.key, url: account.url, username: account.username, limitBytes: 1_000_000,
                    bots: [ShareBot(key: ShareRules.key(profile: "ivy"), name: "Ivy", profile: "ivy", session: "20260929_120000_aabbcc02")],
                    savedAt: 1)
    }

    private static func sender(_ keychain: ProofKeychain) -> ShareSender {
        ShareSender(keychain: keychain, interfaces: { [] }, protocols: [NoNetwork.self],
                    connect: { _, _ in throw URLError(.cannotConnectToHost) })
    }

    static func send(to bot: ShareBot, roster: ShareRoster, keychain: ProofKeychain) async -> ShareFailure? {
        do {
            _ = try await sender(keychain).send(ShareRequest(bot: bot, message: "Good morning"), roster: roster)
            return nil
        } catch { return ShareFailure.transport(error) }
    }

    static func rest(_ path: String, roster: ShareRoster, keychain: ProofKeychain) async -> ShareFailure? {
        do {
            _ = try await sender(keychain).rest("GET", path, roster: roster, timeout: 3)
            return nil
        } catch { return ShareFailure.transport(error) }
    }

    /// The roster file the app leaves for the share sheet, in a folder of its own that is gone afterwards.
    static func writtenRoster(for account: StoredAccount, session: String) async throws -> ShareRoster? {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("hq-proof-share-" + UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let store = ShareStore(folder: folder)
        let writer = ShareRosterWriter(store: store, current: { account }, face: { _ in nil }, photo: { _ in nil }, delay: 30, limit: { 1_000_000 })
        let id = try #require(account.gatewayAccount?.id)
        writer.schedule(bots: [bot(session: session)], account: id, stored: account)
        await writer.writeNow()
        return store.roster
    }
}

// MARK: - Push

/// Settings › Notifications left open over a stand-in add-on: it asks `pluginState()` when it appears and again after
/// each registration. The registrar, its ledger and its preferences are the app's own, in a defaults suite of their own.
@MainActor private final class OpenNotificationsPage {
    let push: PushRegistrar
    private(set) var registrations = 0
    private let owner = String(repeating: "c7", count: 32)
    private let suite = "hqn.tests.proof.push." + UUID().uuidString
    private let defaults: UserDefaults
    private var observer: NSObjectProtocol?

    /// An add-on this build calls current (the same answer the registrar's own tests use, with every kind delivered).
    private static let status: [String: Any] = [
        "ok": true, "kinds": ["turnDone", "approval", "input"], "seal": true, "replies": "watcher", "ownChats": true, "quietStandIns": true,
        "desktopOpens": true, "askCards": true, "pagePreviews": true, "warmup": true, "desktopForward": true, "gatewayLogins": true,
        "namedSites": true, "deviceAccess": true, "deviceAccessKinds": true, "liveSteps": true, "liveEnds": true, "liveQuick": true,
        "terminal": true, "tasks": true, "draftCards": true, "pluginUpdates": true, "task_fields": true, "draftCardsShown": true,
        "pluginUpdatesChecked": true, "goal_pages": true, "pluginVersion": "0.9.94", "delivery": "Relay",
    ]

    init(kindsOn: Bool, deviceStatus: Int = 200) {
        defaults = UserDefaults(suiteName: suite)!
        var prefs = NotificationPrefs()
        if !kindsOn { prefs.kinds = ["turnDone": false, "approval": false, "input": false] }
        prefs.save(defaults)
        push = PushRegistrar(defaults: defaults, answersVault: PushAnswersVault(service: suite, account: "proof"))
        push.availableOverride = true
        push.isAuthorized = { true }
        push.received(token: Data(repeating: 0xab, count: 32))
        push.call = { [weak self] path, method, _ in
            if path.hasSuffix("/status") { return (200, Self.status) }
            if path.contains("/devices/"), method == "PUT" {
                self?.registrations += 1
                return (deviceStatus, ["ok": deviceStatus == 200])
            }
            return (200, ["ok": true])
        }
        push.setOwner(owner)
    }

    /// Appears and stays for a moment. Ends by itself: past 25 registrations the page stops answering.
    func open() async {
        observer = NotificationCenter.default.addObserver(forName: PushRegistrar.didRegister, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.registrations < 25 else { return }
                let push = self.push
                _ = Task { _ = await push.pluginState() }
            }
        }
        _ = await push.pluginState()
        for _ in 0..<30 where registrations < 25 { try? await Task.sleep(for: .milliseconds(20)) }
    }

    func close() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        observer = nil
        push.call = nil
        push.setOwner(nil)
        PushSealKeys.remove(owner)
        defaults.removePersistentDomain(forName: suite)
    }
}

// MARK: - Jobs

private nonisolated enum JobSetup {
    static let prompt = "Summarize the inbox"

    /// Jobs as an OpenClaw gateway lists them.
    static func isolated(_ delivery: JSONValue) -> JSONValue {
        ["id": "j1", "name": "Morning mail", "agentId": "otto", "enabled": true, "sessionTarget": "isolated", "wakeMode": "now",
         "schedule": ["kind": "cron", "expr": "0 9 * * *"], "payload": ["kind": "agentTurn", "message": .string(prompt)],
         "delivery": delivery, "state": [:]]
    }
    static var telegram: JSONValue { isolated(["mode": "announce", "channel": "telegram", "to": "12345", "threadId": "77"]) }
    static var main: JSONValue {
        ["id": "j1", "name": "Morning mail", "agentId": "otto", "enabled": true, "sessionTarget": "main", "wakeMode": "now",
         "schedule": ["kind": "cron", "expr": "0 9 * * *"], "payload": ["kind": "systemEvent", "text": .string(prompt)], "state": [:]]
    }
    static func turnedOff(_ extra: [String: JSONValue]) -> JSONValue {
        let state: [String: JSONValue] = ["lastRunStatus": "error", "lastError": "boom", "consecutiveErrors": 10]
        return ["id": "j1", "name": "Morning mail", "agentId": "otto", "enabled": false, "sessionTarget": "isolated",
                "schedule": ["kind": "cron", "expr": "0 9 * * *"], "payload": ["kind": "agentTurn", "message": .string(prompt)],
                "state": .object(state.merging(extra) { _, new in new })]
    }
}

/// The app's OpenClaw client and jobs store, connected to the stand-in gateway.
@MainActor private final class JobsBench {
    let gateway: ProofLocalClawGateway
    let client: OpenClawGatewayClient
    let store: JobsStore
    private let watchdog: Task<Void, Never>

    init(job: JSONValue) async throws {
        let gateway = try ProofLocalClawGateway(job: job)
        let id = UUID().uuidString
        let stored = StoredAccount(url: "http://127.0.0.1:\(gateway.port)", username: StoredAccount.openClawUsername, label: "Otto’s gateway",
                                   engine: .openclaw,
                                   openclaw: OpenClawCredentials(token: "demo-token", devicePrivateKey: OpenClawDeviceIdentity.generatePrivateKey(),
                                                                 clientId: "openclaw-ios"))
        // Nothing is written to this vault: the stand-in hands out no device token.
        let client = OpenClawGatewayClient(stored: stored, vault: AccountVault(service: "test.proof.openclaw.\(id)",
                                                                               signedOutKey: "test.proof.openclaw.signedOut.\(id)"))
        self.gateway = gateway
        self.client = client
        store = JobsStore(client: client, account: client.account, directory: nil)
        // Whatever still waits for an answer after this fails instead of holding the test.
        watchdog = Task {
            try? await Task.sleep(for: .seconds(8))
            if !Task.isCancelled { client.shutdown() }
        }
        for _ in 0..<100 where client.connectionState != .ready { try? await Task.sleep(for: .milliseconds(40)) }
        guard client.connectionState == .ready else {
            close()
            throw GatewayFailure.offline
        }
    }

    func readJob() async throws -> CronJob {
        let data = try await client.rest("GET", "/api/cron/jobs/j1", query: [], body: nil)
        return try #require(CronJob(json: try JSONValue.parse(data)))
    }

    func close() {
        watchdog.cancel()
        client.shutdown()
        gateway.stop()
    }
}

@MainActor private final class JobPageServices: PagesServices {
    private let client: OpenClawGatewayClient
    init(_ client: OpenClawGatewayClient) { self.client = client }
    var account: GatewayAccount? { client.account }
    var gateway: (any GatewayClient)? { client }
    var bots: [Bot] { [] }
    var readOnlyGateway: Bool { false }
    func chat(for session: SessionSummary) -> ChatSessionModel { UnavailableChat(title: session.title, profile: session.profile, head: nil) }
    var onSignOutPages: (() -> Void)?
}

/// An OpenClaw gateway on this device's loopback with one job: it greets, answers the job calls and records every
/// request. Enough of RFC 6455 for one client that never splits a message (as Tests/OpenClaw's loopback servers).
nonisolated final class ProofLocalClawGateway: @unchecked Sendable {
    let port: UInt16
    private let job: JSONValue
    private let listener: NWListener
    private let queue = DispatchQueue(label: "hq.tests.proof.openclaw")
    private let calls = Locked<[(method: String, params: JSONValue)]>([])
    /// Touched on `queue` only.
    private var connections: [NWConnection] = []

    func last(_ method: String) -> JSONValue? { calls.value.last { $0.method == method }?.params }

    init(job: JSONValue) throws {
        self.job = job
        let parameters = NWParameters.tcp
        parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
        let listener = try NWListener(using: parameters)
        self.listener = listener
        let up = DispatchSemaphore(value: 0)
        let bound = Locked<UInt16>(0)
        let incoming = Locked<(@Sendable (NWConnection) -> Void)?>(nil)
        listener.stateUpdateHandler = { [weak listener] state in
            if case .ready = state { bound.set(listener?.port?.rawValue ?? 0); up.signal() }
            if case .failed = state { up.signal() }
        }
        listener.newConnectionHandler = { incoming.value?($0) }
        listener.start(queue: queue)
        _ = up.wait(timeout: .now() + 3)
        port = bound.value
        guard port != 0 else { listener.cancel(); throw GatewayFailure.offline }
        incoming.set { [weak self] connection in self?.accept(connection) }
    }

    func stop() {
        listener.cancel()
        queue.sync {
            connections.forEach { $0.cancel() }
            connections.removeAll()
        }
    }

    private func accept(_ connection: NWConnection) {
        connections.append(connection)
        connection.start(queue: queue)
        upgrade(connection, Data())
    }

    private func upgrade(_ connection: NWConnection, _ held: Data) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 16_384) { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            let buffer = held + data
            guard let end = buffer.range(of: Data("\r\n\r\n".utf8)) else { self.upgrade(connection, buffer); return }
            let key = String(decoding: buffer[..<end.lowerBound], as: UTF8.self).split(separator: "\r\n")
                .first { $0.lowercased().hasPrefix("sec-websocket-key:") }?
                .split(separator: ":", maxSplits: 1).last.map { $0.trimmingCharacters(in: .whitespaces) } ?? ""
            let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
            let head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
            connection.send(content: Data(head.utf8), completion: .contentProcessed { _ in })
            self.send(connection, ["type": "event", "event": "connect.challenge", "payload": ["nonce": "n-1", "ts": 1_770_000_000_000]])
            self.read(connection, Data(buffer[end.upperBound...]))
        }
    }

    private func read(_ connection: NWConnection, _ held: Data) {
        var buffer = held
        while let (opcode, payload, size) = Self.frame(buffer) {
            buffer = Data(buffer.dropFirst(size))
            if opcode == 0x8 { connection.cancel(); return }
            guard opcode == 0x1, let root = try? JSONValue.parse(payload), root["type"]?.string == "req" else { continue }
            let method = root["method"]?.string ?? "", params = root["params"] ?? .object([:])
            calls.mutate { $0.append((method, params)) }
            send(connection, ["type": "res", "id": root["id"] ?? .null, "ok": true, "payload": answer(method, params)])
        }
        let rest = buffer
        connection.receive(minimumIncompleteLength: 1, maximumLength: 65_536) { [weak self] data, _, _, error in
            guard let self, let data, error == nil else { connection.cancel(); return }
            self.read(connection, rest + data)
        }
    }

    private func answer(_ method: String, _ params: JSONValue) -> JSONValue {
        switch method {
        case "connect":
            return ["type": "hello-ok", "protocol": 4, "server": ["version": "2026.10.2", "connId": "c1"],
                    "features": ["methods": ["cron.list", "cron.get", "cron.add", "cron.update", "agents.update", "models.list"], "events": []],
                    "auth": ["method": "token", "role": "operator", "scopes": ["operator.read", "operator.write", "operator.admin"]]]
        case "agents.update": return ["ok": true]
        case "cron.list": return ["jobs": [job]]
        case "cron.get", "cron.update": return ["job": job]
        case "cron.add":
            var made = params.object ?? [:]
            made["id"] = "j2"
            return ["job": .object(made)]
        default: return [:]
        }
    }

    private func send(_ connection: NWConnection, _ message: JSONValue) {
        guard let body = try? message.encoded() else { return }
        var frame = Data([0x81])
        if body.count < 126 { frame.append(UInt8(body.count)) } else {
            frame.append(contentsOf: [126, UInt8(body.count >> 8 & 0xff), UInt8(body.count & 0xff)])   // every answer here is < 64 KB
        }
        connection.send(content: frame + body, completion: .contentProcessed { _ in })
    }

    /// The first whole frame in `data`: its opcode, unmasked payload and length on the wire.
    private static func frame(_ data: Data) -> (opcode: UInt8, payload: Data, size: Int)? {
        let bytes = [UInt8](data)
        guard bytes.count >= 2 else { return nil }
        var length = Int(bytes[1] & 0x7f), at = 2
        let wide = length == 126 ? 2 : length == 127 ? 8 : 0
        if wide > 0 {
            guard bytes.count >= at + wide else { return nil }
            length = bytes[at..<(at + wide)].reduce(0) { $0 << 8 | Int($1) }
            at += wide
        }
        let mask = bytes[1] & 0x80 != 0 ? 4 : 0
        guard bytes.count >= at + mask + length else { return nil }
        var payload = Array(bytes[(at + mask)..<(at + mask + length)])
        if mask > 0 { for index in payload.indices { payload[index] ^= bytes[at + index % 4] } }
        return (bytes[0] & 0x0f, Data(payload), at + mask + length)
    }
}

extension ProofAccessJobsTests {
    @Test func intervalsAndClockPhrasesHaveUnambiguousWireValues() {
        func schedule(_ phrase: String) -> JSONValue {
            OpenClawTranslation.openClawCronSchedule(from: phrase)
        }
        #expect(schedule("every 2 weeks")["everyMs"]?.int == 1_209_600_000)
        #expect(schedule("every 1.5h")["everyMs"]?.int == 5_400_000)
        #expect(schedule("every hour")["expr"]?.string == "0 * * * *")
        #expect(schedule("weekdays at 9am")["expr"]?.string == "0 9 * * 1-5")
        #expect(schedule("weekdays at 12:30 pm")["expr"]?.string == "30 12 * * 1-5")
        for phrase in ["every 3 months", "every 2 weeks at noon", "every 0s",
                       "every 9999999999999999999999d", "2028-12-19T13:45", "extra words every hour"] {
            #expect(schedule(phrase).isNull)
        }
    }

    @Test func switchedChannelNeverInheritsThePreviousAddress() async throws {
        let raw = JobSetup.isolated(["mode": "announce", "channel": "telegram",
                                     "accountId": "work", "threadId": "88", "to": "12345"])
        let change = try await Self.patchSent(editing: raw) {
            $0.toggleDelivery("discord")
            #expect($0.form.ocDeliveryTo.isEmpty && $0.form.ocDeliveryThreadId.isEmpty)
        }
        let delivery = try #require(change["delivery"])
        #expect(delivery["channel"]?.string == "discord")
        #expect(delivery["mode"]?.string == "announce")
        for key in ["accountId", "to", "threadId"] {
            #expect(delivery[key]?.isNull == true)
        }
    }
}

extension ProofAccessJobsTests {
    @Test func clonesKeepPreciseIntervals() async throws {
        for ms in [1_500, 90_000, 3_600_000] {
            var raw = try #require(JobSetup.telegram.object)
            raw["schedule"] = ["kind": "every", "everyMs": .number(Double(ms))]
            let sent = try await Self.cloneSent(of: .object(raw))
            #expect(sent["schedule"]?["everyMs"]?.int == ms)
        }
    }

    @Test func mainSessionRequiresHistoryOnly() async throws {
        let refused = try await Self.patchSent(editing: JobSetup.telegram, orRefused: true) {
            $0.form.ocSessionTarget = "main"
        }
        #expect(refused.isNull)
        let changed = try await Self.patchSent(editing: JobSetup.telegram) {
            $0.form.ocSessionTarget = "main"
            $0.toggleDelivery("local")
        }
        #expect(changed["delivery"]?["mode"]?.string == "none")
        #expect(changed["delivery"]?["to"]?.isNull == true)
        #expect(changed["delivery"]?["channel"]?.isNull == true)
        #expect(changed["payload"]?["kind"]?.string == "systemEvent")
    }
}

extension ProofAccessJobsTests {
    @Test func namedWeekdaysAreNotTimestamps() {
        let line = "30 10 * * TUE,THU"
        #expect(OpenClawTranslation.openClawCronSchedule(from: line)["expr"]?.string == line)
    }

    @Test func changingAPeerClearsTheThreadUnlessChosenAgain() async throws {
        let changed = try await Self.patchSent(editing: JobSetup.telegram) {
            $0.form.ocDeliveryTo = "4567"
        }
        #expect(changed["delivery"]?["threadId"]?.isNull == true)
        let specified = try await Self.patchSent(editing: JobSetup.telegram) {
            $0.form.ocDeliveryTo = "4567"
            $0.form.ocDeliveryThreadId = "42"
        }
        #expect(specified["delivery"]?["threadId"]?.string == "42")
    }
}

extension ProofAccessJobsTests {
    @Test func jobShortcutCannotFollowAnIdenticalKeyToAnotherGateway() {
        func record(_ account: String) -> JobShortcutRecord {
            JobShortcutRecord(key: "ivy|daily", id: "daily", owner: "ivy", name: "Daily", account: account)
        }
        let a = record("https://one.example\nivy")
        let b = record("https://two.example\nivy")
        #expect(ShortcutJob(a).id != ShortcutJob(b).id)
        #expect(ShortcutJob(a).id != a.key)
    }

    @Test func spokenAnswersOmitReplyDirectives() {
        #expect(ShareOpenClawReplies.spokenText("[[reply_to_current]] Corrected reply") == "Corrected reply")
        #expect(ShareOpenClawReplies.spokenText("[[reply_to: 123]] Answer") == "Answer")
    }

    @Test func aFailedPauseRestoreCannotReportShortcutSuccess() async throws {
        do {
            _ = try await ShortcutGateway.triggerOnce(paused: true, timeout: 1) { _, suffix, _ in
                if suffix == "/pause" { throw URLError(.notConnectedToInternet) }
                return ShareRESTAnswer(status: 200, data: Data("{}".utf8))
            }
            Issue.record("Expected a failed pause restore to surface.")
        } catch is AskBotError {}
    }
}

private nonisolated final class ProofShareSocket: ShareRPC, Sendable {
    let recipient: String
    let sessionAuthority = false
    var openClawChallenge: ShareJSON? { ShareJSON(["nonce": "local-fixture-nonce"]) }
    init(recipient: String) { self.recipient = recipient }
    func close() {}
    func notify(_ method: String, _ params: [String: Any]) {}
    func listen(_ handler: @escaping @Sendable (ShareSocketEvent) -> Void) {}
    func call(_ method: String, _ params: [String: Any], timeout: Double) async throws -> [String: Any] {
        switch method {
        case "connect":
            let device = params["device"] as? [String: Any]
            guard let signature = device?["signature"] as? String, !signature.isEmpty,
                  device?["nonce"] as? String == "local-fixture-nonce" else { throw URLError(.badServerResponse) }
            return ["type": "hello-ok", "protocol": 4, "auth": ["role": "operator", "scopes": ["operator.read", "operator.write"]]]
        case "agents.list": return ["agents": [["id": recipient]], "mainKey": "main"]
        case "chat.send":
            #expect(recipient == "ivy")
            #expect(params["agentId"] as? String == "ivy")
            #expect(params["sessionKey"] as? String == "agent:ivy:main")
            #expect(params["deliver"] as? Bool == false)
            return ["ok": true, "runId": "fixture", "sessionKey": "agent:ivy:main"]
        default: throw URLError(.unsupportedURL)
        }
    }
}

extension ProofAccessJobsTests {
    @Test func signedShareConfirmsTheRecipientBeforeSending() async throws {
        let account = ShareSetup.openClaw
        let roster = AskRoster.make(bots: [ShareSetup.bot(session: "agent:ivy:main")], stored: account, limit: 1_000_000)
        let ivy = try #require(roster.bots.first)
        for recipient in ["retired", "ivy"] {
            let socket = ProofShareSocket(recipient: recipient)
            let sender = ShareSender(keychain: try ShareSetup.keychain(account), interfaces: { [] },
                                     protocols: [NoNetwork.self], connect: { _, _ in socket })
            do {
                let result = try await sender.send(ShareRequest(bot: ivy, message: "Hello"), roster: roster)
                #expect(recipient == "ivy")
                #expect(result.session == "agent:ivy:main")
            } catch ShareFailure.refused(_) where recipient == "retired" {}
        }
    }
}
