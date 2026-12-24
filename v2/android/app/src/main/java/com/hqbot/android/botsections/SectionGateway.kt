package com.hqbot.android.botsections

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

private const val BOT_META = "hermes-bots"

/** Messages are app copy only. Never surface a gateway error, body or arbitrary metadata. */
internal class SectionProblem(val explanation: String) : Exception(explanation)

internal fun unavailable(): Nothing =
    throw SectionProblem("The Bots list changed. Refresh the list and reopen the section.")

internal data class SectionProfile(
    val bot: SectionBot,
    val hidden: Boolean,
    val revision: Long?,
    val metadata: JSONObject?,
) {
    /** An unknown nonempty ID can render in Unassigned but must never be claimed by Undo. */
    fun isUnassigned() =
        bot.sectionId == "unassigned" ||
            (bot.sectionId.isBlank() && (bot.sectionName.isBlank() ||
                bot.sectionName.trim().equals(UNASSIGNED, ignoreCase = true)))

    fun change(destination: UserSection?): JSONObject {
        val base = metadata ?: unavailable()
        val expected = revision ?: throw SectionProblem(
            "This gateway didn’t provide a Bot revision. Refresh or update Hermes before editing."
        )
        // Only the fresh server namespace is copied. No cached Bot fields, other
        // namespaces, profile defaults, or device preferences enter the request.
        val next = JSONObject(base.toString())
        val inPinned = base.stringField("sectionId") == PINNED_SECTION
        if (bot.pinned || inPinned) {
            val home = destination?.let { JSONObject().put("id", it.id).put("name", it.name) }
            next.put("pinnedFrom", home ?: JSONObject.NULL)
            if (bot.pinned && !inPinned) {
                // A desktop pin can predate the native Pinned section.
                next.put("sectionId", PINNED_SECTION).put("sectionName", "Pinned")
            }
            if (inPinned && bot.pinned && !base.optBoolean("pinned", false)) {
                // A manual placement with no recorded home is an implicit pin.
                // Giving it a recorded home must keep it pinned.
                next.put("pinned", true)
            }
        } else {
            next.put("sectionId", destination?.id ?: JSONObject.NULL)
            next.put("sectionName", destination?.name ?: JSONObject.NULL)
        }
        return JSONObject()
            .put("name", bot.key)
            .put("ui_meta", JSONObject().put(BOT_META, next))
            .put("ui_meta_expected_revisions", JSONObject().put(BOT_META, expected))
    }
}

private fun JSONObject.revision(): Long? {
    val value = opt(BOT_META) as? Number ?: return null
    return value.toString().toLongOrNull()?.takeIf { it in 0L until Long.MAX_VALUE }
}

private fun JSONObject.optionalObject(key: String): JSONObject? {
    if (isNull(key)) return null
    return optJSONObject(key) ?: unavailable()
}

private fun JSONObject.optionalString(key: String): String {
    if (isNull(key)) return ""
    return opt(key) as? String ?: unavailable()
}

private fun profileFromRow(row: JSONObject, fallbackName: String?): SectionProfile {
    val key = row.stringField("name")
    if (key.isBlank() || key != key.trim() || key.any { it.isISOControl() }) unavailable()
    val server = row.optionalObject("ui_meta")?.optionalObject(BOT_META) ?: JSONObject()
    val meta = JSONObject(server.toString())
    val revisions = row.optJSONObject("ui_meta_revisions")
    val revision = when {
        revisions == null -> null
        !revisions.has(BOT_META) -> 0L
        else -> revisions.revision()
    }
    val id = meta.optionalString("sectionId")
    val home = meta.optJSONObject("pinnedFrom")
    val recorded = (meta.has("pinnedFrom") && meta.isNull("pinnedFrom")) ||
        !home?.stringField("id").isNullOrBlank() || !home?.stringField("name").isNullOrBlank()
    val inPinned = id == PINNED_SECTION
    val pinned = meta.optBoolean("pinned", false) || (inPinned && !recorded)
    val name = meta.stringField("title").trim().ifBlank {
        row.stringField("display_name").trim().ifBlank { fallbackName.orEmpty().ifBlank { key } }
    }
    val bot = SectionBot(
        key, name,
        if (inPinned) home?.optionalString("id").orEmpty() else id,
        if (inPinned) home?.optionalString("name").orEmpty() else meta.optionalString("sectionName"),
        pinned,
    )
    return SectionProfile(bot, meta.optBoolean("hidden", false), revision, meta)
}

