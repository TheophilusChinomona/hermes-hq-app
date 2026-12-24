package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class ComparisonDraftTest {
    @Test fun appendsWithoutReplacingAQuoteOrDuplicatingAReviewedChoice() {
        val initial = Draft("My dates", quote = "Original question", input = "owner")
        val first = requireNotNull(initial.withComparison("Check the total"))
        assertEquals(initial.copy(text = "My dates\n\nCheck the total"), first)
        assertNull(first.withComparison("Check the total"))
        val later = requireNotNull(first.withComparison("Review the times"))
        assertNull(later.withComparison("Check the total"))
        assertNotNull(later.withComparison("Check the total again"))
    }

    @Test fun pendingDraftRemainsUntouched() {
        assertNull(Draft("Keep", uncertain = true).withComparison("Find another option"))
        assertNull(Draft().withComparison("  "))
    }
}
