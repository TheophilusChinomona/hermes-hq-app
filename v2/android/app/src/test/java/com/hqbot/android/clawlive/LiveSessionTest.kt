package com.hqbot.android.clawlive

import com.hqbot.android.obj
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer

class LiveSessionTest {
    private val agent = "juniper"
    private fun entries(key: String, vararg items: JSONObject) = obj(key to JSONArray(items.toList()))
    private fun shell(id: String) = obj("sessionId" to id, "agentId" to agent, "attached" to false,
        "cols" to 85, "rows" to 34, "title" to "Private folder", "createdAtMs" to 100)
    private fun tab(id: String) = obj("profile" to "studio", "targetId" to id,
        "url" to "https://www.example.org/notes?source=fictional", "title" to "Studio example")
    private fun refused(block: () -> Unit) = assertTrue(runCatching(block).isFailure)

    @Test fun terminalsListOnlyTheSelectedAgentWithoutCommandTitles() {
        val list = terminals(agent, entries("sessions", shell("a"), shell("b").put("agentId", "fern"),
            shell("c").put("owner", "agent:fern:main"), shell("d").put("sensitive", true),
            shell("e").put("hidden", true), shell("not/one")))
        assertEquals("Terminal 1", list.single().label)
        assertTrue(list.single().available)
        assertEquals("85 × 34", list.single().size)
        assertFalse(list.toString().contains("Private folder"))
    }
    @Test fun aPrivateOrForeignRowStillCountsWhenDetectingAmbiguousIds() {
        assertTrue(terminals(agent, entries("sessions", shell("a"), shell("a").put("private", true))).isEmpty())
        assertTrue(liveTabs(agent, "studio", entries("tabs", tab("a"), tab("a").put("agentId", "fern"))).isEmpty())
        val node = obj("nodeId" to "n")
        assertTrue(displays(agent, "node", entries("nodes", node, node)).isEmpty())
    }
    @Test fun reattachNeverTakesAnExistingSessionOrChangedIdentity() {
        val base = terminals(agent, entries("sessions", shell("a"))).single()
        assertTrue(base.stillSame(base))
        for (change in listOf(base.copy(created = 101), base.copy(id = "b"), base.copy(ended = true),
            base.copy(agentId = null), base.copy(attached = true), base.copy(attached = null),
            base.copy(owner = "agent:juniper:main"))) assertFalse(base.stillSame(change))
    }
    @Test fun desktopSourcesAndObservationsAreExplicitlyViewOnly() {
        val env = displays(agent, "environment", entries("environments",
            obj("id" to "a", "type" to "worker"), obj("id" to "b", "type" to "other"),
            obj("id" to "c", "type" to "worker", "connected" to false))).single()
        val source = env.request().getJSONObject("source")
        assertEquals("environment", source.getString("kind"))
        assertEquals("a", source.getString("environmentId"))
        val node = displays(agent, "node", entries("nodes", obj("nodeId" to "station"))).single()
        assertEquals("station", node.request().getJSONObject("source").getString("nodeId"))
        for (target in listOf(node, env, LiveDisplay("host", "", "Gateway"))) assertFalse(target.request().getBoolean("control"))
        refused { LiveDisplay("host", "not-host", "").request() }
        refused { LiveDisplay("unknown", "", "").request() }
        refused { LiveDisplay("node", "n/2", "").request() }
    }
    @Test fun scopeAndStatusFailuresPreventOpening() {
        for (data in listOf(obj("ok" to false), obj("agentId" to "fern"), obj("error" to "private"),
            obj("isPrivate" to true), obj("private" to true), obj("visible" to false), obj("isSensitive" to true))) {
            refused { data.verifyLive(agent) }
        }
        refused { terminals(agent, obj("sessions" to "bad list")) }
        refused { browserProfiles(JSONArray(List(257) { "p" })) }
    }
    @Test fun tabsUseProfileAndSiteOnlyAndNoticeChangesAtTheSameHost() {
        val tabs = liveTabs(agent, "studio", entries("tabs", tab("a"), tab("b").put("profile", "garden"),
            tab("c").put("url", "file:///home"), tab("d").put("url", "https://someone@example.org"),
            tab("e").put("hidden", true)))
        val first = tabs.single()
        assertEquals("example.org", first.site)
        assertEquals("Studio example", first.label)
        assertFalse(first.toString().contains("fictional"))
        val revised = liveTabs(agent, "studio", entries("tabs", tab("a").put("url", "https://www.example.org/new"))).single()
        assertNotEquals(first, revised)
        refused { liveTabs(agent, "studio", entries("tabs", tab("a")).put("profile", "other")) }
    }
    @Test fun namedBrowserProfilesRemainBoundedAndDistinct() {
        val choices = JSONArray().put("studio").put(obj("id" to "studio")).put(obj("name" to "garden"))
            .put(obj("name" to "hidden", "private" to true)).put("a/b").put("studio:other")
        assertEquals(listOf("studio", "garden"), browserProfiles(choices))
    }
    @Test fun onlyARelativeObserverPathForTheSelectedSurfaceIsAccepted() {
        assertEquals("/browser/screencast?token=one%2Ftwo", streamPath(obj("token" to "one/two"), true))
        val valid = "/desktop/observe?token=example_908"
        assertEquals(valid, streamPath(obj("wsPath" to valid), false))
        for (bad in listOf("wss://example.com$valid", "//$valid", "$valid#options", "$valid&control=true",
            "$valid%", "$valid%0", "$valid%GG", "$valid\n", "/desktop/observe?token=", "/browser/screencast?token=q"))
            refused { streamPath(obj("wsPath" to bad), false) }
        refused { streamPath(obj("wsPath" to valid), true) }
        refused { streamPath(obj("token" to "example"), false) }
    }
    @Test fun framesStripTheirMetadataAndRejectInvalidSizes() {
        val meta = """{"title":"example"}""".toByteArray()
        val jpeg = byteArrayOf(-1, -40, -1, -39)
        fun packet(n: Int) = ByteBuffer.allocate(4 + meta.size + jpeg.size).putInt(n).put(meta).put(jpeg).array()
        assertArrayEquals(jpeg, browserPixels(packet(meta.size)))
        for (n in listOf(-1, 0, 1, 65537, meta.size - 1, meta.size + 4, Int.MAX_VALUE))
            refused { browserPixels(packet(n)) }
        refused { browserPixels(ByteArray(4)) }
    }
    @Test fun relayOnlyForwardsMatchingEpochSessionAndAgent() {
        val relay = TerminalRelay()
        val source = relay.open(9, "a", agent)
        val chunk = obj("sessionId" to "a", "data" to "Studio")
        relay.receive(8, "terminal.data", chunk)
        relay.receive(9, "agent", chunk)
        relay.receive(9, "terminal.data", obj("sessionId" to "b", "chunk" to "No"))
        relay.receive(9, "terminal.data", obj("sessionId" to "a", "agentId" to "fern", "chunk" to "No"))
        relay.receive(9, "terminal.data", obj("sessionId" to "a", "private" to true, "chunk" to "No"))
        relay.receive(9, "terminal.data", chunk)
        val first = source.packets.tryReceive().getOrThrow() as ShellChunk.Bytes
        assertEquals("Studio", first.data)
        assertNull(first.end)
        assertTrue(source.packets.tryReceive().isFailure)
        relay.clear(8)
        relay.receive(9, "terminal.exit", obj("id" to "a", "reason" to "detached"))
        assertTrue((source.packets.tryReceive().getOrThrow() as ShellChunk.Exit).detached)
        relay.clear(9)
        assertTrue(source.packets.tryReceive().isClosed)
    }
    @Test fun relayRetiresOldSubscriptionsAndFailsClosedOnBackPressure() {
        val relay = TerminalRelay()
        val initial = relay.open(1, "a", agent)
        val source = relay.open(2, "a", agent)
        assertTrue(initial.packets.tryReceive().isClosed)
        initial.close()
        repeat(98) { relay.receive(2, "terminal.data", obj("sessionId" to "a", "data" to "sample")) }
        assertTrue(source.lost.get())
        assertTrue(source.packets.tryReceive().isClosed)
    }
    @Test fun badSequenceAndOversizedChunksStopTheViewer() {
        val relay = TerminalRelay()
        for (data in listOf(obj("seq" to "four"), obj("seq" to -1), obj("seq" to 1.5), obj("seq" to 1e20))) {
            val source = relay.open(1, "a", agent)
            relay.receive(1, "terminal.data", data.put("sessionId", "a").put("data", "sample"))
            assertTrue(source.lost.get())
        }
        val source = relay.open(2, "a", agent)
        relay.receive(2, "terminal.data", obj("sessionId" to "a", "data" to "a".repeat(65537)))
        assertTrue(source.lost.get())
    }
    @Test fun replayAndOverlapUseUtf16EndOffsetsInsteadOfBytesOrEventNumbers() {
        val tape = TerminalTape(obj("buffer" to "a🌿", "seq" to 3), "s")
        assertFalse(tape.append(ShellChunk.Bytes("a🌿", 3)))
        assertTrue(tape.append(ShellChunk.Bytes("🌿b", 4)))
        assertTrue(tape.append(ShellChunk.Bytes("c", null)))
        assertFalse(tape.append(ShellChunk.Bytes("bc", 5)))
        assertTrue(tape.append(ShellChunk.Bytes("d", 6)))
        assertTrue(tape.screen(), tape.screen().contains("a🌿bcd"))
        refused { tape.append(ShellChunk.Bytes("gap", 12)) }
        tape.clear()
        assertTrue(tape.screen().isBlank())
    }
    @Test fun malformedOrCrossSessionBuffersCannotBeDisplayed() {
        refused { TerminalTape(obj("sessionId" to "b"), "a") }
        refused { TerminalTape(obj("seq" to -1), "a") }
        refused { TerminalTape(obj("buffer" to 42), "a") }
        val tape = TerminalTape(obj("seq" to 5), "a")
        refused { tape.append(ShellChunk.Bytes("🌿", 6)) }
    }
    @Test fun commonCredentialsAreRedactedBeforePresentation() {
        val tape = TerminalTape(obj("buffer" to "token: demo-private\r\nReady"), "s")
        assertFalse(tape.screen().contains("demo-private"))
        assertTrue(tape.screen().contains("Ready"))
    }
}
