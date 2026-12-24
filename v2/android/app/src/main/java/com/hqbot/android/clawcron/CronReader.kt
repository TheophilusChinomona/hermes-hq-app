package com.hqbot.android.clawcron

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

internal class CronDirectory(
    val jobs: List<CronJob>,
    val rosterVerified: Boolean,
    val skipped: Boolean,
) {
    fun find(id: String) = jobs.singleOrNull { it.id == id }
    fun replacing(job: CronJob) = CronDirectory(
        jobs.map { if (it.id == job.id) job else it }, rosterVerified, skipped,
    )
}

private class Roster(val defaultId: String?, val verified: Boolean)

internal class RunBatch(val entries: List<CronRun>, val inventory: CronDirectory?, val job: CronJob?)

internal class CronReader(private val link: CronLink, private val attached: () -> Boolean = { true }) {
    private val owner = link.owner
    private val profile = owner.profile

    private suspend fun checkAccess(read: CronRead) {
        currentCoroutineContext().ensureActive()
        verifyCron(attached() && link.current() && owner.available && owner.allows(read), ACCESS_CHANGED)
    }

    private suspend fun call(read: CronRead, params: JSONObject = JSONObject()): JSONObject {
        checkAccess(read)
        val response = withTimeout(25_000L) { link.read(read, params) }
        checkAccess(read)
        verifyCron(response.flag("ok") != false && !response.hasValue("error"))
        return response
    }

    private suspend fun roster(required: Boolean): Roster {
        if (!owner.allows(CronRead.Agents)) {
            verifyCron(!required, ACCESS_CHANGED)
            return Roster(null, false)
        }
        val record = try {
            call(CronRead.Agents)
        } catch (_: TimeoutCancellationException) {
            currentCoroutineContext().ensureActive()
            null
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            checkAccess(CronRead.Agents)
            null
        }
        val agents = record?.optJSONArray("agents")
        if (agents == null || agents.length() > 10_000) {
            verifyCron(!required, "Couldn’t verify the agent list. Refresh before making changes.")
            return Roster(null, false)
        }
        val ids = (0 until agents.length()).mapNotNull { agentKey(agents.optJSONObject(it).raw("id")) }
        val valid = ids.count { it == profile } == 1
        verifyCron(!required || valid, ACCESS_CHANGED)
        val defaultId = agentKey(record.raw("defaultId"))?.takeIf { id -> ids.count { it == id } == 1 }
        return Roster(defaultId, valid)
    }

    suspend fun verifyAgent() {
        roster(required = true)
    }

    suspend fun directory(): CronDirectory = list(roster(required = false))

    private suspend fun list(roster: Roster): CronDirectory {
        val owned = linkedMapOf<String, CronJob>()
        val seen = mutableMapOf<String, String?>()
        var offset = 0L
        var skipped = false
        repeat(100) {
            val params = JSONObject().put("includeDisabled", true).put("limit", 200)
            if (offset > 0) params.put("offset", offset)
            val page = call(CronRead.Jobs, params)
            val rows = page.arrayOfRows("jobs", "items", limit = 1000)
            val previous = seen.size
            withContext(Dispatchers.Default) {
                for (i in 0 until rows.length()) {
                    currentCoroutineContext().ensureActive()
                    val raw = rows.optJSONObject(i)
                    if (raw == null) {
                        skipped = true
                        continue
                    }
                    val id = raw.jobId()
                    val agent = raw.jobOwner(roster.defaultId)
                    if (id != null) {
                        if (id in seen) {
                            if (seen[id] != agent) {
                                owned.remove(id)
                                skipped = true
                            }
                            continue
                        }
                        seen[id] = agent
                    }
                    if (agent == null) skipped = true
                    if (agent != profile) continue
                    if (id == null && (raw.hasValue("id") || raw.hasValue("jobId") ||
                            raw.words("name", "displayName", limit = 2048) == null)) {
                        skipped = true
                        continue
                    }
                    val job = readJob(raw, profile)
                    val key = id ?: "\u0000${job.stamp}"
                    owned[key] = job
                }
            }
            checkAccess(CronRead.Jobs)
            val more = page.flag("hasMore")
            val next = page.number("nextOffset")
            val total = page.number("total")
            verifyCron(!(page.hasValue("hasMore") && more == null || page.hasValue("nextOffset") && next == null ||
                page.hasValue("total") && total == null), PAGE_CHANGED)
            val end = offset + rows.length()
            if (total != null) {
                verifyCron(end <= total && (more == null || more == (end < total)), PAGE_CHANGED)
            }
            val candidate = next ?: end
            val continues = more ?: total?.let { end < it } ?: (next != null)
            if (!continues) return CronDirectory(owned.values.toList(), roster.verified, skipped)
            verifyCron(candidate == end && candidate > offset && seen.size > previous, PAGE_CHANGED)
            offset = candidate
        }
        throw CronProblem(PAGE_CHANGED)
    }

