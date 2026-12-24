package com.hqbot.android

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/** Fictional account, selected explicitly. It has no transport or access to another account's data. */
internal class SampleWorkspace(val account: Account = Account.demo) {
    // A window owns its fictional data across destinations and configuration changes.
    fun release() {
        com.hqbot.android.work.WorkDemo.discard(account.key)
        com.hqbot.android.projects.discardDemoProjects(account.key)
        com.hqbot.android.library.LibraryDemo.discard(account.key)
        com.hqbot.android.tileschedule.TileScheduleDemo.discard(account.key)
    }
    val metadata = SampleMeta()
    val suggestions = mutableMapOf<String, com.hqbot.android.suggestions.SuggestionDemo>()
    private val notebooks = mutableMapOf<String, SampleLearning>()
    fun learning(profile: String) = notebooks.getOrPut(profile) { SampleLearning() }
    private val modelPolicies = mutableMapOf<String, com.hqbot.android.modelpolicies.DemoPolicyWire>()
    fun modelsFor(profile: String): com.hqbot.android.modelpolicies.DemoPolicyWire =
        modelPolicies.getOrPut(profile) {
            val shared = if (profile == "default") null else modelsFor("default")
            com.hqbot.android.modelpolicies.DemoPolicyWire(profile, shared, bots.map { it.key })
        }
    private val attachments = linkedMapOf<Pair<String, String>, ByteArray>()
    fun rememberFile(chat: String, file: FileContent) {
        attachments[chat to file.pick.id] = file.data
        while (attachments.values.sumOf { it.size } > 20 * FILE_MB) attachments.remove(attachments.keys.first())
    }
    fun uploaded(chat: String, id: String): ByteArray = attachments[chat to id]
        ?: throw GatewayError("This sample attachment is no longer in memory.")
    val bots = mutableListOf(
        Bot("default", "Otto", "Planning and everyday questions", "Sonnet", "Anthropic", "peach", "hex", "weekly"),
        Bot("ivy", "Ivy", "Design and materials", "Sonnet", "Anthropic", "teal", "square", "finish", "Studio"),
        Bot("herald", "Herald", "Research and reporting", "GPT", "OpenAI", "purple", "hex", "flights", "Studio"),
        Bot("wren", "Wren", "Notes and ideas", "Gemini", "Google", "red", "cloud", "launch", "Writing"),
        Bot("juno", "Juno", "Calendar and reminders", "GPT", "OpenAI", "pink", "circle", "visits", "Studio")
    )
    val chats = mutableMapOf<String, ChatSnapshot>()
    val profileManager = com.hqbot.android.profiles.ProfileDemoState()
    private val starters = mutableMapOf<String, String>()

    fun changeProfile(change: com.hqbot.android.profiles.DemoProfileChange) {
        val old = change.previousHandle
        val next = change.handle
        val index = old?.let { key -> bots.indexOfFirst { it.key == key } } ?: -1
        if (old != null && old != next) {
            metadata.move(old, next)
            modelPolicies.remove(old)
            notebooks.remove(old)?.let { if (next != null) notebooks[next] = it }
            starters.remove(old)?.let { if (next != null) starters[next] = it }
            for (chat in chats.values.filter { it.thread.profile == old }) {
                val before = chat.thread.key
                chats.remove(before)
                val ref = next?.let { chat.thread.copy(profile = it) }
                if (ref != null) chats[ref.key] = chat.copy(thread = ref)
                attachments.keys.filter { it.first == before }.forEach { key ->
                    val data = attachments.remove(key)
                    if (ref != null && data != null) attachments[ref.key to key.second] = data
                }
            }
        }
        if (next == null) {
            if (index >= 0) bots.removeAt(index)
            return
        }
        val source = change.duplicateOf?.let { id -> bots.singleOrNull { it.key == id } }
        val base = bots.getOrNull(index) ?: source?.let {
            val face = it.portrait()
            Bot(next, change.displayName, color = face.tone, form = face.form, section = it.section,
                sectionId = it.sectionId, seed = face.seed, accentDot = face.dot, faceStyle = face.style)
        } ?: Bot(next, change.displayName)
        if (source != null) starters[source.key]?.let { starters[next] = it }
        val bot = base.copy(key = next,
            name = change.displayName, description = change.description, model = change.model.orEmpty(),
            provider = change.provider.orEmpty())
        if (index < 0) bots += bot else bots[index] = bot
        change.starterInstructions?.let { starters[next] = it }
        metadata.describe(next, bot.name, bot.description)
    }

