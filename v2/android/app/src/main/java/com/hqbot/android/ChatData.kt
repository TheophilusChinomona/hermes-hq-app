package com.hqbot.android

import com.hqbot.android.compare.ComparisonReply
import com.hqbot.android.compare.comparisonReceiptLabel
import com.hqbot.android.compare.comparisonReceipt
import org.json.JSONArray
import org.json.JSONObject

internal enum class Engine { HERMES, OPENCLAW, DEMO }

private val privateLabel = Regex("""(?i)://|\b(?:password|token|secret|api[-_ ]?key)\s*[:=]|\bbearer\s+|\b(?:sk|ghp|xox[baprs])[-_][a-z0-9_-]{8,}""")

internal fun gatewayLabel(raw: String): String? {
    if (raw.length > 256 || raw.any { it.isISOControl() || it in '\u2028'..'\u202e' || it in '\u2066'..'\u2069' }) return null
    val name = raw.trim()
    return name.takeIf { name.codePointCount(0, name.length) in 1..64 && !privateLabel.containsMatchIn(name) &&
        name.any { it.category != CharCategory.FORMAT && !it.isWhitespace() } }
}

internal data class Account(val key: String, val name: String, val base: String, val engine: Engine,
                            val signIn: String = "", val readOnly: Boolean = false) {
    fun json() = obj("id" to key, "name" to name, "base" to base, "engine" to engine.name,
        "signIn" to signIn.takeIf { it.isNotEmpty() }, READ_ONLY to readOnly.takeIf { it })
    companion object {
        fun parse(data: JSONObject) = Account(data.getString("id"), data.getString("name"),
            data.getString("base"), Engine.valueOf(data.getString("engine")), gatewayLabel(data.text("signIn")).orEmpty(),
            data.has(READ_ONLY) && data.opt(READ_ONLY) != false)
        val demo = Account("demo", "Studio · Demo", "", Engine.DEMO)
        private val sampleId = Regex("demo-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")
        fun sample(key: String) = key == demo.key || sampleId.matches(key)
    }
}

