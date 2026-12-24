package com.hqbot.android.services

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChannelUpdatesTest {
    private val field = "TELEGRAM_BOT_TOKEN"
    private val owner = TelegramOwner("PaperTeamBot", "42")

    private fun platform(name: String? = null, enabled: Boolean = true, configured: Boolean = true) = obj(
        "id" to "telegram", "name" to "Telegram", "configured" to configured, "enabled" to enabled,
        "gateway_running" to true, "state" to "connected", "bot_username" to name,
        "env_vars" to listOf(obj("key" to field, "is_set" to configured, "required" to true)),
    )

    private fun snapshot(row: JSONObject = platform()) = obj("platforms" to listOf(row))
    private fun channel(row: JSONObject = platform()) = channelsFrom(snapshot(row)).rows.single()
    private fun change(reply: JSONObject) = channelChange("garden", reply, channel())

    @Test fun liveVerdictOverridesLegacyDetection() {
        val live = obj("applied" to true)
        assertEquals(ChannelFollowUp.NONE, change(obj("hot_served" to false, "live" to live)).followUp)
        assertEquals(ChannelFollowUp.RESTART, change(obj("hot_served" to true, "live" to live.put("applied", false))).followUp)
        assertEquals(ChannelFollowUp.NONE, change(obj("hot_served" to true)).followUp)
        assertEquals(ChannelFollowUp.RESTART, change(obj("hot_served" to false)).followUp)
        assertEquals(ChannelFollowUp.VERIFY, change(obj("ok" to true)).followUp)
        assertEquals(ChannelFollowUp.NONE, change(obj("restart_started" to true, "needs_restart" to true)).followUp)
        assertEquals(ChannelFollowUp.NONE, change(obj("needs_restart" to false, "hot_served" to false)).followUp)
    }

    @Test fun absentSettingsDoNotPromptRestartOrEchoAdapterOutput() {
        val live = obj("applied" to false, "state" to " Not_Configured ", "detail" to "private adapter output")
        val result = change(obj("live" to live, "hot_served" to false))
        assertEquals(ChannelFollowUp.FIELDS, result.followUp)
        assertFalse(result.message.contains("restart", true))
        assertFalse(result.message.contains("adapter output"))
        val updates = ChannelChanges()
        val offline = change(obj("hot_served" to false))
        updates.record("music", offline)
        updates.record("telegram", offline)
        updates.record("telegram", result)
        assertTrue(updates.needsRestart(null))
        assertFalse(updates.needsRestart("telegram"))
        assertTrue(updates.needsRestart("music"))
        updates.restarted()
        assertFalse(updates.needsRestart(null))
        assertTrue(updates.needsFields("telegram"))
        updates.record("telegram", change(obj("hot_served" to true)))
        assertFalse(updates.needsFields("telegram"))
    }

    @Test fun applicationAndReadbackMustAgreeOnTheReviewedBot() {
        val good = obj("ok" to true, "platform" to "telegram", "bot_username" to "@PAPERTEAMBOT")
        verifyTelegram(owner, good, channel())
        verifyTelegram(owner, obj("ok" to true), channel(platform("paperteambot")))
        refused { verifyTelegram(owner, obj("ok" to true), channel()) }
        refused { verifyTelegram(owner, good, channel(platform("AnotherBot"))) }
        refused { verifyTelegram(owner, good, channel(platform(enabled = false))) }
        refused { verifyTelegram(owner, good, channel(platform(configured = false))) }
        refused { verifyTelegram(owner, good, channel(platform().put("relay_exclusive", true))) }
        refused { verifyTelegram(owner, good.put("platform", "elsewhere"), channel()) }
        refused { verifyTelegram(owner, good.put("platform", "telegram").put("bot_username", "other"), channel()) }
        refused { channel(platform("http://example.invalid/")) }
    }

    @Test fun replacementRequiresSameProfileAndChannelAndConfirmedPresence() = runBlocking<Unit> {
        suspend fun replace(receipt: JSONObject, refreshed: JSONObject = snapshot()): ChannelChange {
            val stub = ServiceStub()
            val gateway = ServiceGateway({ stub }, "garden")
            var writes = 0
            stub.reply = { call ->
                assertEquals("garden", call.target)
                if (call.method == "PUT") {
                    assertEquals(1, ++writes)
                    assertEquals(CHANNELS + "/telegram", call.operation)
                    assertEquals("sample", call.body!!.getJSONObject("env").getString(field))
                    receipt
                } else if (writes == 0) snapshot() else refreshed
            }
            val before = channelsFrom(snapshot())
            return gateway.editChannel(before, before.rows.single(), changes = mapOf(field to "sample"))
        }
        val receipt = obj("ok" to true, "hot_served" to true)
        assertEquals(ChannelFollowUp.NONE, replace(receipt).followUp)
        refused { replace(receipt, snapshot(platform(configured = false))) }
        refused { replace(receipt, snapshot().put("profile", "default")) }
        refused { replace(receipt.put("platform", "other")) }
        refused { replace(receipt.put("platform", "telegram").put("profile_id", "other")) }
    }

    @Test fun readOnlyChangeDuringPreflightDoesNotWrite() = runBlocking<Unit> {
        val api = ServiceStub()
        val gateway = ServiceGateway({ api }, "default")
        api.reply = { api.readOnly = true; snapshot() }
        refused { gateway.editChannel(channelsFrom(snapshot()), channel(), enabled = false) }
        assertEquals(listOf("GET"), api.calls.map { it.method })
    }

    private fun person(user: String = "ivy", id: String = "sample") =
        obj("platform" to "studio", "user_id" to user, "request_id" to id)
    private fun roster(on: Boolean = true) = obj(
        "pending" to if (on) listOf(person()) else emptyList(),
        "approved" to if (on) emptyList() else listOf(person()),
    )

    @Test fun duplicateRequestsCannotAuthorizeEitherUser() = runBlocking<Unit> {
        val list = roster().put("pending", org.json.JSONArray(listOf(person(), person("other"))))
        assertFalse(pairingFrom(list).any { it.editable })
        val stub = ServiceStub()
        val gateway = ServiceGateway({ stub }, "garden")
        stub.reply = { list }
        refused { gateway.changePairing(pairingFrom(roster()).single()) }
        assertTrue(stub.calls.none { it.method == "POST" })
    }

    @Test fun pairingRefusesMismatchedReceiptsAndPartialOrAmbiguousReads() = runBlocking<Unit> {
        suspend fun submit(response: JSONObject, after: JSONObject) {
            val stub = ServiceStub()
            val gateway = ServiceGateway({ stub }, "garden")
            var saved = false
            stub.reply = { call ->
                assertEquals("garden", call.target)
                if (call.method == "POST") {
                    assertFalse(saved)
                    saved = true
                    response
                } else if (saved) after else roster()
            }
            gateway.changePairing(pairingFrom(roster()).single())
            assertTrue(saved)
        }
        val ok = obj("ok" to true, "user" to person())
        submit(ok, roster(false))
        refused { submit(ok, roster(false).put("pending", org.json.JSONArray(listOf(person("other"))))) }
        refused { submit(ok, roster(false).put("has_more", true)) }
        refused { submit(ok, roster(false).put("approved", org.json.JSONArray(listOf(person(), person())))) }
        refused { submit(ok, roster(false).put("profile_id", "default")) }
        refused { submit(ok.put("user", person("other")), roster(false)) }
    }
}
