package com.hqbot.android.clawvoice

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

private fun JSONObject.fields() = keys().asSequence().toSet()

class VoiceChangesTest {
    @Test fun unchangedSelectionsAndWhitespaceOnlyDifferencesNeverOfferAWrite() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Wake)
        f.text(" Hey Wren  \r\n\n Hello, studio ")
        for (area in listOf(VoiceArea.Wake, VoiceArea.Speech, VoiceArea.Talk, VoiceArea.Live)) {
            if (area != VoiceArea.Wake) f.session.open(f.base, area)
            assertEquals(area, f.draft.area)
            assertFalse(f.draft.changed)
            f.session.review(f.draft)
            assertNull(f.state.review)
            f.session.leave()
        }
        assertTrue(f.requests.isEmpty())
    }

    @Test fun wakeSubmitIsExplicitSingleUseAndVerifiedAgainstTheOriginalGateway() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Wake)
        val before = f.draft
        f.text(" Hey, Wren \r\n \n Hello studio ")
        f.session.review(before)
        assertNull(f.state.review)
        val review = f.review()
        f.session.confirm(review)
        assertTrue(f.requests.isEmpty())
        f.reads.clear()
        f.send = { request ->
            assertEquals("voicewake.set", request.method)
            assertEquals(setOf(VoiceRead.Wake, VoiceRead.Routing), f.reads.toSet())
            val params = f.confirmWake(request)
            assertEquals(setOf("triggers"), params.fields())
            assertEquals(listOf("Hey, Wren", "Hello studio"), params.wakeWords())
            assertThrows(IllegalStateException::class.java) { request.consume() }
            params
        }
        f.session.acknowledge(review, true)
        f.session.confirm(review)
        f.session.confirm(review)
        assertEquals(1, f.requests.size)
        assertThrows(IllegalStateException::class.java) { f.requests.single().consume() }
        assertEquals(2, f.reads.count { it == VoiceRead.Wake })
        assertEquals(VoiceNotice.Wake, f.state.notice)
        assertEquals(listOf("Hey, Wren", "Hello studio"), f.base.triggers)
        assertFalse(f.draft.changed)
        assertNull(f.state.review)
    }

    @Test fun restoringDefaultsSendsAnEmptyArrayAndShowsOnlyConfirmedDefaults() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Wake)
        f.text("  \n ")
        val review = f.approved()
        assertTrue(review.draft.wake.restoreDefaults)
        f.send = { request ->
            assertEquals(0, request.consume().getJSONArray("triggers").length())
            val defaults = JSONObject("""{"triggers":["Hello studio","Computer"]}""")
            f.replies[VoiceRead.Wake] = defaults
            defaults
        }
        f.session.confirm(review)
        assertEquals(VoiceNotice.Restored, f.state.notice)
        assertEquals("Hello studio\nComputer", f.draft.text)
        assertFalse(f.draft.changed)
    }

    @Test fun resetWithMissingOrConflictingDefaultEchoIsUnconfirmed() = runBlocking<Unit> {
        for (ack in listOf("""{"ok":true}""", """{"triggers":["Other"]}""", """{"triggers":null}""")) {
            val f = VoiceFixture()
            f.open(VoiceArea.Wake)
            f.text("")
            f.send = {
                it.consume()
                f.replies[VoiceRead.Wake] = JSONObject("""{"triggers":["Actual"]}""")
                JSONObject(ack)
            }
            f.session.confirm(f.approved())
            assertEquals(VoiceNotice.Unconfirmed, f.state.notice)
            assertTrue(f.state.stale)
        }
    }

    @Test fun liveVoiceRequiresTheAdvertisedModelAndNeverPatchesSavedDefaults() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Live)
        assertEquals(listOf("ash", "cedar"), f.draft.voices)
        f.text("sage")
        assertNotNull(f.draft.problem)
        f.session.review(f.draft)
        assertNull(f.state.review)
        f.text("cedar")
        val review = f.approved()
        f.reads.clear()
        f.send = { request ->
            assertEquals("talk.voice.set", request.method)
            assertEquals(setOf(VoiceRead.Live, VoiceRead.Catalog, VoiceRead.Talk), f.reads.toSet())
            val body = request.consume()
            assertEquals(setOf("voice"), body.fields())
            assertEquals("cedar", body.getString("voice"))
            f.replies.getValue(VoiceRead.Live).put("voice", "cedar")
            JSONObject("""{"speakerVoice":"cedar","provider":"studio"}""")
        }
        f.session.confirm(review)
        assertEquals(VoiceNotice.Live, f.state.notice)
        assertEquals("cedar", f.base.live?.voice)
        assertEquals("ash", f.base.config?.fields?.get(VoiceField.Speaker))
        assertEquals("v1", f.config.getString("hash"))
    }

    @Test fun voiceOnlyGatewayCanUseTypedLiveNameWithFreshGet() = runBlocking<Unit> {
        val f = VoiceFixture(fictionalOwner(setOf("talk.voice.get", "talk.voice.set")))
        f.open(VoiceArea.Live)
        assertTrue(f.draft.voices.isEmpty())
        f.text("https://example.com/a")
        assertNotNull(f.draft.problem)
        f.text("Rain")
        f.send = {
            val voice = it.consume().getString("voice")
            f.replies.getValue(VoiceRead.Live).put("voice", voice)
            JSONObject("""{"ok":true}""")
        }
        f.session.confirm(f.approved())
        assertEquals(VoiceNotice.Live, f.state.notice)
        assertEquals(listOf(VoiceRead.Live, VoiceRead.Live, VoiceRead.Live), f.reads)
    }

    @Test fun personaChangeDoesNotWriteAnAutoModeOrCopyAnyUnrelatedField() = runBlocking<Unit> {
        for (mode in listOf("inbound", "tagged", null)) {
            val f = VoiceFixture()
            val tts = f.source.getJSONObject("tts")
            if (mode == null) {
                tts.remove("auto")
                tts.put("enabled", true)
            } else tts.put("auto", mode)
            tts.put("providers", JSONObject("""{"studio":{"other":"not-in-patch"}}"""))
            f.open(VoiceArea.Speech)
            f.field(VoiceField.Persona, "bright")
            f.reads.clear()
            f.send = { request ->
                assertEquals("config.patch", request.method)
                assertEquals(setOf(VoiceRead.Speech, VoiceRead.Config), f.reads.toSet())
                val params = request.consume()
                assertEquals(setOf("baseHash", "raw", "note"), params.fields())
                assertEquals("v1", params.getString("baseHash"))
                val patch = JSONObject(params.getString("raw"))
                assertEquals(setOf("tts"), patch.fields())
                val change = patch.getJSONObject("tts")
                assertEquals(setOf("persona"), change.fields())
                assertEquals("bright", change.getString("persona"))
                assertFalse(params.toString().contains("not-in-patch"))
                tts.put("persona", "bright")
                f.config.put("hash", "v2")
                JSONObject("""{"ok":true,"hash":"v2"}""")
            }
            f.session.confirm(f.approved())
            assertEquals(VoiceNotice.Saved, f.state.notice)
            assertEquals(mode, f.base.config?.fields?.get(VoiceField.Auto))
            assertEquals("bright", f.base.config?.fields?.get(VoiceField.Persona))
        }
    }

    @Test fun realtimeProviderResetReviewsAndRemovesOnlyTheOldModelAndVoice() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Talk)
        f.field(VoiceField.RealtimeProvider, "sky")
        assertEquals(listOf("mist", "rain"), f.draft.voices)
        assertEquals(mapOf(VoiceField.RealtimeProvider to "sky", VoiceField.Model to "", VoiceField.Speaker to ""),
            f.draft.changes)
        f.send = {
            val raw = JSONObject(it.consume().getString("raw"))
            assertEquals(setOf("talk"), raw.fields())
            val talk = raw.getJSONObject("talk")
            assertEquals(setOf("realtime"), talk.fields())
            val realtime = talk.getJSONObject("realtime")
            assertEquals(setOf("provider", "model", "speakerVoice"), realtime.fields())
            assertEquals("sky", realtime.getString("provider"))
            assertTrue(realtime.isNull("model"))
            assertTrue(realtime.isNull("speakerVoice"))
            val saved = f.source.getJSONObject("talk").getJSONObject("realtime")
            saved.put("provider", "sky")
            saved.remove("speakerVoice")
            saved.remove("model")
            f.config.put("hash", "v2")
            JSONObject("""{"ok":true}""")
        }
        f.session.confirm(f.approved())
        assertEquals(VoiceNotice.Saved, f.state.notice)
        assertFalse(f.draft.changed)
        assertEquals("agent-consult", f.draft.value(VoiceField.Brain))
    }

    @Test fun localeModeAndBrainUseSeparatePinnedKeys() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Talk)
        f.field(VoiceField.Locale, "en_US")
        assertNotNull(f.draft.problem)
        f.field(VoiceField.Locale, "es-MX")
        f.field(VoiceField.Mode, "stt-tts")
        f.field(VoiceField.Brain, "direct-tools")
        f.field(VoiceField.TalkProvider, "system")
        f.send = {
            val patch = JSONObject(it.consume().getString("raw")).getJSONObject("talk")
            assertEquals(setOf("provider", "speechLocale", "realtime"), patch.fields())
            assertEquals("es-MX", patch.getString("speechLocale"))
            assertEquals("system", patch.getString("provider"))
            val realtime = patch.getJSONObject("realtime")
            assertEquals(setOf("mode", "brain"), realtime.fields())
            assertEquals("stt-tts", realtime.getString("mode"))
            assertEquals("direct-tools", realtime.getString("brain"))
            val saved = f.source.getJSONObject("talk")
            saved.put("speechLocale", "es-MX").put("provider", "system")
            saved.getJSONObject("realtime").put("mode", "stt-tts").put("brain", "direct-tools")
            f.config.put("hash", "v2")
            JSONObject("""{"hash":"v2"}""")
        }
        f.session.confirm(f.approved())
        assertEquals(VoiceNotice.Saved, f.state.notice)
    }

    @Test fun modelAndPersonaMismatchesNeedAnExplicitNewChoice() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Talk)
        f.field(VoiceField.Model, "mini")
        assertTrue(f.draft.unsupportedSpeaker)
        assertNotNull(f.draft.problem)
        f.field(VoiceField.Speaker, "sage")
        assertNull(f.draft.problem)
        f.field(VoiceField.Mode, "made-up")
        assertNotNull(f.draft.problem)
        f.session.leave(discard = true)
        f.session.open(f.base, VoiceArea.Speech)
        f.field(VoiceField.SpeechProvider, "quiet")
        assertNotNull(f.draft.problem)
        f.field(VoiceField.SpeechProvider, "system")
        assertNotNull(f.draft.problem)
        f.field(VoiceField.Persona, "")
        assertNull(f.draft.problem)
        f.field(VoiceField.Auto, "sometimes")
        assertNotNull(f.draft.problem)
        f.field(VoiceField.Auto, "tagged")
        assertNull(f.draft.problem)
        assertTrue(f.requests.isEmpty())
    }
}
