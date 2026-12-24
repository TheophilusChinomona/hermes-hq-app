package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class FileChangesTest {
    private val diff = "--- a/Notes.md\n+++ b/Notes.md\n@@ -1 +1 @@\n--- removed\n+++ added\n" +
        "--- /dev/null\n+++ b/Other.md\n@@ -0,0 +1,2 @@\n+one\n+two"
    private val edit = Bubble("tool-1", "tool", "OK", label = "patch", inlineDiff = diff)
    private val first = Bubble("a", "assistant", "Edited a file")
    private val second = Bubble("b", "assistant", "Here’s the result.")

    @Test fun headerShapedContentIsCountedAndASecondFileStartsAfterTheHunk() {
        val result = collectChanges(listOf(diff))
        assertEquals("2 files changed", result.title)
        assertEquals(listOf("Notes.md", "Other.md"), result.files.map { it.name })
        assertEquals("+3  −1", result.totals)
        assertTrue(result.files.first().body.contains("--- removed"))
        assertFalse(result.limited)
    }

    @Test fun deletedFileKeepsOldNameAndRepeatedUpdatesAreGrouped() {
        val result = collectChanges(listOf("*** Begin Patch\n*** Update File: tiny.txt\n+note\n*** End Patch",
            "diff --git a/tiny.txt b/tiny.txt\n--- a/tiny.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-note"))
        assertEquals("tiny.txt", result.files.single().name)
        assertEquals(2, result.files.single().edits)
        assertEquals("+1  −1", result.totals)
    }

    @Test fun excessiveEditsStayBounded() {
        val result = collectChanges(List(151) { "*** Add File: Notes/$it.md\n+line" })
        assertEquals(128, result.files.size)
        assertTrue(result.limited)
        assertTrue(collectChanges(listOf("a".repeat(512_001))).limited)
    }

    @Test fun lastVisibleReplyOwnsChangesEvenWhenStepsAreHidden() {
        val tools = listOf(edit, first, second.copy(commentary = true))
        assertEquals(listOf(diff), replyChanges(tools, false)["a"])
        assertEquals(setOf("b"), replyChanges(tools + second, false).keys)
        assertEquals(setOf("a"), replyChanges(tools + Bubble("u", "user", "Continue") + second, true).keys)
        assertTrue(replyChanges(tools, true).isEmpty())
        assertTrue(replyChanges(listOf(first, edit), false).isEmpty())
    }

    @Test fun ordinaryTextPartialAndFailedCallsNeverBecomeEdits() {
        for (source in listOf(edit.copy(role = "user"), edit.copy(failed = true), edit.copy(label = "read_file"),
            edit.copy(partial = true), edit.copy(protectedTurn = true), edit.copy(missingResult = true))) {
            assertTrue(replyChanges(listOf(source, first), false).isEmpty())
        }
        assertTrue(replyChanges(listOf(first.copy(text = diff)), false).isEmpty())
    }

    @Test fun displayContentAndModelOnlyRulesPreventRawFallback() {
        val raw = obj("role" to "tool", "name" to "edit_file", "inline_diff" to diff, "content" to "done")
        assertEquals(diff, raw.toolDiff())
        assertNull(raw.put("display_content", "Edited some files").toolDiff())
        assertEquals("+one", raw.put("display_content", obj("result" to obj("inline_diff" to "+one"))).toolDiff())
        assertNull(raw.put("model_only", true).toolDiff())
        assertNull(obj("name" to "browser", "inline_diff" to diff).toolDiff())
    }

    @Test fun sharedStylePreservesLegacyVisibilityAndIndependentReactions() {
        val settings = SharedDoc.SETTINGS
        for (mode in fileChangeStyles.keys) {
            val local = obj(FILE_CHANGES to mode, "messageReactions" to true)
            val wire = settings.reconcile(null, settings.project(local), null, 10L).update!!
            val data = wire.child("data")
            assertEquals(mode, data.child(FILE_CHANGE_KEY).child("v").text("s"))
            assertEquals(mode != "off", data.child(LEGACY_FILE_CHANGE_KEY).child("v").getBoolean("b"))
            val restored = obj("messageReactions" to false)
            settings.adopt(restored, settings.reconcile(null, obj(), wire, 20L).value)
            assertEquals(mode, restored.fileChangeStyle())
            assertFalse(restored.getBoolean("messageReactions"))
        }
        val legacy = obj("v" to 1, "at" to 10, "data" to obj(LEGACY_FILE_CHANGE_KEY to obj("v" to obj("b" to false))))
        assertEquals("off", settings.reconcile(null, obj(), legacy, 20L).value.text(FILE_CHANGE_KEY))
        assertEquals("folded", obj().fileChangeStyle())
    }
}
