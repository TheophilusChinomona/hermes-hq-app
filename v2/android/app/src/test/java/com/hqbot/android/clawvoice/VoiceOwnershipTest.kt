package com.hqbot.android.clawvoice

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class VoiceOwnershipTest {
    @Test fun liveHostSelectionAndEveryOriginalGrantMustStillMatch() {
        val owner = fictionalOwner()
        fun matches(
            account: String = owner.account,
            profile: String = owner.profile,
            profiles: List<String> = owner.profiles,
            demo: Boolean = false,
            readOnly: Boolean = false,
            revoked: String? = null,
        ) = owner.matches(account, profile, profiles, readOnly, demo) { it != revoked }
        assertTrue(matches())
        assertFalse(matches(account = "other"))
        assertFalse(matches(profile = "ivy"))
        assertFalse(matches(profiles = listOf("ivy")))
        assertFalse(matches(demo = true))
        assertFalse(matches(readOnly = true))
        for (method in owner.grants) assertFalse(matches(revoked = method))
    }

    @Test fun inputBurstsStayInOneEditorAndNeverAuthorizeAnEarlierValue() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Wake)
        val drawn = f.draft
        f.session.setText(drawn, "Hel")
        f.session.setText(drawn, "Hello")
        assertEquals("Hello", f.draft.text)
        f.session.review(drawn)
        assertNull(f.state.review)
        f.session.leave(discard = true)
        f.session.open(f.base, VoiceArea.Wake)
        f.session.setText(drawn, "Stale")
        assertFalse(f.draft.changed)
    }

    @Test fun conflictingRuntimeAndCatalogProvidersCannotSelectAnImplicitLiveTarget() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.replies.getValue(VoiceRead.Live).remove("provider")
        val realtime = f.replies.getValue(VoiceRead.Talk).getJSONObject("config").getJSONObject("talk")
            .getJSONObject("realtime")
        realtime.put("provider", "sky").put("model", "blue")
        f.open(VoiceArea.Live)
        f.text("mist")
        assertNotNull(f.draft.problem)
        f.session.review(f.draft)
        assertNull(f.state.review)
        assertTrue(f.requests.isEmpty())
    }

    @Test fun anUnverifiedSelectionOrMissingWriteGrantCanOnlyBrowse() = runBlocking<Unit> {
        val owner = fictionalOwner()
        for (limited in listOf(owner.copy(readOnly = true), owner.copy(demo = true),
            owner.copy(profiles = emptyList()), owner.copy(profiles = listOf("wren", "Wren")),
            owner.copy(grants = voiceReadScopes.keys))) {
            val f = VoiceFixture(limited)
            f.open(VoiceArea.Wake)
            assertFalse(f.state.editable(limited))
            f.text("Wake up")
            assertFalse(f.draft.changed)
            f.session.review(f.draft)
            assertNull(f.state.review)
            assertTrue(f.requests.isEmpty())
        }
        for (unavailable in listOf(owner.copy(profile = "other"), owner.copy(account = ""),
            owner.copy(profile = ""), owner.copy(grants = voiceWriteScopes.keys))) {
            val f = VoiceFixture(unavailable)
            f.session.resume()
            f.session.refresh()
            assertNull(f.state.snapshot)
            assertTrue(f.reads.isEmpty())
            assertTrue(f.requests.isEmpty())
        }
    }

    @Test fun mismatchedOwnershipInvalidatesTheWholeReading() = runBlocking<Unit> {
        for (field in listOf("accountId", "gatewayAccountId", "profile", "profileId", "agentId", "effectiveAgentId")) {
            val f = VoiceFixture()
            f.replies.getValue(VoiceRead.Wake).put(field, "other")
            f.session.resume()
            f.session.refresh()
            assertNull(f.state.snapshot)
            assertEquals(VoiceNotice.Access, f.state.notice)
            assertTrue(f.requests.isEmpty())
        }
    }

    @Test fun reviewBindsTheExactLoadedSelectionAndPendingDraft() = runBlocking<Unit> {
        val f = VoiceFixture()
        f.open(VoiceArea.Wake)
        val old = f.base
        f.session.leave()
        f.session.refresh()
        f.session.open(old, VoiceArea.Wake)
        assertNull(f.state.draft)
        f.session.open(f.base, VoiceArea.Wake)
        f.text("Hello Wren")
        val review = f.approved()
        f.text("Different")
        assertEquals("Hello Wren", f.draft.text)
        f.session.dismiss(review)
        assertNull(f.state.review)
        assertFalse(f.state.acknowledged)
        f.session.leave()
        assertNotNull(f.state.draft)
        f.session.refresh()
        assertEquals("Hello Wren", f.draft.text)
        f.session.open(f.base, VoiceArea.Live)
        assertEquals(VoiceArea.Wake, f.draft.area)
        val newer = f.approved()
        f.session.confirm(review)
        assertSame(newer, f.state.review)
        assertTrue(f.requests.isEmpty())
        val other = VoiceFixture()
        val theirReview = other.wakeReview()
        other.session.confirm(newer)
        f.session.confirm(theirReview)
        assertTrue(f.requests.isEmpty())
        assertTrue(other.requests.isEmpty())
    }

    @Test fun backgroundExpiryClosureAndConnectionReplacementRevokeReview() = runBlocking<Unit> {
        for (event in listOf("pause", "expired", "backwards", "closed", "disconnected")) {
            val f = VoiceFixture()
            val review = f.wakeReview()
            when (event) {
                "pause" -> { f.session.pause(); f.session.resume() }
                "expired" -> f.clock += ReviewedVoice.Session.REVIEW_MS + 1
                "backwards" -> f.clock--
                "closed" -> f.session.close()
                "disconnected" -> f.connected = false
            }
            f.session.confirm(review)
            assertNull(f.state.review)
            assertFalse(f.state.acknowledged)
            assertTrue(f.requests.isEmpty())
            if (event == "pause") assertEquals("Hello Wren", f.draft.text)
            if (event == "closed" || event == "disconnected") assertNull(f.state.snapshot)
        }
    }

    @Test fun staleOrUncheckablePhrasesAndRoutingPreventDispatch() = runBlocking<Unit> {
        for (event in listOf("phrases", "order", "target", "missing", "timeout", "error", "profile", "disconnect")) {
            val f = VoiceFixture()
            val review = f.wakeReview()
            when (event) {
                "phrases" -> f.replies[VoiceRead.Wake] = JSONObject("""{"triggers":["Other"]}""")
                "order" -> f.replies[VoiceRead.Wake] = JSONObject("""{"triggers":["Hello, studio","Hey Wren"]}""")
                "target" -> f.replies[VoiceRead.Routing] = JSONObject("""{"config":{"mode":"default","agentId":"wren"}}""")
                "missing" -> f.replies[VoiceRead.Wake] = JSONObject()
                "timeout" -> f.beforeRead = { if (it == VoiceRead.Wake) f.clock += ReviewedVoice.Session.PREFLIGHT_MS + 1 }
                "error" -> f.beforeRead = { if (it == VoiceRead.Wake) error("Fictional failure") }
                "profile" -> f.replies.getValue(VoiceRead.Wake).put("profileId", "ivy")
                "disconnect" -> f.beforeRead = { f.connected = false }
            }
            f.session.confirm(review)
            assertTrue(event, f.requests.isEmpty())
            assertNull(f.state.review)
            assertFalse(f.state.editable(f.owner))
            assertTrue(f.state.notice in setOf(VoiceNotice.Access, VoiceNotice.Changed))
        }
    }

    @Test fun liveVoiceBindsProviderVoiceModelSessionAndAvailableChoices() = runBlocking<Unit> {
        for (event in listOf("provider", "voice", "model", "sessionId", "catalog", "settings")) {
            val f = VoiceFixture()
            f.open(VoiceArea.Live)
            f.text("cedar")
            val review = f.approved()
            when (event) {
                "catalog" -> f.replies.getValue(VoiceRead.Catalog).getJSONObject("realtime").put("ready", false)
                "settings" -> f.replies.getValue(VoiceRead.Talk).getJSONObject("config").getJSONObject("talk")
                    .getJSONObject("realtime").put("model", "mini")
                else -> f.replies.getValue(VoiceRead.Live).put(event, "other")
            }
            f.session.confirm(review)
            assertTrue(event, f.requests.isEmpty())
            assertEquals(VoiceNotice.Changed, f.state.notice)
        }
    }

    @Test fun configNeedsAValidUnchangedRevisionAndExactOriginalProjection() = runBlocking<Unit> {
        for (event in listOf("hash", "absent", "invalid", "different", "source", "runtime")) {
            val f = VoiceFixture()
            f.open(VoiceArea.Speech)
            f.field(VoiceField.Auto, "tagged")
            val review = f.approved()
            when (event) {
                "hash" -> f.config.put("hash", "v2")
                "absent" -> f.config.remove("hash")
                "invalid" -> f.config.put("valid", false)
                "different" -> f.source.getJSONObject("tts").put("persona", "bright")
                "source" -> f.config.put("resolved", f.config.remove("sourceConfig"))
                "runtime" -> f.replies.getValue(VoiceRead.Speech).put("provider", "system")
            }
            f.session.confirm(review)
            assertTrue(event, f.requests.isEmpty())
            assertTrue(f.state.stale)
        }
        val f = VoiceFixture()
        f.config.remove("hash")
        f.config.put("configRevisionHash", "v1")
        f.open(VoiceArea.Talk)
        assertFalse(f.state.editable(f.owner))
        f.field(VoiceField.Locale, "es-MX")
        assertFalse(f.draft.changed)
    }

    @Test fun lateReadOrDoubleTapNeverReplaysAReview() = runBlocking<Unit> {
        for (stop in listOf(true, false)) {
            val f = VoiceFixture()
            val review = f.wakeReview()
            val started = CompletableDeferred<Unit>()
            val proceed = CompletableDeferred<Unit>()
            f.beforeRead = { method ->
                if (method == VoiceRead.Wake) {
                    started.complete(Unit)
                    proceed.await()
                }
            }
            f.send = { f.confirmWake(it) }
            val operation = launch { f.session.confirm(review) }
            withTimeout(5_000L) { started.await() }
            assertEquals(VoiceWork.Checking, f.state.work)
            f.session.confirm(review)
            if (stop) f.session.stopWaiting()
            proceed.complete(Unit)
            operation.join()
            assertEquals(if (stop) 0 else 1, f.requests.size)
            assertNull(f.state.work)
            assertNull(f.state.review)
            assertEquals(if (stop) null else VoiceNotice.Wake, f.state.notice)
        }
    }

    @Test fun hostCannotConsumeLateOrAfterRevocation() = runBlocking<Unit> {
        for (event in listOf("unused", "expired", "pause", "disconnected", "closed", "cancel")) {
            val f = VoiceFixture()
            val review = f.wakeReview()
            f.send = { request ->
                when (event) {
                    "expired" -> f.clock += ReviewedVoice.Session.PREFLIGHT_MS + 1
                    "pause" -> f.session.pause()
                    "disconnected" -> f.connected = false
                    "closed" -> f.session.close()
                    "cancel" -> f.session.stopWaiting()
                }
                if (event != "unused") assertThrows(IllegalStateException::class.java) { request.consume() }
                JSONObject("""{"ok":true}""")
            }
            f.session.confirm(review)
            assertEquals(1, f.requests.size)
            assertThrows(IllegalStateException::class.java) { f.requests.single().consume() }
            assertNotEquals(VoiceNotice.Wake, f.state.notice)
            f.session.confirm(review)
            assertEquals(1, f.requests.size)
        }
    }

    @Test fun uncertainWritesRequireRefreshAndNeverResend() = runBlocking<Unit> {
        for (event in listOf("empty", "negative", "malformed", "owner", "echo", "exception", "late",
            "mismatch", "pause", "unreadable", "wrong-route")) {
            val f = VoiceFixture()
            val review = f.wakeReview()
            f.send = { request ->
                val applied = f.confirmWake(request)
                when (event) {
                    "empty" -> JSONObject()
                    "negative" -> JSONObject("""{"ok":true,"applied":false}""")
                    "malformed" -> JSONObject("""{"ok":"true"}""")
                    "owner" -> JSONObject("""{"accountId":"other","ok":true}""")
                    "echo" -> JSONObject("""{"ok":true,"triggers":["Other"]}""")
                    "exception" -> error("Lost fictional reply")
                    "late" -> { f.session.stopWaiting(); applied }
                    "mismatch" -> { f.replies[VoiceRead.Wake] = JSONObject("""{"triggers":[]}"""); applied }
                    "pause" -> { f.session.pause(); f.session.resume(); applied }
                    "unreadable" -> { f.replies[VoiceRead.Wake] = JSONObject(); applied }
                    else -> { f.replies[VoiceRead.Routing] = JSONObject("""{"mode":"different"}"""); applied }
                }
            }
            f.session.confirm(review)
            assertEquals(event, VoiceNotice.Unconfirmed, f.state.notice)
            assertTrue(f.state.stale)
            assertFalse(f.state.editable(f.owner))
            f.session.confirm(review)
            f.session.review(f.draft)
            assertNull(f.state.review)
            f.session.refresh(discard = true)
            assertEquals(event, 1, f.requests.size)
        }
    }

    @Test fun newHashAloneCannotConfirmAnUnappliedOrConflictingPatch() = runBlocking<Unit> {
        for (event in listOf("unchanged", "different", "missing", "same-hash", "extra", "invalid", "rejected")) {
            val f = VoiceFixture()
            f.open(VoiceArea.Speech)
            f.field(VoiceField.Auto, "always")
            f.send = {
                it.consume()
                if (event != "unchanged") f.source.getJSONObject("tts").put("auto", "always")
                f.config.put("hash", "v2")
                when (event) {
                    "different" -> f.config.put("hash", "v3")
                    "missing" -> f.config.remove("hash")
                    "same-hash" -> f.config.put("hash", "v1")
                    "extra" -> f.source.getJSONObject("tts").remove("provider")
                    "invalid" -> f.config.put("valid", false)
                }
                if (event == "rejected") JSONObject("""{"valid":false,"hash":"v2"}""")
                else JSONObject("""{"ok":true,"hash":"v2"}""")
            }
            f.session.confirm(f.approved())
            assertEquals(event, VoiceNotice.Unconfirmed, f.state.notice)
            assertEquals(1, f.requests.size)
        }
    }

    @Test fun liveAcknowledgmentCannotOverrideAnotherSessionsVoice() = runBlocking<Unit> {
        for (event in listOf("voice", "provider", "sessionId", "model", "readback")) {
            val f = VoiceFixture()
            f.open(VoiceArea.Live)
            f.text("cedar")
            f.send = {
                it.consume()
                val reply = JSONObject("""{"ok":true,"voice":"cedar"}""")
                if (event != "readback") {
                    f.replies.getValue(VoiceRead.Live).put("voice", "cedar")
                    reply.put(event, "other")
                }
                reply
            }
            f.session.confirm(f.approved())
            assertEquals(VoiceNotice.Unconfirmed, f.state.notice)
        }
    }
}
