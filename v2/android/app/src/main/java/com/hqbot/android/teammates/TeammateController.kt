package com.hqbot.android.teammates

import com.hqbot.android.HqApi
import java.time.ZoneId
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal sealed interface TeamPage {
    data class Helpers(val requestKey: String? = null) : TeamPage
    data class Child(val id: String) : TeamPage
    data class Reports(val requestKey: String?) : TeamPage
    data object Waits : TeamPage
    data object History : TeamPage
    data class Progress(val runId: String?) : TeamPage
    data class Updates(val member: String) : TeamPage
    data class Step(val item: SavedUpdate) : TeamPage
}

internal class HelperReview(
    val identity: HelperIdentity,
    val number: Int,
    val action: HelperAction,
    val assignment: String,
    val draft: String,
    val text: String?,
)

internal class TeamNavigation(
    val pages: List<TeamPage> = emptyList(),
    val review: HelperReview? = null,
    val drafts: Map<String, String> = emptyMap(),
) {
    val page get() = pages.lastOrNull()
    val selected get() = (page as? TeamPage.Child)?.id
    fun move(to: List<TeamPage>) = TeamNavigation(to, drafts = drafts)
    fun reviewing(value: HelperReview?) = TeamNavigation(pages, value, drafts)
    fun writing(id: String, text: String) = TeamNavigation(
        pages, drafts = if (text.isEmpty()) drafts - id else drafts + (id to text),
    )
}

/**
 * One instance per active chat attachment. Call current from the parent's live account
 * and session state, not from a remembered copy. Return null when no longer current.
 * Construction, parsing and navigation perform no I/O. The parent owns the socket,
 * reconnects, storage and optional refresh of an existing Hermes chat snapshot.
 */
