package com.hqbot.android

import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.hqbot.android.linked.LinkedBotItem
import com.hqbot.android.linked.LinkedChoices
import com.hqbot.android.linked.LinkedManager
import com.hqbot.android.linked.LinkedRow
import org.json.JSONObject

/** One snapshot shared by the roster and its actions. Never resolve a result by display name. */
internal class LinkedDirectory(
    private val hub: LinkedHub,
    private val owner: Account,
    private val document: JSONObject,
    private val choices: LinkedChoices,
    private val homes: List<String>,
    val rows: List<LinkedRow>
) {
    fun open(item: LinkedRow, info: Boolean = false) {
        if (item.isVisible(owner, hub.sections, choices))
            hub.open(LinkedWorkspace(owner, item.account, item.row.bot.key, info))
    }

    private fun change(next: LinkedChoices) = hub.change(owner, document, next.json())

    @Composable
    fun Manage(close: () -> Unit) {
        LinkedManager(owner, hub.sections, choices, homes, ::change, hub::refresh, close)
    }

    @Composable
    fun Row(item: LinkedRow) {
        LinkedBotItem(item, choices, homes, ::change, { open(it) }, { open(it, info = true) })
    }
}

internal fun LazyListScope.linkedRows(links: LinkedDirectory?, rows: List<LinkedRow>) {
    if (links == null) return
    items(rows, key = { "linked-row." + it.key }) { links.Row(it) }
}

@Composable
internal fun linkedDirectory(
    model: HqModel, query: String, homes: List<String> = emptyList(),
    counts: Map<String, Int> = emptyMap(), pins: Int = 0, filtered: Boolean = false,
): LinkedDirectory? {
    val owner = model.account ?: return null
    val hub = model.linked
    if (!hub.available || !hub.loaded) return null
    val document = hub.document
    val choices = remember(owner, document) { LinkedChoices.read(document) }
    val sources = hub.sections
    val together = model.together
    return remember(hub, owner, document, sources, query, together, homes, counts, pins, filtered) {
        // Unified mode already shows every Hermes Bot with its own source, pins and activity.
        val eligible = sources.filterNot { together && it.account.engine == Engine.HERMES }
        val rows = choices.rows(owner, eligible, query, homes, counts, pins, filtered)
        LinkedDirectory(hub, owner, document, choices, homes, rows)
    }
}
