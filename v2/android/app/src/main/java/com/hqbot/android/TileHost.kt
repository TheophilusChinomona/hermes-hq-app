package com.hqbot.android

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import com.hqbot.android.library.LibraryDemo
import com.hqbot.android.tilecreation.CreationContent
import com.hqbot.android.tilecreation.TileCreation
import com.hqbot.android.tilecreation.TileCreationHost
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import com.hqbot.android.library.LocalTileHost
import com.hqbot.android.library.TileHost
import com.hqbot.android.livetiles.LiveTilePin

/** Bind the review to the exact board and chat, including when a different Bot owns the card. */
@Composable
internal fun WithTileHost(m: HqModel, api: MobileGateway, content: @Composable () -> Unit) {
    val host = remember(m, api, m.account?.name) {
        fun current(pin: LiveTilePin) = m.nav.page == "pinned" && m.api === api && !m.switching &&
            m.currentGateway(api) && pin.accountId == api.accountId && m.bots.any { it.key == pin.profile }

        fun destination(pin: LiveTilePin): ThreadRef? {
            if (!current(pin) || !m.inForeground || m.changing || pin.sessionId.isEmpty()) return null
            val ref = m.threads.singleOrNull { it.profile == pin.profile && it.sid == pin.sessionId } ?: return null
            val chat = m.chats[ref.key]
            if (ref.archived || ref.protected || ref.key in m.deletingKeys || m.loading[ref.key] == true ||
                m.sending[ref.key] == true || m.drafts[ref.key]?.uncertain == true || ref.key in m.transfers ||
                m.unconfirmed.values.any { it.thread.key == ref.key } || chat?.running == true || chat?.held == true ||
                chat?.questions?.isNotEmpty() == true || chat?.queue?.isNotEmpty() == true) return null
            return ref
        }

        fun mailChat(pin: LiveTilePin): ThreadRef? {
            if (!current(pin) || m.readOnly || pin.profile in hiddenBots(m.bots, m.prefs)) return null
            val owner = m.bots.singleOrNull { it.key == pin.profile } ?: return null
            val chatId = pin.sessionId.ifBlank { owner.primaryChat }
            return destination(pin.copy(sessionId = chatId))
        }
        TileHost(m.account?.name.orEmpty(), ::current, { destination(it) == null }, { mailChat(it) != null },
            { owner, selection, document ->
                val ref = mailChat(owner)
                val text = selection.draft(document)
                if (ref == null || text == null) false else {
                    if (m.selected?.key != ref.key) m.open(ref)
                    if (m.selected?.key == ref.key) {
                        m.append(text)
                        true
                    } else false
                }
            }) { access, request ->
            val ref = destination(request.owner)
            if (ref == null) false else {
                val text = request.takeDraft(access, api.accountId, ref.profile, ref.sid)
                if (text == null) false else {
                    if (m.selected?.key != ref.key) m.open(ref)
                    if (m.selected?.key == ref.key) {
                        m.append(text)
                        true
                    } else false
                }
            }
        }
    }
    CompositionLocalProvider(LocalTileHost provides host,
        com.hqbot.android.tilecreation.LocalTileBotNames provides m.bots.associate { it.key to m.styled(it).name }) {
        when {
            m.nav.page != "pinned" -> content()
            api.demo -> {
                val sample = remember(api) { LibraryDemo.forAccount(api.accountId, api.profile, api.profiles).requests() }
                val engine = remember(sample, api.profile) {
                    TileCreation(sample.api(api.profile), sample.store, sample::api)
                }
                CreationContent(engine, {}, sample, content = content)
            }
            api is HermesGateway && !api.readOnly -> TileCreationScope(m, api, content)
            else -> content()
        }
    }
}

/** Resolve lazily. Listing a board mustn't bring every Bot online. The same resolved
 * connection must still own the review when the person confirms a write. */
private class TileBot(
    val model: HqModel, val primary: HermesGateway,
    override val profile: String, override val profiles: List<String>
) : HqApi {
    override val accountId = primary.accountId
    override val readOnly = primary.readOnly
    override val demo = false
    private var bound: HermesGateway? = null

    private suspend fun <T> authorized(run: suspend (HermesGateway) -> T): T =
        withContext(Dispatchers.Main.immediate) {
            fun current() = !readOnly && model.nav.page == "pinned" && model.inForeground && model.api === primary &&
                !model.credentialsForm && !model.switching && model.currentGateway(primary) &&
                primary.profiles == profiles && model.bots.any { it.key == profile }
            if (!current()) throw statusError(409)
            val target = if (profile == primary.profile) primary else
                model.profileGateway(primary, profile) as? HermesGateway ?: throw statusError(409)
            if (!current() || !model.currentGateway(target) || bound?.let { it !== target } == true)
                throw statusError(409)
            bound = target
            val value = run(target)
            if (!current() || !model.currentGateway(target)) throw statusError(409)
            value
        }

    override suspend fun rpc(method: String, params: JSONObject) = authorized { it.rpc(method, params) }
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) =
        authorized {
            if (method != "GET" || profile != this.profile) throw statusError(409)
            it.request(path, method, body, profile)
        }
    override suspend fun download(path: String, profile: String) = authorized {
        if (profile != this.profile) throw statusError(409)
        it.download(path, profile)
    }
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw statusError(403)
}

@Composable
private fun TileCreationScope(m: HqModel, api: HermesGateway, content: @Composable () -> Unit) {
    val profiles = api.profiles.toList()
    val routes = remember(api, profiles) {
        (profiles + api.profile).distinct().associateWith { TileBot(m, api, it, profiles) }
    }
    fun current() = m.api === api && m.online && m.inForeground && m.account?.key == api.accountId &&
        m.nav.page == "pinned" && !m.switching && !m.credentialsForm
    TileCreationHost(routes.getValue(api.profile), onOpenChat = { chat ->
        if (current() && chat.accountId == api.accountId && chat.profile in routes &&
            m.bots.any { it.key == chat.profile }) {
            val ref = m.threads.singleOrNull { it.profile == chat.profile && it.sid == chat.sessionId }
                ?: ThreadRef(chat.profile, chat.sessionId, "Tile request")
            if (!ref.archived && ref.key !in m.deletingKeys) m.open(ref)
            else m.notice = "This Tile request chat is no longer available."
        }
    }, apiForBot = routes::get, isCurrent = ::current, content = content)
}
