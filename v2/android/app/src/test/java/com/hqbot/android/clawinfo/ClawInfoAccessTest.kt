package com.hqbot.android.clawinfo

import com.hqbot.android.HqApi
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

/** Entirely fictional transport. A test fails if a call escapes the requested read contract. */
internal class InfoFixture(vararg methods: String) : HqApi {
    override var accountId = "fictional"
    override var profile = "ivy"
    override var demo = true
    override val profiles = listOf("ivy", "wren")
    val methods = methods.toMutableSet()
    val calls = mutableListOf<Pair<String, JSONObject>>()
    val replies = mutableMapOf<String, JSONObject>()
    var connected = true
    var respond: suspend (String, JSONObject) -> JSONObject = { method, _ ->
        replies[method] ?: throw AssertionError("Missing fixture for $method")
    }

    fun reply(method: String, json: String) {
        methods.add(method)
        replies[method] = JSONObject(json)
    }
    fun names(): List<String> = calls.map { it.first }
    fun params(method: String): JSONObject = calls.last { it.first == method }.second
    fun access(route: String): InfoAccess = InfoAccess.snapshot(route, this, methods::contains)
    fun reader(route: String): InfoReader {
        val snapshot = access(route)
        return InfoReader(snapshot, { connected && snapshot.matches(this) }, methods::contains, ::rpc)
    }
    suspend fun open(route: String, tab: InfoTab, options: InfoOptions = InfoOptions()): InfoPage =
        reader(route).load(InfoRequest.Root(tab, options))

    override suspend fun rpc(method: String, params: JSONObject): JSONObject {
        assertTrue("Unexpected method $method", method in infoScopes && method in methods)
        assertFalse(params.has("agentScope"))
        assertFalse(params.has("profile"))
        assertFalse(params.opt("probe") == true)
        calls.add(method to params)
        return respond(method, params)
    }

    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String): JSONObject =
        throw AssertionError("Unexpected HTTP request")
    override suspend fun download(path: String, profile: String): ByteArray =
        throw AssertionError("Unexpected download")
    override suspend fun upload(path: String, name: String, bytes: ByteArray, profile: String): JSONObject =
        throw AssertionError("Unexpected upload")
}

internal val InfoPage.rows: List<InfoRow> get() = groups.flatMap { it.rows }
internal fun InfoPage.row(title: String): InfoRow = rows.first { it.title == title }
internal fun InfoPage.stat(label: String): String? = stats.firstOrNull { it.label == label }?.value
internal fun InfoRow.local(): InfoPage = (target as InfoRequest.Local).page
internal fun JSONObject.keySetForInfo(): Set<String> = keys().asSequence().toSet()

/** Include nested local pages in disclosure assertions even if the corresponding row is collapsed. */
internal fun InfoPage.visibleText(): String = buildString {
    append(notices)
    append(stats)
    append(series)
    append(empty)
    append(filterLabel)
    append(excerpt?.text)
    groups.forEach { group ->
        append(group.title)
        group.rows.forEach { item ->
            append(item.title)
            append(item.detail)
            append(item.value)
            append(item.category)
            (item.target as? InfoRequest.Local)?.let { append(it.page.visibleText()) }
        }
    }
}

internal suspend fun expectInfo(problem: InfoProblem, block: suspend () -> Unit) {
    try {
        block()
        fail("Expected $problem")
    } catch (failure: InfoFailure) {
        assertEquals(problem, failure.problem)
        assertNull(failure.message)
    }
}

class ClawInfoAccessTest {
    @Test fun routesAreAlternativesAndDetailsAloneNeverOpenThem() {
        assertEquals(setOf(MEMORY, ACTIVITY, CONFIG, SECRETS, DEBUG), infoMethods.keys)
        for ((id, alternatives) in infoMethods) {
            assertTrue(alternatives.isNotEmpty())
            assertEquals(alternatives.distinct(), alternatives)
            for (method in alternatives) {
                val api = InfoFixture(method)
                assertTrue(method in infoScopes)
                assertTrue(api.access(id).available)
                assertTrue(api.access(id).tabs.isNotEmpty())
            }
            assertFalse(InfoFixture().access(id).available)
        }
        assertFalse(InfoFixture("memory.get", "agents.workspace.get", "wiki.get", "plugins.list",
            "config.get").access(MEMORY).available)
        assertFalse(InfoFixture("artifacts.list", "audit.run.inspect").access(ACTIVITY).available)
        assertFalse(InfoFixture("status").access("openclaw:unknown").available)
        assertFalse(InfoFixture("status").apply { accountId = "" }.access(DEBUG).available)
        assertFalse(InfoFixture("sessions.list").apply { profile = " " }.access(ACTIVITY).available)
    }

