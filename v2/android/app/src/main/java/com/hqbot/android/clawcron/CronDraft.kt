package com.hqbot.android.clawcron

import org.json.JSONObject

private val modelPattern = Regex("""[a-zA-Z0-9][a-zA-Z0-9_.:+-]*(?:/[a-zA-Z0-9][a-zA-Z0-9_.:+-]*)*""")
internal fun validModel(model: String) = model.isEmpty() ||
    (model.length <= 512 && modelPattern.matches(model) && shareable(model, 512))

private fun Timing.rebase(original: Timing, latest: Timing): Timing {
    if (this == original) return latest
    if (latest == original || this == latest) return this
    // Combining options across different schedule types could attach a time zone to an interval.
    // In that case keep the local schedule intact and show the complete replacement at review.
    val local = try { parse() } catch (_: CronProblem) { return this }
    if (local.javaClass != original.parse().javaClass || local.javaClass != latest.parse().javaClass) return this
    return Timing(
        expression = if (expression == original.expression) latest.expression else expression,
        zone = if (zone == original.zone) latest.zone else zone,
        stagger = if (stagger == original.stagger) latest.stagger else stagger,
        anchor = if (anchor == original.anchor) latest.anchor else anchor,
    )
}

internal data class CronDraft(
    val name: String = "",
    val prompt: String = "",
    val description: String = "",
    val timing: Timing = Timing(),
    val target: String = "isolated",
    val wake: String = "now",
    val model: String = "",
    val thinking: String = "",
    val timeout: String = "",
    val deleteAfterRun: Boolean = false,
    val enabled: Boolean = false,
) {
    override fun toString() = "CronDraft"

    fun validate(creating: Boolean, previous: CronJob?, now: Long): CronDraft {
        verifyCron(prompt.isNotBlank(), "Enter instructions for the job.")
        verifyCron(shareable(prompt) && shareable(description) && shareable(name, 2048) &&
            listOf(prompt, description, name).none { it == PROTECTED },
            "Remove private or oversized text from the job.")
        verifyCron(!name.contains('\n') && !name.contains('\r'), "Use a single line for the name.")
        val label = if (!creating && previous?.draft?.name == name) name else name.trim().ifEmpty {
            verifyCron(creating, "Enter a job name.")
            val line = prompt.trim().lineSequence().first()
            line.substring(0, line.offsetByCodePoints(0, minOf(48, line.codePointCount(0, line.length))))
        }
        val rule = timing.parse()
        if (rule is Rule.Once && (creating || previous?.rule != rule)) {
            verifyCron(rule.ms > now, "Choose a one-time date in the future.")
        }
        verifyCron(target == "isolated" || target == "main", "Choose a supported session.")
        verifyCron(wake == "now" || wake == "next-heartbeat", "Choose a wake mode.")
        verifyCron(target != "main" || (model.isBlank() && thinking.isEmpty() && timeout.isBlank()),
            "Main session events can’t include model, thinking or timeout overrides.")
        verifyCron(thinking in thinkingOptions && validModel(model.trim()), "Check the model and thinking level.")
        val seconds = timeout.trim().takeIf { it.isNotEmpty() }?.let {
            digits(it, 1, Int.MAX_VALUE.toLong(), "Enter a whole timeout from 1 to 2147483647 seconds.")
        }
        verifyCron(creating || enabled == previous?.enabled, "Use Pause or Resume to change automatic runs.")
        return copy(name = label, description = description.ifBlank { "" }, timing = rule.timing,
            model = model.trim(), timeout = seconds?.toString().orEmpty())
    }

    private fun payload(previous: CronDraft?): JSONObject {
        if (target == "main") return JSONObject().put("kind", "systemEvent").put("text", prompt)
        val before = previous?.takeIf { it.target == target }
        return JSONObject().put("kind", "agentTurn").apply {
            if (prompt != before?.prompt) put("message", prompt)
            if (model != before?.model.orEmpty()) put("model", model.ifEmpty { null } ?: JSONObject.NULL)
            if (thinking != before?.thinking.orEmpty()) put("thinking", thinking.ifEmpty { null } ?: JSONObject.NULL)
            if (timeout != before?.timeout.orEmpty()) put("timeoutSeconds", timeout.toIntOrNull() ?: JSONObject.NULL)
        }
    }

    /** Preserve the schedule, anchor, overrides and every unrelated setting on a partial edit. */
    fun changes(old: CronDraft?): JSONObject = JSONObject().apply {
        if (name != old?.name) put("name", name)
        if (description != old?.description.orEmpty()) put("description", description.ifBlank { null } ?: JSONObject.NULL)
        if (timing != old?.timing) put("schedule", timing.parse().wire())
        if (target != old?.target) put("sessionTarget", target)
        if (wake != old?.wake) put("wakeMode", wake)
        if (deleteAfterRun != old?.deleteAfterRun) put("deleteAfterRun", deleteAfterRun)
        if (old == null || target != old.target || prompt != old.prompt || model != old.model ||
            thinking != old.thinking || timeout != old.timeout) put("payload", payload(old))
        if (old == null) {
            put("delivery", JSONObject().put("mode", "none"))
            put("enabled", enabled)
        }
    }

    /** Reconcile only the fields the person edited. A reloaded form must be reviewed from scratch. */
    fun rebase(original: CronDraft, latest: CronDraft) = latest.copy(
        name = if (name == original.name) latest.name else name,
        prompt = if (prompt == original.prompt) latest.prompt else prompt,
        description = if (description == original.description) latest.description else description,
        timing = timing.rebase(original.timing, latest.timing),
        target = if (target == original.target) latest.target else target,
        model = if (model == original.model && target == original.target) latest.model else model,
        thinking = if (thinking == original.thinking && target == original.target) latest.thinking else thinking,
        timeout = if (timeout == original.timeout && target == original.target) latest.timeout else timeout,
        wake = if (wake == original.wake) latest.wake else wake,
        deleteAfterRun = if (deleteAfterRun == original.deleteAfterRun) latest.deleteAfterRun else deleteAfterRun,
    )
}

