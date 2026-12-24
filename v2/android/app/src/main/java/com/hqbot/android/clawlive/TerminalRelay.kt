package com.hqbot.android.clawlive

import com.hqbot.android.TerminalBuffer
import com.hqbot.android.maskFields
import kotlinx.coroutines.channels.Channel
import org.json.JSONObject
import java.io.Closeable
import java.util.concurrent.atomic.AtomicBoolean

internal sealed interface ShellChunk {
    class Bytes(val data: String, val end: Long?) : ShellChunk
    class Exit(val detached: Boolean) : ShellChunk
}

private fun JSONObject.position(): Long? {
    if (isNull("seq")) return null
    val offset = opt("seq") as? Number ?: error("Missing terminal offset")
    val position = offset.toLong()
    check(position in 0..9_007_199_254_740_991L && position.toDouble() == offset.toDouble())
    return position
}

/** A bounded private channel, independent of the chat event bus. Nothing is replayed on reconnect. */
internal class TerminalRelay {
    private var subscription: Subscription? = null
    inner class Subscription(val epoch: Long, val id: String, val agent: String) : Closeable {
        val packets = Channel<ShellChunk>(capacity = 96)
        val lost = AtomicBoolean(false)
        fun dropped() { lost.set(true); close() }
        override fun close() {
            synchronized(this@TerminalRelay) { if (subscription === this) subscription = null }
            packets.cancel()
        }
    }

    @Synchronized fun open(epoch: Long, id: String, agent: String): Subscription {
        require(liveKey(id) != null)
        subscription?.close()
        return Subscription(epoch, id, agent).also { subscription = it }
    }

    @Synchronized fun clear(epoch: Long) {
        subscription?.takeIf { it.epoch == epoch }?.close()
    }

    @Synchronized fun receive(epoch: Long, name: String, payload: JSONObject) {
        val sink = subscription ?: return
        val id = payload.opt("sessionId") ?: payload.opt("id")
        if (sink.epoch != epoch || sink.id != id || !payload.publicLive() ||
            (!payload.isNull("agentId") && payload.opt("agentId") != sink.agent)) return
        val packet = when (name) {
            "terminal.exit" -> ShellChunk.Exit(payload.opt("reason") == "detached")
            "terminal.data" -> {
                val data = (payload.opt("data") ?: payload.opt("chunk")) as? String ?: return
                if (data.length > 65_536) return sink.dropped()
                val end = try { payload.position() } catch (_: Exception) { return sink.dropped() }
                ShellChunk.Bytes(data, end)
            }
            else -> return
        }
        if (sink.packets.trySend(packet).isFailure) sink.dropped()
    }
}

/** The gateway reports cumulative UTF-16 ends. Screen bytes are UTF-8. */
internal class TerminalTape(initial: JSONObject, sessionId: String) {
    private var end = initial.position()
    private val buffer = TerminalBuffer(initial.optInt("cols", 80), initial.optInt("rows", 24))
    init {
        check(initial.isNull("sessionId") || initial.opt("sessionId") == sessionId)
        val text = if (initial.isNull("buffer")) "" else initial.get("buffer") as String
        check(text.length <= 1_048_576)
        buffer.reset()
        buffer.receive(text.toByteArray())
    }
    fun append(chunk: ShellChunk.Bytes): Boolean {
        val expected = end
        val seq = chunk.end
        var data = chunk.data
        if (seq != null) {
            check(seq >= data.length)
            if (expected != null) {
                if (seq <= expected) return false
                val start = seq - data.length
                check(start <= expected) { "Some terminal output was missed." }
                val overlap = (expected - start).toInt()
                check(overlap == 0 || !data[overlap].isLowSurrogate())
                data = data.substring(overlap)
            }
            end = seq
        } else end = expected?.plus(data.length)
        if (data.isEmpty()) return false
        buffer.receive(data.toByteArray())
        return true
    }
    fun screen(): String = maskFields(buffer.visible(cursor = false).takeLast(48_000))
    fun clear() = buffer.reset()
}
