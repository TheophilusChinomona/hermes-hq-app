package com.hqbot.android

import com.hqbot.android.stepshots.CHAT
import com.hqbot.android.stepshots.LIVE
import com.hqbot.android.stepshots.PATH
import com.hqbot.android.stepshots.PNG
import com.hqbot.android.stepshots.ShotApi
import com.hqbot.android.stepshots.StepImageParser
import com.hqbot.android.stepshots.historyRow
import com.hqbot.android.stepshots.liveRow
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test

class StepHostTest {
    private val api = ShotApi()
    private val ref = ThreadRef(api.profile, CHAT, "Studio")
    private val images = StepImageParser(api, CHAT, LIVE)
    private val chat = ChatSnapshot(ref, LIVE, generation = 5, screenshots = images)
    @Test fun storedToolOwnsAScreenshotWithoutPersistingThePath() {
        val data = obj("messages" to JSONArray().put(historyRow().put("admission_id", "a")))
        val loaded = chat.copy(rows = Bubble.history(data, screenshots = images))
        val one = loaded.stepPictures().single()
        assertEquals("a", one.admissionId)
        assertEquals("c1", one.callId)
        assertFalse(loaded.rows.single().json().toString().contains(PATH))
        assertTrue(api.reads.isEmpty())
        loaded.retireScreenshots()
        assertFalse(one.available)
        assertTrue(loaded.stepPictures().isEmpty())
    }
    @Test fun liveEvidenceIsNeverSerializedOrAttachedToAnotherRuntime() {
        val result = GatewayEvent("tool.complete", LIVE, liveRow().put("admission_id", "admission"))
        val unrelated = chat.consume(result.copy(session = "elsewhere"))
        assertTrue(unrelated.stepPictures().isEmpty())
        val changed = chat.consume(result)
        assertEquals("admission", changed.stepPictures().single().admissionId)
        assertFalse(changed.rows.single().json().toString().contains(PNG.substringAfter(',')))
        assertTrue(changed.copy(rows = changed.rows.map { it.copy(admission = "other") }).stepPictures().isEmpty())
        assertTrue(api.reads.isEmpty())
    }
    @Test fun replayAndOlderGenerationCannotBringBackWithdrawnScreenshots() {
        val event = GatewayEvent("tool.complete", LIVE, liveRow(), 1)
        val current = chat.consume(event)
        val removed = current.consume(GatewayEvent("tool.failed", LIVE, obj("tool_id" to "c1"), 2))
        assertTrue(removed.stepPictures().isEmpty())
        assertTrue(removed.consume(event).stepPictures().isEmpty())
        assertTrue(removed.consume(event.copy(sequence = 3, payload = liveRow().put("execution_generation", 4))).stepPictures().isEmpty())
    }
}
