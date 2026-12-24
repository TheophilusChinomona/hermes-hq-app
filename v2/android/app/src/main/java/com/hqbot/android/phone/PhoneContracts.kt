package com.hqbot.android.phone

import com.hqbot.android.calls.CallOwner
import com.hqbot.android.calls.PhoneCall
import com.hqbot.android.calls.PhonePlan
import com.hqbot.android.calls.PhoneResult
import com.hqbot.android.calls.containsPrivateText
import java.math.BigDecimal
import java.net.URI
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.Currency
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import org.json.JSONArray
import org.json.JSONObject

/**
 * One private, device-only record per HQ account. The host must encrypt it at rest, exclude
 * it from backups and replace it atomically before returning. Null means absent / erase.
 * Throw on locked, corrupt or failed storage. Never return an empty record on a read error.
 * Do not send the record to Hermes or use the account ID as a file name.
 */
internal interface PhoneVault {
    suspend fun read(accountId: String): String?
    suspend fun write(accountId: String, value: String?)
}

/**
 * Supplied by the account model, sampled again after suspensions. Use a stable profile
 * identity when profile labels can be reused, and increment generation on navigation,
 * sign-out, session replacement or a change in the right to act. A blank session is OK
 * only for settings. Foreground must include device unlock and window visibility.
 */
internal data class PhoneAccess(
    val owner: CallOwner,
    val writable: Boolean,
    val foreground: Boolean,
    val profileKey: String = owner.profile,
    val generation: Long = 0
)

internal enum class PhoneAction {
    Connect, ReplaceKey, ApplySetup, Dial, Disconnect, DeleteHistory, ResolveDial
}

/** A request for a trusted all-in price for exactly one review. Never infer rates from balance. */
internal data class PhoneCharge(
    val action: PhoneAction,
    val owner: CallOwner,
    val from: String,
    val to: String?,
    val connection: String?,
    val assistant: String?,
    val recording: Boolean,
    val changes: List<String>,
    val revision: String,
    val ringSeconds: Int = 0,
    val limitSeconds: Int = 0,
    val premiumDetection: Boolean = false
) {
    override fun toString() = "PhoneCharge($action)"
}

/** A firm price, including applicable extras, for the supplied revision. No estimate or stale quote. */
internal data class PhoneCost(
    val revision: String,
    val amount: BigDecimal,
    val currency: String,
    val validUntil: Long
) {
    fun check(target: PhoneCharge, now: Long) {
        phoneRequire(revision == target.revision && validUntil > now &&
            amount.signum() >= 0 && amount.scale() in 0..8 && amount.precision() <= 18 &&
            currency.matches(Regex("[A-Z]{3}")) && runCatching { Currency.getInstance(currency) }.isSuccess,
            "The price changed or expired. Review the current cost first.")
    }

    val label get() = "$currency ${amount.toPlainString()}"
}

/** Ask for a fresh, local device approval. Never cache success or call a chat approval RPC. */
internal data class PhoneApproval(
    val action: PhoneAction,
    val owner: CallOwner,
    val title: String,
    val details: List<String>,
    val cost: PhoneCost? = null
) {
    override fun toString() = "PhoneApproval($action)"
}

/** Host may render these routes from settings, chat actions, or an in-chat card. */
internal sealed interface PhoneEntry {
    data object Home : PhoneEntry
    data object Setup : PhoneEntry
    data object History : PhoneEntry
    data class NewCall(val origin: CallOwner, val proposal: PhoneProposal? = null) : PhoneEntry
    data class Detail(val id: String) : PhoneEntry
}

/** These are untrusted words from a final, visible chat reply. There is no automatic dialing path. */
internal data class PhoneProposal(
    val plan: PhonePlan,
    val greeting: String = "",
    val callingOwner: Boolean = false
) {
    override fun toString() = "PhoneProposal"
}

/** Draft insertion is local and idempotent by callId. Returning false means no text was inserted. */
internal data class PhoneDraft(val owner: CallOwner, val callId: String, val text: String) {
    override fun toString() = "PhoneDraft"
}

internal enum class DraftStatus { Pending, Unconfirmed, Added }

internal fun PhoneResult.draftText(includeTranscript: Boolean): String =
    if (includeTranscript && transcript.isNotBlank()) summary + "\nCall transcript (quoted conversation)\n" + transcript
    else summary