internal data class Bot(
    val key: String, val name: String, val description: String = "", val model: String = "",
    val provider: String = "", val color: String = "", val form: String = "",
    val primaryChat: String = "", val section: String = "", val photo: String = "",
    val seed: Int = 0, val accentDot: Boolean? = null, val activity: String = "",
    val hasAvatar: Boolean = false, val profileRevision: Long = -1, val headRevision: Long = -1,
    val pinned: Boolean = false, val hidden: Boolean = false, val screenNotice: Boolean = true,
    val isDefault: Boolean = false, val sectionId: String = "",
    // For gateways which omit hidden Bot Chats from the recent sessions list.
    // This preview is not part of the serialized profile or an appearance change.
    val primaryPreview: String = "", val primaryUpdated: Long = 0L,
    val primaryMark: BotChatMark? = null,
    val faceStyle: FaceStyle = FaceStyle(),
    val primaryRestricted: Boolean = false,
) {
    fun json() = obj("name" to key, "display_name" to name, "model" to model, "provider" to provider,
        "description" to description, "canonical_session" to obj("id" to primaryChat).also {
            if (primaryRestricted) it.put("read_only", true)
        },
        "ui_meta" to obj("dispatch-head" to (if (faceStyle != FaceStyle() || accentDot != null) faceStyle.record() else obj())
            .put("color", color).put("form", form).put("seed", seed).put("accentDot", accentDot),
            "hermes-bots" to obj("sectionName" to section, "sectionId" to sectionId, "pinned" to pinned, "hidden" to hidden,
                "screenAutoOpen" to false.takeIf { !screenNotice })),
        "has_avatar" to hasAvatar, "photo" to photo, "is_default" to isDefault, "ui_meta_revisions" to
            if (profileRevision >= 0 && headRevision >= 0) obj("hermes-bots" to profileRevision, "dispatch-head" to headRevision) else null)
    companion object {
        fun parse(row: JSONObject): Bot? {
            val key = row.text("name", "id")
            if (key.isBlank()) return null
            val meta = row.child("ui_meta")
            val identity = meta.child("hermes-bots")
            val head = meta.child("dispatch-head")
            val pin = identity.text("sectionId") == com.hqbot.android.botsections.PINNED_SECTION
            val home = identity.child("pinnedFrom")
            val legacyPin = pin && !(identity.has("pinnedFrom") && identity.isNull("pinnedFrom")) &&
                home.text("name").isEmpty() && home.text("id").isEmpty()
            val display = identity.text("title").ifEmpty { row.text("display_name", "title") }
            val revisions = row.optJSONObject("ui_meta_revisions")
            val canonical = row.child("canonical_session").takeIf { session ->
                listOf("profile_name", "profile", "profile_id").all { session.isNull(it) || session.opt(it) == key }
            }?.let { ThreadRef.parse(it, key) }
            // Bot Chats are normally hidden from Sessions. Only this signed roster
            // binding can supply their preview without a separate visible sidebar row.
            val preview = canonical?.takeUnless { it.archived || restrictedChat(row.child("canonical_session")) }
            return Bot(key, display.ifEmpty { if (key == "default") "Hermes" else key.replaceFirstChar { it.uppercase() } },
                identity.text("description").ifBlank { row.text("description") }, row.text("model"), row.text("provider"), head.text("color"),
                head.text("form"), canonical?.sid.orEmpty(),
                if (pin) home.text("name") else identity.text("sectionName", "section", "group"), row.text("photo").takeIf { it.startsWith("data:image/") }.orEmpty(),
                head.optLong("seed", 0L).coerceIn(0L, Int.MAX_VALUE.toLong()).toInt(), when (head.text("theme")) {
                    "hq" -> head.opt("accentDot") == true
                    "" -> head.opt("accentDot") as? Boolean
                    else -> false
                }, faceStyle = FaceStyle.read(head), hasAvatar = row.optBoolean("has_avatar"),
                profileRevision = revisions?.optLong("hermes-bots", 0) ?: -1,
                headRevision = revisions?.optLong("dispatch-head", 0) ?: -1, pinned = identity.optBoolean("pinned") || legacyPin,
                hidden = key != "default" && identity.optBoolean("hidden"), screenNotice = identity.opt("screenAutoOpen") != false,
                isDefault = row.opt("is_default") == true, sectionId = if (pin) home.text("id") else identity.text("sectionId"),
                primaryPreview = preview?.preview.orEmpty().take(600), primaryUpdated = preview?.updated ?: 0L,
                primaryRestricted = canonical != null && preview == null,
                primaryMark = preview?.let { BotChatMark.parse(it, row.child("canonical_session")) })
        }
    }
}

internal data class ThreadRef(
    val profile: String, val sid: String, val title: String, val preview: String = "",
    val updated: Long = 0, val project: String = "", val pinned: Boolean = false,
    val unread: Boolean = false, val hidden: Boolean = false, val archived: Boolean = false,
    val cwd: String = "", val protected: Boolean = false, val origin: ThreadAnchor? = null,
    val projectId: String = "", val activity: String = "", val readThrough: Long? = null,
    // In-memory only. Gateway metadata cannot create a task or goal binding.
    val planChat: com.hqbot.android.work.PlanConversation? = null,
    val savedInfo: SavedSessionInfo = SavedSessionInfo(),
    // A canonical Bot Chat is normally hidden from Sessions. Preserve the reason
    // for protecting it without treating an explicit access restriction as visibility.
    val hiddenOnly: Boolean = false,
) {
    val explicitlyRestricted get() = protected && !(hidden && hiddenOnly)
    val key get() = if (sid.isNotEmpty()) threadKey(profile, sid)
        else "new/" + threadKey(profile, if (planChat != null) planChat.key else if (hidden) "main" else if (origin != null) "side/" + origin.localKey() else if (projectId.isNotBlank()) "project/" + threadKey(projectId, cwd) else "draft/" + threadKey(project, cwd))
    val fresh get() = sid.isEmpty()
    fun json() = obj("profile" to profile, "id" to sid, "title" to title, "preview" to preview,
        "last_active" to updated, "project" to project, "project_id" to projectId, "pinned" to pinned, "unread" to unread,
        "hidden" to hidden, "archived" to archived, "cwd" to cwd, "read_only" to explicitlyRestricted).also { row ->
        readThrough?.let { row.put("last_read_at", it / 1000.0) }
        savedInfo.writeTo(row)
    }
    companion object {
        fun parse(row: JSONObject, owner: String = "default"): ThreadRef? {
            val sid = row.text("resolved_id", "id", "session_id", "stored_session_id")
            if (sid.isEmpty()) return null
            val profile = row.text("profile_name", "profile").ifBlank { owner }
            val project = row.child("project").text("label", "name").ifBlank {
                row.text("project_name", "project_label").ifBlank { (row.opt("project") as? String).orEmpty().ifBlank { row.text("project_id") } }
            }
            val preview = row.text("preview", "snippet").comparisonReceiptLabel()
            val title = row.text("title", "name").comparisonReceiptLabel()
            return ThreadRef(profile, sid, title.suggestionLabel() ?: title.ifBlank { "New chat" },
                preview.suggestionLabel() ?: preview,
                millis(row.optDouble("last_active", row.optDouble("updated_at", row.optDouble("started_at", 0.0)))),
                project, row.optBoolean("pinned"), row.optBoolean("unread") || row.optInt("unread_count") > 0,
                row.optBoolean("hidden"), row.optBoolean("archived"), row.text("cwd"), managedChat(row),
                hiddenOnly = row.optBoolean("hidden") && !restrictedChat(row),
                projectId = row.child("project").text("id").ifBlank { row.text("project_id") },
                savedInfo = SavedSessionInfo.read(row),
                readThrough = if (row.has("last_read_at")) millis(row.optDouble("last_read_at", 0.0)) else null,
                activity = when {
                    row.text("status") in setOf("needs-input", "needs_input") -> "needs-input"
                    row.optBoolean("is_running") || row.text("status") in setOf("working", "running") -> "working"
                    else -> ""
                })
        }
    }
}

