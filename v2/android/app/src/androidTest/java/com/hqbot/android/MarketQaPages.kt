package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import org.json.JSONArray
import org.json.JSONObject

/** The same dashboard and note IDs exist on both Bots. Only the owner differs.
 * The fixed GBrain destination is independent of the discovered dashboard list. */
internal class MarketQaPages(private val gate: MarketQaGateway) {
    private val scenario = gate.scenario
    private val dashboards = scenario in setOf(MarketQaCase.PAGE_OWNERS, MarketQaCase.PAGE_DIRECTORY, MarketQaCase.PAGE_INTERACTIVE)
    private val owners = listOf("default", "ivy")
    private val manifests = mutableMapOf<String, Int>()
    private val reads = mutableListOf<String>()
    private var requested: String? = null
    private var dashboardLoads = 0
    private var mismatch = false
    private var wrongSource = true
    private var saved: String? = null
    private var attempts = 0
    private val brain = "/api/plugins/hermes-hq-gbrain/"

    fun expectNotes(owner: String, mismatch: Boolean) {
        require(dashboards && owner in owners && requested == null)
        requested = owner
        this.mismatch = mismatch
        manifests.clear()
    }

    fun verify() {
        check(requested == null)
        when (scenario) {
            MarketQaCase.PAGE_OWNERS -> check(reads == listOf("default", "mismatch", "ivy", "ivy", "default"))
            MarketQaCase.PAGE_DIRECTORY -> check(reads == listOf("ivy") && dashboardLoads == 1)
            MarketQaCase.PAGE_INTERACTIVE -> {
                check(reads == listOf("ivy", "default") && dashboardLoads == 2)
                check(gate.count("rename ivy") == 1 && gate.count("load folio") == 2)
            }
            MarketQaCase.BRAIN -> {
                check(!wrongSource && gate.count("detail") == 2 && gate.count("ask") == 1)
                check(attempts == 2 && saved == "Store the linen flat." && gate.count("facts") >= 2)
            }
            MarketQaCase.BRAIN_IVY -> {
                check(gate.count("resume ivy") == 1 && gate.count("pages") == 1 && gate.count("detail") == 1)
                check(attempts == 0)
            }
            MarketQaCase.BRAIN_READ_ONLY -> check(gate.count("status") >= 2 && gate.count("pages") == 0 && attempts == 0)
            else -> error("Not a reader case")
        }
    }

    fun http(call: MarketQaHttp): MockResponse = when {
        scenario == MarketQaCase.PAGE_INTERACTIVE && call.path != "/api/dashboard/plugins" -> interactive(call)
        else -> normal(call)
    }

    private fun normal(call: MarketQaHttp): MockResponse = when (call.path) {
        "/api/dashboard/plugins" -> directory(call)
        "/api/plugins/field-notes/notes" -> notes(call)
        "/dashboard-plugins/folio-console/dist/index.js" -> {
            require(scenario == MarketQaCase.PAGE_DIRECTORY && dashboardLoads++ == 0)
            call.read("default")
            require(manifests.getValue("default") >= 3)
            MockResponse().setBody("""
                const {React} = window.__HERMES_PLUGIN_SDK__;
                window.__HERMES_PLUGINS__.register("folio-console", () =>
                  React.createElement("h1", null, "Maple’s printed folio"));
            """.trimIndent())
        }
        else -> {
            require(call.path.startsWith(brain))
            marketQaReply(knowledge(call))
        }
    }

    private fun directory(call: MarketQaHttp): MockResponse {
        val owner = call.profile
        require(owner in owners)
        call.read(owner)
        val rows = JSONArray()
        if (dashboards) {
            manifests[owner] = (manifests[owner] ?: 0) + 1
            fun page(name: String, title: String, api: Boolean, hidden: Boolean = false) =
                obj("name" to name, "label" to title, "profile" to owner, "version" to "1.2",
                    "entry" to "dist/index.js", "has_api" to api, "enabled" to true,
                    "tab" to obj("path" to "/$name", "hidden" to hidden))
            rows.put(page("field-notes", "Field Notes", true))
            rows.put(page("sample-hidden", "Unpublished notebook", true, hidden = true))
            if (scenario == MarketQaCase.PAGE_INTERACTIVE)
                rows.put(page("folio-console", "Folio console", true))
            if (scenario == MarketQaCase.PAGE_DIRECTORY && owner == "default")
                rows.put(page("folio-console", "Folio console", false))
        }
        return marketQaReply(rows)
    }

