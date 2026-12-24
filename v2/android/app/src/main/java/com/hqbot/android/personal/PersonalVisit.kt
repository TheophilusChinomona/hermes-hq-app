package com.hqbot.android.personal

/** Host callbacks belong to one tool visit. Dismissal also invalidates queued UI callbacks. */
internal class PersonalVisit(
    val demo: Boolean,
    private val current: () -> Boolean,
    private val foreground: () -> Boolean,
    private val onEvent: (String) -> Unit,
    private val onDraft: (String) -> Boolean,
    private val onClose: () -> Unit,
) {
    private var disposed = false
    private var inserting = false

    fun valid(): Boolean = !disposed && current()
    fun ready(): Boolean = valid() && foreground()

    fun event(outcome: PersonalOutcome) {
        if (valid()) onEvent(outcome.label)
    }

    fun preview(text: String): String = if (demo) "Demo · $text" else text

    fun insert(reviewed: String): Boolean {
        if (inserting || !ready()) return false
        inserting = true
        return try {
            val accepted = onDraft(reviewed)
            if (accepted) {
                event(PersonalOutcome.INSERTED)
                close()
            } else {
                event(PersonalOutcome.UNAVAILABLE)
            }
            accepted
        } finally {
            inserting = false
        }
    }

    fun close() {
        if (!valid()) return
        dispose()
        onClose()
    }

    fun dispose() {
        disposed = true
    }
}
