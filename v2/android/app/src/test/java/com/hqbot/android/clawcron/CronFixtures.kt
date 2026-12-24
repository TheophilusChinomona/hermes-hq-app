package com.hqbot.android.clawcron

import java.time.Instant
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

internal val FIXED_NOW = Instant.parse("2030-03-04T08:00:00Z").toEpochMilli()

internal fun JSONObject.fields() = keys().asSequence().toSet()
internal fun JSONObject.cloneJson() = JSONObject(toString())
internal fun sampleJob(id: String = "proof", agent: String = "ivy"): JSONObject = JSONObject()
    .put("id", id).put("agentId", agent).put("name", "Paper proof").put("enabled", true)
    .put("configRevision", "12").put("description", "Fictional notebook")
    .put("sessionTarget", "isolated").put("wakeMode", "now")
    .put("schedule", JSONObject().put("kind", "cron").put("expr", "0 9 * * 1-5").put("tz", "UTC").put("staggerMs", 0))
    .put("payload", JSONObject().put("kind", "agentTurn").put("message", "Summarize the sample notebook.")
        .put("model", "sample/iris").put("thinking", "low").put("timeoutSeconds", 90))
    .put("delivery", JSONObject().put("mode", "none")).put("state", JSONObject().put("lastRunAtMs", FIXED_NOW - 1_000L))

internal fun blocked(block: () -> Unit) {
    try {
        block()
        fail("Expected a validation failure")
    } catch (_: CronProblem) {
        // The descriptive error comes from the local contract.
    }
}

internal suspend fun rejectedRead(block: suspend () -> Unit) {
    try {
        block()
        fail("Expected the gateway record to be rejected")
    } catch (_: CronProblem) {
        // Deliberately malformed or out of scope.
    }
}

internal fun cannotConsume(request: ReviewedCron) {
    try {
        request.consume()
        fail("A revoked or already consumed request was accepted")
    } catch (_: IllegalStateException) {
        // Consumption burns the ticket even if its final scope check fails.
    }
}

internal class CronFixture {
    var clock = 500L
    var wall = FIXED_NOW
    var owner = CronOwner("fiction", "ivy", setOf("ivy", "otto"), false, false,
        cronReadScopes.keys + cronWriteScopes.keys)
    var current = true
    var roster = JSONObject().put("defaultId", "otto").put("agents", JSONArray().put(JSONObject().put("id", "ivy"))
        .put(JSONObject().put("id", "otto")))
    val job = sampleJob()
    val jobs = mutableListOf(job, sampleJob("other", "otto"))
    var scratch = JSONObject().put("scratch", JSONObject().put("content", "Paper notes").put("revision", 3))
        .put("currentRevision", 3).put("maxBytes", 64)
    var history = JSONObject().put("entries", JSONArray().put(
        JSONObject().put("jobId", "proof").put("status", "ok").put("runId", "r1").put("summary", "Sample result")))
    var transcript = JSONObject().put("messages", JSONArray())
    val reads = mutableListOf<Pair<String, JSONObject>>()
    val writes = mutableListOf<Pair<String, JSONObject>>()
    var last: ReviewedCron? = null
    var beforeRead: suspend (CronRead, JSONObject) -> Unit = { _, _ -> }
    var overrideRead: (CronRead, JSONObject) -> JSONObject? = { _, _ -> null }
    var beforeConsume: suspend (ReviewedCron) -> Unit = {}
    var consume = true
    var respond: suspend (String, JSONObject) -> JSONObject = { _, _ -> JSONObject().put("ok", true) }

    fun link(): CronLink {
        val initial = owner.copy(grants = owner.grants.toSet(), profiles = owner.profiles.toSet())
        return CronLink(initial, { current && owner == initial }, read = { read, params ->
            assertTrue(read.method in cronReadScopes && read.method in initial.grants)
            reads.add(read.method to params.cloneJson())
            beforeRead(read, params)
            val result = overrideRead(read, params) ?: when (read) {
                CronRead.Agents -> roster
                CronRead.Jobs -> JSONObject().put("jobs", JSONArray(jobs))
                CronRead.Job -> JSONObject().put("job", jobs.single { it.jobId() == params.raw("id") })
                CronRead.Status -> JSONObject().put("enabled", true).put("jobs", jobs.size)
                CronRead.Runs -> history
                CronRead.History -> transcript
                CronRead.Scratch -> scratch
                CronRead.Models -> JSONObject().put("models", JSONArray()
                    .put(JSONObject().put("id", "leaf").put("provider", "sample"))
                    .put(JSONObject().put("id", "leaf").put("provider", "sample"))
                    .put(JSONObject().put("id", "sample/iris").put("provider", "sample")))
            }
            result.cloneJson()
        }, submit = { request ->
            assertTrue(request.method in cronWriteScopes && request.method in initial.grants)
            last = request
            beforeConsume(request)
            if (consume) {
                val params = request.consume()
                writes.add(request.method to params.cloneJson())
                respond(request.method, params)
            } else JSONObject().put("ok", true)
        })
    }

    suspend fun session(open: Boolean = true): ReviewedCron.Session {
        val session = ReviewedCron.Session(link(), { clock }, { wall })
        session.resume()
        session.refresh()
        if (open) session.open(checkNotNull(session.state.value.directory?.find("proof")))
        return session
    }
}

internal val ReviewedCron.Session.display get() = state.value
internal fun ReviewedCron.Session.prepare(action: CronAction): CronReview {
    review(action, display)
    val review = checkNotNull(display.review) { display.notice ?: "Missing review" }
    assertFalse(display.acknowledged)
    return review
}
internal suspend fun ReviewedCron.Session.approve(action: CronAction) {
    val review = prepare(action)
    acknowledge(review, true)
    confirm(review)
}
internal fun ReviewedCron.Session.changeDraft(change: CronDraft.() -> CronDraft) {
    val form = checkNotNull(display.form)
    update(form, form.draft.change())
}
