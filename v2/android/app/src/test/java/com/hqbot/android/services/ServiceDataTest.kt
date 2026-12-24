package com.hqbot.android.services

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class ServiceDataTest {
    private val original = ServiceStub()
    private var api = original
    private val gateway = ServiceGateway({ api }, "garden")
    private val info = ServiceData<String>()

    @Test fun lateSuccessCannotReplaceRefreshedAccounts() = runBlocking {
        val slow = CompletableDeferred<String>()
        val first = launch(start = CoroutineStart.UNDISPATCHED) { info.load(gateway, "First") { slow.await() } }
        assertTrue(info.loading)
        info.load(gateway, "Second") { "Orchard" }
        slow.complete("Press")
        first.join()
        assertEquals("Orchard", info.value)
        assertFalse(info.loading)
        assertEquals("", info.error)
    }

    @Test fun lateFailureDoesNotRetireTheNewRead() = runBlocking {
        val slow = CompletableDeferred<String>()
        val replacement = CompletableDeferred<String>()
        val first = launch(start = CoroutineStart.UNDISPATCHED) { info.load(gateway, "First") { slow.await() } }
        val second = launch(start = CoroutineStart.UNDISPATCHED) {
            info.load(gateway, "Second") { replacement.await() }
        }
        slow.completeExceptionally(IllegalStateException())
        first.join()
        assertTrue(info.loading)
        assertEquals("", info.error)
        replacement.complete("Gallery")
        second.join()
        assertEquals("Gallery", info.value)
        assertFalse(info.loading)
    }

    @Test fun interruptedOperationKeepsTheRetryControl() = runBlocking {
        info.load(gateway, "Failure") { throw CancellationException() }
        assertFalse(info.loading)
        assertNull(info.value)
        assertTrue(info.error.contains("interrupted"))
        info.retry()
        info.load(gateway, "Failure") { "New list" }
        assertEquals("", info.error)
        assertEquals("New list", info.value)
    }

    @Test fun leavingASectionDoesNotPublishAnInterruption() = runBlocking {
        val slow = CompletableDeferred<String>()
        val request = launch(start = CoroutineStart.UNDISPATCHED) {
            info.load(gateway, "Failure") { slow.await() }
        }
        request.cancelAndJoin()
        assertTrue(request.isCancelled)
        assertEquals("", info.error)
        assertNull(info.value)
    }

    @Test fun sameAccountOnAnotherConnectionRejectsOldReadsAndReviews() = runBlocking<Unit> {
        info.load(gateway, "Failure") {
            api = ServiceStub()
            "Old connection"
        }
        assertNull(info.value)
        assertTrue(info.error.isNotEmpty())
        assertFalse(gateway.writable)
        refused { gateway.request("/api/env") }
        refused { gateway.rpc("vault.remove", obj("id" to "oranges")) }
        assertTrue(original.calls.isEmpty())
        assertTrue(api.calls.isEmpty())
        info.load(ServiceGateway({ api }, "garden"), "Failure") { "Fresh connection" }
        assertEquals("Fresh connection", info.value)
        assertEquals("", info.error)
    }

    @Test fun freshReadFailureKeepsTheVisiblePreviousListAndAllowsRetry() = runBlocking {
        info.load(gateway, "Failure") { "Before" }
        info.load(gateway, "Unreadable") { throw IllegalStateException("internal") }
        assertEquals("Before", info.value)
        assertFalse(info.loading)
        assertEquals("Unreadable", info.error)
        info.retry()
        info.load(gateway, "Failure") { "After" }
        assertEquals("After", info.value)
        assertEquals("", info.error)
    }
}
