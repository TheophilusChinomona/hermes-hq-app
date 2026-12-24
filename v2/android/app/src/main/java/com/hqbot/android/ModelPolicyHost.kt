package com.hqbot.android

import androidx.compose.runtime.Composable
import com.hqbot.android.modelpolicies.Area
import com.hqbot.android.modelpolicies.ModelMenus
import com.hqbot.android.modelpolicies.ModelPoliciesPage
import com.hqbot.android.modelpolicies.modelMenusFromProfiles
import kotlinx.coroutines.CancellationException

internal val modelPolicyLinks = listOf(
    SettingLink("models", "modelPolicies", "Model settings", "model policies policy editor routing"),
) + Area.entries.map { area ->
    val synonyms = when (area) {
        Area.WINDOW -> "token limit context length"
        Area.FALLBACKS -> "backup model failover"
        Area.TASKS -> "auxiliary vision summaries"
        Area.MIXTURES -> "MoA blend aggregator"
        Area.MENUS -> "custom labels visibility curate rename hidden models"
        Area.TILES -> "dashboard schedule"
        else -> "subagents delegation"
    }
    SettingLink("models", "modelPolicies." + area.name, area.title, area.hint + " " + synonyms)
}

@Composable internal fun ModelPolicyHost(model: HqModel) {
    val api = model.api
    if (api == null || !model.currentGateway(api) || model.bot?.key != api.profile || model.engine == Engine.OPENCLAW) {
        EmptyState("Model settings unavailable", "Reconnect to this Bot to load its model settings.", "Back", model::back)
    } else ModelPoliciesPage(api, model::back, model.settingTarget?.key?.substringAfter('.', "").orEmpty(),
        model.bot?.let { model.styled(it).name }.orEmpty(), returnToBot = model.nav.back().page == "bot-info")
}

internal suspend fun MobileGateway.menuPreferences(): ModelMenus = when (this) {
    is DemoGateway -> policies.modelMenus()
    is ClawGateway -> ModelMenus()
    else -> try {
        val data = rpc("profiles.list", obj("include_sessions" to false))
        if (this is HermesGateway) readMenuLabels(data) else modelMenusFromProfiles(data)
    } catch (e: CancellationException) { throw e }
    catch (_: Exception) { ModelMenus() }
}

/** Aliases never replace wire IDs. Only extend providers actually offered to this Bot. */
internal fun ModelMenus.catalog(choices: List<ModelChoice>, active: ModelChoice): List<ModelChoice> {
    val seen = choices.groupBy { it.provider }
    val result = mutableListOf<ModelChoice>()
    for ((provider, rows) in seen) {
        val current = active.takeIf { it.provider == provider }?.model
        val visible = rows.filter { it.model == current || (!providerHidden(provider) && !modelHidden(provider, it.model)) }
        result.addAll(visible)
        if (provider.isNotBlank() && !providerHidden(provider)) {
            val known = rows.mapTo(mutableSetOf()) { it.model }
            visibleModels(provider, emptyList()).filterNot { it in known }.forEach { result.add(ModelChoice(it, provider)) }
        }
    }
    return result.distinctBy { it.provider to it.model }
}
