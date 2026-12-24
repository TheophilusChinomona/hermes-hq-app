package com.hqbot.android.library

import com.hqbot.android.HqApi
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.util.zip.CRC32
import java.util.zip.DeflaterOutputStream
import kotlin.math.abs
import kotlin.math.sin
import org.json.JSONObject

/** Fictional, account-local gateway. All four pages use the production parsers and mutations. */
internal class LibraryDemo private constructor(
    override val accountId: String,
    override val profile: String,
    private val studio: Studio
) : HqApi {
    override val profiles get() = studio.bots
    override val demo = true

    // One fictional studio backs both the ordinary browser and generated tiles. A new
    // view may recover its own pending work, but no sample data is written to the vault.
    fun requests() = synchronized(studio) {
        studio.creation ?: com.hqbot.android.tilecreation.TileCreationFixture(this)
            .also { studio.creation = it }
    }
    fun boardRequest(method: String, params: JSONObject) = synchronized(studio) { studio.rpc(method, params) }
    fun tileDocument(path: String) = synchronized(studio) { studio.files[path]?.toString(Charsets.UTF_8) }
    fun includeDocument(path: String, text: String) = synchronized(studio) {
        studio.includeDocument(path, text.toByteArray())
    }

    companion object {
        private val accounts = mutableMapOf<String, Studio>()
        fun discard(account: String) { synchronized(accounts) { accounts.remove(account) } }
        fun forAccount(id: String, bot: String, roster: List<String>): LibraryDemo {
            val bots = (listOf(bot) + roster + listOf("default", "Jasper", "Ivy")).filter(::validBot).distinct()
            val studio = synchronized(accounts) { accounts.getOrPut(id) { Studio(bots) } }
            return LibraryDemo(id, bot, studio)
        }
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        check(profile in profiles)
        return synchronized(studio) {
            if (method == "POST" && path == "/api/fs/write-text") studio.versionWrite(profile, requireNotNull(body))
            else if (method == "POST") studio.jobAction(path, profile)
            else { check(method == "GET"); studio.get(path, profile) }
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject =
        synchronized(studio) { studio.rpc(method, params) }

    override suspend fun download(path: String, profile: String): ByteArray {
        check(path.substringBefore('?') == "/api/fs/download" && profile in profiles)
        val item = studio.query(path)["path"]
        return synchronized(studio) { studio.files[item]?.copyOf() ?: error("This file is unavailable.") }
    }

    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        error("This demo only reads fictional files.")
}

private class Studio(val bots: List<String>) {
    var creation: com.hqbot.android.tilecreation.TileCreationFixture? = null
    fun includeDocument(path: String, body: ByteArray) {
        check(path.startsWith("/Studio/") && (path.endsWith(".html") || path.endsWith(".tile.json")))
        files[path] = body
        stamps[path] = (stamps[path] ?: 1) + 1
    }
    private val owner = bots.first()
    private val second = bots.firstOrNull { it != owner && it != "default" } ?: owner
    private val now = System.currentTimeMillis()
    private val root = "/Studio"
    private val launch = """{"source":"Studio · Launch plan","asOf":"2026-12-18T15:30:00Z","seconds":60,"cards":[
        {"kind":"progress","title":"Launch checklist","value":18,"max":25,"shape":"ring","caption":"7 tasks remaining"},
        {"kind":"chart","title":"Weekly signups","points":[28,36,21,54,42,60,49],"labels":["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],"style":"bar"},
        {"kind":"status","title":"Release checks","items":[{"label":"Website","value":"Online","tone":"good"},{"label":"Build","value":"Passing","tone":"good"},{"label":"Copy","value":"In review"}]},
        {"kind":"text","title":"Next steps","text":"Review the launch notes and confirm the first two studio visits."}]}"""
    private val originalLaunch = "<h1>Studio launch</h1><p>Start with a short guest list and two samples.</p>"
    private val currentLaunch = """<!doctype html><title>Studio launch</title><script type="application/json" id="hq-tile">$launch</script><h2>Launch checklist</h2><p>18 of 25 tasks finished.</p>"""
    private val originalBrief = "<h1>Studio update</h1><p>One project opens this week.</p>"
    private val stamps = mutableMapOf<String, Int>()
    val files: MutableMap<String, ByteArray> by lazy { (mapOf(
        "/Studio/Design/Notes.md" to "# Walnut samples\n\nTwo finishes for the reading room.\n\n- Natural oil\n- Soft matte\n\n## Next visit\nBring the new swatches on Thursday.".toByteArray(),
        "/Studio/Design/Sunrise.png" to illustration(),
        "/Studio/Reports/Leads.tile.json" to """{"kind":"trend","title":"New leads","value":148,"change":"+18%","tone":"good","points":[65,80,72,96,88,102,113,107,130,128,148],"caption":"Last 30 days"}""".toByteArray(),
        "/Studio/Reports/Launch.html" to currentLaunch.toByteArray(),
        "/Studio/Reports/Launch.versions/v1.html" to originalLaunch.toByteArray(),
        "/Studio/Reports/Launch.versions/v2.html" to currentLaunch.toByteArray(),
        "/Studio/Reports/Launch.versions/versions.json" to json("current" to 2, "versions" to jsonArray(listOf(
            json("number" to 1, "kind" to "made", "at" to (now - 345_600_000) / 1000.0,
                "file" to "v1.html", "design" to markupDigest(originalLaunch)),
            json("number" to 2, "kind" to "changed", "at" to (now - 43_200_000) / 1000.0,
                "file" to "v2.html", "design" to markupDigest(currentLaunch), "what" to "Show progress and weekly signups")
        ))).toString().toByteArray(),
        "/Studio/Reports/Mail.tile.json" to """{"kind":"list","selection":"email","title":"Studio inbox","mailbox":"studio@example.test","items":[{"id":"studio-24","label":"Ivy","value":"Paint samples"},{"id":"studio-22","label":"Juno","value":"Book fair tickets"},{"id":"studio-19","label":"Wren","value":"Summer opening hours"}]}""".toByteArray(),
        "/Studio/Reports/summary.tile.json" to """{"kind":"metrics","title":"Open projects","items":[{"label":"Design","value":8},{"label":"In review","value":3},{"label":"Done","value":14,"tone":"good"},{"label":"On hold","value":1}]}""".toByteArray(),
        "/Studio/Reports/Friday.html" to """<h1>Studio update</h1><p>A reading room and a gallery are ready for review.</p><h2>Milestones</h2><ul><li>Thursday · Material samples</li><li>Friday · Client review</li></ul>""".toByteArray(),
        "/Studio/Reports/Brief.html" to """<h1>Studio update</h1><p><strong>Two new projects</strong> start this week.</p><h2>Milestones</h2><ul><li>Thursday · Material samples</li><li>Friday · Client review</li></ul><button data-hermes-send="Prepare a checklist for the Friday client review.">Plan Friday</button><button onclick="hermes.refresh()">Read again</button>""".toByteArray(),
        "/Studio/Reports/Brief.versions/v1.html" to originalBrief.toByteArray(),
        "/Studio/Reports/Brief.versions/versions.json" to json("current" to 1, "versions" to jsonArray(listOf(
            json("number" to 1, "kind" to "made", "at" to (now - 86_400_000) / 1000.0,
                "file" to "v1.html", "design" to markupDigest(originalBrief))
        ))).toString().toByteArray(),
        "/Studio/Launch plan.md" to "# Studio launch\n\n**Open house**\n\nThe new gallery opens Friday.\n\n- Finish the signs\n- Print the invitations\n- Confirm the guest list\n\n## Hours\n10 AM – 6 PM".toByteArray(),
        "/Studio/Orders.csv" to "Project,Contact,Finish,Units\n\"Kitchen, west\",Alex,Oak,12\nField house,Ren,Walnut,4\nReading room,Lee,Ash,18\nGarden office,Sam,Cedar,7\n".toByteArray(),
        "/Studio/Welcome.txt" to "Welcome to the studio.\n\nChoose a folder, review a change or add a file to Tiles. This workspace is fictional.".toByteArray(),
        "/Studio/.gitignore" to "build/\n.cache/\n".toByteArray()
    ) + com.hqbot.android.notebooks.NotebookFixtures.files().mapKeys { root + "/" + it.key }).toMutableMap() }

    fun versionWrite(bot: String, body: JSONObject): JSONObject {
        val path = body.getString("path")
        val content = body.getString("content").toByteArray()
        val base = if (path.startsWith("/Studio/Reports/Brief.")) "Brief" else "Launch"
        val stem = "/Studio/Reports/" + base
        check(bot == if (base == "Brief") "default" else owner)
        check(body.getString("session_id") == if (base == "Brief") "weekly" else "studio-main")
        check(path == "$stem.html" || path == "$stem.versions/versions.json" ||
            (path.startsWith("$stem.versions/") && path.removePrefix("$stem.versions/").matches(Regex("""v[1-9]\d{0,7}\.html""")) &&
                path !in files))
        files[path] = content
        stamps[path] = (stamps[path] ?: 1) + 1
        return json("ok" to true, "byteSize" to content.size, "path" to path)
    }
    private var revision = 4L
    private var board: JSONObject = run {
        fun pin(bot: String, path: String, label: String, size: String = "small", kind: String = "file") =
            json("id" to (bot + "\u001f" + path), "profile" to bot, "kind" to kind,
                "value" to path, "label" to label, "title" to label, "size" to size,
                "sessionId" to if (liveSource(path) == null) "studio-main" else "",
                "sessionTitle" to if (liveSource(path) == null) "Studio launch" else "", "pinnedAt" to now / 1000.0)
        val pins = listOf(
            pin(owner, "/Studio/Reports/Leads.tile.json", "New leads"),
            pin(owner, "/Studio/Reports/Launch.html", "Studio launch").put("version", 2).put("jobId", "weekly"),
            pin(second, "hq-live://usage/ab020203-bb11-4021-aadd-000000000010.tile.json", "Token usage", "medium"),
            pin(owner, "hq-live://jobs/ab020203-bb11-4021-aadd-000000000011.tile.json", "Scheduled jobs"),
            pin(owner, "/Studio/Design/Sunrise.png", "Sunrise", kind = "image"),
            pin("default", "/Studio/Reports/Brief.html", "Studio update").put("version", 1)
                .put("sessionId", "weekly").put("sessionTitle", "Weekly priorities"),
            pin("default", "/Studio/Reports/Mail.tile.json", "Studio inbox", "medium")
                .put("sessionId", "weekly").put("sessionTitle", "Weekly priorities")
        )
        json("v" to 1, "at" to now, "by" to "HQ Bot", "data" to json(
            "pages" to jsonArray(listOf(json("id" to "main", "name" to "Main", "symbol" to "rectangle.3.group"),
                json("id" to "files", "name" to "Files", "symbol" to "briefcase.fill"))), "pins" to jsonArray(pins)))
    }

    fun rpc(method: String, params: JSONObject): JSONObject = when (method) {
        "profiles.list" -> json("profiles" to jsonArray(bots.map { bot ->
            if (bot == "default") json("name" to bot, "is_default" to true, "ui_meta" to json(PINS_KEY to board.cloneObject()),
                "ui_meta_revisions" to json(PINS_KEY to revision)) else json("name" to bot)
        }))
        "profiles.configure" -> {
            check(params.text("name") == "default" && params.getJSONObject("ui_meta_expected_revisions").getLong(PINS_KEY) == revision) {
                BOARD_CONFLICT
            }
            board = params.getJSONObject("ui_meta").getJSONObject(PINS_KEY).cloneObject()
            revision++
            json("ok" to true, "applied" to json("ui_meta" to true, "ui_meta_revisions" to json(PINS_KEY to revision)))
        }
        else -> error("This action is unavailable in the demo.")
    }

    fun query(path: String): Map<String, String> = path.substringAfter('?', "").split('&').associate {
        it.substringBefore('=') to decoded(it.substringAfter('=', "")).orEmpty()
    }

    private val paused = mutableSetOf<String>()

    private fun jobs(bot: String): List<JSONObject> {
        fun job(id: String, name: String, display: String, last: Long, initiallyPaused: Boolean = false): JSONObject {
            val isPaused = initiallyPaused != ("$bot/$id" in paused)
            return json("id" to id, "profile" to bot, "name" to name, "schedule_display" to display,
                "last_run_at" to now - last, "last_status" to "success", "state" to if (isPaused) "paused" else "active",
                "enabled" to !isPaused, "model" to "Studio assistant",
                "next_run_at" to if (isPaused) null else now + 33_600_000)
        }
        return listOf(job("daily", "Morning briefing", "Daily at 8 AM", 1_800_000),
            job("weekly", "Weekly report", "Fridays at noon", 7_200_000).put("prompt", "Update /Studio/Reports/Launch.html"),
            job("inventory", "Stock check", "Every 6 hours", 43_200_000, true))
    }

    fun jobAction(path: String, bot: String): JSONObject {
        val id = path.substringBeforeLast('/').substringAfterLast('/')
        val action = path.substringAfterLast('/')
        require(action in setOf("pause", "resume") && path == "/api/cron/jobs/$id/$action")
        val job = jobs(bot).single { it.text("id") == id }
        if ((job.text("state") == "paused") != (action == "pause")) {
            if (!paused.add("$bot/$id")) paused.remove("$bot/$id")
        }
        return jobs(bot).single { it.text("id") == id }
    }

    fun get(path: String, bot: String): JSONObject {
        val args = query(path)
        val item = args["path"].orEmpty()
        return when (val route = path.substringBefore('?')) {
            "/api/fs/default-cwd", "/api/fs/git-root" -> json("cwd" to root, "root" to root)
            "/api/fs/list" -> {
                val prefix = item.trimEnd('/') + "/"
                val children = files.keys.filter { it.startsWith(prefix) }.map { it.removePrefix(prefix).substringBefore('/') }.distinct()
                val rows = children.map { name ->
                    val file = prefix + name
                    json("name" to name, "path" to file, "isDirectory" to (file !in files), "size" to files[file]?.size)
                }
                json("entries" to jsonArray(rows))
            }
            "/api/fs/stat", "/api/fs/read-text" -> {
                val bytes = files[item] ?: error("The file is unavailable.")
                if (route.endsWith("stat")) json("path" to item, "size" to bytes.size, "stamp" to ("demo-" + (stamps[item] ?: 1)), "mtimeMs" to now - 90_000)
                else json("path" to item, "byteSize" to bytes.size, "text" to bytes.readUtf8())
            }
            "/api/git/status" -> json("branch" to "studio/launch", "files" to jsonArray(listOf(
                json("path" to "Design/Notes.md", "staged" to true, "unstaged" to true)
            )))
            "/api/git/review/list" -> json("files" to jsonArray(listOf(
                json("path" to "Design/Notes.md", "status" to "M", "added" to 3, "removed" to 1, "staged" to true),
                json("path" to "Launch plan.md", "status" to "M", "added" to 2, "removed" to 1),
                json("path" to "Orders.csv", "status" to "?", "added" to 5),
                json("path" to "Design/Old.md", "status" to "D", "removed" to 2, "staged" to true)
            )))
            "/api/git/review/diff" -> {
                val diff = when (args["file"]) {
                    "Design/Notes.md" -> if (args["staged"] == "true") "@@ -1,3 +1,4 @@\n # Walnut samples\n \n-One finish for the reading room.\n+Two finishes for the reading room.\n+- Natural oil"
                        else "@@ -3,2 +3,3 @@\n Two finishes for the reading room.\n - Natural oil\n+- Soft matte"
                    "Design/Old.md" -> "@@ -1,2 +0,0 @@\n-# Earlier design\n-Birch shelves"
                    else -> "@@ -1,3 +1,4 @@\n # Studio launch\n \n-Open house on Monday\n+**Open house**\n+The new gallery opens Friday."
                }
                json("diff" to diff)
            }
            "/api/profiles/sessions" -> {
                val chats = when (bot) {
                    owner -> listOf("studio-main" to "Studio launch", "studio-orders" to "Material orders", "studio-week" to "Weekly review")
                    second -> listOf("studio-design" to "Design references")
                    else -> emptyList()
                }
                json("sessions" to jsonArray(chats.mapIndexed { i, (id, name) ->
                    json("id" to id, "profile" to bot, "title" to name, "cwd" to root, "message_count" to 3,
                        "last_active" to now - i * 3_600_000L)
                }))
            }
            "/api/analytics/usage" -> json("totals" to json("total_input" to 48_270, "total_output" to 16_485, "total_sessions" to 18),
                "daily" to jsonArray(listOf(2400, 3800, 3100, 5800, 5300, 6100, 7800).map {
                    json("input_tokens" to it * 3 / 2, "output_tokens" to it / 2)
                }))
            "/api/cron/jobs" -> json("jobs" to jsonArray(jobs(bot)))
            else -> {
                if (route.startsWith("/api/cron/jobs/") && route.endsWith("/runs")) {
                    val id = route.substringBeforeLast('/').substringAfterLast('/')
                    val job = jobs(bot).single { it.text("id") == id }
                    return json("runs" to jsonArray(List(3) { i ->
                        json("id" to "$id-$i", "job_id" to id, "profile" to bot, "title" to job.text("name"),
                            "status" to "Completed", "started_at" to job.optLong("last_run_at") - i * 604_800_000L)
                    }))
                }
                check(route.startsWith("/api/sessions/") && route.endsWith("/messages"))
                val id = route.removePrefix("/api/sessions/").removeSuffix("/messages")
                val messages = when (id) {
                    "studio-main" -> listOf("MEDIA:/Studio/Reports/Launch.html", "MEDIA:/Studio/Reports/summary.tile.json",
                        "Here’s the [launch plan](file:///Studio/Launch%20plan.md).")
                    "studio-orders" -> listOf("MEDIA:/Studio/Orders.csv", "MEDIA:/Studio/Design/Notes.md")
                    "studio-week" -> listOf("MEDIA:/Studio/Reports/Brief.html", "MEDIA:/Studio/Reports/Leads.tile.json",
                        "MEDIA:/Studio/Orders.csv")
                    else -> listOf("MEDIA:/Studio/Design/Sunrise.png", "[Studio guide](https://studio.example.org/guide)")
                }
                json("session_id" to id, "messages" to jsonArray(messages.mapIndexed { i, text ->
                    json("role" to "assistant", "content" to text, "timestamp" to now - i * 600_000L - when (id) {
                        "studio-main" -> 0L
                        "studio-design" -> 1_800_000L
                        "studio-orders" -> 86_400_000L
                        else -> 4 * 86_400_000L
                    })
                }))
            }
        }
    }

    /** A small raster fixture with no remote artwork or user files. */
    private fun illustration(): ByteArray {
        val width = 360
        val height = 260
        val pixels = ByteArrayOutputStream()
        DeflaterOutputStream(pixels).use { stream ->
            val scanline = ByteArray(1 + width * 3)
            for (y in 0 until height) {
                for (x in 0 until width) {
                    val color = when {
                        y > 212 + 21 * sin(x / 43.0) -> 0x142D43
                        y > 178 - 29 * sin(x / 67.0) -> 0x285663
                        y > 100 + abs(93 - x) * .47 || y > 115 + abs(305 - x) * .41 -> 0x677A88
                        (x - 217) * (x - 217) + (y - 96) * (y - 96) < 1200 -> 0xFFF3C6
                        else -> (242 shl 16) or ((137 + y / 2) shl 8) or (113 + y / 4)
                    }
                    scanline[1 + x * 3] = (color shr 16).toByte()
                    scanline[2 + x * 3] = (color shr 8).toByte()
                    scanline[3 + x * 3] = color.toByte()
                }
                stream.write(scanline)
            }
        }
        val result = ByteArrayOutputStream()
        DataOutputStream(result).use { out ->
            fun chunk(name: String, bytes: ByteArray) {
                val tag = name.toByteArray()
                out.writeInt(bytes.size)
                out.write(tag)
                out.write(bytes)
                val checksum = CRC32().apply { update(tag); update(bytes) }
                out.writeInt(checksum.value.toInt())
            }
            out.writeLong(0x89504e470d0a1a0aUL.toLong())
            val header = ByteArrayOutputStream()
            DataOutputStream(header).use { it.writeInt(width); it.writeInt(height); it.write(byteArrayOf(8, 2, 0, 0, 0)) }
            chunk("IHDR", header.toByteArray())
            chunk("IDAT", pixels.toByteArray())
            chunk("IEND", ByteArray(0))
        }
        return result.toByteArray()
    }
}
