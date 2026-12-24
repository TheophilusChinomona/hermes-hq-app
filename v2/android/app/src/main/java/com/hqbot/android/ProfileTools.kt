package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import com.hqbot.android.groups.GroupSessionProtocol
import com.hqbot.android.groups.GroupsPage
import com.hqbot.android.groups.GroupsPolicy
import com.hqbot.android.groups.LocalGroupsPolicy
import com.hqbot.android.groups.LocalMemberChat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * Some tools manage more than one Bot. Keep their choice separate from the open chat.
 * Profile-specific requests use the corresponding connection, including operations like
 * reload.mcp that have no profile field in the RPC payload. Never follow a new gateway.
 */
internal class ProfileTools(
    private val origin: HqApi,
    private val select: suspend (String) -> HqApi
) : HqApi by origin {
    override suspend fun rpc(method: String, params: JSONObject) =
        rpcAs(params.text("profile").ifEmpty { origin.profile }, method, params)

    suspend fun rpcAs(bot: String, method: String, params: JSONObject): JSONObject {
        if (bot !in origin.profiles || params.has("profile") && params.text("profile") != bot) throw statusError(409)
        val target = select(bot)
        if (target.profile != bot || target.accountId != origin.accountId || target.demo != origin.demo)
            throw statusError(409)
        val result = target.rpc(method, params)
        if (select(bot) !== target) throw statusError(409)
        return result
    }
}

@Composable internal fun MultiBotPage(
    m: HqModel, api: MobileGateway, route: String, directoryHeader: @Composable () -> Unit = {},
    closeMembership: (() -> Unit)? = null
) {
    val tools = remember(m, api) {
        ProfileTools(api) { profile -> withContext(Dispatchers.Main.immediate) { m.profileGateway(api, profile) } }
    }
    val submit: (String) -> Unit = { text -> if (m.api === api && m.online) m.append(text) }
    if (route == "groups") {
        val policy = remember(api) {
            GroupsPolicy(readOnly = api.readOnly, connectionKey = id(),
                profileApprovalModes = api is HermesGateway && !api.readOnly,
                sessions = if ((api as? HermesGateway)?.authority == true)
                GroupSessionProtocol.Canonical else GroupSessionProtocol.Mobile)
        }
        val audio = remember(m, api) { m.roomAudio(api) }
        val openMember: (String, String) -> Boolean = { room, profile -> m.openMemberChat(api, room, profile) }
        CompositionLocalProvider(LocalGroupsPolicy provides policy, LocalMemberChat provides openMember,
            LocalHostedInbox provides m.roomInbox, com.hqbot.android.groups.LocalRoomAudio provides audio) {
            GroupsPage(tools, submit, m.pendingRoom, { m.pendingRoom = ""; m.startGroup = false }, directoryHeader, m.startGroup,
                closeMembership = closeMembership) { ids ->
                if (api.accountId == m.account?.key && ids != m.prefs.namesOf("groupsInUse").toSet())
                    m.set("groupsInUse", org.json.JSONArray(ids.sorted()))
            }
        }
    } else {
        val book = m.instructionBook?.takeIf { it.account == api.accountId } ?: return
        val link = m.settingTarget?.takeIf { it.page == route }
        val maintenance: com.hqbot.android.services.ChannelMaintenance = { ui ->
            val layer = ui.page
            Remote(api, ui.bot, read = { m.profileGateway(api, ui.bot) }) { selected, _ ->
                fun current() = m.api === api && m.currentGateway(api) && m.currentGateway(selected) &&
                    m.nav.page == "messaging" && ui.page === layer && !ui.leave && !m.switching && ui.gateway.writable
                com.hqbot.android.maintenance.MaintenancePage(selected,
                    current = ::current, busy = { m.maintenanceBusy() },
                    onReconnect = { if (current() && !m.maintenanceBusy()) m.refresh() },
                    onClose = { if (ui.page === layer) ui.back() },
                    onRestarted = { if (current()) { ui.channels.restarted(); ui.version++ } })
            }
        }
        CompositionLocalProvider(com.hqbot.android.services.LocalChannelMaintenance provides maintenance) {
            com.hqbot.android.services.ServicesPage(route, tools, submit, book, link?.key, {
                if (m.settingTarget == link) m.settingTarget = null
            }, brainEffort = m.brainDetail == BrainDetail.EFFORT) { profile ->
                Remote(api, profile, read = { m.profileGateway(api, profile) }) { selected, _ ->
                    CheckInPage(m, selected)
                }
            }
        }
    }
}
