package com.hqbot.android.calls

import com.hqbot.android.phone.sharedPhoneResult
import java.net.URI
import java.net.URLDecoder
import java.util.UUID
import org.json.JSONObject

internal data class PhonePlan(val to: String, val name: String, val purpose: String, val voicemail: Boolean)
internal data class PhoneResult(val summary: String, val transcript: String, val time: Long? = null)
internal data class PhonePage(val calls: List<PhoneResult>, val next: String?)
private val dialLink = Regex("""(?i)(?:hermes|hermes-hq|hermeshq|hq-bot)://phone-call\?""")
private val number = Regex("""\+[1-9][0-9]{6,14}""")
private const val RESULT = "Phone call result · "
private const val TRANSCRIPT = "\nCall transcript (quoted conversation)\n"

internal fun hasCallProposal(text: String): Boolean = dialLink.containsMatchIn(text)

internal fun proposalFrom(text: String): PhonePlan? {
    if (text.length > 100_000) return null
    val start = dialLink.find(text)?.range?.first ?: return null
    if (dialLink.find(text, start + 1) != null) return null
    val link = text.substring(start).takeWhile { !it.isWhitespace() && it !in ")<>\"'" }
    if (link.length > 4096) return null
    return runCatching {
        val uri = URI(link)
        if (!uri.rawAuthority.equals("phone-call", true) || uri.rawPath.isNotEmpty() ||
            uri.rawFragment != null) return null
        val fields = mutableMapOf<String, String>()
        for (pair in uri.rawQuery.split('&')) {
            val key = URLDecoder.decode(pair.substringBefore('='), "UTF-8")
            val value = pair.substringAfter('=', "")
            val raw = if (key == "to" && value.startsWith('+')) "%2B" + value.drop(1) else value
            if (fields.put(key, URLDecoder.decode(raw, "UTF-8")) != null) return null
        }
        val rawNumber = fields["to"].orEmpty()
        if (rawNumber.length > 64) return null
        val to = rawNumber.replace(Regex("""[ ().-]"""), "")
        val purpose = fields["goal"].orEmpty().trim()
        val name = fields["name"].orEmpty().trim()
        if (!number.matches(to) || purpose.isBlank() || purpose.length > 500 || name.length > 120 ||
            name.any { it.isISOControl() } || purpose.any { it.isISOControl() && it != '\n' } ||
            '\uFFFD' in (name + purpose) ||
            containsPrivateText(name) || containsPrivateText(purpose)) return null
        PhonePlan(to, name, purpose, fields["voicemail"] == "leave")
    }.getOrNull()
}

internal fun phoneResult(text: String, time: Long? = null): PhoneResult? {
    if (!text.startsWith(RESULT) || text.length > 20_000 || containsPrivateText(text)) return null
    val summary = text.substringBefore(TRANSCRIPT).trim()
    val rows = summary.lines()
    if (rows.size < 3 || !number.matches(rows[0].substringAfterLast(" · ")) ||
        !rows[1].startsWith("Purpose · ") || !rows[2].startsWith("Outcome · ")) return null
    return PhoneResult(summary, text.substringAfter(TRANSCRIPT, "").trim(), time)
}

// Unlike session.resume, session.transcript does not attach another viewer or interfere
// with the parent's chat subscription. Accept only completed public receipt rows.
internal fun phonePage(owner: CallOwner, result: JSONObject, cursor: String?): PhonePage {
    fun JSONObject.elsewhere() = (!isNull("profile") && opt("profile") != owner.profile) ||
        (!isNull("profile_id") && opt("profile_id") != owner.profile) ||
        (!isNull("session_id") && opt("session_id") != owner.session)
    val error = CallProblem("Call results are unavailable for this chat.")
    if (!result.successful() || result.opt("session_id") != owner.session ||
        result.opt("available") == false || !result.isNull("subagent_id") ||
        !result.isNull("child_session_id") || result.elsewhere() ||
        (cursor != null && result.opt("reset") == true)) throw error
    val rows = result.optJSONArray("rows") ?: throw error
    val calls = buildList {
        for (i in rows.length() - 1 downTo 0) {
            val row = rows.optJSONObject(i) ?: continue
            if (row.elsewhere() || row.opt("row_kind") != "message" || row.opt("role") !in setOf("user", "assistant") ||
                row.opt("truncated") == true || row.opt("pending") == true || row.opt("model_only") == true ||
                row.opt("partial") == true || row.opt("streaming") == true || row.opt("final") == false ||
                !row.isNull("tool_call_id") ||
                row.opt("modelOnly") == true || row.opt("protected_turn") == true ||
                row.optString("channel") in setOf("analysis", "commentary") ||
                row.optString("phase") in setOf("analysis", "commentary") ||
                (!row.isNull("display_kind") && row.optString("display_kind") !in
                    setOf("", "normal", "message", "assistant", "reply", "text", "user"))) continue
            val meta = row.opt("display_metadata")
            if (meta != null && meta != JSONObject.NULL && (meta !is JSONObject ||
                meta.opt("model_only") == true || meta.opt("modelOnly") == true || meta.opt("protected_turn") == true)) continue
            val text = if (row.has("display_content")) row.opt("display_content")
                else row.opt("text") as? String ?: row.opt("content")
            val stamp = (row.opt("timestamp") as? Number)?.toLong()?.takeIf { it > 0 }
                ?.let { if (it < 10_000_000_000L) it * 1000 else it }
            sharedPhoneResult(text as? String ?: continue, stamp)?.let(::add)
        }
    }
    val next = (result.opt("next_cursor") as? String)?.takeIf { it.isNotBlank() && it.length <= 8192 && it != cursor }
    return PhonePage(calls.distinct(), next)
}

