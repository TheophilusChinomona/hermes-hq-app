package com.hqbot.android.clawvoice

import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.job
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

internal enum class VoiceWork(val message: String) {
    Loading("Loading voice settings…"),
    Checking("Checking the latest settings…"),
    Sending("Sending the reviewed change…"),
    Verifying("Checking what the gateway saved…"),
}

internal enum class VoiceNotice(val message: String, val problem: Boolean = true) {
    Access("This connection or profile changed. Reopen Voice on the current gateway."),
    Failed("Couldn’t load voice settings. Check the connection and refresh."),
    Changed("The latest settings didn’t match this review or couldn’t be checked. No change was sent. Refresh before editing."),
    Expired("The review expired. Check the details and review again."),
    Unconfirmed("The change couldn’t be confirmed. Refresh to check the gateway before making another change. Nothing will be resent."),
    Saved("The gateway confirmed the new defaults.", false),
    Live("The active Talk voice was updated.", false),
    Wake("The gateway confirmed the wake words.", false),
    Restored("The gateway confirmed its default wake words.", false),
}

internal class VoiceReview(val draft: VoiceDraft, val started: Long)

internal data class VoiceView(
    val snapshot: VoiceSnapshot? = null,
    val draft: VoiceDraft? = null,
    val review: VoiceReview? = null,
    val acknowledged: Boolean = false,
    val work: VoiceWork? = null,
    val notice: VoiceNotice? = null,
    val stale: Boolean = false,
) {
    val busy get() = work != null
    fun editable(owner: VoiceOwner): Boolean = !busy && !stale && review == null &&
        draft != null && snapshot === draft.base && draft.base.editable(draft.area, owner)
}

/**
 * A synchronous, one-use handoff during submit. There is no raw RPC constructor, configurable
 * path, or reusable JSON payload. The host checks the connection again where it sends.
 */
