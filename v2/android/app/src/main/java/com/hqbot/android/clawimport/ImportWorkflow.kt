package com.hqbot.android.clawimport

import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.json.JSONObject

internal sealed interface ReviewedImport {
    val method: String
    fun current(): Boolean
    fun consume(): JSONObject
}

internal interface ImportDelivery {
    suspend fun submitImport(change: ReviewedImport): JSONObject
}

private class ImportRequest(
    override val method: String,
    params: JSONObject,
    private val valid: () -> Boolean,
) : ReviewedImport {
    private val unused = java.util.concurrent.atomic.AtomicBoolean(true)
    private val body = params.toString()
    override fun current() = method in importMutations && valid()
    override fun consume(): JSONObject {
        requireImport(unused.compareAndSet(true, false) && current(), Problem.Access)
        return JSONObject(body)
    }
}

internal enum class Loading(val label: String) {
    Agents("Checking available agents…"),
    Plan("Looking for memory on the gateway…"),
    Preview("Checking past sessions…"),
    Confirm("Rechecking the destination and selection…"),
    Result("Checking the destination…"),
    Search("Searching this agent’s memory…"),
}

internal data class ImportState(
    val agents: List<Agent>? = null,
    val agent: Agent? = null,
    val plan: Plan? = null,
    val overwrite: Boolean = false,
    val provider: Provider? = null,
    val chosen: Set<String> = emptySet(),
    val sessions: Boolean = false,
    val dates: Dates = Dates(),
    val preview: SessionPreview? = null,
    val review: Review? = null,
    val run: ImportRun? = null,
    val stopping: Boolean = false,
    val checked: String? = null,
    val present: Set<String> = emptySet(),
    val matches: MemoryMatches? = null,
    val loading: Loading? = null,
    val problem: Problem? = null,
) {
    val idle: Boolean get() = loading == null && review == null
    val editing: Boolean get() = idle && run == null
}

/**
 * A single composition owns this session. UI events run on the main dispatcher and the lock
 * covers every suspension, including the gap between the last read and the first write.
 * Only confirm() can start a mutation. No lifecycle callback or recovery action calls it.
 */
