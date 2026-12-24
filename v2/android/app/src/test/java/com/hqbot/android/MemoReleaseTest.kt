package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class MemoReleaseTest {
    private val file = Picked("maple", "voice-memo.wav", "audio/wav", 32_044)
    private val recorded = Draft(files = listOf(file), recording = DraftMemo(file.id))

    @Test fun releaseTakesOnlyTheOriginalRecorderAttachment() {
        assertTrue(recorded.justRecorded())
        assertFalse(recorded.copy(recording = null).justRecorded())
        assertFalse(recorded.copy(recording = DraftMemo("other")).justRecorded())
        assertFalse(recorded.copy(recording = DraftMemo(file.id, "edit")).justRecorded())
        assertFalse(recorded.copy(files = listOf(file, file.copy(id = "other"))).justRecorded())
    }

    @Test fun otherDraftStateAlwaysNeedsReview() {
        assertTrue(Draft().bareForMemo())
        for (other in listOf(Draft(text = " "), Draft(quote = "Reply"), Draft(title = "Draft"),
            Draft(links = listOf("https://example.invalid")), Draft(mode = ReplyMode.QUEUE), Draft(voice = true),
            Draft(phoneReceipts = listOf("call")), Draft(uncertain = true))) {
            assertFalse(other.bareForMemo())
            assertFalse(other.copy(files = listOf(file), recording = recorded.recording).justRecorded())
        }
    }

    @Test fun releaseSettingSearchStaysOnSupportedGateways() {
        for (engine in Engine.entries) {
            val matches = searchControls(SEND_MEMO_TITLE, Directory.shown(engine, org.json.JSONObject()), engine)
            if (engine == Engine.OPENCLAW) assertTrue(matches.none { it.key == SEND_MEMO_ON_RELEASE })
            else assertEquals("voice", matches.single { it.key == SEND_MEMO_ON_RELEASE }.page)
        }
    }
}
