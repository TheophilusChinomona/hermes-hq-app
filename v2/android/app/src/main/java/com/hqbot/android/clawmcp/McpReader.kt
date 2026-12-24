package com.hqbot.android.clawmcp

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** All app methods have fixed read parameters. The host owns the connection and its grants. */
internal class McpReader(
    private val link: McpLink,
    private val sample: McpSample?,
    private val active: () -> Boolean,
) {
    private val owner = link.owner

    private suspend fun checkAccess(method: McpRead) {
        currentCoroutineContext().ensureActive()
        if (!active() || !owner.available || !link.current() || !owner.reads(method) ||
            owner.demo != (sample != null)) throw McpAccessChanged()
    }

    private suspend fun read(method: McpRead, params: JSONObject = JSONObject()): JSONObject {
        checkAccess(method)
        val result = withTimeout(15_000L) {
            if (sample != null) sample.read(method, params) else link.read(method, params)
        }
        checkAccess(method)
        return result
    }

    suspend fun config() = read(McpRead.Config).mcpConfig(owner)

    suspend fun chats(): List<McpChat> {
        val agents = if (owner.reads(McpRead.Agents)) read(McpRead.Agents) else null
        if (agents != null) mcpMainKey(owner, agents, null)
        val sessions = if (owner.reads(McpRead.Sessions))
            read(McpRead.Sessions, mcpSessionParams(owner.profile)) else null
        return mcpChats(owner, agents, sessions)
    }

    private fun params(chat: McpChat, group: McpGroup? = null): JSONObject {
        validMcp(chat.key.ordinaryKey(owner))
        val values = JSONObject().put("sessionKey", chat.key)
        if (group != null) {
            validMcp(group.grouped && mcpId(group.name) != null)
            values.put("serverName", group.name)
        }
        return values
    }

    suspend fun discover(chat: McpChat): McpCatalog =
        read(McpRead.Discover, params(chat)).mcpCatalog(owner, chat)

    suspend fun settings(chat: McpChat, group: McpGroup): McpAppSettings {
        validMcp(group.settings)
        return read(McpRead.Settings, params(chat, group).put("action", "read")).mcpAppSettings(owner, chat, group)
    }

    suspend fun mentions(chat: McpChat, group: McpGroup, query: String): McpResources {
        validMcp(mcpLabel(query) != null)
        return read(McpRead.Mentions, params(chat, group).put("query", query)).mcpResources(owner, chat, group)
    }
}
