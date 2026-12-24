package com.hqbot.android.clawvoice

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class VoiceWireTest {
    @Test fun onlyAdvertisedPreferencesCanBeRequested() = runBlocking<Unit> {
        assertEquals(mapOf(
            "tts.status" to "operator.read", "talk.catalog" to "operator.read",
            "talk.config" to "operator.read", "talk.voice.get" to "operator.talk",
            "voicewake.get" to "operator.read", "voicewake.routing.get" to "operator.read",
            "config.get" to "operator.read",
        ), voiceReadScopes)
        assertEquals(mapOf(
            "talk.voice.set" to "operator.talk", "voicewake.set" to "operator.write",
            "config.patch" to "operator.admin",
        ), voiceWriteScopes)
        assertTrue(voiceReadScopes.keys.intersect(voiceWriteScopes.keys).isEmpty())
        val f = VoiceFixture(fictionalOwner(setOf("tts.status", "talk.catalog", "voicewake.routing.get")))
        f.open(VoiceArea.Wake)
        assertEquals(setOf(VoiceRead.Speech, VoiceRead.Catalog, VoiceRead.Routing), f.reads.toSet())
        assertEquals(3, f.reads.size)
        assertNull(f.base.triggers)
        assertEquals("ivy", f.base.routing?.agent)
        assertFalse(f.state.editable(f.owner))
        assertFalse(f.draft.changed)
        f.session.leave()
        assertNull(f.state.draft)
        assertFalse(VoiceArea.Live.visible(f.owner))
        assertTrue(f.requests.isEmpty())
    }

    @Test fun speechAndCatalogKeepAllThreeProviderGroupsAndModelSpecificChoices() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Talk)
        val speech = requireNotNull(f.base.speech)
        assertEquals("inbound", speech.auto)
        assertEquals("A calm voice", speech.personas.first().description)
        assertEquals(listOf("system"), speech.fallbacks)
        assertEquals(false, speech.providers.last().configured)
        val groups = requireNotNull(f.base.catalog).groups
        assertEquals(TalkKind.entries.toList(), groups.map { it.kind })
        val provider = groups.first().providers.first()
        assertEquals(listOf("gateway-relay"), provider.transports)
        assertEquals(true, provider.interruptions)
        assertEquals(listOf("ash", "cedar"), provider.voicesFor(null))
        assertEquals(listOf("sage"), provider.voicesFor("mini"))
        assertEquals(listOf("ash", "sage"), provider.voicesFor("other"))
        assertEquals(listOf("mist", "rain"), groups.first().providers.last().voicesFor(null))
        assertEquals(listOf("small"), groups.last().providers.single().modelIds)
        assertEquals("ash", f.base.talk?.get(VoiceField.Speaker))
        assertEquals("ash", f.base.live?.voice)
        assertEquals("studio", f.base.live?.provider)
        assertEquals(voiceReadScopes.size, f.reads.size)
        assertTrue(f.base.failures.isEmpty())
    }

    @Test fun aliasesAndRoutingOwnershipAreSeparate() {
        val longModel = "studio-realtime-voice-preview-2025-08-01"
        assertEquals(longModel, modelId(longModel))
        val owner = fictionalOwner()
        val route = JSONObject("""{"strategy":"first","defaultAgentId":"ivy","routes":[]}""")
        assertEquals(WakeRouting("first", "ivy", 0), route.wakeRouting())
        val root = JSONObject("""{"agentId":"ivy","mode":"target"}""")
        root.checkVoiceEnvelope(owner, routing = true)
        assertEquals(WakeRouting("target", "ivy", null), root.wakeRouting())
        assertThrows(VoiceAccessChanged::class.java) { root.checkVoiceEnvelope(owner) }
        assertEquals("sage", JSONObject("""{"speakerVoice":"sage"}""").liveVoice().voice)
        assertEquals(listOf("device"), JSONObject("""{"fallbackProvider":"device"}""").speechStatus().fallbacks)
        assertThrows(InvalidVoiceReply::class.java) {
            JSONObject("""{"voice":"sage","speakerVoice":"ash"}""").liveVoice()
        }
    }

    @Test fun configUsesOnlyTheSelectedSourceAndAuthoritativeHash() {
        val config = JSONObject("""{
            "sourceConfig":{"tts":{"enabled":true,"auto":"tagged","providers":{"studio":{"other":"omit"}}}},
            "resolved":{"tts":{"provider":"studio"}},"config":{"tts":{"auto":"always"}},
            "configRevisionHash":"cannot-use","raw":"omit"
        }""")
        val saved = config.savedVoice()
        assertEquals(mapOf(VoiceField.Auto to "tagged"), saved.fields)
        assertEquals(true, saved.legacyEnabled)
        assertNull(saved.hash)
        assertFalse(saved.toString().contains("omit"))
        for (invalid in listOf(" ", "null", "__OPENCLAW_REDACTED__", "redacted", "unknown")) {
            assertNull(config.put("hash", invalid).savedVoice().hash)
        }
        config.put("sourceConfig", JSONObject.NULL)
        assertEquals(mapOf(VoiceField.SpeechProvider to "studio"), config.savedVoice().fields)
        config.remove("resolved")
        assertEquals(mapOf(VoiceField.Auto to "always"), config.savedVoice().fields)
        config.put("sourceConfig", "invalid")
        assertThrows(InvalidVoiceReply::class.java) { config.savedVoice() }
    }

    @Test fun untrustedReportsAreIsolatedAndNeverBecomeAnEmptyWrite() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.replies[VoiceRead.Wake] = JSONObject("""{"triggers":["Valid phrase",5]}""")
        f.replies[VoiceRead.Catalog] = JSONObject("""{"realtime":{"providers":[{"id":"Sky"},{"id":"sky"}]}}""")
        f.replies[VoiceRead.Live] = JSONObject("""{"voice":"hidden","isPrivate":true}""")
        f.replies[VoiceRead.Talk] = JSONObject("""{"config":{"talk":{"realtime":{"speakerVoice":{"name":"ash"}}}}}""")
        f.config.put("valid", false)
        f.open(VoiceArea.Wake)
        assertEquals(setOf(VoiceRead.Wake, VoiceRead.Catalog, VoiceRead.Live, VoiceRead.Talk, VoiceRead.Config),
            f.base.failures)
        assertNotNull(f.base.speech)
        assertNotNull(f.base.routing)
        assertNull(f.base.triggers)
        assertNull(f.base.config)
        assertTrue(VoiceArea.entries.none { f.base.editable(it, f.owner) })
        f.text("Hey Wren")
        f.session.review(f.draft)
        assertNull(f.state.review)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun wakeLimitsUseUtf16AndPreserveCommasAndOrder() {
        val parsed = parseWakeInput("  Hello, Wren  \r\n \n Open studio \n")
        assertEquals(listOf("Hello, Wren", "Open studio"), parsed.words)
        assertFalse(parsed.restoreDefaults)
        assertTrue(parseWakeInput(" \n\t ").restoreDefaults)
        assertNull(parseWakeInput("a".repeat(64)).error)
        assertNull(parseWakeInput("🪶".repeat(32)).error)
        assertNotNull(parseWakeInput("🪶".repeat(32) + "x").error)
        assertNull(parseWakeInput(List(32) { "word $it" }.joinToString("\n")).error)
        assertNotNull(parseWakeInput(List(33) { "word $it" }.joinToString("\n")).error)
        for (value in listOf("private\u202eglyph", "x\u0000x", "token = hidden", "https://example.com",
            "a".repeat(MAX_WAKE_INPUT + 1))) {
            val invalid = parseWakeInput(value)
            assertNotNull(invalid.error)
            assertFalse(invalid.restoreDefaults)
        }
    }

    @Test fun redactedOrMalformedInputNeverBecomesAReviewedSelection() {
        for (raw in listOf("{}", """{"triggers":null}""", """{"triggers":[""]}""",
            """{"triggers":[" two "]}""", """{"triggers":["one\ntwo"]}""",
            """{"triggers":["__OPENCLAW_REDACTED__"]}""", """{"triggers":["a",false]}""")) {
            assertThrows(InvalidVoiceReply::class.java) { JSONObject(raw).wakeWords() }
        }
        for (raw in listOf("""{"ok":"true"}""", """{"partial":true}""", """{"status":"pending"}""",
            """{"error":{"message":"omit"}}""", """{"visibility":"private"}""", """{"applied":false}""")) {
            assertThrows(InvalidVoiceReply::class.java) { JSONObject(raw).checkVoiceEnvelope(fictionalOwner()) }
        }
        val status = JSONObject("""{"provider":"studio","prefsPath":"/private/example",
            "providerStates":[{"id":"studio","label":"API key = omit"}],
            "personas":[{"id":"calm","description":"https://example.com/hidden"}]}""").speechStatus()
        assertEquals("studio", status.providers.single().label)
        assertNull(status.personas.single().description)
        assertFalse(status.toString().contains("omit"))
        assertFalse(status.toString().contains("private"))
    }

    @Test fun partialReadFailureLeavesIndependentEditorsAvailable() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.beforeRead = { if (it == VoiceRead.Speech) error("Fictional private diagnostic") }
        f.open(VoiceArea.Wake)
        assertEquals(setOf(VoiceRead.Speech), f.base.failures)
        assertFalse(f.base.editable(VoiceArea.Speech, f.owner))
        assertTrue(f.base.editable(VoiceArea.Talk, f.owner))
        assertTrue(f.state.editable(f.owner))
        assertFalse(f.state.toString().contains("diagnostic"))
    }
}
