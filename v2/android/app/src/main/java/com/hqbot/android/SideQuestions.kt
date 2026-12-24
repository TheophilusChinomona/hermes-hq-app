package com.hqbot.android

import androidx.compose.runtime.mutableStateMapOf
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal enum class SideKind(val title: String, val method: String, val event: String) {
    QUESTION("Side Question", "prompt.btw", "btw.complete"),
    BACKGROUND("Background task", "prompt.background", "background.complete")
}
internal data class SideRequest(val kind: SideKind, val text: String, val selection: String = "", val source: String = "")
internal fun parseSideRequest(text: String, claw: Boolean): SideRequest? {
    val match = Regex("""(?i)^/(btw|side|bg|background)(?:\s+([\s\S]*))?$""").matchEntire(text.trim()) ?: return null
    val command = match.groupValues[1].lowercase()
    val background = command == "bg" || command == "background"
    if (background && claw) return null
    return SideRequest(if (background) SideKind.BACKGROUND else SideKind.QUESTION,
        match.groupValues[2].trim(), source = text)
}

internal data class SideExchange(
    val id: String, val question: String, val kind: SideKind, val runtime: String, val answer: String = "",
    val task: String = "", val issue: String = "", val selection: String = "", val unread: Boolean = false
) {
    val pending get() = answer.isEmpty() && issue.isEmpty()
    override fun toString() = "SideExchange($kind, pending=$pending)"
}

private fun sideText(data: JSONObject, key: String) =
    (data.opt(key) as? String)?.trim()?.take(64000)?.let(::maskFields).orEmpty()

internal fun companionHistory(data: JSONObject, ref: ThreadRef, previous: List<SideExchange>): List<SideExchange> {
    if (!progressMatches(data, ref) || data.optJSONArray("exchanges") == null) throw statusError(409)
    val prior = previous.toMutableList()
    val confirmed = data.rows("exchanges").takeLast(24).mapNotNull { turn ->
        if (!progressMatches(turn, ref)) return@mapNotNull null
        val prompt = sideText(turn, "question")
        val answer = sideText(turn, "answer")
        if (prompt.isEmpty() || answer.isEmpty()) return@mapNotNull null
        val found = prior.indexOfFirst { it.question == prompt && it.answer == answer }
        if (found >= 0) prior.removeAt(found) else SideExchange(id(), prompt, SideKind.QUESTION, ref.sid, answer)
    }
    return (confirmed + prior.filter { it.issue.isNotEmpty() || it.pending }).takeLast(24)
}

internal fun companionParams(ref: ThreadRef, request: SideRequest? = null): JSONObject {
    if (ref.fresh || ref.protected && request != null) throw statusError(409)
    val params = obj("agentId" to ref.profile, "sessionKey" to ref.sid)
    if (request != null) {
        if (request.kind != SideKind.QUESTION || request.text.trim().length !in 1..400 || request.selection.length > 16000)
            throw GatewayError("Ask a question of up to 400 characters and select up to 16,000 characters.")
        params.put("question", request.text.trim())
        if (request.selection.isNotBlank()) params.put("selectionContext", request.selection.trim())
    }
    return params
}

