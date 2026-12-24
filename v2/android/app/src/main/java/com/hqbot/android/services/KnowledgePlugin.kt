package com.hqbot.android.services

import com.hqbot.android.HqApi
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import java.util.concurrent.atomic.AtomicBoolean

internal const val KNOWLEDGE_ADDON = "hermes-hq-gbrain"
internal const val KNOWLEDGE_SOURCE = "https://github.com/mrcharlesiv/hermes-hq-plugins#hermes-hq-gbrain"

/** The plugin can be installed without the GBrain program or its database being ready.
 * Check the registry separately from the runtime status endpoint. */
internal class KnowledgePlugin(private val api: HqApi, private val current: () -> Boolean) {
    private val gateway = ServiceGateway({ api }, api.profile)

    private suspend fun verify() {
        currentCoroutineContext().ensureActive()
        gateway.checkScope()
        insist(!api.demo && gateway.writable && current(), "Return to the selected Bot to review setup.")
    }

    private suspend fun registered(): InstalledPlugin? {
        verify()
        val data = gateway.rpc("plugins.manage", obj("action" to "list")).accepted()
        verify()
        val rows = data.rows("plugins", true)
        insist(data.editable() && !data.flag("truncated") && !data.flag("has_more") &&
            !data.flag("partial") && rows.size == data.getJSONArray("plugins").length(),
            "The gateway didn’t return a complete, editable plugin list.")
        val matches = parsePlugins(data).filter { it.name == KNOWLEDGE_ADDON || it.key == KNOWLEDGE_ADDON }
        insist(matches.size <= 1 && matches.size == rows.count {
            it.id("name") == KNOWLEDGE_ADDON || it.id("key") == KNOWLEDGE_ADDON
        }, "Multiple plugins match GBrain. Check the list on the gateway.")
        return matches.singleOrNull()?.also {
            insist(it.name == KNOWLEDGE_ADDON && it.key.isNotEmpty(), "Check the GBrain plugin identity on the gateway.")
        }
    }

    private suspend fun inspectSource(): PluginReview {
        verify()
        return PluginReview.read(gateway.rpc("plugins.manage",
            obj("action" to "inspect", "identifier" to KNOWLEDGE_SOURCE))).also { verify() }
    }

    suspend fun inspect(): Review {
        val plugin = registered()
        if (plugin != null && !plugin.enabled)
            insist(plugin.editable, "Ask the gateway owner to enable GBrain for this Bot.")
        return Review(plugin, if (plugin == null) inspectSource() else null)
    }

    inner class Review internal constructor(val existing: InstalledPlugin?, val source: PluginReview?) {
        private val consumed = AtomicBoolean()
        val enabled get() = existing?.enabled == true
        val action get() = if (existing != null) "Enable GBrain" else "Install and enable"
        val description get() = buildList {
            add("Change GBrain for @" + api.profile + " across devices.")
            if (source != null) {
                add(KNOWLEDGE_SOURCE)
                add("Commit " + source.sha)
                addAll(source.permissions)
                addAll(source.warnings)
            } else if (existing != null) {
                add(existing.name + " " + existing.version + " · " + existing.source)
                if (existing.currentSha.isNotEmpty()) add(existing.currentSha)
                addAll(existing.tools)
            }
            add("The Bot can read and search GBrain. Results can reach the Bot’s model. Search and sync can use GBrain’s configured providers.")
        }.joinToString("\n\n")

        suspend fun apply(): String {
            insist(consumed.compareAndSet(false, true) && !enabled, CHANGED)
            insist(registered() == existing, CHANGED)
            val params = if (existing == null) {
                insist(source != null && inspectSource() == source, CHANGED)
                checkNotNull(source).install(KNOWLEDGE_SOURCE, false)
            } else {
                insist(existing.editable, CHANGED)
                obj("action" to "toggle", "key" to existing.key, "enable" to true)
            }
            verify()
            val result = gateway.rpc("plugins.manage", params)
            verify()
            val outcome = pluginOutcome(result)
            val after = registered()
            insist(after != null && after.enabled &&
                (existing == null || after.key == existing.key) &&
                (source == null || after.currentSha.equals(source.sha, true)),
                "Couldn’t confirm the enabled revision. Check the plugin on this Bot before another change.")
            return outcome
        }
    }
}
