import Foundation
import Testing
import UIKit
@testable import HermesHQNative

/// Hermes 1.1.0 approvals: the jobs a schedule card keeps, what a card now shows, and its deadline.
@MainActor struct Hermes110ApprovalsTests {
    nonisolated static let jobs: JSONValue = [["index": 1, "name": "Morning brief", "summary": "Weekdays at 8:00"],
                                              ["index": 2, "name": "Backup check", "summary": "Sundays at 20:00"],
                                              ["index": 3, "name": "Plant water", "summary": "Fridays at 9:00"]]

    nonisolated static func schedule(_ extra: [String: JSONValue] = [:]) -> [String: JSONValue] {
        var fields: [String: JSONValue] = ["request_id": "A", "kind": "schedule", "command": "<cron_create> (schedule approval)",
                                           "description": "Schedule 3 jobs", "choices": ["once", "session", "always", "deny"], "jobs": jobs]
        fields.merge(extra) { _, new in new }
        return fields
    }

    /// A chat's own request (answered on the socket).
    private func raw(_ params: [String: JSONValue]) -> (PromptFakeClient, ServerRequestCenter) {
        let client = PromptFakeClient()
        client.setReady([:])
        let center = ServerRequestCenter(client: client, autoStart: false, enabled: true)
        center.bound(runtime: "runtime", previous: nil, profile: "otto", profileParam: "otto", storedId: nil)
        deliver(center, params)
        return (client, center)
    }

    private func deliver(_ center: ServerRequestCenter, _ params: [String: JSONValue], id: String = "srq", replayed: Bool = false) {
        center.receive(GatewayEvent(type: LocalEvent.serverRequest, sessionId: "runtime", seq: nil,
                                    payload: ["id": .string(id), "method": "approval", "epoch": 1, "replayed": .bool(replayed), "params": .object(params)]))
    }

    /// The shared chat contract: `kind` is always "approval" and the real one is `approval_kind`.
    private func shared(_ extra: [String: JSONValue] = [:]) -> (PromptFakeClient, ServerRequestCenter) {
        let client = PromptFakeClient()
        client.setReady(["session_authority": true])
        let center = ServerRequestCenter(client: client, autoStart: false, enabled: true)
        var prompt = Self.schedule(extra)
        prompt["request_id"] = nil
        prompt["kind"] = "approval"
        prompt["approval_kind"] = "schedule"
        prompt["prompt_id"] = "A"
        prompt["execution_generation"] = 7
        let result: JSONValue = ["session_id": "runtime", "stored_session_id": "runtime", "subscription_id": "sub", "execution_generation": 7,
                                 "prompts": [.object(prompt)], "open_requests": []]
        for event in OpenRequestsIntercept.events(method: "session.resume", params: ["session_id": "runtime"], result: result, epoch: 1) {
            center.receive(event)
        }
        return (client, center)
    }

    // MARK: A rule from an expired approval

    private func expired(_ proposal: JSONValue, choices: JSONValue = ["once", "always", "deny"]) -> (PromptFakeClient, ServerRequestCenter) {
        let (client, center) = raw(["request_id": "A", "command": "npm test", "description": "npm test", "allow_permanent": true,
                                    "choices": choices, "rule_proposal": proposal])
        center.receive(GatewayEvent(type: "request.cancel", sessionId: "runtime", seq: nil, payload: ["id": "srq", "reason": "timeout"]))
        return (client, center)
    }

    private static let proposal: JSONValue = ["kind": "command_patterns", "scope": "profile", "pattern_keys": ["npm test"]]

    @Test func anExpiredApprovalOffersItsRule() async throws {
        let (client, center) = expired(Self.proposal)
        defer { center.shutdown() }
        let rule = try #require(center.prompts(for: ["runtime"]).expiredRules.values.first)
        #expect(rule.request == "A" && rule.keys == ["npm test"])
        #expect(center.prompts(for: ["runtime"]).timedOut.contains(try #require(center.prompts(for: ["runtime"]).expiredRules.keys.first)))
        client.onCall { method, _ in method == "approval.save_rule" ? ["status": "saved"] : [:] }
        #expect(try await center.saveExpiredRule(rule, runtime: "runtime-2") == .saved)
        let sent = try #require(client.calls("approval.save_rule").first).params
        #expect(sent["session_id"]?.string == "runtime-2" && sent["request_id"]?.string == "A")
        #expect(client.answers.isEmpty, "the expired command is never answered")
        var late = rule
        late.until = .distantPast
        #expect(try await center.saveExpiredRule(late, runtime: nil) == .failed)
        #expect(client.calls("approval.save_rule").count == 1)
    }

