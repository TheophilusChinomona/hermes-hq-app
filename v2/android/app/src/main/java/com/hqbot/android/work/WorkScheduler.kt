package com.hqbot.android.work

import java.time.Instant
import java.time.LocalTime
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject

internal val jobSections = listOf("Needs attention", "Running", "Scheduled", "Paused", "Completed")
internal val JSONObject.owner get() = str("profile").orNull() ?: str("profile_name")
internal val JSONObject.jobName get() = str("name").orNull() ?: str("prompt").take(60).orNull() ?: id
internal val JSONObject.jobSchedule: String get() {
    val s = optJSONObject("schedule")
    return str("schedule").orNull() ?: s?.str("expr")?.orNull() ?: s?.str("run_at")?.orNull()
        ?: s?.str("display")?.orNull() ?: str("schedule_display")
}
internal val JSONObject.scriptOnly get() = optBoolean("no_agent")
internal val JSONObject.isPaused get() = str("state") in setOf("paused", "disabled") || !optBoolean("enabled", true)
internal val JSONObject.canFallback get() = has("fallback_providers") || optBoolean("supports_fallback_providers")
internal val JSONObject.isRunning: Boolean get() {
    if (str("state") == "running" || str("manual_run_at").isNotBlank() || optJSONObject("bot_working") != null) return true
    val execution = optJSONObject("latest_execution") ?: return false
    if (execution.status.lowercase() !in setOf("claimed", "running")) return false
    val claimed = parseMoment(execution.str("claimed_at"))
    val last = parseMoment(str("last_run_at"))
    return claimed == null || last == null || last < claimed
}

internal fun JSONObject.jobSection(now: Instant = Instant.now(), dismissed: Set<String> = emptySet()): String =
    jobSignal().section(now, dismissed)

internal fun validJobId(id: String) = id.matches(Regex("[A-Za-z0-9_.-]{1,150}")) && id !in setOf(".", "..", "unknown")
internal fun jobPath(id: String): String {
    require(validJobId(id)) { "Select a valid job." }
    return "$JOBS/${segment(id)}"
}

internal fun deliveryName(id: String) = when (id) {
    "local" -> "Run history only"
    "inbox" -> "Inbox"
    "origin" -> "Original chat"
    else -> if (id.startsWith("bot-chat:")) "Bot Chat · ${id.removePrefix("bot-chat:")}" else id.human()
}

internal fun pickDelivery(current: String, next: String): String {
    if (next == "local") return "local"
    val picks = current.commaList().filterNot { it == "local" }.toMutableList()
    if (!picks.remove(next)) picks += next
    return picks.joinToString(",").ifEmpty { "local" }
}

