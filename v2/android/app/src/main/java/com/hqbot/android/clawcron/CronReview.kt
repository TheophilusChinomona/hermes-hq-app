package com.hqbot.android.clawcron

import org.json.JSONObject

internal enum class CronScreen {
    Jobs, Detail, Runs, Transcript, Editor, Notes
}

internal enum class CronWork(val label: String) {
    Loading("Loading jobs…"), Opening("Checking job details…"), History("Loading run history…"),
    Reading("Loading transcript…"), Notes("Loading shared notes…"), Models("Loading models…"),
    Checking("Checking the agent and job again…"), Sending("Submitting the reviewed change…"),
    Verifying("Checking the result…")
}

internal data class CronView(
    val directory: CronDirectory? = null,
    val scheduler: Scheduler? = null,
    val screen: CronScreen = CronScreen.Jobs,
    val selected: CronJob? = null,
    val agentHistory: Boolean = false,
    val runs: List<CronRun>? = null,
    val run: CronRun? = null,
    val transcript: Transcript? = null,
    val form: CronForm? = null,
    val notes: NoteForm? = null,
    val models: List<String>? = null,
    val review: CronReview? = null,
    val acknowledged: Boolean = false,
    val work: CronWork? = null,
    val stale: Boolean = false,
    val uncertain: Boolean = false,
    val notice: String? = null,
    val error: Boolean = false,
    val quick: QuickDraft = QuickDraft(),
    val quickOpen: Boolean = false,
    val recent: RecentJob? = null,
) {
    val busy get() = work != null
    val dirty get() = form?.dirty == true || notes?.dirty == true
    val readOnlyNotes get() = notes?.original?.safe != true || notes?.original?.revision == null

    fun target(action: CronAction) = if (action == CronAction.Undo) recent?.job else selected

    fun allows(owner: CronOwner, action: CronAction): Boolean {
        if (busy || stale || uncertain || review != null || !owner.allows(action)) return false
        val list = directory ?: return false
        if (owner.allows(CronRead.Agents) && !list.rosterVerified) return false
        if (action == CronAction.Create) return selected == null && list.rosterVerified
        val job = target(action) ?: return false
        if (action == CronAction.Undo && (screen != CronScreen.Jobs || job.id == null || list.find(job.id) !== job)) return false
        if (owner.profile != job.owner || !job.permits(action)) return false
        return !action.notes || !readOnlyNotes
    }

    override fun toString() = "CronView($screen)"
}

