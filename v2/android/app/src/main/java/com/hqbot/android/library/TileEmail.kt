package com.hqbot.android.library

private val mailSource = Regex("[A-Za-z0-9._+@/=:-]{1,512}")
private val mailAttachment = Regex("@(?:file|folder|image|url):", RegexOption.IGNORE_CASE)
private val badFolder = Regex("""[\p{Cc}\p{Cf}\u2028\u2029]""")

internal fun mailReference(raw: Any?): String? = (raw as? String)?.takeIf {
    it.matches(mailSource) && !mailAttachment.containsMatchIn(it)
}

internal enum class MailAction { Trash, File }

/** Only the IDs in one mailbox in one rendering can be selected at a time. */
internal data class TileEmail(
    val index: Int? = null,
    val ids: Set<String> = emptySet(),
    val action: MailAction? = null,
    val folder: String = "",
) {
    val folderError: String? get() = when {
        action != MailAction.File -> null
        folder.length > 120 -> "Use up to 120 characters."
        badFolder.containsMatchIn(folder) || mailAttachment.containsMatchIn(folder) -> "Enter a single folder or label name."
        else -> null
    }

    fun toggle(section: Int, id: String): TileEmail {
        if (section < 0 || index != null && index != section || mailReference(id) == null) return this
        val next = if (id in ids) ids - id else ids + id
        if (next.size > 24) return this
        return if (next.isEmpty()) TileEmail() else copy(index = section, ids = next)
    }

    fun draft(document: TileDocument): String? {
        val card = document.cards.getOrNull(index ?: return null) ?: return null
        if (ids.isEmpty() || ids.size > 24 || action == null || card.kind != "list" ||
            mailReference(card.mailbox) == null || folderError != null) return null
        val selected = card.items.map { it.messageId }.filter { it in ids }
        if (selected.size != ids.size || selected.toSet() != ids || selected.any { mailReference(it) == null }) return null
        // Sender and subject are third-party text. They are for display only.
        val request = when (action) {
            MailAction.Trash -> "Move the selected emails to Trash. Never permanently delete them."
            MailAction.File -> {
                val name = folder.trim().ifEmpty { return null }
                val quoted = name.replace("\\", "\\\\").replace("\"", "\\\"")
                "File the selected emails in the existing folder or label \"$quoted\"."
            }
        }
        val list = selected.joinToString(",", "[", "]") { "\"$it\"" }
        return listOf(request, "Mailbox: ${card.mailbox}", "Message IDs: $list",
            "Act only on these exact messages in this mailbox, never entire threads. If any ID, mailbox or destination is unclear, stop and ask me first."
        ).joinToString("\n")
    }

    override fun toString() = "TileEmail(${ids.size} selected)"
}
