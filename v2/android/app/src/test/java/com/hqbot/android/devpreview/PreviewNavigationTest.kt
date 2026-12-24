package com.hqbot.android.devpreview

import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class PreviewNavigationTest {
    private val root = PreviewAddress.sample
    private val next = requireNotNull(root.resolve("/walks/cove"))
    private val other = requireNotNull(root.resolve("/walks/point"))
    private val binding = PreviewBinding(root, { error("Sample only") }, { true }, Executor { it.run() })
    private val first = requireNotNull(binding.load(root))
    private val second = requireNotNull(binding.load(next))

    @Test fun loadingLocksNavigationAndStaleDocumentsCannotDriveTheNewPage() {
        val active = PreviewVisit(binding).complete(first)
        val loading = active.follow(first, next)
        assertTrue(loading.loading)
        assertSame(loading, loading.follow(first, other))
        assertSame(loading, loading.request(active.history))
        val updated = loading.complete(second)
        assertEquals(next.pathAndQuery, updated.history.address.pathAndQuery)
        assertSame(updated, updated.follow(first, other))
        assertSame(updated, updated.rendererFailed(first))
        assertSame(updated, updated.complete(null))
        assertTrue(updated.history.canGoBack)
        assertFalse(updated.history.canGoForward)
    }

    @Test fun failedLinkRetainsTheLastPageAndRetryCommitsExactlyOnce() {
        val active = PreviewVisit(binding).complete(first)
        val failure = active.follow(first, next).complete(null)
        assertEquals(PreviewFailure.Read, failure.failure)
        assertFalse(failure.history.canGoBack)
        assertSame(first, failure.document)
        assertSame(failure, failure.follow(first, other))
        assertSame(next, failure.target.address)
        val dismissed = requireNotNull(failure.dismissFailure())
        assertNull(dismissed.failure)
        assertSame(first, dismissed.document)
        assertSame(root, dismissed.history.address)
        val success = failure.request(failure.target).complete(second)
        assertSame(next, success.history.address)
        val back = requireNotNull(success.history.back())
        assertSame(root, back.address)
        assertFalse(back.canGoBack)
    }

    @Test fun failedReloadPreservesForwardHistoryAndRendererFailureDoesNotAutoOpen() {
        val active = PreviewVisit(binding).complete(first).follow(first, next).complete(second)
        val previous = active.request(requireNotNull(active.history.back())).complete(first)
        val failure = previous.request(previous.history).complete(null)
        assertTrue(failure.history.canGoForward)
        val retry = failure.request(failure.target).complete(first)
        assertSame(next, retry.history.forward()?.address)
        assertFalse(retry.history.canGoBack)
        val gone = retry.rendererFailed(first)
        assertEquals(PreviewFailure.Renderer, gone.failure)
        assertNull(gone.document)
        assertFalse(gone.loading)
        assertTrue(gone.history.canGoForward)
        assertSame(root, gone.target.address)
    }

    @Test fun aNewSubmissionClosesTheOldBindingAndStartsWithNoHistory() {
        val owner = PreviewOwner(false, false, { error("Offline") }, { false }, Executor { it.run() })
        val original = requireNotNull(owner.begin(root, false))
        val replacement = requireNotNull(owner.begin(root, false))
        assertFalse(original.binding.active())
        assertTrue(replacement.binding.active())
        assertFalse(replacement.history.canGoBack)
        assertNull(replacement.document)
        owner.close()
        assertFalse(replacement.binding.active())
    }
}
