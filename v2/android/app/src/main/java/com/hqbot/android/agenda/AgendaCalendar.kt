package com.hqbot.android.agenda

import android.Manifest
import android.app.AppOpsManager
import android.app.KeyguardManager
import android.content.ContentResolver
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import android.os.CancellationSignal
import android.os.PowerManager
import android.os.Process
import android.os.UserManager
import android.provider.CalendarContract.Calendars
import android.provider.CalendarContract.Events
import android.provider.CalendarContract.Instances
import android.view.View
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal const val CALENDAR_PERMISSION = Manifest.permission.READ_CALENDAR

/** Created only in the device branch. All owner, view and lifecycle checks run on main. */
internal class AgendaCalendar(
    private val context: Context,
    private val view: View,
    private val lifecycle: Lifecycle,
) {
    private var active: CancellationSignal? = null

    @Suppress("DEPRECATION")
    fun granted(): Boolean = try {
        if (ContextCompat.checkSelfPermission(context, CALENDAR_PERMISSION) != PackageManager.PERMISSION_GRANTED) {
            false
        } else {
            val ops = context.getSystemService(AppOpsManager::class.java)
            when (ops?.checkOpNoThrow(AppOpsManager.OPSTR_READ_CALENDAR, Process.myUid(), context.packageName)) {
                AppOpsManager.MODE_ALLOWED, AppOpsManager.MODE_DEFAULT -> true
                else -> false
            }
        }
    } catch (_: RuntimeException) {
        false
    }

    fun foreground(): Boolean = lifecycle.currentState == Lifecycle.State.RESUMED &&
        view.isAttachedToWindow && view.isShown && view.hasWindowFocus()

    fun access(): AgendaAccess {
        if (!foreground()) return AgendaAccess.Stopped
        return try {
            val keyguard = context.getSystemService(KeyguardManager::class.java)
            val power = context.getSystemService(PowerManager::class.java)
            val users = context.getSystemService(UserManager::class.java)
            when {
                keyguard == null || power == null || users == null -> AgendaAccess.Unavailable
                !power.isInteractive || keyguard.isDeviceLocked || keyguard.isKeyguardLocked ||
                    !users.isUserUnlocked -> AgendaAccess.Stopped
                !granted() -> AgendaAccess.Denied
                else -> AgendaAccess.Granted
            }
        } catch (_: RuntimeException) {
            AgendaAccess.Unavailable
        }
    }

    fun cancel() {
        val signal = active
        active = null
        signal?.cancel()
    }

    suspend fun read(session: AgendaSession, ticket: AgendaPage.Reading) {
        if (!session.allowed(ticket)) return
        val signal = CancellationSignal()
        active = signal
        try {
            val items = withContext(Dispatchers.IO) {
                query(ticket.day, signal) {
                    withContext(Dispatchers.Main.immediate) {
                        active === signal && session.allowed(ticket)
                    }
                }
            }
            if (items != null) session.receive(ticket, items)
            else session.fail(ticket, AgendaAccess.Unavailable)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: SecurityException) {
            session.fail(ticket, AgendaAccess.Denied)
        } catch (_: RuntimeException) {
            session.fail(ticket, AgendaAccess.Unavailable)
        } finally {
            if (active === signal) active = null
        }
    }

    private suspend fun query(
        day: AgendaDay,
        signal: CancellationSignal,
        allowed: suspend () -> Boolean,
    ): List<AgendaEvent>? {
        // Expand recurring events in the provider. Narrow the union of the two
        // midnight ranges again in SQL, before even requesting a title.
        val builder = Instances.CONTENT_URI.buildUpon()
        ContentUris.appendId(builder, minOf(day.start, day.utcStart))
        ContentUris.appendId(builder, maxOf(day.end, day.utcEnd))
        val begin = Instances.BEGIN
        val end = Instances.END
        val allDay = Events.ALL_DAY
        val projection = arrayOf(begin, end, allDay, Events.TITLE)
        val selection = """
            ${Calendars.VISIBLE} = 1 AND (${Events.STATUS} IS NULL OR ${Events.STATUS} != ?)
            AND (($allDay = 0 AND $begin < ? AND ($end > ? OR ($begin = ? AND $end = ?)))
              OR ($allDay = 1 AND $begin < ? AND $end > ?))
        """.trimIndent()
        val args = Bundle().apply {
            putString(ContentResolver.QUERY_ARG_SQL_SELECTION, selection)
            putStringArray(ContentResolver.QUERY_ARG_SQL_SELECTION_ARGS, arrayOf(
                Events.STATUS_CANCELED.toString(),
                day.end.toString(), day.start.toString(), day.start.toString(), day.start.toString(),
                day.utcEnd.toString(), day.utcStart.toString(),
            ))
            putString(ContentResolver.QUERY_ARG_SQL_SORT_ORDER, "$allDay DESC, $begin ASC, $end ASC")
            putInt(ContentResolver.QUERY_ARG_LIMIT, AGENDA_LIMIT)
        }

        if (!allowed()) return null
        signal.throwIfCanceled()
        val cursor = context.contentResolver.query(builder.build(), projection, args, signal) ?: return null
        return cursor.use {
            if (!allowed()) return null
            signal.throwIfCanceled()
            val rows = ArrayList<AgendaEvent>(AGENDA_LIMIT)
            val startColumn = it.getColumnIndexOrThrow(begin)
            val endColumn = it.getColumnIndexOrThrow(end)
            val dayColumn = it.getColumnIndexOrThrow(allDay)
            val titleColumn = it.getColumnIndexOrThrow(Events.TITLE)
            // Providers may ignore QUERY_ARG_LIMIT. Bound cursor movement independently.
            for (index in 0 until AGENDA_LIMIT) {
                if (!allowed()) return null
                signal.throwIfCanceled()
                if (!it.moveToNext()) break
                if (!allowed()) return null
                signal.throwIfCanceled()
                if (it.isNull(startColumn) || it.isNull(endColumn) || it.isNull(dayColumn)) continue
                val startMs = it.getLong(startColumn)
                val endMs = it.getLong(endColumn)
                val fullDay = when (it.getInt(dayColumn)) {
                    0 -> false
                    1 -> true
                    else -> continue
                }
                if (!day.overlaps(startMs, endMs, fullDay)) continue
                signal.throwIfCanceled()
                day.event(startMs, endMs, fullDay, it.getString(titleColumn))?.let(rows::add)
            }
            rows
        }
    }
}
