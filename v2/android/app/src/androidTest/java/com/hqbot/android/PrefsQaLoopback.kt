package com.hqbot.android

import okhttp3.HttpUrl
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.ArrayDeque

internal enum class PrefsQaCase(val documents: Boolean = false) {
    FLAGS, ORDER, OFFLINE, RACE, PROMPTS, FAVORITES, ACCOUNTS,
    DEVICE(true), COPY(true), CANCEL(true), STALE, RECEIPT,
}

internal const val PREFS_QA_DRAFT = "Keep the blueprints in this draft"
internal const val PREFS_QA_IVY_DRAFT = "Leave the framing notes here"
internal const val PREFS_QA_PRIVATE = "fictional-ink-only"
internal const val PREFS_QA_PROMPTS = "hq.prompts.library"

// Independent of the client's reconciliation and comparison functions. Never print a
// configuration, document body or credential-shaped value in a failure message.
internal fun prefsQaEqual(actual: Any?, expected: Any?): Boolean = when (expected) {
    is JSONObject -> actual is JSONObject && actual.length() == expected.length() &&
        expected.keys().asSequence().all { actual.has(it) && prefsQaEqual(actual.opt(it), expected.get(it)) }
    is JSONArray -> actual is JSONArray && actual.length() == expected.length() &&
        (0 until expected.length()).all { prefsQaEqual(actual.get(it), expected.get(it)) }
    is Number -> actual is Number && actual.toDouble() == expected.toDouble()
    else -> actual === expected || actual != null && actual == expected
}

internal data class PrefsQaAttempt(val category: String, val expected: Long, val accepted: Boolean)

/**
 * Per-method peer behind GatewayDeviceTest's authenticated loopback. Leave initial
 * discovery, login, tickets, session flags and the Maple transcript with that fixture.
 * An edit queued with race() lands after Android's read and before its conditional write.
 */
internal class PrefsQaLoopback(
    private val port: Int,
    private val maple: JSONObject,
) {
    private val prefix = "hermes-hq-sync."
    private val metadata = JSONObject()
    private val revisions = JSONObject()
    private val races = mutableMapOf<String, ArrayDeque<Any>>()
    private val attempts = mutableListOf<PrefsQaAttempt>()
    private val permitted = mutableSetOf<String>()
    private var lastAttemptRead = -1
    private var latestAt = 1_761_000_000_000L
    @Volatile private var failure: String? = null
    @Volatile var reads = 0
        private set
    val profile = PrefsQaProfile()

    fun requireOrigin(url: HttpUrl, secondary: Int?) {
        if (!url.isHttps || url.host != "127.0.0.1" || url.port != port && url.port != secondary) {
            failure = "Preferences test attempted to leave its loopback gateways"
            error("Unexpected preferences test destination")
        }
    }

    @Synchronized fun permit(category: String) { check(permitted.add(category)) }
    @Synchronized fun disable(category: String) { check(permitted.remove(category)) }
    @Synchronized fun writes() = attempts.toList()
    @Synchronized fun envelope(category: String) = metadata.getJSONObject(prefix + category).copyObject()
    @Synchronized fun data(category: String): JSONObject = envelope(category).getJSONObject("data")

    @Synchronized fun peer(category: String, data: Any) {
        val key = prefix + category
        val revision = revisions.optLong(key, 6L) + 1
        latestAt = maxOf(latestAt, metadata.child(key).optLong("at")) + 100
        revisions.put(key, revision)
        metadata.put(key, obj("v" to 1, "at" to latestAt, "by" to "Fictional studio tablet",
            "data" to data).copyObject())
    }

    @Synchronized fun race(category: String, vararg changes: Any) {
        check(changes.isNotEmpty() && category !in races)
        races[category] = ArrayDeque(changes.toList())
    }

    fun checkRequests() {
        failure?.let { throw AssertionError(it) }
    }

    @Synchronized fun settled() {
        checkRequests()
        check(races.isEmpty()) { "A planned peer edit was never reached" }
        profile.settled()
    }

    @Synchronized fun rpc(method: String, input: JSONObject): JSONObject? = try {
        when {
            method == "profiles.list" && input.opt("include_sessions") == false -> {
                reads++
                val primary = maple.copyObject().put("ui_meta", metadata.copyObject())
                    .put("ui_meta_revisions", revisions.copyObject())
                // A second row prevents a first-row shortcut from silently working.
                val other = obj("name" to "ivy", "display_name" to "Ivy",
                    "ui_meta_revisions" to JSONObject(), "ui_meta" to JSONObject())
                obj("profiles" to JSONArray().put(other).put(primary))
            }
            method == "profiles.configure" -> configure(input)
            method == "session.resume" && input.text("session_id") == "side" ->
                obj("session_id" to "ivy-active", "stored_session_id" to "side", "profile" to "ivy",
                    "execution_generation" to 3, "revision" to 17,
                    "messages" to JSONArray().put(obj("row_id" to 8, "role" to "user",
                        "content" to "Saved Ivy sketch")))
            else -> null
        }
    } catch (_: Exception) {
        failure = "Unexpected preferences RPC or missing revision check in $method"
        obj("ok" to false)
    }

    private fun configure(body: JSONObject): JSONObject {
        require(body.length() == 3 && body.getString("name") == "default")
        val changes = body.getJSONObject("ui_meta")
        val key = changes.keys().asSequence().single()
        val category = key.removePrefix(prefix)
        require(key.startsWith(prefix) && category in permitted)
        val expected = body.getJSONObject("ui_meta_expected_revisions")
        require(expected.length() == 1 && expected.get(key) is Number)
        val seen = revisions.optLong(key, 0L)
        require(expected.getDouble(key) == seen.toDouble() && reads > 0 && reads > lastAttemptRead)
        lastAttemptRead = reads
        val outgoing = changes.getJSONObject(key)
        require(outgoing.length() == 4 && outgoing.getInt("v") == 1 && outgoing.getString("by") == "HQ Bot on Android")
        require(outgoing.getLong("at") > metadata.child(key).optLong("at"))
        val wire = outgoing.toString()
        require(wire.toByteArray().size <= 60_000)
        require(listOf(PREFS_QA_DRAFT, PREFS_QA_IVY_DRAFT, PREFS_QA_PRIVATE, "Saved studio note",
            "Saved Ivy sketch", "fixture-only", "fictional-example", "personalTools", "syncBase", "reduceMotion", "devicePerson",
            "notifications", "offlineFlags", "chatPins", "approvalActions").none { it in wire })
        races[category]?.let { pending ->
            peer(category, pending.removeFirst())
            if (pending.isEmpty()) races.remove(category)
        }
        val accepted = revisions.optLong(key, 0L) == seen
        attempts += PrefsQaAttempt(category, seen, accepted)
        if (!accepted) return obj("applied" to obj("ui_meta_conflicts" to obj(key to true)))
        revisions.put(key, seen + 1)
        metadata.put(key, outgoing.copyObject())
        return obj("name" to "default", "ok" to true, "applied" to obj("ui_meta" to true,
            "ui_meta_revisions" to obj(key to seen + 1)))
    }

    @Synchronized fun http(request: RecordedRequest, path: String): MockResponse? {
        if (path != "/api/config" && path != "/api/config/defaults") return null
        return try {
            profile.respond(request, path)
        } catch (_: Exception) {
            failure = "Unexpected profile, backup request sequence or settings patch"
            MockResponse().setResponseCode(409)
        }
    }
}
