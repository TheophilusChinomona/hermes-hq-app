package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import java.util.Base64

/** Android owns only the named fields of these iOS and Mac documents.
 * The account vault keeps the last agreed projection. Never serialize the entire local preference store. */
internal enum class SharedDoc(val field: String, val label: String, val detail: String, val localKeys: Set<String>) {
    BOTS("bots", "Bot order", "Share the order of pinned Bots and the manual list.",
        setOf("botPins", "rowOrder")),
    SESSIONS("sessions", "Conversations and projects", "Share thread links, project references and ordering. Drafts and approvals stay on this device.",
        setOf("botThreads", "favoriteProjects", "projectOrder", "projectBots", "chatOrder")),
    SETTINGS("settings", "Appearance and chat", "Share appearance, contrast, reply style, tool layout and the new reply sound.",
        setOf(SKIN, DESKTOP_LOOK, "bubble", BOT_MESSAGE_COLORS, "theme", "contrast", "replySound", REPLY_VARIANT, BUSY_SETTING, COMPOSER_LAYOUT, "plainReplies", "toolStyle", "keepSteps", FILE_CHANGES)),
    HIDDEN("hidden", "Hidden artifacts", "Hidden file references include Bot names, folders and file names.",
        setOf("library")),
    FAVORITES("favorites", "Favorites and pages", "Share Quick Actions, targets, routines and any text in them. Saved replies and drafts stay here.",
        setOf("quickBoard")),
    LIBRARY("library", "Prompt library", "Saved prompts include the full text you wrote. Remove private information first.",
        setOf("snippets"));

    val key get() = "hermes-hq-sync.$field"
    fun enabled(prefs: JSONObject) = field in prefs.namesOf("synced")
}

private data class SharedSetting(val key: String, val type: String, val accepted: Set<String> = emptySet())
private val sharedControls = mapOf(
    BUSY_SETTING to SharedSetting("hqn.sendWhileBusy", "s", ReplyMode.entries.map { it.wire }.toSet()),
    COMPOSER_LAYOUT to SharedSetting("hqn.composerStyle", "s", setOf("classic", "compact")),
    SKIN to SharedSetting("hqn.theme.skin", "s", hermesSkinIds),
    DESKTOP_LOOK to SharedSetting("hqn.theme.desktopLook", "b"),
    "theme" to SharedSetting("hqn.appearance", "s", setOf("light", "dark", "system")),
    "contrast" to SharedSetting("hqn.theme.highContrast", "b"),
    "plainReplies" to SharedSetting("hqn.theme.plainReplies", "b"),
    "replySound" to SharedSetting("hqn.completionSoundOn", "b"),
    REPLY_VARIANT to SharedSetting("hqn.completionSoundVariant", "n"),
    FILE_CHANGES to SharedSetting(FILE_CHANGE_KEY, "s", fileChangeStyles.keys),
    "toolStyle" to SharedSetting("hq.chat.toolCallStyle", "s", setOf("line", "bottom", "header", "bubbles", "rows")),
    "keepSteps" to SharedSetting("hq.chat.toolCallsAfterReply", "s", setOf("keep", "hide"))
)
private const val PROMPTS = "hq.prompts.library"
private const val SYNC_MAX = 60_000
internal fun syncError(): Nothing = throw GatewayError("This gateway can’t sync these preferences safely. Local changes are saved.")

private fun JSONObject.keysList() = keys().asSequence().toList()
private fun validKey(value: String): Boolean = value.length in 1..2048 && '\u0000' !in value &&
    value !in setOf("constructor", "__proto__", "prototype")
private fun strings(value: Any?, size: Int, convert: (String) -> String = { it }): JSONArray {
    val list = (value as? JSONArray)?.strings().orEmpty().map(convert).filter(::validKey).distinct().take(size)
    return JSONArray(list)
}

internal fun sameJson(left: Any?, right: Any?): Boolean = when {
    left === right -> true
    left == null || right == null -> false
    left is JSONObject && right is JSONObject -> left.length() == right.length() &&
        left.keysList().all { right.has(it) && sameJson(left.opt(it), right.opt(it)) }
    left is JSONArray && right is JSONArray -> left.length() == right.length() &&
        (0 until left.length()).all { sameJson(left.opt(it), right.opt(it)) }
    left is Number && right is Number -> left.toDouble() == right.toDouble()
    else -> left == right
}