internal data class JobForm(
    val name: String = "", val prompt: String = "", val schedule: String = "0 9 * * *",
    val deliver: String = "local", val model: String = "", val provider: String = "",
    val skills: String = "", val fallbackModel: String = "", val fallbackProvider: String = ""
) {
    fun validate(base: JSONObject?): String? {
        val script = base?.scriptOnly == true
        return when {
            name.trim().length > 150 -> "Use a name up to 150 characters."
            !script && prompt.isBlank() -> "Describe what the job should do."
            !script && prompt.trim().length > 64000 -> "Use a prompt up to 64,000 characters."
            schedule.isBlank() || schedule.length > 256 -> "Enter a schedule of up to 256 characters."
            deliver.isBlank() || deliver.length > 256 -> "Choose where the results should go."
            listOf(model, provider, fallbackModel, fallbackProvider).any { it.length > 256 } -> "Check the provider and model names."
            !script && provider.isNotBlank() && model.isBlank() && (base == null || provider != base.str("provider")) ->
                "Enter a model or clear the provider."
            !script && base?.canFallback == true && fallbackModel.isBlank() != fallbackProvider.isBlank() ->
                "Enter both the fallback model and provider."
            base == null && (skills.commaList().size > 100 || skills.commaList().any { it.length > 256 }) ->
                "Choose up to 100 skills."
            listOf(name, prompt, schedule, deliver, model, provider, skills, fallbackModel, fallbackProvider).any {
                it.contains('\u0000') || masked(it) != it
            } -> "Remove credentials from the job before saving."
            else -> null
        }
    }

    fun fields(base: JSONObject?): JSONObject {
        require(validate(base) == null) { validate(base).orEmpty() }
        val before = base?.let { read(it) }
        val body = obj()
        if (before == null && name.isNotBlank() || before != null && name.trim() != before.name.trim()) body.put("name", name.trim())
        if (before == null || schedule.trim() != before.schedule.trim()) body.put("schedule", schedule.trim())
        if (before == null || deliver != before.deliver) body.put("deliver", deliver.commaList().joinToString(",").ifEmpty { "local" })
        if (base?.scriptOnly == true) return body
        if (before == null || prompt.trim() != before.prompt.trim()) body.put("prompt", prompt.trim())
        if (before == null && model.isNotBlank() || before != null && (model != before.model || provider != before.provider)) {
            body.put("model", model.trim().orNull() ?: JSONObject.NULL)
            body.put("provider", provider.trim().orNull() ?: JSONObject.NULL)
        }
        if (base == null) body.put("skills", array(skills.commaList()))
        if (base?.canFallback == true && before != null &&
            (fallbackModel != before.fallbackModel || fallbackProvider != before.fallbackProvider)) {
            val replacement = obj("model" to fallbackModel.trim(), "provider" to fallbackProvider.trim())
            body.put("fallback_providers", if (fallbackModel.isBlank()) JSONObject.NULL else array(listOf(replacement)))
        }
        return body
    }

    companion object {
        fun read(job: JSONObject): JobForm {
            val fallback = job.rows("fallback_providers").firstOrNull()
            return JobForm(job.str("name"), job.str("prompt"), job.jobSchedule, job.str("deliver").ifBlank { "local" },
                job.str("model"), job.str("provider"), job.strings("skills").joinToString(", "),
                fallback?.str("model").orEmpty(), fallback?.str("provider").orEmpty())
        }
    }
}

internal data class NewSchedule(val job: JSONObject, val firstRun: String? = null)
internal data class JobList(val jobs: List<JSONObject>, val failed: List<String>, val readOnly: Set<String>) {
    val names by lazy { JobNames(jobs) }
}
internal data class Catalog(
    val templates: List<JSONObject> = emptyList(), val targets: List<JSONObject> = emptyList(), val warning: String = ""
)
internal data class Inbox(val rows: List<JSONObject>, val unread: Int, val readOnly: Boolean = false) {
    fun withReadState(session: String, read: Boolean): Inbox {
        val item = rows.singleOrNull { it.str("session_id") == session } ?: return this
        if (item.optBoolean("unread") == !read) return this
        val next = rows.map { if (it === item) it.copyJson().put("unread", !read) else it }
        return copy(rows = next, unread = (unread + if (read) -1 else 1).coerceAtLeast(0))
    }
}

private val definitionKeys = setOf("id", "name", "prompt", "schedule", "deliver", "model", "provider", "profile", "created_at",
    "skills", "skill", "script", "base_url", "repeat", "timezone", "no_agent", "monitor_script", "monitor_url", "enabled_toolsets",
    "workdir", "failure_deliver", "context_from", "interpreter", "fallback_providers", "catch_up", "grace_minutes", "wrap_response",
    "revision", "rev", "enabled", "state", "origin", "profile_name")

// A card stores a comparison value, never the job prompt, URL or script.
internal fun favoriteJobStamp(job: JSONObject) = com.hqbot.android.library.fingerprint(
    *(definitionKeys + listOf("last_run_at", "manual_run_at", "last_run_id")).map { field ->
        job.opt(field)?.toString().orEmpty()
    }.toTypedArray()
)

internal fun sameJob(base: JSONObject, fresh: JSONObject, forRun: Boolean = false) = definitionKeys.all { key ->
    if (forRun && key == "repeat" && base.optJSONObject(key) != null && fresh.optJSONObject(key) != null) {
        val before = base.getJSONObject(key).copyJson().apply { remove("completed") }
        val after = fresh.getJSONObject(key).copyJson().apply { remove("completed") }
        sameValue(before, after)
    } else sameValue(base.opt(key), fresh.opt(key))
}

