package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

/** Device-local preferences. No output, input, unlock, or shell state is backed up or synced. */
internal const val TERMINAL_PREFS = "terminalLocal"
internal const val TERMINAL_LIMIT = 8
private val sessionPattern = Regex("[a-f0-9]{32}")

internal fun Account.terminalOwner() = digest(JSONArray(listOf(key, base, signIn, engine.name)).toString())

internal data class ShellTab(val id: String, val name: String = "") {
    fun title(index: Int) = name.ifBlank { "Shell " + (index + 1) }
}

internal data class TerminalBook(
    val owner: String,
    val tabs: List<ShellTab>,
    val selected: String,
    val size: Int = 13
) {
    fun json() = obj("owner" to owner, "selected" to selected, "size" to size, "allowed" to true,
        "tabs" to JSONArray(tabs.map { obj("id" to it.id, "title" to it.name) }))

    fun add(): TerminalBook {
        if (tabs.size >= TERMINAL_LIMIT) return this
        val tab = ShellTab(terminalId())
        return copy(tabs = tabs + tab, selected = tab.id)
    }

    fun choose(id: String) = if (tabs.any { it.id == id }) copy(selected = id) else this

    fun options(title: String, scale: Int): TerminalBook {
        if (scale !in 8..32 || !validTitle(title)) return this
        return copy(tabs = tabs.map { if (it.id == selected) it.copy(name = title.trim()) else it }, size = scale)
    }

    fun remove(): TerminalBook {
        val index = tabs.indexOfFirst { it.id == selected }
        val rest = tabs.filterNot { it.id == selected }
        val next = rest.getOrNull(index) ?: rest.lastOrNull()
        return copy(tabs = rest, selected = next?.id.orEmpty())
    }

    companion object {
        fun validTitle(text: String) = text.length <= 48 && text.none {
            it.isISOControl() || it.category in setOf(CharCategory.FORMAT, CharCategory.LINE_SEPARATOR, CharCategory.PARAGRAPH_SEPARATOR)
        }

        fun read(prefs: JSONObject, owner: String): TerminalBook? {
            val book = prefs.optJSONObject(TERMINAL_PREFS) ?: return null
            if (owner.isEmpty() || book.opt("owner") != owner || book.opt("allowed") != true) return null
            val tabs = book.rows("tabs").mapNotNull {
                val id = it.opt("id") as? String ?: return@mapNotNull null
                if (!sessionPattern.matches(id)) null
                else ShellTab(id, it.text("title").takeIf(::validTitle).orEmpty())
            }.distinctBy(ShellTab::id).take(TERMINAL_LIMIT)
            val selected = book.text("selected").takeIf { id -> tabs.any { it.id == id } }
                ?: tabs.firstOrNull()?.id.orEmpty()
            return TerminalBook(owner, tabs, selected, book.optInt("size", 13).coerceIn(8, 32))
        }

        fun enable(owner: String, legacy: List<String>): TerminalBook {
            val tabs = legacy.filter(sessionPattern::matches).distinct().take(TERMINAL_LIMIT).map { ShellTab(it) }
            return TerminalBook(owner, tabs, tabs.firstOrNull()?.id.orEmpty())
        }
    }
}

internal data class TerminalLines(val text: String, val enter: Boolean, val connection: Long) {
    val count get() = text.count { it == '\n' } + if (text.endsWith('\n')) 0 else 1
    val sendsReturn get() = enter || text.endsWith('\n')
    val bytes get() = text.replace('\n', '\r') + if (enter && !text.endsWith('\n')) "\r" else ""
    fun matches(typed: String, live: Long) = live == connection && typed == text &&
        text.isNotBlank() && terminalInput(text) == text
}

/** Only ordinary, visible lines are eligible for review. Keep escape and modifier keys separate. */
internal fun terminalInput(value: String): String? {
    if (value.length >= 8192) return null
    val lines = value.replace("\r\n", "\n").replace('\r', '\n')
    return lines.takeIf { text ->
        text.none { it != '\n' && (it.isISOControl() || it.category == CharCategory.FORMAT ||
            it.category == CharCategory.LINE_SEPARATOR || it.category == CharCategory.PARAGRAPH_SEPARATOR) } &&
            text.count { it == '\n' } <= 128
    }
}
