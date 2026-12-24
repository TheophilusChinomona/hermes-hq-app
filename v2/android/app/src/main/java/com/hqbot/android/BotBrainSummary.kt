package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.modelpolicies.ModelMenus
import com.hqbot.android.sessioninfo.SessionInfoRows
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal data class BotBrainSummary(val effort: String, val context: String, val subagents: String)

/** Keep just the three labels. A failed read must not imply default settings. */
internal fun brainSummary(
    data: JSONObject, profile: String, labels: ModelMenus? = null,
): BotBrainSummary? {
    if (data.opt("ok") == false || !data.isNull("error") ||
        listOf("profile_id", "profile_name", "profile").any { !data.isNull(it) && data.opt(it) != profile } ||
        listOf("agent", "model_context_length", "delegation", "model", "compression").none(data::has)) return null
    val agent = data.optJSONObject("agent")
    val raw = agent?.opt("reasoning_effort")
    val effort = when {
        raw == false -> DefaultEffort.OFF
        raw == null || raw == JSONObject.NULL -> DefaultEffort.MEDIUM
        raw is String -> DefaultEffort.read(raw)
        else -> null
    }?.title.orEmpty()
    val limit = data.opt("model_context_length")
    val size = when (limit) {
        null, JSONObject.NULL -> 0L
        is Number -> limit.toLong().takeIf { it.toDouble() == limit.toDouble() }
        is String -> limit.trim().toLongOrNull()
        else -> null
    }
    val window = when {
        size == null || size < 0 -> ""
        size == 0L -> "Automatic"
        else -> SessionInfoRows.count(size)
    }
    val delegation = data.child("delegation")
    val backend = delegation.text("backend").trim()
    val model = delegation.text("model").trim()
    val subagents = when {
        backend.isNotBlank() && backend != "default" -> when (backend) {
            "model_map" -> "Model routes"
            "profile_routes" -> "Profile routes"
            "profile", "profiles" -> "Profiles"
            "daybreak" -> "Daybreak"
            "moa" -> "Mixture of Agents"
            else -> "Custom"
        }
        model.isNotEmpty() && model.length <= 200 && model.all { it.isLetterOrDigit() || it in "-/:_@.[]" } ->
            modelTitle(model, delegation.text("provider"), labels)
        model.isNotEmpty() || delegation.text("base_url").isNotBlank() -> "Custom"
        else -> "Default"
    }
    return BotBrainSummary(effort, window, subagents)
}

@Composable internal fun rememberBrainSummary(m: HqModel, bot: Bot): BotBrainSummary? {
    val account = m.account?.key
    val profile = bot.key
    val api = m.api?.takeIf {
        it !is ClawGateway && m.online && it.accountId == account && it.profile == profile && !m.switching
    }
    var summary by remember(api, account, profile) { mutableStateOf<BotBrainSummary?>(null) }
    LaunchedEffect(api, account, profile) {
        if (api == null) return@LaunchedEffect
        val result = try {
            val data = if (api is DemoGateway) JSONObject(api.policies.config)
            else api.request("/api/config", profile = profile)
            brainSummary(data, profile, (api as? HermesGateway)?.menuLabels)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) { null }
        if (m.api === api && api.profile == profile && m.bot?.key == profile && m.account?.key == account)
            summary = result
    }
    return summary
}
