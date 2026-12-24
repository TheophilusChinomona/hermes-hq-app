package com.hqbot.android.viewer

import org.json.JSONObject

/** Only ordinary editable fields accept text. Passwords, account identifiers and codes
 * use the gateway's own browser. No text is remembered across control or tab changes. */
internal val editableKinds = setOf("text", "search", "multiline", "url", "number", "tel")
internal enum class WatchKey(val label: String) {
    Backspace("Backspace"), Delete("Delete"), ArrowLeft("←"), ArrowRight("→"),
    ArrowUp("↑"), ArrowDown("↓"), Home("Home"), End("End"),
}

internal enum class PageBoxKind(val wire: String) {
    Alert("alert"), Confirm("confirm"), Prompt("prompt"), Leave("leave"),
    Accounts("accounts"), SignIn("signin"), Failure("signin_error")
}

internal data class WatchPageBox(
    val id: Long,
    val kind: PageBoxKind,
    val site: String?,
    val message: String,
    val initial: String,
    val accounts: List<String>,
) {
    companion object {
        fun parse(value: JSONObject): WatchPageBox? {
            val id = (value.opt("id") as? Number)?.toString()?.toLongOrNull()
                ?.takeIf { it in 0..9_007_199_254_740_991L } ?: return null
            val type = PageBoxKind.entries.firstOrNull { value.opt("kind") == it.wire } ?: return null
            fun JSONObject.copyText(key: String, limit: Int) = (opt(key) as? String).orEmpty()
                .take(limit).filterNot { it.isISOControl() && it != '\n' || it in '\u202A'..'\u202E' || it in '\u2066'..'\u2069' }
            val accounts = if (type == PageBoxKind.Accounts) {
                val choices = value.optJSONArray("accounts") ?: return null
                if (choices.length() !in 1..20) return null
                // The gateway receives the original index. Never compact a malformed list.
                (0 until choices.length()).map { index ->
                    val record = choices.optJSONObject(index) ?: return null
                    listOf(record.copyText("name", 200), record.copyText("email", 200))
                        .map { it.replace('\n', ' ').trim() }.filter { it.isNotBlank() }
                        .distinct().joinToString(" · ").ifBlank { return null }
                }.also { if (it.size != it.distinct().size) return null }
            } else emptyList()
            val initial = if (type == PageBoxKind.Prompt) value.copyText("defaultText", 2000) else ""
            return WatchPageBox(id, type, value.copyText("site", 253).replace('\n', ' ').trim().ifEmpty { null },
                value.copyText("message", 2000).trim(), initial, accounts)
        }
    }
}

internal sealed interface WatchEntry {
    data class Insert(val value: String) : WatchEntry
    data class Key(val key: WatchKey) : WatchEntry
    data object SelectAll : WatchEntry
    data class Answer(val box: WatchPageBox, val accept: Boolean, val text: String? = null, val account: Int? = null) : WatchEntry
}

internal fun watchTextAllowed(text: String) = text.length <= 4096 && text.toByteArray().size <= 8192 &&
    text.none { it.isISOControl() && it != '\n' } && text.toByteArray().decodeToString() == text

private fun WatchEntry.Answer.payload(): JSONObject? {
    if (!accept && (account != null || text != null || box.kind in setOf(PageBoxKind.Alert, PageBoxKind.Failure))) return null
    if (accept) when (box.kind) {
        PageBoxKind.Accounts -> if (text != null || account == null || account !in box.accounts.indices) return null
        PageBoxKind.Prompt -> if (account != null || text == null || !watchTextAllowed(text)) return null
        else -> if (account != null || text != null) return null
    }
    return type("answer").put("id", box.id).put("accept", accept).apply {
        if (account != null) put("account", account)
        if (text != null) put("text", text)
    }
}

internal fun ControlGate.browserEntry(state: WatchState, stamp: InputTarget, entry: WatchEntry): JSONObject? {
    if (phase != Control.Held || !state.held || state.inputBlocked || !state.usableTab ||
        state.tab != stamp.tab || epoch != state.epoch || epoch != stamp.epoch) return null
    if (state.dialog != null && entry !is WatchEntry.Answer) return null
    val packet = when (entry) {
        is WatchEntry.Insert -> {
            if (state.focus !in editableKinds || entry.value.isEmpty() || !watchTextAllowed(entry.value)) return null
            type("text").put("text", entry.value)
        }
        is WatchEntry.Key -> type("key").put("key", entry.key.name)
        WatchEntry.SelectAll -> if (state.focus in editableKinds) type("select_all") else return null
        is WatchEntry.Answer -> if (entry.box == state.dialog) entry.payload() ?: return null else return null
    }
    return packet.put("epoch", epoch)
}