internal data class OwnerQuestion(val id: String, val question: String, val choices: List<String>)
internal data class PhoneReview(val token: String, val expires: Long, val plan: PhonePlan, val details: List<String>)
internal data class PhoneCall(
    val owner: CallOwner, val id: String, val plan: PhonePlan, val state: String, val created: Long,
    val lines: List<String> = emptyList(), val question: OwnerQuestion? = null,
    val unconfirmed: Boolean = false, val result: PhoneResult? = null
) {
    val active get() = state in setOf("dialing", "ringing", "talking", "ending", "uncertain")
    val canGuide get() = state == "talking" && !unconfirmed
    val canHangUp get() = state in setOf("ringing", "talking", "ending")
    val label get() = when {
        unconfirmed || state == "uncertain" -> "Check call status with the provider"
        state == "talking" -> "In progress"
        state == "missed" -> "No answer"
        state in setOf("ringing", "dialing", "ending", "finished", "failed", "busy", "declined", "voicemail", "canceled") ->
            state.replaceFirstChar { it.uppercase() }
        else -> "Status unavailable"
    }
}

/**
 * Optional private provider bridge, mirroring Electron's phone IPC. It is NOT a Hermes
 * RPC. An Android client without a provider must expose review only. Implementations own
 * authentication, single-use review tickets, durable dial receipts and provider identity.
 * A review must bind the exact origin, assistant, destination, purpose, voicemail, cost and
 * recording policy. Report these in details. Refuse any changed or recording-enabled setup.
 * Always recheck the owner, the active call and pending question at the provider boundary.
 */
internal interface CallPhoneTransport {
    suspend fun history(owner: CallOwner): List<PhoneCall>
    suspend fun review(owner: CallOwner, plan: PhonePlan): PhoneReview
    suspend fun cancel(owner: CallOwner, token: String)
    suspend fun dial(owner: CallOwner, token: String): PhoneCall
    suspend fun checkCall(owner: CallOwner, id: String): PhoneCall
    suspend fun intervene(owner: CallOwner, id: String, text: String, questionId: String?): PhoneCall
    suspend fun hangUp(owner: CallOwner, id: String): PhoneCall
}

// The same fictional Studio and question as tests/support/samplehost.ts. No provider client,
// network, account key, recording or chat callback participates in the demo.
internal val studioPlan = PhonePlan("+12125550142", "Studio", "Ask about appointments.", true)

internal class StudioPhone(private val now: () -> Long = System::currentTimeMillis) : CallPhoneTransport {
    private val history = mutableMapOf<CallOwner, List<PhoneCall>>()
    private var ticket: Pair<CallOwner, PhoneReview>? = null
    private fun requireDemo(owner: CallOwner) = require(owner.demo && owner.valid)

    override suspend fun history(owner: CallOwner): List<PhoneCall> {
        requireDemo(owner)
        return history[owner].orEmpty()
    }

    override suspend fun review(owner: CallOwner, plan: PhonePlan): PhoneReview {
        requireDemo(owner)
        require(plan == studioPlan && history(owner).none { it.active })
        return PhoneReview(UUID.randomUUID().toString(), now() + 120_000, plan,
            listOf("Studio Assistant · +12125550100", "Recording off", "Fictional call. No one will be contacted."))
            .also { ticket = owner to it }
    }

    override suspend fun cancel(owner: CallOwner, token: String) {
        if (ticket?.first == owner && ticket?.second?.token == token) ticket = null
    }

    override suspend fun dial(owner: CallOwner, token: String): PhoneCall {
        val review = requireNotNull(ticket).takeIf { it.first == owner && it.second.token == token }?.second
        ticket = null
        require(review != null && now() < review.expires && history(owner).none { it.active })
        val call = PhoneCall(owner, UUID.randomUUID().toString(), review.plan, "talking", now(),
            listOf("Assistant — Hello, I am an AI assistant.", "Recipient — Good afternoon."),
            OwnerQuestion("studio-day", "Which day works?", listOf("Monday", "Tuesday")))
        history[owner] = (listOf(call) + history(owner)).take(50)
        return call
    }

    override suspend fun checkCall(owner: CallOwner, id: String) =
        history(owner).first { it.id == id && it.owner == owner }

    private fun update(call: PhoneCall): PhoneCall {
        history[call.owner] = history.getValue(call.owner).map { if (it.id == call.id) call else it }
        return call
    }

    override suspend fun intervene(owner: CallOwner, id: String, text: String, questionId: String?): PhoneCall {
        val call = checkCall(owner, id)
        require(call.canGuide && call.question?.id == questionId && validGuidance(text))
        val lines = call.lines + ("You — " + text.trim())
        val answer = if (questionId != null && text.trim() in call.question!!.choices)
            listOf("Recipient — The shop has a ${text.trim()} opening.") else emptyList()
        return update(call.copy(question = null, lines = (lines + answer).takeLast(300)))
    }

    override suspend fun hangUp(owner: CallOwner, id: String): PhoneCall {
        val call = checkCall(owner, id)
        require(call.canHangUp)
        val outcome = call.lines.firstOrNull { it.startsWith("Recipient — The shop has") }?.substringAfter(" — ")
            ?: "You ended the call."
        val summary = "$RESULT${call.plan.name} · ${call.plan.to}\nPurpose · ${call.plan.purpose}\nOutcome · Finished\n$outcome"
        return update(call.copy(state = "finished", question = null,
            result = PhoneResult(summary, call.lines.joinToString("\n"), call.created)))
    }
}

internal fun validGuidance(text: String) = text.isNotBlank() && text.length <= 600 &&
    text.none { it.isISOControl() } && !containsPrivateText(text)