private fun promptRows(rows: JSONArray): JSONArray {
    val seen = mutableSetOf<String>()
    return JSONArray(rows.objects().mapNotNull { item ->
        val id = item.text("id")
        val text = item.opt("text") as? String
        if (!validKey(id) || text.isNullOrBlank() || text.length > 50000 || !seen.add(id)) return@mapNotNull null
        obj("id" to id, "title" to item.text("title").take(256), "text" to text,
            "updated" to item.optDouble("updated", 0.0).takeIf { it.isFinite() })
    }.take(500))
}

private fun links(rows: JSONArray) =
    JSONArray(SideThread.merge(rows.objects().mapNotNull(SideThread::parse)).map { it.json() })

private fun controlValue(setting: SharedSetting, value: Any?): Any? = when (setting.type) {
    "s" -> (value as? String)?.takeIf { it in setting.accepted }
    "b" -> value as? Boolean
    "n" -> validSound(value)
    else -> null
}

private fun hiddenKeys(rows: JSONArray) = JSONArray(rows.strings().filter {
    val parts = it.split('\u001f')
    parts.size == 2 && parts.all(::validKey)
}.distinct().takeLast(400))

/** A normalized, typed subset is used for comparisons, never a whole roster or wire envelope. */
internal fun SharedDoc.project(prefs: JSONObject): JSONObject = when (this) {
    SharedDoc.SETTINGS -> JSONObject().also { out ->
        projectMessageColors(prefs, out)
        for ((androidKey, spec) in sharedControls) {
            val value = if (androidKey == "keepSteps" && prefs.has(androidKey))
                (if (prefs.optBoolean(androidKey)) "keep" else "hide") else prefs.opt(androidKey)
            controlValue(spec, value)?.let { out.put(spec.key, it) }
        }
    }
    SharedDoc.HIDDEN -> obj("paths" to hiddenKeys(prefs.child("library").optJSONArray("hidden") ?: JSONArray()))
    SharedDoc.BOTS -> obj("pinOrder" to strings(prefs.opt("botPins"), 64) { it.removePrefix("bot:") },
        "rowOrder" to strings(prefs.opt("rowOrder"), 1000) { it.removePrefix("bot:") })
    SharedDoc.SESSIONS -> {
        val defaults = JSONObject()
        val source = prefs.child("projectBots")
        for (project in source.keysList()) if (validKey(project) && source.opt(project) is String && validKey(source.text(project)))
            defaults.put(project, source.text(project))
        obj("botThreads" to links(prefs.optJSONArray("botThreads") ?: JSONArray()),
            "favoriteProjects" to strings(prefs.opt("favoriteProjects"), 500),
            "projectOrder" to strings(prefs.opt("projectOrder"), 500),
            "chatOrder" to strings(prefs.opt("chatOrder"), 500), "projectBots" to defaults)
    }
    SharedDoc.FAVORITES -> favoriteProjection(prefs.child("quickBoard"))
    SharedDoc.LIBRARY -> obj(PROMPTS to promptRows(prefs.optJSONArray("snippets") ?: JSONArray()))
}

private fun SharedDoc.remote(raw: Any): JSONObject {
    val data = raw as? JSONObject ?: JSONObject()
    if (this != SharedDoc.HIDDEN && raw !is JSONObject) syncError()
    return when (this) {
        SharedDoc.SETTINGS -> JSONObject().also { out ->
            readMessageColors(data, out)
            for ((_, spec) in sharedControls) {
                val value = data.child(spec.key).child("v")
                if (value.length() == 1) controlValue(spec, value.opt(spec.type))?.let { out.put(spec.key, it) }
            }
            if (!data.has(FILE_CHANGE_KEY) || data.child(FILE_CHANGE_KEY).isNull("v")) {
                val legacy = data.child(LEGACY_FILE_CHANGE_KEY).child("v")
                if (legacy.length() == 1 && legacy.opt("b") is Boolean)
                    out.put(FILE_CHANGE_KEY, if (legacy.optBoolean("b")) "folded" else "off")
            }
        }
        SharedDoc.BOTS -> project(obj("botPins" to data.opt("pinOrder"), "rowOrder" to data.opt("rowOrder")))
        SharedDoc.SESSIONS -> project(data)
        SharedDoc.HIDDEN -> obj("paths" to hiddenKeys(raw as? JSONArray ?: syncError()))
        SharedDoc.FAVORITES -> favoriteProjection(data, remote = true)
        SharedDoc.LIBRARY -> {
            val content = data.child(PROMPTS)
            if (content.isNull("v")) return obj(PROMPTS to JSONArray())
            try {
                val bytes = Base64.getDecoder().decode(content.child("v").getString("d"))
                val rows = JSONArray(bytes.toString(Charsets.UTF_8))
                val clean = promptRows(rows)
                if (clean.length() != rows.length()) syncError()
                obj(PROMPTS to clean)
            } catch (_: Exception) { syncError() }
        }
    }
}