    private fun interactive(call: MarketQaHttp): MockResponse {
        val bot = if (dashboardLoads <= 1) "ivy" else "default"
        return when (call.path) {
            "/dashboard-plugins/@ivy/folio-console/dist/index.js", "/dashboard-plugins/folio-console/dist/index.js" -> {
                val owner = if (dashboardLoads++ == 0) "ivy" else "default"
                require(call.path.contains("@ivy/") == (owner == "ivy"))
                require(manifests.getValue(owner) >= 3)
                call.read(owner)
                MockResponse().setBody(folioScript)
            }
            "/api/plugins/folio-console/folio" -> {
                if (call.verb == "GET") {
                    call.read(bot, "shelf" to "a")
                    reads += bot
                    gate.saw("load folio")
                } else {
                    require(bot == "ivy" && reads == listOf("ivy"))
                    call.write("ivy", "PATCH", obj("name" to "Two blue prints"))
                    gate.saw("rename ivy", true)
                }
                marketQaReply(obj("profile" to bot, "name" to "Blue prints"))
            }
            else -> error("Unexpected folio route")
        }
    }

    private fun notes(call: MarketQaHttp): MockResponse {
        val owner = checkNotNull(requested)
        call.read(owner)
        // One discovery of both owners and a fresh manifest of exactly the selected copy.
        require(owners.all { (manifests[it] ?: 0) >= 1 } && manifests.getValue(owner) >= 2)
        requested = null
        val echoed = if (mismatch) "default" else owner
        require(!mismatch || owner == "ivy")
        val title = when {
            mismatch -> "Unverified sample"
            owner == "default" -> "Linen swatches"
            "ivy" in reads -> "Updated cotton swatches"
            else -> "Cotton swatches"
        }
        reads += if (mismatch) "mismatch" else owner
        val note = obj("profile" to echoed, "id" to "swatch", "title" to title, "done" to false,
            "body" to if (echoed == "default") "Two folds for Maple." else "Three folds for Ivy.")
        val done = obj("profile" to owner, "id" to "old", "title" to "Past prints", "done" to true)
        return marketQaReply(obj("profile" to owner, "plugin" to "field-notes", "page_key" to "/field-notes",
            "notes" to JSONArray().put(note).put(done)))
    }

    private fun knowledge(call: MarketQaHttp): JSONObject {
        val readOnly = scenario == MarketQaCase.BRAIN_READ_ONLY
        val ivy = scenario == MarketQaCase.BRAIN_IVY || scenario == MarketQaCase.BRAIN && call.profile == "ivy"
        require(readOnly || ivy || scenario == MarketQaCase.BRAIN)
        val owner = if (ivy) "ivy" else "default"
        val path = call.path.removePrefix(brain)
        if (path == "status") {
            call.read(owner)
            gate.saw("status")
            return obj("installed" to !readOnly, "ready" to !readOnly,
                "supports_private_facts" to true, "supports_fact_corrections" to true)
        }
        require(!readOnly)
        val source = if (ivy) "cotton-index" else "linen-index"
        val title = if (ivy) "Ivy’s print ledger" else "Maple’s print ledger"
        val entry = obj("slug" to "studio/prints", "source_id" to source, "title" to title)
        return when (path) {
            "pages" -> {
                call.read(owner, "limit" to "24")
                gate.saw("pages")
                obj("ok" to true, "pages" to JSONArray().put(entry))
            }
            "pages/studio/prints" -> {
                call.read(owner, "source_id" to source)
                gate.saw("detail", reviewed = true)
                val wrong = !ivy && wrongSource
                wrongSource = false
                obj("ok" to true, "slug" to "studio/prints", "source_id" to if (wrong) "other-index" else source,
                    "content" to when {
                        wrong -> "Unverified ledger"
                        ivy -> "Ivy logged a cotton print."
                        else -> "Maple logged a linen print."
                    })
            }
            "ask" -> {
                require(!ivy)
                call.read(owner, "q" to "Which prints?")
                gate.saw("ask", reviewed = true)
                obj("ok" to true, "results" to JSONArray().put(entry).put(
                    obj("slug" to "studio/archive", "title" to "Private ledger", "visibility" to "private")),
                    "facts" to JSONArray().put(obj("visibility" to "private", "fact" to "Private print count"))
                        .put(obj("visibility" to "world", "fact" to "Shared paper guide")))
            }
            "facts" -> {
                require(!ivy)
                if (call.verb == "POST") {
                    val fact = "Store the linen flat."
                    call.write(owner, "POST", obj("fact" to fact, "visibility" to "private", "provenance" to "Hermes HQ"))
                    require(saved == null)
                    gate.saw("save fact", reviewed = true)
                    if (++attempts == 2) saved = fact
                    obj("ok" to (saved != null))
                } else {
                    call.read(owner, "q" to "")
                    gate.saw("facts")
                    val facts = JSONArray()
                    saved?.let { facts.put(obj("fact" to it, "visibility" to "private", "source_id" to source, "id" to 12)) }
                    obj("ok" to true, "facts" to facts)
                }
            }
            else -> error("Unexpected knowledge request")
        }
    }
}
