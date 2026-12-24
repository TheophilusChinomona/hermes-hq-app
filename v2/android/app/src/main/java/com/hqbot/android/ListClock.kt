package com.hqbot.android

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.text.format.DateFormat
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** A shared calendar snapshot keeps the day in the heading and on the row identical.
 * Recent uses local calendar days even across transitions to and from daylight saving. */
internal data class ListClock(
    val today: LocalDate,
    val zone: ZoneId,
    val use24Hour: Boolean = false,
    val locale: Locale = Locale.US
) {
    private val time = DateTimeFormatter.ofPattern(if (use24Hour) "HH:mm" else "h:mm a", locale)
    private val weekday = DateTimeFormatter.ofPattern("EEE", locale)
    private val monthDay = DateTimeFormatter.ofPattern("MMM d", locale)
    private val fullDate = DateTimeFormatter.ofPattern("MMM d, yyyy", locale)

    private fun local(stamp: Long) = Instant.ofEpochMilli(stamp).atZone(zone)

    fun group(stamp: Long): String {
        if (stamp <= 0) return "Older"
        val days = ChronoUnit.DAYS.between(local(stamp).toLocalDate(), today)
        return when {
            days <= 0 -> "Today"
            days == 1L -> "Yesterday"
            days < 7 -> "This Week"
            else -> "Older"
        }
    }

    fun label(stamp: Long, underYesterday: Boolean = false): String {
        if (stamp <= 0) return ""
        val date = local(stamp)
        return when (ChronoUnit.DAYS.between(date.toLocalDate(), today)) {
            0L -> time.format(date)
            1L -> if (underYesterday) time.format(date) else "Yesterday"
            in 2L..6L -> weekday.format(date)
            else -> if (date.year == today.year) monthDay.format(date) else fullDate.format(date)
        }
    }
}

/** Replace this clock on resume or a system time change, so pending wall-clock mutes
 * recompute their delay even when the calendar day is unchanged. */
internal class MuteClock(val now: () -> Long = ::timeNow) {
    suspend fun await(until: Long) {
        while (true) {
            val current = now()
            if (until <= current) return
            val remaining = until - current
            kotlinx.coroutines.delay(remaining.coerceAtMost(604800000L))
        }
    }
}

internal val LocalMuteClock = compositionLocalOf { MuteClock() }

internal val LocalListClock = compositionLocalOf {
    val zone = ZoneId.systemDefault()
    ListClock(LocalDate.now(zone), zone)
}

@Composable
internal fun WithListClock(foreground: Boolean, content: @Composable () -> Unit) {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0] ?: Locale.US
    fun read(): ListClock {
        val zone = ZoneId.systemDefault()
        return ListClock(LocalDate.now(zone), zone, DateFormat.is24HourFormat(context), locale)
    }
    val source = LocalMuteClock.current
    var deadlines by remember(context, foreground, source) { mutableStateOf(MuteClock(source.now)) }
    var clock by remember(context, foreground, locale) { mutableStateOf(read()) }
    DisposableEffect(context, foreground, locale, source) {
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                clock = read()
                deadlines = MuteClock(source.now)
            }
        }
        if (foreground) {
            ContextCompat.registerReceiver(context, receiver, IntentFilter().apply {
                addAction(Intent.ACTION_DATE_CHANGED)
                addAction(Intent.ACTION_TIME_CHANGED)
                addAction(Intent.ACTION_TIMEZONE_CHANGED)
            }, ContextCompat.RECEIVER_NOT_EXPORTED)
        }
        onDispose { if (foreground) context.unregisterReceiver(receiver) }
    }
    CompositionLocalProvider(LocalListClock provides clock, LocalMuteClock provides deadlines, content = content)
}

@Composable internal fun timeLabel(time: Long, underYesterday: Boolean = false): String =
    LocalListClock.current.label(time, underYesterday)
