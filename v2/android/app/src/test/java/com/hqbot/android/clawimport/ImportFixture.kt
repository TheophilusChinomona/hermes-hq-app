package com.hqbot.android.clawimport

import com.hqbot.android.HqApi
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue

/** In-process fictional HqApi. Every allowed method needs its own scripted response. */
internal class ImportFixture(vararg grants: String) : HqApi {
    override var accountId = "paper-studio"
    override var profile = "ivy"
    override var profiles = listOf("ivy", "wren")
    override var demo = true
    override var readOnly = false
    var current = true
    val grants = grants.toMutableSet()
    val calls = mutableListOf<Pair<String, JSONObject>>()
    val methods = mutableMapOf<String, suspend (JSONObject) -> JSONObject>()

    fun page() = ImportWorkflow(this, grants::contains) { current }
    fun names() = calls.map { it.first }
    fun writes() = names().filter { it in importMutations }
    fun last(method: String) = calls.last { it.first == method }.second
    fun reply(method: String, json: String) {
        methods[method] = { JSONObject(json) }
    }

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        assertTrue("Unexpected RPC $method", current && method in grants && method in importScopes)
        assertFalse("Read-only write", readOnly && method in importMutations)
        assertFalse(params.has("agentScope") || params.has("profile") || params.has("sessionKey"))
        if (method != AGENTS) assertTrue(params.getString("agentId") in profiles)
        calls += method to JSONObject(params.toString())
        return (methods[method] ?: throw AssertionError("Missing fixture for $method"))(params)
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("Unexpected HTTP request")
    override suspend fun download(path: String, profile: String): ByteArray =
        throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")
}

internal fun JSONObject.fields(): Set<String> = keys().asSequence().toSet()
internal val ImportWorkflow.snapshot: ImportState get() = state.value

internal suspend fun ImportWorkflow.destination(id: String = "ivy") {
    loadAgents()
    chooseAgent(requireNotNull(snapshot.agents).single { it.id == id })
}

internal suspend fun ImportWorkflow.chooseFiles(id: String = "ivy") {
    destination(id)
    chooseProvider(requireNotNull(snapshot.plan).providers.first())
}

internal suspend fun ImportWorkflow.fileReview(id: String = "ivy"): Review.Files {
    chooseFiles(id)
    reviewFiles()
    return snapshot.review as Review.Files
}

internal suspend fun ImportWorkflow.sessionReview(dates: Dates = Dates(), id: String = "ivy"): Review.Sessions {
    destination(id)
    chooseSessions()
    this.dates(dates)
    preview()
    reviewSessions()
    return snapshot.review as Review.Sessions
}

internal const val ROSTER = """{"defaultId":"other","agents":[
    {"id":"ivy","identity":{"name":"Ivy"}},
    {"id":"wren","name":"Wren","kind":"system"},
    {"id":"other","name":"Another account"}
]}"""

internal fun filePlan(agent: String = "ivy", overwrite: Boolean = false): JSONObject = JSONObject("""
    {"agentId":"$agent","workspace":"/studio/$agent","providers":[
      {"providerId":"paint","label":"Paint","found":true,"source":"/export/paint",
       "target":"/studio/$agent/memory","planFingerprint":"${if (overwrite) "two" else "one"}",
       "items":[
         {"id":"a","status":"planned","target":"/studio/$agent/memory/brush.md",
          "details":{"collectionId":"art","collectionLabel":"Art","relativePath":"brush.md"}},
         {"id":"b","status":"conflict","target":"memory/ink.md","details":{"collectionId":"art","relativePath":"ink.md"}},
         {"id":"c","status":"skipped"},{"id":"d","status":"warning"},
         {"id":"e","status":"error"},{"id":"f","status":"migrated"},
         {"id":"g","status":"unexpected"},{"id":"h","status":"PLANNED","target":"memory/lilac.md"}
       ]},
      {"providerId":"paper","found":true,"planFingerprint":"other-plan",
       "items":[{"id":"b","status":"planned","target":"memory/paper.md"}]}
    ]}
""")

internal fun JSONObject.firstProvider(): JSONObject = getJSONArray("providers").getJSONObject(0)
internal fun JSONObject.firstFile(): JSONObject = firstProvider().getJSONArray("items").getJSONObject(0)

internal fun migrationFixture(vararg other: String) = ImportFixture(PLAN, IMPORT, *other).apply {
    methods[PLAN] = { filePlan(it.getString("agentId"), it.opt("overwrite") == true) }
    reply(AGENTS, ROSTER)
    reply(IMPORT, """{"providerId":"paint","summary":{"migrated":2},"items":[]}""")
}

internal const val SESSIONS = """{"candidates":2,"days":1,"staged":0,"truncated":true,
    "perDay":[{"day":"2026-05-03","candidateCount":2,"sample":["Mix blue paint","Use a flat brush"]}]}"""

internal fun sessionFixture(vararg other: String) = ImportFixture(PREVIEW, BACKFILL, *other).apply {
    reply(AGENTS, ROSTER)
    reply(PREVIEW, SESSIONS)
    reply(BACKFILL, """{"candidates":2,"days":1,"staged":1,"cursor":{"advanced":true,"exhausted":true}}""")
    reply(ROLLBACK, """{"removedDiaryEntries":3,"removedStagedEntries":5}""")
}