internal fun SharedDoc.adopt(prefs: JSONObject, merged: JSONObject) {
    when (this) {
        SharedDoc.SETTINGS -> {
            adoptMessageColors(merged, prefs)
            for ((androidKey, spec) in sharedControls) {
                val value = merged.opt(spec.key)
                if (value == null) prefs.remove(androidKey)
                else prefs.put(androidKey, if (androidKey == "keepSteps") value == "keep" else value)
            }
        }
        SharedDoc.HIDDEN -> {
            val local = prefs.child("library")
            val legacy = local.namesOf("hidden").filter { '\u001f' !in it }
            prefs.put("library", local.put("hidden", JSONArray(legacy + merged.namesOf("paths"))))
        }
        SharedDoc.BOTS -> {
            prefs.put("botPins", merged.optJSONArray("pinOrder") ?: JSONArray())
            prefs.put("rowOrder", merged.optJSONArray("rowOrder") ?: JSONArray())
        }
        SharedDoc.SESSIONS -> {
            val existing = prefs.rows("botThreads").mapNotNull(SideThread::parse).associateBy { it.key }
            val rows = merged.rows("botThreads").mapNotNull(SideThread::parse)
            prefs.put("botThreads", JSONArray(rows.map { row ->
                val previous = existing[row.key]?.takeIf { it.anchor.parentId == row.anchor.parentId }
                row.json().put("messageKey", previous?.anchor?.messageKey)
            }))
            for (field in localKeys - "botThreads") prefs.put(field, merged.opt(field))
        }
        SharedDoc.FAVORITES -> {
            if (merged.length() > 0) prefs.put("quickBoard",
                com.hqbot.android.quick.withQuickFavorites(prefs.child("quickBoard"), favoriteProjection(merged, remote = true)))
        }
        SharedDoc.LIBRARY -> prefs.put("snippets", merged.optJSONArray(PROMPTS) ?: JSONArray())
    }
}

private fun mergeArray(field: String, base: JSONArray, mine: JSONArray, theirs: JSONArray): JSONArray {
    fun index(list: JSONArray): Map<String, Any> = (0 until list.length()).associate { at ->
        val item = list.get(at)
        val identity = when {
            item !is JSONObject -> item.toString()
            field == "botThreads" -> threadKey(item.text("profile"), item.text("storedId"))
            else -> item.text("id")
        }
        identity to item
    }
    val before = index(base)
    val left = index(mine)
    val right = index(theirs)
    val reorder = before.keys.filter(left::containsKey) != left.keys.filter(before::containsKey)
    val keys = if (reorder) left.keys + right.keys else right.keys + left.keys
    val values = keys.mapNotNull { key ->
        if (key in before && (key !in left || key !in right)) null
        else if (key in left && (key !in right || !sameJson(before[key], left[key]))) {
            val item = left[key]
            if (field in setOf("tiles", "pages") && item is JSONObject)
                favoriteExtensions(item, right[key] as? JSONObject, before[key] as? JSONObject) else item
        } else right[key]
    }
    return when (field) {
        "botThreads" -> links(JSONArray(values))
        "tiles", "pages" -> JSONArray(values)
        "paths" -> JSONArray(values.takeLast(400))
        "pinOrder" -> JSONArray(values.take(64))
        "rowOrder" -> JSONArray(values.take(1000))
        else -> JSONArray(values.take(500))
    }
}