internal data class PhoneHistoryItem(
    val call: PhoneCall,
    val proposal: PhoneProposal,
    val from: String,
    val assistant: String,
    val recording: Boolean,
    val opening: String,
    val cost: String,
    val duration: Int?,
    val detail: String,
    val summary: String,
    val status: DraftStatus,
    val settling: Boolean,
    val guidanceUnconfirmed: Boolean
) {
    override fun toString() = "PhoneHistoryItem"
}

internal const val RING_SECONDS = 45
internal const val CALL_SECONDS = 1800
internal const val MAX_CALLS = 50
internal const val MAX_LINES = 300
internal const val MAX_TRANSCRIPT_CHARS = 96_000
internal const val PORTAL = "https://portal.samplehost.invalid/"
internal const val CHANGED = "Phone details changed. Refresh and review them again."
internal const val EXPIRED = "This review expired or changed. Review the details again."
internal const val ORIGINAL_CHAT = "Open the original chat for this call."
internal const val UNKNOWN_DIAL = "samplehost didn’t confirm the call. Check the portal before placing another call."
internal const val STORAGE_ERROR = "Can’t read private phone storage. Unlock this device and try again."
internal const val SAVE_ERROR = "Couldn’t save phone details. Check storage and save again before continuing."

internal open class PhoneProblem(val notice: String) : Exception(notice)
internal class PhoneRefused(val status: Int, val ended: Boolean = false) : PhoneProblem(when (status) {
    401 -> "samplehost didn’t accept the key. Check the key in the portal."
    403 -> "This key can’t access the selected phone resources. Check its permissions."
    402 -> "Check available credit in the samplehost portal."
    404 -> "samplehost couldn’t find this item. Check the account again."
    429 -> "The phone service is busy. Wait before checking again."
    else -> "samplehost declined this request. Check your account, destination and voice settings."
})

internal fun phoneRequire(condition: Boolean, message: String = CHANGED) {
    if (!condition) throw PhoneProblem(message)
}

internal suspend inline fun <T> phoneReadOrNull(block: () -> T): T? = try {
    block()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    currentCoroutineContext().ensureActive()
    null
}

internal fun phoneId() = UUID.randomUUID().toString()
private val resourcePattern = Regex("""[A-Za-z0-9_][A-Za-z0-9_.:+=$-]{0,511}""")
internal fun phoneResource(raw: String): String {
    phoneRequire(raw.matches(resourcePattern), "The phone service returned an invalid identifier.")
    return raw
}

internal fun phoneHash(value: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
    val digits = "0123456789abcdef"
    return buildString(64) {
        for (byte in bytes) {
            val n = byte.toInt() and 255
            append(digits[n ushr 4])
            append(digits[n and 15])
        }
    }
}

internal fun jsonOf(vararg entries: Pair<String, Any?>): JSONObject =
    JSONObject().apply { entries.forEach { (name, value) -> if (value != null) put(name, value) } }

internal fun JSONObject.word(key: String): String = opt(key) as? String ?: ""
internal fun JSONArray.objects(): List<JSONObject> = List(length()) {
    optJSONObject(it) ?: throw PhoneProblem("The phone service returned an incomplete list.")
}
internal fun JSONArray.words(): List<String> = List(length()) {
    opt(it) as? String ?: throw PhoneProblem("The phone service returned an incomplete list.")
}

// Object key order can differ across responses. Arrays and scalar types are significant.
internal fun phoneRevision(vararg fields: Any?): String {
    fun canonical(value: Any?): String = when (value) {
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") {
            JSONObject.quote(it) + ":" + canonical(value.opt(it))
        }
        is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.opt(it)) }
        is String -> JSONObject.quote(value)
        null, JSONObject.NULL -> "null"
        is Number, is Boolean -> value.toString()
        else -> error("Unexpected revision field")
    }
    return phoneHash(canonical(JSONArray(fields.asList())))
}

private val controls = Regex("""[\p{Cc}\p{Cf}\u2028\u2029\ufffd]""")
private val secretLike = Regex("""(?i)\b(?:key|token|pin|secret|password|access[_ -]?code)\s*[:=]\s*\S""")
internal fun cleanPhoneWords(input: String, max: Int, multiline: Boolean = false): Boolean {
    val checked = if (multiline) input.replace('\n', ' ') else input
    return input.length <= max && !controls.containsMatchIn(checked) &&
        !containsPrivateText(input) && !secretLike.containsMatchIn(input)
}