internal fun threadKey(profile: String, sid: String) = profile.length.toString() + ":" + profile + sid
internal fun millis(seconds: Double): Long = if (seconds > 1e11) seconds.toLong() else (seconds * 1000).toLong()
internal fun timeNow() = System.currentTimeMillis()

internal fun JSONObject.publicBlock(): Boolean {
    val meta = opt("display_metadata").objectValue()
    return text("display_kind") !in setOf("hidden", "internal", "auto_continue", "content_refused", "failed_turn") &&
        meta?.optBoolean("model_only") != true && !optBoolean("model_only") && !optBoolean("modelOnly") &&
        !text("channel").equals("analysis", true) && !text("phase").trim().equals("analysis", true) &&
        !optBoolean("commentary_withheld") && meta?.optBoolean("commentary_withheld") != true
}

internal fun JSONObject.publicMessage(): String {
    if (!publicBlock()) return ""
    val content = if (has("display_content")) opt("display_content")
        else opt("text").takeIf { it is String || it is JSONArray } ?: opt("content")
    if (content is String) return content
    if (content !is JSONArray) return ""
    return (0 until content.length()).mapNotNull { i ->
        when (val part = content.opt(i)) {
            is String -> part
            is JSONObject -> if (!part.publicBlock() || part.text("role") == "system") null else when (part.text("type")) {
                "", "text", "input_text", "output_text", "markdown", "plain_text" ->
                    if (part.has("display_content")) part.opt("display_content") as? String
                    else (part.opt("text") as? String) ?: (part.opt("content") as? String)
                "image", "image_url", "input_image" -> "[Image]"
                else -> null
            }
            else -> null
        }
    }.joinToString("\n")
}

