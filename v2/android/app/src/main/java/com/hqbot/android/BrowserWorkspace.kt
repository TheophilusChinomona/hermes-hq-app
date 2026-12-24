package com.hqbot.android

import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject

internal data class BrowserTab(val id: String = id(), val address: String = "", val title: String = "",
                               val resume: Boolean = false) {
    val safeAddress get() = draftLink(address)
    val displayName get() = title.ifBlank { address.toHttpUrlOrNull()?.host ?: "New tab" }
    fun persisted(): JSONObject? {
        val url = safeAddress ?: return null
        // A page title can echo the query string. Persist the host instead on a private URL.
        val name = if (url == address) displayName.take(100) else url.toHttpUrlOrNull()?.host.orEmpty()
        return obj("url" to url, "name" to name)
    }
    companion object {
        fun restore(value: JSONObject): BrowserTab? {
            val raw = value.opt("url") as? String ?: return null
            if (raw != draftLink(raw)) return null
            return BrowserTab(address = raw, title = pageTitle(value.text("name")), resume = true)
        }
    }
}

internal fun pageTitle(title: String) = title.replace(Regex("""[\p{Cc}\p{Cf}\s]+"""), " ").trim().take(100)
internal fun askPageTitle(title: String): String {
    val clean = pageTitle(title)
    return if (clean.isEmpty()) "What should I know about this page?" else "What should I know about “$clean”?"
}

internal data class BrowserTabs(
    val tabs: List<BrowserTab> = listOf(BrowserTab()), val index: Int = 0,
    val pins: List<BrowserTab> = emptyList(), val rememberTabs: Boolean = false
) {
    val active get() = tabs[index]
    val pinned get() = pins.any { it.address == active.safeAddress }
    fun open(tab: BrowserTab = BrowserTab()) = if (tabs.size < 12)
        copy(tabs = tabs + tab.copy(id = id(), resume = false), index = tabs.size) else this
    fun close(id: String): BrowserTabs {
        val left = tabs.filterNot { it.id == id }
        if (left.isEmpty()) return copy(tabs = listOf(BrowserTab()), index = 0)
        val activeIndex = left.indexOfFirst { it.id == active.id }
        return copy(tabs = left, index = if (activeIndex == -1) index.coerceAtMost(left.lastIndex) else activeIndex)
    }
    fun update(id: String, url: String, title: String) =
        copy(tabs = tabs.map { if (it.id == id) it.copy(address = url, title = pageTitle(title), resume = false) else it })
    fun pin(): BrowserTabs {
        val saved = active.persisted()?.let(BrowserTab::restore) ?: return this
        if (pinned) return unpin(saved.address)
        if (pins.size >= 48) throw GatewayError("Unpin a page first. This workspace can keep up to 48.")
        return copy(pins = listOf(saved) + pins)
    }
    fun unpin(url: String) = copy(pins = pins.filterNot { it.address == url })
    fun visit(page: BrowserTab): BrowserTabs {
        val at = tabs.indexOfFirst { it.address == page.address }
        if (at >= 0) return copy(tabs = tabs.mapIndexed { i, item -> if (i == at) item.copy(resume = false) else item }, index = at)
        // A blank page has its own address bar and WebView lifecycle. Replace its
        // identity when a bookmark opens in that slot, including in a one-tab window.
        if (active.address.isBlank()) return copy(tabs = tabs.mapIndexed { i, item ->
            if (i == index) page.copy(id = id(), resume = false) else item
        })
        if (tabs.size >= 12) throw GatewayError("Close a tab before opening this page.")
        return open(page)
    }
    /** Pause every loaded page before switching browser profiles. Never replay a private query or title. */
    fun paused() = copy(tabs = tabs.map { tab ->
        tab.persisted()?.let(BrowserTab::restore)?.copy(id = tab.id) ?: BrowserTab(id = tab.id)
    })
    fun persisted(): JSONObject? {
        if (!rememberTabs && pins.isEmpty()) return null
        val kept = if (rememberTabs) tabs.mapNotNull { it.persisted() } else emptyList()
        val activeIndex = if (!rememberTabs || active.safeAddress == null) 0 else
            tabs.take(index).count { it.safeAddress != null }
        return obj("remember" to rememberTabs, "index" to activeIndex, "tabs" to JSONArray(kept),
            "pins" to JSONArray(pins.mapNotNull { it.persisted() }))
    }
    companion object {
        fun restore(data: JSONObject): BrowserTabs {
            val keep = data.opt("remember") == true
            val list = if (keep) data.rows("tabs").take(12).mapNotNull(BrowserTab::restore) else emptyList()
            val tabs = list.ifEmpty { listOf(BrowserTab()) }
            return BrowserTabs(tabs, data.optInt("index").coerceIn(tabs.indices),
                data.rows("pins").take(48).mapNotNull(BrowserTab::restore).distinctBy { it.address }, keep)
        }
    }
}

internal fun HqModel.webTabs(owner: String): BrowserTabs = browserTabs.getOrPut(owner) {
    BrowserTabs.restore(prefs.child("browserWorkspaces").child(owner))
}

internal fun HqModel.updateWebTabs(owner: String, value: BrowserTabs?) {
    if (value != null) browserTabs[owner] = value else browserTabs.remove(owner)
    val stored = value?.persisted()
    if (!sameJson(stored, prefs.child("browserWorkspaces").opt(owner)))
        setScoped("browserWorkspaces", owner, stored)
}
