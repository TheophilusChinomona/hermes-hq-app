package com.hqbot.android.compare

import com.hqbot.android.weblinks.WebLinkPolicy
import okhttp3.HttpUrl

/** Ephemeral references only. The card, draft, receipts and saved transcript need no image URLs. */
class ComparisonImages internal constructor() {
    private val sources = linkedMapOf<String, HttpUrl>()

    internal fun add(key: String, address: String) {
        if (sources.size >= 96) return
        val url = WebLinkPolicy.photoUrl(address) ?: return
        if (comparisonPhotoKey(address) == key) sources[key] = url
    }

    internal fun plan(keys: List<String>, excluded: Set<String>): List<HttpUrl> =
        keys.asSequence().mapNotNull { key -> sources[key] }
            .filter { WebLinkPolicy.photoUrl(it.toString(), excluded) == it }
            .distinct().take(12).toList()

    override fun toString() = "ComparisonImages(count=" + sources.size + ")"
}
