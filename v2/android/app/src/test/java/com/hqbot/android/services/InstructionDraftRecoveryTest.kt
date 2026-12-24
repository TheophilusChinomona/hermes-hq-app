package com.hqbot.android.services

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class InstructionDraftRecoveryTest {
    private val before = InstructionsText("Original", true, "v1", true, false)

    @Test fun roundTripKeepsWhitespaceAndFingerprintButNoGatewayCopy() {
        val draft = InstructionDraft(before.fingerprint, "\n  Studio schedule\n")
        val json = draft.encode()
        assertFalse(json.toString().contains("Original"))
        val restored = InstructionDraft.parse(JSONObject(json.toString()))
        assertEquals(draft.text, restored.text)
        assertFalse(restored.conflicts(before))
        assertTrue(restored.canSave(before))
    }

    @Test fun originalRevisionSurvivesFurtherEditingUntilExplicitRebase() {
        val draft = InstructionDraft(before.fingerprint, "Draft")
        val server = InstructionsText("Different text", true, "v2", true, false)
        assertTrue(draft.conflicts(server))
        assertFalse(draft.canSave(server))
        val revised = InstructionDraft(draft.original, "Revised")
        assertFalse(revised.canSave(server))
        assertTrue(InstructionDraft(server.fingerprint, revised.text).canSave(server))
        assertFalse(draft.canSave(InstructionsText("Original", true, "v2", true, false)))
        assertFalse(draft.canSave(InstructionsText("Different text", true, "v1", true, false)))
    }

    @Test fun identicalConfirmedTextDoesNotOfferASecondWrite() {
        val draft = InstructionDraft(before.fingerprint, "Saved")
        val acknowledged = InstructionsText("Saved", true, "v3", true, false)
        assertFalse(draft.conflicts(acknowledged))
        assertFalse(draft.canSave(acknowledged))
    }

    @Test fun clearAndMissingDocumentAreDifferentAndManagedCopiesNeverWritable() {
        val draft = InstructionDraft(before.fingerprint, "")
        assertEquals("", InstructionDraft.parse(draft.encode()).text)
        assertTrue(draft.canSave(before))
        for (target in listOf(InstructionsText("", false, "", true, false),
                InstructionsText("Old", true, "v3", false, false), InstructionsText("Hidden", true, "", true, true))) {
            assertFalse(draft.canSave(target))
        }
        assertNotEquals(InstructionsText("", false, "", true, false).fingerprint,
            InstructionsText("", true, "", true, false).fingerprint)
    }

    @Test fun malformedAndSensitiveTextCannotEnterTheRecoveryStore() {
        val clean = InstructionDraft(before.fingerprint, "Sample")
        for (text in listOf("password=fictional-marker", "\u0000", "https://sample.invalid/?request=fictional",
                "x".repeat(MAX_INSTRUCTIONS + 1))) {
            assertThrows(IllegalArgumentException::class.java) { InstructionDraft(before.fingerprint, text).encode() }
            assertThrows(IllegalArgumentException::class.java) { InstructionDraft.parse(clean.encode().put("text", text)) }
        }
        assertThrows(IllegalArgumentException::class.java) { InstructionDraft.parse(clean.encode().put("original", "x")) }
        assertThrows(IllegalStateException::class.java) { InstructionDraft.parse(clean.encode().put("text", 1)) }
    }
}