// Restore only the schedule whose reviewed definition was actually triggered. Starting the run
// can increment its revision and its repeat counter, and can change the enabled state.
internal fun sameRunDefinition(before: JSONObject, after: JSONObject): Boolean {
    fun definition(job: JSONObject) = job.copyJson().apply {
        for (key in listOf("rev", "revision", "enabled", "state")) remove(key)
    }
    return sameJob(definition(before), definition(after), forRun = true)
}

internal val JSONObject.jobEnded get() = str("state") in setOf("completed", "expired")
internal val JSONObject.slotTitle get() = str("label").ifBlank { str("name").human() }

internal fun templateTime(raw: String): LocalTime? {
    val parts = raw.trim().split(':')
    if (parts.size != 2) return null
    val hour = parts[0].toIntOrNull()?.takeIf { it in 0..23 } ?: return null
    val minute = parts[1].toIntOrNull()?.takeIf { it in 0..59 } ?: return null
    return LocalTime.of(hour, minute)
}

internal fun templateDefaults(template: JSONObject): Map<String, String> {
    val prefill = template.optJSONObject("prefill")
    val example = Regex("""(?i)^(?:an?|two or three|one or two|some)\s.*(?:\sor\s|,)""")
    return template.rows("fields").associate { f ->
        val name = f.str("name")
        val fallback = f.str("default").trim()
        val v = prefill?.str(name)?.orNull() ?: fallback.takeUnless {
            f.str("type", "text") == "text" && example.containsMatchIn(it)
        }.orEmpty()
        val value = when {
            masked(v) != v -> ""
            name == "deliver" && v in setOf("", "origin") -> "local"
            f.str("type") == "time" -> templateTime(v)?.let {
                String.format(Locale.ROOT, "%02d:%02d", it.hour, it.minute)
            } ?: if (f.optBoolean("optional")) "" else "09:00"
            else -> v
        }
        name to value
    }
}

internal fun templateValid(t: JSONObject): Boolean {
    val fields = t.rows("fields")
    return t.str("key").length in 1..200 && t.title.isNotBlank() && fields.size <= 100 &&
        fields.size == t.optJSONArray("fields")?.length() && fields.distinctBy { it.str("name") }.size == fields.size &&
        fields.all { it.str("name").matches(Regex("[A-Za-z0-9_-]{1,96}")) && it.str("label").isNotBlank() &&
            it.str("name") !in setOf("__proto__", "prototype", "constructor", "toString", "hasOwnProperty", "valueOf") }
}

internal fun templateFields(t: JSONObject, values: Map<String, String>): JSONObject {
    require(templateValid(t) && values.keys.all { key -> t.rows("fields").any { it.str("name") == key } }) {
        "Choose a valid template."
    }
    val out = obj()
    for (field in t.rows("fields")) {
        val name = field.str("name")
        val value = values[name].orEmpty().trim()
        val options = field.strings("options")
        if (value.isEmpty() && field.optBoolean("optional")) continue
        require(value.length in 1..4000 && !value.contains('\u0000') && masked(value) == value &&
            (field.str("type") != "time" || templateTime(value) != null) &&
            (!field.optBoolean("strict", true) || options.isEmpty() || value in options)) { "Check ${field.slotTitle}." }
        out.put(name, value)
    }
    return obj("blueprint" to t.str("key"), "values" to out)
}

internal data class RunOutput(val run: JSONObject, val text: String)
internal val JSONObject.runId get() = id.orNull() ?: str("session_id")
internal val JSONObject.isOutput get() = runId.startsWith("cron_output:") || str("source") == "cron_output"

internal fun outputPath(job: JSONObject, run: JSONObject): String {
    val prefix = "cron_output:${job.id}:"
    val stamp = run.runId.removePrefix(prefix)
    val home = job.str("hermes_home").trimEnd('/')
    require(validJobId(job.id) && run.runId.startsWith(prefix) &&
        stamp.matches(Regex("""\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d""")) &&
        home.startsWith('/') && home.none { it.isISOControl() || it == '\\' } &&
        home.split('/').none { it == "." || it == ".." }) { "This run has no saved output." }
    return "$home/cron/output/${job.id}/$stamp.md"
}

internal class JobRepository(private val client: WorkClient) {
    // A read acknowledgement can reach this device before the refreshed list catches up.
    private data class ReadAck(val read: Boolean, val expires: Instant)
    private val acknowledged = mutableMapOf<Pair<String, String>, ReadAck>()

