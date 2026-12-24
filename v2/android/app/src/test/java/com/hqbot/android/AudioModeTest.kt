package com.hqbot.android

import android.media.AudioManager
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AudioModeTest {
    @Test fun anIncomingCallOrRedirectionBlocksEvenAnExistingHqRoute() {
        for (mode in listOf(AudioManager.MODE_RINGTONE, AudioManager.MODE_IN_CALL,
            AudioManager.MODE_CALL_SCREENING, AudioManager.MODE_CALL_REDIRECT,
            AudioManager.MODE_COMMUNICATION_REDIRECT, -1, Int.MAX_VALUE)) {
            assertFalse(canUseAudioMode(mode))
            assertFalse(canUseAudioMode(mode, ownsCommunication = true))
        }
    }

    @Test fun onlyOurCommunicationRouteCanContinueInCommunicationMode() {
        assertTrue(canUseAudioMode(AudioManager.MODE_NORMAL))
        assertTrue(canUseAudioMode(AudioManager.MODE_NORMAL, ownsCommunication = true))
        assertFalse(canUseAudioMode(AudioManager.MODE_IN_COMMUNICATION))
        assertTrue(canUseAudioMode(AudioManager.MODE_IN_COMMUNICATION, ownsCommunication = true))
    }
}
