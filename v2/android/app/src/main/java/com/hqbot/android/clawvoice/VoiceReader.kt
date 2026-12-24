package com.hqbot.android.clawvoice

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** The only reads are the empty-parameter queries advertised for this connection. */
internal class VoiceReader(private val link: VoiceLink, private val active: () -> Boolean) {
    private val owner = link.owner
    private val slots = Semaphore(3)

    private suspend fun checkAccess() {
        currentCoroutineContext().ensureActive()
        if (!active() || !link.current() || !owner.available) throw VoiceAccessChanged()
    }

    suspend fun load(reads: Set<VoiceRead> = owner.reads): VoiceSnapshot = coroutineScope {
        checkAccess()
        if (!owner.reads.containsAll(reads)) throw VoiceAccessChanged()
        val failed = mutableSetOf<VoiceRead>()
        fun <T : Any> section(method: VoiceRead, project: (JSONObject) -> T) = async {
            if (method !in reads) return@async null
            try {
                slots.withPermit {
                    checkAccess()
                    val reply = withTimeout(12_000L) { link.read(method) }
                    checkAccess()
                    val result = withContext(Dispatchers.Default) {
                        reply.checkVoiceEnvelope(owner, routing = method == VoiceRead.Routing)
                        project(reply)
                    }
                    checkAccess()
                    result
                }
            } catch (changed: VoiceAccessChanged) {
                throw changed
            } catch (failure: Exception) {
                if (failure is CancellationException && failure !is TimeoutCancellationException) throw failure
                checkAccess()
                synchronized(failed) { failed.add(method) }
                null
            }
        }

        val speech = section(VoiceRead.Speech, JSONObject::speechStatus)
        val catalog = section(VoiceRead.Catalog, JSONObject::talkCatalog)
        val talk = section(VoiceRead.Talk, JSONObject::talkSettings)
        val live = section(VoiceRead.Live, JSONObject::liveVoice)
        val wake = section(VoiceRead.Wake, JSONObject::wakeWords)
        val routing = section(VoiceRead.Routing, JSONObject::wakeRouting)
        val config = section(VoiceRead.Config, JSONObject::savedVoice)
        val snapshot = VoiceSnapshot(
            speech.await(), catalog.await(), talk.await(), live.await(), wake.await(), routing.await(),
            config.await(), failed.toSet(),
        )
        checkAccess()
        snapshot
    }
}
