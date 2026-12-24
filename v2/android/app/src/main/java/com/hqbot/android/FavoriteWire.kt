package com.hqbot.android

import com.hqbot.android.quick.quickFavoritesDocument
import com.hqbot.android.quick.withQuickFavorites
import org.json.JSONArray
import org.json.JSONObject

/** Only tiles and pages are owned here. The native clients may store future fields in the envelope. */
internal fun favoriteProjection(input: JSONObject, remote: Boolean = false): JSONObject {
    if (!remote && input.length() == 0) return JSONObject()
    val state = if (remote) withQuickFavorites(JSONObject(), input) else input
    val shared = quickFavoritesDocument(state) ?: syncError()
    fun unique(rows: JSONArray) {
        val ids = hashSetOf<String>()
        for (index in 0 until rows.length()) {
            val row = rows.optJSONObject(index) ?: syncError()
            val id = row.opt("id") as? String ?: syncError()
            if (id.isBlank() || id != id.trim() || id.length > 2048 || id.any { it.isISOControl() } || !ids.add(id)) syncError()
            row.optJSONArray("steps")?.let { unique(it) }
        }
    }
    for (field in listOf("pages", "tiles")) unique(shared.getJSONArray(field))
    return obj("pages" to shared.getJSONArray("pages"), "tiles" to shared.getJSONArray("tiles"))
}

internal fun favoriteHome(field: String, left: JSONArray, right: JSONArray): Boolean {
    if (field != "pages" || left.length() != 1 || right.objects().none { it.text("id") == "main" }) return false
    val row = left.optJSONObject(0) ?: return false
    return row.text("id") == "main" && row.text("name") == "Home" && row.text("symbol") in setOf("", "house.fill")
        && row.keys().asSequence().all { it in setOf("id", "name", "symbol") }
}

/** Preserve unknown properties, including on routine steps. Never splice two action targets together. */
internal fun favoriteExtensions(chosen: JSONObject, remote: JSONObject?, before: JSONObject?): JSONObject {
    if (remote == null || chosen.text("id") != remote.text("id") || chosen.opt("kind") != remote.opt("kind") ||
        chosen.opt("gatewayId") != remote.opt("gatewayId")) return chosen
    val updated = chosen.copyObject()
    for (key in remote.keys()) {
        if (key !in com.hqbot.android.quick.actionFields && (!chosen.has(key) || sameJson(before?.opt(key), chosen.opt(key))))
            updated.put(key, remote.get(key))
    }
    if (chosen.optJSONArray("steps") != null && remote.optJSONArray("steps") != null) {
        val latest = remote.rows("steps").associateBy { it.text("id") }
        val old = before?.rows("steps").orEmpty().associateBy { it.text("id") }
        updated.put("steps", JSONArray(chosen.rows("steps").map { row ->
            val id = row.text("id")
            favoriteExtensions(row, latest[id], old[id])
        }))
    }
    return updated
}
