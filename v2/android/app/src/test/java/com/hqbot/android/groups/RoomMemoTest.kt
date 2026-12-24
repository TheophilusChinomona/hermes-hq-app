package com.hqbot.android.groups

import com.hqbot.android.ChatMemo
import com.hqbot.android.DemoGateway
import com.hqbot.android.Picked
import com.hqbot.android.SampleWorkspace
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class RoomMemoTest {
    private val pick = Picked(uid(), "voice-memo.m4a", "audio/mp4", 3)
    private fun reserved(view: GroupView) =
        RoomMemo(pick, view.room.identity, "Compare the paper with @ivy").reserve("/studio")

    @Test fun roomDraftRestoresTheSameVoiceSlotAlongsideTheQuoteAndWords() = runBlocking<Unit> {
        val f = GroupFixture()
        val view = GroupDriver(f.repo, f.journal()).load(f.room("studio"))
        val origin = view.entries.first()
        val memo = reserved(view)
        val original = Draft("@ink Compare", origin.key, origin.threadKey, memo)
        val saved = RoomBook(draft = original)
        val resumed = RoomBook.read(saved.stored().cloneJson())
        assertEquals(original, resumed.draft)
        val pending = prepareDelivery(view, original)
        assertTrue(resumed.draft.matches(pending))
        assertFalse(resumed.draft.copy(text = "Next").matches(pending))
        assertFalse(resumed.draft.copy(memo = memo.copy(words = "Different")).matches(pending))
        assertTrue(Draft(memo = memo).present)
        assertFalse(memo.toString().contains(memo.file.name))
        f.expectNoWrites()
    }

    @Test fun memberPromptContainsOnlyWordsAndTypedMentionsChooseTheRecipients() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val memo = reserved(view)
        val draft = Draft("@ink What works?", memo = memo)
        journal.update { it.copy(draft = draft) }
        val post = prepareDelivery(view, draft, "voice-1")
        assertEquals("@ink What works?", post.routing)
        assertFalse(post.preview.contains(".dispatch-attachments"))
        assertEquals("Voice Memo: Compare the paper with @ivy\n@ink What works?", post.preview)
        var uploads = 0
        driver.send(view, post) {
            assertTrue(f.named("prompt.submit").isEmpty())
            uploads++
        }
        assertEquals(1, uploads)
        val question = f.named("prompt.submit").single()
        assertEquals("ink", question.str("profile"))
        val prompt = question.str("text")
        assertTrue(prompt.contains("Voice Memo: Compare the paper with @ivy"))
        assertTrue(prompt.contains("@ink What works?"))
        assertFalse(prompt.contains("MEDIA:"))
        assertFalse(prompt.contains("dispatch-attachments"))
        assertFalse(prompt.contains("voice-memo.m4a"))
        val current = driver.load(view.room)
        val entry = current.entries.single { it.id == "voice-1" }
        assertEquals(memo.path, entry.voice!!.path)
        assertEquals(post.preview, entry.displayText)
        assertEquals("Compare the paper with @ivy\n\n@ink What works?", entry.draftText)
        assertFalse(journal.value.draft.present)
        assertTrue(f.named("file.attach").isEmpty())
    }

    @Test fun acceptedReceiptRemovesOnlyTheMatchingDraft() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val view = GroupDriver(f.repo, journal).load(f.room("studio"))
        val draft = Draft(memo = reserved(view).copy(phase = MemoPhase.Ready))
        val post = prepareDelivery(view, draft)
        journal.update { it.copy(draft = draft) }
        journal.markPending(post)
        journal.update { it.copy(draft = draft.copy(text = "New words")) }
        journal.accepted(post)
        assertEquals("New words", journal.value.draft.text)
        assertEquals(draft.memo, journal.value.draft.memo)
        journal.update { it.copy(draft = draft) }
        journal.markPending(post)
        journal.accepted(post)
        assertFalse(journal.value.draft.present)
    }

    @Test fun ambiguousUploadIsNotRetriedByARefreshOrAnOrdinarySend() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val memo = reserved(view)
        val draft = Draft("Check the proof", memo = memo)
        val post = prepareDelivery(view, draft)
        journal.update { it.copy(draft = draft) }
        refused(CHECK_MEMO) {
            driver.send(view, post) {
                journal.update { it.copy(draft = draft.copy(memo = memo.copy(phase = MemoPhase.Uploading))) }
                refuse(CHECK_MEMO)
            }
        }
        assertNull(journal.value.outbox)
        val restored = RoomBook.read(journal.value.stored())
        val updated = driver.load(view.room)
        refused(CHECK_MEMO) { prepareDelivery(updated, restored.draft) }
        assertEquals(memo.path, restored.draft.memo!!.path)
        f.expectNoWrites()
    }

    @Test fun changedGroupDuringUploadStopsBeforePosting() = runBlocking<Unit> {
        val f = GroupFixture()
        val journal = f.journal()
        val driver = GroupDriver(f.repo, journal)
        val view = driver.load(f.room("studio"))
        val draft = Draft("Compare", memo = reserved(view))
        val post = prepareDelivery(view, draft)
        journal.update { it.copy(draft = draft) }
        refused {
            driver.send(view, post) {
                f.repo.editApp(view, name = "Updated studio")
            }
        }
        assertTrue(f.named("prompt.submit").isEmpty())
        assertTrue(f.named("session.create").isEmpty())
        assertNull(journal.value.outbox)
        assertEquals(draft, journal.value.draft)
        assertEquals(ROOM_CHANGED, sendIssue(driver.load(view.room), draft))
    }

    @Test fun hostedGroupsAndOtherRoomsCannotClaimAnAppRunRecording() = runBlocking<Unit> {
        val f = GroupFixture()
        val view = GroupDriver(f.repo, f.journal()).load(f.room("studio"))
        val memo = reserved(view)
        refused(ROOM_CHANGED) { prepareDelivery(view.copy(room = view.room.copy(hosted = true)), Draft(memo = memo)) }
        refused(ROOM_CHANGED) { prepareDelivery(view.copy(room = view.room.copy(id = "other")), Draft(memo = memo)) }
        refused { prepareDelivery(view, Draft(memo = RoomMemo(pick, view.room.identity))) }
        refused { prepareDelivery(view, Draft(memo = memo.copy(words = "a".repeat(8_000)))) }
        f.expectNoWrites()
    }

    @Test fun typedSlashCommandsAndMentionsStillRequireReview() = runBlocking<Unit> {
        val f = GroupFixture()
        val view = GroupDriver(f.repo, f.journal()).load(f.room("studio"))
        val memo = reserved(view)
        refused { prepareDelivery(view, Draft("/clear", memo = memo)) }
        refused { prepareDelivery(view, Draft("@foreign read", memo = memo)) }
        assertNull(sendIssue(view, Draft(memo = memo.copy(words = "@foreign pause"))))
        assertNull(sendIssue(view, Draft(memo = memo.copy(words = ""))))
        f.expectNoWrites()
    }

    @Test fun playbackOnlyAcceptsTheKnownVoiceFolderAndFileNames() {
        val path = "/studio/.dispatch-attachments/" + uid() + "/voice-memo.wav"
        assertEquals("voice-memo.wav", roomAudioName(path))
        assertEquals("voice-memo.wav", roomAudioName("D:" + path.replace('/', '\\')))
        for (other in listOf(path.replace(".dispatch-attachments", "private"),
            path.replace("voice-memo", "private"), path.replace("/studio", "/studio/../studio"),
            path.replace(".wav", ".m4a?raw=true"), "/studio/voice-memo.m4a", "https://example.com" + path,
            "/tmp/.dispatch-attachments/short/voice-memo.m4a", "//server" + path)) assertNull(other, roomAudioName(other))
    }

    @Test fun interruptedUploadCanOnlyBeConfirmedByAnIdenticalCopy() = runBlocking<Unit> {
        val f = GroupFixture()
        val sample = DemoGateway("ivy", SampleWorkspace(), this) {}
        val store = SampleAudio()
        val access = RoomAudio(sample, samples = store) { true }
        val original = byteArrayOf(5, 4, 3)
        val clip = access.save(f.room("studio"), original, "audio/mp4")
        val reserved = access.reserve(clip)
        val sending = reserved.copy(phase = MemoPhase.Uploading)
        refused { access.verify(sending) }
        access.upload(sending)
        assertEquals(MemoPhase.Ready, access.verify(sending).phase)
        assertArrayEquals(original, access.remote(reserved.path))
        store.write(reserved.path, byteArrayOf(5, 4, 4))
        refused(CHECK_MEMO) { access.verify(sending) }
        assertArrayEquals(original, access.local(clip))
        access.erase(clip.file)
        refused { access.local(clip) }
        f.expectNoWrites()
    }

    @Test fun recordingsStayWithTheirAccountAndRoot() = runBlocking<Unit> {
        val f = GroupFixture()
        val sample = DemoGateway("ivy", SampleWorkspace(), this) {}
        var current = true
        val access = RoomAudio(sample, samples = SampleAudio()) { current }
        val clip = access.save(f.room("studio"), byteArrayOf(1), "audio/wav")
        val wrong = clip.reserve("/someone-else").copy(phase = MemoPhase.Uploading)
        refused { access.upload(wrong) }
        refused { access.remote(wrong.path) }
        current = false
        refused(SCOPE_CHANGED) { access.local(clip) }
        refused(SCOPE_CHANGED) { access.reserve(clip) }
    }

    @Test fun incompleteDirectivesNeverExposeTheirPathsInMembersContexts() {
        val entry = GroupEntry("lost", 12, " MEDIA:\"/studio/example.m4a", "reply", truncated = true)
        assertEquals("Voice memo", entry.forPrompt())
        val normal = entry.copy(text = "The proof")
        assertEquals("The proof", normal.forPrompt())
        val memo = entry.copy(text = ChatMemo.reference("/studio/voice-memo.wav", "")!!)
        assertEquals("Voice Memo: (no transcript)", memo.forPrompt())
    }
}