    private fun requireOwner(owner: String) {
        require(validOwner(owner) && owner in client.profiles) { "Select a Bot on this gateway." }
    }

    private suspend fun listPage(owner: String): Pair<List<JSONObject>, Boolean> {
        requireOwner(owner)
        val result = client.request(JOBS, owner = owner)
        require(result.owner.isEmpty() || result.owner == owner) { "The job list belongs to a different Bot." }
        val key = if (result.optJSONArray("items") != null) "items" else "jobs"
        require(result.optJSONArray(key) != null) { "HQ didn’t return jobs for $owner." }
        val rows = result.rows(key).filter { it.str("profile") == owner && validJobId(it.id) }
        return rows to (client.readOnly || result.readOnly() || rows.any { it.readOnly() })
    }

    private suspend fun combinedSchedule(): JobList {
        val roster = client.profiles.toSet()
        val answer = client.allSchedules()
        require(answer.owner.isEmpty() || answer.owner == "all")
        val key = if (answer.optJSONArray("items") != null) "items" else "jobs"
        require(answer.optJSONArray(key) != null)
        val items = answer.rows(key)
        require(items.all { it.str("profile").isNotBlank() })
        val rows = items.filter { it.owner in roster && validJobId(it.id) }
        val restricted = if (client.readOnly || answer.readOnly()) roster
            else rows.filter { it.readOnly() }.mapTo(mutableSetOf()) { it.owner }
        return JobList(rows, emptyList(), restricted)
    }

    suspend fun list(owner: String): JobList = coroutineScope {
        val rows = mutableListOf<JSONObject>()
        val failed = mutableListOf<String>()
        val readOnly = mutableSetOf<String>()
        if (owner != "all") {
            val (jobs, locked) = listPage(owner)
            if (locked) readOnly += owner
            rows.addAll(jobs)
        } else {
            // Prefer the same single cross-Bot snapshot as iPhone. Older gateways return one
            // profile or lack this read. Their fallback still checks every item's owner.
            if (!client.demo && client.profiles.size > 1) {
                optionalRead { combinedSchedule() }?.let { return@coroutineScope it }
            }
            for (batch in client.profiles.chunked(4)) {
                val pages = batch.map { bot -> async { bot to optionalRead { listPage(bot) } } }.awaitAll()
                for ((bot, page) in pages) {
                    if (page == null) failed += bot else {
                        rows.addAll(page.first)
                        if (page.second) readOnly += bot
                    }
                }
            }
            check(failed.size != client.profiles.size) { "Couldn’t load any schedules. Check your connection and refresh." }
        }
        JobList(rows, failed, readOnly)
    }

    // The dashboard can resolve an ID under a different Bot, even for "default".
    data class ReviewedJob(val row: JSONObject, val readOnly: Boolean)

    suspend fun review(owner: String, id: String): ReviewedJob {
        require(validJobId(id)) { "Select a valid job." }
        val (jobs, readOnly) = listPage(owner)
        val row = jobs.singleOrNull { it.id == id } ?: throw WorkConflict("This job is no longer available for $owner.")
        return ReviewedJob(row, readOnly)
    }

    suspend fun owned(owner: String, id: String, write: Boolean = false): JSONObject {
        val job = review(owner, id)
        check(!write || !job.readOnly) { "This Bot is read-only." }
        return job.row
    }

    private suspend fun unchanged(base: JSONObject, forRun: Boolean = false): JSONObject {
        val latest = owned(base.owner, base.id, true)
        if (!sameJob(base, latest, forRun)) throw WorkConflict("This job changed elsewhere. Review the latest schedule.", latest)
        return latest
    }