internal class ImportWorkflow(
    private val api: HqApi,
    private val can: (String) -> Boolean,
    private val current: () -> Boolean,
) {
    val owner = ImportOwner(api)
    private val admitted = importScopes.keys.filterTo(mutableSetOf(), can)
    private val mutable = MutableStateFlow(ImportState())
    val state = mutable.asStateFlow()
    private var view: ImportState
        get() = mutable.value
        set(next) { mutable.value = next }
    private val lock = Mutex()
    private var attached = true
    private var foreground = true
    private var epoch = 0
    private var approvalEpoch = 0
    private var inFlight = false

    fun active(): Boolean = attached && current() && owner.matches(api)
    fun allowed(method: String): Boolean = method in admitted && active() && can(method) &&
        (method !in importMutations || !api.readOnly)
    fun available(): Boolean = allowed(PLAN) || allowed(PREVIEW)
    fun canOpenMemory(): Boolean = view.idle && view.agent?.id == owner.profile && view.run?.review?.agent == view.agent &&
        available() && allowed(SEARCH)

    fun foreground(active: Boolean) {
        foreground = active
        if (!active) invalidateApproval()
    }

    fun invalidateApproval() {
        epoch++
        view = view.copy(review = null)
        stop()
    }

    fun close() {
        attached = false
        epoch++
        view = ImportState()
    }

    private fun checkAccess(method: String, agent: Agent?) {
        requireImport(available() && allowed(method), Problem.Access)
        if (agent != null) requireImport(agent == view.agent && agent.id in owner.roster, Problem.Target)
        if (method in importMutations) {
            requireImport(foreground && approvalEpoch == epoch && (AGENTS !in admitted || allowed(AGENTS)),
                Problem.Access)
            requireImport(when (method) {
                IMPORT -> allowed(PLAN)
                BACKFILL -> allowed(PREVIEW)
                else -> true
            }, Problem.Access)
        }
    }

    private suspend fun <T> call(
        method: String,
        agent: Agent?,
        params: JSONObject,
        parse: (JSONObject) -> T,
    ): T {
        val write = method in importMutations
        requireImport(if (method == AGENTS) agent == null && params.length() == 0
            else agent != null && params.opt("agentId") == agent.id, Problem.Target)
        val timeout = when (method) {
            IMPORT -> 120_000L
            BACKFILL -> 60_000L
            PREVIEW, ROLLBACK -> 45_000L
            else -> 30_000L
        }
        val reply = withTimeout(timeout) {
            currentCoroutineContext().ensureActive()
            checkAccess(method, agent)
            if (write) {
                requireImport(view.run?.review?.method == method && !view.stopping, Problem.Access)
                inFlight = true
            }
            if (write && api is ImportDelivery) {
                val expected = view.run?.review
                api.submitImport(ImportRequest(method, params) {
                    expected != null && view.run?.review === expected && inFlight && !view.stopping &&
                        runCatching { checkAccess(method, agent) }.isSuccess
                })
            } else api.rpc(method, params)
        }
        currentCoroutineContext().ensureActive()
        requireImport(allowed(method) && available(), Problem.Access)
        val value = withContext(Dispatchers.Default) {
            reply.checkReply()
            if (agent != null) reply.checkTarget(owner, agent.id)
            parse(reply)
        }
        currentCoroutineContext().ensureActive()
        requireImport(allowed(method) && available() && (agent == null || view.agent == agent), Problem.Access)
        inFlight = false
        return value
    }

    private fun failed(reason: Problem) {
        if (!attached) return
        val run = view.run
        view = when {
            !active() || !available() -> ImportState(problem = Problem.Access)
            run != null && reason == Problem.Roster -> view.copy(
                agent = null, agents = null, checked = null, matches = null, present = emptySet(),
                run = if (run.status == RunStatus.Sending) run.copy(status = RunStatus.Stopped,
                    message = "The destination changed. No further batches were sent.") else run,
                problem = reason,
            )
            run?.status == RunStatus.Sending -> view.copy(
                run = run.copy(status = if (inFlight) RunStatus.Unknown else RunStatus.Stopped,
                    message = if (inFlight) "OpenClaw didn’t confirm the result. Check the destination before starting another import."
                        else "Stopped before the next request. Check the destination before continuing."),
                problem = reason,
            )
            run != null -> view.copy(problem = reason)
            reason == Problem.Roster -> ImportState(problem = reason)
            view.loading == Loading.Confirm && reason in setOf(Problem.Changed, Problem.Target, Problem.Access) ->
                view.copy(plan = null, provider = null, chosen = emptySet(), overwrite = false,
                    preview = null, problem = reason)
            else -> view.copy(problem = reason)
        }
    }

    private suspend fun task(loading: Loading, review: Review? = null, body: suspend () -> Unit) {
        if (!lock.tryLock()) return
        try {
            if (!attached || view.loading != null || view.review !== review) return
            view = view.copy(loading = loading, problem = null, review = null)
            requireImport(available(), Problem.Access)
            body()
        } catch (_: TimeoutCancellationException) {
            failed(Problem.Timeout)
            currentCoroutineContext().ensureActive()
        } catch (cancelled: CancellationException) {
            failed(Problem.Connection)
            throw cancelled
        } catch (failure: ImportFailure) {
            failed(failure.reason)
        } catch (_: Exception) {
            failed(Problem.Connection)
        } finally {
            inFlight = false
            if (attached) view = view.copy(loading = null, stopping = false)
            lock.unlock()
        }
    }

    private suspend fun roster(): List<Agent> = if (AGENTS in admitted) {
        call(AGENTS, null, JSONObject()) { agentChoices(owner, it) }
    } else agentChoices(owner, null)

    private suspend fun checkDestination(review: Review) {
        checkAccess(review.method, review.agent)
        requireImport(roster().singleOrNull { it.id == review.agent.id } == review.agent, Problem.Roster)
        checkAccess(review.method, review.agent)
    }

    suspend fun loadAgents() {
        if (!view.editing) return
        task(Loading.Agents) {
            view = ImportState(loading = Loading.Agents)
            val choices = roster()
            view = view.copy(agents = choices)
        }
    }

    private suspend fun readPlan(agent: Agent, overwrite: Boolean) =
        call(PLAN, agent, planParams(agent.id, overwrite)) { parsePlan(it, overwrite) }

    private suspend fun readPreview(agent: Agent, dates: Dates) =
        call(PREVIEW, agent, dates.params(agent.id)) { parsePreview(it, dates) }

    suspend fun chooseAgent(agent: Agent) {
        if (!view.editing || view.agents?.contains(agent) != true) return
        task(Loading.Plan) {
            view = ImportState(agents = view.agents, agent = agent, loading = Loading.Plan)
            if (allowed(PLAN)) {
                val plan = readPlan(agent, false)
                view = view.copy(plan = plan)
            }
        }
    }

    suspend fun refreshPlan(overwrite: Boolean = view.overwrite) {
        val agent = view.agent ?: return
        if (!view.editing || view.sessions || !allowed(PLAN)) return
        val selected = view.provider?.id
        val replace = overwrite && selected != null && allowed(IMPORT)
        task(Loading.Plan) {
            view = view.copy(plan = null, provider = null, chosen = emptySet(), overwrite = false)
            val plan = readPlan(agent, replace)
            val source = selected?.let { id -> plan.providers.singleOrNull { it.id == id } }
            requireImport(!replace || source != null, Problem.Changed)
            view = view.copy(plan = plan, overwrite = replace)
            if (source != null) select(source)
        }
    }

    private fun select(provider: Provider) {
        val ids = if (provider.available) provider.eligibleIds(view.overwrite).take(MAX_FILES).toSet() else emptySet()
        view = view.copy(provider = provider, chosen = ids, sessions = false, preview = null,
            dates = Dates(), problem = null)
    }

    fun chooseProvider(provider: Provider) {
        if (view.editing && allowed(PLAN) && (!view.overwrite || view.provider === provider) &&
            view.plan?.providers?.any { it === provider } == true)
            select(provider)
    }

    fun chooseSessions() {
        if (!view.editing || view.agent == null || !allowed(PREVIEW) && !allowed(ROLLBACK)) return
        view = view.copy(provider = null, chosen = emptySet(), sessions = true, preview = null, problem = null)
    }

    suspend fun changeSource() {
        if (!view.editing) return
        val reset = view.overwrite
        view = view.copy(provider = null, chosen = emptySet(), sessions = false, dates = Dates(),
            preview = null, problem = null, overwrite = false, plan = if (reset) null else view.plan)
        if (reset && allowed(PLAN)) refreshPlan(false)
    }

    fun toggle(provider: Provider, item: ImportFile? = null, collectionId: String? = null) {
        if (!view.editing || !allowed(PLAN) || provider !== view.provider || !provider.available) return
        val files = when {
            item != null -> listOfNotNull(provider.files.firstOrNull { it === item })
            collectionId != null -> provider.collections[collectionId].orEmpty()
            else -> provider.files
        }
        val ids = files.filter { it.eligible(view.overwrite) }.mapNotNull { it.id }.toSet()
        if (ids.isEmpty()) return
        val chosen = if (view.chosen.containsAll(ids)) view.chosen - ids else view.chosen + ids
        if (chosen.size > MAX_FILES) view = view.copy(problem = Problem.Selection)
        else view = view.copy(chosen = chosen, problem = null)
    }

    fun clearFiles() {
        if (view.editing) view = view.copy(chosen = emptySet(), problem = null)
    }

    fun dates(dates: Dates) {
        if (!view.editing || !view.sessions || dates == view.dates) return
        view = view.copy(dates = dates, preview = null, problem = if (dates.valid) null else Problem.Dates)
    }

    suspend fun preview() {
        val agent = view.agent ?: return
        if (!view.editing || !view.sessions || !allowed(PREVIEW)) return
        task(Loading.Preview) {
            view = view.copy(preview = null)
            val preview = readPreview(agent, view.dates)
            view = view.copy(preview = preview)
        }
    }

    fun reviewFiles() {
        val agent = view.agent ?: return
        val plan = view.plan ?: return
        val provider = view.provider ?: return
        if (!view.editing || !foreground || !allowed(PLAN) || !allowed(IMPORT) || view.sessions ||
            !provider.available || provider !in plan.providers || plan.overwrite != view.overwrite) return
        val selected = provider.files.filter { it.eligible(plan.overwrite) && it.id != null && it.id in view.chosen }
        if (selected.size !in 1..MAX_FILES || selected.size != view.chosen.size) {
            view = view.copy(problem = Problem.Selection)
            return
        }
        val targets = selected.mapNotNull { it.destinationKey(plan.workspace) }
        if (targets.distinct().size != targets.size) {
            view = view.copy(problem = Problem.Target)
            return
        }
        view = view.copy(review = Review.Files(agent, plan, provider, selected), problem = null)
    }

    fun reviewSessions() {
        val agent = view.agent ?: return
        val preview = view.preview ?: return
        if (!view.editing || !foreground || !view.sessions || !allowed(PREVIEW) || !allowed(BACKFILL) ||
            !view.dates.valid || (preview.candidates ?: 0) <= 0) return
        view = view.copy(review = Review.Sessions(agent, view.dates, preview), problem = null)
    }

    private fun canUndo(run: ImportRun?): Boolean = view.sessions && (run == null ||
        run.review is Review.Sessions && run.status != RunStatus.Sending && run.status != RunStatus.Unknown)

    fun reviewRollback() {
        val agent = view.agent ?: return
        if (view.idle && foreground && canUndo(view.run) && available() && allowed(ROLLBACK))
            view = view.copy(review = Review.Undo(agent), problem = null)
    }

    fun dismiss(review: Review) {
        if (view.review === review) view = view.copy(review = null)
    }

    fun stop() {
        if (view.run?.status == RunStatus.Sending && view.run?.review is Review.Sessions)
            view = view.copy(stopping = true)
    }

    suspend fun confirm(review: Review) {
        if (view.review !== review || view.run != null && (review !is Review.Undo || !canUndo(view.run))) return
        task(Loading.Confirm, review) {
            approvalEpoch = epoch
            checkDestination(review)
            when (review) {
                is Review.Files -> requireImport(review.matches(readPlan(review.agent, review.plan.overwrite)),
                    Problem.Changed)
                is Review.Sessions -> requireImport(readPreview(review.agent, review.dates) == review.preview,
                    Problem.Changed)
                is Review.Undo -> Unit
            }
            checkAccess(review.method, review.agent)
            view = view.copy(run = ImportRun(review), plan = null, provider = null,
                chosen = emptySet(), preview = null, checked = null, matches = null, present = emptySet())
            when (review) {
                is Review.Files -> {
                    val report = call(IMPORT, review.agent, review.params()) { parseReport(it, review) }
                    val status = if (report.complete(review.ids.size)) RunStatus.Complete else RunStatus.Issues
                    view = view.copy(run = ImportRun(review, status, report = report))
                }
                is Review.Sessions -> applyBatches(review)
                is Review.Undo -> {
                    val removal = call(ROLLBACK, review.agent, agentParams(review.agent.id), ::parseRemoval)
                    view = view.copy(run = ImportRun(review, RunStatus.Complete, removal = removal))
                }
            }
        }
    }

    private suspend fun applyBatches(review: Review.Sessions) {
        var run = ImportRun(review)
        while (run.status == RunStatus.Sending) {
            // A long backfill can outlive an entry in the gateway roster. Keep the last
            // acknowledged counts if it disappears, even when the host roster is cached.
            if (!view.stopping && run.progress.batches > 0 && AGENTS in admitted) checkDestination(review)
            if (view.stopping) {
                view = view.copy(run = run.copy(status = RunStatus.Stopped,
                    message = "Stopped before the next batch. Staged entries are still in place."))
                return
            }
            run = call(BACKFILL, review.agent, review.dates.params(review.agent.id)) { run.batch(it, review.dates) }
            view = view.copy(run = run)
            if (run.status == RunStatus.Sending) yield()
        }
    }

    // Keep the receipt in place while checking. A new plan, a search hit and file
    // presence are observations, never proof that a particular write succeeded.
    suspend fun recheck() {
        val run = view.run ?: return
        if (!view.idle || view.agent != run.review.agent || run.status == RunStatus.Sending) return
        task(Loading.Result) {
            view = view.copy(checked = null)
            val review = run.review
            val note = if (review is Review.Files) {
                val plan = readPlan(review.agent, review.plan.overwrite)
                val source = plan.providers.singleOrNull { it.id == review.provider.id }
                requireImport(plan.workspace == review.plan.workspace && source != null &&
                    source.target == review.provider.target && source.source == review.provider.source, Problem.Target)
                val lookup = requireNotNull(source).files.associateBy { it.id }
                val statuses = review.files.map { item ->
                    val latest = lookup[item.id]
                    requireImport(latest == null || latest.target == item.target, Problem.Target)
                    latest?.status?.label ?: "No longer listed"
                }
                "Current plan · " + statuses.groupingBy { it }.eachCount().entries
                    .joinToString(" · ") { "${it.value} ${it.key.lowercase()}" }
            } else {
                val range = (review as? Review.Sessions)?.dates ?: Dates()
                val preview = readPreview(review.agent, range)
                requireImport(preview.candidates != null)
                "Current preview · ${preview.summary}" +
                    if (preview.truncated) " · First batch only" else ""
            }
            view = view.copy(checked = note)
        }
    }

    suspend fun verifyFile(file: ImportFile) {
        val review = view.run?.review as? Review.Files ?: return
        if (!view.idle || view.agent != review.agent || !allowed(READ_FILE) || review.files.none { it === file }) return
        val path = memoryPath(file.target, review.plan.workspace) ?: return
        task(Loading.Result) {
            view = view.copy(present = view.present - path)
            val params = agentParams(review.agent.id).put("path", path)
            call(READ_FILE, review.agent, params) { checkFile(it, path) }
            view = view.copy(present = view.present + path)
        }
    }

    fun clearSearch() {
        if (view.idle) view = view.copy(matches = null, problem = null)
    }

    suspend fun search(query: String) {
        val agent = view.run?.review?.agent ?: return
        if (!view.idle || view.agent != agent || !allowed(SEARCH)) return
        task(Loading.Search) {
            view = view.copy(matches = null)
            suspend fun find(modern: Boolean) =
                call(SEARCH, agent, searchParams(agent.id, query, modern), ::parseMatches)
            val result = try {
                find(true)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                // Only a rejected search schema is eligible for the older, read-only query.
                if (error.message !in setOf("INVALID_REQUEST", "INVALID_PARAMS",
                        "OpenClaw couldn’t accept this request.")) throw error
                find(false)
            }
            view = view.copy(matches = result)
        }
    }

    suspend fun startOver() {
        val run = view.run ?: return
        if (!view.idle || run.status == RunStatus.Sending || run.status == RunStatus.Unknown) return
        view = ImportState()
        loadAgents()
    }
}
