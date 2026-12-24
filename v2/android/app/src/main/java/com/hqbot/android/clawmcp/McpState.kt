package com.hqbot.android.clawmcp

internal enum class McpWork(val label: String) {
    Loading("Loading MCP settings…"),
    Discovering("Finding apps for this conversation…"),
    Settings("Checking app settings…"),
    Searching("Searching for resource names…"),
    Checking("Checking the latest settings…"),
    Sending("Applying the reviewed change…"),
    Verifying("Checking the saved settings…"),
}

internal enum class McpNotice(val text: String, val problem: Boolean = true) {
    Access("The connection or profile changed. Reopen MCP Servers on the current gateway."),
    Load("Couldn’t check the server list. Refresh to try again."),
    Discovery("Couldn’t check the conversation’s apps. Refresh to try again."),
    Details("Couldn’t read app settings. Try again or refresh the list."),
    Search("Couldn’t search this server. Try again or refresh the list."),
    Expired("This review expired. Check the setting and review it again."),
    Changed("The settings changed or couldn’t be checked. Nothing was sent. Refresh before reviewing again."),
    Unknown("The gateway may have saved the change. Check the current settings before editing. Nothing will be resent."),
    Rechecked("The latest settings are shown. The earlier change couldn’t be confirmed."),
    Saved("The gateway confirmed the change.", false),
    Sample("Sample updated on this device. Changes reset when you close MCP Servers.", false),
}

internal class McpReview(val change: McpChange, val started: Long)

internal data class McpBrowser(
    val chats: List<McpChat>,
    val chat: McpChat?,
    val catalog: McpCatalog?,
    val group: McpGroup? = null,
    val settings: McpAppSettings? = null,
    val resources: McpResources? = null,
    val searched: String? = null,
)

internal data class McpView(
    val config: McpConfig? = null,
    val target: McpTarget? = null,
    val browser: McpBrowser? = null,
    val review: McpReview? = null,
    val acknowledged: Boolean = false,
    val work: McpWork? = null,
    val notice: McpNotice? = null,
    val stale: Boolean = false,
    val pending: McpChange? = null,
    val pendingRevision: String? = null,
) {
    val busy get() = work != null
    val ready get() = !busy && !stale && pending == null && review == null

    fun canBrowse(owner: McpOwner) = owner.reads(McpRead.Discover) &&
        (!owner.reads(McpRead.Config) || config?.appsEnabled == true)

    fun offer(owner: McpOwner, edit: McpEdit): McpChange? {
        if (!ready || config == null || target == null || browser?.group != null) return null
        return McpChange.offer(owner, config, target, edit)
    }

    fun uncertain() = copy(work = null, stale = true, notice = McpNotice.Unknown, browser = null)

    override fun toString() = "McpView"
}
