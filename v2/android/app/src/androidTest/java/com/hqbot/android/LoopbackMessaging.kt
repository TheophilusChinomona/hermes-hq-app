package com.hqbot.android

import com.hqbot.android.services.CHANNELS
import com.hqbot.android.services.PAIRING
import com.hqbot.android.services.TELEGRAM
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger

/** Only available behind the test dashboard's authenticated, profile-scoped route. */
internal class LoopbackMessaging {
    val starts = AtomicInteger()
    val releases = AtomicInteger()
    val jobs = CopyOnWriteArrayList<JSONObject>()
    val access = CopyOnWriteArrayList<String>()
    val errors = CopyOnWriteArrayList<String>()
    @Volatile var owner = ""
    @Volatile var state = "waiting"
    @Volatile var paired = "pending"
    @Volatile var requestId = "paper-invite"
    @Volatile var returnedBot = "StudioPaperBot"
    @Volatile var editFields = false
    val replacements = AtomicInteger()
    val probes = AtomicInteger()
    private val configured get() = jobs.isNotEmpty() || (editFields && replacements.get() > 0)

    private fun telegramFields(): JSONArray = JSONArray().apply {
        if (editFields) put(obj("key" to "TELEGRAM_BOT_TOKEN", "prompt" to "Telegram login",
            "required" to true, "is_password" to true, "is_set" to configured))
    }

    fun handle(request: RecordedRequest, route: String): MockResponse {
        fun json(body: JSONObject) = MockResponse().setHeader("Content-Type", "application/json").setBody(body.toString())
        fun invalid(): MockResponse {
            errors.add(request.method + " " + route)
            return MockResponse().setResponseCode(400)
        }
        if (request.requestUrl?.queryParameter("profile") != "default") return invalid()
        val path = "$TELEGRAM/studio-" + starts.get()
        return when {
            route == CHANNELS && request.method == "GET" -> json(obj(
                "signature" to if (editFields) "paper-" + replacements.get() else if (configured) "two" else "one",
                "platforms" to JSONArray().put(obj("id" to "telegram", "name" to "Telegram",
                    "enabled" to configured, "configured" to configured, "gateway_running" to true,
                    "env_vars" to telegramFields(), "state" to "connected"))))
            editFields && route == "$CHANNELS/telegram" && request.method == "PUT" -> {
                val body = JSONObject(request.body.readUtf8())
                val index = replacements.get() + 1
                val env = body.optJSONObject("env") ?: return invalid()
                if (body.text("profile") != "default" || body.has("enabled") || env.length() != 1 ||
                    body.getJSONArray("clear_env").length() != 0 || index > 3 ||
                    env.text("TELEGRAM_BOT_TOKEN") != "paper-stamp-$index") return invalid()
                replacements.incrementAndGet()
                json(obj("ok" to true, "platform" to "telegram", "hot_served" to (index == 2),
                    "live" to obj("applied" to (index != 2), "state" to if (index == 2) "pending_restart" else "connected")))
            }
            editFields && route == "$CHANNELS/telegram/test" && request.method == "POST" -> {
                if (!configured || JSONObject(request.body.readUtf8()).length() != 0) return invalid()
                probes.incrementAndGet()
                val active = replacements.get() > 1
                json(obj("ok" to active, "state" to if (active) "connected" else "fatal",
                    "message" to if (active) "connected" else "expired paper-stamp-1"))
            }
            route == "$TELEGRAM/start" && request.method == "POST" -> {
                val step = starts.incrementAndGet()
                state = "waiting"
                json(obj("pairing_id" to "studio-$step", "deep_link" to "https://t.me/BotFather?start=sample$step",
                    "expires_at" to (System.currentTimeMillis() + 60000L), "suggested_username" to "PaperWorkshopBot"))
            }
            route == path && request.method == "GET" -> if (state == "gone") MockResponse().setResponseCode(410)
                else json(obj("status" to state, "bot_username" to "StudioPaperBot", "owner_user_id" to owner))
            route == path && request.method == "DELETE" -> {
                releases.incrementAndGet()
                state = "cancelled"
                json(obj("ok" to true))
            }
            route == "$path/apply" && request.method == "POST" -> {
                val draft = JSONObject(request.body.readUtf8())
                if (state != "ready" || draft.text("profile") != "default" || configured) return invalid()
                jobs.add(draft)
                json(obj("ok" to true, "platform" to "telegram", "bot_username" to returnedBot, "needs_restart" to false))
            }
            route == PAIRING && request.method == "GET" -> {
                val row = obj("platform" to "postbox", "user_id" to "casey", "user_name" to "Casey Lake")
                val pending = JSONArray()
                val allowed = JSONArray().put(obj("platform" to "postbox", "user_id" to "lee", "user_name" to "Lee Willow",
                    "approved_at" to 123))
                if (paired == "pending") pending.put(row.put("request_id", requestId))
                if (paired == "approved") allowed.put(row.put("approved_at", 125))
                json(obj("pending" to pending, "approved" to allowed))
            }
            route.startsWith("$PAIRING/") && request.method == "POST" -> {
                val input = JSONObject(request.body.readUtf8())
                if (input.text("profile") != "default" || input.text("platform") != "postbox") return invalid()
                paired = when {
                    route == "$PAIRING/approve" && paired == "pending" && input.text("request_id") == requestId -> "approved"
                    route == "$PAIRING/revoke" && paired == "approved" && input.text("user_id") == "casey" -> "revoked"
                    else -> return invalid()
                }
                access.add(paired)
                if (paired == "approved") json(obj("ok" to true, "user" to obj("user_id" to "casey", "user_name" to "Casey Lake")))
                else json(obj("ok" to true))
            }
            else -> invalid()
        }
    }
}