class TeammateController(
    initial: TeammateAccess,
    private val current: () -> TeammateAccess?,
    restored: TeammateLocal? = null,
    private val onLocalChange: (TeammateLocal) -> Unit = {},
    private val reload: (suspend (TeammateScope) -> TeammateSnapshot?)? = null,
    private val clock: () -> Long = System::currentTimeMillis,
    private val zone: ZoneId = ZoneId.systemDefault(),
) : AutoCloseable {
    val scope = initial.scope
    private val api: HqApi = initial.api
    private val book = HelperBook()
    private var history = SavedHistory()
    private var historyVersion = 0L
    private var receipts = emptyList<TeammateWait>()
    private var local = restored?.takeIf { it.owner == scope.localOwner() }?.let {
        it.copy(waits = it.waits.filter { w -> w.id.usable() }.takeLast(256))
    } ?: TeammateLocal(scope.localOwner())
    private var lastSequence = -1L
    private var lastSnapshot = -1L
    private var planRevision = -1L
    private var planVersion = 0L
    private var progressDirty = false
    private val mutable = MutableStateFlow(TeammateState())
    val state: StateFlow<TeammateState> = mutable.asStateFlow()
    private val nav = MutableStateFlow(TeamNavigation())
    internal val navigation = nav.asStateFlow()
    @Volatile private var closed = false
    private var confirming: HelperReview? = null
    private val pendingStops = mutableSetOf<String>()

    internal fun access(): TeammateAccess? =
        current()?.takeIf { !closed && it.owns(scope, api) }

    internal fun permits(method: TeammateMethod): Boolean =
        method !in state.value.unavailable && access()?.allows(method) == true &&
            (!api.demo || api is FictionalTeammateApi)

    internal val canRefreshProgress: Boolean get() =
        if (scope.gateway == TeammateGateway.OpenClaw) permits(TeammateMethod.Progress)
        else reload != null && (!api.demo || api is FictionalTeammateApi) &&
            access()?.let { it.connected && it.foreground } == true

    internal fun now() = clock()

    @Synchronized
    override fun close() {
        closed = true
        book.clear()
        history = SavedHistory()
        receipts = emptyList()
        confirming = null
        pendingStops.clear()
        mutable.value = TeammateState()
        nav.value = TeamNavigation()
    }

    @Synchronized
    fun snapshot(snapshot: TeammateSnapshot): Boolean {
        val raw = snapshot.value
        if (snapshot.scope != scope || access() == null || !raw.matchesScope(scope) || raw.isPrivate()) return false
        val seq = raw.whole("last_sequence")
        val rev = raw.whole("revision")
        if (raw.has("last_sequence") && (seq == null || seq < lastSequence) ||
            raw.has("revision") && (rev == null || rev < lastSnapshot)) return false
        val omitted = raw.bool("messages_omitted") == true || raw.bool("hydrating") == true
        val placeholder = omitted && raw.optJSONArray("display_messages")?.length() == 0
        val next = if (!placeholder && raw.has("display_messages") && !raw.isNull("display_messages")) {
            savedHistory(snapshot, zone) ?: return false
        } else null
        if (access() == null) return false
        if (seq != null) lastSequence = seq
        if (rev != null) lastSnapshot = rev
        if (next != null) {
            history = next
            historyVersion++
            mutable.value = state.value.copy(
                updates = history.groups, progress = history.attach(state.value.progress),
            )
            publishHelpers()
        }
        if (scope.gateway == TeammateGateway.Hermes) {
            raw.optJSONObject("todo_state")?.let { todo ->
                readPlan(todo, scope, snapshot.todoRun)?.let {
                    applyPlan(it, live = false, idle = raw.bool("running") == false)
                }
            }
        } else if (raw.has("card")) {
            return applyClaw(raw)
        }
        return true
    }

    /** Only accepted live event types reach these reducers. The parent supplies replay ordering. */
    @Synchronized
    fun event(event: TeammateEvent): Boolean {
        val raw = event.payload
        val type = event.type
        if (event.scope != scope || access()?.connected != true || !raw.matchesScope(scope) || raw.isPrivate() ||
            event.sequence?.let { it <= lastSequence } == true ||
            event.runId?.let { !it.usable() || raw.id("admission_id")?.let { id -> id != event.runId } == true } == true
        ) return false
        if (scope.gateway == TeammateGateway.OpenClaw) {
            if (type !in setOf("progressCard.changed", "openclaw.event.progressCard.changed") ||
                raw.str("sessionKey") != scope.sessionId) return false
            planVersion++
            progressDirty = true
            refreshSignal.value++
        } else {
            when (type) {
                "message.start" -> {
                    val keep = nav.value.drafts.keys + listOfNotNull(nav.value.selected, state.value.busyChild)
                    book.startTurn(keep)
                    publishHelpers()
                }
                "message.complete", "error" -> {
                    book.endTurn()
                    publishHelpers()
                    val plan = state.value.progress
                    if (plan.onShelf() && (event.runId == null || plan?.runId == null || plan.runId == event.runId)) {
                        planVersion++
                        mutable.value = state.value.copy(showProgress = false, completionUntil = null)
                    }
                }
                "todo.updated", "tool.start", "tool.progress", "tool.complete" -> {
                    if (type == "todo.updated" || type == "tool.complete" &&
                        raw.str("name") in setOf(null, "todo", "todo_list") && raw.has("todos")) {
                        val plan = readPlan(raw, scope, event.runId, fromTool = type == "tool.complete") ?: return false
                        applyPlan(plan, live = true)
                    } else if (raw.str("name") == "delegate_task") {
                        book.event(event, event.atMillis ?: now())
                        publishHelpers()
                    } else return false
                }
                in helperEvents -> {
                    book.event(event, event.atMillis ?: now())
                    publishHelpers()
                }
                else -> return false
            }
        }
        if (event.sequence != null) lastSequence = event.sequence
        return true
    }

    private val refreshSignal = MutableStateFlow(0L)
    internal val cardChanges = refreshSignal.asStateFlow()

    private fun publishHelpers() {
        val rows = mergeHelpers(book.values(), history.helpers, history.requests)
        val ids = rows.mapTo(mutableSetOf()) { it.id }
        pendingStops.retainAll(ids)
        val messages = state.value.feedback.filterKeys { it in ids }.toMutableMap()
        for (row in rows) if (!row.status.live && pendingStops.remove(row.id)) {
            messages[row.id] = stopResult(row.status)
        }
        mutable.value = state.value.copy(
            helpers = rows,
            feedback = messages,
            blockedChildren = state.value.blockedChildren.intersect(ids),
        )
        val review = nav.value.review
        if (review != null && !validReview(review)) nav.value = nav.value.reviewing(null)
    }

    private fun applyClaw(result: JSONObject): Boolean {
        if (!result.has("card") || result.isPrivate() || !result.matchesScope(scope)) return false
        if (result.isNull("card")) {
            planRevision = -1
            planVersion++
            progressDirty = false
            mutable.value = state.value.copy(progress = null, showProgress = false, completionUntil = null)
            return true
        }
        val card = result.optJSONObject("card") ?: return false
        val plan = readPlan(card, scope) ?: return false
        applyPlan(plan, live = progressDirty)
        progressDirty = false
        return true
    }

    private fun TaskProgress?.onShelf(): Boolean = this != null &&
        (active != null || scope.gateway == TeammateGateway.Hermes && steps.any { it.status == PlanStatus.Pending })

    private fun applyPlan(read: PlanRead, live: Boolean, idle: Boolean = false) {
        if (read.revision < planRevision) return
        val previous = state.value.progress
        var card = read.card
        if (previous != null && card != null && previous.revision == card.revision) {
            if (previous.runId != null && card.runId != null && previous.runId != card.runId) return
            // A tool event at the same revision supplies only the checklist. An authoritative
            // projection can withdraw notes, including by explicitly returning empty text.
            card = card.copy(runId = card.runId ?: previous.runId,
                summary = if (read.fromTool) previous.summary else card.summary,
                notes = if (read.fromTool) previous.notes else card.notes,
                updatedMillis = card.updatedMillis ?: previous.updatedMillis)
        }
        planRevision = read.revision
        planVersion++
        card = history.attach(card)
        val hidden = card != null && local.progress == DismissedPlan(card.runId, card.revision)
        val until = when {
            hidden || card == null -> null
            card == previous -> state.value.completionUntil
            live && previous.onShelf() && previous?.runId == card.runId &&
                state.value.showProgress && card.completed -> now() +
                    if (scope.gateway == TeammateGateway.Hermes) 4000L else 3000L
            else -> null
        }
        mutable.value = state.value.copy(
            progress = card, showProgress = !hidden && (!idle && card.onShelf() || until != null && until > now()),
            completionUntil = until, progressError = false,
        )
    }

    @Synchronized
    internal fun expire() {
        val now = now()
        val end = state.value.completionUntil
        val expired = end != null && now >= end
        mutable.value = state.value.copy(
            waits = receipts.visible(local, now),
            showProgress = state.value.showProgress && !expired,
            completionUntil = if (expired) null else end,
        )
    }

    @Synchronized
    fun dismissWait(wait: TeammateWait): Boolean = dismissWaits(listOf(wait))

    @Synchronized
    fun dismissWaits(shown: List<TeammateWait>): Boolean {
        if (access()?.foreground != true || shown.isEmpty()) return false
        val visible = state.value.waits
        if (shown.any { it !in visible }) return false
        local = local.remember(shown.distinct())
        expire()
        onLocalChange(local)
        return true
    }

    @Synchronized
    fun hideProgress(card: TaskProgress): Boolean {
        if (access()?.foreground != true || state.value.progress != card || !state.value.showProgress) return false
        local = local.copy(progress = DismissedPlan(card.runId, card.revision))
        mutable.value = state.value.copy(showProgress = false, completionUntil = null)
        onLocalChange(local)
        return true
    }

    @Synchronized
    fun destination(wait: TeammateWait): TeammateTarget? {
        if (wait !in state.value.waits || wait.sinceMillis?.let { now() - it >= 86_400_000L } == true) return null
        return access()?.target(wait.profile)
    }

    private fun params(child: String? = null) = JSONObject()
        .put("profile", scope.profile).put("session_id", scope.runtimeId).apply {
            if (child != null) put("subagent_id", child)
        }

    private class Unavailable : Exception()
    private class Changed : Exception()

    /** Every method is chosen locally. Never pass an event-supplied method or parameters. */
    private suspend fun call(
        method: TeammateMethod, body: JSONObject, beforeDispatch: () -> Unit = {},
    ): JSONObject {
        currentCoroutineContext().ensureActive()
        if (!permits(method)) throw Changed()
        val result = try {
            withTimeoutOrNull(12_000L) {
                currentCoroutineContext().ensureActive()
                if (!permits(method)) throw Changed()
                beforeDispatch()
                api.rpc(method.wire, body)
            } ?: throw Changed()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            val reason = failure.message.orEmpty().take(512)
            if (reason.contains("-32601") || reason.contains("method not found", true) ||
                reason.contains("unknown method", true)) throw Unavailable()
            throw Changed()
        }
        currentCoroutineContext().ensureActive()
        if (!permits(method)) throw Changed()
        if (result.optJSONObject("error")?.opt("code")?.toString() == "-32601") throw Unavailable()
        if (result.has("error") && !result.isNull("error") || result.bool("ok") == false ||
            !result.matchesScope(scope) || result.isPrivate()) throw Changed()
        return result
    }

    @Synchronized
    private fun startRead(method: TeammateMethod): Boolean {
        if (!permits(method) || method in state.value.loading) return false
        if (method == TeammateMethod.Helpers && confirming != null) return false
        mutable.value = state.value.copy(loading = state.value.loading + method)
        return true
    }

    private fun markFailure(method: TeammateMethod, unsupported: Boolean) {
        if (method == TeammateMethod.Helpers) {
            book.unverify()
            publishHelpers()
        }
        mutable.value = state.value.copy(
            unavailable = if (unsupported) state.value.unavailable + method else state.value.unavailable,
            stale = state.value.stale + method,
            progressError = state.value.progressError || method == TeammateMethod.Progress,
        )
    }

    private suspend fun read(
        method: TeammateMethod, body: JSONObject, apply: (JSONObject) -> Boolean,
    ): Boolean {
        if (!startRead(method)) return false
        try {
            val result = call(method, body)
            return synchronized(this) {
                if (!permits(method) || !apply(result)) return@synchronized false
                mutable.value = state.value.copy(stale = state.value.stale - method)
                true
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            synchronized(this) {
                if (access() != null) markFailure(method, failure is Unavailable)
            }
            return false
        } finally {
            synchronized(this) { mutable.value = state.value.copy(loading = state.value.loading - method) }
        }
    }

    suspend fun refreshHelpers(): Boolean {
        val version = synchronized(this) { book.version }
        return read(TeammateMethod.Helpers, params()) { result ->
            if (book.version != version || confirming != null) return@read false
            val roster = HelperRoster.parse(result, scope) ?: throw Changed()
            book.reconcile(roster, now())
            publishHelpers()
            true
        }
    }

    suspend fun refreshWaits(): Boolean =
        read(TeammateMethod.Waits, JSONObject().put("profile", scope.profile)) { result ->
            receipts = teammateWaits(result, scope, now()) ?: throw Changed()
            expire()
            true
        }

    /** Only the open, verified child may receive a live transcript projection. */
    suspend fun refreshOutput(id: String): Boolean {
        val child = synchronized(this) {
            if (nav.value.selected != id) return false
            state.value.helpers.singleOrNull { it.id == id && it.verified && it.status.live } ?: return false
        }
        if (child.identity == null) return false
        return read(TeammateMethod.Output, params(id)) { result ->
            val latest = state.value.helpers.singleOrNull { it.id == id }
            if (nav.value.selected != id || latest == null || latest.identity != child.identity ||
                !latest.verified || !latest.status.live) return@read false
            if (result.has("subagent_id") && result.str("subagent_id") != id) throw Changed()
            if (result.bool("available") == false) {
                book.setOutput(id, "", false)
            } else {
                val raw = if (result.has("display_content")) result.displayText() else result.str("text").orEmpty()
                val text = if (raw.trimStart().startsWith("{") || raw.trimStart().startsWith("[{")) ""
                    else publicWords(raw, 16384)
                book.setOutput(id, text, result.bool("truncated") == true || raw.length > 16384)
            }
            publishHelpers()
            true
        }
    }

    /** Reread saved data. Never request plan generation, resume a chat or send a prompt. */
    suspend fun refreshProgress(): Boolean {
        if (!canRefreshProgress) return false
        val (version, window) = synchronized(this) { planVersion to historyVersion }
        if (scope.gateway == TeammateGateway.OpenClaw) {
            val body = JSONObject().put("sessionKey", scope.sessionId).put("agentId", scope.profile)
            return read(TeammateMethod.Progress, body) { result ->
                if (planVersion != version) return@read false
                if (!applyClaw(result)) throw Changed()
                mutable.value = state.value.copy(progressError = false)
                true
            }
        }
        synchronized(this) {
            if (state.value.readingProgress) return false
            mutable.value = state.value.copy(readingProgress = true, progressError = false)
        }
        var success = false
        try {
            currentCoroutineContext().ensureActive()
            if (!canRefreshProgress) return false
            val read = reload ?: return false
            val fresh = withTimeoutOrNull(12_000L) { read(scope) } ?: return false
            currentCoroutineContext().ensureActive()
            return synchronized(this) {
                if (!canRefreshProgress || version != planVersion || window != historyVersion ||
                    fresh.scope != scope) return@synchronized false
                val todo = fresh.value.optJSONObject("todo_state") ?: return@synchronized false
                val plan = readPlan(todo, scope, fresh.todoRun) ?: return@synchronized false
                if (plan.revision < planRevision || !snapshot(fresh)) return@synchronized false
                success = true
                true
            }
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            return false
        } finally {
            synchronized(this) {
                mutable.value = state.value.copy(
                    readingProgress = false,
                    progressError = !success && version == planVersion && window == historyVersion &&
                        access()?.foreground == true,
                )
            }
        }
    }

    /** A Find match or pin can open only a member already loaded in this exact chat. */
    @Synchronized
    fun openUpdate(owner: TeammateScope, rowKey: String): Boolean {
        if (owner != scope || nav.value.page != null || rowKey.startsWith("projection:") ||
            state.value.groupFor(rowKey) == null) return false
        return open(TeamPage.Updates(rowKey))
    }

    /** An existing request in a pinned chat or Find result. Never route by helper id or title. */
    @Synchronized
    fun openHelpers(owner: TeammateScope, requestKey: String): Boolean {
        if (owner != scope || nav.value.page != null || !requestKey.startsWith("row:") ||
            state.value.helpersFor(requestKey).isEmpty()) return false
        return open(TeamPage.Helpers(requestKey))
    }

    @Synchronized
    internal fun showLatestProgress() {
        val plan = state.value.progress ?: return
        if (access()?.foreground != true || nav.value.page !is TeamPage.Progress) return
        nav.value = nav.value.move(nav.value.pages.dropLast(1) + TeamPage.Progress(plan.runId))
    }

    @Synchronized
    internal fun open(page: TeamPage): Boolean {
        if (access()?.foreground != true || nav.value.review != null || confirming != null ||
            nav.value.page == page) return false
        if (page is TeamPage.Progress && (state.value.progress == null || page.runId != state.value.progress?.runId)) return false
        if (page is TeamPage.Child && state.value.helpers.none { it.id == page.id }) return false
        if (page is TeamPage.Updates && state.value.groupFor(page.member) == null) return false
        nav.value = nav.value.move(nav.value.pages + page)
        return true
    }

    @Synchronized
    internal fun back(all: Boolean = false) {
        val here = nav.value
        nav.value = if (!all && here.review != null) here.reviewing(null)
            else here.move(if (all) emptyList() else here.pages.dropLast(1))
    }

    @Synchronized
    internal fun draft(id: String, value: String) {
        if (access()?.foreground != true || nav.value.selected != id || nav.value.review != null ||
            value.length > GUIDANCE_LIMIT || state.value.busyChild == id) return
        nav.value = nav.value.writing(id, value)
        if (id !in state.value.blockedChildren) mutable.value = state.value.copy(feedback = state.value.feedback - id)
    }

    internal fun eligible(child: HelperRun, action: HelperAction): Boolean {
        val method = if (action == HelperAction.Steer) TeammateMethod.Steer else TeammateMethod.Interrupt
        return child.verified && child.status.live && !child.refused && child.identity?.id == child.id &&
            (action == HelperAction.Stop || child.acceptsGuidance) && child.id !in state.value.blockedChildren &&
            permits(TeammateMethod.Helpers) && permits(method)
    }

    @Synchronized
    internal fun review(id: String, action: HelperAction): Boolean {
        if (nav.value.selected != id || nav.value.review != null || confirming != null) return false
        val child = state.value.helpers.singleOrNull { it.id == id } ?: return false
        val identity = child.identity ?: return false
        if (!eligible(child, action)) return false
        val draft = nav.value.drafts[id].orEmpty()
        val text = if (action == HelperAction.Steer) safeGuidance(draft) ?: return false else null
        val number = child.number ?: return false
        nav.value = nav.value.reviewing(HelperReview(identity, number, action, child.assignment, draft, text))
        return true
    }

    private fun validReview(review: HelperReview): Boolean {
        val id = review.identity.id
        val child = state.value.helpers.singleOrNull { it.id == id } ?: return false
        return nav.value.selected == id && child.identity == review.identity && child.number == review.number &&
            child.assignment == review.assignment &&
            nav.value.drafts[id].orEmpty() == review.draft && eligible(child, review.action)
    }

    @Synchronized
    internal fun cancelReview(review: HelperReview) {
        if (nav.value.review === review) nav.value = nav.value.reviewing(null)
    }

    private fun stopResult(status: HelperStatus?) = when (status) {
        HelperStatus.Stopped -> "Helper stopped."
        HelperStatus.Queued, HelperStatus.Running -> "Stop requested. Waiting for the helper to finish."
        HelperStatus.Inactive, HelperStatus.Unknown, null -> "Stop requested. This helper is no longer in the active list."
        else -> "The helper finished with status “${status.label}”."
    }

    private fun feedback(id: String, text: String, block: Boolean = false) {
        mutable.value = state.value.copy(
            feedback = state.value.feedback + (id to text),
            blockedChildren = if (block) state.value.blockedChildren + id else state.value.blockedChildren,
        )
    }

    /** The exact reviewed object can be consumed once, only from its still-open detail. */
    internal suspend fun confirm(review: HelperReview): Boolean {
        val id = review.identity.id
        val steer = review.action == HelperAction.Steer
        val method = if (steer) TeammateMethod.Steer else TeammateMethod.Interrupt
        val version = synchronized(this) {
            if (confirming != null || nav.value.review !== review) return false
            nav.value = nav.value.reviewing(null)
            if (!validReview(review)) {
                feedback(id, "The helper or connection changed. Review the current activity.")
                return false
            }
            confirming = review
            mutable.value = state.value.copy(busyChild = id, feedback = state.value.feedback - id)
            book.version
        }
        var issued = false
        var settled = false
        try {
            // Always re-read the owned roster after review, even for a very recent event.
            val result = call(TeammateMethod.Helpers, params())
            val roster = HelperRoster.parse(result, scope) ?: throw Changed()
            currentCoroutineContext().ensureActive()
            synchronized(this) {
                if (confirming !== review || version != book.version || !validReview(review)) throw Changed()
                book.reconcile(roster, now())
                publishHelpers()
                if (!validReview(review)) throw Changed()
            }
            val body = params(id)
            if (steer) body.put("text", review.text ?: throw Changed())
            val reply = call(method, body) {
                synchronized(this) {
                    if (confirming !== review || !validReview(review)) throw Changed()
                    issued = true
                }
            }
            if (reply.has("subagent_id") && reply.str("subagent_id") != id ||
                steer && reply.has("text") && reply.str("text") != review.text) throw Changed()
            val accepted = if (steer) {
                when (reply.str("status")) {
                    "queued" -> true
                    "rejected" -> false
                    else -> throw Changed()
                }
            } else reply.bool("found") ?: throw Changed()
            synchronized(this) {
                if (confirming !== review || access() == null) return false
                settled = true
                if (accepted && steer && nav.value.drafts[id] == review.draft) {
                    nav.value = nav.value.writing(id, "")
                }
                when {
                    accepted && steer -> feedback(id, "Guidance queued for the next checkpoint.")
                    accepted -> {
                        val status = book.find(id)?.status
                        if (status?.live == true) pendingStops.add(id)
                        feedback(id, stopResult(status), block = true)
                    }
                    steer -> feedback(id, "Guidance wasn’t accepted. Your draft is still here.")
                    else -> {
                        book.inactive(id, now())
                        publishHelpers()
                        feedback(id, "The helper is no longer active.", block = true)
                    }
                }
            }
            return accepted
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (failure: Exception) {
            synchronized(this) {
                if (access() != null && failure is Unavailable) {
                    markFailure(if (issued) method else TeammateMethod.Helpers, true)
                }
            }
            return false
        } finally {
            synchronized(this) {
                if (!closed && confirming === review) {
                    confirming = null
                    mutable.value = state.value.copy(busyChild = null)
                    if (!settled && issued) {
                        feedback(id, "Outcome unknown. Check this helper before doing anything else. Nothing will be resent.",
                            block = true)
                    } else if (!settled) {
                        feedback(id, "Couldn’t verify this helper. Nothing was sent. Refresh and review it again.")
                    }
                }
            }
        }
    }
}
