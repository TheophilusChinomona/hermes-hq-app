package com.hqbot.android.suggestions

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SuggestionRaceTest {
    @Test fun anotherDeviceHandlesTheCardBetweenReviewAndConfirmation() = runBlocking<Unit> {
        for (status in listOf("started", "hidden", "expired", "withdrawn", "completed")) {
            val chat = StudioChat()
            chat.session.refresh()
            val token = chat.review()
            chat.api.states.put(TASK_ID, status)
            chat.session.confirm(token)
            assertEquals(stateOf(status), chat.status)
            assertTrue(chat.api.prompts.isEmpty())
            assertTrue(chat.api.posts.isEmpty())
            assertNull(chat.state.review)
            assertNull(chat.session.review(chat.deck, chat.task))
        }
    }

    @Test fun aPartialPageRequiresMatchingFreshOverviewEvidence() = runBlocking<Unit> {
        for (matching in listOf(false, true)) {
            val chat = StudioChat()
            chat.api.partial = true
            val fresh = card().put("status", "pending")
            if (!matching) fresh.put("action_prompt", "A different plan")
            chat.api.overview = fields("deck_tasks" to rows(fresh))
            chat.start()
            assertTrue(chat.api.requests.any { it.path.endsWith("/overview") })
            assertEquals(if (matching) 1 else 0, chat.api.prompts.size)
            assertEquals(if (matching) SuggestionStatus.STARTED else SuggestionStatus.PENDING, chat.status)
        }
    }

    @Test fun unknownRemoteStateOrAnUnreadableResponseNeverAuthorizesStart() = runBlocking<Unit> {
        for (payload in listOf(fields("states" to fields(TASK_ID to "unrecognized")),
            fields("states" to rows()), fields("ok" to false), fields("profile" to "ivy", "states" to fields()))) {
            val chat = StudioChat()
            chat.api.overview = fields("deck_tasks" to rows(card().put("status", "pending")))
            chat.api.intercept = { if (it.path == STATES_PATH) payload else null }
            chat.start()
            assertTrue(chat.api.prompts.isEmpty())
            assertTrue(chat.api.posts.isEmpty())
            assertFalse(chat.state.busy)
        }
    }

    @Test fun pluginReadOnlyAndProtectedRepliesDoNotAdvertiseOrSend() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.api.intercept = {
            if (it.path == "$PLUGIN/status") fields("read_only" to true, "version" to "0.8.0") else null
        }
        chat.session.announceCards()
        chat.session.refresh()
        chat.hide()
        chat.start()
        assertFalse(chat.state.canChange)
        assertTrue(chat.api.requests.all { it.method == "GET" })
        assertTrue(chat.api.prompts.isEmpty())
        val protectedChat = StudioChat(entry = card().put("read_only", true))
        protectedChat.session.announceCards()
        assertTrue(protectedChat.api.requests.isEmpty())
    }

    @Test fun newerDeckOrRevisedWordingRequiresAnotherReview() = runBlocking<Unit> {
        val chat = StudioChat()
        val oldReview = chat.review()
        val revised = parsed(entry = card().put("action_prompt", "Review Wren’s notes first."))
        chat.session.setReplies(listOf(revised))
        chat.session.confirm(oldReview)
        assertNull(chat.state.review)
        assertNull(chat.session.review(chat.deck, chat.task))
        val second = requireNotNull(chat.session.review(revised, revised.tasks.single()))
        val fresh = parsed(entry = card("pt-sign", "Compare signs"), call = "deck-2", reply = "new-reply")
        chat.session.setReplies(listOf(revised, fresh))
        chat.session.confirm(second)
        assertEquals(fresh, chat.state.deck)
        chat.session.setReplies(listOf(revised))
        assertNull(chat.state.deck)
        assertTrue(chat.api.requests.isEmpty())
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun conflictingCopiesOfOneCallCanBeReadButCannotAct() = runBlocking<Unit> {
        val chat = StudioChat()
        val changed = parsed(entry = card(title = "Rewrite the agenda"))
        chat.session.setReplies(listOf(chat.deck, changed))
        assertFalse(chat.state.canChange)
        chat.session.hide(changed, changed.tasks.single())
        val token = requireNotNull(chat.session.review(changed, changed.tasks.single()))
        chat.session.confirm(token)
        assertTrue(chat.api.requests.isEmpty())
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun replayedCompletionCannotReviveAnOlderDeckOrDisplaceTheNewest() {
        val chat = StudioChat()
        val latest = parsed(entry = card("pt-sign", "Compare signs"), call = "deck-2", reply = "new-reply")
        chat.session.setReplies(listOf(chat.deck, latest, chat.deck))
        assertEquals(latest, chat.state.deck)
        chat.session.setReplies(listOf(latest, chat.deck))
        assertEquals(latest, chat.state.deck)
        chat.session.setReplies(listOf(chat.deck))
        assertNull(chat.state.deck)
    }

    @Test fun aDeadlineReachedDuringTheLastReadStopsBothStartAndHide() = runBlocking<Unit> {
        val deadline = 1_890_000_010_000L
        val chat = StudioChat(entry = card().put("expires_at", deadline / 1000))
        chat.api.intercept = {
            if (it.path == STATES_PATH) chat.now = deadline
            null
        }
        chat.start()
        assertEquals(SuggestionStatus.EXPIRED, chat.status)
        chat.hide()
        assertTrue(chat.api.posts.isEmpty())
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun transcriptAndQueueEvidenceWinEvenIfThePluginStillSaysPending() = runBlocking<Unit> {
        val chat = StudioChat()
        val review = chat.review()
        val queue = listOf(requireNotNull(SuggestionText.queued(studio, startText(chat.task))))
        chat.update(queue)
        assertNull(chat.state.review)
        assertEquals(SuggestionStatus.QUEUED, chat.status)
        chat.session.confirm(review)
        chat.update()
        assertEquals(SuggestionStatus.PENDING, chat.status)
        chat.update(listOf(SuggestionDecision(studio, TASK_ID, SuggestionStatus.STARTED)))
        chat.api.states.put(TASK_ID, "hidden")
        chat.session.refresh()
        chat.update()
        assertEquals(SuggestionStatus.STARTED, chat.status)
        assertNull(chat.session.review(chat.deck, chat.task))
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun readOnlyUnreadyAndInactiveConnectionsHaveNoMutationPath() = runBlocking<Unit> {
        val chat = StudioChat(writable = false)
        chat.session.announceCards()
        chat.hide()
        val token = chat.review()
        assertFalse(chat.session.draft(token) { error("Must not insert") })
        chat.session.confirm(token)
        chat.session.cancel(token)
        assertFalse(chat.state.canChange)
        assertEquals(SuggestionStatus.PENDING, chat.status)
        chat.binding = chat.binding.copy(writable = true, ready = false)
        chat.update()
        chat.start()
        chat.hide()
        chat.binding = chat.binding.copy(ready = true, active = false)
        chat.update()
        assertNull(chat.state.deck)
        chat.session.announceCards()
        chat.session.refresh()
        assertTrue(chat.api.requests.isEmpty())
        assertTrue(chat.api.prompts.isEmpty())
    }

    @Test fun staleTransportGenerationAccountProfileOrRuntimeAfterAwaitPreventsSending() = runBlocking<Unit> {
        val changes = listOf<(SuggestionConnection) -> SuggestionConnection>(
            { it.copy(generation = 2L) },
            { it.copy(connected = false) },
            { it.copy(writable = false) },
            { it.copy(active = false) },
            { it.copy(protocol = SuggestionProtocol.SIDECAR) },
            { it.copy(ready = false) },
            { it.copy(api = StudioApi()) },
            { it.copy(api = StudioApi(accountId = "second")) },
            { it.copy(api = StudioApi(profile = "herald")) },
            { it.copy(api = StudioApi(demo = true)) },
            { it.copy(scope = studio.copy(runtimeSessionId = "replacement")) },
            { it.copy(scope = studio.copy(sessionId = "other")) },
        )
        for (change in changes) {
            val chat = StudioChat()
            chat.api.intercept = {
                if (it.path == STATES_PATH) chat.binding = change(chat.binding)
                null
            }
            chat.start()
            assertTrue(chat.api.prompts.isEmpty())
            assertTrue(chat.api.posts.isEmpty())
            assertTrue(chat.submissions.isEmpty())
        }
    }

    @Test fun staleResponseAfterDispatchStaysUnconfirmedAndCannotNotifyTheNewAccount() = runBlocking<Unit> {
        val local = LocalDecisions()
        val chat = StudioChat(store = local.store())
        chat.api.submit = {
            chat.binding = chat.binding.copy(api = StudioApi(accountId = "other"))
            fields("status" to "streaming")
        }
        chat.start()
        assertTrue(chat.api.posts.isEmpty())
        assertTrue(chat.submissions.isEmpty())
        val restored = StudioChat(api = chat.api, store = local.store())
        assertEquals(SuggestionStatus.UNCONFIRMED, restored.status)
        restored.session.refresh()
        assertNull(restored.session.review(restored.deck, restored.task))
        assertEquals(1, chat.api.prompts.size)
    }

    @Test fun onlyOneTapOrWindowCanPassTheSamePreflight() = runBlocking<Unit> {
        withTimeout(5_000L) {
            val store = SuggestionStore()
            val first = StudioChat(store = store)
            val second = StudioChat(api = first.api, store = store)
            val entered = CompletableDeferred<Unit>()
            val release = CompletableDeferred<Unit>()
            first.api.intercept = {
                if (it.path == STATES_PATH && !entered.isCompleted) {
                    entered.complete(Unit)
                    release.await()
                }
                null
            }
            val choice = first.review()
            val otherChoice = second.review()
            val sending = launch { first.session.confirm(choice) }
            entered.await()
            assertTrue(first.state.busy)
            first.session.confirm(choice)
            second.session.confirm(otherChoice)
            assertNull(second.state.review)
            assertTrue(first.api.prompts.isEmpty())
            release.complete(Unit)
            sending.join()
            second.session.confirm(otherChoice)
            first.session.confirm(choice)
            assertEquals(1, first.api.prompts.size)
            assertEquals(SuggestionStatus.STARTED, first.status)
            assertEquals(SuggestionStatus.STARTED, second.status)
        }
    }

    @Test fun staleReviewClosesWhenASecondWindowAlreadyStartedTheTask() = runBlocking<Unit> {
        val store = SuggestionStore()
        val first = StudioChat(store = store)
        val second = StudioChat(api = first.api, store = store)
        val token = second.review()
        first.start()
        second.session.confirm(token)
        assertEquals(1, first.api.prompts.size)
        assertNull(second.state.review)
        assertEquals(SuggestionStatus.STARTED, second.status)
    }

    @Test fun cancellationNeverReplaysThePromptAndReleasesTheStore() = runBlocking<Unit> {
        withTimeout(5_000L) {
            val chat = StudioChat()
            val entered = CompletableDeferred<Unit>()
            chat.api.submit = {
                entered.complete(Unit)
                awaitCancellation()
            }
            val send = launch { chat.start() }
            entered.await()
            send.cancelAndJoin()
            assertFalse(chat.state.busy)
            assertEquals(SuggestionStatus.UNCONFIRMED, chat.status)
            chat.reconnect()
            chat.session.refresh()
            assertNull(chat.session.review(chat.deck, chat.task))
            assertEquals(1, chat.api.prompts.size)
            assertTrue(chat.api.posts.isEmpty())
        }
    }

    @Test fun lostHideAndLostUndoAreReconciledWithReadsOnly() = runBlocking<Unit> {
        val chat = StudioChat()
        chat.api.intercept = {
            if (it.method == "POST") {
                if (it.path.endsWith("/unhide")) chat.api.states.remove(TASK_ID)
                else chat.api.states.put(TASK_ID, "hidden")
                error("Lost response")
            }
            null
        }
        chat.hide()
        assertEquals(SuggestionStatus.HIDE_UNCONFIRMED, chat.status)
        chat.undo()
        assertEquals(SuggestionStatus.HIDE_UNCONFIRMED, chat.status)
        chat.reconnect()
        chat.session.refresh()
        assertEquals(SuggestionStatus.HIDDEN, chat.status)
        assertEquals(1, chat.api.posts.size)
        val second = StudioChat()
        second.hide()
        second.api.intercept = {
            if (it.path.endsWith("/unhide")) {
                second.api.states.remove(TASK_ID)
                error("Lost Undo response")
            }
            null
        }
        second.undo()
        assertEquals(SuggestionStatus.HIDDEN, second.status)
        second.session.refresh()
        assertEquals(SuggestionStatus.PENDING, second.status)
        assertEquals(2, second.api.posts.size)
        assertTrue(second.api.prompts.isEmpty())
    }

    @Test fun unansweredHideStaysLocalAfterRestartUntilAnExplicitNewChoice() = runBlocking<Unit> {
        val saved = LocalDecisions()
        val chat = StudioChat(store = saved.store())
        chat.api.intercept = { if (it.path.endsWith("/hide")) error("Response unavailable") else null }
        chat.hide()
        assertEquals(SuggestionStatus.HIDE_UNCONFIRMED, chat.status)
        val reopened = StudioChat(api = chat.api, store = saved.store())
        assertEquals(SuggestionStatus.HIDE_UNCONFIRMED, reopened.status)
        reopened.api.partial = true
        reopened.session.refresh()
        assertEquals(SuggestionStatus.HIDE_UNCONFIRMED, reopened.status)
        reopened.api.partial = false
        reopened.session.refresh()
        assertEquals(SuggestionStatus.HIDDEN_HERE, reopened.status)
        reopened.undo()
        assertEquals(SuggestionStatus.PENDING, reopened.status)
        assertEquals(1, chat.api.posts.size)
        assertTrue(chat.api.prompts.isEmpty())
    }
}
