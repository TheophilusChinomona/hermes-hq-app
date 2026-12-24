package com.hqbot.android.dictation

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class DictationSessionTest {
    private fun DictationSession.start(input: DictationInput = DictationInput.Device, live: Boolean = true): Long {
        val id = requireNotNull(begin(input, live))
        listening(id)
        return id
    }

    @Test fun previewsReplaceEachOtherAndOnlyTheEditedFinalCanBeInserted() {
        val session = DictationSession()
        val id = session.start()
        session.partial(id, "Save a seat")
        session.partial(id, "Save two seats")
        assertEquals("Save two seats", session.state.preview)
        assertNull(session.state.words)
        assertFalse(session.insert(id) { error("Premature insert") })
        assertTrue(session.finishing(id))
        assertFalse(session.finishing(id))
        session.result(id, "  Save two seats for Sunday. ")
        session.partial(id, "late words")
        session.result(id, "duplicate result")
        assertEquals("", session.state.preview)
        assertEquals("Save two seats for Sunday.", session.state.words)
        session.edit(id, "Save two seats for Saturday.")
        var draft = "For the workshop"
        var inserts = 0
        assertTrue(session.insert(id) {
            assertFalse(session.insert(id) { error("Re-entrant insert") })
            inserts++
            draft += "\n$it"
            true
        })
        assertFalse(session.insert(id) { inserts++; true })
        assertEquals(1, inserts)
        assertEquals("For the workshop\nSave two seats for Saturday.", draft)
        assertEquals(DictationPhase.Closed, session.state.phase)
        assertNull(session.state.words)
    }

    @Test fun rejectingAChangedDraftKeepsWordsForSelectionButNeverRetries() {
        val session = DictationSession()
        val id = session.start()
        session.result(id, "Keep the yellow kite.")
        var attempts = 0
        assertFalse(session.insert(id) { attempts++; false })
        assertEquals(DictationPhase.Stale, session.state.phase)
        assertEquals("Keep the yellow kite.", session.state.words)
        session.more(id)
        session.edit(id, "replacement")
        assertNull(session.begin(DictationInput.Android, true))
        assertFalse(session.insert(id) { attempts++; true })
        assertEquals(1, attempts)
    }

    @Test fun interruptionLeavesOnlyAnExplicitlyRecoverablePreview() {
        val session = DictationSession()
        val id = session.start(DictationInput.Android)
        session.partial(id, "The paper kite")
        session.fail(id, DictationNote.Interrupted)
        session.result(id, "a late final")
        assertEquals(DictationPhase.Partial, session.state.phase)
        assertFalse(session.state.canInsert)
        assertNull(session.state.words)
        session.usePartial(id)
        assertEquals("The paper kite", session.state.words)
        assertTrue(session.state.canInsert)
        session.edit(id, "  ")
        assertFalse(session.state.canInsert)
    }

    @Test fun cancellationInvalidatesEveryCallbackEvenAfterAnotherTakeStarts() {
        val session = DictationSession()
        val cancelled = requireNotNull(session.begin(DictationInput.Device, true))
        assertNull(session.begin(DictationInput.Test, false))
        session.discardTake(cancelled)
        val current = session.start()
        session.listening(cancelled)
        session.partial(cancelled, "old")
        session.fail(cancelled, DictationNote.Denied)
        session.result(cancelled, "late")
        assertFalse(session.finishing(cancelled))
        assertEquals(DictationPhase.Listening, session.state.phase)
        assertEquals("", session.state.preview)
        session.partial(current, "new")
        session.close()
        session.result(current, "new final")
        assertFalse(session.insert(current) { error("Dismissed") })
        assertEquals(DictationState(id = current + 1, phase = DictationPhase.Closed), session.state)
    }

    @Test fun anotherTakeKeepsReviewedEditsThroughDeniedPermissionOfflineRetryAndCancellation() {
        val session = DictationSession()
        val first = session.start()
        session.result(first, "A blue paper kite.")
        session.edit(first, "A green paper kite.\n")
        session.more(first)
        val failed = session.start(DictationInput.Android)
        session.fail(failed, DictationNote.Network)
        assertEquals(DictationNote.Network, session.state.note)
        assertEquals(DictationPhase.Ready, session.state.phase)
        val denied = requireNotNull(session.begin(DictationInput.Test, false))
        session.fail(denied, DictationNote.Denied)
        val cancelled = session.start()
        session.partial(cancelled, "discard this")
        session.discardTake(cancelled)
        session.returnToReview()
        assertEquals("A green paper kite.\n", session.state.words)
        session.more(session.state.id)
        val retry = session.start()
        session.result(retry, "Use a silver ribbon.")
        assertEquals("A green paper kite.\nUse a silver ribbon.", session.state.words)
    }

    @Test fun localRecognitionNeedsNoGatewayAndNeverChoosesAnOnlineFallback() {
        val offline = DictationSupport(device = true, android = false, hermes = false, permission = true)
        assertNull(offline.problem(DictationInput.Device))
        assertEquals(DictationNote.MissingService, offline.problem(DictationInput.Android))
        assertEquals(DictationNote.Disconnected, offline.problem(DictationInput.Hermes))
        val androidOnly = offline.copy(device = false, android = true)
        assertEquals(DictationNote.MissingLocal, androidOnly.problem(DictationInput.Device))
        assertNull(androidOnly.problem(DictationInput.Android))
        assertNull(offline.copy(device = false).problem(DictationInput.Test))
        assertEquals(DictationNote.Denied, offline.copy(permission = false).problem(DictationInput.Device))
        assertEquals(DictationNote.Muted, offline.copy(muted = true).problem(DictationInput.Test))
    }

    @Test fun onlyAStoppedHermesClipCanRequestOneTranscription() {
        val session = DictationSession()
        val id = session.start(DictationInput.Hermes)
        assertFalse(session.state.liveWords)
        assertFalse(session.clipReady(id))
        assertFalse(session.requestTranscript(id))
        session.result(id, "unrequested")
        assertNull(session.state.words)
        assertTrue(session.finishing(id))
        assertTrue(session.clipReady(id))
        assertFalse(session.clipReady(id))
        assertFalse(session.state.canInsert)
        assertTrue(session.requestTranscript(id))
        assertFalse(session.requestTranscript(id))
        session.discardTake(id)
        session.result(id, "late upload response")
        assertNull(session.state.words)
        val next = session.start()
        assertFalse(session.clipReady(next))
        assertFalse(session.requestTranscript(next))
    }

    @Test fun testsCannotBecomeRecordingsOrWords() {
        val session = DictationSession()
        val id = session.start(DictationInput.Test)
        session.partial(id, "no")
        session.result(id, "no")
        assertFalse(session.clipReady(id))
        session.tested(id, true)
        assertEquals(DictationNote.Sound, session.state.note)
        assertEquals("", session.state.preview)
        assertNull(session.state.words)
        assertFalse(session.state.canInsert)
    }

    @Test fun silentOverlongOrInvalidResultsLeaveTheDraftUntouched() {
        for (text in listOf(" \n ", "word\u0000word", "x".repeat(WORD_LIMIT + 1))) {
            val session = DictationSession()
            val id = session.start(live = false)
            session.partial(id, "ignored")
            session.result(id, text)
            assertEquals(DictationPhase.Ready, session.state.phase)
            assertNotNull(session.state.note)
            assertNull(session.state.words)
        }
    }

    @Test fun preferencesOnlyAllowTheLocalPreviewSwitch() {
        for (input in listOf("", "{", "{}", """{"liveWords":"true"}""", " ".repeat(1025))) {
            assertFalse(DictationPreferences.read(input).liveWords)
        }
        val restored = DictationPreferences.read(
            """{"liveWords":true,"source":"Hermes","microphone":17,"approval":true,"transcript":"sample"}"""
        )
        val saved = JSONObject(restored.encode())
        assertEquals(1, saved.length())
        assertEquals(true, saved.get("liveWords"))
    }
}
