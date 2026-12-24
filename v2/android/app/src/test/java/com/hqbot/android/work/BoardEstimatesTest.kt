package com.hqbot.android.work

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BoardEstimatesTest {
    private val estimates = BoardEstimates()
    private val proof = obj("id" to "proof", "rev" to 2, "title" to "Ink")
    private val plate = obj("id" to "plate", "rev" to 4, "title" to "Plate")

    @Test fun lateResponseStaysWithTheOriginalBoardCardAndRevision() = runTest {
        val late = CompletableDeferred<JSONObject>()
        estimates.request(this, "ink", proof, { late.await() }) { fail() }
        estimates.request(this, "ink", proof, { error("duplicate") }) { fail() }
        estimates.request(this, "ink", plate, { obj("task_id" to "plate", "est_tokens" to 5) }) { fail() }
        yield()
        assertTrue(estimates.pending("ink", "proof"))
        assertNull(estimates.label("press", proof))
        assertEquals("About 5 tokens", estimates.label("ink", plate))
        late.complete(obj("task_id" to "proof", "est_tokens" to 17, "complexity" to "Small"))
        yield()
        assertFalse(estimates.pending("ink", "proof"))
        assertEquals("About 17 tokens · Small", estimates.label("ink", proof))
        assertEquals("About 5 tokens", estimates.label("ink", plate))
        assertFalse(estimates.label("ink", proof.copyJson().put("rev", 3)).orEmpty().contains("17"))
    }

    @Test fun rejectsForeignResultsAndWaitsForAnExplicitRetry() = runTest {
        var failures = 0
        for (response in listOf(obj("task_id" to "plate"), obj("board" to "mine"))) {
            estimates.request(this, "ink", proof, { response.put("est_tokens", 81) }) { failures++ }
            yield()
            assertFalse(estimates.label("ink", proof).orEmpty().contains("81"))
        }
        assertEquals(2, failures)
        estimates.request(this, "ink", proof, { obj("est_tokens" to 10) }) { fail() }
        yield()
        assertEquals("About 10 tokens", estimates.label("ink", proof))
    }
}
