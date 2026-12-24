package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.viewer.DISPLAY_PATH
import com.hqbot.android.viewer.ViewerDisplayListener
import com.hqbot.android.viewer.ViewerPage
import com.hqbot.android.viewer.validProfile
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.security.MessageDigest

private val browserStream = Regex("/api/plugins/(?:hermes-hq|dispatch)-browser/(?:activity|sessions/[0-9a-f]{24}/watch)")
internal fun browserStreamPath(path: String) = browserStream.matches(path)

internal class DisplayGrant private constructor(val viewer: String, val ticket: String) {
    val hash: String = MessageDigest.getInstance("SHA-256").digest(viewer.toByteArray(Charsets.UTF_8))
        .take(6).joinToString("") { "%02x".format(it.toInt() and 255) }
    fun lease(profile: String): JSONObject = obj("profile" to profile, "viewer_id" to viewer)
    companion object {
        fun read(packet: JSONObject, profile: String): DisplayGrant {
            fun unavailable(): Nothing = throw GatewayError("The computer isn’t sharing a screen with this Bot.")
            if (!validProfile(profile) || packet.opt("running") != true || packet.opt("path") != DISPLAY_PATH ||
                !packet.isNull("profile") && packet.opt("profile") != profile) unavailable()
            fun value(field: String) = (packet.opt(field) as? String)?.takeIf {
                it.length in 1..8192 && it.isNotBlank() && it.none(Char::isISOControl)
            } ?: unavailable()
            return DisplayGrant(value("viewer_id"), value("ticket"))
        }
    }
}

/** View lifetimes are tied to the original authenticated connection, including release on disposal. */
private class ViewerBridge(private val model: HqModel, private val anchor: MobileGateway,
                           override val profile: String) : HqApi by anchor {
    private suspend fun client(profile: String): HermesGateway {
        if (!validProfile(profile) || profile !in anchor.profiles && profile != anchor.profile) throw statusError(4064)
        return model.profileGateway(anchor, profile) as? HermesGateway ?: throw statusError(404)
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        require(method == "display.status" && params.length() == 1)
        val owner = params.getString("profile")
        return client(owner).rpc(method, obj("profile" to owner))
    }

    suspend fun stream(path: String, options: Map<String, String>, listener: WebSocketListener): WebSocket {
        require(options.isEmpty())
        if (path == DISPLAY_PATH) {
            val target = listener as? ViewerDisplayListener ?: throw GatewayError()
            val service = client(target.profile)
            return service.observe(target) {
                model.currentGateway(anchor) && model.currentGateway(service) && model.api === anchor
            }
        }
        require(browserStreamPath(path))
        return client(anchor.profile).pluginStream(path, emptyMap(), listener)
    }
}

@Composable internal fun WatchPage(m: HqModel, mode: String) {
    val api = m.api
    val origin = if (mode == "activity") m.screens.origin else null
    val use = origin?.use
    val thread = m.selected
    val profile = if (mode == "activity") use?.profile else thread?.profile
    val sid = if (mode == "activity") use?.sid else thread?.sid
    if (api == null || profile == null || sid == null || !m.currentGateway(api) ||
        mode != "activity" && api.profile != profile || m.bots.none { it.key == profile } ||
        m.engine == Engine.OPENCLAW) {
        EmptyState("Viewing unavailable", "Reconnect to this Bot and open the viewer again.", "Back", m::back)
        return
    }
    val viewer = remember(api, profile) { ViewerBridge(m, api, profile) }
    val roster = m.bots.map(m::styled)
    ViewerPage(viewer, sid, use?.kind?.viewer ?: mode, viewer::stream,
        labels = roster.associate { it.key to workspaceBotLabel(it, roster) }, onDraft = { words ->
        if (m.currentGateway(api) && m.api === api && m.nav.page in watchRoutes) {
            if (origin != null && m.screens.origin == origin) {
                m.back()
                m.libraryDraft(profile, sid, words)
            } else if (mode != "activity" && thread?.key == m.selected?.key) {
                m.back()
                m.append(words)
            }
        }
    }, onClose = { if (m.nav.page in watchRoutes) m.back() }, history = { chosen ->
        val chat = m.chat
        if (chat != null && chosen == profile && sid == chat.thread.sid && profile == chat.thread.profile)
            StepGallery(m, api, chat)
    })
}