    /** Absence of cron.get uses a fresh paginated inventory. A denied or malformed get never falls back. */
    suspend fun job(id: String, writing: Boolean = false): CronJob {
        verifyCron(safeId(id) != null, JOB_GONE)
        val roster = roster(required = writing && owner.allows(CronRead.Agents))
        if (!owner.allows(CronRead.Job)) return list(roster).find(id) ?: throw CronProblem(JOB_GONE)
        val envelope = call(CronRead.Job, JSONObject().put("id", id))
        val job = if (envelope.has("job")) {
            if (envelope.hasValue("id") || envelope.hasValue("jobId")) verifyCron(envelope.jobId() == id, JOB_GONE)
            verifyCron(envelope.jobOwner(profile) == profile, JOB_GONE)
            envelope.optJSONObject("job") ?: throw CronProblem(JOB_GONE)
        } else envelope
        verifyCron(job.jobId() == id && job.jobOwner(roster.defaultId) == profile, JOB_GONE)
        return readJob(job, profile)
    }

    suspend fun scheduler(): Scheduler {
        val raw = call(CronRead.Status)
        val info = Scheduler(raw.flag("enabled"), raw.flag("triggersEnabled"), raw.number("jobs"), raw.time("nextWakeAtMs"))
        verifyCron(info.enabled != null || info.triggers != null || info.jobs != null || info.wake != null)
        return info
    }

    suspend fun runs(selected: CronJob?): RunBatch {
        val params = JSONObject()
        if (selected == null) {
            params.put("scope", "all").put("limit", 100)
        } else {
            verifyCron(selected.owner == profile, JOB_GONE)
            val id = selected.id ?: throw CronProblem(JOB_GONE)
            job(id)
            params.put("scope", "job").put("id", id).put("limit", 200)
        }
        val reply = call(CronRead.Runs, params)
        // Bind even ownerless rows to the inventory *after* the response. A job can move mid-read.
        val inventory = if (selected == null) directory() else null
        val fresh = selected?.id?.let { job(it) }
        val jobs = inventory?.jobs ?: listOf(checkNotNull(fresh))
        val result = withContext(Dispatchers.Default) { readRuns(reply, profile, jobs, selected?.id) }
        checkAccess(CronRead.Runs)
        return RunBatch(result, inventory, fresh)
    }

    suspend fun transcript(run: CronRun, prior: Transcript?): Transcript {
        verifyCron(run.canInspect && (prior == null || prior.cursor != null))
        job(run.jobId)
        val params = JSONObject().put("id", run.jobId).put("limit", 100)
        when {
            run.runId != null -> params.put("runId", run.runId)
            run.runAt != null -> params.put("runAtMs", run.runAt)
            else -> throw CronProblem(INVALID_REPLY)
        }
        if (prior != null) params.put("cursor", prior.cursor)
        val page = call(CronRead.History, params)
        job(run.jobId)
        return readTranscript(page, profile, run, prior)
    }

    suspend fun scratch(selected: CronJob): Scratch {
        verifyCron(selected.owner == profile, JOB_GONE)
        val id = selected.id ?: throw CronProblem(JOB_GONE)
        val result = call(CronRead.Scratch, JSONObject().put("id", id))
        verifyCron(result.belongsTo(profile, id) && (!result.hasValue("id") || result.raw("id") == id), JOB_GONE)
        verifyCron(selected.sameConfig(job(id)), JOB_CHANGED)
        val record = when {
            !result.has("scratch") -> result
            result.isNull("scratch") -> null
            else -> result.optJSONObject("scratch") ?: throw CronProblem(INVALID_REPLY)
        }
        if (record != null) verifyCron(record.belongsTo(profile, id) && record.raw("content") != null)
        val content = record.raw("content").orEmpty()
        val current = result.number("currentRevision")
        val nested = record.number("revision")
        verifyCron(!result.hasValue("currentRevision") || current != null)
        verifyCron(!record.hasValue("revision") || nested != null)
        verifyCron(current == null || nested == null || current == nested, NOTES_CHANGED)
        val byteLimit = result.number("maxBytes")
        verifyCron(!result.hasValue("maxBytes") || byteLimit != null && byteLimit > 0)
        val max = minOf(MAX_NOTES.toLong(), byteLimit ?: MAX_NOTES.toLong()).toInt()
        val safe = shareable(content, MAX_NOTES) && content != PROTECTED && content.toByteArray().size <= max
        return Scratch(if (safe) content else PROTECTED, current ?: nested, max, safe)
    }

    suspend fun models(): List<String> {
        val rows = call(CronRead.Models).arrayOfRows("models", limit = 10_000)
        return (0 until rows.length()).mapNotNull { i ->
            val row = rows.optJSONObject(i) ?: return@mapNotNull null
            val id = row.raw("id") ?: row.raw("name") ?: return@mapNotNull null
            val provider = row.raw("provider")
            val ref = if (provider.isNullOrEmpty() || provider == "openclaw" || '/' in id) id else "$provider/$id"
            ref.takeIf { it.isNotBlank() && validModel(it) }
        }.distinct().sorted()
    }
}