internal data class Bubble(
    val key: String, val role: String, val text: String, val time: Long = 0,
    val label: String = "", val inputId: String = "", val partial: Boolean = false,
    val reaction: String = "", val quote: String = "", val rowId: Long? = null, val admission: String = "", val failed: Boolean = false,
    val media: List<ChatMedia> = emptyList(), val protectedTurn: Boolean = false,
    val comparisons: List<ComparisonOffer> = emptyList(),
    val workOffers: List<com.hqbot.android.offers.ReplyOffer> = emptyList(),
    val reactions: List<Reaction> = emptyList(), val reactionRow: Long? = null,
    val toolOutput: ToolOutputRef? = null, val inlineDiff: String? = null, val outputClipped: Boolean = false,
    // Retained only for this authenticated session. Never put screenshots or their paths into cached bubbles.
    val screenshot: com.hqbot.android.stepshots.StepImage? = null,
    val suggestionDemo: Boolean = false,
    val commentary: Boolean = false, val missingResult: Boolean = false,
    val decisionOnly: Boolean = false, val decisionDemo: com.hqbot.android.communications.CommunicationSample? = null,
    val thinkingSeconds: Double? = null, val comparisonReply: ComparisonReply? = null,
) {
    val reactionTarget get() = (reactionRow ?: rowId)?.takeIf { it in 1L..9007199254740991L }
    fun json() = obj("id" to key, "role" to role, "content" to text, "timestamp" to time,
        "tool_name" to label, "input_id" to inputId, "reaction" to reaction, "reactions" to reactions.takeIf { it.isNotEmpty() }?.toWire(), "quote" to quote, "row_id" to rowId, "admission_id" to admission, "failed" to failed, "protected_turn" to protectedTurn,
        "phase" to "commentary".takeIf { commentary }, "display_payload_ref" to toolOutput?.json(), "output_clipped" to true.takeIf { outputClipped },
        "display_metadata" to inlineDiff?.let { obj("tool_result_metadata" to obj("inline_diff" to it)) },
        "attachments" to media.mapNotNull(ChatMedia::cached).takeIf { it.isNotEmpty() }?.let { JSONArray(it) })

    companion object {
        fun parse(row: JSONObject, index: Int): Bubble? {
            val role = row.text("role", "type")
            if (role !in setOf("user", "assistant", "tool", "system", "reasoning") ||
                !row.publicBlock()) return null
            if (role == "tool" && (row.comparisonTool() || row.decisionTool() || row.deckTool())) return null
            val output = if (role == "tool") ToolOutputRef.parse(row) else null
            val diff = if (role == "tool") row.toolDiff() else null
            val public = if (role == "assistant") replyText(row.publicMessage()) else row.publicMessage()
            val interim = role == "assistant" && listOf("phase", "channel", "display_kind").any { row.text(it) == "commentary" }
            val comparison = if (role == "user") comparisonReceipt(public) else null
            val receipt = if (role == "user") comparison?.label ?: public.suggestionLabel() ?: com.hqbot.android.communications.communicationBubbleLabel(public) else null
            val text = receipt ?: public.ifEmpty {
                if (role == "tool" && (output != null || diff != null)) "Open the tool result" else ""
            }
            val key = row.bubbleKey(index)
            val stamp = millis(row.optDouble("timestamp", row.optDouble("created_at", 0.0)))
            val comparisons = if (role == "assistant") row.comparisonOffers(key, stamp) else emptyList()
            return Bubble(key, role, text, stamp,
                row.text("tool_name", "name"), row.text("input_id", "submission_id").ifEmpty { row.sendIds().singleOrNull().orEmpty() }, false,
                row.text("reaction"), row.text("quote"), row.optLong("row_id").takeIf { it > 0 }, row.text("admission_id"), row.failedTool(),
                comparisonReply = comparison?.reply, commentary = interim, protectedTurn = interim || receipt != null || row.projectedTurn() || comparisons.isNotEmpty() ||
                    role == "user" && com.hqbot.android.compare.isComparisonDecision(text), comparisons = comparisons,
                thinkingSeconds = if (role == "reasoning") row.thinkingSeconds() else null,
                reactions = reactionList(row), toolOutput = output, inlineDiff = diff, outputClipped = row.optBoolean("output_clipped"))
                .withMedia(row).takeIf { it.text.isNotBlank() || it.media.isNotEmpty() || comparisons.isNotEmpty() }
        }

        fun history(data: JSONObject, offerScope: com.hqbot.android.offers.OfferScope? = null,
                    decisions: ChatDecisions? = null, suggestions: ChatSuggestions? = null,
                    screenshots: com.hqbot.android.stepshots.StepImageParser? = null): List<Bubble> {
            var work = offerScope?.let(::WorkReplies)
            val rows = data.historyRows()
            val privateCalls = decisionTools(rows)
            val decks = rows.asSequence().filter { it.text("role") == "assistant" }
                .flatMap { it.rows("tool_calls").asSequence() }.filter { it.deckTool() }
                .map { it.text("id", "tool_id") }.filter(String::isNotEmpty).toSet()
            val cardOwners = decisions?.keys.orEmpty()
            val calls = rows.asSequence().filter { it.text("role") == "assistant" && it.publicBlock() }
                .flatMap { it.rows("tool_calls").asSequence() }.filter { it.comparisonTool() }
                .map { it.callIdentity() }.filter { it.isNotBlank() }.toSet()
            return rows.mapIndexedNotNull { i, row ->
                val owner = row.bubbleKey(i)
                val tool = row.text("role") in setOf("tool", "function")
                if (suggestions?.owners?.contains(owner) == true) {
                    val prose = if (tool) null else parse(row, i)
                    return@mapIndexedNotNull prose?.copy(protectedTurn = true)
                        ?: Bubble(owner, "assistant", "Check-in suggestions", millis(row.optDouble("timestamp", 0.0)), protectedTurn = true)
                }
                if (tool && (row.deckTool() || row.text("tool_call_id", "tool_id") in decks)) return@mapIndexedNotNull null
                val plugin = row.text("role") == "system" && row.text("display_kind") == "plugin_card"
                if (plugin && owner !in cardOwners) {
                    return@mapIndexedNotNull com.hqbot.android.communications.communicationPluginDescription(row)?.let {
                        Bubble(owner, "system", it, millis(row.optDouble("timestamp", 0.0)), protectedTurn = true)
                    }
                }
                val sensitive = tool && (row.decisionTool() || row.text("tool_call_id", "tool_id") in privateCalls) || plugin
                if (sensitive || owner in cardOwners) {
                    val bubble = if (sensitive) null else parse(row, i)
                    return@mapIndexedNotNull if (owner !in cardOwners) null else bubble?.copy(protectedTurn = true)
                        ?: Bubble(owner, "assistant", "", millis(row.optDouble("timestamp", 0.0)),
                            protectedTurn = true, decisionOnly = true)
                }
                val picture = screenshots?.history(row)
                if (picture != null && tool && row.publicBlock()) {
                    return@mapIndexedNotNull Bubble(owner, "tool", picture.caption,
                        picture.capturedAtMillis ?: 0L, picture.toolName, admission = picture.admissionId.orEmpty(),
                        rowId = row.optLong("row_id").takeIf { it > 0 }, screenshot = picture)
                }
                val step = work?.history(row)
                work = step?.next
                if (step?.hidden == true || (row.text("role") == "tool" && row.text("tool_call_id", "tool_id") in calls)) null
                else {
                    val parsed = parse(row, i)
                    if (step?.replies.isNullOrEmpty()) parsed
                    else (parsed ?: Bubble(row.text("row_id", "id", "message_id").ifEmpty { "work-" + i },
                        "assistant", "", millis(row.optDouble("timestamp", 0.0))))
                        .copy(workOffers = step!!.replies, protectedTurn = true)
                }
            }.comparisonHistory(rows)
        }
    }
}

