package com.hqbot.android.calls

import java.security.GeneralSecurityException
import javax.crypto.KeyGenerator
import org.junit.Assert.*
import org.junit.Test

class CallHistoryTest {
    private val owner = CallOwner("studio", "jasper", "jasper-main", false)
    private fun conversation(keep: Boolean): CallTurn {
        val mic = CallTurn().start(CallOptions(keepTranscript = keep), 0)
        return mic.heard(mic.ticket, "When is the studio free?", 30)
            .chat(ChatUpdate(false, "Monday afternoon is free.", "reply-1"), 40)
    }

    @Test fun transcriptStorageRequiresOptInAndNeverIncludesAudioOrPendingWork() {
        val summary = CallRecord.from(conversation(false), 100, 67, false)
        assertTrue(summary.lines.isEmpty())
        assertFalse(String(historyBytes(listOf(summary))).contains("Monday"))
        assertEquals("Ended", summary.outcome)
        val saved = CallRecord.from(conversation(true), 100, 67, false)
        assertEquals(listOf(true, false), saved.lines.map { it.mine })
        assertEquals(listOf(saved), historyRecords(historyBytes(listOf(saved))))
        assertEquals("Interrupted", CallRecord.from(conversation(false), 100, 12, true).outcome)
        assertEquals("Check Chat for a reply", summary.copy(replies = 0).outcome)
        assertEquals("Ended without messages", summary.copy(turns = 0, replies = 0).outcome)
    }

    @Test fun accountProfileDemoAndChatAreBoundToTheEncryptedRecord() {
        val record = CallRecord.from(conversation(true), 100, 67, false)
        val key = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val encrypted = protectHistory(historyBytes(listOf(record)), key, owner)
        assertFalse(String(encrypted).contains("Monday"))
        assertEquals(listOf(record), historyRecords(readHistory(encrypted, key, owner)))
        for (other in listOf(owner.copy(account = "elsewhere"), owner.copy(profile = "scout"),
            owner.copy(session = "jasper-second"), owner.copy(demo = true))) {
            assertFalse(owner.historyKey().contentEquals(other.historyKey()))
            assertThrows(GeneralSecurityException::class.java) { readHistory(encrypted, key, other) }
        }
    }

    @Test fun recordsHaveBoundedTextAndStableUniqueIdentity() {
        val lines = List(55) { CallLine(true, "A".repeat(2000)) } + CallLine(false, "token=fixture")
        val saved = CallRecord.from(conversation(true).copy(lines = lines, sent = 55), 100, 5, false)
        assertEquals(50, saved.lines.size)
        assertEquals(1600, saved.lines.first().text.length)
        assertEquals("Private text omitted", saved.lines.last().text)
        val records = List(55) { saved.copy(id = "call-$it") }
        val restored = historyRecords(historyBytes(listOf(saved, saved) + records))
        assertEquals(50, restored.size)
        assertEquals(1, restored.count { it.id == saved.id })
        assertTrue(restored.sumOf { row -> row.lines.sumOf { it.text.length } } <= 200_000)
    }

    @Test fun enablingStorageOnResumeDoesNotSaveEarlierSpeech() {
        val immediate = conversation(true).hold().keepTranscript(false)
        assertTrue(CallRecord.from(immediate, 100, 5, false).lines.isEmpty())
        val early = conversation(false).hold()
        val enabled = early.resume(50, early.options.copy(keepTranscript = true))
        val later = enabled.heard(enabled.ticket, "More times?", 60)
        assertEquals(listOf("More times?"), CallRecord.from(later, 100, 5, false).lines.map { it.text })
        val revoked = later.hold().resume(70, enabled.options.copy(keepTranscript = false))
        assertTrue(CallRecord.from(revoked, 100, 5, false).lines.isEmpty())
    }

    @Test fun durationLabelsStayUnambiguousAcrossAnHour() {
        assertEquals("0:00", durationLabel(-1))
        assertEquals("0:07", durationLabel(7))
        assertEquals("59:59", durationLabel(3599))
        assertEquals("1:01:05", durationLabel(3665))
    }

    @Test fun privateReasoningCodeLinksAndSilentMarkersAreNotSpoken() {
        assertEquals("Hello there", spokenWords("<think>scratch</think> Hello **there**"))
        assertEquals("A B", spokenWords("A <analysis>private<thought>inner</thought></analysis> B"))
        assertEquals("Only public.", spokenWords("Only public.<reasoning>unfinished"))
        assertEquals("Check the agenda.", spokenWords("Check [the agenda](https://example.org/private)."))
        assertEquals("Public", spokenWords("```\nprivate\n```\nPublic"))
        assertEquals("Hello", spokenWords("[System: internal]\nHello"))
        for (text in listOf("NO_REPLY", "[SILENT]", "<reasoning>private", "My password is sample",
            "Authorization: Bearer testfixture", "MEDIA:\"/private/foo.wav\"")) assertEquals("", spokenWords(text))
    }

    @Test fun speechPartsAvoidSplittingSurrogatePairs() {
        val raw = "a".repeat(1599) + "🎧" + "b".repeat(3500)
        val parts = speechParts(raw)
        assertTrue(parts.all { it.length <= 1600 && !it.last().isHighSurrogate() })
        assertEquals(raw, parts.joinToString(""))
    }

    @Test fun expiredOrPrivateQuestionsStayInChat() {
        fun question(text: String) = CallQuestion("q", text, listOf("Monday", "Tuesday"), 200) { _, _ -> }
        assertTrue(question("Which day?").readable(199))
        assertFalse(question("Which day?").readable(200))
        assertFalse(question("password=fixture").readable(100))
        assertFalse(question("<analysis>private</analysis>").readable(100))
        assertFalse(question("Which day?").copy(id = "").readable(100))
    }
}
