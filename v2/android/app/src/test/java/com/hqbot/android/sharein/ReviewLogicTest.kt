package com.hqbot.android.sharein

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReviewLogicTest {
    private val maple = Recipient("maple", "Maple")
    private val ivy = Recipient("ivy", "Ivy", hasDraft = true)
    private val notes = Recipient("ivy", "Ivy", "Case/07:Field", "Field notes", hasDraft = true)
    private val roster = listOf(maple, ivy, notes)
    private val destinations = Destinations(roster)
    private val link = "https://maple.example/field?day=2#ivy"
    private val photos = List(2) { SharedFile("garden.jpg", "image/jpeg") }

    private fun newReview(text: String = link, count: Int = photos.size) = ReviewSession(ReviewState(text, count))

    private fun ReviewSession.confirm(
        revision: Long = state.revision,
        current: () -> Boolean = { true },
        onInsert: (ShareSelection) -> Boolean,
    ) = this.insert(revision, { roster }, current, onInsert)

    @Test
    fun cancelThenReopenStartsFreshAndOnlyTheReviewedRetryReachesTheParent() {
        val first = newReview()
        val calls = mutableListOf<ShareSelection>()
        var cancels = 0
        first.choose(maple, destinations)
        first.edit("First review")
        first.include(0, false)
        first.cancel { cancels++ }
        first.cancel { cancels++ }
        first.confirm { calls.add(it) }
        assertEquals(1, cancels)
        assertTrue(calls.isEmpty())

        val retry = newReview()
        assertNull(retry.state.recipient)
        assertEquals(link, retry.state.text)
        assertEquals(listOf(0, 1), retry.state.included)
        retry.choose(ivy, destinations)
        retry.confirm { calls.add(it) }
        retry.confirm { calls.add(it) }
        retry.cancel { cancels++ }
        assertEquals(listOf(ShareSelection(ivy, link, listOf(0, 1))), calls)
        assertEquals(1, cancels)
    }

    @Test
    fun equalNamesAreIndependentlyReversibleAndKeepSourceOrder() {
        assertEquals(photos[0], photos[1])
        val review = newReview()
        review.choose(notes, destinations)
        review.include(0, false)
        review.include(0, false)
        assertEquals(listOf(1), review.state.included)
        review.include(0, true)
        assertEquals(listOf(0, 1), review.state.included)
        review.include(1, false)
        review.include(-1, true)
        review.include(2, true)
        val edited = "  Ivy’s photos\n$link\n"
        review.edit(edited)
        var result: ShareSelection? = null
        review.confirm { result = it; true }
        assertEquals(ShareSelection(notes, edited, listOf(0)), result)
        assertEquals("Case/07:Field", result?.recipient?.chat)
        assertEquals(true, result?.recipient?.hasDraft)
    }

    @Test
    fun requiresAnExplicitDestinationAndSomeTextOrAFile() {
        val review = newReview(" \t\n", 1)
        assertFalse(review.state.ready)
        review.confirm { throw AssertionError("No recipient") }
        review.choose(maple, destinations)
        assertTrue(review.state.ready)
        review.include(0, false)
        assertFalse(review.state.ready)
        review.confirm { throw AssertionError("No content") }
        review.edit(link)
        assertTrue(review.state.ready)
        var result: ShareSelection? = null
        review.confirm { result = it; true }
        assertEquals(ShareSelection(maple, link, emptyList()), result)
        assertEquals("", result?.recipient?.chat)
    }

    @Test
    fun fileOnlyShareKeepsTheExactComposerFileBoundary() {
        val review = newReview("", MAX_FILES)
        review.choose(ivy, destinations)
        review.include(7, false)
        review.include(4, false)
        review.include(4, true)
        review.include(7, true)
        var result: ShareSelection? = null
        review.confirm { result = it; true }
        assertEquals(ShareSelection(ivy, "", (0 until MAX_FILES).toList()), result)

        val oversized = newReview(link, MAX_FILES + 1)
        oversized.choose(maple, destinations)
        assertFalse(oversized.state.ready)
        oversized.confirm { throw AssertionError("Cannot silently remove a file") }
    }

    @Test
    fun textLimitDoesNotSilentlyTrimOrSplitTheLastCharacter() {
        val exact = "m".repeat(199_998) + "🍁"
        val review = newReview("", 0)
        review.choose(maple, destinations)
        review.edit(exact)
        assertEquals(200_000, review.state.text.length)
        assertTrue(review.state.ready)
        review.edit(exact + "x")
        assertEquals(ReviewError.TextLimit, review.state.error)
        assertEquals(exact, review.state.text)
        review.edit("I" + exact.drop(1))
        assertNull(review.state.error)
        assertTrue(review.state.ready)
        val oversized = newReview(exact + "x", 0)
        oversized.choose(maple, destinations)
        assertFalse(oversized.state.ready)
        oversized.confirm { throw AssertionError("Cannot insert over the text limit") }
        oversized.edit(exact)
        assertTrue(oversized.state.ready)
    }

    @Test
    fun searchMatchesBotChatHandleTitleAndStoredIdWithoutRenumbering() {
        assertEquals(roster, destinations.search("  ").map { it.recipient })
        assertEquals(listOf(0, 1), destinations.search("Bot Chat").map { it.index })
        assertEquals(2, destinations.search("  @IVY   notes ").single().index)
        assertEquals(notes, destinations.search("case/07:field").single().recipient)
        assertTrue(destinations.search("Maple notes").isEmpty())
        val review = newReview()
        review.choose(notes, destinations)
        review.search("Ivy", destinations)
        assertEquals(notes, review.state.recipient)
        review.search("Maple", destinations)
        assertNull(review.state.recipient)
        review.choose(notes, destinations)
        assertFalse(review.state.ready)
        review.search("", destinations)
        assertNull(review.state.recipient)
    }

    @Test
    fun similarDestinationsStayDistinctAndAmbiguousRoutesCannotBeChosen() {
        val lower = notes.copy(chat = "case/07:field")
        val mapleNotes = notes.copy(profile = maple.profile, name = maple.name)
        val rows = Destinations(listOf(notes, lower, mapleNotes))
        assertTrue(rows.find(notes)?.detail != rows.find(lower)?.detail)
        assertEquals(mapleNotes, rows.search("Maple field").single().recipient)
        assertNull(Destinations(listOf(notes, notes.copy(hasDraft = false))).find(notes))
        assertEquals("Bot Chat", Destinations(listOf(ivy.copy(title = ""))).search("").single().detail)
        val namedBot = Destinations(listOf(ivy.copy(title = "Weekly priorities")))
        assertEquals("Bot Chat · Weekly priorities", namedBot.search("Weekly").single().detail)
        assertEquals(ivy.chat, namedBot.search("").single().recipient.chat)
        val untitled = notes.copy(title = "")
        assertEquals(notes.chat, Destinations(listOf(untitled)).find(untitled)?.heading)
    }

    @Test
    fun olderActionsStayInvalidEvenIfTheSameSelectionReturns() {
        val review = newReview()
        review.choose(maple, destinations)
        val before = review.state.revision
        review.choose(ivy, destinations)
        review.choose(maple, destinations)
        review.confirm(before) { throw AssertionError("Earlier recipient action") }
        val files = review.state.revision
        review.include(1, false)
        review.include(1, true)
        review.confirm(files) { throw AssertionError("Earlier attachment action") }
        val text = review.state.revision
        review.edit("Changed")
        review.edit(link)
        review.confirm(text) { throw AssertionError("Earlier message action") }
        assertTrue(review.state.ready)
        assertNull(review.state.error)
    }

    @Test
    fun checkingAuthorizationCannotCommitAnEditOrCancelThatHappenedDuringTheCheck() {
        val review = newReview()
        review.choose(ivy, destinations)
        var attempts = 0
        review.confirm(current = { review.edit("Changed during review"); true }) { attempts++; true }
        assertEquals(0, attempts)
        assertEquals("Changed during review", review.state.text)
        var cancels = 0
        review.confirm(current = { review.cancel { cancels++ }; true }) { attempts++; true }
        review.confirm { attempts++; true }
        assertEquals(0, attempts)
        assertEquals(1, cancels)
    }

    @Test
    fun changedOrRemovedDestinationRequiresAnotherDeliberateChoice() {
        val review = newReview()
        review.choose(notes, destinations)
        val changed = notes.copy(hasDraft = false)
        var visible = roster
        var attempts = 0
        review.insert(
            revision = review.state.revision,
            recipients = { visible },
            current = { visible = listOf(changed); true },
            onInsert = { attempts++; true },
        )
        assertEquals(0, attempts)
        assertEquals(ReviewError.DestinationChanged, review.state.error)
        assertNull(review.state.recipient)
        review.choose(changed, Destinations(visible))
        assertTrue(review.state.ready)
        review.refresh(Destinations(listOf(ivy)))
        assertNull(review.state.recipient)
        assertFalse(review.state.ready)
    }

    @Test
    fun emptyOrReplacedRosterCannotRedirectTheShareToASimilarlyNamedChat() {
        val review = newReview()
        val empty = Destinations(emptyList())
        review.choose(notes, empty)
        assertNull(review.state.recipient)
        review.choose(notes, destinations)
        val otherBot = notes.copy(profile = maple.profile)
        val otherChat = notes.copy(chat = notes.chat.lowercase())
        review.insert(
            revision = review.state.revision,
            recipients = { listOf(otherBot, otherChat) },
            current = { true },
            onInsert = { throw AssertionError("The exact destination disappeared") },
        )
        assertNull(review.state.recipient)
        assertEquals(ReviewError.DestinationChanged, review.state.error)
        assertEquals(link, review.state.text)
        assertEquals(listOf(0, 1), review.state.included)
    }

    @Test
    fun expiredOpeningCannotBeRevivedByANewerAccount() {
        val review = newReview()
        review.choose(maple, destinations)
        var attempts = 0
        review.confirm(current = { false }) { attempts++; true }
        assertEquals(ReviewError.Expired, review.state.error)
        review.choose(ivy, destinations)
        review.confirm { attempts++; true }
        assertEquals(0, attempts)
        assertFalse(review.state.ready)
        var cancelled = false
        review.cancel { cancelled = true }
        assertTrue(cancelled)
    }

    @Test
    fun rejectionPreservesEditsAndRequiresANewTapEvenOnRepeatedFailure() {
        val review = newReview()
        review.choose(notes, destinations)
        review.include(1, false)
        review.edit("Ivy\n$link")
        val attempts = mutableListOf<ShareSelection>()
        repeat(2) {
            val revision = review.state.revision
            review.confirm(revision) { attempts.add(it); false }
            review.confirm(revision) { attempts.add(it); true }
            assertEquals(ReviewError.Rejected, review.state.error)
            assertTrue(review.state.ready)
        }
        review.confirm { attempts.add(it); true }
        assertEquals(List(3) { ShareSelection(notes, "Ivy\n$link", listOf(0)) }, attempts)
    }

    @Test
    fun retryRechecksAuthorizationAndKeepsTheOriginalReview() {
        val review = newReview()
        review.search("Ivy", destinations)
        review.choose(ivy, destinations)
        review.include(0, false)
        var active = true
        var checks = 0
        val current = { checks++; active }
        review.confirm(current = current) { false }
        active = false
        review.confirm(current = current) { throw AssertionError("Expired after the first attempt") }
        assertEquals(2, checks)
        assertEquals(ReviewError.Expired, review.state.error)
        assertEquals("Ivy", review.state.query)
        assertEquals(ivy, review.state.recipient)
        assertEquals(listOf(1), review.state.included)
    }

    @Test
    fun reentrantCallbacksAndDisposalCannotDuplicateAnInsertion() {
        val review = newReview()
        review.choose(ivy, destinations)
        var inserts = 0
        var cancels = 0
        review.confirm(current = {
            review.confirm { inserts++; true }
            true
        }) {
            inserts++
            review.confirm { inserts++; true }
            review.cancel { cancels++ }
            true
        }
        review.confirm { inserts++; true }
        assertEquals(1, inserts)
        assertEquals(0, cancels)
        val disposed = newReview()
        disposed.choose(maple, destinations)
        disposed.close()
        disposed.confirm { inserts++; true }
        disposed.cancel { cancels++ }
        assertEquals(1, inserts)
        assertEquals(0, cancels)
    }

    @Test
    fun uncertainOutcomeBlocksAccidentalRetry() {
        val review = newReview()
        review.choose(maple, destinations)
        review.confirm { error("No confirmation") }
        assertEquals(ReviewError.Unconfirmed, review.state.error)
        var attempts = 0
        review.confirm { attempts++; true }
        assertEquals(0, attempts)
        assertFalse(review.state.ready)
    }
}
