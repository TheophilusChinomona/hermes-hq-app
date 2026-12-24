package com.hqbot.android

import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

/** A display-only projection. Discard the describe and project payloads at the boundary. */
internal data class BotComparison(
    val model: String, val provider: String, val skills: List<String>?,
    val tools: List<String>?, val servers: List<String>?, val folders: List<String>?
) {
    override fun toString() = "BotComparison"
}

private fun String.comparisonLabel(): String? {
    val label = trim()
    if (label.isBlank() || label.length > 512 || label.any { it.isISOControl() || it.category == CharCategory.FORMAT } ||
        label.contains("://") || maskFields(label) != label) return null
    return label
}

private fun JSONObject.compareRows(key: String): List<JSONObject>? {
    val array = optJSONArray(key) ?: return null
    if (array.length() > 2000) return null
    return List(array.length()) { array.optJSONObject(it) ?: return null }
}

private fun JSONObject.enabledLabels(key: String): List<String>? {
    val rows = compareRows(key) ?: return null
    val names = sortedSetOf<String>()
    for (row in rows) {
        if (row.opt("enabled") == false) continue
        if (row.has("enabled") && row.opt("enabled") != true) return null
        names += (row.opt("name") as? String)?.comparisonLabel() ?: return null
    }
    return names.toList()
}

private fun JSONObject.currentFolders(owner: String): List<String>? {
    if (listOf("profile","profile_name").any { !isNull(it) && opt(it) != owner } ||
        opt("ok") == false || !isNull("error") || optBoolean("truncated") || optBoolean("has_more")) return null
    val rows = compareRows("projects") ?: return null
    val paths = sortedSetOf<String>()
    for (project in rows) {
        if (project.opt("archived") == true) continue
        if (project.has("archived") && project.opt("archived") != false) return null
        val folders = if (project.isNull("folders")) emptyList() else project.compareRows("folders") ?: return null
        for (entry in listOf(project.opt("primary_path")) + folders.map { it.opt("path") }) {
            if (entry == null || entry === JSONObject.NULL || entry == "") continue
            val path = (entry as? String)?.comparisonLabel() ?: return null
            if (paths.size >= 2000) return null
            paths += path
        }
    }
    return paths.toList()
}

internal fun botComparison(bot: Bot, details: JSONObject, projects: JSONObject?): BotComparison {
    if (details.opt("name") != bot.key || details.opt("ok") == false || !details.isNull("error") ||
        details.optBoolean("hidden") || details.child("ui_meta").child("hermes-bots").optBoolean("hidden"))
        throw GatewayError("This Bot changed. Choose it again.")
    val choice = details.child("model")
    return BotComparison(
        choice.text("default").comparisonLabel() ?: bot.model.comparisonLabel() ?: "Default",
        choice.text("provider").comparisonLabel() ?: bot.provider.comparisonLabel().orEmpty(),
        details.enabledLabels("skills"), details.enabledLabels("toolsets"),
        details.enabledLabels("mcp_servers"), projects?.currentFolders(bot.key)
    )
}

internal suspend fun ProfileTools.inspectForComparison(bot: Bot): BotComparison {
    if (bot.hidden || bot.key !in profiles) throw statusError(409)
    val details = rpcAs(bot.key, "profiles.describe", obj("name" to bot.key))
    if (details.opt("name") != bot.key) throw GatewayError("This Bot changed. Choose it again.")
    val projects = try { rpcAs(bot.key, "projects.list", obj()) }
    catch (cancel: CancellationException) { throw cancel }
    catch (_: Exception) { null }
    return botComparison(bot, details, projects)
}

internal fun comparableBots(bots: List<Bot>, current: String, hidden: List<String>, query: String): List<Bot> {
    val term = query.trim()
    return bots.filter { bot ->
        bot.key != current && !bot.hidden && bot.key !in hidden && listOf(
            bot.name, "@"+bot.key, bot.description, bot.model, bot.provider
        ).any { it.contains(term, true) }
    }.sortedByDescending { ("@" + it.key).equals(term, true) }
}

internal fun sampleComparison(bot: Bot): BotComparison {
    val design = bot.key == "ivy"
    fun names(vararg labels: String) = JSONArray(labels.map { obj("name" to it) })
    return botComparison(bot,
        obj("name" to bot.key, "skills" to names("Planning", if (design) "Materials" else "Writing"),
            "toolsets" to if (design) names("Files", "Images") else names("Calendar", "Files"),
            "mcp_servers" to if (design) names("Design library") else names()),
        obj("projects" to JSONArray().put(obj("primary_path" to if (design) "/Studio/Design" else "/Studio/Reports"))))
}