    fun projectChat(profile: String, sid: String): ThreadRef? {
        val (chat, folder) = com.hqbot.android.projects.demoSource(account.key, profile).findChat(profile, sid) ?: return null
        val ref = ThreadRef(profile, sid, chat.title, chat.preview, chat.time ?: timeNow(), folder?.name.orEmpty(),
            pinned = chat.pinned, unread = chat.unread, archived = chat.archived, cwd = chat.cwd, projectId = folder?.id.orEmpty())
        val bot = bots.firstOrNull { it.key == profile } ?: return null
        chats.putIfAbsent(ref.key, ChatSnapshot(ref, sid, listOf(Bubble(sid + "-preview", "assistant", chat.preview, ref.updated)),
            generation = 1, model = ModelChoice(bot.model, bot.provider)))
        return chats[ref.key]?.thread
    }
    init {
        fun chat(bot: String, sid: String, title: String, project: String, age: Int, user: String, reply: String) {
            val ref = ThreadRef(bot, sid, title, reply, timeNow() - age * 60_000, project,
                pinned = sid == "weekly", unread = sid == "launch")
            val profile = bots.first { it.key == bot }
            val comparisons = if (sid == "flights") {
                val call = com.hqbot.android.compare.ComparisonSamples.sampleCall("flights", "sample-flights")
                val trip = call.getString("argsText").replace("14 May", "14 June").replace("QXB", "LIS")
                listOfNotNull(call.put("argsText", trip).offer("$sid-2", ref.updated))
            } else emptyList()
            val earlier = if (sid == "finish") listOf(
                Bubble("visit-1", "user", "Can we fit a studio visit in on Friday?", ref.updated - 6 * 60_000),
                Bubble("visit-2", "assistant", "Yes. Your flight gets in at 9 AM. The studio is a 20-minute train ride from the airport.", ref.updated - 5 * 60_000),
                Bubble("visit-3", "user", "How about an 11 AM visit?", ref.updated - 4 * 60_000),
                Bubble("visit-4", "assistant", "That leaves time for coffee and a walk along the river before the meeting.", ref.updated - 3 * 60_000),
            ) else emptyList()
            chats[ref.key] = ChatSnapshot(ref, sid,
                earlier + listOf(Bubble("$sid-1", "user", user, ref.updated - 90_000), Bubble("$sid-2", "assistant", reply, ref.updated,
                    comparisons = comparisons, protectedTurn = comparisons.isNotEmpty())),
                generation = 1, model = ModelChoice(profile.model, profile.provider))
        }
        chat("ivy", "finish", "Finish samples", "Studio renovation", 4,
            "Perfect. What should I bring?", "Bring the finish samples and a copy of the new floor plan.")
        chat("herald", "flights", "Flight options", "Summer trip", 12,
            "Could you compare flights to Lisbon for June?", "I found three flights to Lisbon. Two are nonstop.")
        chat("wren", "launch", "Launch copy", "Brand refresh", 36,
            "Can we shorten the launch headline?", "The shorter headline is ready.")
        chat("default", "weekly", "Weekly priorities", "", 70,
            "What matters most this week?", "The sample review is first on Friday. I’d bring the oak and brass finishes, then check the floor plan with Ivy.")
        chat("ivy", "floor", "Floor plan", "Studio renovation", 103,
            "Where should visitors come in?", "I marked the new entrance on the plan.")
        chat("ivy", "reading-list", "Reading list", "Field guide", 181,
            "Which sources should I review?", "Three sources ready for review.")
        chat("juno", "visits", "Studio visit", "Studio renovation", 193,
            "When can we review the plans?", "Friday at 11 works for the team.")
    }
}

