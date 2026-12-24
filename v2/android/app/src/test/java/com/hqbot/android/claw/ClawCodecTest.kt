package com.hqbot.android.claw

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

internal const val mainKey = "agent:juniper:main"
internal fun agents() = json("""{
    "defaultId":"juniper","mainKey":"agent:juniper:main","agents":[
      {"id":"nova","name":"Nova"},
      {"id":"juniper","identity":{"name":"Juniper","theme":"Organizer"},"model":{"primary":"sample/writer"}},
      {"id":"private-internal","kind":"system"},{"id":"room:abc"},{"id":"constructor"},{"id":"nova"}
    ]}""")
internal fun transcript() = json("""{"sessionKey":"agent:juniper:main","sessionId":"backing-1","messages":[],
    "sessionInfo":{"agentId":"juniper","modelProvider":"sample","model":"writer","lifecycleRevision":"r1"}}""")

internal fun catalog() = json("""{"models":[
  {"id":"sample/writer","provider":"sample","name":"Writer","thinkingLevels":[{"id":"off"},"high","other"],"contextWindow":8192},
  {"id":"sample/artist","provider":"sample","manualSelectionAllowed":false},
  {"id":"sample/writer","provider":"sample"},
  {"id":"sk-private","provider":"sample"},
  {"id":"https://host.example/model?token=secret"},{"id":"*"},{"id":"reset"}]}""")

class ClawCodecTest {
    private val bot = ClawCodec.bots(agents()).first()

    @Test fun rosterSessionOwnershipSearchAndPhysicalPagination() {
        val rows = json("""{"hasMore":true,"sessions":[
            {"agentId":"juniper","key":"agent:juniper:main","lastMessagePreview":"**Home**","updatedAt":1710000000},
            {"agentId":"juniper","key":"agent:juniper:weekend","label":"Weekend","pinned":true,"markedUnreadAt":1710000000000},
            {"agentId":"nova","key":"agent:juniper:foreign","label":"Foreign"},
            {"key":"agent:nova:main"},{"key":"agent:juniper:"},{"key":"global"},
            {"key":"agent:juniper:cron:nightly","status":"running"},
            {"key":"agent:juniper:later","snoozedUntil":4900000000000}]}""")
        val bots = ClawCodec.bots(agents(), rows)
        assertEquals(listOf("juniper", "nova"), bots.map { it.id })
        assertEquals("Home", bots.first().preview)
        assertEquals(1710000000000L, bots.first().lastActiveMs)
        assertEquals("Organizer", bots.first().description)
        assertEquals("writer", bots.first().model)
        assertEquals("agent:nova:main", bots.last().mainKey)
        assertFalse(bots.last().owns("global"))
        val page = ClawCodec.sessions(bot, rows)
        assertEquals(8, page.nextOffset)
        assertEquals(listOf(mainKey, "agent:juniper:weekend", "global", "agent:juniper:cron:nightly"),
            page.sessions.map { it.key })
        assertEquals("Bot Chat", page.sessions.first().title)
        assertFalse(page.sessions.last().ordinary)
        assertEquals("Weekend", ClawCodec.sessions(bot, rows, filter = ClawFilter.UNREAD).sessions.single().title)
        assertEquals("Weekend", ClawCodec.sessions(bot, rows, filter = ClawFilter.PINNED).sessions.single().title)
        assertEquals("cron", ClawCodec.sessions(bot, rows, filter = ClawFilter.LIVE).sessions.single().source)
        val hits = json("""{"sessions":[{"agentId":"nova","key":"agent:juniper:other-foreign"}],"results":[
            {"sessionKey":"agent:juniper:weekend","snippet":"Proofs"},
            {"sessionKey":"agent:juniper:weekend","snippet":"Duplicate"},
            {"sessionKey":"agent:juniper:foreign","snippet":"Leaked"},
            {"sessionKey":"agent:juniper:other-foreign","snippet":"LeakedMeta"},
            {"sessionKey":"agent:juniper:extra","snippet":"Other result"},
            {"sessionKey":"agent:nova:main","snippet":"Foreign"}]}""")
        val search = ClawCodec.sessions(bot, rows, query = "proof", matches = hits)
        assertEquals("Proofs", search.sessions[1].preview)
        assertEquals("Other result", search.sessions.last().title)
        assertTrue(search.sessions.any { it.key.endsWith(":later") })
        assertFalse(search.sessions.any { it.preview in setOf("Foreign", "Leaked", "LeakedMeta") })
        val id64 = "a".repeat(64)
        val id65 = "b".repeat(65)
        val boundaryBots = ClawCodec.bots(json("""{"defaultId":"$id64","agents":[
            {"id":"$id64","name":"Max64"},{"id":"$id65","name":"TooLong65"},{"id":"prototype","name":"Bad"}]}"""))
        assertEquals(listOf(id64), boundaryBots.map { it.id })
        val ordinaryConflict = json("""{"hasMore":false,"sessions":[
            {"key":"global","label":"Shared"},
            {"key":"global","agentId":null,"label":"NullOwner"},
            {"key":"agent:juniper:dup","label":"First"},
            {"key":"agent:juniper:dup","agentId":"nova","label":"OtherOwner"},
            {"key":"agent:juniper:ok","label":"Mine"}]}""")
        val ordinary = ClawCodec.sessions(bot, ordinaryConflict, offset = 0, filter = ClawFilter.STORED)
        assertEquals(listOf("agent:juniper:ok"), ordinary.sessions.map { it.key })
        val paginated = ClawCodec.sessions(bot, ordinaryConflict, offset = 10, filter = ClawFilter.STORED)
        assertEquals(listOf("agent:juniper:ok"), paginated.sessions.map { it.key })
        val summaryConflict = json("""{"sessions":[
            {"key":"agent:juniper:main","agentId":"nova","lastMessage":"Secret"},
            {"key":"agent:juniper:main","lastMessage":"Spoofed"}]}""")
        val botsWithConflict = ClawCodec.bots(agents(), summaryConflict)
        assertEquals("", botsWithConflict.single { it.id == "juniper" }.preview)
        assertTrue(ClawCodec.summaryIndex(summaryConflict, botsWithConflict.associate { it.mainKey to it.id }).isEmpty())
        assertFalse(json("""{"key":null}""").belongs("juniper", mainKey))
        assertFalse(json("""{"sessionKey":null}""").belongs("juniper", mainKey))
        assertFalse(json("""{"sessionId":null}""").belongs("juniper", mainKey, "backing-1"))
        assertFalse(json("""{"sessionId":null}""").belongs("juniper", mainKey))
        assertFalse(json("""{"sessionId":"  "}""").belongs("juniper", mainKey))
        val nullSessionSummary = json("""{"sessions":[{"key":"agent:juniper:main","sessionId":null,"lastMessage":"Bad"}]}""")
        assertTrue(ClawCodec.summaryIndex(nullSessionSummary, botsWithConflict.associate { it.mainKey to it.id }).isEmpty())
        val filtered = ClawCodec.bots(agents().put("defaultId", "missing"))
        assertTrue(filtered.none { it.owns("global") })
    }