/** The only wire operations in this feature. current also checks the owning account and editor. */
internal class SectionGateway(
    val demo: Boolean,
    private val current: () -> Boolean,
    private val rpc: suspend (String, JSONObject) -> JSONObject,
) {
    suspend fun checkCurrent() {
        currentCoroutineContext().ensureActive()
        if (!current()) throw SectionProblem("This editor is no longer active. Reopen it from Bots.")
    }

    private suspend fun call(method: String, params: JSONObject): JSONObject {
        checkCurrent()
        check(!demo)
        val answer = try {
            withTimeout(30_000L) { rpc(method, params) }
        } catch (error: Exception) {
            if (error is SectionProblem) throw error
            if (error is CancellationException && error !is TimeoutCancellationException) throw error
            // A timeout inside the API can expire while the editor is still
            // active. A cancelled dialog or account must never resume work.
            checkCurrent()
            throw SectionProblem(
                if (method == "profiles.configure") {
                    "Hermes didn’t confirm the change. Review the latest sections before trying again."
                } else "Couldn’t load the latest Bots. Check the connection and try again."
            )
        }
        checkCurrent()
        return answer
    }

    suspend fun profiles(bots: List<SectionBot>): List<SectionProfile> {
        checkCurrent()
        val known = bots.associateBy { it.key }
        if (known.size != bots.size || known.keys.any { it.isBlank() }) unavailable()
        if (demo) return bots.map { SectionProfile(it, hidden = false, revision = 0, metadata = null) }
        val answer = call("profiles.list", JSONObject().put("include_sessions", false))
        if (answer.opt("ok") == false || answer.has("error") && !answer.isNull("error")) unavailable()
        val rows = answer.optJSONArray("profiles") ?: unavailable()
        val profiles = linkedMapOf<String, SectionProfile>()
        for (i in 0 until rows.length()) {
            val row = rows.optJSONObject(i) ?: unavailable()
            val profile = profileFromRow(row, known[row.stringField("name")]?.name)
            if (profiles.put(profile.bot.key, profile) != null) unavailable()
        }
        if (profiles.isEmpty() && bots.isNotEmpty()) unavailable()
        // Use the parent's roster order for the review and sequential writes.
        return bots.mapNotNull { profiles.remove(it.key) } + profiles.values
    }

    /** Return the saved revision for conditional Undo. A conflict is never retried here. */
    suspend fun write(change: SectionWrite): Long {
        checkCurrent()
        if (demo) return 0
        val expected = change.profile.revision ?: unavailable()
        val response = call("profiles.configure", change.payload ?: unavailable())
        val applied = response.optJSONObject("applied")
        val conflicts = applied?.optJSONObject("ui_meta_conflicts")
        if (conflicts?.has(BOT_META) == true ||
            response.optJSONObject("ui_meta_conflicts")?.has(BOT_META) == true) {
            throw SectionProblem("Another device edited this Bot. Review the latest changes before saving.")
        }
        if (applied == null || applied.opt("ui_meta") != true ||
            response.opt("ok") == false || response.opt("confirm_required") == true ||
            (response.has("error") && !response.isNull("error")) ||
            (!applied.isNull("ui_meta_conflicts") && (conflicts == null || conflicts.length() > 0))) {
            throw SectionProblem("Hermes didn’t confirm the section change. Review it and try again.")
        }
        val revisions = applied.optJSONObject("ui_meta_revisions")
        if (revisions == null || !revisions.has(BOT_META)) return expected + 1
        return revisions.revision()?.takeIf { it > expected }
            ?: throw SectionProblem("Hermes returned an unexpected revision. Review the latest sections.")
    }
}
