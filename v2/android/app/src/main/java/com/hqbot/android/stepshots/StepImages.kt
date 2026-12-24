package com.hqbot.android.stepshots

import com.hqbot.android.HqApi
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

private val botId = Regex("[A-Za-z0-9][A-Za-z0-9_.-]{0,127}")
private val sessionKey = Regex("[A-Za-z0-9_][A-Za-z0-9_.:+-]{0,511}")
private fun chatId(value: String) = sessionKey.matches(value) &&
    value != "draft-new" && !value.startsWith("room:")

/** A different client, even for the same account name, needs a fresh public history. */
internal class StepOwner(api: HqApi, val stored: String, val runtime: String) {
    private val client = WeakReference(api)
    val account = api.accountId
    val profile = api.profile
    val demo = api.demo
    private val readOnly = api.readOnly

    fun matches(api: HqApi, sessionId: String, runtimeId: String): Boolean =
        client.get() === api && api.accountId == account && api.profile == profile &&
            api.demo == demo && api.readOnly == readOnly && stored == sessionId && runtime == runtimeId &&
            (demo || account.isNotBlank() && botId.matches(profile) && !profile.equals("all", true) &&
                profile in api.profiles && chatId(stored) && (runtime.isEmpty() || chatId(runtime)))
}

internal sealed interface StepSource {
    class File(val path: String) : StepSource
    class Inline(val data: String) : StepSource
    enum class Example : StepSource { Guide, Checklist }
    data object Expired : StepSource
}

/**
 * An opaque, revocable reference to one completed public call. Keep the returned instance on
 * that call's in-memory detail only. Neither file names nor tool output belong in UI state logs.
 */
class StepImage private constructor(
    internal val owner: StepOwner,
    val callId: String,
    val admissionId: String?,
    val toolName: String,
    val caption: String,
    val capturedAtMillis: Long?,
    source: StepSource,
) {
    internal val listKey = nextKey.incrementAndGet()
    private val evidence = MutableStateFlow<StepSource?>(source)
    internal val changes: StateFlow<StepSource?> get() = evidence
    internal val source get() = evidence.value
    val expired: Boolean get() = source === StepSource.Expired
    val available: Boolean get() = source != null
    internal val inlineChars get() = (source as? StepSource.Inline)?.data?.length ?: 0

    internal fun revoke() { evidence.value = null }
    internal fun expire(proof: StepSource) { evidence.compareAndSet(proof, StepSource.Expired) }

    internal fun sameSource(other: StepSource): Boolean = when (other) {
        is StepSource.File -> (source as? StepSource.File)?.path == other.path
        is StepSource.Inline -> (source as? StepSource.Inline)?.data == other.data
        else -> source === other
    }

    override fun toString() = "StepImage"

    internal companion object {
        // Even callers in the host module cannot construct an image from a free-form file or URI.
        fun fromResult(
            owner: StepOwner, row: JSONObject, live: Boolean, run: String?, name: String, priorAction: String?,
        ): StepImage? {
            if (owner.demo || !row.belongs(owner, live) || !row.publicResult() || !isScreenTool(name)) return null
            if ((!row.isNull("name") || !row.isNull("tool_name")) && row.screenTool() != name) return null
            if (!live || !row.isNull("role")) {
                if (row.opt("role") != "tool" && row.opt("role") != "function") return null
            }
            val id = row.callId() ?: return null
            val source = row.screenshot(owner, live, name) ?: return null
            val action = if (row.has("display_content")) null else row.action() ?: priorAction
            return StepImage(owner, id, run, name, stepCaption(name, action), row.timeMillis(live), source)
        }

        fun examples(owner: StepOwner): List<StepImage> {
            if (!owner.demo) return emptyList()
            val now = System.currentTimeMillis()
            return listOf(
                StepImage(owner, "demo-guide", null, "browser_navigate", "Opened a field guide",
                    now - 120_000, StepSource.Example.Guide),
                StepImage(owner, "demo-checklist", null, "computer_use", "Reviewed a packing list",
                    now - 360_000, StepSource.Example.Checklist),
                StepImage(owner, "demo-expired", null, "browser_screenshot", "Looked at the page",
                    now - 86_400_000, StepSource.Expired),
            )
        }
    }
}

private val nextKey = AtomicLong()
internal const val GALLERY_LIMIT = 20
internal const val STEP_LIMIT = 400
private const val INLINE_BUDGET = 8 * 1024 * 1024 // UTF-16 characters across the whole chat.
private const val PENDING_LIMIT = 128

internal fun visibleSteps(
    api: HqApi, sessionId: String, runtimeId: String, steps: List<StepImage>, initial: StepImage?,
): List<StepImage> = steps.asSequence()
    .filter { (initial == null || it === initial) && it.available && it.owner.matches(api, sessionId, runtimeId) }
    .distinct().take(GALLERY_LIMIT).toList()

/**
 * Use one instance per authorized chat and replay generation. Feed public history oldest first,
 * then live events on the same serial queue. Publish [steps] after each batch, including removals.
 * [clear] retires this parser and revokes references still held by a tool detail.
 * No method here fetches any content.
 */