    @Test fun onlyNamedReadsHaveScopeEntriesAndThereIsNoImplicitGrant() {
        val session = setOf("sessions.list", "models.list")
        val admin = setOf("config.schema", "secrets.store.list")
        val read = setOf(
            "doctor.memory.status", "memory.search", "memory.get", "agents.workspace.get", "wiki.overview",
            "wiki.get", "wiki.search", "wiki.status", "wiki.importInsights", "wiki.importRuns", "plugins.list",
            "usage.status", "usage.cost", "sessions.usage", "audit.activity.list", "audit.list",
            "audit.run.inspect", "artifacts.list", "taskSuggestions.list", "config.get", "health", "status",
            "system.info", "system-presence", "commands.list", "logs.tail",
        )
        assertEquals(read + session + admin, infoScopes.keys)
        assertEquals(InfoRead.entries.size, infoScopes.size)
        assertEquals(read, infoScopes.filterValues { it == "operator.read" }.keys)
        assertEquals(session, infoScopes.filterValues { it == "operator.sessions.read" }.keys)
        assertEquals(admin, infoScopes.filterValues { it == "operator.admin" }.keys)
        val queried = mutableSetOf<String>()
        val access = InfoAccess.snapshot(MEMORY, InfoFixture()) { queried += it; false }
        assertFalse(access.available)
        assertTrue(queried.none { it !in infoScopes || it == "secrets.store.list" })
        assertTrue(access.tabs.isEmpty())
    }

