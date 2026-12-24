package com.hqbot.android.speech

import java.util.Locale
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechPreferencesTest {
    private val first = VoiceKey("fictional", "Lark", "en-US")
    private val second = VoiceKey("fictional", "Iris", "fr-FR")

    private fun read(fields: Map<String, Any>, demo: Boolean = false) =
        SpeechPreferences.fromFields(demo, fields::get)

    @Test fun separateBotValuesKeepTheirOwnVoiceSpeedAndConsent() {
        val one = SpeechPreferences(first, 0.75f, hermes = true, recover = true)
        val two = SpeechPreferences(second, 1.5f)
        val firstValue = one.fields(false)
        val secondValue = two.fields(false)
        assertEquals(one, read(firstValue))
        assertEquals(two, read(secondValue))
        assertEquals(1.5f, read(secondValue).plan(ReadingKind.Reply, 1f, true).rate, 0f)
        assertFalse(read(secondValue).hermes)
        assertEquals(setOf("readAloud", "demo", "engine", "voice", "language", "speed",
            "allowHermesSpeech", "continueOnDevice"), firstValue.keys)
    }

    @Test fun onlyExplicitLocalConsentEnablesGatewaySpeech() {
        val other = mapOf<String, Any>("hq.voice.replyVoice" to "computer", "gatewaySpeech" to true)
        assertFalse(read(other).hermes)
        val base = SpeechPreferences().fields(false)
        for (untrusted in listOf("true", 1, 1.0, "computer")) {
            assertFalse(read(base + ("allowHermesSpeech" to untrusted)).hermes)
        }
        val optedIn = SpeechPreferences(first, 1.25f, hermes = true, recover = true)
        assertFalse(read(optedIn.fields(false), demo = true).hermes)
        assertFalse(read(optedIn.fields(true), demo = false).hermes)
        assertFalse(read(optedIn.fields(true), demo = true).hermes)
        assertFalse(read(optedIn.fields(false) + ("readAloud" to 2)).hermes)
        assertFalse(read(optedIn.fields(false) - "language").hermes)
        assertFalse(read(optedIn.fields(false) + ("voice" to "unsafe\nlabel")).hermes)
        assertFalse(read(base + ("continueOnDevice" to true)).recover)
    }

    @Test fun offlineAndLocalPreviewsNeverTakeGatewayPath() {
        val preferences = SpeechPreferences(first, hermes = true, recover = true)
        assertTrue(preferences.plan(ReadingKind.Reply, 1f, true).recover)
        assertFalse(preferences.plan(ReadingKind.Reply, 1f, false).gateway)
        assertFalse(preferences.plan(ReadingKind.AndroidPreview, 1f, true).gateway)
        assertFalse(preferences.plan(ReadingKind.DemoReply, 1f, true).gateway)
        val test = preferences.plan(ReadingKind.GatewayPreview, 1f, true)
        assertTrue(test.gateway)
        assertFalse(test.recover)
        assertFalse(SpeechPreferences().plan(ReadingKind.GatewayPreview, 1f, true).gateway)
    }

    @Test fun speedIsFiniteBoundedAndDefaultsToTheHostRate() {
        assertEquals(listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f), speechRates)
        for (rate in speechRates) {
            assertEquals(rate, SpeechPreferences().plan(ReadingKind.Reply, rate, false).rate, 0f)
        }
        for (rate in listOf(Float.NaN, Float.POSITIVE_INFINITY, -1f, 0f, 2.5f)) {
            assertEquals(1f, speechRate(rate), 0f)
            assertNull(read(SpeechPreferences().fields(false) + ("speed" to rate)).speed)
        }
        assertEquals("1×", rateLabel(1f))
        assertEquals("1.25×", rateLabel(1.25f))
    }

    @Test fun filtersNetworkAndUninstalledVoicesEvenWhenTheyClaimEmbeddedSupport() {
        assertTrue(eligibleVoice(false, false, false, false))
        assertTrue(eligibleVoice(false, false, true, true))
        assertFalse(eligibleVoice(true, false, true, true))
        assertFalse(eligibleVoice(false, true, false, true))
        assertFalse(eligibleVoice(false, false, true, false))
    }

    @Test fun explicitVoiceMustMatchItsEngineAndLanguageOrGiveRecoveryInstructions() {
        val voices = listOf(InstalledVoice(first, system = true), InstalledVoice(second, quality = 400))
        assertEquals(first, chooseVoice(voices, null, Locale.US).key)
        assertEquals(second, chooseVoice(voices, second, Locale.US).key)
        for (lost in listOf(first.copy(engine = "other"), first.copy(language = "en-GB"))) {
            val problem = runCatching { chooseVoice(voices, lost, Locale.US) }.exceptionOrNull()
            assertEquals(MISSING_VOICE, (problem as SpeechProblem).notice)
        }
        val problem = runCatching { chooseVoice(emptyList(), null, Locale.US) }.exceptionOrNull()
        assertEquals(NO_VOICE, (problem as SpeechProblem).notice)
    }

    @Test fun automaticFallbackPrefersMatchingRegionThenQualityWithinTheLanguage() {
        val voices = listOf(
            InstalledVoice(first.copy(language = "en-GB"), quality = 500),
            InstalledVoice(first, quality = 300),
            InstalledVoice(first.copy(name = "Reed"), quality = 400),
            InstalledVoice(second, quality = 500)
        )
        assertEquals("Reed", automaticVoice(voices, Locale.US)?.key?.name)
        assertEquals(second, automaticVoice(voices, Locale.FRANCE)?.key)
        assertNull(automaticVoice(voices, Locale.JAPAN))
    }

    @Test fun providerErrorsNeverEchoRawGatewayText() {
        val diagnostic = gatewayDiagnostic("No speech provider available. Internal fixture detail.")
        assertTrue(diagnostic.contains("text-to-speech provider"))
        assertFalse(diagnostic.contains("fixture"))
        assertEquals(GATEWAY_FAILED, gatewayDiagnostic("Unexpected internal fixture detail."))
        assertEquals(GATEWAY_FAILED, gatewayDiagnostic(null))
    }

    @Test fun gatewayRequiresTheOriginalAccountAndTheSelectedListedBot() {
        val binding = SpeechBinding("studio", "ivy")
        assertTrue(binding.matches("studio", "ivy", listOf("ivy", "wren")))
        assertFalse(binding.matches("other", "ivy", listOf("ivy")))
        assertFalse(binding.matches("studio", "wren", listOf("ivy", "wren")))
        assertFalse(binding.matches("studio", "ivy", listOf("wren")))
        assertFalse(SpeechBinding("", "ivy").matches("", "ivy", listOf("ivy")))
        assertFalse(SpeechBinding("studio", "").matches("studio", "", listOf("")))
    }
}
