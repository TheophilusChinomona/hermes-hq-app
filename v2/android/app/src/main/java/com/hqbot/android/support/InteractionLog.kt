package com.hqbot.android.support

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.GatewayError
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import java.io.IOException
import java.net.SocketTimeoutException

/** Only closed categories. No message, address, route parameters, stack or clock time is collected. */
internal enum class LocalEvent(val code: String, val label: String) {
    Reconnect("connection_lost", "Gateway connection interrupted"),
    Offline("unreachable", "Network request failed"),
    Expired("authentication", "Sign-in or access required"),
    Timeout("timeout", "Request timed out"),
    Conflict("changed", "Item changed before saving"),
    Refused("refused", "Gateway declined a request"),
    Unavailable("unavailable", "Gateway unavailable"),
    Other("operation", "Action could not finish"),
    Slow("slow_frame", "Screen took 250 ms to 1 second to update"),
    Stall("long_frame", "Screen took at least 1 second to update"),
    Flag("flag", "You marked a slow interaction")
}

internal fun localFailure(error: Throwable, reconnecting: Boolean = false): LocalEvent? = when {
    error is SocketTimeoutException || error is TimeoutCancellationException -> LocalEvent.Timeout
    error is CancellationException -> null
    error is GatewayError && error.code in setOf(401, 403) -> LocalEvent.Expired
    error is GatewayError && error.code in setOf(409, 412) -> LocalEvent.Conflict
    error is GatewayError && error.code in 400..499 -> LocalEvent.Refused
    error is GatewayError && error.code in 500..599 -> LocalEvent.Unavailable
    reconnecting -> LocalEvent.Reconnect
    error is IOException -> LocalEvent.Offline
    else -> LocalEvent.Other
}

/** One foreground account, held by its view model. All updates run on the main thread. */
internal class InteractionLog(val demo: Boolean = false) {
    private val events = mutableStateListOf<LocalEvent>()
    val size get() = events.size
    var measuring by mutableStateOf(false)
        private set
    private var generation = 0L
    private var lastFrame: Long? = null

    fun snapshot(): List<LocalEvent> = events.toList()
    fun mark() = record(LocalEvent.Flag)
    fun failure(reason: Throwable, reconnecting: Boolean = false) {
        if (!demo) localFailure(reason, reconnecting)?.let(::record)
    }

    fun exampleFailure() {
        if (demo) record(LocalEvent.Timeout)
    }

    fun measure(value: Boolean) {
        measuring = value
        generation++
        lastFrame = null
        if (value && demo) record(LocalEvent.Slow)
    }

    // A queued frame from an old window or recording can never enter the new review.
    fun observe(): (Long, Long) -> Unit {
        val stamp = ++generation
        return { nanos, now ->
            val last = lastFrame
            if (measuring && stamp == generation && nanos >= SLOW_NANOS &&
                (last == null || now - last >= 2_000L)) {
                lastFrame = now
                record(if (nanos >= 1_000_000_000L) LocalEvent.Stall else LocalEvent.Slow)
            }
        }
    }

    fun detach() { generation++ }

    fun clear() {
        measure(false)
        events.clear()
    }

    private fun record(event: LocalEvent) {
        if (events.size >= LIMIT) events.removeAt(0)
        events.add(event)
    }

    companion object {
        const val SLOW_NANOS = 250_000_000L
        const val LIMIT = 20
    }
}
