package com.hqbot.android

import kotlinx.coroutines.CancellationException
import com.hqbot.android.prices.PriceCatalog
import com.hqbot.android.prices.parsePrices
import com.hqbot.android.prices.summary
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.job
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.json.JSONArray
import org.json.JSONObject

internal class HermesGateway(
    override val accountId: String, override val profile: String,
    private val http: GatewayHttp, private val roster: () -> List<String>,
    onEvent: (GatewayEvent) -> Unit, onDisconnect: (String) -> Unit
) : MobileGateway {
    override val readOnly get() = http.readOnly
    suspend fun version(): String? {
        if (http.gatewayVersion == null) http.request("/api/status")
        return http.gatewayVersion
    }
    private val socket = HermesSocket(http, profile, onEvent, onDisconnect)
    internal fun respondToPage(id: Any, result: JSONObject?) = socket.respondToPage(id, result)
    internal suspend fun pluginStream(path: String, params: Map<String, String>, listener: okhttp3.WebSocketListener): okhttp3.WebSocket {
        val request = http.pluginSocket(path, params)
        return http.client.newWebSocket(request, listener)
    }
    // A reconnect on this connection can resume its own viewer. Never carry its ID to another gateway.
    private var viewer: String? = null
    internal suspend fun observe(listener: com.hqbot.android.viewer.ViewerDisplayListener,
                                 current: () -> Boolean): okhttp3.WebSocket {
        if (listener.profile != profile || !current()) throw statusError(409)
        val result = rpc("display.observe", obj("profile" to profile, "viewer_id" to viewer))
        val grant = DisplayGrant.read(result, profile)
        if (!current()) throw statusError(409)
        viewer = grant.viewer
        if (!readOnly) listener.bindLease(grant.hash, {
            if (!current() || viewer != grant.viewer) throw statusError(409)
            rpc("display.lease.acquire", grant.lease(profile))
        }, {
            rpc("display.lease.release", grant.lease(profile))
        })
        return http.client.newWebSocket(http.displayRequest(grant), listener)
    }
    override val demo = false
    val authority get() = socket.authority
    val attachmentKey = id()
    val teamGrants get() = teamMethods(socket.hello)
    val replySurface get() = socket.hello.optBoolean("reply_surface")
    override val profiles get() = roster()
    override suspend fun connect() = socket.connect()
    override fun close() = socket.close()
    internal suspend fun compress(request: CompressReview, params: JSONObject): JSONObject {
        if (request.profile != profile || authority != request.canonical) throw statusError(409)
        val scoped = if (authority && profile != "default") params.copyObject().put("profile", profile) else params
        return socket.rpc(if (authority) "session.mutate" else "session.compress", scoped, 660_000L)
            .also(request::validate)
    }
    // Only the parsed catalog for this connection. Looking at Session Info does not
    // refresh discovery, fetch plan usage or persist the model.options envelope.
    @Volatile private var catalog: PriceCatalog? = null

    fun sessionPrice(choice: ModelChoice): String? {
        val now = timeNow()
        return catalog?.takeIf { now - it.checkedAt in 0L..300_000L }
            ?.summary(choice.model, choice.provider, now)
    }

    private suspend fun rememberPrices(data: JSONObject) {
        catalog = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
            try { parsePrices(data, timeNow()) } catch (_: Exception) { null }
        }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        val result = socket.rpc(method, params, if (method.startsWith("session.foreign.") ||
            method in setOf("session.export", "file.attach", "image.attach_bytes", "slash.exec")) 60_000 else 30_000)
        if (method == "model.options" && params.text("profile").let { it.isEmpty() || it == profile })
            rememberPrices(result)
        return result
    }
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) =
        http.request(path, method, body, profile)
    override suspend fun download(path: String, profile: String) = http.download(path, profile)
    override suspend fun downloadBounded(path: String, profile: String, limit: Int) = http.download(path, profile, limit)
    suspend fun saveAttachment(thread: ThreadRef, media: ChatMedia, limit: Int, output: java.io.OutputStream) {
        if (thread.profile != profile) throw GatewayError("Open the attachment from its original Bot.")
        http.saveAttachment(thread, media, limit, output)
    }
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String) =
        http.upload(path, name, bytes, profile)

    internal suspend fun uploadRoomRecording(memo: com.hqbot.android.groups.RoomMemo, files: AttachmentStore) {
        if (readOnly || "default" !in profiles || memo.phase != com.hqbot.android.groups.MemoPhase.Uploading)
            throw statusError(409)
        val body = ChatUploadBody(files, memo.file, currentCoroutineContext().job) {}
        val value = http.uploadStream("default", memo.path, memo.file.name, body)
        if (value.text("path").replace('\\', '/') != memo.path || value.opt("ok") == false ||
            value.opt("success") == false || !value.isNull("error")) throw statusError(409)
    }

    @Volatile internal var menuLabels = com.hqbot.android.modelpolicies.ModelMenus()
        private set

    internal suspend fun readMenuLabels(data: JSONObject) = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
        com.hqbot.android.modelpolicies.modelMenusFromProfiles(data).also { menuLabels = it }
    }

    override suspend fun bots(): List<Bot> {
        val data = try { rpc("profiles.list", obj("include_sessions" to true)) }
        catch (error: GatewayError) { request("/api/profiles") }
        readMenuLabels(data)
        return data.rows("profiles").ifEmpty { data.rows("items") }.mapNotNull(Bot::parse).distinctBy { it.key }
    }

    override suspend fun sessions(): List<ThreadRef> = coroutineScope {
        val list = try {
            val data = http.request("/api/profiles/sessions/sidebar?limit=200")
            listOf("recents", "cron", "messaging").flatMap { data.child(it).rows("sessions") }
                .mapNotNull { ThreadRef.parse(it) }.filter { it.profile in profiles }
        } catch (_: GatewayError) { emptyList() }
        if (list.isNotEmpty()) return@coroutineScope list.distinctBy { it.key }.sortedByDescending { it.updated }
        val permits = Semaphore(4)
        profiles.map { owner -> async {
            permits.withPermit {
                val result = try {
                    request("/api/profiles/sessions?min_messages=0&limit=200", profile = owner)
                } catch (error: GatewayError) {
                    if (owner != profile) return@withPermit emptyList()
                    rpc("session.list", obj("profile" to owner, "limit" to 200, "include_hidden" to true))
                }
                result.rows("sessions").mapNotNull { ThreadRef.parse(it, owner) }.filter { it.profile == owner }
            }
        } }.awaitAll().flatten().distinctBy { it.key }.sortedByDescending { it.updated }
    }

    override suspend fun open(thread: ThreadRef, draft: Draft): ChatSnapshot =
        openWithModel(thread, draft, ModelChoice())

    suspend fun openWithModel(thread: ThreadRef, draft: Draft, model: ModelChoice): ChatSnapshot {
        checkOwner(thread)
        val location = if (thread.fresh && thread.projectId.isNotBlank())
            location(thread.projectId, thread.project, thread.cwd.takeIf { thread.origin == null }) else null
        val response = if (thread.fresh) {
            rpc("session.create", newChatParams(thread, draft, location, socket.authority, model))
        } else rpc("session.resume", obj("session_id" to thread.sid))
        location?.verify(response)
        val placed = location?.let { thread.copy(project = it.name, projectId = it.id, cwd = it.directory) } ?: thread
        val created = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { snapshot(placed, response, this@HermesGateway) }
        val snapshot = if (thread.fresh) {
            verifyNewChat(placed, created, response, draft, socket.authority)
            val title = draft.title.trim()
            if (!placed.hidden && title.isNotEmpty() && title != created.thread.title)
                created.copy(thread = editThread(created.thread, title, null, false, {}, null))
            else created
        } else created
        val omitted = response.optBoolean("messages_omitted") || response.optInt("message_count") > snapshot.rows.size
        if (!thread.fresh && (omitted || snapshot.rows.isEmpty())) {
            var log = snapshot.decisions
            var cards = snapshot.suggestions
            var updates = snapshot.activity
            val pictures = com.hqbot.android.stepshots.StepImageParser(this, thread.sid, snapshot.runtime)
            val history = try { history(thread, 0, snapshot.runtime, screenshots = pictures, suggestions = { data ->
                cards?.withPage(data)?.also { cards = it }
            }) { data ->
                updates = updates?.withPage(data, earlier = false)
                log?.let { ChatDecisions.read(it.scope, data, response) }.also { log = it }
            } }
            catch (error: GatewayError) {
                if (omitted && snapshot.rows.isEmpty()) throw error
                return snapshot
            }
            if (history.first.isNotEmpty()) snapshot.retireScreenshots()
            return snapshot.copy(rows = history.first.ifEmpty { snapshot.rows }, older = history.second,
                screenshots = if (history.first.isEmpty()) snapshot.screenshots else pictures,
                decisions = if (history.first.isEmpty()) snapshot.decisions else log, activity = updates,
                suggestions = if (history.first.isEmpty()) snapshot.suggestions else cards)
        }
        return snapshot
    }

    internal val historyFeatures get() = HistoryFeatures.read(socket.hello)

    suspend fun history(thread: ThreadRef, offset: Int, runtime: String = thread.sid,
                        screenshots: com.hqbot.android.stepshots.StepImageParser =
                            com.hqbot.android.stepshots.StepImageParser(this, thread.sid, runtime),
                        suggestions: ((JSONObject) -> ChatSuggestions?)? = null,
                        decisions: ((JSONObject) -> ChatDecisions?)? = null): Pair<List<Bubble>, Int?> {
        checkOwner(thread)
        require(offset >= 0 && !thread.fresh)
        val epoch = socket.hello.text("replay_epoch")
        val features = if (http.refusedHistoryEpoch == epoch) HistoryFeatures.standard else historyFeatures
        val answer = try { request(features.endpoint(thread.sid, offset)) }
        catch (error: GatewayError) {
            if (features == HistoryFeatures.standard || error.code !in setOf(400, 404, 422)) throw error
            request(HistoryFeatures.standard.endpoint(thread.sid, offset)).also { http.refusedHistoryEpoch = epoch }
        }
        val owner = answer.text("profile")
        if ((owner.isNotEmpty() && owner != profile) || (answer.has("session_id") && answer.text("session_id") != thread.sid))
            throw GatewayError("This chat changed. Reopen it from Sessions.")
        val page = answer.child("pagination")
        val rows = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) { Bubble.history(answer, workScope(thread.sid, runtime), decisions?.invoke(answer), suggestions?.invoke(answer), screenshots) }
        val next = page.optInt("next_offset", -1)
        if (page.optBoolean("has_more") && next <= offset)
            throw GatewayError("The gateway did not return the next page. Refresh the chat and try again.")
        return rows to next.takeIf { page.optBoolean("has_more") }
    }

    private fun checkOwner(thread: ThreadRef) {
        if (thread.profile != profile) throw GatewayError("The selected Bot changed. Reopen the chat.")
    }

    internal val transfers = ChatTransfers(this, http)
    override suspend fun post(chat: ChatSnapshot, draft: Draft, files: List<FileContent>, model: ModelChoice): Receipt {
        val prepared = transfers.prepare(chat, draft, files.map { it.pick }, null) { file -> files.single { it.pick == file }.data }
        return submit(chat, draft, prepared, model)
    }

    suspend fun submit(chat: ChatSnapshot, draft: Draft, files: PreparedFiles, model: ModelChoice,
                       guidance: String? = null, comparison: ComparisonSend? = null,
                       liveVoice: RealtimeDelivery? = null): Receipt {
        checkOwner(chat.thread)
        if (chat.runtime != files.session || chat.runtime.isBlank() || chat.thread.fresh) throw GatewayError("Reopen this conversation.")
        val payload = submitParams(chat, draft, model, files.references, files.images, socket.authority, socket.hello, comparison)
        if (guidance != null) {
            if (!socket.authority || !chat.acceptsGuidance(draft.copy(uncertain = false), ReplyMode.AUTO) ||
                payload.has("api_text") || payload.has("surface") || payload.text("text") != draft.text.trim())
                throw GatewayError("Message settings changed. Reopen this chat before sending.")
            payload.put("api_text", guidance)
        }
        liveVoice?.bind(payload)
        val receipt = rpc("prompt.submit", payload)
        liveVoice?.received(receipt)
        val owner = receipt.child("ref").text("session_id")
        val bot = receipt.child("ref").text("profile_id")
        if (owner.isNotEmpty() && owner !in setOf(chat.runtime, chat.thread.sid) || bot.isNotEmpty() && bot != profile)
            throw GatewayError("The gateway returned a different chat.")
        val status = receipt.text("status")
        if (status == "terminal" && receipt.text("outcome") in PendingSend.nonDelivery ||
            status in listOf("rejected", "failed", "invalid", "error") || receipt.optBoolean("error"))
            throw GatewayError("The gateway didn’t confirm delivery. Check the conversation before sending again.")
        if (status.isEmpty() && !receipt.optBoolean("ok") && !receipt.has("admission_id"))
            throw GatewayError("Delivery is unconfirmed. Check the chat before trying again.")
        if (socket.authority && (status !in setOf("queued", "started", "unknown", "terminal") ||
            owner.isBlank() || receipt.text("admission_id").isBlank()))
            throw GatewayError("This chat didn’t return a full delivery receipt. Check the conversation before retrying.")
        if (status != "unknown") transfers.forget(chat.runtime, draft.input)
        return Receipt(status, receipt.text("admission_id"), receipt.optLong("execution_generation", -1),
            receipt.optLong("user_row_id").takeIf { it > 0 })
    }

    override suspend fun stop(chat: ChatSnapshot) {
        checkOwner(chat.thread)
        val params = obj("session_id" to chat.runtime)
        if (socket.authority) {
            if (chat.generation < 0) throw GatewayError("Refresh the current turn before stopping it.")
            params.put("execution_generation", chat.generation)
        }
        if (chat.holdSupported) params.put("hold_queue", true)
        val result = rpc("session.interrupt", params)
        if (chat.holdSupported && result.opt("hold_stored") == false)
            throw GatewayError("Queued messages are paused for now. They may send if Hermes restarts.")
    }

    override suspend fun answer(chat: ChatSnapshot, question: Question, value: String) =
        answer(chat, question, value, "")

    suspend fun answer(chat: ChatSnapshot, question: Question, value: String, reason: String) {
        checkOwner(chat.thread)
        if (question !in chat.questions || question.session != chat.runtime || question.readOnly || question.expired())
            throw GatewayError("This request has expired or changed.")
        if (question.approval && (value !in question.choices || value !in setOf("once", "deny")))
            throw GatewayError("Review the available actions again.")
        if (question.rpcId != null) {
            socket.respond(question.rpcId, sidecarAnswer(question, value, reason))
            return
        }
        // Canonical approval.respond only accepts the session, prompt, generation and choice.
        if (reason.isNotBlank()) throw GatewayError("This request does not accept a reason.")
        if (!socket.authority || question.sensitive) throw GatewayError("Respond on the gateway for this request.")
        val current = rpc("session.resume", obj("session_id" to chat.thread.sid, "omit_messages" to true))
        val body = verifiedAnswer(chat, question, value, current)
        val result = rpc(if (question.approval) "approval.respond" else "clarify.respond", body)
        if (result.text("status") != "resolved" || result.text("prompt_id") != question.id)
            throw GatewayError("The gateway didn’t confirm this answer. Review it again.")
    }

    suspend fun modelAvailability(): ModelAvailability {
        val response = request("/api/model/options")
        val catalog = ModelAvailability.parse(response, profile)
        rememberPrices(response)
        return catalog
    }

    override suspend fun models(): List<ModelChoice> {
        val catalog = modelAvailability()
        return catalog.choices.filter { catalog.options(it).available }
    }
}

