package com.hqbot.android.services

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.LocalStore
import com.hqbot.android.digest
import com.hqbot.android.namesOf
import com.hqbot.android.saveChatRecord
import com.hqbot.android.storeDispatcher
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

/** Bind the recovery copy to the document it was typed over. A new gateway revision
 * with identical contents can carry a different edit policy. Never store the original. */
internal fun instructionFingerprint(text: InstructionsText) = with(text) {
    digest("$exists:$editable:$redacted:${revision.length}:$revision:$content")
}

internal class InstructionDraft(val original: String, val text: String) {
    fun conflicts(server: InstructionsText) = server.content != text && server.fingerprint != original
    fun canSave(server: InstructionsText) = server.editable && !server.redacted && text != server.content &&
        !conflicts(server) && instructionTextAllowed(text)
    fun encode(): JSONObject {
        require(original.matches(Regex("[a-f0-9]{64}")) && instructionTextAllowed(text))
        return JSONObject().put("original", original).put("text", text)
    }

    companion object {
        fun parse(json: JSONObject): InstructionDraft {
            val original = json.opt("original") as? String ?: error("Unreadable draft")
            val text = json.opt("text") as? String ?: error("Unreadable draft")
            require(original.matches(Regex("[a-f0-9]{64}")) && instructionTextAllowed(text))
            return InstructionDraft(original, text)
        }
    }
}

internal fun instructionTextAllowed(text: String) =
    text.length <= MAX_INSTRUCTIONS && '\u0000' !in text && masked(text) == text

/** UI edits enter the same serial IO queue as account removal. Dropping the page
 * does not cancel a pending save. No Bundle, saved instance state or sync upload. */
internal class InstructionBook(
    val account: String, private val store: LocalStore, private val writes: CoroutineScope,
) {
    private val entries = mutableMapOf<String, Entry>()
    private var active = true

    fun entry(profile: String): Entry {
        require(botId(profile))
        return entries.getOrPut(profile) { Entry(profile) }
    }

    fun close() { active = false }
    fun retire(profile: String) {
        entries.remove(profile)
        writes.launch { runCatching { store.saveChatRecord("$account/instructions/$profile", null) } }
    }

    suspend fun protectedProfiles(): Set<String> {
        val local = entries.filterValues { it.copy != null || it.writeFailed || it.readFailed }.keys.toSet()
        return local + withContext(storeDispatcher) {
            store.read("$account/instructions-index")?.namesOf("keys").orEmpty().filter {
                store.read("$account/instructions/$it") != null
            }
        }
    }

    inner class Entry internal constructor(private val profile: String) {
        private val path = "$account/instructions/$profile"
        private val attached get() = active && entries[profile] === this
        @Volatile private var sequence = 0L
        var copy by mutableStateOf<InstructionDraft?>(null)
            private set
        var ready by mutableStateOf(false)
            private set
        var readFailed by mutableStateOf(false)
            private set
        var writeFailed by mutableStateOf(false)
            private set
        var writing by mutableStateOf(false)
            private set

        suspend fun load() {
            if (ready || !attached) return
            readFailed = false
            try {
                val result = withContext(storeDispatcher) { store.read(path)?.let(InstructionDraft::parse) }
                if (!ready && attached) {
                    copy = result
                    ready = true
                }
            } catch (cancel: CancellationException) { throw cancel }
            catch (_: Exception) { if (!ready) readFailed = true }
        }

        fun keep(next: InstructionDraft?) {
            if (!ready || !attached) return
            if (next === copy && !writeFailed) return
            copy = next
            writeFailed = false
            writing = true
            val ticket = ++sequence
            writes.launch {
                // Conflate queued keystrokes while preserving ordering with sign-out.
                if (ticket != sequence) return@launch
                val saved = runCatching { store.saveChatRecord(path, next?.encode()) }.isSuccess
                withContext(Dispatchers.Main.immediate) {
                    if (ticket == sequence && attached) {
                        writing = false
                        writeFailed = !saved
                    }
                }
            }
        }
    }
}