    private suspend fun write(owner: String, path: String, method: String, body: JSONObject?, id: String? = null): JSONObject {
        requireOwner(owner)
        val answer = try {
            client.request(path, method, body, owner)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (e: Exception) {
            // A create may already have taken effect when its response is lost.
            if (id == null && method == "POST") throw WorkUnconfirmed(
                "HQ didn’t confirm the schedule. Review Jobs before trying again. ${e.workReason()}")
            throw e
        }
        val row = answer.optJSONObject("job") ?: answer
        if (!validJobId(row.id) || id != null && row.id != id || row.owner.isNotEmpty() && row.owner != owner) {
            unconfirmed("the schedule change")
        }
        return if (row.owner.isBlank()) row.copyJson().put("profile", owner) else row
    }

    suspend fun save(owner: String, base: JSONObject?, form: JobForm): JSONObject {
        val changes = form.fields(base)
        if (base == null) return write(owner, JOBS, "POST", changes)
        require(base.owner == owner && changes.length() > 0) { "Choose a change first." }
        unchanged(base)
        return write(owner, jobPath(base.id), "PUT", obj("updates" to changes), base.id)
    }

    /** A successful create stays saved even if its optional first run is refused or unconfirmed. */
    suspend fun createAndRun(owner: String, form: JobForm): NewSchedule {
        val (previous, locked) = listPage(owner)
        require(!locked) { "This Bot is read-only." }
        val made = save(owner, null, form)
        val skipped = NewSchedule(made, "Schedule saved. Check its details and run history before starting it.")
        if (previous.any { it.id == made.id }) return skipped
        val job = optionalRead { owned(owner, made.id, write = true) } ?: return skipped
        if (!sameJob(made, job) || job.isPaused || job.isRunning || job.jobEnded ||
            job.str("last_run_at").isNotBlank() || job.str("last_run_id").isNotBlank() ||
            job.optJSONObject("latest_execution") != null || job.scriptOnly ||
            listOf("script", "monitor_script", "monitor_url", "interpreter").any { job.str(it).isNotEmpty() } ||
            job.jobSchedule != form.schedule.trim() || job.str("prompt") != form.prompt.trim() ||
            job.str("deliver", "local").commaList() != form.deliver.commaList() ||
            job.strings("skills") != form.skills.commaList() ||
            form.model.isNotBlank() && (job.str("model") != form.model.trim() ||
                form.provider.isNotBlank() && job.str("provider") != form.provider.trim())) return skipped
        return try {
            action(job, "trigger", firstRun = true)
            NewSchedule(made, "Schedule saved. First run requested.")
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) {
            NewSchedule(made, "Schedule saved. Check run history before retrying the first run.")
        }
    }

    /** Only the dedicated, reviewed Run once action may temporarily enable a paused schedule. */
    suspend fun runPausedOnce(base: JSONObject, pollMillis: Long = 250) {
        require(!client.readOnly && base.isPaused && !base.isRunning && !base.jobEnded)
        val fresh = unchanged(base, forRun = true)
        require(fresh.isPaused && !fresh.isRunning && !fresh.jobEnded) { "Check the schedule before running it." }
        val path = jobPath(fresh.id)
        val owner = fresh.owner
        val run = PausedJobRun(
            read = {
                val (jobs, locked) = listPage(owner)
                val matches = jobs.filter { it.id == fresh.id }
                check(!locked && matches.size == 1 && sameRunDefinition(fresh, matches.single()))
                matches.single()
            },
            trigger = { write(owner, "$path/trigger", "POST", null, fresh.id) },
            pause = { write(owner, "$path/pause", "POST", null, fresh.id) }
        )
        run.start(pollMillis)
    }

    suspend fun action(base: JSONObject, action: String, firstRun: Boolean = false) {
        require(action in setOf("pause", "resume", "trigger", "delete", "undo"))
        val latest = unchanged(base, forRun = action == "trigger")
        val path = jobPath(base.id)
        when (action) {
            "undo", "delete" -> {
                require(!latest.isRunning) { "A run is already in progress. Check its status first." }
                if (action == "undo" && (!sameValue(base, latest) || latest.isPaused || latest.str("last_run_at").isNotBlank() ||
                        latest.optJSONObject("latest_execution") != null || latest.jobSection() != "Scheduled")) {
                    throw WorkConflict("The job changed or ran. It’s still scheduled.")
                }
                val reply = client.request(path, "DELETE", owner = base.owner)
                if (reply.has("id") && reply.id != base.id || reply.owner.isNotEmpty() && reply.owner != base.owner) {
                    unconfirmed("the deletion")
                }
                if (!reply.optBoolean("ok") && !reply.optBoolean("deleted") && listPage(base.owner).first.any { it.id == base.id }) {
                    unconfirmed("the deletion")
                }
            }
            "trigger" -> {
                // The first scheduled execution may have completed between creation and this preflight.
                if (firstRun) require(latest.str("last_run_at").isBlank() && latest.str("last_run_id").isBlank() &&
                    latest.optJSONObject("latest_execution") == null && sameJob(base, latest)) {
                    "This schedule may already have run. Check its history."
                }
                require(!latest.isRunning && !latest.isPaused && !latest.jobEnded) {
                    "This job is paused, completed or already running. Check the schedule first."
                }
                // Never retry a trigger, including after a timeout. Some gateways enable paused jobs on trigger.
                try {
                    write(base.owner, "$path/trigger", "POST", null, base.id)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    unconfirmed("the run request")
                }
            }
            else -> {
                require((action == "resume") == latest.isPaused && !latest.jobEnded) {
                    "This schedule changed. Refresh Jobs."
                }
                val answer = write(base.owner, "$path/$action", "POST", null, base.id)
                if ((answer.has("state") || answer.has("enabled")) && answer.isPaused != (action == "pause")) {
                    unconfirmed("the schedule change")
                }
            }
        }
    }

    private suspend fun templates(owner: String): List<JSONObject> {
        val reply = client.request("$CRON/blueprints", owner = owner)
        return reply.rows(if (reply.has("blueprints")) "blueprints" else "items").take(100).filter(::templateValid)
    }

    suspend fun catalog(owner: String): Catalog = coroutineScope {
        requireOwner(owner)
        val templates = async { optionalRead { templates(owner) } }
        val targets = optionalRead {
            val reply = client.request("$CRON/delivery-targets", owner = owner)
            reply.rows(if (reply.has("targets")) "targets" else "items")
                .filter { it.id.isNotBlank() && ',' !in it.id && it.id.length <= 256 }.distinctBy { it.id }
        }
        val list = templates.await()
        Catalog(list.orEmpty(), targets.orEmpty(), parts(if (list == null) "Templates unavailable" else null,
            if (targets == null) "Extra delivery targets unavailable" else null))
    }

    suspend fun instantiate(owner: String, template: JSONObject, values: Map<String, String>): JSONObject {
        requireOwner(owner)
        val body = templateFields(template, values)
        val latest = templates(owner).singleOrNull { it.str("key") == template.str("key") }
        if (!sameValue(latest, template)) throw WorkConflict("This template changed. Reopen it to review the new values.")
        return write(owner, "$CRON/blueprints/instantiate", "POST", body)
    }

    private suspend fun readRuns(job: JSONObject): List<JSONObject> {
        val result = client.request("${jobPath(job.id)}/runs?limit=100", owner = job.owner)
        val key = if (result.has("runs")) "runs" else "items"
        require(result.optJSONArray(key) != null && (result.owner.isBlank() || result.owner == job.owner) &&
            (result.isNull("job_id") || result.str("job_id") == job.id)) { "HQ didn’t return this job’s run history." }
        return result.rows(key).take(100).filter {
            it.runId.length in 1..1024 && (it.owner.isBlank() || it.owner == job.owner) &&
                (it.isNull("job_id") || it.str("job_id") == job.id) &&
                (!it.isOutput || it.runId.startsWith("cron_output:${job.id}:"))
        }
    }

    suspend fun runs(job: JSONObject) = readRuns(owned(job.owner, job.id))

    suspend fun output(job: JSONObject, run: JSONObject): RunOutput {
        val latest = owned(job.owner, job.id)
        val current = readRuns(latest).singleOrNull { it.runId == run.runId }
            ?: throw WorkConflict("This run is no longer available.")
        val text = if (current.isOutput) savedText(latest, current) else messages(latest.owner, current.runId)
        return RunOutput(current, text)
    }

    private suspend fun savedText(job: JSONObject, run: JSONObject): String {
        val path = outputPath(job, run)
        val reply = client.request("/api/fs/read-text?path=${escaped(path)}", owner = job.owner)
        require(!reply.optBoolean("binary") && reply.str("path") == path && reply.opt("text") is String) {
            "The saved output is no longer available."
        }
        val text = reply.str("text")
        return masked(text.take(512000)) +
            if (reply.optBoolean("truncated") || text.length > 512000) "\n\nPreview shortened." else ""
    }

    suspend fun inbox(owner: String): Inbox {
        val page = rawInbox(owner)
        synchronized(acknowledged) {
            val iterator = acknowledged.iterator()
            val now = Instant.now()
            var result = page
            while (iterator.hasNext()) {
                val (key, ack) = iterator.next()
                if (ack.expires <= now) {
                    iterator.remove()
                    continue
                }
                if (key.first != owner) continue
                val updated = result.withReadState(key.second, ack.read)
                if (updated === result) iterator.remove()
                result = updated
            }
            return result
        }
    }

    private suspend fun rawInbox(owner: String): Inbox {
        requireOwner(owner)
        val reply = client.rpc("inbox.list", obj("limit" to 200, "profile" to owner))
        require(reply.optJSONArray("items") != null && (reply.owner.isBlank() || reply.owner == owner)) {
            "This gateway didn’t return an Inbox for $owner."
        }
        val listed = reply.rows("items")
        val rows = listed.filter { it.str("session_id").isNotBlank() && (it.owner.isBlank() || it.owner == owner) }
            .sortedByDescending { parseMoment(it.str("delivered_at")) }
        val localCount = rows.count { it.optBoolean("unread") }
        val unread = if (listed.size != rows.size) localCount else reply.optInt("unread_count", localCount)
        return Inbox(rows, unread.coerceAtLeast(0), client.readOnly || reply.readOnly())
    }

    suspend fun setRead(owner: String, sessionId: String, read: Boolean) {
        require(!client.readOnly) { "This gateway is read-only." }
        requireOwner(owner)
        require(sessionId.isNotBlank())
        val ack = client.rpc("inbox.read", obj("session_id" to sessionId, "read" to read, "profile" to owner))
        if (ack.owner.isNotEmpty() && ack.owner != owner) unconfirmed("the Inbox change")
        val confirmed = ack.str("session_id") == sessionId && ack.opt("unread") == !read
        val legacy = ack.isNull("session_id") && ack.isNull("unread") &&
            rawInbox(owner).rows.singleOrNull { it.str("session_id") == sessionId }?.opt("unread") == !read
        if (!confirmed && !legacy) unconfirmed("the Inbox change")
        synchronized(acknowledged) {
            acknowledged[owner to sessionId] = ReadAck(read, Instant.now().plusSeconds(45))
        }
    }

    // Re-read the owning list at the handoff. A running job, a saved output
    // document and a stored conversation can all appear in the result viewer.
    suspend fun confirmConversation(owner: String, session: String, jobId: String, inbox: Boolean) {
        require(com.hqbot.android.library.validSession(session) && !session.startsWith("cron_output:") && !client.readOnly)
        val row = if (inbox) {
            val latest = rawInbox(owner)
            require(!latest.readOnly) { "This Inbox is read-only." }
            latest.rows.singleOrNull { it.str("session_id") == session }?.takeIf { it.str("job_id") == jobId }
        } else {
            val job = owned(owner, jobId, write = true)
            readRuns(job).singleOrNull { it.runId == session }
        } ?: throw WorkConflict("This result changed. Refresh it before continuing.")
        if (!row.canContinue(session)) throw WorkConflict("This result is no longer available for replies.")
    }

    suspend fun delivery(owner: String, sessionId: String): String {
        val found = rawInbox(owner).rows.singleOrNull { it.str("session_id") == sessionId }
            ?: throw WorkConflict("This delivery is no longer in the selected Inbox.")
        return messages(owner, found.str("session_id"))
    }

    private suspend fun messages(owner: String, id: String): String {
        val reply = client.request("/api/sessions/${segment(id)}/messages?limit=100&order=newest", owner = owner)
        require((reply.owner.isBlank() || reply.owner == owner) && (reply.isNull("session_id") || reply.str("session_id") == id)) {
            "This result belongs to another conversation."
        }
        val messages = reply.rows(if (reply.has("messages")) "messages" else "items")
        val ordered = if (reply.optJSONObject("pagination")?.str("order") == "oldest") messages else messages.asReversed()
        val text = ordered.filter { it.str("role") == "assistant" }.map { message ->
            message.str("content").orNull() ?: message.rows("content").filter {
                it.str("type") in setOf("text", "output_text")
            }.joinToString("\n") { it.str("text") }
        }.filter { it.isNotBlank() }.joinToString("\n\n")
        return masked(text.takeLast(512000))
    }
}