internal fun snapshot(thread: ThreadRef, data: JSONObject, api: HqApi? = null): ChatSnapshot {
    val info = data.child("info")
    val runtime = data.text("session_id")
    val stored = data.text("stored_session_id", "resumed").ifBlank { info.text("stored_session_id").ifBlank { runtime } }
    val profile = info.text("profile_name", "profile").ifBlank { data.text("profile") }
    if (runtime.isBlank() || stored.isBlank() || (profile.isNotEmpty() && profile != thread.profile) ||
        (!thread.fresh && thread.sid != stored)) throw GatewayError("This chat changed. Reopen it from Sessions.")
    val generation = data.optLong("execution_generation", info.optLong("execution_generation", -1))
    val pictures = if (api != null && api.profile == thread.profile && api !is ClawGateway && !api.demo)
        com.hqbot.android.stepshots.StepImageParser(api, stored, runtime) else null
    val offers = api?.workScope(stored, runtime)
    val decisions = if (api == null || api.demo || api is ClawGateway || api.profile != thread.profile) null
        else ChatDecisions.read(com.hqbot.android.communications.CommunicationScope(
            api.accountId, thread.profile, stored, runtime, generation), data)
    val suggestions = if (decisions != null && api != null) ChatSuggestions.read(
        com.hqbot.android.suggestions.SuggestionScope.forChat(api, stored, runtime)
            .copy(profileId = decisions.profileId), generation, data) else null
    val hidden = thread.hidden || info.optBoolean("hidden") || data.optBoolean("hidden")
    val restricted = thread.explicitlyRestricted || restrictedChat(info) || restrictedChat(data)
    return ChatSnapshot(thread.copy(sid = stored, title = data.text("title").ifBlank { info.text("title").ifBlank { thread.title } },
        cwd = info.text("cwd").ifBlank { thread.cwd },
        archived = thread.archived || info.optBoolean("archived") || data.optBoolean("archived"),
        hidden = hidden, protected = thread.protected || managedChat(info) || managedChat(data),
        hiddenOnly = hidden && !restricted), runtime, Bubble.history(data, offers, decisions, suggestions, pictures),
        (data.rows("prompts").mapNotNull { Question.parse(it, runtime) } +
            data.rows("open_requests").mapNotNull { request ->
                val params = request.child("params")
                val method = request.text("method").removeSuffix(".request")
                if (request.isNull("id") || params.text("session_id").let { it.isNotBlank() && it != runtime }) null
                else Question.parse(params, runtime, method, request.get("id"))
            }).distinctBy { it.kind to it.id }, generation,
        data.optBoolean("running", info.optBoolean("running")), ModelChoice.parse(info),
        data.rows("pending").map { Queued.parse(it, generation) }.filter { it.status != "started" },
        revision = data.optLong("revision", -1), held = data.optBoolean("queue_held"), subscription = data.text("subscription_id"),
        activeAdmission = data.rows("pending").firstOrNull { it.text("status") == "started" && !it.optBoolean("steering") }?.text("admission_id").orEmpty(),
        replayEpoch = data.text("replay_epoch"), sequence = data.optLong("last_sequence"),
        holdSupported = data.opt("queue_held") is Boolean, work = offers?.let(::WorkReplies), decisions = decisions, suggestions = suggestions,
        screenshots = pictures, activity = if (api is HermesGateway) ChatActivitySource.read(data, generation) else null,
        liveInfo = LiveSessionInfo().incoming("session.info", info).incoming("message.complete", data),
        modelSession = info.text("desktop_protocol") == "hermes-gateway-v1" &&
            info.text("profile_name").let { it.isBlank() || it == thread.profile })
}

