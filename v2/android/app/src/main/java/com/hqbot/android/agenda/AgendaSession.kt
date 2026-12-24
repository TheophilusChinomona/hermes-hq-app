package com.hqbot.android.agenda

import java.time.LocalDate
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

internal enum class AgendaAccess(val outcome: String?) {
    Granted(null), Denied("Denied"), Unavailable("Unavailable"), Stopped("Session stopped"),
}

/** Page identity is also the ticket for a click, permission result or provider response. */
internal sealed class AgendaPage(val day: AgendaDay) {
    class Choose(day: AgendaDay, val granted: Boolean, val notice: AgendaAccess? = null) : AgendaPage(day)
    class Permission(day: AgendaDay) : AgendaPage(day)
    class Reading(day: AgendaDay) : AgendaPage(day)
    class Events(day: AgendaDay, val items: List<AgendaEvent>) : AgendaPage(day)
    class Review(
        val list: Events,
        val item: AgendaEvent,
        val title: Boolean = false,
        val end: Boolean = false,
        val rejected: Boolean = false,
    ) : AgendaPage(list.day) {
        // Render and hand off this same string. A field change invalidates the previous button.
        val text = item.draft(title, end)
    }
    class Closed(day: AgendaDay) : AgendaPage(day)
}

/**
 * Main-thread, single-visit state. The host keys the picker by owner and conversation.
 * No delayed action may navigate, write a receipt or supply text to a replacement owner.
 */
internal class AgendaSession(
    val today: AgendaDay,
    initiallyGranted: Boolean,
    private val current: () -> Boolean,
    private val access: () -> AgendaAccess,
    private val cancelRead: () -> Unit,
    private val onDraft: (String) -> Boolean,
    private val onEvent: (String) -> Unit,
    private val onClose: () -> Unit,
) {
    private val pages = MutableStateFlow<AgendaPage>(AgendaPage.Choose(today, initiallyGranted))
    val state: StateFlow<AgendaPage> get() = pages

    private fun owns(page: AgendaPage): Boolean {
        if (page !== pages.value || page is AgendaPage.Closed) return false
        if (current()) return true
        dispose()
        return false
    }

    fun dispose() {
        val page = pages.value
        if (page is AgendaPage.Closed) return
        pages.value = AgendaPage.Closed(page.day)
        cancelRead()
    }

    fun choose(page: AgendaPage.Choose, date: LocalDate) {
        if (!owns(page) || date.year !in 1970..9999) return
        pages.value = AgendaPage.Choose(page.day.copy(date = date), page.granted, page.notice)
    }

    // Only the permission button calls launch. A grant returns to the date chooser.
    fun request(page: AgendaPage.Choose, launch: (AgendaPage.Permission) -> Unit) {
        if (!owns(page) || page.granted) return
        when (val status = access()) {
            AgendaAccess.Granted -> pages.value = AgendaPage.Choose(page.day, true)
            AgendaAccess.Denied -> {
                val ticket = AgendaPage.Permission(page.day)
                pages.value = ticket
                try {
                    launch(ticket)
                } catch (_: RuntimeException) {
                    fail(ticket, AgendaAccess.Unavailable)
                }
            }
            else -> fail(page, status)
        }
    }

    fun permissionResult(ticket: AgendaPage.Permission, granted: Boolean) {
        if (!owns(ticket)) return
        val status = access()
        when {
            status == AgendaAccess.Stopped -> fail(ticket, status)
            !granted -> fail(ticket, AgendaAccess.Denied)
            status != AgendaAccess.Granted -> fail(ticket, status)
            else -> pages.value = AgendaPage.Choose(ticket.day, true)
        }
    }

    fun fail(page: AgendaPage, problem: AgendaAccess) {
        val outcome = problem.outcome ?: return
        if (!owns(page)) return
        val wasGranted = when (page) {
            is AgendaPage.Choose -> page.granted
            is AgendaPage.Permission -> false
            else -> true
        }
        pages.value = AgendaPage.Choose(page.day, wasGranted && problem != AgendaAccess.Denied, problem)
        if (page is AgendaPage.Reading) cancelRead()
        onEvent(outcome)
    }

    fun interrupt() {
        // Android's permission sheet can pause the Activity. It holds no event data
        // and its result can only enable the separate Show events button.
        when (val page = pages.value) {
            is AgendaPage.Reading, is AgendaPage.Events, is AgendaPage.Review ->
                fail(page, AgendaAccess.Stopped)
            else -> Unit
        }
    }

    fun allowed(page: AgendaPage): Boolean {
        if (!owns(page)) return false
        val status = access()
        if (status == AgendaAccess.Granted) return true
        fail(page, status)
        return false
    }

    fun preview(page: AgendaPage.Choose) {
        if (page.granted && allowed(page)) pages.value = AgendaPage.Reading(page.day)
    }

    fun receive(ticket: AgendaPage.Reading, items: List<AgendaEvent>) {
        if (allowed(ticket)) pages.value = AgendaPage.Events(ticket.day, items.take(AGENDA_LIMIT))
    }

    fun select(page: AgendaPage.Events, index: Int) {
        val item = page.items.getOrNull(index) ?: return
        if (allowed(page)) pages.value = AgendaPage.Review(page, item)
    }

    fun fields(page: AgendaPage.Review, title: Boolean = page.title, end: Boolean = page.end) {
        if (!allowed(page)) return
        pages.value = AgendaPage.Review(
            page.list, page.item, title && page.item.title != null, end && page.item.endLine != null,
        )
    }

    fun insert(page: AgendaPage.Review) {
        if (!allowed(page)) return
        // Consume before calling out, including for synchronous re-entry and double taps.
        pages.value = AgendaPage.Closed(page.day)
        val accepted = try {
            onDraft(page.text)
        } catch (_: RuntimeException) {
            false
        }
        if (accepted) {
            onEvent("Draft accepted")
            onClose()
        } else if (current()) {
            val retry = AgendaPage.Review(page.list, page.item, page.title, page.end, rejected = true)
            pages.value = retry
            if (allowed(retry)) onEvent("Unavailable")
        }
    }

    fun back(page: AgendaPage) {
        if (!owns(page)) return
        when (page) {
            is AgendaPage.Review -> if (allowed(page)) {
                // Keep the same snapshot and scroll anchor, but invalidate old row actions.
                pages.value = AgendaPage.Events(page.day, page.list.items)
            }
            is AgendaPage.Events -> pages.value = AgendaPage.Choose(page.day, true)
            is AgendaPage.Permission, is AgendaPage.Reading -> {
                pages.value = AgendaPage.Choose(page.day, page is AgendaPage.Reading)
                cancelRead()
                onEvent("Canceled")
            }
            is AgendaPage.Choose -> cancel(page)
            is AgendaPage.Closed -> Unit
        }
    }

    fun cancel(page: AgendaPage) {
        if (!owns(page)) return
        dispose()
        onEvent("Canceled")
        onClose()
    }
}