internal fun displayWords(raw: String, max: Int = 240): String {
    val text = raw.trim()
    if (!cleanPhoneWords(text, 16_384, multiline = true)) return "[private text hidden]"
    return text.take(max).trimEnd { it.isHighSurrogate() }
}

private val international = Regex("""\+[1-9][0-9]{6,14}""")
private val localNumber = Regex("""1?[2-9][0-9]{9}""")
internal fun phoneDestination(typed: String, from: String = ""): String? {
    if (typed.length !in 1..64 || typed.any { it !in "0123456789+ ().-" }) return null
    val digits = typed.filter { it !in " ().-" }
    return when {
        international.matches(digits) -> digits
        from.matches(Regex("""\+1[0-9]{10}""")) && localNumber.matches(digits) -> "+1" + digits.takeLast(10)
        else -> null
    }
}

internal fun PhoneProposal.validated(from: String, demo: Boolean): PhoneProposal {
    val destination = phoneDestination(plan.to, from)
    phoneRequire(destination != null && destination != from, "Enter a different phone number with its country code.")
    if (demo) phoneRequire(destination == DEMO_TO, "The demo can only call the fictional studio.")
    phoneRequire(cleanPhoneWords(plan.name, 120) && cleanPhoneWords(plan.purpose, 2000, true) &&
        plan.purpose.isNotBlank() && cleanPhoneWords(greeting, 360, true),
        "Check the name, purpose and opening line. Keep keys and private information out of the call.")
    return copy(plan = plan.copy(to = checkNotNull(destination), name = plan.name.trim(),
        purpose = plan.purpose.trim()), greeting = greeting.trim())
}

/** Call only for an in-chat tap on an assistant link. Never handle a system Intent with this parser. */
internal fun phoneProposalLink(link: String, from: String = ""): PhoneProposal? {
    if (link.length !in 1..8192) return null
    return runCatching {
        val uri = URI(link)
        if (uri.scheme.orEmpty().lowercase() !in setOf("hermes", "hermes-hq", "hermeshq", "hq-bot") ||
            !uri.rawAuthority.equals("phone-call", true) || uri.rawPath !in setOf("", "/") ||
            uri.rawFragment != null) return null
        val values = mutableMapOf<String, String>()
        fun decoded(raw: String) = URLDecoder.decode(raw, "UTF-8")
        for (pair in (uri.rawQuery ?: return null).split('&')) {
            val field = decoded(pair.substringBefore('=')).lowercase().let { if (it == "calling_owner") "self" else it }
            if (field !in setOf("to", "name", "goal", "greeting", "voicemail", "self")) continue
            val raw = pair.substringAfter('=', "")
            val value = decoded(if (field == "to" && raw.startsWith('+')) "%2B" + raw.drop(1) else raw)
            if (values.put(field, value) != null) return null
        }
        val plan = PhonePlan(values["to"] ?: return null, values["name"].orEmpty(), values["goal"] ?: return null,
            values["voicemail"].equals("leave", true))
        PhoneProposal(plan, values["greeting"].orEmpty(), values["self"].orEmpty().lowercase() in setOf("1", "true", "yes"))
            .validated(from, demo = false)
    }.getOrNull()
}

/** Never expose a webhook path, token or query in the setup review or chat. */
internal class PhoneHook private constructor(val url: String, val host: String) {
    val label get() = "$host · ${phoneHash(url).take(12)}"
    override fun toString() = "PhoneHook($host)"
    override fun equals(other: Any?) = other is PhoneHook && url == other.url
    override fun hashCode() = url.hashCode()

    companion object {
        fun parse(raw: String): PhoneHook {
            val message = "Use a public HTTPS webhook you control, without sign-in details or a fragment."
            phoneRequire(raw.length in 1..2048 && raw.none { it.isWhitespace() || it.isISOControl() || it in "\\#" }, message)
            val uri = runCatching { URI(raw) }.getOrNull() ?: throw PhoneProblem(message)
            val url = raw.toHttpUrlOrNull() ?: throw PhoneProblem(message)
            val host = url.host
            phoneRequire(url.isHttps && url.port == 443 && uri.rawUserInfo == null && uri.host.equals(host, true) &&
                host.contains('.') && host.length <= 253 &&
                host.split('.').all { it.matches(Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) } &&
                host.substringAfterLast('.').matches(Regex("[a-z]{2,63}")) &&
                host.substringAfterLast('.') !in setOf("localhost", "local", "lan", "internal", "home", "invalid", "test"),
                message)
            return PhoneHook(url.toString(), host)
        }
    }
}
