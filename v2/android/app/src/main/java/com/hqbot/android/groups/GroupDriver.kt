package com.hqbot.android.groups

import kotlinx.coroutines.delay

/** An app-run room has no gateway driver. A reviewed send authorizes one pass through the
 * displayed recipients, while foregrounded. Every further pass needs a new user action.
 * Loading, polling, reconnecting and checking receipts cannot call submit(). */
internal class GroupDriver(
    private val repository: GroupRepository,
    private val journal: GroupJournal,
    private val refresh: (GroupView) -> Unit = {},
) {
    private val gateway = repository.gateway
    private val sessions = MemberSessions(gateway)
    private var currentRequests = emptyList<Decision>()
    private var unknown = false

    private fun view(record: AppRecord, active: Boolean = false): GroupView {
        val book = journal.value
        val room = record.room
        val waiting = book.waiting
        val available = gateway.policy.sessions != GroupSessionProtocol.Unavailable
        val holds = book.holds.intersect(room.members.map { it.id }.toSet())
        val stale = waiting != null && waiting.identity != room.identity
        val live = if (waiting != null && !stale && active) listOf(waiting.member to "Replying") else emptyList()
        return GroupView(room, GroupFeatures(driver = available), book.history.mergedWith(record.entries).retained(),
            activity = book.activity, working = active, live = live, holds = holds,
            requests = if (stale || waiting == null) emptyList() else currentRequests,
            unknownRequests = waiting != null && unknown, canCheck = waiting != null,
            blocked = waiting != null || book.plan != null || !available,
            error = when {
                stale -> TURN_CHANGED
                !available -> "This connection can read app-run groups but can’t start private member sessions."
                waiting?.stopped == true -> "Stop was requested. Check the member’s status before continuing."
                else -> ""
            })
    }

    suspend fun load(room: GroupRoom): GroupView {
        val record = repository.fresh(room)
        journal.update { book ->
            val entries = book.history.mergedWith(record.entries).retained()
            book.copy(history = entries, holds = book.holds.intersect(record.room.members.map { it.id }.toSet()))
        }
        return view(record)
    }

    private fun checkPlan(room: GroupRoom, plan: RoundPlan) {
        requireGroup(!room.hosted && room.identity == plan.identity && !room.readOnly && plan.round in 0..2 &&
            plan.posted in 0..10 && plan.queue.distinct().size == plan.queue.size &&
            plan.queue.all { room.member(it)?.canDrive == true } && journal.value.plan == plan, CHANGED)
    }

    private fun binding(room: GroupRoom, turn: MemberTurn): MemberSession {
        val seat = room.member(turn.member) ?: refuse(TURN_CHANGED)
        val session = journal.value.sessions[sessionKey(turn.thread, seat.profile)] ?: refuse(TURN_CHANGED)
        requireGroup(journal.value.waiting == turn && room.identity == turn.identity && !room.hosted && !room.readOnly &&
            seat.canDrive && seat.binding == turn.binding && session.binding == turn.binding &&
            session.stored == turn.stored && session.profile == seat.profile && session.thread == turn.thread, TURN_CHANGED)
        return session
    }

    private suspend fun attach(record: AppRecord, delivery: Delivery) {
        val room = record.room
        requireGroup(delivery.found(record.entries) && delivery.identity == room.identity, CHANGED)
        journal.update { book ->
            requireGroup(book.outbox == delivery && book.waiting == null && book.plan == null, CHANGED)
            val holds = holdsAfter(room, book.holds, delivery.routing)
            val queue = addressed(delivery.routing, room.members).filter { it.canDrive && it.id !in holds }.map { it.id }
            val plan = if (queue.isEmpty()) null else RoundPlan(room.identity, delivery.thread, delivery.id, queue)
            val accepted = record.entries.map {
                if (it.id == delivery.id && it.truncated) it.copy(text = delivery.text, truncated = false, original = "") else it
            }
            val clear = book.draft.matches(delivery)
            book.copy(outbox = null, draft = if (clear) Draft() else book.draft, plan = plan, holds = holds,
                holdThread = if (holds.isEmpty()) "" else delivery.thread,
                history = book.history.mergedWith(accepted).retained()).note("Message posted", thread = delivery.thread)
        }
        refresh(view(record))
    }

    suspend fun recoverDelivery(room: GroupRoom, delivery: Delivery) {
        val record = repository.fresh(room)
        requireGroup(journal.value.outbox == delivery && delivery.found(record.entries), CHANGED)
        attach(record, delivery)
    }

    suspend fun send(opened: GroupView, delivery: Delivery, upload: (suspend () -> Unit)? = null) = gateway.changing {
        requireGroup(!opened.room.hosted && journal.value.waiting == null && journal.value.plan == null, BUSY)
        val latest = repository.fresh(opened.room)
        val shown = view(latest)
        requireGroup(opened.holds == shown.holds, CHANGED)
        if (delivery.found(latest.entries)) {
            // A dropped mirror receipt. Resolve the existing send, without asking any member again.
            attach(latest, delivery)
            return@changing
        }
        verifyDelivery(shown, delivery)
        if (upload != null) {
            upload()
            gateway.guard()
            // A roster or revision change during upload invalidates the original confirmation.
            val verified = view(repository.fresh(opened.room))
            requireGroup(verified.holds == opened.holds, CHANGED)
            verifyDelivery(verified, delivery)
        }
        journal.markPending(delivery)
        val saved = repository.append(latest.room, GroupEntry(delivery.id, System.currentTimeMillis(),
            delivery.text, delivery.thread), requireRevision = true)
        attach(saved, delivery)
        val plan = journal.value.plan ?: return@changing
        runReviewed(saved.room, plan)
    }

    suspend fun continuePlan(before: GroupView, approved: RoundPlan) = gateway.changing {
        requireGroup(journal.value.waiting == null && journal.value.outbox == null && before.requests.isEmpty(), BUSY)
        val current = repository.fresh(before.room)
        verifySameRoom(before.room, current.room)
        checkPlan(current.room, approved)
        runReviewed(current.room, approved)
    }

    private suspend fun runReviewed(initial: GroupRoom, approved: RoundPlan) {
        var room = initial
        while (true) {
            gateway.guard()
            val plan = journal.value.plan ?: break
            checkPlan(room, plan)
            if (plan.round != approved.round || plan.posted >= 10 || plan.queue.isEmpty()) break
            requireGroup(approved.queue.containsAll(plan.queue) && plan.thread == approved.thread &&
                journal.value.waiting == null, CHANGED)
            val member = room.member(plan.queue.first()) ?: refuse(CHANGED)
            requireGroup(member.id !in journal.value.holds, CHANGED)
            val latest = repository.fresh(room)
            verifySameRoom(room, latest.room)
            val log = journal.value.history.mergedWith(latest.entries).retained()
            requireGroup(log.lastOrNull { it.threadKey == plan.thread && it.user }?.id == plan.entry, CHANGED)
            val key = sessionKey(plan.thread, member.profile)
            repository.requireMemberPermission(member)
            val (session, snapshot) = sessions.prepare(room, member, plan.thread, journal.value.sessions[key])
            requireGroup(!snapshot.running && !snapshot.queued && !snapshot.requests, "This Bot is still working.")
            val delta = log.filter { it.threadKey == plan.thread }
            if (delta.lastOrNull()?.key == session.anchor) {
                finishStep(room, log, plan, session, member, null, snapshot.rows.size, session.anchor)
                continue
            }
            val prompt = GroupPrompt.build(room, member, plan.thread, log, session.anchor, snapshot.rows.isEmpty())
            val recheck = repository.fresh(room)
            verifySameRoom(room, recheck.room)
            checkPlan(room, plan)
            val mark = MemberTurn(uid(), room.identity, member.id, member.binding, plan.thread, session.stored,
                snapshot.rows.size, sha(prompt), delta.last().key)
            // Save before submitting. A lost response can only enter Check reply, never another submit.
            journal.update {
                requireGroup(it.plan == plan && it.waiting == null, CHANGED)
                it.copy(sessions = it.sessions + (key to session), waiting = mark)
                    .note("Working", member.id, plan.thread)
            }
            refresh(view(recheck, active = true))
            val bound = repository.fresh(room)
            verifySameRoom(room, bound.room)
            repository.requireMemberPermission(member)
            val current = sessions.read(session)
            requireGroup(current.generation == snapshot.generation &&
                stableJson(array(current.rows)) == stableJson(array(snapshot.rows)), TURN_CHANGED)
            val generation = sessions.submit(mark, session, current, prompt)
            val waiting = mark.copy(generation = generation)
            journal.update {
                requireGroup(it.waiting == mark, CHANGED)
                it.copy(waiting = waiting)
            }
            room = collect(room, waiting, poll = true) ?: break
        }
    }

    /** A pending receipt is inspected only on the user's Check reply action after a reconnect.
     * Even a successful check never drains the remaining queue. */
    suspend fun check(before: GroupView) = gateway.changing {
        val turn = journal.value.waiting ?: refuse(TURN_CHANGED)
        requireGroup(before.room.identity == turn.identity, TURN_CHANGED)
        collect(before.room, turn, poll = false)
        Unit
    }

    suspend fun decide(before: GroupView, item: Decision, answer: String) = gateway.changing {
        val turn = journal.value.waiting ?: refuse(TURN_CHANGED)
        val latest = repository.fresh(before.room)
        verifySameRoom(before.room, latest.room)
        requireGroup(before.requests.count { it == item } == 1 && !turn.stopped, TURN_CHANGED)
        repository.requireMemberPermission(latest.room.member(turn.member) ?: refuse(TURN_CHANGED))
        sessions.answer(turn, binding(latest.room, turn), item, answer)
        currentRequests = emptyList()
        unknown = false
        refresh(view(latest, active = true))
        collect(latest.room, turn, poll = true)
        Unit
    }

    private suspend fun collect(room: GroupRoom, turn: MemberTurn, poll: Boolean): GroupRoom? {
        val start = System.currentTimeMillis()
        var count = 0
        while (true) {
            gateway.guard()
            val latest = repository.fresh(room)
            val seat = latest.room.member(turn.member) ?: refuse(TURN_CHANGED)
            val session = binding(latest.room, turn)
            val status = sessions.read(session)
            status.confirm(turn)
            if (turn.stopped) {
                finishStop(turn, session, status)
                refresh(view(latest))
                return null
            }
            currentRequests = status.decisions(turn, gateway.policy.sessions == GroupSessionProtocol.Canonical)
            unknown = status.requests && currentRequests.isEmpty()
            if (status.requests || status.running) {
                refresh(view(latest, active = status.running))
                if (status.requests || !poll) return null
                requireGroup(System.currentTimeMillis() - start < 15 * 60_000L,
                    "This reply is taking longer. Check it again when the Bot finishes.")
                delay(if (++count < 6) 500L else 2500L)
                continue
            }
            val plan = journal.value.plan ?: refuse(CHANGED)
            checkPlan(latest.room, plan)
            val text = status.reply(turn)
            val history = journal.value.history.mergedWith(latest.entries).retained()
            requireGroup(history.lastOrNull { it.threadKey == turn.thread && it.user }?.id == plan.entry, TURN_CHANGED)
            val previous = history.lastOrNull { it.threadKey == turn.thread }
            val duplicate = previous?.member == seat.id && previous.text == text &&
                previous.id != turn.id && System.currentTimeMillis() - previous.at in 0L..600_000L
            val answer = text?.takeUnless { duplicate }?.let {
                GroupEntry(turn.id, System.currentTimeMillis(), it, turn.thread, seat.id, seat.profile)
            }
            val saved = if (answer == null) latest else repository.append(latest.room, answer, requireRevision = false)
            val log = history.mergedWith(saved.entries).retained()
            finishStep(saved.room, log, plan, session, seat, answer, status.rows.size, answer?.id ?: turn.anchor)
            refresh(view(saved))
            return saved.room
        }
    }

    private suspend fun finishStep(
        room: GroupRoom, log: List<GroupEntry>, plan: RoundPlan, session: MemberSession,
        member: Seat, reply: GroupEntry?, baseline: Int, anchor: String,
    ) {
        val posted = plan.posted + if (reply == null) 0 else 1
        val spoke = plan.spoke + if (reply == null) 0 else 1
        journal.update { book ->
            requireGroup(book.plan == plan && plan.queue.firstOrNull() == member.id, CHANGED)
            val bindings = book.sessions + (sessionKey(plan.thread, member.profile) to
                session.copy(anchor = anchor, baseline = baseline))
            var next: RoundPlan? = plan.copy(queue = plan.queue.drop(1), posted = posted, spoke = spoke)
            if (posted >= 10 || next?.queue.isNullOrEmpty()) {
                val candidates = if (posted < 10 && spoke > 0 && plan.round < 2) {
                    val latest = log.lastOrNull { it.threadKey == plan.thread }?.key
                    GroupPrompt.order(room, log, plan.thread, plan.round + 1).filter { seat ->
                        seat.id !in book.holds && bindings[sessionKey(plan.thread, seat.profile)]?.anchor != latest
                    }.map { it.id }
                } else emptyList()
                next = if (candidates.isEmpty()) null else plan.copy(queue = candidates, posted = posted,
                    spoke = 0, round = plan.round + 1)
            }
            val updated = book.copy(history = log, sessions = bindings, waiting = null, plan = next)
                .note(if (reply == null) "Passed" else "Replied", member.id, plan.thread)
            if (next == null) updated.note(if (posted >= 10 || plan.round == 2 && spoke > 0)
                "Round limit reached" else "Discussion finished", thread = plan.thread) else updated
        }
        currentRequests = emptyList()
        unknown = false
    }

    private suspend fun finishStop(turn: MemberTurn, session: MemberSession, status: MemberSnapshot) {
        status.confirm(turn)
        requireGroup(turn.stopped && !status.running && !status.requests && !status.queued,
            "Hermes still reports this turn as active.")
        val key = sessionKey(turn.thread, session.profile)
        journal.update {
            requireGroup(it.waiting == turn && it.sessions[key] == session, TURN_CHANGED)
            // The interrupted prompt still belongs to the hidden session. Its unshared response
            // is deliberately skipped, and a future reviewed reply starts after this boundary.
            val saved = session.copy(anchor = turn.anchor, baseline = status.rows.size)
            it.copy(waiting = null, plan = null, sessions = it.sessions + (key to saved))
                .note("Stop confirmed", turn.member, turn.thread)
        }
    }

    suspend fun stop(before: GroupView) = gateway.changing {
        val turn = journal.value.waiting
        val plan = journal.value.plan
        val latest = repository.fresh(before.room)
        requireGroup(latest.room.identity == before.room.identity && !latest.room.readOnly, CHANGED)
        val stopped = turn?.copy(stopped = true)
        val session = turn?.let { binding(latest.room, it) }
        currentRequests = emptyList()
        unknown = false
        journal.update {
            it.copy(plan = null, waiting = stopped, holds = before.room.members.filter { seat -> seat.canDrive }
                .map { seat -> seat.id }.toSet(), holdThread = turn?.thread ?: plan?.thread.orEmpty())
                .note("Stop requested")
        }
        refresh(view(latest))
        if (stopped != null && session != null) {
            repository.requireMemberPermission(latest.room.member(stopped.member) ?: refuse(TURN_CHANGED))
            sessions.interrupt(stopped, session)
            finishStop(stopped, session, sessions.read(session))
        }
        refresh(view(latest))
    }
}