    @Test fun requestsAreBoundToTheRouteAgentAndNonProbingShape() = runBlocking<Unit> {
        val api = InfoFixture(*infoScopes.keys.toTypedArray())
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).read(InfoRead.Config) }
        expectInfo(InfoProblem.Access) { api.reader(MEMORY).read(InfoRead.MemorySearch) }
        expectInfo(InfoProblem.Access) { api.reader(MEMORY).read(InfoRead.MemoryStatus, fields(
            "agentId" to "ivy", "probe" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(DEBUG).read(InfoRead.Health) }
        expectInfo(InfoProblem.Access) { api.reader(DEBUG).read(InfoRead.Health, fields("probe" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).read(InfoRead.Sessions, fields(
            "agentId" to "wren")) }
        expectInfo(InfoProblem.Access) { api.reader(DEBUG).read(InfoRead.LogCounts, fields("limit" to 100)) }
        expectInfo(InfoProblem.Access) { api.reader(DEBUG).read(InfoRead.Commands, fields("includeArgs" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(CONFIG).read(InfoRead.Config, fields("raw" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(SECRETS).read(InfoRead.Store, fields("includeValues" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).read(InfoRead.Sessions,
            fields("agentId" to "ivy", "includeLastMessage" to true)) }
        expectInfo(InfoProblem.Access) { api.reader(ACTIVITY).read(InfoRead.Usage,
            fields("agentId" to "ivy", "agentScope" to "all")) }
        expectInfo(InfoProblem.Access) { api.open(CONFIG, InfoTab.MemorySettings) }
        expectInfo(InfoProblem.Access) { api.open("unexpected", InfoTab.Snapshots) }
        assertTrue(api.calls.isEmpty())
    }

    @Test fun aChangedOwnerOrGrantInvalidatesBothPendingAndCompletedReads() = runBlocking<Unit> {
        val changes = listOf<(InfoFixture) -> Unit>(
            { it.profile = "wren" }, { it.accountId = "second" }, { it.demo = false },
            { it.connected = false }, { it.methods.remove("status") },
        )
        changes.forEach { change ->
            val api = InfoFixture("status")
            val reader = api.reader(DEBUG)
            api.respond = { _, _ -> change(api); fields("status" to "ready") }
            expectInfo(InfoProblem.Access) { reader.load(InfoRequest.Root(InfoTab.Snapshots)) }
            expectInfo(InfoProblem.Access) { reader.read(InfoRead.Status) }
            assertEquals(listOf("status"), api.names())
        }
        val api = InfoFixture("status", "system.info")
        api.respond = { method, _ ->
            if (method == "system.info") api.methods.remove("status")
            fields("status" to "ready", "cpuCount" to 3)
        }
        expectInfo(InfoProblem.Access) { api.open(DEBUG, InfoTab.Snapshots) }
    }

    @Test fun noReplyCrossesAnAgentBoundaryAndNoErrorStringReachesThePage() = runBlocking<Unit> {
        val api = InfoFixture()
        api.reply("doctor.memory.status", """{"agentId":"wren","provider":"Hidden"}""")
        expectInfo(InfoProblem.Access) { api.open(MEMORY, InfoTab.Overview) }
        api.reply("doctor.memory.status", """{"agentId":"ivy","effectiveAgentId":"wren"}""")
        expectInfo(InfoProblem.Access) { api.open(MEMORY, InfoTab.Overview) }
        api.reply("doctor.memory.status", """{"isSensitive":true,"provider":"Hidden"}""")
        expectInfo(InfoProblem.Withheld) { api.open(MEMORY, InfoTab.Overview) }
        api.reply("doctor.memory.status", """{"ok":false,"error":{"message":"do-not-display"}}""")
        expectInfo(InfoProblem.Offline) { api.open(MEMORY, InfoTab.Overview) }
        api.respond = { _, _ -> throw IOException("do-not-display") }
        expectInfo(InfoProblem.Offline) { api.open(MEMORY, InfoTab.Overview) }
        assertFalse(infoProblem(IOException("do-not-display")).description.contains("do-not-display"))
        api.respond = { _, _ -> throw CancellationException() }
        try {
            api.open(MEMORY, InfoTab.Overview)
            fail("Cancellation must propagate")
        } catch (_: CancellationException) {
            // Expected.
        }
    }

    @Test fun errorMappingRecognizesLocalTransportMessagesAndNeverUsesPartialMatches() = runBlocking<Unit> {
        val invalid = "OpenClaw couldn’t accept this request."
        val unsupported = "This OpenClaw gateway doesn’t support that action."
        val denied = "Check this device’s chat permissions in OpenClaw."
        assertEquals(InfoProblem.Access, infoProblem(IOException(denied)))
        assertEquals(InfoProblem.Unsupported, infoProblem(IOException(unsupported)))
        assertEquals(InfoProblem.Params, infoProblem(IOException(invalid)))
        assertEquals(InfoProblem.Offline, infoProblem(IOException("$invalid hidden marker")))
        val api = InfoFixture("memory.search")
        api.respond = { _, params ->
            if (!params.has("version")) throw IOException(invalid)
            JSONObject("""{"hits":[]}""")
        }
        api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink"))
        assertEquals(2, api.calls.size)
        api.respond = { _, _ -> throw IOException(denied) }
        expectInfo(InfoProblem.Access) { api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink")) }
        assertEquals(3, api.calls.size)
        api.respond = { _, _ -> JSONObject("""{"error":"hidden marker","hits":[]}""") }
        expectInfo(InfoProblem.Offline) { api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink")) }
        api.respond = { _, _ -> JSONObject("""{"error":{"details":{"code":"MISSING_SCOPE"}}}""") }
        expectInfo(InfoProblem.Access) { api.open(MEMORY, InfoTab.Memories, InfoOptions(search = "ink")) }
    }

    @Test fun loadingIsVisibleAndLateResultsNeverReplaceNewerSearchText() = runBlocking<Unit> {
        val api = InfoFixture("memory.search")
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        api.respond = { _, _ ->
            started.complete(Unit)
            finish.await()
            JSONObject("""{"results":[{"source":"memory","snippet":"Old garden notes"}]}""")
        }
        val frame = InfoFrame("Memories", InfoRequest.Root(InfoTab.Memories))
        frame.load(api.reader(MEMORY))
        assertTrue(api.calls.isEmpty())
        frame.editSearch(InfoOptions(search = "garden"))
        assertTrue(frame.submitSearch(false))
        val task = async { frame.load(api.reader(MEMORY)) }
        withTimeout(5_000) { started.await() }
        assertTrue(frame.loading)
        assertFalse(frame.submitSearch(false))
        frame.editSearch(frame.options.copy(search = "orchard"))
        finish.complete(Unit)
        task.await()
        assertNull(frame.page)
        assertEquals("orchard", frame.options.search)
        assertFalse(frame.loading)
        frame.load(api.reader(MEMORY))
        assertEquals(1, api.calls.size)
        assertTrue(frame.page!!.rows.isEmpty())
    }

    @Test fun optionalFailuresKeepOtherSectionsAndRetryReplacesTheOldSnapshot() = runBlocking<Unit> {
        val api = InfoFixture("status", "system.info")
        api.respond = { method, _ ->
            if (method == "system.info") throw IOException("fixture marker")
            fields("status" to "running")
        }
        val frame = InfoFrame("Snapshots", InfoRequest.Root(InfoTab.Snapshots))
        frame.load(api.reader(DEBUG))
        assertTrue(frame.page!!.visibleText().contains("Running"))
        assertFalse(frame.page!!.visibleText().contains("fixture marker"))
        assertTrue(frame.page!!.notices.any { it.contains("unavailable") })
        frame.refresh()
        assertNull(frame.page)
        api.respond = { _, _ -> throw IOException("fixture marker") }
        frame.load(api.reader(DEBUG))
        assertEquals(InfoProblem.Offline, frame.failure)
        assertFalse(frame.loading)
        frame.refresh()
        api.respond = { _, _ -> fields("status" to "ready", "cpuCount" to 3) }
        frame.load(api.reader(DEBUG))
        assertTrue(frame.page!!.visibleText().contains("Ready"))
        assertNull(frame.failure)
    }
}