internal class CronReview private constructor(
    val action: CronAction,
    val job: CronJob?,
    val draft: CronDraft?,
    val notes: NoteForm?,
    val fields: List<ReviewField>,
    val started: Long,
) {
    val title get() = draft?.name ?: job?.title.orEmpty()

    val effect: String get() = when (action) {
        CronAction.Create, CronAction.Copy -> if (draft?.enabled == true) {
            "This schedule will run automatically and may use paid model time. No run is requested now."
        } else "This job will be paused. It won’t start until you resume it or request a run."
        CronAction.Edit -> if (job?.enabled == true) {
            "The next scheduled run will use these settings. Runs may use paid model time."
        } else "The saved job will stay paused."
        CronAction.Pause -> "Stop future automatic runs. A run already under way can finish."
        CronAction.Resume -> "Allow automatic runs again. A due job may start immediately and use paid model time."
        CronAction.Run -> "Request one run, even if paused. It may use paid model time. Automatic runs stay unchanged."
        CronAction.Delete -> "Permanently remove this schedule. This can’t be undone and won’t stop a run already under way."
        CronAction.Undo -> "Remove the newly created job only if it is unchanged and has not run. This won’t stop work in progress."
        CronAction.SaveNotes -> "Replace the notes shared across runs of this job. Future runs can use this text."
        CronAction.ClearNotes -> "Permanently clear the notes shared across runs of this job."
    }

    fun parameters(profile: String): JSONObject {
        if (action.creating) return checkNotNull(draft).changes(null).put("agentId", profile)
        val target = checkNotNull(job)
        val request = JSONObject().put("id", checkNotNull(target.id))
        when (action) {
            CronAction.Edit, CronAction.Pause, CronAction.Resume -> {
                val patch = if (action == CronAction.Edit) checkNotNull(draft).changes(checkNotNull(target.draft))
                else JSONObject().put("enabled", action == CronAction.Resume)
                verifyCron(patch.length() > 0)
                request.put("patch", patch)
                target.revision?.let { request.put("expectedConfigRevision", it) }
            }
            CronAction.Run -> request.put("mode", "force")
            CronAction.Delete, CronAction.Undo -> Unit
            CronAction.SaveNotes, CronAction.ClearNotes -> {
                val note = checkNotNull(notes)
                request.put("content", if (action == CronAction.ClearNotes) JSONObject.NULL else note.text)
                request.put("expectedRevision", checkNotNull(note.original.revision))
            }
            else -> error("Missing action")
        }
        return request
    }

    fun appliesTo(current: CronJob, wallTime: Long): Boolean {
        if (job?.sameConfig(current) != true || !current.permits(action)) return false
        if (action == CronAction.Resume && current.rule is Rule.Once && current.rule.ms <= wallTime) return false
        return true
    }

    /** A positive transport response alone is insufficient evidence that the intended action happened. */
    fun receipt(response: JSONObject, profile: String): String? {
        if (response.hasValue("error") || response.hasValue("reason") && response.flag("ok") != true) return null
        val flags = listOf("ok", "success", "ran", "queued", "created", "removed", "updated")
        if (flags.any { response.has(it) && response.flag(it) != true }) return null
        if (response.has("job") && response.optJSONObject("job") == null) return null
        val returned = response.optJSONObject("job") ?: response
        if (!response.belongsTo(profile) || !returned.belongsTo(profile)) return null
        val id = returned.jobId()
        if (returned.hasValue("id") || returned.hasValue("jobId")) {
            if (id == null || !action.creating && id != job?.id) return null
        }
        if (response !== returned && (response.hasValue("id") || response.hasValue("jobId")) &&
            response.jobId() != id) return null
        val ok = response.flag("ok") == true
        return when (action) {
            CronAction.Create, CronAction.Copy -> id?.takeIf { it != job?.id }
            CronAction.Run -> job?.id?.takeIf { response.flag("ran") == true || response.flag("queued") == true }
            CronAction.Delete, CronAction.Undo -> job?.id?.takeIf { ok || response.flag("removed") == true }
            CronAction.Edit, CronAction.Pause, CronAction.Resume -> job?.id?.takeIf {
                ok || id == it || response.flag("updated") == true
            }
            CronAction.SaveNotes, CronAction.ClearNotes -> job?.id?.takeIf {
                ok || response.number("currentRevision") != null || response.optJSONObject("scratch") != null
            }
        }
    }

    fun matchesResult(fresh: CronJob): Boolean = when (action) {
        CronAction.Pause -> !fresh.enabled
        CronAction.Resume -> fresh.enabled
        CronAction.Run -> true
        CronAction.Create, CronAction.Copy, CronAction.Edit -> {
            val actual = fresh.draft
            val intended = draft
            if (actual == null || intended == null) false else {
                // The gateway can set the first interval anchor or default cron stagger at creation.
                val a = actual.timing.parse()
                val b = intended.timing.parse()
                val sameTime = when {
                    a is Rule.Interval && b is Rule.Interval -> a.everyMs == b.everyMs &&
                        (b.anchorMs == null || a.anchorMs == b.anchorMs)
                    a is Rule.Cron && b is Rule.Cron -> a.expr == b.expr && a.zone == b.zone &&
                        (b.staggerMs == null || a.staggerMs == b.staggerMs)
                    a is Rule.Once && b is Rule.Once -> a.ms == b.ms
                    else -> false
                }
                sameTime && actual.copy(timing = intended.timing) == intended
            }
        }
        else -> false
    }

    companion object {
        fun from(view: CronView, owner: CronOwner, action: CronAction, started: Long, now: Long): CronReview {
            verifyCron(view.allows(owner, action), ACCESS_CHANGED)
            val job = view.target(action)
            var draft: CronDraft? = null
            var notes: NoteForm? = null
            val differences = when (action) {
                CronAction.Create, CronAction.Copy, CronAction.Edit -> {
                    val form = view.form ?: throw CronProblem(JOB_CHANGED)
                    verifyCron(view.screen == CronScreen.Editor && form.action == action, JOB_CHANGED)
                    val checked = form.draft.validate(action.creating, job, now)
                    draft = checked
                    val before = if (action.creating) null else checkNotNull(job?.draft)
                    verifyCron(checked.changes(before).length() > 0, "Make a change before reviewing.")
                    checked.reviewFields(before)
                }
                CronAction.SaveNotes, CronAction.ClearNotes -> {
                    val note = view.notes ?: throw CronProblem(NOTES_CHANGED)
                    verifyCron(view.screen == CronScreen.Notes, NOTES_CHANGED)
                    if (action == CronAction.SaveNotes) note.original.validate(note.text)
                    else verifyCron(note.original.content.isNotEmpty() && !note.dirty,
                        "Discard the local draft before clearing shared notes.")
                    notes = note
                    listOf(ReviewField("Shared notes", note.original.content.ifEmpty { "Empty" },
                        if (action == CronAction.ClearNotes) "Empty" else note.text))
                }
                else -> {
                    verifyCron((view.screen == CronScreen.Detail || action == CronAction.Undo) && job != null, JOB_CHANGED)
                    val selected = checkNotNull(job)
                    if (action == CronAction.Resume && selected.rule is Rule.Once) {
                        verifyCron(selected.rule.ms > now, "Edit the one-time date before resuming this job.")
                    }
                    when (action) {
                        CronAction.Pause -> listOf(ReviewField("Automatic runs", "On", "Off"))
                        CronAction.Resume -> listOf(ReviewField("Automatic runs", "Off", "On"))
                        CronAction.Delete, CronAction.Undo -> listOf(ReviewField("Job", selected.title, "Permanently removed"))
                        else -> listOf(ReviewField("Manual run", null, "Once, as soon as the gateway is ready"))
                    }
                }
            }
            verifyCron(differences.isNotEmpty(), "Make a change before reviewing.")
            return CronReview(action, job, draft, notes, differences, started)
        }
    }
}