internal fun submitParams(chat: ChatSnapshot, draft: Draft, model: ModelChoice, references: List<String>,
                          images: JSONArray, authority: Boolean, hello: JSONObject, comparison: ComparisonSend? = null): JSONObject {
    val quote = draft.quote.takeIf(String::isNotEmpty)?.lineSequence()?.joinToString("\n") { "> $it" }
    val body = listOfNotNull(quote, draft.text.trim().ifEmpty { null }).joinToString("\n\n")
    val message = draft.withReferences(body, files = references)
        .ifEmpty { if (images.length() == 0) "" else IMAGE_QUESTION }
    if (comparison == null) ensureOrdinaryMessage(message)
    else {
        if (!authority || images.length() != 0 || references.isNotEmpty()) throw GatewayError(REVIEW_CARD_NOTICE)
        comparison.consume(chat, message, draft)
    }
    val params = obj("session_id" to chat.runtime, "text" to message)
    if (images.length() != 0) params.put("attachments", images)
    if (draft.voice) params.put("voice_turn", true)
    if (authority) {
        params.put("submission_id", "hq-" + draft.input)
        if (draft.seed.isNotEmpty()) params.put("api_text", ThreadSeed.authority(message, draft.seed))
        if (chat.running) params.put("queued", true)
        if (hello.optBoolean("reply_surface")) params.put("surface", if (draft.voice) "voice" else "desktop")
        if (model.model.isNotBlank()) params.put("model_override", model.json())
    }
    return params
}

