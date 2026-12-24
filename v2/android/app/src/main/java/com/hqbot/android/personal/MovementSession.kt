package com.hqbot.android.personal

internal enum class StepSource { DETECTOR, COUNTER }

internal interface StepRun {
    val waitingForBaseline: Boolean
    fun reading(): MovementSummary?
    fun finish(): MovementSummary?
    fun discard()
}

internal data class MovementSummary(val steps: Long, val seconds: Long) {
    val count: String get() = if (steps == 1L) "1 step detected" else "$steps steps detected"
    val text: String get() = "Movement session\n$count\nDuration · " + durationWords(seconds)
}

/**
 * A single foreground registration. Only a count and elapsed time can leave this object.
 * Event timestamps and start/stop times share Android's elapsed-realtime nanosecond clock.
 */
internal class MovementSession(val source: StepSource, private val start: Long) {
    private var latest = -1L
    private var previous: Long? = null
    private var count = 0L
    var active = true
        private set

    val waitingForBaseline: Boolean get() = source == StepSource.COUNTER && previous == null

    fun sample(timestamp: Long, value: Float, now: Long) {
        if (!active || timestamp < start || timestamp <= latest || timestamp > now) return
        if (!value.isFinite() || value < 0f || value % 1f != 0f) return
        when (source) {
            StepSource.DETECTOR -> {
                if (value != 1f) return
                count++
            }
            StepSource.COUNTER -> {
                if (value >= Int.MAX_VALUE.toFloat()) return
                val total = value.toLong()
                val prior = previous
                // A reset would make the change ambiguous. Discard the session.
                if (prior != null && total < prior) {
                    discard()
                    return
                }
                if (prior != null) count += total - prior
                previous = total
            }
        }
        latest = timestamp
    }

    fun reading(now: Long): MovementSummary? {
        if (!active || now < start || now < latest) return null
        return MovementSummary(count, (now - start) / 1_000_000_000L)
    }

    // No sensor events, or only a baseline, are not evidence of zero steps.
    fun finish(now: Long): MovementSummary? {
        val result = reading(now)?.takeIf { it.steps > 0 }
        discard()
        return result
    }

    fun discard() {
        active = false
        previous = null
        count = 0L
        latest = -1L
    }
}

/** Deterministic taps exercise the same counter math without a clock, a device or permission. */
internal class DemoSteps : StepRun {
    private var time = 0L
    private var total = 720f
    private val session = MovementSession(StepSource.COUNTER, time)

    init {
        session.sample(time, total, time)
        advance()
    }

    fun advance() {
        time += 10_000_000_000L
        total += 12f
        session.sample(time, total, time)
    }

    override val waitingForBaseline: Boolean get() = session.waitingForBaseline
    override fun reading(): MovementSummary? = session.reading(time)
    override fun finish(): MovementSummary? = session.finish(time)
    override fun discard() = session.discard()
}