    @Test func aRuleThisAppCannotShowIsNotOffered() {
        for proposal in [["kind": "command_patterns", "scope": "global", "pattern_keys": ["npm"]], ["kind": "command_patterns", "scope": "profile", "pattern_keys": []],
                         ["kind": "anything", "scope": "profile", "pattern_keys": ["npm"]], .null] as [JSONValue] {
            let (_, center) = expired(proposal)
            #expect(center.prompts(for: ["runtime"]).expiredRules.isEmpty)
            center.shutdown()
        }
        let (_, center) = expired(Self.proposal, choices: ["once", "deny"])
        #expect(center.prompts(for: ["runtime"]).expiredRules.isEmpty, "always was never offered")
        center.shutdown()
    }

    @Test func whatSavingARuleCameTo() {
        for status in ["saved", "already_saved", "already_covered"] { #expect(ExpiredApprovalRule.outcome(["status": .string(status)]) == .saved) }
        #expect(ExpiredApprovalRule.outcome(["status": "pending"]) == .pending)
        for status in ["unknown", "not_allowed", "profile_gone", "not_saved"] { #expect(ExpiredApprovalRule.outcome(["status": .string(status)]) == .failed) }
        #expect(ExpiredApprovalRule.outcome([:]) == .failed)
    }

    @Test func theExpiredLineHasAButton() throws {
        var line = ApprovalReceiptRow(id: "A", outcome: .expired, subject: "npm test")
        func layout() throws -> PromptRowLayout {
            guard case .prompt(let l) = PromptLayout.receipt(line, gap: 0, width: 390, category: .large).content else { throw CancellationError() }
            return l
        }
        #expect(try layout().foldToggle == nil)
        line.rule = ExpiredApprovalRule(session: "runtime", profile: nil, request: "A", keys: ["npm test"], until: .distantFuture)
        let toggle = try #require(try layout().foldToggle)
        #expect(toggle.rowId == "approval-rule|A" && toggle.frame.height >= 44)
        line.rule = nil
        line.ruleSaved = true
        #expect(try layout().foldToggle == nil)
        #expect(try layout().texts.count == 2)
    }

    // MARK: The answer

    @Test func rawAllowNamesTheKeptJobs() async throws {
        let (client, center) = raw(Self.schedule())
        defer { center.shutdown() }
        let target = try #require(center.approvalTarget("srq"))
        _ = try await center.answerApproval(target, .once, include: [3, 1])
        #expect(client.answers.map(\.result) == [["choice": "once", "include": [1, 3]]])
    }

    @Test func keepingEveryJobStillNamesThem() async throws {
        let (client, center) = raw(Self.schedule())
        defer { center.shutdown() }
        _ = try await center.answerApproval(try #require(center.approvalTarget("srq")), .always, include: [1, 2, 3])
        #expect(client.answers.map(\.result) == [["choice": "always", "include": [1, 2, 3]]])
    }

    @Test(arguments: [nil, [], [4], [1, 1], [0]] as [[Int]?])
    func anAllowWithoutAClearSelectionIsNeverSent(_ include: [Int]?) async throws {
        let (client, center) = raw(Self.schedule())
        defer { center.shutdown() }
        let target = try #require(center.approvalTarget("srq"))
        await #expect(throws: PromptAnswerError.self) { try await center.answerApproval(target, .once, include: include) }
        #expect(client.answers.isEmpty)
        #expect(center.approvalTarget("srq") == target)   // still open, still answerable
    }

    @Test func aDenialNamesNoJobs() async throws {
        let (client, center) = raw(Self.schedule())
        defer { center.shutdown() }
        _ = try await center.answerApproval(try #require(center.approvalTarget("srq")), .deny, include: [1])
        #expect(client.answers.map(\.result) == [["choice": "deny"]])
    }

    @Test func aCommandNeverCarriesJobs() async throws {
        let (client, center) = raw(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
        defer { center.shutdown() }
        let target = try #require(center.approvalTarget("srq"))
        await #expect(throws: PromptAnswerError.self) { try await center.answerApproval(target, .once, include: [1]) }
        _ = try await center.answerApproval(target, .once)
        #expect(client.answers.map(\.result) == [["choice": "once"]])
    }

    @Test func sharedChatAllowSendsTheExactContract() async throws {
        let (client, center) = shared()
        defer { center.shutdown() }
        client.onCall { method, _ in method == "approval.respond" ? ["status": "resolved", "prompt_id": "A"] : [:] }
        let target = try #require(center.approvalTarget("queue:A"))
        #expect(try await center.answerApproval(target, .once, include: [2]) == .accepted)
        let sent = try #require(client.calls("approval.respond").first?.params.object)
        #expect(Set(sent.keys).subtracting(["profile"]) == ["session_id", "execution_generation", "prompt_id", "choice", "include"])
        #expect(sent["include"] == [2])
    }

    @Test func aRefusedSelectionLeavesTheCardOpen() async throws {
        let (client, center) = shared()
        defer { center.shutdown() }
        let refuse = Locked(true)
        client.onCall { method, _ in
            guard method == "approval.respond" else { return [:] }
            if refuse.value { throw RPCError(code: 4001, message: "invalid_params") }
            return ["status": "resolved", "prompt_id": "A"]
        }
        let target = try #require(center.approvalTarget("queue:A"))
        await #expect(throws: PromptAnswerError.self) { try await center.answerApproval(target, .once, include: [2]) }
        #expect(center.entry("queue:A")?.state == .open)
        refuse.set(false)
        let again = try #require(center.approvalTarget("queue:A"))
        #expect(try await center.answerApproval(again, .once, include: [2]) == .accepted)
    }

    @Test func aLostAnswerStaysSpent() async throws {
        let (client, center) = shared()
        defer { center.shutdown() }
        client.onCall { method, _ in
            if method == "approval.respond" { throw RPCError(code: -32000, message: "timed out") }
            return [:]
        }
        let target = try #require(center.approvalTarget("queue:A"))
        await #expect(throws: PromptAnswerError.self) { try await center.answerApproval(target, .once, include: [2]) }
        #expect(center.approvalTarget("queue:A") == nil)
    }

    @Test func anAlertCannotAllowACardWithJobs() async throws {
        let (client, center) = raw(Self.schedule())
        defer { center.shutdown() }
        let digest = ServerRequestCenter.approvalDigest(of: .object(Self.schedule()))
        await #expect(throws: PromptAnswerError.self) {
            try await center.answerApprovalFromAlert(requestId: "A", choice: .once, expectedDigest: digest, expiresAt: nil,
                                                     owner: client.account.id, runtime: "runtime", generation: nil)
        }
        #expect(client.answers.isEmpty)
    }

    // MARK: What is read

    @Test(arguments: [
        ["index": 1.5, "name": "a"], ["index": "1", "name": "a"], ["index": 0, "name": "a"], ["index": 1], ["name": "a"], "job",
    ] as [JSONValue])
    func aJobListItCantShowCanOnlyBeDenied(_ row: JSONValue) {
        let params = JSONValue.object(Self.schedule(["jobs": [row]]))
        #expect(ApprovalDetails(params).jobsUnreadable)
        #expect(ServerRequestCenter.offeredApprovalChoices(params) == ["deny"])
        #expect(ApprovalDetails(params).include(.once, selected: [1]) == .refused)
    }

    @Test func repeatedNumbersAreNotAChecklist() {
        #expect(ApprovalDetails(["jobs": [["index": 1, "name": "a"], ["index": 1, "name": "b"]]]).jobsUnreadable)
    }

    @Test func kindsComeFromBothContracts() {
        #expect(ApprovalDetails.kind(of: ["kind": "schedule"]) == .schedule)
        #expect(ApprovalDetails.kind(of: ["kind": "approval", "approval_kind": "schedule_edit"]) == .scheduleEdit)
        // A folder or website named only here carries no path or host: today's command card.
        #expect(ApprovalDetails.kind(of: ["kind": "approval", "approval_kind": "access"]) == .command)
        #expect(ApprovalDetails.kind(of: ["kind": "something-new"]) == .command)
    }

    @Test func aChangeToAJobIsAskedEveryTime() {
        let edit: JSONValue = ["kind": "schedule_edit", "choices": ["once", "session", "always", "deny"]]
        #expect(ServerRequestCenter.offeredApprovalChoices(edit) == ["once", "deny"])
        #expect(ServerRequestCenter.offeredApprovalChoices(.object(Self.schedule())) == ["once", "session", "always", "deny"])
    }

    @Test func everyNewFactBindsTheAnswer() {
        let base = ServerRequestCenter.approvalDigest(of: .object(Self.schedule()))
        for change: [String: JSONValue] in [["jobs": [["index": 1, "name": "Morning brief"]]], ["why": "a rule"], ["runs_on": "ssh"],
                                            ["effect": ["action": "send"]], ["boundary": ["host": "device"]]] {
            #expect(ServerRequestCenter.approvalDigest(of: .object(Self.schedule(change))) != base)
        }
    }

    @Test func anOlderGatewaysDigestIsUnchangedByTheNewFields() {
        #expect(ApprovalDetails.digestFields(["command": "ls", "choices": ["once", "deny"]]).isEmpty)
        #expect(ApprovalDetails(["command": "ls", "description": "list"]).isEmpty)
    }

    // MARK: Deadline

    @Test func secondsLeftBecomeOneFixedDeadline() throws {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let live = ApprovalDetails.stampingDeadline(["remaining_s": 60, "deadline_at": 1_000_090], replayed: false, now: now)
        #expect(live["expires_at"]?.double == 1_000_060)
        // A replayed copy's seconds are old: only the fixed time counts.
        let late = ApprovalDetails.stampingDeadline(["remaining_s": 60, "deadline_at": 1_000_090], replayed: true, now: now)
        #expect(late["expires_at"]?.double == 1_000_090)
        #expect(ApprovalDetails.stampingDeadline(["remaining_s": 60], replayed: true, now: now)["expires_at"] == nil)
        #expect(ApprovalDetails.stampingDeadline(["expires_at": 5, "remaining_s": 60], replayed: false, now: now)["expires_at"]?.double == 5)
        #expect(ApprovalDetails.stampingDeadline(["command": "ls"], replayed: false, now: now) == ["command": "ls"])
    }

    @Test func aSecondReadDoesNotMoveTheCountdown() throws {
        let (_, center) = raw(Self.schedule(["remaining_s": 60]))
        defer { center.shutdown() }
        let target = try #require(center.approvalTarget("srq"))
        #expect(target.expiresAt != nil)
        deliver(center, Self.schedule(["remaining_s": 60]))
        #expect(center.approvalTarget("srq")?.expiresAt == target.expiresAt)
    }

    // MARK: The card

    private func card(_ details: ApprovalDetails, kind: ApprovalKind = .schedule, selected: [Int]) -> ApprovalCardRow {
        ApprovalCardRow(id: "a", stackExpired: false, command: "<cron_create> (schedule approval)", description: "Schedule 3 jobs", showsDescription: true,
                        position: 1, total: 1, allowSession: true, allowAlways: true, expired: false, answering: nil, leaving: false,
                        clockKey: "k", firstSeen: Date(), kind: kind, details: details, selectedJobs: selected)
    }

    @Test func theChecklistHasFullTapAreas() throws {
        let details = ApprovalDetails(.object(Self.schedule()))
        for category in [UIContentSizeCategory.large, .accessibilityExtraExtraExtraLarge] {
            let row = PromptLayout.approval(card(details, selected: [1]), gap: 6, width: 375, category: category)
            guard case .prompt(let layout) = row.content, let approval = layout.approval else { Issue.record("no card"); return }
            #expect(approval.jobs.map(\.index) == [1, 2, 3])
            #expect(approval.jobs.allSatisfy { $0.row.height >= 44 })
            #expect(zip(approval.jobs, approval.jobs.dropFirst()).allSatisfy { $0.row.maxY <= $1.row.minY })
            #expect(approval.buttons.allSatisfy { $0.1.minY >= approval.jobs.last!.row.maxY })
        }
    }

    @Test func theCardsWordsMatchItsKind() {
        let details = ApprovalDetails(.object(Self.schedule()))
        #expect(PromptLayout.approvalTitle(card(details, selected: [1])) == "Schedule these jobs?")
        #expect(PromptLayout.approvalTitle(card(ApprovalDetails(), selected: [])) == "Schedule this job?")
        #expect(PromptLayout.approvalTitle(card(ApprovalDetails(), kind: .scheduleEdit, selected: [])) == "Change this job?")
        #expect(PromptLayout.approvalDetails(card(details, selected: [1])) == "Schedule 3 jobs")
        #expect(PromptLayout.buttonTitle(.run, approvalKind: .schedule) == "Allow")
        #expect(PromptLayout.buttonTitle(.reject, approvalKind: .schedule) == "Deny")
        #expect(card(details, selected: []).needsJobs)
        #expect(!card(ApprovalDetails(), selected: []).needsJobs)
        #expect(ApprovalDetails.selectedLabel(0, of: 3) == "Select at least one job to allow")
        #expect(ApprovalDetails.selectedLabel(2, of: 3) == "2 of 3 selected")
    }

    @Test func aConnectorCallSaysWhoGetsItAndWhetherItCanBeUndone() {
        let send = ApprovalDetails(["effect": ["action": "send", "recipients": ["ivy@example.com"], "account": "otto@example.com", "reversible": false, "unreadable": ["attachments"]]])
        #expect(send.lines(besides: "").map(\.text) == ["Sends to ivy@example.com", "Acts as otto@example.com", "Not read by Hermes: attachments", "Can’t be undone."])
        let draft = ApprovalDetails(["effect": ["action": "draft", "recipients": []]])
        #expect(draft.lines(besides: "").first == .init(text: "Draft for recipients not read by Hermes", tone: .warning))
        #expect(draft.lines(besides: "").last?.text == "Saved as a draft. Nothing is sent. Hermes can’t tell whether this can be undone.")
    }

    @Test func theComputerIsNamedOnlyWhenItIsNotTheBotsOwn() {
        #expect(ApprovalDetails(["runs_on": "local", "boundary": ["host": "tool_host", "availability": "verified"]]).lines(besides: "").isEmpty)
        let gone = ApprovalDetails(["runs_on": "ssh", "boundary": ["host": "tool_host", "availability": "unavailable",
                                                                  "mounts": ["scope": "listed", "paths": ["/work"], "host_access": true], "network": ["policy": "off"]]])
        let lines = gone.lines(besides: "")
        #expect(lines.contains { $0.tone == .warning && $0.text.hasPrefix("Unavailable right now.") })
        #expect(lines.contains { $0.text == "Files: /work (host access on)" })
        #expect(lines.contains { $0.text == "Network: off" })
    }

    @Test func theReasonIsNotSaidTwice() {
        #expect(ApprovalDetails(["why": "It deletes files"]).lines(besides: "Recursive delete. It deletes files.").isEmpty)
        #expect(ApprovalDetails(["why": "It deletes files"]).lines(besides: "Recursive delete").map(\.text) == ["It deletes files"])
    }

    // MARK: Elsewhere

    @Test func aRoomSendsYouToTheChatForJobs() throws {
        let action = try #require(HostedPendingAction(json: ["kind": "approval", "member_id": "ivy", "task_id": "t", "execution_generation": 1,
                                                             "approval": .object(Self.schedule(["deadline_at": 1_000_090]))]))
        #expect(action.choosesJobs)
        #expect(action.approvalKind == .schedule)
        #expect(action.expiresAt == 1_000_090)
        let view = RoomHostedApprovalCard(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        var bound = action
        bound.approvalContext = ApprovalSocket(epoch: 1, dialect: .authority).context("runtime", profile: "ivy")
        bound.approvalAccount = "test"
        #expect(view.set(action: bound, botName: "Ivy", busy: false))
        func button(_ id: String) -> UIView? {
            func find(_ v: UIView) -> UIView? { v.accessibilityIdentifier == id ? v : v.subviews.lazy.compactMap(find).first }
            return find(view)
        }
        #expect(button("room.approval.allow")?.isHidden == true)
        #expect(button("room.approval.deny")?.isHidden == false)
    }

    @Test func aRoomRechecksJobsOutsideTheApprovalCard() throws {
        let command: JSONValue = ["request_id": "A", "command": "Review agenda", "choices": ["once", "deny"]]
        func request(_ jobs: JSONValue, card: JSONValue) throws -> HostedPendingAction {
            let row: JSONValue = ["kind": "approval", "member_id": "ivy", "task_id": "t", "execution_generation": 1,
                                  "approval": card, "jobs": jobs]
            var action = try #require(HostedPendingAction(json: row))
            action.approvalContext = ApprovalSocket(epoch: 1, dialect: .authority).context("runtime", profile: "ivy")
            action.approvalAccount = "test"
            return action
        }
        let original = try request(.null, card: command)
        #expect(!original.choosesJobs)
        let scheduled = try request(Self.jobs, card: command)
        #expect(scheduled.choosesJobs)
        #expect(try request(true, card: command).choosesJobs)
        #expect(try request([], card: command).choosesJobs)
        let nested = JSONValue.object(Self.schedule())
        let both = try request(Self.jobs, card: nested)
        let changed = try request([["index": 1, "name": "Friday"]], card: nested)
        #expect(changed != both)

        let view = RoomHostedApprovalCard(frame: CGRect(x: 0, y: 0, width: 320, height: 200))
        var answers: [ApprovalChoice] = []
        view.onDecision = { _, choice in answers.append(choice) }
        #expect(view.set(action: original, botName: "Ivy", busy: false))
        func button(_ id: String, in v: UIView) -> UIButton? {
            if v.accessibilityIdentifier == id { return v as? UIButton }
            return v.subviews.lazy.compactMap { button(id, in: $0) }.first
        }
        let allow = try #require(button("room.approval.allow", in: view))
        let deny = try #require(button("room.approval.deny", in: view))
        #expect(!allow.isHidden)
        allow.sendActions(for: .touchDown)
        #expect(view.set(action: scheduled, botName: "Ivy", busy: false))
        #expect(allow.isHidden && !deny.isHidden)
        allow.sendActions(for: .touchUpInside)
        #expect(answers.isEmpty)
        deny.sendActions(for: .touchDown)
        deny.sendActions(for: .touchUpInside)
        #expect(answers == [.deny])
    }

    @Test func favoritesHideAllowForJobs() {
        let buttons = FavoriteApprovalButtons()
        var answered: [ApprovalChoice] = []
        buttons.configure(target: nil, busy: false, denyOnly: true) { answered.append($1) }
        #expect(buttons.allow.isHidden)
        buttons.activate(.once)
        #expect(answered.isEmpty)
        buttons.configure(target: nil, busy: false) { answered.append($1) }
        #expect(!buttons.allow.isHidden)
    }

    @Test func favoritesSendYouToTheChatForFactsTheyCannotShow() {
        #expect(ApprovalDetails(["runs_on": "device"]).needsReview)
        #expect(ApprovalDetails(["effect": ["action": "send", "recipients": ["ivy@example.com"], "reversible": false]]).needsReview)
        #expect(ApprovalDetails(["runs_on": "docker", "boundary": ["availability": "unavailable"]]).needsReview)
        let plain = ApprovalDetails(["runs_on": "docker", "why": "It deletes files", "boundary": ["availability": "verified"]])
        #expect(!plain.needsReview, "the Bot's own container, checked")
        #expect(!ApprovalDetails(["runs_on": "local"]).needsReview)
        var item = FavoritesLiveModel.ApprovalItem(id: "a", botName: "Otto", title: "ls", detail: "Otto", isApproval: true, allowSession: false, answering: false)
        item.needsReview = true
        let (_, center) = raw(["request_id": "A", "command": "ls", "choices": ["once", "deny"]])
        defer { center.shutdown() }
        item.approvalTarget = center.approvalTarget("srq")
        #expect(FavoriteApprovalsCard.fallbackText(for: item) == "Open the chat to review.")
    }

    @Test func aSettingNobodyCheckedSaysSo() {
        let details = ApprovalDetails(["runs_on": "docker", "boundary": ["availability": "verified", "mounts": ["scope": "listed", "paths": ["/work"], "source": "verified"],
                                                                        "network": ["policy": "off", "source": "configured"]]])
        let lines = details.lines(besides: "").map(\.text)
        #expect(lines.contains("Files: /work (verified)") && lines.contains("Network: off (configured)"))
        let unknown = ApprovalDetails(["runs_on": "docker", "boundary": ["availability": "verified", "network": ["policy": "unknown", "source": "configured"]]])
        #expect(unknown.lines(besides: "").contains { $0.text == "Network: not reported" })
    }

    @Test func anAlertAboutJobsUsesTheCardsTitle() {
        #expect(ApprovalDetails.alertTitle(.object(Self.schedule())) == "Schedule these jobs?")
        #expect(ApprovalDetails.alertTitle(["kind": "approval", "approval_kind": "schedule"]) == "Schedule this job?")
        #expect(ApprovalDetails.alertTitle(["kind": "schedule_edit"]) == "Change this job?")
        #expect(ApprovalDetails.alertTitle(["command": "ls"]) == nil)
    }
}