internal data class Picked(val id: String, val name: String, val mime: String, val bytes: Int) {
    fun json() = obj("id" to id, "name" to name, "mime" to mime, "bytes" to bytes)
    companion object {
        fun parse(data: JSONObject) = Picked(data.getString("id"), data.getString("name"),
            data.getString("mime"), data.getInt("bytes"))
    }
}

internal data class Draft(
    val text: String = "", val files: List<Picked> = emptyList(), val quote: String = "",
    val title: String = "", val input: String = id(), val uncertain: Boolean = false,
    // Only present during the first send. Never serialize the parent transcript with the draft.
    val seed: List<SeedRow> = emptyList(), val voice: Boolean = false, val links: List<String> = emptyList(),
    val phoneReceipts: List<String> = emptyList(), val mode: ReplyMode? = null,
    val recording: DraftMemo? = null,
) {
    val canSend get() = text.isNotBlank() || files.isNotEmpty() || links.isNotEmpty()
    val empty get() = text.isEmpty() && files.isEmpty() && links.isEmpty() && quote.isEmpty() && title.isEmpty()
    fun json() = obj("text" to text, "files" to JSONArray(files.map(Picked::json)), "quote" to quote,
        "title" to title, "input" to input, "uncertain" to uncertain, "links" to JSONArray(links),
        "phoneReceipts" to JSONArray(phoneReceipts), "busyMode" to mode?.wire,
        "recording" to recording?.takeIf { memo -> files.any(memo::matches) }?.json())
    fun editing() = if (uncertain) copy(input = id(), uncertain = false) else this
    companion object {
        fun parse(row: JSONObject): Draft {
            val files = row.rows("files").map(Picked::parse)
            return Draft(row.optString("text"), files,
                row.text("quote"), row.text("title"), row.text("input").ifBlank { id() }, row.optBoolean("uncertain"),
                links = cleanLinks(row.namesOf("links")), phoneReceipts = row.namesOf("phoneReceipts").takeLast(64),
                mode = ReplyMode.read(row.text("busyMode")),
                recording = DraftMemo.read(row.optJSONObject("recording"), files))
        }
    }
}