    @Test fun transcriptHonorsPublicSelectionAndJoinsToolsWithoutLocalFileAccess() {
        val page = transcript().put("messages", JSONArray("""[
          {"role":"system","content":"private"},
          {"role":"user","content":[{"type":"text","text":"NO_REPLY"},
            {"type":"image_url","image_url":"https://private.example/photo.png"}],
            "__openclaw":{"id":"human","media":[{"fileName":"colors.txt","kind":"document","url":"media://private","sizeBytes":19}]}},
          {"role":"assistant","content":[{"type":"thinking","text":"private"},
            {"type":"toolCall","name":"read","id":"t1","arguments":{"secret":"private"}}]},
          {"role":"toolResult","toolCallId":"t1","content":[{"type":"text","text":"Ready"}]},
          {"role":"assistant","channel":"analysis","content":"private"},
          {"role":"assistant","content":"private","openclawDisplayContent":null,"__openclaw":{"media":[{"fileName":"private.txt"}]}},
          {"role":"assistant","content":[{"type":"text","text":"private","display_content":[]},
            {"type":"attachment","attachment":{"fileName":"/private/photo.png","url":"file:///private/photo.png"}},
            {"type":"text","text":"private","openclawDisplayContent":[{"type":"text","text":"[[reply_to_current]] Visible"}]}]},
          {"role":"assistant","content":"<think>private</think>Done"},
          {"role":"assistant","content":"private","display_metadata":{"model_only":true}},
          {"role":"user","content":"Can you check?\n<memory-context>private</memory-context>"}
        ]""")).put("totalMessages", 17).put("windowReset", true)
        val history = ClawCodec.history(bot, mainKey, page)
        assertEquals(listOf("NO_REPLY", "read", "Visible", "Done", "Can you check?"), history.messages.map { it.text })
        assertEquals("entry:claw:human", history.messages.first().id)
        assertEquals(19L, history.messages.first().files.last().bytes)
        assertEquals("Ready", history.messages[1].tool?.text)
        assertEquals("photo.png", history.messages[2].files.single().name)
        assertFalse(history.toString().contains("private"))
        assertTrue(history.windowReset)
        assertEquals(10, history.nextOffset)
        assertEquals("writer", history.session.model)
        assertEquals("sample", history.session.provider)
    }