internal data class CronForm(
    val action: CronAction,
    val initial: CronDraft,
    val draft: CronDraft = initial,
    val fromQuick: Boolean = false,
) {
    val dirty get() = draft != initial
    override fun toString() = "CronForm"
}

internal class Scratch(val content: String, val revision: Long?, val maxBytes: Int, val safe: Boolean) {
    fun sameAs(other: Scratch) = safe && other.safe && revision != null && revision == other.revision &&
        content == other.content && maxBytes == other.maxBytes

    fun validate(note: String) {
        verifyCron(safe && revision != null, "Refresh the shared notes before editing.")
        verifyCron(note.isNotBlank(), "Use Clear scratchpad to remove all shared notes.")
        verifyCron(note.toByteArray().size <= maxBytes, "Shorten the notes to fit the scratchpad.")
        verifyCron(shareable(note, MAX_NOTES) && note != PROTECTED, "Remove private text from the shared notes.")
        verifyCron(note != content, "Change the notes before reviewing.")
    }
}

internal data class NoteForm(val original: Scratch, val text: String = original.content) {
    val dirty get() = text != original.content
    override fun toString() = "NoteForm"
}

internal class ReviewField(val name: String, val before: String?, val after: String)

internal fun CronDraft.reviewFields(before: CronDraft?): List<ReviewField> = buildList {
    fun field(name: String, old: String?, next: String) {
        if (before == null || old != next) add(ReviewField(name, old, next))
    }
    fun optional(name: String, old: String?, next: String, empty: String) {
        if (before != null && old == next) return
        fun display(value: String) = when (value) {
            "" -> empty
            empty -> "“$value”"
            else -> value
        }
        add(ReviewField(name, old?.let { display(it) }, display(next)))
    }
    fun yes(value: Boolean) = if (value) "On" else "Off"
    fun session(value: String) = if (value == "main") "Main session event" else "Isolated agent turn"
    fun wakeLabel(value: String) = if (value == "now") "Now" else "Next heartbeat"
    fun schedule(t: Timing) = listOfNotNull(
        t.expression, t.zone.ifBlank { if (t.parse() is Rule.Cron) "Gateway time" else null },
        t.stagger.takeIf { it.isNotEmpty() }?.let { "Stagger $it ms" },
        t.anchor.takeIf { it.isNotEmpty() }?.let { "Anchor $it ms" },
    ).joinToString(" · ")
    field("Name", before?.name, name)
    field("Instructions", before?.prompt, prompt)
    if (description.isNotBlank() || before?.description?.isNotBlank() == true) {
        optional("Description", before?.description, description, "None")
    }
    field("Schedule", before?.timing?.let { schedule(it) }, schedule(timing))
    field("Session", before?.target?.let { session(it) }, session(target))
    field("Wake mode", before?.wake?.let { wakeLabel(it) }, wakeLabel(wake))
    if (target != "main" || before?.target == "isolated") {
        optional("Model", before?.model, model, "Default")
        optional("Thinking", before?.thinking, thinking, "Default")
        optional("Timeout in seconds", before?.timeout, timeout, "Default")
    }
    field("Delete after success", before?.deleteAfterRun?.let { yes(it) }, yes(deleteAfterRun))
    field("Automatic runs", before?.enabled?.let { yes(it) }, yes(enabled))
    if (before == null) field("Delivery", null, "Run history only")
}
