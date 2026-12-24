package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class DictationDraftTest {
    @Test fun reviewedWordsKeepQuotesAndEvidenceInPlace() {
        val existing = Draft("Notes", quote = "Confirm by Friday", links = listOf("https://garden.example"),
            phoneReceipts = listOf("event"), title = "Seats")
        assertEquals(existing.copy(text = "Notes Save two seats."), existing.withDictation("  Save two seats. "))
    }
    @Test fun appendPreservesLayoutAndThePendingMessageKey() {
        for (text in listOf("", "  ", "Notes\n", "Seats\t", "One ")) {
            val draft = Draft(text)
            assertEquals(draft.copy(text = text + "new words"), draft.withDictation("new words"))
        }
    }
    @Test fun cancellationAndUncertainDeliveryCannotReplaceText() {
        assertNull(Draft("Keep me").withDictation("  "))
        assertNull(Draft("Check first", uncertain = true).withDictation("second take"))
    }
}