internal class ReviewedVoice private constructor(
    private val draft: VoiceDraft,
    private val authorized: () -> Boolean,
) {
    val method: String = draft.area.action.method
    private val open = AtomicBoolean(true)
    private val consumed = AtomicBoolean(false)

    fun consume(): JSONObject {
        check(open.compareAndSet(true, false) && authorized()) { "Voice review is no longer valid." }
        val params = when (draft.area) {
            VoiceArea.Live -> JSONObject().put("voice", draft.text.trim())
            VoiceArea.Wake -> JSONObject().put("triggers", JSONArray(draft.wake.words))
            VoiceArea.Speech, VoiceArea.Talk -> defaults()
        }
        check(authorized()) { "Voice review is no longer valid." }
        consumed.set(true)
        return params
    }

    private fun defaults(): JSONObject {
        val section = JSONObject()
        val realtime = JSONObject()
        for ((field, value) in draft.changes) {
            check(field.area == draft.area)
            val target = if (field.realtime) realtime else section
            target.put(field.key, if (value.isEmpty()) JSONObject.NULL else value)
        }
        if (realtime.length() > 0) section.put("realtime", realtime)
        check(section.length() > 0)
        val speech = draft.area == VoiceArea.Speech
        val raw = JSONObject().put(if (speech) "tts" else "talk", section)
        return JSONObject()
            .put("baseHash", requireNotNull(draft.base.config?.hash))
            .put("raw", raw.toString())
            .put("note", if (speech) "HQ Bot · Change spoken replies" else "HQ Bot · Configure Talk")
    }

    /** UI events run on the main dispatcher. The host may consume on its transport dispatcher. */
    internal class Session(
        private val link: VoiceLink,
        private val now: () -> Long = { System.nanoTime() / 1_000_000L },
    ) {
        val owner = link.owner
        private val mutable = MutableStateFlow(VoiceView())
        val state = mutable.asStateFlow()
        private var view: VoiceView
            get() = mutable.value
            set(value) { mutable.value = value }

        @Volatile private var generation = 0L
        @Volatile private var resumed = false
        @Volatile private var closed = false

        private fun attached(ticket: Long) = resumed && !closed && generation == ticket
        private fun current(ticket: Long) = attached(ticket) && link.current()
        private fun reader(ticket: Long) = VoiceReader(link) { attached(ticket) }
        private fun timely(review: VoiceReview) = now() - review.started in 0L..REVIEW_MS

        private fun active(ticket: Long = generation): Boolean {
            if (!attached(ticket)) return false
            if (link.current() && owner.available) return true
            view = VoiceView(notice = VoiceNotice.Access)
            return false
        }

        fun resume() {
            if (!closed) resumed = true
        }

        fun pause() {
            if (!resumed || closed) return
            resumed = false
            generation++
            val interrupted = view.work == VoiceWork.Sending || view.work == VoiceWork.Verifying
            view = if (interrupted) uncertain() else view.copy(review = null, acknowledged = false, work = null)
        }

        fun close() {
            closed = true
            resumed = false
            generation++
            view = VoiceView()
        }

        private fun uncertain() = view.copy(
            work = null, review = null, acknowledged = false, stale = true, notice = VoiceNotice.Unconfirmed,
        )

        suspend fun refresh(discard: Boolean = false) {
            if (!active() || view.busy || view.review != null || view.draft?.changed == true && !discard) return
            val ticket = ++generation
            val area = view.draft?.area
            view = view.copy(work = VoiceWork.Loading, notice = null)
            try {
                val result = reader(ticket).load()
                if (!active(ticket)) return
                if (result.failures.containsAll(owner.reads)) {
                    view = view.copy(work = null, notice = VoiceNotice.Failed, stale = true)
                } else {
                    view = VoiceView(result, area?.let { VoiceDraft.open(result, it) })
                }
            } catch (failure: Exception) {
                if (active(ticket)) view = if (failure is VoiceAccessChanged) VoiceView(notice = VoiceNotice.Access)
                else view.copy(work = null, notice = VoiceNotice.Failed, stale = true)
                if (failure is CancellationException) currentCoroutineContext().ensureActive()
            }
        }

        fun open(base: VoiceSnapshot, area: VoiceArea) {
            if (!active() || view.busy || view.review != null || view.snapshot !== base ||
                view.draft?.changed == true || !area.visible(owner)) return
            view = view.copy(draft = VoiceDraft.open(base, area), notice = view.notice?.takeIf { it.problem })
        }

        fun leave(discard: Boolean = false) {
            if (view.busy || view.review != null || view.draft?.changed == true && !discard) return
            view = view.copy(draft = null)
        }

        // Input methods can report several edits in one display frame. Apply them to the
        // same open editor only. A review still requires the exact visible draft instance.
        private fun editor(drawn: VoiceDraft): VoiceDraft? {
            if (!active() || !view.editable(owner)) return null
            return view.draft?.takeIf { it.editor === drawn.editor }
        }

        fun setField(draft: VoiceDraft, field: VoiceField, input: String) {
            val latest = editor(draft) ?: return
            if (field.area != latest.area || input.length > 256) return
            view = view.copy(draft = latest.withField(field, input), notice = null)
        }

        fun setText(draft: VoiceDraft, input: String) {
            val latest = editor(draft) ?: return
            val limit = when (latest.area) {
                VoiceArea.Live -> 256
                VoiceArea.Wake -> MAX_WAKE_INPUT
                else -> return
            }
            if (input.length > limit) return
            view = view.copy(draft = latest.withText(input), notice = null)
        }

        fun review(draft: VoiceDraft) {
            if (editor(draft) !== draft || !draft.changed || draft.problem != null) return
            view = view.copy(review = VoiceReview(draft, now()), acknowledged = false, notice = null)
        }

        fun acknowledge(review: VoiceReview, checked: Boolean) {
            if (!active() || view.review !== review) return
            if (!timely(review)) expire(review) else view = view.copy(acknowledged = checked)
        }

        fun expire(review: VoiceReview) {
            if (view.review === review) {
                view = view.copy(review = null, acknowledged = false, notice = VoiceNotice.Expired)
            }
        }

        fun dismiss(review: VoiceReview) {
            if (view.review === review) view = view.copy(review = null, acknowledged = false)
        }

        fun stopWaiting() {
            val work = view.work ?: return
            generation++
            view = if (work == VoiceWork.Sending || work == VoiceWork.Verifying) uncertain()
                else view.copy(work = null)
        }

        suspend fun confirm(review: VoiceReview) {
            currentCoroutineContext().ensureActive()
            val start = view
            val draft = review.draft
            val area = draft.area
            if (!active() || start.review !== review || !start.acknowledged || start.busy || start.stale ||
                start.draft !== draft || start.snapshot !== draft.base || !draft.base.editable(area, owner) ||
                !draft.changed || draft.problem != null) return
            if (!timely(review)) {
                expire(review)
                return
            }
            // Take the review off screen before the first suspension. A second tap has no authority.
            if (!mutable.compareAndSet(start, start.copy(review = null, acknowledged = false, work = VoiceWork.Checking))) return
            val ticket = ++generation
            var submitted = false
            try {
                val reader = reader(ticket)
                val checkedAt = now()
                val fresh = withTimeout(PREFLIGHT_MS) { reader.load(area.reads(owner)) }
                if (!active(ticket)) return
                if (!timely(review) || now() - checkedAt !in 0L..PREFLIGHT_MS || !fresh.editable(area, owner) ||
                    fresh.relevant(area) != draft.base.relevant(area)) {
                    view = view.copy(work = null, notice = VoiceNotice.Changed, stale = true)
                    return
                }
                view = view.copy(work = VoiceWork.Sending)
                val confirmation = withTimeout(35_000L) {
                    val job = currentCoroutineContext().job
                    val authorized = {
                        job.isActive && current(ticket) && timely(review) && now() - checkedAt in 0L..PREFLIGHT_MS &&
                            owner.allows(area) && view.draft === draft && view.work == VoiceWork.Sending
                    }
                    check(authorized())
                    val request = ReviewedVoice(draft, authorized)
                    submitted = true
                    val reply = try {
                        link.submit(request)
                    } finally {
                        request.open.set(false)
                    }
                    check(request.consumed.get() && current(ticket))
                    VoiceConfirmation.accept(owner, draft, reply)
                }
                if (!active(ticket)) return
                view = view.copy(work = VoiceWork.Verifying)
                val after = reader.load()
                if (!active(ticket)) return
                if (!after.editable(area, owner) || !confirmation.matches(after)) {
                    view = uncertain()
                    return
                }
                val saved = when (area) {
                    VoiceArea.Speech, VoiceArea.Talk -> VoiceNotice.Saved
                    VoiceArea.Live -> VoiceNotice.Live
                    VoiceArea.Wake -> if (draft.wake.restoreDefaults) VoiceNotice.Restored else VoiceNotice.Wake
                }
                view = VoiceView(after, VoiceDraft.open(after, area), notice = saved)
            } catch (failure: Exception) {
                if (active(ticket)) view = when {
                    submitted -> uncertain()
                    failure is VoiceAccessChanged -> VoiceView(notice = VoiceNotice.Access)
                    else -> view.copy(work = null, stale = true, notice = VoiceNotice.Changed)
                }
                if (failure is CancellationException) currentCoroutineContext().ensureActive()
            }
        }

        companion object {
            const val REVIEW_MS = 120_000L
            const val PREFLIGHT_MS = 15_000L
        }
    }
}