/** The visible command, choice list, scope, identity and generation must still match the single
 * active server prompt. Never upgrade an allow-once to a broader permission. */
internal fun verifiedAnswer(chat: ChatSnapshot, asked: Question, value: String, current: JSONObject): JSONObject {
    val live = snapshot(chat.thread, current)
    val prompt = live.questions.singleOrNull { it.id == asked.id && it.kind == asked.kind }
    if (current.rows("prompts").count { it.text("prompt_id", "request_id") == asked.id } != 1 ||
        asked !in chat.questions || asked.expired() || asked.readOnly ||
        live.runtime != chat.runtime || asked.session != live.runtime ||
        asked.generation < 0 || asked.generation != live.generation || asked.generation != chat.generation ||
        prompt == null || prompt.expired() || prompt.readOnly || prompt.rpcId != null || prompt.context != asked.context || prompt.generation != asked.generation ||
        prompt.title != asked.title || prompt.explanation != asked.explanation ||
        (asked.approval && (current.text("subscription_id").isEmpty() || value !in asked.choices ||
            value !in listOf("once", "deny")))) throw GatewayError("The request changed. Review it again.")
    return obj("session_id" to live.runtime, "prompt_id" to asked.id, "execution_generation" to asked.generation,
        (if (asked.approval) "choice" else "answer") to value)
}

internal fun sidecarAnswer(question: Question, value: String, reason: String = ""): JSONObject {
    val why = denialReason(reason)
    if (why.isNotEmpty() && (!question.approval || question.accessTarget == null || value != "deny"))
        throw GatewayError("This request does not accept a reason.")
    if (question.readOnly || question.expired() || question.rpcId == null) throw GatewayError("This request expired.")
    if (question.approval) {
        if (value !in question.choices || value !in setOf("once", "deny")) throw GatewayError("Review the request.")
        return obj("choice" to value).apply { if (why.isNotEmpty()) put("reason", why) }
    }
    if (question.sensitive) return obj("value" to value)
    if (question.fields.isEmpty()) return obj("answer" to value)
    if (value.isEmpty()) return JSONObject()
    val answers = parseObject(value)
    if (answers.keys().asSequence().toSet() != question.fields.map { it.key }.toSet() ||
        question.fields.any { answers.opt(it.key) !is String || (it.locked != null && answers.opt(it.key) != it.locked) })
        throw GatewayError("Review the changed questions before submitting.")
    return obj("outcome" to "submitted", "answers" to answers)
}
