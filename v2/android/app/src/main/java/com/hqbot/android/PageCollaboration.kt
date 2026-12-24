package com.hqbot.android

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject

private const val MAX_PAGE_TEXT = 24_000
private const val REQUEST_MS = 60_000L

/** Reissued even after a reload at an identical URL. The original URL never goes into a tool response. */
internal data class PageBinding(
    val account: String, val profile: String, val conversation: String, val runtime: String,
    val generation: Long, val tab: String, val document: String, val location: String
) {
    override fun toString() = "Active browser page"
}

internal data class PageControl(val ref: String, val role: String, val label: String)
internal data class PageReading(val url: String, val title: String, val text: String, val controls: List<PageControl>) {
    fun answer(start: Int = 0, count: Int = MAX_PAGE_TEXT): JSONObject {
        val length = text.codePointCount(0, text.length)
        val from = start.coerceIn(0, length)
        val to = minOf(from + count.coerceIn(1, MAX_PAGE_TEXT), length)
        return obj("kind" to "url", "url" to url, "title" to title,
            "text" to text.substring(text.offsetByCodePoints(0, from), text.offsetByCodePoints(0, to)),
            "start" to from, "end" to to, "total_chars" to length)
    }

    fun elements(max: Int) = obj("success" to true, "url" to url, "title" to title,
        "elements" to JSONArray(controls.take(max.coerceIn(1, 60)).map {
            obj("ref" to it.ref, "role" to it.role, "label" to it.label)
        }))

    companion object {
        fun read(tab: BrowserTab, raw: JSONObject): PageReading? {
            val page = tab.persisted() ?: return null
            if (raw.opt("url") != tab.address || raw.opt("protected") != false) return null
            val words = raw.opt("text") as? String ?: return null
            if (words.length > MAX_PAGE_TEXT * 2) return null
            val text = maskFields(words.filter { !it.isISOControl() || it == '\n' || it == '\t' })
                .trim().take(MAX_PAGE_TEXT).trimEnd { it.isHighSurrogate() }
            val controls = raw.rows("controls").take(60).mapIndexedNotNull { i, row ->
                val role = row.text("role").takeIf { it in listOf("link", "button") } ?: return@mapIndexedNotNull null
                val label = (row.opt("label") as? String)?.trim()?.takeIf {
                    it.length in 1..96 && it.none(Char::isISOControl) && it == maskFields(it)
                } ?: return@mapIndexedNotNull null
                val slug = label.lowercase(java.util.Locale.ROOT).replace(Regex("[^a-z0-9]+"), "-").trim('-').take(26)
                PageControl(if (role == "link") "lnk-$slug-$i" else "btn-$slug-$i", role, label)
            }
            return PageReading(page.getString("url"), maskFields(page.getString("name")), text, controls)
        }
    }
}

internal class PageRequest(
    val owner: PageBinding,
    val rpc: Any,
    val action: String,
    val page: PageReading,
    val control: PageControl?,
    val value: JSONObject,
    val expires: Long,
    private val reply: (JSONObject?) -> Unit
) {
    fun complete(approved: Boolean) = reply(if (approved) obj("value" to value.toString()) else null)
}

/** No sessionless automation, credential requests, injected code, field values, selectors or remote clicks.
 * A read is answered with the exact locally reviewed snapshot. Every response stays on the original socket. */
internal class PageCollaboration(private val now: () -> Long = ::timeNow) {
    private var binding: PageBinding? = null
    private var page: PageReading? = null
    private var published = emptyList<PageControl>()
    private val consumed = linkedSetOf<String>()
    var pending by mutableStateOf<PageRequest?>(null)
        private set

    fun share(identity: PageBinding, reading: PageReading) {
        require(draftLink(identity.location) == reading.url)
        binding?.let { stop(it) }
        binding = identity
        page = reading
    }

    fun stop(identity: PageBinding) {
        if (identity != binding) return
        val request = pending
        pending = null
        binding = null
        page = null
        published = emptyList()
        consumed.clear()
        request?.complete(false)
    }

    fun withdraw(account: String, profile: String, runtime: String, rpc: String) {
        val item = pending ?: return
        if (item.owner.account == account && item.owner.profile == profile &&
            item.owner.runtime == runtime && item.rpc.toString() == rpc) pending = null
    }

    fun offer(
        account: String, profile: String, conversation: String, runtime: String, generation: Long,
        frame: GatewayEvent, answer: (JSONObject?) -> Unit
    ): Boolean {
        val id = frame.rpcId ?: return false
        val identity = binding ?: return false
        val reading = page ?: return false
        val params = frame.payload
        if (runtime.isBlank() || frame.session != runtime || generation != identity.generation ||
            identity.account != account || identity.profile != profile || identity.conversation != conversation ||
            identity.runtime != runtime || frame.replayed || params.optBoolean("replayed") ||
            params.text("session_id") != runtime || params.text("profile").let { it.isNotEmpty() && it != profile } ||
            params.has("execution_generation") && params.optLong("execution_generation", -2) != generation ||
            params.has("selector") || params.has("script") || params.has("value") || id.toString().length !in 1..256)
            return false
        if (id.toString() in consumed) return true
        if (pending != null || consumed.size >= 128) return false
        val action = when (frame.name) {
            "preview.read" -> "read"
            "preview.act" -> params.text("action")
            else -> return false
        }
        var control: PageControl? = null
        val value = when (action) {
            "read" -> if (frame.name == "preview.read") reading.answer(params.optInt("start"), params.optInt("count", MAX_PAGE_TEXT)) else return false
            "elements" -> reading.elements(params.optInt("max", 60))
            "pin" -> {
                control = published.singleOrNull { it.ref == params.text("ref") } ?: return false
                if (reading.controls.count { it.label == control.label } != 1) return false
                obj("success" to true, "acted" to "Highlighted " + control.ref, "url" to reading.url)
            }
            "unpin" -> obj("success" to true, "acted" to "Cleared highlights", "url" to reading.url)
            else -> return false
        }
        consumed += id.toString()
        pending = PageRequest(identity, id, action, reading, control, value, now() + REQUEST_MS, answer)
        return true
    }

    fun finish(item: PageRequest, identity: PageBinding?, reading: PageReading?, approve: Boolean): Boolean {
        if (pending !== item) return false
        pending = null
        val accepted = approve && now() < item.expires && identity == binding && identity == item.owner &&
            reading != null && item.page == reading && reading == page
        if (accepted && item.action == "elements") published = item.page.controls.take(item.value.rows("elements").size)
        item.complete(accepted)
        return accepted
    }
}
