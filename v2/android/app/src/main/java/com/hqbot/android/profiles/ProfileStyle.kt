package com.hqbot.android.profiles

import com.hqbot.android.Bot
import com.hqbot.android.Portrait
import com.hqbot.android.botsections.PINNED_SECTION
import com.hqbot.android.hqTones
import com.hqbot.android.metaRevision
import com.hqbot.android.obj
import com.hqbot.android.portrait
import com.hqbot.android.sharedHead
import org.json.JSONObject

private const val HEAD = "dispatch-head"

// Keep just the visible shape and home section. In particular a photo, the original
// canonical chat, hidden/pinned state and any unrecognized metadata stay with the source.
internal data class ProfileStyle(
    val face: Portrait, val section: String, val sectionId: String, val headRevision: Long,
    val pristine: Boolean = false,
) {
    companion object {
        fun read(row: JSONObject): ProfileStyle? {
            val bot = Bot.parse(row) ?: return null
            val revision = try { metaRevision(row, HEAD) } catch (_: Exception) { return null }
            val face = bot.portrait()
            if (face.tone !in hqTones) return null
            val section = bot.section.trim().takeIf {
                it.length <= 60 && !it.hasUnsafeText() && it.none(Char::isISOControl) && it != "Unassigned"
            }.orEmpty()
            val id = bot.sectionId.takeIf {
                section.isNotBlank() && it != PINNED_SECTION && it.length <= 128 && !it.hasUnsafeText() && it.none(Char::isISOControl)
            }.orEmpty()
            val meta = row.optJSONObject("ui_meta")
            val pristine = (!row.has("ui_meta") || meta != null && !meta.has(BOT_META) && !meta.has(HEAD)) &&
                revision == 0L && bot.profileRevision == 0L && !bot.hasAvatar &&
                listOf("read_only", "readonly", "locked").none { row.optBoolean(it) } && row.opt("writable") != false
            return ProfileStyle(face, section, id, revision, pristine)
        }
    }

    fun sameAppearance(other: ProfileStyle?) = other != null && face == other.face &&
        section == other.section && sectionId == other.sectionId
}

internal fun ManagedBot.copyTitle(): String {
    val short = title.trim().take(73).trimEnd().dropLastWhile { it.isHighSurrogate() }
    return short.ifBlank { id } + " (copy)"
}

internal fun ManagedBot.duplicateStyleBody(target: ManagedBot): JSONObject? {
    if (target.id == id || target.primary || target.active || target.working || target.revision != 0L ||
        target.style?.pristine != true || target.identityIssue != null || target.path == null ||
        target.path == path || title.hasUnsafeText()) return null
    val style = this.style ?: return null
    val identity = obj("title" to copyTitle(), "imageKind" to "shape")
    if (style.section.isNotEmpty()) {
        identity.put("sectionName", style.section)
        if (style.sectionId.isNotEmpty()) identity.put("sectionId", style.sectionId)
    }
    return obj("name" to target.id, "ui_meta" to obj(BOT_META to identity, HEAD to style.face.sharedHead()),
        "ui_meta_expected_revisions" to obj(BOT_META to 0, HEAD to 0))
}
