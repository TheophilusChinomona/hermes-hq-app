package com.hqbot.android.suggestions

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SuggestionSessionTest {
    @Test fun foregroundReadsNeverDispatchAChoiceAndRegistrationIsExplicitAndOncePerOwner() = runBlocking<Unit> {
        val store = SuggestionStore()
        val chat = StudioChat(store = store)
        chat.session.refresh()
        chat.session.refresh()
        assertEquals(listOf("$PLUGIN/status", STATES_PATH, STATES_PATH), chat.api.requests.map { it.path })
        assertTrue(chat.api.requests.all { it.method == "GET" && it.profile == "otto" && it.body == null })
        chat.session.announceCards()
        chat.reconnect()
        chat.session.announceCards()
        val second = StudioChat(api = chat.api, store = store)
        second.session.announceCards()
        assertEquals(listOf(Request("PUT", "$PLUGIN/cards", "otto", null)), chat.api.requests.filter { it.method != "GET" })
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun reviewBackDraftAndOpenNeverSendOrReplaceComposerText() = runBlocking<Unit> {
        val chat = StudioChat()
        val canceled = chat.review()
        chat.session.cancel(canceled)
        chat.session.confirm(canceled)
        val token = chat.review()
        assertNull(chat.session.review(chat.deck, chat.task))
        var draft = "Keep Friday open."
        assertFalse(chat.session.draft(token) { false })
        assertFalse(chat.session.draft(token) { error("Draft storage unavailable") })
        assertEquals(token, chat.state.review)
        assertTrue(chat.session.draft(token) {
            assertEquals(studio, it.scope)
            draft = it.appendTo(draft)
            true
        })
        assertEquals("Keep Friday open.\n\nWhat would you do for “$TITLE”?", draft)
        assertFalse(draft.contains("[Plan"))
        assertFalse(draft.contains("Hermes HQ"))
        var opened: SuggestionScope? = null
        chat.session.open(chat.deck) { opened = it }
        assertEquals(studio, opened)
        chat.session.confirm(token)
        assertTrue(chat.api.prompts.isEmpty())
        assertTrue(chat.api.requests.isEmpty())
    }

    @Test fun startUsesOnlyReviewedWorkAndDoesNotRetryALostSecondaryReceipt() = runBlocking<Unit> {
        val saved = LocalDecisions()
        val chat = StudioChat(store = saved.store())
        chat.api.intercept = { if (it.path.endsWith("/start")) error("Fixture transport interrupted") else null }
        val review = chat.review()
        assertTrue(chat.api.requests.isEmpty())
        chat.session.confirm(review)
        assertEquals(SuggestionStatus.STARTED, chat.status)
        assertEquals(SuggestionStatus.STARTED, chat.submissions.single().status)
        assertEquals("studio-turn", chat.submissions.single().admissionId)
        assertEquals(TITLE, chat.submissions.single().title)
        assertEquals(startText(chat.task), chat.api.prompts.single().getString("text"))
        assertEquals(listOf("$PLUGIN/tasks/$TASK_ID/start"), chat.api.posts.map { it.path })
        chat.session.confirm(review)
        chat.session.refresh()
        assertNull(chat.session.review(chat.deck, chat.task))
        val reopened = StudioChat(api = chat.api, store = saved.store())
        reopened.session.refresh()
        assertEquals(SuggestionStatus.STARTED, reopened.status)
        assertEquals(1, chat.api.posts.size)
        assertEquals(1, chat.api.prompts.size)
        val snapshot = saved.files.values.single()
        for (text in listOf(TITLE, PITCH, "workshop times", "studio-turn", "Hermes HQ", "open-studio", "otto")) {
            assertFalse(snapshot.contains(text))
        }
    }

    @Test fun replayingTheSameRowsWhileSavingTheReceiptDoesNotStopReconciliation() = runBlocking<Unit> {
        val chat = StudioChat()
        var recomposed = false
        chat.api.intercept = { request ->
            if (request.path == STATES_PATH && chat.submissions.isNotEmpty()) {
                recomposed = true
                chat.update()
            }
            null
        }
        chat.start()
        assertTrue(recomposed)
        assertEquals(SuggestionStatus.STARTED, chat.status)
        assertEquals(1, chat.api.prompts.size)
        assertEquals(listOf("$PLUGIN/tasks/$TASK_ID/start"), chat.api.posts.map { it.path })
    }

    @Test fun acceptedIfThePluginAlreadySawTheStartSendsNoExtraPost() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.api.submit = {
            chat.api.states.put(TASK_ID, "started")
            fields("status" to "streaming")
        }
        chat.start()
        assertEquals(SuggestionStatus.STARTED, chat.status)
        assertEquals(1, chat.api.prompts.size)
        assertTrue(chat.api.posts.isEmpty())
    }

    @Test fun missingOrAmbiguousAdmissionCannotBecomeAnotherStartAfterRestart() = runBlocking<Unit> {
        for (reply in listOf<JSONObject?>(
            null, JSONObject(), fields("status" to "unknown"), fields("status" to "started"),
            fields("status" to "streaming", "profile" to "wren"),
            fields("status" to "started", "admission_id" to "turn", "ref" to fields("session_id" to "wrong")),
            fields("status" to "accepted", "input_id" to "another"),
            fields("status" to "started", "admission_id" to "other", "ref" to
                fields("session_id" to studio.runtimeSessionId!!, "profile_id" to "wren")),
            fields("status" to "queued", "profile_id" to "wren"),
            fields("status" to "queued", "ref" to fields("session_id" to studio.runtimeSessionId!!,
                "profile_id" to JSONObject.NULL)),
        )) {
            val saved = LocalDecisions()
            val chat = StudioChat(store = saved.store())
            chat.api.submit = { reply ?: error("No reply in the fixture") }
            chat.start()
            assertEquals(SuggestionStatus.UNCONFIRMED, chat.status)
            assertEquals(SuggestionStatus.UNCONFIRMED, chat.submissions.single().status)
            assertEquals(TITLE, chat.submissions.single().title)
            val resume = StudioChat(api = chat.api, store = saved.store())
            resume.session.refresh()
            assertEquals(SuggestionStatus.UNCONFIRMED, resume.status)
            assertNull(resume.session.review(resume.deck, resume.task))
            assertTrue(chat.api.posts.isEmpty())
            assertEquals(1, chat.api.prompts.size)
            chat.api.states.put(TASK_ID, "started")
            resume.session.refresh()
            assertEquals(SuggestionStatus.STARTED, resume.status)
        }
    }

    @Test fun aDefinitiveRefusalRequiresAnotherReview() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.api.submit = { fields("status" to "rejected") }
        val token = chat.review()
        chat.session.confirm(token)
        assertEquals(SuggestionStatus.PENDING, chat.status)
        assertNull(chat.state.review)
        chat.session.confirm(token)
        assertEquals(1, chat.api.prompts.size)
        assertTrue(chat.api.posts.isEmpty())
    }

    @Test fun incompatibleGatewayNeverTriggersATrialSendOnAnotherProtocol() = runBlocking<Unit> {
        for (wire in SuggestionProtocol.entries) {
            val chat = StudioChat()
            chat.binding = chat.binding.copy(protocol = wire)
            chat.update()
            chat.api.submit = { error("Unexpected parameter") }
            chat.start()
            chat.reconnect()
            chat.session.refresh()
            assertEquals(SuggestionStatus.UNCONFIRMED, chat.status)
            val sent = chat.api.prompts.single()
            assertEquals(wire == SuggestionProtocol.CANONICAL, sent.has("input_id"))
            assertEquals(wire == SuggestionProtocol.AUTHORITY, sent.has("submission_id"))
            assertTrue(chat.api.posts.isEmpty())
        }
    }

    @Test fun queuedIsNotStartedAndADeletionNeedsAnExplicitCurrentReceipt() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.binding = chat.binding.copy(running = true)
        chat.update()
        chat.api.submit = { fields("status" to "queued", "admission_id" to "queue-a") }
        chat.start()
        assertTrue(chat.api.prompts.single().getBoolean("queued"))
        assertTrue(chat.api.posts.isEmpty())
        assertEquals(SuggestionStatus.QUEUED, chat.status)
        chat.session.refresh()
        chat.session.queueRemoved(TASK_ID, chat.binding.generation + 1)
        assertEquals(SuggestionStatus.QUEUED, chat.status)
        chat.session.queueRemoved(TASK_ID, chat.binding.generation)
        assertEquals(SuggestionStatus.PENDING, chat.status)
        assertEquals(1, chat.api.prompts.size)
    }

    @Test fun offlineHideSurvivesRestartAndUndoAndRefreshNeverReplayIt() = runBlocking<Unit> {
        val local = LocalDecisions()
        val offline = StudioChat(store = local.store(), online = false)
        assertFalse(offline.state.canStart)
        val token = offline.review()
        offline.session.confirm(token)
        offline.session.cancel(token)
        offline.hide()
        assertEquals(SuggestionStatus.HIDDEN_HERE, offline.status)
        assertTrue(offline.api.requests.isEmpty())
        val restored = StudioChat(api = offline.api, store = local.store(), online = false)
        assertEquals(SuggestionStatus.HIDDEN_HERE, restored.status)
        restored.reconnect()
        restored.session.refresh()
        assertEquals(SuggestionStatus.HIDDEN_HERE, restored.status)
        restored.undo()
        assertEquals(SuggestionStatus.PENDING, restored.status)
        restored.session.refresh()
        assertTrue(offline.api.posts.isEmpty())
        assertTrue(offline.api.prompts.isEmpty())
        assertEquals(SuggestionStatus.PENDING, StudioChat(store = local.store()).status)
    }

    @Test fun sharingALocalHideRequiresAnotherTapAndSupportedUndoRestoresOnlyAfterAck() = runBlocking<Unit> {
        val chat = StudioChat(online = false)
        chat.hide()
        chat.reconnect()
        chat.session.refresh()
        assertTrue(chat.api.posts.isEmpty())
        chat.session.shareHide(chat.deck, chat.task)
        assertEquals(SuggestionStatus.HIDDEN, chat.status)
        assertEquals(TASK_ID, chat.state.undoId)
        chat.api.intercept = {
            if (it.path.endsWith("/unhide")) assertEquals(SuggestionStatus.HIDDEN, chat.status)
            null
        }
        chat.undo()
        assertEquals(SuggestionStatus.PENDING, chat.status)
        assertEquals(listOf("$PLUGIN/tasks/$TASK_ID/hide", "$PLUGIN/tasks/$TASK_ID/unhide"), chat.api.posts.map { it.path })
        assertTrue(chat.api.requests.all { it.body == null && it.profile == "otto" })
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun anOlderPluginCannotUnhideAndOmissionDoesNotRestoreItsHiddenCard() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.api.version = "0.7.9"
        chat.hide()
        assertNull(chat.state.undoId)
        chat.undo()
        chat.api.states.remove(TASK_ID)
        chat.session.refresh()
        assertEquals(SuggestionStatus.HIDDEN, chat.status)
        assertEquals(1, chat.api.posts.size)
    }

    @Test fun fiveSecondOfferHonorsAnExtendedAccessibilityWindow() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.hide()
        chat.now += 4_999L
        chat.session.tick()
        assertEquals(TASK_ID, chat.state.undoId)
        chat.now++
        chat.session.tick()
        assertNull(chat.state.undoId)
        chat.undo()
        assertEquals(1, chat.api.posts.size)
        val accessible = StudioChat()
        accessible.session.hide(accessible.deck, accessible.task, undoMillis = 30_000L)
        accessible.now += 20_000L
        accessible.session.tick()
        accessible.undo()
        assertEquals(SuggestionStatus.PENDING, accessible.status)
    }

    @Test fun conflictingAndExpiredUnhideReceiptsStayInert() = runBlocking<Unit> {
        for (status in listOf("expired", "started", "incomplete")) {
            val chat = StudioChat()
            chat.hide()
            chat.api.intercept = {
                if (it.path.endsWith("/unhide")) fields("ok" to true, "task" to fields("status" to status)) else null
            }
            chat.undo()
            assertEquals(stateOf(status) ?: SuggestionStatus.HIDDEN, chat.status)
            assertNull(chat.session.review(chat.deck, chat.task))
            assertTrue(chat.api.prompts.isEmpty())
        }
    }

    @Test fun remoteUndoCanOnlyRestoreASettledHideWithEnoughEvidence() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.hide()
        chat.api.states.remove(TASK_ID)
        chat.api.partial = true
        chat.session.refresh()
        assertEquals(SuggestionStatus.HIDDEN, chat.status)
        chat.api.states.put(TASK_ID, "pending")
        chat.session.refresh()
        assertEquals(SuggestionStatus.PENDING, chat.status)
        chat.api.partial = false
        chat.hide()
        chat.api.states.remove(TASK_ID)
        chat.session.refresh()
        assertEquals(SuggestionStatus.PENDING, chat.status)
        assertEquals(2, chat.api.posts.size)
    }

    @Test fun storageIsPerAccountBotAndDemoAndMalformedRecordsFailClosed() = runBlocking<Unit> {
        val saved = LocalDecisions()
        val chat = StudioChat(store = saved.store(), online = false)
        chat.hide()
        val key = SuggestionStore.storageKey(studio)
        assertEquals(key, SuggestionStore.storageKey(studio.copy(sessionId = "new-chat", runtimeSessionId = null)))
        for (other in listOf(studio.copy(profile = "ivy"), studio.copy(accountId = "art-club"), studio.copy(demo = true))) {
            assertFalse(key == SuggestionStore.storageKey(other))
            assertNull(saved.store().ledger(other)[TASK_ID])
        }
        saved.files[key] = "wrong-owner\nHIDDEN $TASK_ID"
        val broken = StudioChat(store = saved.store())
        assertFalse(broken.state.canChange)
        broken.start()
        assertTrue(broken.api.prompts.isEmpty())
        assertTrue(broken.api.requests.isEmpty())
    }

    @Test fun storageFailureBeforeSendingDoesNotLoseTheDuplicateGuard() = runBlocking<Unit> {
        val local = LocalDecisions()
        val chat = StudioChat(store = local.store())
        local.refusing = true
        chat.start()
        assertTrue(chat.api.prompts.isEmpty())
        assertTrue(chat.api.posts.isEmpty())
        assertFalse(chat.state.canStart)
    }

    @Test fun losingStorageAfterAdmissionStillNotifiesTheChatAndDoesNotRepeatTheSend() = runBlocking<Unit> {
        val local = LocalDecisions()
        val chat = StudioChat(store = local.store())
        chat.api.submit = {
            local.refusing = true
            fields("status" to "streaming")
        }
        chat.start()
        assertEquals(SuggestionStatus.STARTED, chat.submissions.single().status)
        assertEquals(SuggestionStatus.STARTED, chat.status)
        assertFalse(chat.state.canChange)
        local.refusing = false
        val restored = StudioChat(api = chat.api, store = local.store())
        assertEquals(SuggestionStatus.UNCONFIRMED, restored.status)
        restored.session.refresh()
        assertEquals(SuggestionStatus.STARTED, restored.status)
        assertEquals(1, chat.api.prompts.size)
    }
}
