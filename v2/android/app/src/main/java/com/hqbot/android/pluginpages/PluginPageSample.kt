package com.hqbot.android.pluginpages

import org.json.JSONArray
import org.json.JSONObject

/** Fictional, in-memory responses. Demo paths never fall back to a signed-in connection. */
internal object SamplePages {
    val bots = linkedMapOf(
        "default" to "Otto", "ivy" to "Ivy", "herald" to "Herald", "wren" to "Wren", "juno" to "Juno"
    )

    fun directory(profile: String): ByteArray {
        val pages = JSONArray()
        fun page(
            name: String,
            label: String,
            icon: String,
            description: String,
            entry: String = "dist/index.js",
            tab: String = name,
            api: Boolean = true,
        ) {
            pages.put(JSONObject().put("name", name).put("label", label).put("description", description)
                .put("icon", icon).put("version", "1.0").put("entry", entry).put("has_api", api)
                .put("tab", JSONObject().put("path", "/$tab")))
        }
        when (profile) {
            "default", "ivy" -> {
                val otto = profile == "default"
                page("field-notes", "Field Notes", "NotebookPen",
                    if (otto) "Sketches and observations from the night garden." else "Trials from the seed library.",
                    entry = if (otto) "dist/index.js" else "release/notes.mjs")
                if (otto) {
                    page("workshop", "Workshop guide", "BookOpen", "A pocket guide to making prints.",
                        "guide.md", api = false)
                } else {
                    page("hermes-hq-proactive", "Proactivity", "Sunrise", "Open items and check-ins.",
                        tab = "proactive")
                }
            }
            "herald" -> page("memory-wiki", "Memory Wiki", "Database", "Exhibit subjects and daily logs.")
            "wren" -> {
                page("sky-guide", "Observatory guide", "Book", "A guide for the first night at the dome.",
                    "docs/night.html", api = false)
                page("star-map-demo", "Sky projector", "Activity", "An interactive star chart that requires scripts.",
                    api = false)
            }
            "juno" -> page("notes", "Notes Board", "FileText", "Ideas for the listening room.")
            else -> invalid()
        }
        return pages.toString().toByteArray()
    }

    fun records(path: String, profile: String): JSONObject {
        val content = when (profile to path) {
            "default" to "/api/plugins/field-notes/notes" -> """
                {"bot":"Otto","notes":[
                  {"id":"a","title":"Moonflower watch","body":"The first white bloom opened just after dusk. Sketch the next one from the side.","tag":"Observation","done":false},
                  {"id":"b","title":"Lantern shades","body":"Try folded paper to soften the light along the path.","tag":"Idea","done":false},
                  {"id":"c","title":"Map the beds","body":"Marked the shaded corners in the garden book.","tag":"Sketch","done":true}
                ]}
            """
            "ivy" to "/api/plugins/field-notes/notes" -> """
                {"bot":"Ivy","notes":[
                  {"id":"a","title":"Seed library","body":"Sort the striped beans into paper envelopes. Keep one pod with each sample.","tag":"Collection","done":false},
                  {"id":"b","title":"Germination trial","body":"Seven out of ten sunflower seeds sprouted under the glass cover.","tag":"Result","done":true}
                ]}
            """
            "herald" to "/api/plugins/memory-wiki/overview" -> """
                {"subjects":[
                    {"slug":"shapes","name":"Shapes in motion","keywords":["paper","balance"],"session_count":3,"message_count":19,"snippets":["Thin paper leaves turn even in a light breeze."]},
                    {"slug":"light","name":"Light studies","keywords":["glass"],"session_count":1,"message_count":6,"snippets":["A blue filter throws long shadows."]}
                ],"daily_logs":[{"date":"2026-06-08","session_count":2,"work_items":[{"text":"Built the first hanging mobile."}]}],
                "recent_sessions":[{"title":"Exhibit rehearsal","preview":"Two small lamps are enough for the first room."}],
                "notes":{"memory":["Keep the entrance clear for visitors."],"user":["Use short exhibit captions."]}}
            """
            "ivy" to "/api/plugins/hermes-hq-proactive/overview" -> """
                {"deck_tasks":[{"card_id":"seed_cards","status":"pending","title":"Prepare seed cards","pitch":"Add planting depth and the date of the trial."}],
                 "pending_offers":[{"id":"lights","title":"Check the grow lights","summary":"The second tray is ready for a longer day."}],
                 "loops":[{"id":"tray","status":"open","title":"Borrow a larger tray","detail":"The seedlings need more space."}],
                 "checkins":[{"id":"first","slot":"morning","outcome":"No urgent items"}]}
            """
            "juno" to "/api/plugins/notes/items" -> """
                {"items":[{"title":"Listening room","body":"Leave a pause between the rain and the first piano note."},
                          {"title":"Sound walk","body":"Collect three rhythms that repeat at different speeds."}]}
            """
            else -> invalid()
        }
        return JSONObject(content).put("profile", profile)
    }

    fun document(path: String, profile: String): ByteArray = when (profile to path) {
        "default" to "/dashboard-plugins/workshop/guide.md" -> """
            # Leaf prints
            Choose a fallen leaf with a strong vein pattern.
            ## At the workbench
            - Roll a thin layer of ink onto the underside.
            - Cover with paper and press from the center out.
            - Peel slowly and let the print dry.
            > A lighter second print often shows the finest veins.
        """.trimIndent().toByteArray()
        "wren" to "/dashboard-plugins/@wren/sky-guide/docs/night.html" -> """
            <article><h1>First night at the dome</h1>
            <p>Give your eyes time to adjust. Start with the brightest stars.</p>
            <h2>Before you look up</h2><ul><li>Dim the red lamp.</li><li>Point the chart north.</li></ul>
            <blockquote>The faintest stars appear when you look just beside them.</blockquote></article>
        """.trimIndent().toByteArray()
        else -> invalid()
    }
}