internal class DemoGateway(
    override val profile: String, private val fixture: SampleWorkspace,
    private val scope: CoroutineScope, private val emit: (GatewayEvent) -> Unit
) : MobileGateway {
    val policies get() = fixture.modelsFor(profile)
    fun suggestions(chat: ChatSnapshot) = fixture.suggestions.getOrPut(chat.thread.key) {
        com.hqbot.android.suggestions.SuggestionDemo(accountId, profile, chat.thread.sid, chat.runtime)
    }
    override val accountId = fixture.account.key
    override val profiles get() = fixture.bots.map { it.key }
    override val demo = true
    private val jobs = mutableMapOf<String, Job>()
    private val checks = SampleCheckIns()
    override suspend fun connect() {}
    override fun close() { jobs.values.forEach { it.cancel() } }
    override suspend fun bots() = fixture.metadata.read(fixture.bots).rows("profiles").mapNotNull(Bot::parse)
    override suspend fun sessions() = fixture.chats.values.map { it.thread }.sortedByDescending { it.updated }
    override suspend fun open(thread: ThreadRef, draft: Draft): ChatSnapshot {
        fixture.chats[thread.key]?.let { return it }
        val ref = thread.copy(sid = thread.sid.ifBlank { id() }, title = draft.title.ifBlank { thread.title })
        val bot = fixture.bots.first { it.key == profile }
        val history = if (ref.sid == "sample-lamps") listOf(
            Bubble("lamp-question", "assistant", "Would you like brushed or polished brass?")
        ) else emptyList()
        return ChatSnapshot(ref, ref.sid, history, generation = 1, model = ModelChoice(bot.model, bot.provider))
            .also { fixture.chats[ref.key] = it }
    }

    fun media(files: List<FileContent>, recording: DraftMemo? = null) = files.map {
        ChatMedia(it.pick.name, it.pick.mime, sampleFile = it.pick.id, recorded = recording?.matches(it.pick) == true)
    }
    fun sampleData(thread: ThreadRef, file: ChatMedia): ByteArray {
        if (thread.profile != profile || file.sampleFile.isBlank()) throw GatewayError()
        return fixture.uploaded(thread.key, file.sampleFile)
    }

    /** Plain-text follow-ups use the same accepted/queued receipts and events
     * as a connected conversation. Only this in-memory workspace is touched. */
    fun followUp(chat: ChatSnapshot, draft: Draft, mode: ReplyMode): Receipt {
        val key = chat.thread.key
        val sid = chat.runtime
        val current = fixture.chats[key]
        if (current == null || current.runtime != sid || !current.running || !chat.running ||
            current.questions.isNotEmpty() || !draft.isConversationText() || jobs[sid]?.isActive != true) {
            throw GatewayError("Wait for the sample reply to finish or try a plain text follow-up.")
        }
        val admission = "sample-" + draft.input
        val input = "hq-" + draft.input
        val words = draft.text.trim()
        if (current.queue.isNotEmpty() || mode == ReplyMode.QUEUE) {
            val item = Queued(admission, words, current.generation, inputId = input)
            fixture.chats[key] = current.copy(queue = current.queue + item)
            if (current.rows.lastOrNull { it.role == "user" }?.text?.trim()?.lowercase() == "/busy") {
                jobs[sid]?.cancel()
                jobs[sid] = scope.launch {
                    delay(1200)
                    sampleEvent(key, sid, "message.complete", obj("text" to "The sample studio is open from 10 to 4."))
                    drainQueue(key, sid)
                }
            }
            return Receipt("queued", admission)
        }
        jobs[sid]?.cancel()
        val row = Bubble(draft.input, "user", words, timeNow(), inputId = input, admission = admission)
        fixture.chats[key] = current.copy(rows = current.rows + row)
        jobs[sid] = scope.launch {
            delay(400)
            sampleEvent(key, sid, "message.complete", obj("text" to "I adjusted the current sample reply to include this request.\n\n" + words))
            drainQueue(key, sid)
        }
        return Receipt("streaming", admission)
    }

    private fun sampleEvent(key: String, sid: String, type: String, data: JSONObject) {
        val saved = fixture.chats[key]?.takeIf { it.runtime == sid } ?: return
        val event = GatewayEvent(type, sid, data)
        fixture.chats[key] = saved.consume(event)
        emit(event)
    }

    private suspend fun drainQueue(key: String, sid: String) {
        while (true) {
            val saved = fixture.chats[key]?.takeIf { it.runtime == sid && !it.running && it.questions.isEmpty() } ?: return
            val item = saved.queue.firstOrNull { it.key.startsWith("sample-") } ?: return
            sampleEvent(key, sid, "message.start", obj("admission_id" to item.key))
            delay(550)
            sampleEvent(key, sid, "message.complete", obj("admission_id" to item.key,
                "text" to "I finished the previous sample reply first. Here’s the next request.\n\n" + item.text))
        }
    }

    override suspend fun post(chat: ChatSnapshot, draft: Draft, files: List<FileContent>, model: ModelChoice): Receipt {
        val sid = chat.runtime
        if (draft.text.trim() == "/unconfirmed") return Receipt("unknown", "fictional-" + draft.input)
        if (jobs[sid]?.isActive == true) throw GatewayError("Wait for this sample reply to finish.")
        val key = chat.thread.key
        files.forEach { fixture.rememberFile(key, it) }
        val user = Bubble(draft.input, "user", draft.renderedText(), timeNow(), inputId = "hq-" + draft.input,
            quote = draft.quote, media = media(files, draft.recording) + draft.linkMedia(), protectedTurn = draft.voice || draft.seed.isNotEmpty())
        val preview = user.text.ifBlank { user.media.joinToString { it.name } }
        val title = chat.thread.title.takeUnless { it == "New chat" } ?: preview.take(42)
        fixture.chats[key] = chat.copy(thread = chat.thread.copy(title = title, preview = preview, updated = timeNow()),
            rows = chat.rows + user, running = true)
        if (chat.thread.projectId.isNotEmpty()) {
            com.hqbot.android.projects.demoSource(accountId, profile).record(chat.thread.projectId,
                com.hqbot.android.projects.ProjectChat(sid, profile, title, user.text, timeNow(), chat.thread.cwd, chat.thread.projectId))
        }
        jobs[sid] = scope.launch {
            delay(300)
            fun event(type: String, data: JSONObject, work: List<com.hqbot.android.offers.ReplyOffer> = emptyList()) {
                val decision = if (type == "message.complete")
                    com.hqbot.android.communications.CommunicationSample.match(draft.text, true) else null
                val frame = GatewayEvent(type, sid, data, sampleWork = work, sampleDecision = decision)
                fixture.chats[key] = fixture.chats.getValue(key).consume(frame)
                emit(frame)
            }
            when (draft.text.trim().lowercase()) {
                "/busy" -> {
                    event("message.interim", obj("text" to "Checking the sample studio hours… Try Steer or Queue with a follow-up."))
                    delay(30_000)
                    event("message.complete", obj("text" to "The sample studio is open from 10 to 4."))
                }
                "/suggestions", "/demo suggestions" ->
                    event("message.complete", obj("text" to "Here are a few ideas for open studio.", "sample_suggestions" to true))
                "/demo communications", "/demo draft", "/demo ask", "/demo alerts" ->
                    event("message.complete", obj("text" to "Review the studio’s requests. No messages will leave this sample."))
                "/list", "/plan", "/done" -> {
                    val cmd = draft.text.trim().lowercase()
                    val replies = com.hqbot.android.work.WorkDemo.forAccount(accountId, profile).suggest(chat.thread.sid, cmd)
                    event("message.complete", obj("text" to when (cmd) {
                        "/plan" -> "Here’s a plan for your workshop."
                        "/done" -> "The lettering is ready. Can we mark this task done?"
                        else -> "Here’s a checklist for the gallery walk."
                    }), replies)
                }
                "/shopping", "/flights", "/hotels", "/orders" -> {
                    val kind = draft.text.trim().lowercase().drop(1)
                    val card = com.hqbot.android.compare.ComparisonSamples.sampleCall(kind, id())
                    event("message.complete", obj("text" to "Here are the sample options. All details are fictional.",
                        "tool_calls" to org.json.JSONArray().put(card)))
                }
                "/edits", "/changes" -> {
                    val tool = id()
                    event("tool.start", obj("tool_id" to tool, "name" to "patch", "summary" to "Preparing a studio revision"))
                    val diff = "--- a/Studio/Notes.md\n+++ b/Studio/Notes.md\n@@ -1 +1 @@\n-Draft\n+Reviewed\n" +
                        "--- a/Studio/Queue.txt\n+++ b/Studio/Queue.txt\n@@ -1 +1,2 @@\n Sketch\n+Ink"
                    event("tool.complete", obj("tool_id" to tool, "summary" to "Simulated two file edits",
                        "display_metadata" to obj("tool_result_metadata" to obj("inline_diff" to diff))))
                    event("message.complete", obj("text" to "Here are two sample edits. Your files haven’t changed."))
                }
                "/report" -> event("message.complete", obj("text" to "Here’s the latest studio update.\nMEDIA:/Studio/Reports/Friday.html"))
                "/screen", "/watch" -> {
                    val tool = id()
                    val computer = draft.text.trim().equals("/screen", true)
                    event("tool.start", obj("tool_id" to tool, "name" to if (computer) "computer_use" else "browser_open",
                        "summary" to if (computer) "Checking the sample layout" else "Looking up the studio guide"))
                    delay(30_000)
                    event("tool.complete", obj("tool_id" to tool, "summary" to "Sample review complete"))
                    event("message.complete", obj("text" to "Finished the sample review. Nothing was changed."))
                }
                "/links" -> event("message.complete", obj("text" to com.hqbot.android.weblinks.WebLinkDemoData.message))
                "/table", "/math", "/diagram" -> event("message.complete", obj("text" to demoRichReply(draft.text.trim().lowercase())))
                "/approval" -> event("approval.request", obj("prompt_id" to id(), "execution_generation" to 1,
                    "description" to "Demo only. No file is opened.", "command" to "Read the studio floor plan",
                    "choices" to org.json.JSONArray(listOf("once", "deny"))))
                "/questions" -> event("clarify.request", obj("prompt_id" to id(), "execution_generation" to 1,
                    "questions" to org.json.JSONArray()
                        .put(obj("qid" to "finish", "question" to "Which samples should I bring?", "multi_select" to true,
                            "choices" to org.json.JSONArray(listOf("Oak (Recommended)", "Maple"))))
                        .put(obj("qid" to "place", "question" to "Where should I leave them?"))))
                "/question" -> event("clarify.request", obj("prompt_id" to id(), "execution_generation" to 1,
                    "question" to "Which finish should we review?", "choices" to org.json.JSONArray(listOf("Brass", "Oak"))))
                else -> {
                    val reply = if (files.isNotEmpty()) "Your attachment stays on this device in the sample workspace."
                        else "This is a sample reply from " + fixture.bots.first { it.key == profile }.name +
                            ". Try **/approval** or **/question** to practice reviewing a request."
                    reply.chunked(7).forEach { chunk -> event("message.delta", obj("text" to chunk)); delay(35) }
                    event("message.complete", obj("text" to reply))
                    val latest = fixture.chats.getValue(key)
                    fixture.chats[key] = latest.copy(thread = latest.thread.copy(preview = reply))
                }
            }
            drainQueue(key, sid)
        }
        return Receipt("streaming")
    }

    fun react(chat: ChatSnapshot, row: Bubble, value: String?): JSONObject {
        val saved = fixture.chats[chat.thread.key] ?: throw statusError(404)
        if (saved.runtime != chat.runtime || profile != chat.thread.profile || !saved.canReact(row)) throw statusError(409)
        val response = obj("reactions" to row.reactions.applying(value).toWire())
        fixture.chats[chat.thread.key] = saved.withReactions(row, response)
        return response
    }

    override suspend fun answer(chat: ChatSnapshot, question: Question, value: String) {
        if (question !in chat.questions) throw GatewayError()
        val reply = when {
            question.approval -> "Sample decision recorded. Nothing ran."
            question.protectedInput -> "Sample request closed."
            value.isEmpty() -> "Skipped the sample questions."
            question.fields.isNotEmpty() -> {
                val answers = JSONObject(value)
                question.fields.joinToString("\n\n") { field ->
                    val raw = answers.optString(field.key)
                    val answer = if (field.multiple && raw.isNotEmpty()) org.json.JSONArray(raw).strings().joinToString(", ") else raw
                    field.question + "\n" + answer.ifBlank { "Skipped" }
                }
            }
            else -> "I’ll use $value for the sample review."
        }
        val frame = GatewayEvent("message.complete", chat.runtime, obj("text" to reply))
        fixture.chats[chat.thread.key] = chat.consume(frame)
        emit(frame)
        resumeQueue(chat)
    }

    override suspend fun stop(chat: ChatSnapshot) {
        jobs[chat.runtime]?.cancel()
        val event = GatewayEvent("turn.interrupted", chat.runtime, JSONObject())
        fixture.chats[chat.thread.key] = chat.consume(event)
        emit(event)
        resumeQueue(chat)
    }

    private fun resumeQueue(chat: ChatSnapshot) {
        if (chat.queue.isNotEmpty()) jobs[chat.runtime] = scope.launch { drainQueue(chat.thread.key, chat.runtime) }
    }

    override suspend fun models() = (fixture.bots.map { ModelChoice(it.model, it.provider) } +
        listOf(ModelChoice("sprout", "orchard"), ModelChoice("canopy", "orchard"),
            ModelChoice("pebble", "quarry"), ModelChoice("summit", "quarry")) +
        listOf("clover", "reed", "willow", "cedar-mini").map { ModelChoice(it, "meadow") }).distinct()
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        when {
            profile != this.profile -> offline()
            path.startsWith("$CHECK_IN_PATH/") -> checks.request(path, method, body)
            method == "GET" && path == "/api/learning/graph" -> fixture.learning(profile).graph()
            method == "GET" && path.startsWith("/api/learning/node?id=") ->
                fixture.learning(profile).call("learning.detail", obj("id" to java.net.URLDecoder.decode(path.substringAfter("?id="), "UTF-8")))
            else -> offline()
        }
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject = offline()
    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        if (method.startsWith("learning.")) return fixture.learning(profile).call(method, params)
        if (method == "profiles.list") return fixture.metadata.read(fixture.bots)
        if (method == "profiles.configure" && params.text("name") in profiles && params.has("ui_meta"))
            return fixture.metadata.write(params)
        if (method in setOf("profiles.get_asset", "profiles.set_asset") && params.text("asset") == "avatar") {
            val index = fixture.bots.indexOfFirst { it.key == params.text("name") }
            if (index < 0) offline()
            val bot = fixture.bots[index]
            if (method == "profiles.get_asset") return obj("found" to bot.hasAvatar, "data" to bot.photo)
            val photo = if (params.optBoolean("clear")) "" else params.text("data")
            fixture.bots[index] = bot.copy(photo = photo, hasAvatar = photo.isNotEmpty())
            return obj("ok" to true)
        }
        if (!method.startsWith("session.foreign.")) offline()
        val examples = listOf(
            obj("source" to "claude", "id" to "studio-mats", "title" to "Studio materials",
                "excerpt" to "Which finish should go in the library?", "turn_count" to 2, "cwd" to "/Studio/Library"),
            obj("source" to "codex", "id" to "studio-grid", "title" to "Improve the grid",
                "excerpt" to "Make the gallery usable on a phone.", "turn_count" to 2, "cwd" to "/Studio/Gallery")
        )
        if (method == "session.foreign.list") return obj("sessions" to org.json.JSONArray(examples.filter {
            params.text("source").isBlank() || it.text("source") == params.text("source")
        }), "host" to "Studio computer")
        val item = examples.singleOrNull { it.text("id") == params.text("id") } ?: throw statusError(404)
        val sid = "import-" + item.text("id")
        val ref = ThreadRef(profile, sid, item.text("title"), updated = timeNow(), cwd = item.text("cwd"))
        val imported = ref.key in fixture.chats
        val turns = listOf(Bubble("$sid-q", "user", item.text("excerpt"), timeNow() - 8_000),
            Bubble("$sid-a", "assistant", if (sid.endsWith("grid")) "I’d use two columns and keep the labels visible." else
                "Use the light oak finish to match the reading table.", timeNow()))
        return when (method) {
            "session.foreign.preview" -> obj("messages" to org.json.JSONArray(turns.map(Bubble::json)), "total" to turns.size,
                "already_imported" to sid.takeIf { imported }, "cwd" to ref.cwd)
            "session.foreign.import" -> {
                fixture.chats.putIfAbsent(ref.key, ChatSnapshot(ref, sid, turns, generation = 1))
                obj("session_id" to sid, "already_imported" to imported)
            }
            else -> offline()
        }
    }
    override suspend fun download(path: String, profile: String): ByteArray = offline()
    private fun offline(): Nothing = throw GatewayError("Connect a gateway to use this feature.")
}