internal data class ModelChoice(val model: String = "", val provider: String = "", val reasoning: String = "") {
    fun json() = obj("model" to model.takeIf { it.isNotEmpty() }, "provider" to provider.takeIf { it.isNotEmpty() },
        "reasoning" to reasoning.takeIf { it.isNotEmpty() })
    companion object {
        fun parse(row: JSONObject) = ModelChoice(row.text("model", "id", "name"), row.text("provider"), row.text("reasoning", "reasoning_effort"))
    }
}

internal data class PromptField(val key: String, val question: String, val options: List<String>,
    val multiple: Boolean, val locked: String? = null)

internal enum class AccessTarget(val denialTitle: String) {
    FOLDER("Deny Folder Access?"), WEBSITE("Deny Website Access?");

    companion object {
        fun from(kind: String, rpcId: Any?, row: JSONObject): AccessTarget? {
            if (kind != "approval" || rpcId == null) return null
            return when (row.opt("kind")) {
                "access" -> FOLDER
                "network" -> WEBSITE
                else -> null
            }
        }
    }
}

internal fun denialReason(text: String): String {
    val clean = text.trim()
    return if (clean.length <= 500) clean
    else clean.substring(0, clean.offsetByCodePoints(0, clean.codePointCount(0, clean.length).coerceAtMost(500)))
}

/** Immutable view of a request. Never persist open requests or responses. */
internal data class Question(
    val id: String, val kind: String, val session: String, val generation: Long, val title: String,
    val explanation: String, val choices: List<String>, val context: String, val rpcId: Any? = null,
    val deadline: Long = 0, val readOnly: Boolean = false, val fields: List<PromptField> = emptyList(),
    val multiple: Boolean = false, val family: String = "", val privateField: Boolean = false,
    val accessTarget: AccessTarget? = null
) {
    val protectedInput get() = sensitive || privateField
    val approval get() = kind == "approval"
    val sensitive get() = kind in setOf("secret", "sudo")
    fun expired() = deadline > 0 && timeNow() >= deadline
    companion object {
        fun parse(row: JSONObject, sid: String, kind: String = row.text("kind"), rpcId: Any? = null): Question? {
            val requestId = row.text("prompt_id", "request_id").ifBlank { rpcId?.toString().orEmpty() }
            if (requestId.isBlank() || kind !in setOf("approval", "clarify", "secret", "sudo")) return null
            val fields = if (kind != "clarify") emptyList() else row.rows("questions").map { field ->
                val key = field.text("qid")
                val prompt = field.text("question")
                if (key.isEmpty() || prompt.isEmpty()) return null
                val options = field.namesOf("choices").promptOptions()
                val locked = row.child("answers").opt(key)?.takeUnless { it == JSONObject.NULL }
                PromptField(key, prompt, options, field.optBoolean("multi_select") && options.isNotEmpty(), locked?.toString())
            }
            if (fields.map { it.key }.distinct().size != fields.size || fields.size > 64) return null
            val title = when (kind) {
                "approval" -> row.text("command", "path", "host", "label", "description")
                "clarify" -> fields.firstOrNull()?.question ?: row.text("question", "prompt")
                else -> row.text("prompt", "command", "env_var")
            }
            if (title.isEmpty()) return null
            val choices = row.namesOf("choices").distinct().let {
                if (kind == "approval") it.filter { value -> value == "once" || value == "deny" }
                else if (kind == "clarify") it.promptOptions() else it
            }
            val details = listOf("kind", "family", "description", "reason", "risk", "cwd", "path", "access", "host", "edit",
                "pattern", "pattern_key", "pattern_keys", "tool_name", "label", "command", "question",
                "multi_select", "smart_denied", "allow_session", "allow_permanent", "prompt_id", "request_id",
                "choices", "deadline_at", "questions", "answers", "env_var", "prompt")
            // Live events may supply the kind only through their event name. Keep
            // any explicit subtype in the comparison, including access requests.
            val context = JSONArray(details.map {
                row.opt(it) ?: if (it == "kind") kind else JSONObject.NULL
            }).toString()
            val description = listOf("description", "reason", "risk", "cwd", "path", "host", "access", "edit")
                .map { row.text(it) }.filter { it.isNotEmpty() && it != title }.distinct().joinToString("\n")
            return Question(requestId, kind, sid, row.optLong("execution_generation", -1), title,
                description, choices, context, rpcId, millis(row.optDouble("deadline_at", 0.0)),
                readOnly = (kind == "approval" && choices.isEmpty()) || (kind in setOf("secret", "sudo") && rpcId == null),
                fields = fields, multiple = row.optBoolean("multi_select") && choices.isNotEmpty(), family = row.text("family"),
                privateField = kind == "clarify" && (privatePrompt(row) || row.rows("questions").any(::privatePrompt)),
                accessTarget = AccessTarget.from(kind, rpcId, row))
        }
    }
}