class StepImageParser(
    private val api: HqApi,
    sessionId: String,
    runtimeId: String,
    private val executionGeneration: Long? = null,
) {
    private val owner = StepOwner(api, sessionId, runtimeId)
    private val images = StepImage.examples(owner).asReversed().toMutableList()
    private var retired = false
    private class Start(val name: String, val action: String?, val run: String?)
    private val starts = linkedMapOf<String, Start?>()

    /** Newest first. Computer shows 20. An older result can still open its own retained reference. */
    val steps: List<StepImage>
        get() = if (current()) images.asReversed().sortedByDescending { it.capturedAtMillis } else emptyList()

    fun clear() {
        retired = true
        images.forEach { it.revoke() }
        images.clear()
        starts.clear()
    }

    private fun current(): Boolean {
        if (retired) return false
        if (owner.matches(api, owner.stored, owner.runtime)) return true
        clear()
        return false
    }

    /** Pass only rows of the verified stored-session response, before truncation for display. */
    fun history(row: JSONObject): StepImage? {
        if (!current() || owner.demo || !row.belongs(owner, live = false)) return null
        when (row.opt("role")) {
            "assistant" -> {
                val calls = row.optJSONArray("tool_calls") ?: return null
                val visible = row.publicResult() && !row.has("display_content")
                for (i in 0 until minOf(calls.length(), PENDING_LIMIT)) {
                    val call = calls.optJSONObject(i) ?: continue
                    val id = call.identifier("id") ?: continue
                    val fn = call.optJSONObject("function") ?: call
                    val allowed = visible && call.publicResult() && fn.publicResult() &&
                        call.belongs(owner, false) && fn.belongs(owner, false) &&
                        !call.has("display_content") && !fn.has("display_content")
                    start(id, fn, row.runId(), allowed)
                }
            }
            "tool", "function" -> return complete(row, live = false)
            "user", "system" -> starts.clear()
        }
        return null
    }

    /** Use this overload for raw public envelopes. A Bot name alone never identifies a live chat. */
    fun event(envelope: JSONObject): StepImage? {
        if (!current() || owner.demo || owner.runtime.isEmpty() ||
            !envelope.belongs(owner, true, executionGeneration) ||
            envelope.identifier("session_id", "sid", "runtime_session_id") != owner.runtime ||
            envelope.has("role")) return null
        val type = envelope.opt("type") as? String ?: return null
        val payload = envelope.optJSONObject("payload") ?: return null
        if (!envelope.publicResult(completed = type != "tool.start") || envelope.has("display_content")) {
            if (type == "tool.start" || type == "tool.complete") receive("tool.failed", payload, envelope.runId())
            return null
        }
        return receive(type, payload, envelope.runId())
    }

    /** Only for payloads the parent already routed to this exact account, runtime and generation. */
    fun event(type: String, payload: JSONObject): StepImage? {
        if (!current() || owner.demo || owner.runtime.isEmpty()) return null
        return receive(type, payload, null)
    }

    private fun receive(type: String, row: JSONObject, run: String?): StepImage? {
        if (!row.belongs(owner, true, executionGeneration)) return null
        if (run != null && row.runId()?.let { it != run } == true) return null
        if (type == "message.start" || type == "message.complete") starts.clear()
        if (!row.isNull("role") && row.opt("role") !in listOf("tool", "function")) return null
        when (type) {
            "tool.start" -> start(row.callId() ?: return null, row, row.runId() ?: run,
                row.publicResult(completed = false) && !row.has("display_content"))
            "tool.complete" -> return complete(row, live = true, envelopeRun = run)
            "tool.error", "tool.failed", "tool.cancelled" -> row.callId()?.let {
                withhold(it, row.runId() ?: run)
                start(it, row, run, false)
            }
        }
        return null
    }

    private fun start(id: String, row: JSONObject, run: String?, allowed: Boolean) {
        if (starts.size >= PENDING_LIMIT && id !in starts) starts.remove(starts.keys.first())
        val name = row.screenTool()
        val old = starts[id]
        starts[id] = if (!allowed || name == null ||
            id in starts && (old == null || old.name != name || old.run != run)) null
        else Start(name, row.action(), run)
    }

    private fun withhold(id: String, run: String?) {
        images.removeAll { item ->
            val matches = item.callId == id &&
                (run == null || item.admissionId == null || item.admissionId == run)
            if (matches) item.revoke()
            matches
        }
    }

    private fun complete(row: JSONObject, live: Boolean, envelopeRun: String? = null): StepImage? {
        val id = row.callId() ?: return null
        val start = starts[id]
        val run = row.runId() ?: envelopeRun ?: start?.run
        if (start?.run != null && run != start.run) return null
        if (id in starts && start == null) {
            withhold(id, run)
            return null
        }
        starts.remove(id)
        val name = if (row.isNull("name") && row.isNull("tool_name")) start?.name else row.screenTool()
        if (name == null || start != null && name != start.name) {
            if (!row.publicResult() || row.has("display_content")) withhold(id, run)
            return null
        }

        val prior = images.filter { it.callId == id &&
            (run == null || it.admissionId == null || it.admissionId == run) }
        if (prior.size > 1) {
            if (!row.publicResult() || row.has("display_content")) withhold(id, run)
            return null
        }
        val old = prior.singleOrNull()
        val image = StepImage.fromResult(owner, row, live, run, name, start?.action)
        if (old != null) {
            val source = image?.source
            val same = old.toolName == name && source != null && (old.expired || old.sameSource(source))
            if (same && (old.admissionId != null || run == null)) return old
            // An unnamed replay cannot replace a different result already tied to a specific turn.
            if (source != null && old.admissionId != null && run == null) return null
            old.revoke()
            images.remove(old)
        }
        if (image == null) return null
        images.add(image)
        while (images.size > STEP_LIMIT || images.sumOf { it.inlineChars } > INLINE_BUDGET) {
            val candidates = if (images.size > STEP_LIMIT) images else images.filter { it.inlineChars > 0 }
            val oldest = candidates.minBy { it.capturedAtMillis ?: 0L }
            oldest.revoke()
            images.remove(oldest)
        }
        return image.takeIf { it.available }
    }
}
