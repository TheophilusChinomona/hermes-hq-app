package com.hqbot.android.dictation

import com.hqbot.android.calls.CALL_RATE
import com.hqbot.android.calls.TURN_LIMIT
import com.hqbot.android.calls.callWave
import kotlin.math.sqrt

internal const val TAKE_SECONDS = TURN_LIMIT / CALL_RATE

/** Only a foreground Hermes take has sample storage. A microphone test retains just its levels. */
internal class DictationMeter(test: Boolean) {
    private val samples = if (test) null else ShortArray(TURN_LIMIT)
    private val limit = if (test) CALL_RATE * TEST_SECONDS else TURN_LIMIT
    private var loud = 0
    private var count = 0
    private var closed = false
    val full get() = count >= limit
    val detected get() = loud >= CALL_RATE / 10

    fun accept(chunk: ShortArray, size: Int): Float {
        require(!closed && size in 1..chunk.size && !full)
        val length = minOf(size, limit - count)
        var power = 0L
        for (i in 0 until length) power += chunk[i].toLong() * chunk[i]
        val rms = sqrt(power.toDouble() / length)
        if (rms >= 180.0) loud += length
        samples?.let { chunk.copyInto(it, count, 0, length) }
        count += length
        return (rms / 4096.0).toFloat().coerceIn(0f, 1f)
    }

    fun finish(): ByteArray? {
        if (closed) return null
        return try {
            if (samples != null && detected) callWave(samples, 0, count) else null
        } finally {
            close()
        }
    }

    fun close() {
        if (!closed) samples?.fill(0)
        closed = true
    }
}

/** Android may accept a preferred device yet actually record through a different microphone. */
internal class DictationRoute(private val selected: Int?) {
    private var confirmed: Int? = null

    fun verify(actual: Int?) {
        if (confirmed != null && actual != confirmed) throw DictationFailure(DictationNote.Changed)
        if (selected != null && actual != selected) throw DictationFailure(DictationNote.Routing)
        if (actual != null) confirmed = actual
    }
}
