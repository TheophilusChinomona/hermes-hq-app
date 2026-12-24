package com.hqbot.android.clawvoice

import org.json.JSONObject

/** A successful transport response alone isn't proof. Check any echoed values too, then
 * compare a separate read of the original target against the reviewed settings. */
internal class VoiceConfirmation private constructor(
    private val draft: VoiceDraft,
    private val revision: String? = null,
    private val restored: List<String>? = null,
) {
    fun matches(after: VoiceSnapshot): Boolean {
        val before = draft.base
        return when (draft.area) {
            VoiceArea.Wake -> after.triggers == (restored ?: draft.wake.words) && before.routing == after.routing
            VoiceArea.Live -> {
                val current = VoiceDraft.open(after, VoiceArea.Live)
                after.live != null && after.live == before.live?.copy(voice = draft.text.trim()) &&
                    current.providerId == draft.providerId && current.model == draft.model
            }
            VoiceArea.Speech, VoiceArea.Talk -> {
                val config = after.config ?: return false
                val previous = before.config ?: return false
                if (config.hash == null || config.hash == previous.hash || config.source != previous.source ||
                    revision != null && revision != config.hash) return false
                val expected = previous.fields.toMutableMap()
                for ((field, value) in draft.changes) {
                    if (value.isEmpty()) expected.remove(field) else expected[field] = value
                }
                config.fields == expected && config.legacyEnabled == previous.legacyEnabled
            }
        }
    }

    companion object {
        fun accept(owner: VoiceOwner, draft: VoiceDraft, reply: JSONObject): VoiceConfirmation {
            reply.checkVoiceEnvelope(owner)
            val ok = reply.opt("ok") == true || reply.opt("applied") == true || reply.opt("success") == true
            return when (draft.area) {
                VoiceArea.Speech, VoiceArea.Talk -> {
                    val before = requireNotNull(draft.base.config?.hash)
                    val hash = reply.voiceHash()
                    require(ok || hash != null)
                    require(!reply.has("hash") || hash != null && hash != before)
                    require(!reply.has("baseHash") || reply.opt("baseHash") == before)
                    VoiceConfirmation(draft, revision = hash)
                }
                VoiceArea.Live -> {
                    val live = requireNotNull(draft.base.live)
                    val echoed = reply.has("voice") || reply.has("speakerVoice")
                    require(ok || echoed)
                    if (echoed) require(reply.liveVoice().voice == draft.text.trim())
                    require(!reply.has("provider") || reply.opt("provider") == live.provider)
                    require(!reply.has("model") || reply.opt("model") == live.model)
                    require(!reply.has("sessionId") || reply.opt("sessionId") == live.sessionId)
                    VoiceConfirmation(draft)
                }
                VoiceArea.Wake -> {
                    val echoed = if (reply.has("triggers")) reply.wakeWords() else null
                    require(ok || echoed != null)
                    if (draft.wake.restoreDefaults) {
                        // The gateway may replace [] with its actual defaults. Only its explicit echo
                        // and a matching fresh read can identify a nonempty restored list.
                        VoiceConfirmation(draft, restored = echoed ?: emptyList())
                    } else {
                        require(echoed == null || echoed == draft.wake.words)
                        VoiceConfirmation(draft)
                    }
                }
            }
        }
    }
}
