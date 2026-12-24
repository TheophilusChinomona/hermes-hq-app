package com.hqbot.android

import okhttp3.mockwebserver.MockResponse
import org.json.JSONArray

/** Link expiry, the Telegram-side approval and the state observed by Messaging are distinct.
 * The client never follows the fictional link or launches Telegram. */
internal class MarketQaTelegram(private val gate: MarketQaGateway) {
    private val lost = gate.scenario == MarketQaCase.LOST_RECEIPT
    private val owner = if (lost) "default" else "ivy"
    private val base = "/api/messaging/telegram/onboarding"
    private data class Connection(val username: String, val link: String, val allowed: List<String>)
    private val configured = mutableMapOf<String, Connection>()
    private val username = "PaperStudioBot"
    private var generation = 0
    private var expired = false
    private var ready = false
    private var readsAfterApply = 0
    private val pairing get() = "paper-link-$generation"

    fun expire() {
        require(!lost && generation == 1 && !ready)
        expired = true
    }

    fun approve() {
        require(generation == (if (lost) 1 else 2) && !expired && !ready)
        ready = true
    }

    fun verify() {
        val users = if (lost) listOf("73002") else listOf("19", "73002")
        check(configured == mapOf(owner to Connection(username, pairing, users)))
        check(generation == if (lost) 1 else 2)
        check(gate.count("apply") == 1 && readsAfterApply >= 2)
        if (!lost) check(gate.count("expired") == 1 && gate.count("channels:default") >= 2)
    }

    fun http(call: MarketQaHttp): MockResponse {
        require(gate.scenario in setOf(MarketQaCase.TELEGRAM, MarketQaCase.LOST_RECEIPT))
        val bot = gate.bot
        if (call.path == "/api/messaging/platforms") {
            call.read(bot)
            gate.saw("channels:$bot")
            val connection = configured[bot]
            val linked = connection != null
            if (linked) readsAfterApply++
            val channel = obj("id" to "telegram", "name" to "Telegram", "configured" to linked,
                "bot_username" to connection?.username,
                "enabled" to linked, "gateway_running" to true, "state" to if (linked) "connected" else "not_configured",
                "env_vars" to JSONArray().put(obj("key" to "TELEGRAM_BOT_TOKEN", "required" to true, "is_set" to linked)))
            return marketQaReply(obj("signature" to "$bot-${if (linked) 2 else 1}",
                "platforms" to JSONArray().put(channel), "available" to JSONArray()))
        }
        require(bot == owner && configured.isEmpty())
        return when (call.path) {
            "$base/start" -> {
                call.write(owner, "POST", obj())
                gate.saw("start", reviewed = true)
                require(generation == 0 || generation == 1 && expired && !lost)
                generation++
                expired = false
                val link = "https://t.me/hq_fixture_paper_bot?start=$pairing"
                marketQaReply(obj("ok" to true, "pairing_id" to pairing, "deep_link" to link,
                    "qr_payload" to link, "suggested_username" to "paper_sample_$generation",
                    "expires_at" to System.currentTimeMillis() + 300_000L))
            }
            "$base/$pairing" -> {
                call.read(owner)
                require(generation > 0)
                when {
                    expired -> {
                        gate.saw("expired")
                        MockResponse().setResponseCode(410)
                    }
                    ready -> {
                        gate.saw("ready")
                        marketQaReply(obj("status" to "ready", "owner_user_id" to "73002",
                            "bot_username" to username))
                    }
                    else -> marketQaReply(obj("status" to "pending"))
                }
            }
            "$base/$pairing/apply" -> {
                require(generation > 0 && ready && !expired)
                val allowed = if (lost) listOf("73002") else listOf("19", "73002")
                call.write(owner, "POST", obj("profile" to owner, "allowed_user_ids" to JSONArray(allowed)))
                gate.saw("apply", reviewed = true)
                configured[owner] = Connection(username, pairing, allowed)
                // The write reached the gateway, but one case never receives a success receipt.
                if (lost) MockResponse().setResponseCode(503)
                else marketQaReply(obj("ok" to true, "bot_username" to username, "needs_restart" to false))
            }
            else -> error("Unexpected pairing link, release or channel request")
        }
    }
}