    @Test fun modelFiltersRoutingDirectivesAndDisplayPrivacy() {
        val models = ClawCodec.models(catalog())
        assertEquals(listOf("sample/writer", "sample/artist"), models.map { it.reference })
        assertEquals(listOf("none", "high"), models.first().efforts)
        assertEquals(8192L, models.first().contextWindow)
        assertFalse(models.last().available)
        for (empty in listOf("", JSONArray(), JSONObject.NULL)) {
            val value = JSONObject().put("content", "private").put("openclawDisplayContent", empty)
            assertEquals("", ClawText.text(value))
            assertEquals("", ClawText.preview(JSONObject().put("lastMessage", value)))
        }
        assertEquals("Yes I can.", ClawText.reply("[[reply_to_current]] Yes [[reply_to: last]] I can."))
        for (suffix in listOf("[", "[[", "[[reply_to_c", "[[reply_to: last]", "<thi", "<think>private"))
            assertEquals("First", ClawText.reply("First $suffix", true).trimEnd())
        assertEquals("report.pdf", ClawText.reply("MEDIA:/tmp/private/report.pdf"))
        val tick = "\u0060"
        val code = tick.repeat(3) + "txt\n[[reply_to_current]] example\n" + tick.repeat(3)
        assertEquals(code + "\nReply.", ClawText.reply(code + "\n[[reply_to_current]] Reply."))
        val sample = tick + "[[reply_to_current]]" + tick
        assertEquals("Example $sample. Continue.", ClawText.reply("Example $sample. [[reply_to: here]]Continue."))
        assertEquals("", ClawText.reply("NO_REPLY"))
        val escaped = "\\" + tick + "foo <think>private</think> bar" + "\\" + tick
        assertFalse(ClawText.reply(escaped).contains("private"))
        assertFalse(ClawCodec.tool(json("""{"id":"t1","name":"read","error":false,"result":"OK"}"""), "complete").failed)
        assertFalse(ClawCodec.tool(json("""{"id":"t2","name":"read","error":"","errorMessage":"","result":"OK"}"""), "complete").failed)
        assertTrue(ClawCodec.tool(json("""{"id":"t3","name":"read","error":"boom"}"""), "complete").failed)
        val scrubbed = ClawCodec.rpcPayload(json("""{"api_key":"s","API_TOKEN_V2":"s","GITHUB_PAT":"s","client_secret":"s","env":{"A":"s"},"headers":{"H":"s"},"args":["s"],"inputTokens":7}"""))
        assertEquals(setOf("inputTokens"), scrubbed.keys().asSequence().toSet())
    }

    @Test fun historyFallsBackOnNullModelClearsReadOnlyAndExtractsInputId() {
        val initial = ClawCodec.history(bot, mainKey, transcript().apply {
            getJSONObject("sessionInfo").put("readOnly", true).put("sendPolicy", "deny")
        }).session
        assertTrue(initial.readOnly)
        val stillDeniedByPolicy = ClawCodec.history(bot, mainKey, transcript().apply {
            getJSONObject("sessionInfo").put("readOnly", false)
        }, listed = initial).session
        assertTrue(stillDeniedByPolicy.readOnly)
        assertEquals(false, stillDeniedByPolicy.readOnlyFlag)
        assertEquals("deny", stillDeniedByPolicy.sendPolicy)
        val stillDeniedByFlag = ClawCodec.history(bot, mainKey, transcript().apply {
            getJSONObject("sessionInfo").put("sendPolicy", "allow")
        }, listed = initial).session
        assertTrue(stillDeniedByFlag.readOnly)
        assertEquals(true, stillDeniedByFlag.readOnlyFlag)
        assertEquals("allow", stillDeniedByFlag.sendPolicy)
        val reopened = ClawCodec.history(bot, mainKey, transcript().apply {
            getJSONObject("sessionInfo").put("model", JSONObject.NULL).put("readOnly", false).put("sendPolicy", "allow")
            put("defaults", json("""{"model":"sample/fallback","provider":"sample"}"""))
            put("messages", JSONArray("""[{"role":"user","content":"Hi","__openclaw":{"idempotencyKey":"req-9:user"}}]"""))
        }, listed = initial.copy(model = "", provider = ""))
        assertFalse(reopened.session.readOnly)
        assertEquals("fallback", reopened.session.model)
        assertEquals("req-9", reopened.messages.single().inputId)
    }

    @Test fun historyRejectsMismatchesAndUsesOnlyAdmissionIdsAsEvidence() {
        val session = ClawCodec.history(bot, mainKey, transcript()).session
        expectClaw("SESSION_CHANGED") { ClawCodec.history(bot, "agent:nova:main", transcript()) }
        expectClaw("SESSION_CHANGED") {
            ClawCodec.history(bot, mainKey, transcript().apply { getJSONObject("sessionInfo").put("agentId", "nova") })
        }
        expectClaw("SESSION_CHANGED") { ClawCodec.history(bot, mainKey, transcript().put("sessionId", "other"), 30, session) }
        expectClaw("INVALID_REQUEST") { ClawCodec.history(bot, mainKey, transcript(), -1) }
        val history = json("""{"inputReceipts":[{"runId":"queued","state":"pending","queued":true},
            {"runId":"cancelled","state":"pending","queued":true,"cancelled":true},{"runId":"other","state":"consumed"}],
            "messages":[{"role":"user","content":"same","__openclaw":{"idempotencyKey":"confirmed:user"}}]}""")
        assertFalse(ClawCodec.admitted(history, "same"))
        assertFalse(ClawCodec.admitted(history, "cancelled"))
        for (id in listOf("other", "confirmed", "queued")) assertTrue(ClawCodec.admitted(history, id))
    }
}
