package com.hqbot.android.dictation

import android.speech.SpeechRecognizer
import com.hqbot.android.calls.CALL_RATE
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.*
import org.junit.Test

class DictationMeterTest {
    @Test fun aDiagnosticCanDetectSoundButNeverProduceAudio() {
        val meter = DictationMeter(test = true)
        val chunk = ShortArray(CALL_RATE / 10) { Short.MAX_VALUE }
        assertEquals(1f, meter.accept(chunk, chunk.size), 0f)
        assertTrue(meter.detected)
        repeat(TEST_SECONDS * 10 - 1) { meter.accept(chunk, chunk.size) }
        assertTrue(meter.full)
        assertNull(meter.finish())
    }

    @Test fun silenceAndDiscardingNeverCreateTransferableClips() {
        val silence = ShortArray(CALL_RATE)
        val meter = DictationMeter(test = false)
        assertEquals(0f, meter.accept(silence, silence.size), 0f)
        assertFalse(meter.detected)
        assertNull(meter.finish())
        val take = DictationMeter(test = false)
        val sound = ShortArray(CALL_RATE / 5) { 1800 }
        take.accept(sound, sound.size)
        assertTrue(take.detected)
        take.close()
        assertNull(take.finish())
    }

    @Test fun theClipContainsOnlyReadSamplesAndFinishesOnce() {
        val meter = DictationMeter(test = false)
        val sound = ShortArray(CALL_RATE / 10 + 1) { if (it % 2 == 0) Short.MAX_VALUE else Short.MIN_VALUE }
        val count = sound.size - 1
        meter.accept(sound, count)
        val wave = requireNotNull(meter.finish())
        val bytes = ByteBuffer.wrap(wave).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals(44 + 2 * count, wave.size)
        assertEquals(CALL_RATE, bytes.getInt(24))
        assertEquals(2 * count, bytes.getInt(40))
        assertEquals(Short.MAX_VALUE, bytes.getShort(44))
        assertEquals(Short.MIN_VALUE, bytes.getShort(wave.size - 2))
        assertNull(meter.finish())
    }

    @Test fun aPreferredInputMustActuallyBeRoutedAndRemainConnected() {
        for (actual in listOf(null, 8)) {
            val route = DictationRoute(7)
            val error = assertThrows(DictationFailure::class.java) { route.verify(actual) }
            assertEquals(DictationNote.Routing, error.note)
        }
        val route = DictationRoute(7)
        route.verify(7)
        route.verify(7)
        val lost = assertThrows(DictationFailure::class.java) { route.verify(null) }
        assertEquals(DictationNote.Changed, lost.note)
        val automatic = DictationRoute(null)
        automatic.verify(null)
        automatic.verify(8)
        assertThrows(DictationFailure::class.java) { automatic.verify(7) }
    }

    @Test fun recognizerErrorsHaveDistinctRecoveryActionsWithoutHardware() {
        assertEquals(DictationNote.Denied, recognitionIssue(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS))
        assertEquals(DictationNote.NoWords, recognitionIssue(SpeechRecognizer.ERROR_SPEECH_TIMEOUT))
        assertEquals(DictationNote.Busy, recognitionIssue(SpeechRecognizer.ERROR_RECOGNIZER_BUSY))
        assertEquals(DictationNote.Network, recognitionIssue(SpeechRecognizer.ERROR_NETWORK))
        assertEquals(DictationNote.Language, recognitionIssue(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE))
        assertEquals(DictationNote.Interrupted, recognitionIssue(SpeechRecognizer.ERROR_SERVER_DISCONNECTED))
        assertEquals(DictationNote.Failure, recognitionIssue(-1))
    }
}
