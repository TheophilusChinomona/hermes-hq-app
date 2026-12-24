package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject

internal fun String.threadOwner(): String? {
    val key = removePrefix("new/")
    val length = key.substringBefore(':').toIntOrNull() ?: return null
    val body = key.substringAfter(':', "")
    return if (length in 1..body.length) body.take(length) else null
}

private fun String.replacingOwner(old: String, new: String): String {
    val fresh = if (startsWith("new/")) "new/" else ""
    return fresh + threadKey(new, removePrefix(fresh + threadKey(old, "")))
}

/** Keys in the encrypted index include fresh chats and project drafts outside the roster window.
 * Index a write first, and forget a removal last. A failed write can leave a stale reference,
 * but a process death between steps cannot hide an existing draft. Only used on the ordered IO dispatcher. */
internal fun LocalStore.saveChatRecord(path: String, data: JSONObject?) {
    val owner = path.substringBefore('/')
    val nested = path.substringAfter('/', "")
    val kind = nested.substringBefore('/')
    if (kind != "history" && kind != "draft" && kind != "instructions") {
        if (data == null) remove(path) else write(path, data)
        return
    }
    val key = nested.substringAfter('/')
    val index = "$owner/$kind-index"
    val keys = read(index)?.namesOf("keys").orEmpty()
    if (data == null) {
        remove(path)
        if (key in keys) write(index, obj("keys" to JSONArray(keys - key)))
    } else {
        if (key !in keys) write(index, obj("keys" to JSONArray(keys + key)))
        write(path, data)
    }
}

internal fun LocalStore.draftsInUse(owner: String): Set<String> {
    val index = "$owner/draft-index"
    val keys = read(index)?.namesOf("keys").orEmpty()
    val live = keys.filterTo(mutableSetOf()) { key -> read("$owner/draft/$key")?.let(Draft::parse)?.empty == false }
    if (keys.size != live.size) write(index, obj("keys" to JSONArray(live)))
    return live
}

internal fun LocalStore.retireHistory(owner: String, profile: String, legacy: List<String>) {
    updateCardEdits(owner) { it.removeProfile(profile) }
    val index = "$owner/history-index"
    val keys = read(index)?.namesOf("keys").orEmpty()
    val affected = (keys + legacy).filterTo(mutableSetOf()) { it.threadOwner() == profile }
    affected.forEach { remove("$owner/history/$it") }
    write(index, obj("keys" to JSONArray(keys - affected)))
}

/** Only rebind local preferences after a verified gateway rename. Cached transcripts are
 * never copied to a new handle. A later re-use of the old handle gets no former identity. */
internal fun JSONObject.rebindProfile(old: String, new: String?): JSONObject {
    require(old.isNotBlank() && old != new)
    val next = copyObject()
    if (next.text(SHORTCUT_BOT) == old) next.put(SHORTCUT_BOT, new)
    if (next.opt(MAIN_CHAT_BOT) == old) next.put(MAIN_CHAT_BOT, new.orEmpty())
    if (next.text(LAST_BOT) == old) next.put(LAST_BOT, new)
    if (next.child(LAST_CHAT).text("bot") == old) next.remove(LAST_CHAT)
    for (key in listOf("muted", "hiddenBots", "botPins", "rowOrder")) {
        if (next.has(key)) next.put(key, JSONArray(next.namesOf(key).mapNotNull { if (it == old) new else it }.distinct()))
    }
    for (key in listOf("faces", BOT_MESSAGE_COLORS, "muteUntil", "reactionPolicies", "chatsUnderBots", FOLDER_DEFAULTS, ARCHIVE_SETTINGS, BOT_SPEECH, BOT_VOICE_ENGINES, LAST_PROJECTS)) {
        val map = next.child(key)
        val entry = map.remove(old)
        if (new != null && entry != null) map.put(new, entry)
    }
    // A handle may be reused after a rename or deletion. Its next owner must never
    // inherit drafts or receipts from a previously bound telephone identity.
    val phones = next.child("phoneOwners").copyObject()
    phones.put(old, id())
    if (new != null) phones.put(new, id())
    next.put("phoneOwners", phones)
    for (key in listOf("read", "saved", "reactions", "chatPins", "chatModels", "browserWorkspaces", "dismissedActivity", THREAD_BACKGROUNDS)) {
        val map = next.child(key)
        for (source in map.keys().asSequence().filter { it.threadOwner() == old }.toList()) {
            val entry = map.remove(source)
            if (new != null) map.put(source.replacingOwner(old, new), entry)
        }
    }
    if (next.has("botThreads")) next.put("botThreads", JSONArray(next.rows("botThreads").mapNotNull {
        if (it.text("profile") != old) it else new?.let { handle -> it.put("profile", handle) }
    }))
    return next.migrateChatRows(old, new)
}
