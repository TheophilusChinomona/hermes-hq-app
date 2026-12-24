package com.hqbot.android

import android.Manifest
import android.content.pm.PackageManager
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.hqbot.android.realtime.initializeRtc
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.webrtc.MediaStreamTrack
import org.webrtc.PeerConnectionFactory

@RunWith(AndroidJUnit4::class)
class VoiceDeviceTest {
    /** Exercise the packaged Android JNI library without a microphone, session or network peer. */
    @Test fun webRtcFactoryLoadsAudioCodecsWithoutStartingACall() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext.applicationContext
        val allowed = app.checkSelfPermission(Manifest.permission.RECORD_AUDIO)
        initializeRtc(app)
        initializeRtc(app)
        val factory = PeerConnectionFactory.builder().createPeerConnectionFactory()
        try {
            val audio = factory.getRtpSenderCapabilities(MediaStreamTrack.MediaType.MEDIA_TYPE_AUDIO)
            assertTrue(audio.codecs.any { it.name.equals("opus", true) })
        } finally {
            factory.dispose()
        }
        assertEquals(allowed, app.checkSelfPermission(Manifest.permission.RECORD_AUDIO))
        assertEquals(PackageManager.PERMISSION_DENIED, app.checkSelfPermission(Manifest.permission.CAMERA))
    }
}
