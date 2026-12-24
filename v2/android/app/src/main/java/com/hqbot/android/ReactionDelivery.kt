package com.hqbot.android

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** Write exactly once from a deliberate tap. Pending state is visual and never enters
 * the encrypted cache. A refusal or disconnect simply removes the pending chip. */
internal class ReactionDelivery(
    private val m: HqModel, private val scope: () -> CoroutineScope, private val cache: (ChatSnapshot) -> Unit
) {
    private data class Change(val row: Bubble, val preview: List<Reaction>)
    private val pending = mutableStateMapOf<String, Change>()
    private val unsupported = mutableStateMapOf<String, Boolean>()
    private val mirroring = mutableMapOf<String, String>()

    fun reset() { pending.clear(); unsupported.clear(); mirroring.clear() }

    private fun pendingFor(ref: ThreadRef, row: Bubble) = pending[ref.key]?.takeIf { it.row == row }
    fun visible(ref: ThreadRef, row: Bubble): List<Reaction> =
        pendingFor(ref, row)?.preview ?: row.displayReactions(m.prefs.child("reactions").text(ref.key + "/" + row.key))

    fun canOffer(row: Bubble): Boolean {
        val chat = m.chat ?: return false
        val ref = chat.thread
        val api = m.api ?: return false
        return api !is ClawGateway && m.currentGateway(api) && api.profile == ref.profile &&
            m.prefs.optBoolean("messageReactions") && unsupported[api.profile] != true &&
            m.loading[ref.key] != true && m.sending[ref.key] != true && ref.key !in pending && chat.canReact(row)
    }

    fun tap(row: Bubble, emoji: String?) {
        if (!canOffer(row) || emoji != null && emoji !in quickReactions) return
        val api = m.api ?: return
        val chat = m.chat ?: return
        val ref = chat.thread
        val prior = visible(ref, row)
        val sent = emoji?.takeUnless { glyph -> prior.any { it.mine && it.emoji == glyph } }
        val key = ref.key + "/" + row.key
        if (sent == null && row.reactions.none { it.mine } && m.prefs.child("reactions").has(key)) {
            m.setScoped("reactions", key, null)
            return
        }
        val action = Change(row, prior.applying(sent))
        pending[ref.key] = action
        scope().launch {
            try {
                if (!m.currentGateway(api) || m.chat != chat || m.api !== api) return@launch
                val result = if (api is DemoGateway) api.react(chat, row, sent)
                else withTimeout(10_000) { api.rpc("message.react", chat.reactionRequest(row, sent)) }
                if (!m.currentGateway(api) || pending[ref.key] !== action) return@launch
                val latest = m.chats[ref.key] ?: return@launch
                if (latest.runtime != chat.runtime || latest.generation != chat.generation ||
                    latest.subscription != chat.subscription || latest.replayEpoch != chat.replayEpoch)
                    throw GatewayError("This chat changed. Reopen it to see the latest reactions.")
                val updated = latest.withReactions(row, result)
                m.chats[ref.key] = updated
                if (m.prefs.child("reactions").has(key)) m.setScoped("reactions", key, null)
                cache(updated)
            } catch (e: Exception) {
                if (e is CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) throw e
                if (m.currentGateway(api)) {
                    if (e is GatewayError && e.code in listOf(404, -32601)) {
                        unsupported[api.profile] = true
                        m.notice = "This gateway doesn’t support message reactions."
                    } else m.notice = "Reaction not confirmed. Reopen the chat to check it."
                }
            } finally { if (pending[ref.key] === action) pending.remove(ref.key) }
        }
    }

    /** A default never overwrites a Bot preference. Only a person using the switch opts in
     * to mirroring, on that gateway and on a live chat for the selected Bot. */
    fun mirror() {
        val api = m.api as? HermesGateway ?: return
        val chat = m.chat ?: return
        val profile = api.profile
        val value = m.prefs.opt("messageReactions") as? Boolean ?: return
        if (!m.currentGateway(api) || chat.thread.profile != profile || chat.runtime.isBlank() ||
            m.prefs.child("reactionPolicies").opt(profile) == value || mirroring.containsKey(profile)) return
        val token = id()
        mirroring[profile] = token
        scope().launch {
            try {
                if (m.api !== api || m.chat?.runtime != chat.runtime || !m.currentGateway(api) ||
                    m.prefs.opt("messageReactions") != value) return@launch
                val response = withTimeout(10_000) {
                    api.rpc("config.set", obj("session_id" to chat.runtime, "key" to "display.message_reactions",
                        "value" to value.toString()))
                }
                if (m.currentGateway(api) && response.opt("ok") != false && response.opt("success") != false && response.isNull("error"))
                    m.setScoped("reactionPolicies", profile, value)
            } catch (e: Exception) {
                if (e is CancellationException && e !is kotlinx.coroutines.TimeoutCancellationException) throw e
                // Older gateways can still display transcript reactions. Never undo the local switch.
            } finally {
                if (mirroring[profile] == token) {
                    mirroring.remove(profile)
                    if (m.prefs.opt("messageReactions") != value && m.currentGateway(api)) mirror()
                }
            }
        }
    }
}
