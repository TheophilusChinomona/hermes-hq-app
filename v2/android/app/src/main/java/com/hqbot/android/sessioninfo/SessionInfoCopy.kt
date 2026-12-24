package com.hqbot.android.sessioninfo

/**
 * A selection menu can outlive its row. Check the latest display and the owner's
 * predicates at the instant of copying, including keyboard and selection actions.
 * A null result means nothing was sent to the clipboard callback.
 */
internal class SessionInfoCopy(
    private val rows: () -> List<SessionInfoRow>,
    private val current: () -> Boolean,
    private val live: () -> Boolean,
    private val onCopy: (String) -> Boolean,
) {
    private var open = true

    fun close() {
        open = false
    }

    fun all(): Boolean? = submit(SessionInfoRows.copyText(rows()))

    fun id(): Boolean? = submit(rows().firstOrNull { it.copiesValue }?.value)

    fun selection(text: String): Boolean? {
        if (rows().none { it.value.contains(text) || it.note?.contains(text) == true }) return null
        return submit(text)
    }

    private fun submit(text: String?): Boolean? {
        if (text.isNullOrBlank() || !open || !live() || !current()) return null
        return onCopy(text)
    }
}