/** Session-bound replies stay out of the main transcript. Receipt and event can arrive in either order. */
internal class SideDesk {
    val chats = mutableStateMapOf<String, List<SideExchange>>()
    val drafts = mutableStateMapOf<Pair<String, SideKind>, String>()
    private val early = linkedMapOf<Triple<String, SideKind, String>, Pair<String, String>>()
    fun clear() { chats.clear(); drafts.clear(); early.clear() }
    fun reset(key: String) {
        if (chats[key]?.any(SideExchange::pending) == true) return
        chats.remove(key)
        early.keys.removeAll { it.first == key }
    }
    fun markRead(key: String, kind: SideKind) {
        val rows = chats[key] ?: return
        if (rows.any { it.kind == kind && it.unread })
            chats[key] = rows.map { if (it.kind == kind) it.copy(unread = false) else it }
    }
    fun merge(key: String, rows: List<SideExchange>) {
        if (key !in chats && chats.size >= 80) {
            val first = chats.entries.firstOrNull { it.value.none(SideExchange::pending) }?.key ?: throw GatewayError("Finish a side question first.")
            reset(first)
        }
        val settled = rows.filterNot(SideExchange::pending).takeLast(24).toSet()
        chats[key] = rows.filter { it.pending || it in settled }
    }
    fun start(snapshot: ChatSnapshot, request: SideRequest): SideExchange {
        val key = snapshot.thread.key
        val question = request.text.trim()
        if (snapshot.thread.fresh || snapshot.thread.protected || snapshot.thread.archived || snapshot.runtime.isBlank())
            throw GatewayError("Open a saved, writable conversation first.")
        if (question.length !in 1..16000) throw GatewayError("Enter up to 16,000 characters.")
        val old = chats[key].orEmpty()
        if (old.any { it.kind == request.kind && it.pending }) throw GatewayError("Wait for the current answer before asking again.")
        val turn = SideExchange(id(), question, request.kind, snapshot.runtime, selection = request.selection)
        merge(key, old + turn)
        return turn
    }
    private fun update(key: String, id: String, change: (SideExchange) -> SideExchange) {
        val rows = chats[key] ?: return
        chats[key] = rows.map { if (it.id == id && it.pending) change(it) else it }
    }
    fun fail(key: String, id: String, notice: String = "Delivery unconfirmed. Check the result before asking again.") {
        update(key, id) { it.copy(issue = notice, unread = true) }
    }
    fun resolve(key: String, id: String, answer: String) {
        val clean = maskFields(answer.trim().take(64000))
        if (clean.isEmpty()) fail(key, id, "The Bot returned an empty answer.")
        else update(key, id) { it.copy(answer = clean, unread = true) }
    }
    fun acknowledge(key: String, turn: SideExchange, task: String) {
        if (task.isBlank() || task.length > 512 ||
            chats[key].orEmpty().any { it.kind == turn.kind && it.task == task && it.id != turn.id }) {
            fail(key, turn.id)
            return
        }
        update(key, turn.id) { it.copy(task = task) }
        val previous = early.remove(Triple(key, turn.kind, task))
        if (previous != null && (previous.first.isEmpty() || previous.first == turn.question)) resolve(key, turn.id, previous.second)
        early.keys.removeAll { it.first == key && it.second == turn.kind }
    }
    fun event(snapshot: ChatSnapshot, event: GatewayEvent): Boolean {
        val kind = SideKind.entries.firstOrNull { event.name == it.event } ?: return false
        val ref = snapshot.thread
        if (event.session.isEmpty() || event.session !in setOf(snapshot.runtime, ref.sid)) return true
        val data = event.payload
        if (data.has("profile") && data.opt("profile") != ref.profile ||
            data.has("subscription_id") && snapshot.subscription.isNotEmpty() && data.opt("subscription_id") != snapshot.subscription) return true
        val task = (data.opt("task_id") as? String)?.takeIf { it.isNotBlank() && it.length <= 512 } ?: return true
        val question = (data.opt("question") as? String)?.trim().orEmpty()
        if (question.length > 16000) return true
        val rows = chats[ref.key].orEmpty()
        val turn = rows.singleOrNull { it.kind == kind && it.runtime == snapshot.runtime && it.pending &&
            (question.isEmpty() || it.question == question) } ?: return true
        if (turn.task == task) resolve(ref.key, turn.id, sideText(data, "text"))
        else if (turn.task.isEmpty() && rows.none { it.task == task }) {
            if (early.size >= 16) early.remove(early.keys.first())
            early[Triple(ref.key, kind, task)] = question to sideText(data, "text")
        }
        return true
    }

    fun submit(scope: CoroutineScope, api: MobileGateway, snapshot: ChatSnapshot, request: SideRequest, valid: () -> Boolean) {
        if (!valid()) throw statusError(409)
        val ref = snapshot.thread
        val clawParams = if (api is ClawGateway) companionParams(ref, request) else null
        if (api is ClawGateway && !api.canSide(ref, "ask")) throw statusError(403)
        if (api.profile != ref.profile) throw statusError(409)
        val turn = start(snapshot, request)
        val key = ref.key
        drafts.remove(key to turn.kind)
        scope.launch {
            try {
                if (!valid()) { fail(key, turn.id, "The chat changed. Nothing was sent."); return@launch }
                when (api) {
                    is DemoGateway -> {
                        delay(320)
                        if (valid()) resolve(key, turn.id, if (turn.kind == SideKind.QUESTION)
                            "A sample answer from this chat. Your main conversation is unchanged."
                            else "Sample task complete. No outside work was started.")
                        else fail(key, turn.id)
                    }
                    is ClawGateway -> {
                        val result = api.sideCall(ref, "ask", checkNotNull(clawParams))
                        if (valid() && progressMatches(result, ref)) resolve(key, turn.id, sideText(result, "answer"))
                        else fail(key, turn.id)
                    }
                    else -> {
                        val text = if (turn.selection.isEmpty()) turn.question
                            else "> " + turn.selection.replace("\n", "\n> ") + "\n\n" + turn.question
                        val reply = api.rpc(turn.kind.method, obj("session_id" to turn.runtime, "text" to text))
                        if (!valid()) { fail(key, turn.id); return@launch }
                        acknowledge(key, turn, (reply.opt("task_id") as? String).orEmpty())
                        if (chats[key]?.any { it.id == turn.id && it.pending } == true) {
                            delay(15 * 60 * 1000L)
                            fail(key, turn.id, "No reply confirmed. Check the gateway before asking again.")
                        }
                    }
                }
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) {
                fail(key, turn.id, if (e is GatewayError && e.code in setOf(400, 403, 404, -32601, -32602))
                    e.notice() else "Delivery unconfirmed. Check for a reply before asking again.")
            }
        }
    }
}