/** Rebase by identity. Removed items stay removed. A later edit in the UI wins over a network response. */
internal fun mergeShared(base: JSONObject?, local: JSONObject, remote: JSONObject): JSONObject {
    val result = remote.copyObject()
    for (field in (base?.keysList().orEmpty() + local.keysList()).distinct()) {
        val old = base?.opt(field)
        val here = local.opt(field)
        if (sameJson(old, here)) continue
        val there = remote.opt(field)
        when {
            here is JSONArray && there is JSONArray -> if (base != null || !favoriteHome(field, here, there)) {
                result.put(field, mergeArray(field, old as? JSONArray ?: JSONArray(), here, there))
            }
            here is JSONObject && there is JSONObject -> result.put(field, mergeShared(old as? JSONObject, here, there))
            base == null && remote.has(field) -> continue
            else -> result.put(field, here)
        }
    }
    return result
}

internal data class SharedMerge(val value: JSONObject, val update: JSONObject? = null)

internal fun SharedDoc.reconcile(base: JSONObject?, local: JSONObject, raw: Any?, now: Long): SharedMerge {
    val envelope = raw as? JSONObject
    if (raw != null && (envelope == null || envelope.opt("v") !is Number || envelope.optInt("v") != 1 ||
        envelope.opt("at") !is Number || envelope.optLong("at") !in 0..9007199254740990L ||
        envelope.isNull("data") || envelope.toString().toByteArray().size > 65536)) syncError()
    val data = envelope?.get("data")
    val theirs = if (data != null) remote(data) else project(JSONObject())
    val mine = if (this == SharedDoc.SETTINGS && base == null && data is JSONObject)
        local.copyObject().apply { keysList().filter { data.has(it) && !theirs.has(it) }.forEach(::remove) } else local
    val merged = if (data == null && base == null) mine else mergeShared(base, mine, theirs)
    if (this == SharedDoc.FAVORITES && merged.length() > 0) favoriteProjection(merged, remote = true)
    if (sameJson(theirs, merged)) return SharedMerge(merged)
    val at = maxOf(now, (envelope?.optLong("at") ?: 0L) + 1)
    val output = (data as? JSONObject)?.copyObject() ?: JSONObject()
    for (key in (merged.keysList() + theirs.keysList()).distinct()) {
        if (sameJson(merged.opt(key), theirs.opt(key))) continue
        val value = merged.opt(key)
        if (this == SharedDoc.SETTINGS || this == SharedDoc.LIBRARY) {
            val before = output.child(key)
            if (before.has("v") && !before.isNull("v") && !theirs.has(key)) syncError()
            val encoded = when {
                value == null -> JSONObject.NULL
                this == SharedDoc.LIBRARY -> obj("d" to Base64.getEncoder().encodeToString(value.toString().toByteArray()))
                key == MESSAGE_COLOR_WIRE || botForMessageKey(key) != null ->
                    obj("s" to (messageChoice(value, key == MESSAGE_COLOR_WIRE) ?: syncError()))
                else -> obj((sharedControls.values.firstOrNull { it.key == key } ?: syncError()).type to value)
            }
            val previousAt = before.optLong("at", 0)
            if (previousAt !in 0..9007199254740990L) syncError()
            output.put(key, obj("at" to maxOf(at, previousAt + 1), "v" to encoded))
            if (this == SharedDoc.SETTINGS && key == FILE_CHANGE_KEY) {
                // iOS and Electron both preserve the earlier visibility flag for older readers.
                val legacy = output.child(LEGACY_FILE_CHANGE_KEY)
                val last = legacy.optLong("at", 0)
                if (last !in 0..9007199254740990L) syncError()
                if (!legacy.isNull("v") && (legacy.child("v").length() != 1 || legacy.child("v").opt("b") !is Boolean)) syncError()
                output.put(LEGACY_FILE_CHANGE_KEY, obj("at" to maxOf(at, last + 1),
                    "v" to if (value == null) JSONObject.NULL else obj("b" to (value != "off"))))
            }
        } else {
            output.put(key, if (key == "rowOrder" && value is JSONArray && value.length() == 0) JSONObject.NULL else value)
        }
    }
    val wire = if (this == SharedDoc.HIDDEN) merged.getJSONArray("paths") else output
    val update = obj("v" to 1, "at" to at, "by" to "HQ Bot on Android", "data" to wire)
    if (update.toString().toByteArray().size > SYNC_MAX)
        throw GatewayError("This sync record is larger than 60 KB. Changes are saved on this device.")
    return SharedMerge(merged, update)
}
