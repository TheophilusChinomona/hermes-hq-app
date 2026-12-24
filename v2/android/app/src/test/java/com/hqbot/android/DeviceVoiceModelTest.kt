package com.hqbot.android

import com.hqbot.android.calls.FictionalCallApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class DeviceVoiceModelTest {
    @Test fun overridesLeaveOtherBotsAndDeviceDefaultAlone() {
        val stored = obj(VOICE_ENGINE to "chained", BOT_VOICE_ENGINES to obj("ivy" to "gpt-live", "jasper" to "grok-live"))
        assertEquals(VoiceEngine.Gpt, stored.preferredVoice("ivy"))
        assertEquals(VoiceEngine.Grok, stored.preferredVoice("jasper"))
        assertEquals(VoiceEngine.Standard, stored.preferredVoice("wren"))
        stored.child(BOT_VOICE_ENGINES).remove("ivy")
        assertEquals(VoiceEngine.Standard, stored.preferredVoice("ivy"))
        stored.remove(VOICE_ENGINE)
        assertNull(stored.preferredVoice("ivy"))
        assertEquals(VoiceEngine.Grok, stored.preferredVoice("jasper"))
    }

    @Test fun nativeGatewayAliasesDoNotEnableAnotherProvider() {
        for (mode in listOf("GPT_LIVE", "gpt-live", " gptlive ", "Live")) {
            assertEquals(VoiceEngine.Gpt, VoiceEngine.gateway(mode))
        }
        for (mode in listOf(null, "chained", "grok-live", "gpt", 1, true)) {
            assertEquals(VoiceEngine.Standard, VoiceEngine.gateway(mode))
        }
    }

    @Test fun readsOnlyCurrentBotsVoiceMode() = runBlocking {
        val api = FictionalCallApi()
        api.handler = { method, params ->
            assertEquals("config.get", method)
            assertEquals(2, params.length())
            assertEquals("jasper", params.getString("profile"))
            assertEquals("voice.voice_chat_mode", params.getString("key"))
            obj("value" to "gpt_live")
        }
        assertEquals(VoiceEngine.Gpt, api.gatewayVoiceEngine())
        api.handler = { _, _ -> obj("profile_id" to "other", "value" to "gpt-live") }
        assertEquals(VoiceEngine.Standard, api.gatewayVoiceEngine())
        api.handler = { _, _ -> obj("ok" to false, "value" to "gpt-live") }
        assertEquals(VoiceEngine.Standard, api.gatewayVoiceEngine())
        api.demo = true
        api.requests.clear()
        assertEquals(VoiceEngine.Standard, api.gatewayVoiceEngine())
        assertTrue(api.requests.isEmpty())
    }

    @Test fun aClosedPickerDoesNotCompleteARead() {
        val api = FictionalCallApi()
        api.handler = { _, _ -> throw CancellationException() }
        assertThrows(CancellationException::class.java) { runBlocking { api.gatewayVoiceEngine() } }
    }
}
