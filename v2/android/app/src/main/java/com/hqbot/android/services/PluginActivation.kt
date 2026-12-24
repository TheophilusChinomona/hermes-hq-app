package com.hqbot.android.services

import org.json.JSONObject

/** Installed, enabled and available in an open chat are independent facts. A plugin
 * update can be on disk even if the running gateway did not reload it. */
internal fun pluginActivation(answer: JSONObject): String? {
    val activation = answer.nested("activation")
    val missing = activation.optJSONArray("missing_dependencies")?.length() ?: 0
    val started = activation.nested("activated_now")
    val deferred = activation.nested("deferred")
    fun JSONObject.hasRows() = keys().asSequence().any { (optJSONArray(it)?.length() ?: 0) > 0 }
    return buildList {
        if (!activation.isNull("load_error") && activation.opt("load_error") !in listOf("", false))
            add("The plugin couldn’t load. Check dependencies.")
        if (missing > 0) {
            add(if (missing == 1) "A required dependency is missing." else "$missing required dependencies are missing.")
        }
        if (answer.flag("restart_required")) add("Restart the gateway to finish activation.")
        if (isEmpty() && answer.flag("gateway_reloaded") && started.hasRows())
            add("The gateway reloaded and reports active components.")
        if (deferred.hasRows()) add("Some changes need a new chat.")
    }.joinToString(" ").ifBlank { null }
}

internal fun verifiedPluginRevision(before: InstalledPlugin, rows: List<InstalledPlugin>): InstalledPlugin {
    val after = rows.singleOrNull { it.key == before.key || it.name == before.name }
    val expected = before.targetSha.takeIf { Regex("[0-9a-fA-F]{40,64}").matches(it) }
    val match = after != null && after.name == before.name && after.key == before.key &&
        before.source == after.source && before.catalog == after.catalog && before.enabled == after.enabled &&
        (if (expected != null) expected.equals(after.currentSha, ignoreCase = true)
         else before.target.isNotEmpty() && before.target == after.version && after.version != before.version)
    insist(match, "The installed version or enabled state couldn’t be verified. Refresh before trying again.")
    return checkNotNull(after)
}

internal suspend fun ServiceGateway.pluginUpdateReceipt(before: InstalledPlugin, answer: JSONObject): String {
    val outcome = pluginOutcome(answer)
    val activation = answer.nested("activation")
    if (!activation.isNull("name")) insist(activation.id("name") == before.name, CHANGED)
    val fresh = optionalRead { plugins() } ?: problem("Couldn’t verify the installed plugin. Refresh before trying again.")
    verifiedPluginRevision(before, fresh)
    return "Installed revision and enabled state verified. " + outcome
}
