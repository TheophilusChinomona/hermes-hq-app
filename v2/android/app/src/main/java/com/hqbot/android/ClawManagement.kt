package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import com.hqbot.android.clawdevices.ClawDevicesPage
import com.hqbot.android.clawimport.MemoryImportPage

/** Losing the original socket, agent or page invalidates every pending review. */
@Composable
internal fun ClawManagement(model: HqModel, api: ClawGateway, route: String) {
    val generation = model.workEpoch
    val socket = api.connectionEpoch
    key(api, generation, socket, route) {
        fun current() = socket != null && api.connectionEpoch == socket && model.workEpoch == generation &&
            model.api === api && model.currentGateway(api) && !model.credentialsForm && !model.switching &&
            model.inForeground && model.nav.page == route
        when (route) {
            "openclaw:mcp" -> com.hqbot.android.clawmcp.ClawMcpPage(
                api, api::can, ::current, { api.submitMcp(it, ::current) }, model::back)
            "openclaw:jobs" -> com.hqbot.android.clawcron.ClawCronPage(
                api, api::can, ::current, { api.submitCron(it, ::current) }, model::back)
            "openclaw:channels" -> com.hqbot.android.clawchannels.ClawChannelsPage(
                api, com.hqbot.android.clawchannels.ChannelGrants(api::canReadChannel, api::canCheckChannel),
                ::current, { api.checkChannel(it, ::current) }, model::back)
            "openclaw:voice" -> com.hqbot.android.clawvoice.ClawVoicePage(
                api, api::can, ::current, { api.submitVoice(it, ::current) }, model::back)
            "openclaw:live" -> com.hqbot.android.clawlive.LivePage(api, ::current)
            "openclaw:files" -> com.hqbot.android.clawfiles.AgentFilesPage(api, ::current)
            "openclaw:custodian" -> if (api.can(com.hqbot.android.clawpages.CARETAKER)) {
                com.hqbot.android.clawpages.CaretakerPage(model, api, ::current)
            } else {
                com.hqbot.android.clawpages.ClawWorkspace(route, api, api::can, ::current) {
                    if (current()) model.append(it)
                }
            }
            "openclaw:skills", "openclaw:plugins" -> com.hqbot.android.clawcatalog.ClawCatalogPage(
                route, api, api::can, ::current, { api.submitCatalog(it, ::current) }, model::back)
            "openclaw:devices" -> ClawDevicesPage(api, api.thisDevice, api::can, ::current,
                submit = { change -> api.submitDevice(change, ::current) }, onClose = model::back)
            "openclaw:memory-import" -> MemoryImportPage(api, api::can, ::current, onMemory = {
                if (current() && clawAvailable("openclaw:memory", api::can)) model.navigate("openclaw:memory")
            }, onClose = model::back)
        }
    }
}
