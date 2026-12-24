package com.hqbot.android

import com.hqbot.android.services.AddonKind
import com.hqbot.android.services.Listing
import com.hqbot.android.services.PublicCatalog
import java.io.IOException
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray

/**
 * Marketplace uses HttpsURLConnection directly. Its publisher never goes through the
 * injected OkHttp client. Seed only the two public lists, using the real parser, before
 * navigating. Never refresh the publisher. All installed state still comes over the wire.
 *
 * There is no public fixture seam for this cache. Fail before opening Marketplace if the
 * cache changes shape. The process-wide selector is a second guard against a cache miss.
 * Both changes are scoped to this instrumentation case and restored in finally.
 */
internal object MarketQaCatalog {
    private fun listings(): Map<AddonKind, List<Listing>> {
        val skill = obj("name" to "Paper folds", "installIdentifier" to "atelier/paper-folds",
            "source" to "optional", "categoryLabel" to "Printmaking", "author" to "Sample studio",
            "description" to "Plan a folded print.", "tags" to JSONArray(listOf("paper", "folding")))
        val other = obj("name" to "Star chart", "installIdentifier" to "atelier/star-chart",
            "source" to "official", "categoryLabel" to "Astronomy", "description" to "A sample sky chart.")
        val plugin = obj("name" to "paper-loom", "repo" to "https://catalog.example.test/paper-loom",
            "categoryLabel" to "Printmaking", "tier" to "certified", "maintainer" to "Sample studio",
            "description" to "Read print titles.", "version" to "2.0",
            "capabilities" to obj("providesTools" to JSONArray().put("list_prints"),
                "requiresEnv" to JSONArray().put("LOOM_FOLDER")))
        return mapOf(
            AddonKind.Skill to listOf(skill, other).map { checkNotNull(PublicCatalog.parse(it, AddonKind.Skill)) },
            AddonKind.Plugin to listOf(checkNotNull(PublicCatalog.parse(plugin, AddonKind.Plugin)))
        )
    }

    private class OnlyLoopback(private val port: Int) : ProxySelector() {
        @Volatile var refused = false
        override fun select(uri: URI): MutableList<Proxy> {
            if (uri.host != "127.0.0.1" || uri.port != port) {
                refused = true
                throw IllegalStateException("Unexpected network destination during catalog case")
            }
            return mutableListOf(Proxy.NO_PROXY)
        }

        override fun connectFailed(uri: URI, sa: SocketAddress, ioe: IOException) = Unit
    }

    fun withListings(port: Int, body: () -> Unit) {
        fun member(name: String) = PublicCatalog::class.java.getDeclaredField(name)
            .apply { isAccessible = true }.get(PublicCatalog)
        val lock = member("lock") as Mutex
        @Suppress("UNCHECKED_CAST")
        val cache = member("cache") as MutableMap<AddonKind, Pair<Long, List<Listing>>>
        val published = listings()
        val selector = OnlyLoopback(port)
        val previous = ProxySelector.getDefault()
        ProxySelector.setDefault(selector)
        try {
            val saved = runBlocking {
                lock.withLock {
                    val before = cache.toMap()
                    val now = System.currentTimeMillis()
                    published.forEach { (kind, rows) -> cache[kind] = now to rows }
                    before
                }
            }
            try {
                body()
            } finally {
                runBlocking {
                    lock.withLock {
                        cache.clear()
                        cache.putAll(saved)
                    }
                }
            }
        } finally {
            ProxySelector.setDefault(previous)
        }
        check(!selector.refused) { "Marketplace attempted a publisher read" }
    }
}