internal data class ChatSnapshot(
    val thread: ThreadRef, val runtime: String, val rows: List<Bubble> = emptyList(),
    val questions: List<Question> = emptyList(), val generation: Long = -1, val running: Boolean = false,
    val model: ModelChoice = ModelChoice(), val queue: List<Queued> = emptyList(), val older: Int? = null,
    val revision: Long = -1, val held: Boolean = false, val subscription: String = "",
    val activeAdmission: String = "", val transitioned: List<String> = emptyList(),
    val replayEpoch: String = "", val sequence: Long = 0, val holdSupported: Boolean = false,
    val work: WorkReplies? = null, val decisions: ChatDecisions? = null,
    val suggestions: ChatSuggestions? = null,
    val screenshots: com.hqbot.android.stepshots.StepImageParser? = null,
    val activity: ChatActivitySource? = null,
    val stream: ReplyStream? = null, val modelSession: Boolean = false,
    val liveInfo: LiveSessionInfo = LiveSessionInfo(),
    val providerWait: String? = null,
)

internal data class Queued(val key: String, val text: String, val generation: Long, val controls: List<String> = emptyList(),
    val status: String = "queued", val automatic: Boolean = false, val inputId: String = "",
    val detached: Boolean = false, val suggestionId: String? = null, val comparisonReply: ComparisonReply? = null) {
    companion object {
        fun parse(row: JSONObject, generation: Long) = Queued(row.text("admission_id"),
            if (row.text("status") == "unknown" || row.optBoolean("automation") || row.text("display_kind") == "hidden") "" else decisionAdmission(row) ?: row.text("text", "user"),
            row.optLong("execution_generation", if (row.text("status") == "unknown") -1 else generation), if (decisionAdmission(row) == null) row.namesOf("controls") else emptyList(), row.text("status").ifEmpty { "queued" },
            row.optBoolean("automation") || row.text("display_kind") == "hidden", row.text("input_id"),
            row.optJSONObject("detached_hold") != null,
            com.hqbot.android.suggestions.SuggestionText.mark(row.text("text", "user"))?.id).withComparisonReceipt()
    }
}
internal data class Receipt(val status: String, val admission: String = "", val generation: Long = -1,
                            val userRowId: Long? = null, val runId: String = "")
internal data class FileContent(val pick: Picked, val data: ByteArray)

internal interface MobileGateway : HqApi, java.io.Closeable {
    suspend fun connect()
    suspend fun bots(): List<Bot>
    suspend fun sessions(): List<ThreadRef>
    suspend fun open(thread: ThreadRef, draft: Draft = Draft()): ChatSnapshot
    suspend fun post(chat: ChatSnapshot, draft: Draft, files: List<FileContent>, model: ModelChoice): Receipt
    suspend fun answer(chat: ChatSnapshot, question: Question, value: String)
    suspend fun stop(chat: ChatSnapshot)
    suspend fun models(): List<ModelChoice>
}
