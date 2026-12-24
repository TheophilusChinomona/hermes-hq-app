package com.hqbot.android.speech

import java.util.Locale
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull

internal const val DEMO_REPLY =
    "At sunrise, the lantern makers opened their workshop. A row of blue paper birds sat on the windowsill, " +
    "each holding a tiny folded map. Their first stop was the floating garden. " +
    "Beyond its gate, a team of beetles was painting signs for the evening parade. " +
    "The birds unfolded their maps and traced a route past the fountain, over the bridge and through the market. " +
    "At the last turn they found a box of colored ribbons. Every bird chose one to carry home. " +
    "By sunset the workshop was glowing. The ribbons fluttered from each lantern, " +
    "and the whole garden gathered to watch the lights drift across the water."

/** No Context, audio focus, platform engine, account or network dependency. */
internal class DemoSpeech : SpeechDevice {
    override val connected = false
    var unavailable = false
    private val samples = listOf(
        InstalledVoice(VoiceKey("fictional", "Lark", "en-US"), system = true),
        InstalledVoice(VoiceKey("fictional", "Reed", "en-GB")),
        InstalledVoice(VoiceKey("fictional", "Sol", "es-ES")),
        InstalledVoice(VoiceKey("fictional", "Iris", "fr-FR"))
    )

    override suspend fun voices() = if (unavailable) emptyList() else samples

    override fun focus(lost: (String) -> Unit) = object : SpeechFocus {
        private var open = true
        override fun current() = open
        override fun close() { open = false }
    }

    override fun output(plan: SpeechPlan) = object : SpeechOutput {
        override suspend fun prepare(text: String, gateway: Boolean): SpeechClip {
            if (gateway) throw SpeechProblem(NO_GATEWAY)
            chooseVoice(voices(), plan.voice, Locale.ENGLISH)
            return SilentClip((text.length * 38L).coerceIn(3_500L, 6_000L) / plan.rate)
        }

        override fun close() = Unit
    }

    private class SilentClip(duration: Float) : SpeechClip {
        private var remaining = duration.toLong()
        private var interrupted: CompletableDeferred<Unit>? = null

        override suspend fun play(started: () -> Unit, outputChanged: () -> Unit): Boolean {
            val signal = CompletableDeferred<Unit>()
            interrupted = signal
            val start = System.nanoTime()
            started()
            val completed = withTimeoutOrNull(remaining) { signal.await() } == null
            remaining = (remaining - (System.nanoTime() - start) / 1_000_000L).coerceAtLeast(1)
            interrupted = null
            return completed
        }

        override fun pause() { interrupted?.complete(Unit) }
        override fun close() { interrupted?.cancel() }
    }
}
