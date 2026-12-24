package com.hqbot.android.cloud

import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex

internal sealed interface CloudResult {
    class Sent(val view: CloudView?, val change: Change) : CloudResult
    class Connect(val gateway: CloudGateway) : CloudResult
    class Desktop(val link: CloudLink) : CloudResult
    class Sample(val agent: Agent, val desktop: Boolean) : CloudResult
}

/**
 * One desk per foreground owner. No request starts on construction. Restore only reads
 * local storage. Every list, review, progress check and handoff has an explicit caller.
 */
internal class CloudDesk(
    private val owner: CloudOwner,
    private val source: CloudSource,
    private val active: () -> Boolean = { true },
    private val clock: () -> Long = { TimeUnit.NANOSECONDS.toMillis(System.nanoTime()) },
) {
    private val operation = Mutex()
    private var review: Review? = null

    private suspend fun verify() {
        currentCoroutineContext().ensureActive()
        checkCloud(active(), Issue.Changed)
    }

    private suspend fun <T> exclusive(block: suspend () -> T): T {
        checkCloud(operation.tryLock(), Issue.Busy)
        try {
            verify()
            val result = block()
            verify()
            return result
        } finally {
            operation.unlock()
        }
    }

    fun discard() { review = null }
    fun remaining(ticket: Review) = (120_000L - (clock() - ticket.made)).coerceIn(0L, 120_000L)

    suspend fun restore() = exclusive { source.saved() }

    suspend fun signIn(previous: String?, other: Boolean) = exclusive {
        discard()
        source.signIn(previous, other)
    }

    suspend fun signOut(login: String) = exclusive {
        discard()
        source.signOut(login)
    }

    suspend fun load(login: String, selected: String? = null, initial: Boolean = false): CloudView = exclusive {
        discard()
        val view = source.read(login, selected)
        val requested = if (initial) view.directory.at(owner.initialGateway) else null
        if (requested != null && requested.id != selected) {
            val detail = source.read(login, requested.id)
            checkCloud(detail.selected?.address == requested.address, Issue.Changed)
            detail
        } else view
    }

    suspend fun review(view: CloudView, change: Change, input: Map<String, String>): Review = exclusive {
        discard()
        checkCloud(!owner.readOnly, Issue.ReadOnly)
        val original = view.preview(change, input)
        val now = source.read(view.login, view.selectedId)
        checkCloud(now.selectedId == view.selectedId && now.preview(change, input) == original, Issue.Changed)
        Review(original, clock()).also { review = it }
    }

    suspend fun confirm(
        ticket: Review,
        paid: Boolean,
        typedName: String,
        variable: String = "",
    ): CloudResult = exclusive {
        checkCloud(review === ticket, Issue.Expired)
        discard()
        checkCloud(owner.mayChange, Issue.ReadOnly)
        val preview = ticket.take(clock(), paid, typedName, variable)
        val login = preview.login
        val fresh = source.read(login, preview.agent?.id)
        ticket.recheck(fresh, clock())
        verify()
        if (preview.change.handoff) {
            return@exclusive handoff(fresh, preview.change == Change.WakeDesktop, wakeApproved = true)
        }
        source.submit(preview, variable) { active() && remaining(ticket) > 0 }
        // Only reads follow a submission. Failure to read back must never invite a second write.
        val after = try {
            verify()
            val id = preview.agent?.id
            val pending = if (preview.change == Change.Create) source.saved()?.provision else null
            val listed = source.read(login, id)
            val created = if (preview.change == Change.Create) listed.directory.agents.singleOrNull {
                pending?.matches(it) ?: it.name.equals(preview.name, true)
            } else null
            if (created != null) source.read(login, created.id) else listed
        } catch (e: CancellationException) {
            throw e
        } catch (e: CloudFailure) {
            if (e.issue == Issue.Access || e.issue == Issue.Changed) throw e
            null
        } catch (_: Exception) { null }
        CloudResult.Sent(after, preview.change)
    }

    suspend fun open(view: CloudView, desktop: Boolean): CloudResult = exclusive {
        discard()
        val seen = view.selected ?: fail(Issue.Changed)
        checkCloud(seen.ready && !seen.sleeping && !view.directory.stale, Issue.Unready)
        val fresh = source.read(view.login, seen.id)
        val agent = fresh.selected ?: fail(Issue.Changed)
        checkCloud(fresh.directory.scope == view.directory.scope && fresh.directory.organization == view.directory.organization &&
            agent.address == seen.address && agent.name == seen.name && agent.scope == seen.scope, Issue.Changed)
        handoff(fresh, desktop, wakeApproved = false)
    }

    private suspend fun handoff(view: CloudView, desktop: Boolean, wakeApproved: Boolean): CloudResult {
        val agent = view.selected ?: fail(Issue.Changed)
        checkCloud(!owner.readOnly && (!wakeApproved || owner.mayChange), Issue.ReadOnly)
        checkCloud(!view.directory.stale && view.directory.signedIn && agent.ready && agent.sleeping == wakeApproved, Issue.Unready)
        val base = dashboard(agent.address) ?: fail(Issue.Unready)
        checkCloud(view.directory.agents.count { it.address == base } == 1, Issue.Changed)
        source.checkLogin(view.login)
        verify()
        if (owner.demo) {
            val demo = source as? SampleCloud ?: fail(Issue.Missing)
            return CloudResult.Sample(demo.open(agent), desktop)
        }
        if (desktop) {
            val url = source.webapp(view.login, agent)
            verify()
            source.checkLogin(view.login)
            return CloudResult.Desktop(CloudLink(url, CloudLink.Kind.Desktop))
        }
        val saved = owner.savedGateways.any { dashboard(it) == base } || dashboard(owner.currentGateway) == base
        return CloudResult.Connect(CloudGateway(owner.key, agent.id, agent.name, base, saved, wakeApproved) {
            try {
                verify()
                source.checkLogin(view.login)
                active()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) { false }
        })
    }
}
