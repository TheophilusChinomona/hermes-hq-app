package com.hqbot.android.speech

import android.view.View
import android.view.ViewTreeObserver
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInspectionMode
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * Remember once inside the host's account/Bot/chat key and share with chat and Settings.
 * Pass null for offline, read-only or non-Hermes gateways. The host owns other media
 * and supplies only the visible, final assistant reply to toggle.
 */
@Composable
fun rememberSpeechReader(
    api: HqApi?,
    demo: Boolean,
    value: String,
    rate: Float,
    onPreference: (String) -> Unit,
    onIssue: (String) -> Unit
): SpeechReader {
    val simulated = demo || LocalInspectionMode.current || api?.demo == true
    val live = if (simulated) null else api
    val context = if (simulated) null else LocalContext.current.applicationContext
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val account = live?.accountId
    val profile = live?.profile
    return key(account, profile, simulated, context, lifecycle) {
        val scope = rememberCoroutineScope()
        val currentApi by rememberUpdatedState(live)
        val save by rememberUpdatedState(onPreference)
        val report by rememberUpdatedState(onIssue)
        val reader = remember {
            val device = if (simulated) DemoSpeech() else {
                val remote = if (account != null && profile != null) {
                    SpeechGateway(SpeechBinding(account, profile)) { currentApi }
                } else null
                AndroidSpeech(requireNotNull(context), remote)
            }
            SpeechReader(
                scope, device, value, rate,
                { lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) },
                { save(it) }, { report(it) }
            )
        }
        SpeechWindow(reader)
        DisposableEffect(reader) {
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_PAUSE -> reader.interrupt("Reading paused while you were away.")
                    Lifecycle.Event.ON_STOP -> reader.background()
                    Lifecycle.Event.ON_RESUME -> reader.returned()
                    Lifecycle.Event.ON_DESTROY -> reader.dispose()
                    else -> Unit
                }
            }
            lifecycle.addObserver(observer)
            onDispose {
                lifecycle.removeObserver(observer)
                reader.dispose()
            }
        }
        SideEffect { reader.sync(value, rate) }
        reader
    }
}

@Composable
internal fun SpeechWindow(reader: SpeechReader) {
    val view = LocalView.current
    DisposableEffect(reader, view) {
        val detach = reader.attach(view)
        onDispose { detach() }
    }
}

class SpeechReader internal constructor(
    private val scope: CoroutineScope,
    private val device: SpeechDevice,
    value: String,
    rate: Float,
    resumed: () -> Boolean,
    private val save: (String) -> Unit,
    private val report: (String) -> Unit
) {
    internal val demo = device is DemoSpeech
    internal val connected get() = device.connected
    private var supplied = value
    private var defaultRate by mutableFloatStateOf(speechRate(rate))
    internal var preferences by mutableStateOf(SpeechPreferences.decode(value, demo))
        private set
    internal val speed get() = preferences.speed ?: defaultRate
    internal var status by mutableStateOf(SpeechStatus())
        private set
    internal var lastIssue by mutableStateOf<String?>(null)
        private set
    internal var voices by mutableStateOf<List<InstalledVoice>?>(null)
        private set
    internal var checking by mutableStateOf(false)
        private set
    internal var catalogIssue by mutableStateOf<String?>(null)
        private set
    internal var demoOutput by mutableStateOf("Headphones")
        private set
    internal var demoMissing by mutableStateOf(false)
        private set

    private var disposed = false
    private var systemSettings = false
    private var inSettings = false
    private var lookup: Job? = null
    private var lookupId = 0
    private val windows = mutableMapOf<Any, View>()
    private val playback = SpeechPlayback(
        scope, device, { resumed() && windows.values.any { it.isAttachedToWindow && it.hasWindowFocus() } },
        { status = it }, ::issue
    )

    /** True while this reader owns a reply or preview, including preparation and pause. */
    val speaking: Boolean get() = status.phase != SpeechPhase.Idle
    val paused: Boolean get() = status.phase == SpeechPhase.Paused

    fun isReading(text: String, messageId: String? = null): Boolean =
        speaking && playback.matches(text, messageId)

    private var automatic = false
    internal var stopCount by mutableStateOf(0L)
        private set

    /** Automatic reading never sends chat content to a speech service. */
    internal fun readNewReply(text: String, messageId: String) {
        if (disposed || speaking) return
        lastIssue = null
        automatic = true
        playback.start(text, messageId, ReadingKind.Reply, preferences.plan(ReadingKind.Reply, speed, connected = false))
    }

    internal fun stopAutomatic() {
        if (automatic && speaking) stop()
    }

    fun toggle(text: String) = toggle(text, null)

    /** Pass a stable message id when two distinct replies might have identical text. */
    fun toggle(text: String, messageId: String?) {
        if (disposed) return
        lastIssue = null
        stopCount++
        automatic = false
        playback.toggle(text, messageId, preferences.plan(ReadingKind.Reply, speed, connected))
    }

    fun stop() {
        stopCount++
        automatic = false
        playback.stop()
    }
    fun pause() = playback.pause()
    fun resume() {
        lastIssue = null
        playback.resume()
    }

    internal fun interrupt(reason: String) = playback.pause(reason)

    internal fun attach(view: View): () -> Unit {
        val key = Any()
        windows[key] = view
        val observer = view.viewTreeObserver
        val listener = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
            if (!focused && windows.values.none { it.hasWindowFocus() }) {
                interrupt("Reading paused when this window lost focus.")
            }
        }
        observer.addOnWindowFocusChangeListener(listener)
        return {
            windows.remove(key)
            if (observer.isAlive) observer.removeOnWindowFocusChangeListener(listener)
        }
    }

    internal fun sync(value: String, rate: Float) {
        if (disposed) return
        val next = if (supplied == value) preferences else SpeechPreferences.decode(value, demo)
        val incoming = speechRate(rate)
        if (next != preferences || (next.speed ?: incoming) != speed) stop()
        supplied = value
        defaultRate = incoming
        preferences = next
    }

    internal fun edit(next: SpeechPreferences) {
        if (disposed || preferences == next || next.hermes && !preferences.hermes && !connected) return
        stop()
        lastIssue = null
        preferences = next
        save(next.encoded(demo))
    }

    internal fun preview(kind: ReadingKind) {
        if (disposed || kind == ReadingKind.Reply) return
        if (kind == ReadingKind.DemoReply && !demo) return
        val plan = preferences.plan(kind, speed, connected)
        if (kind == ReadingKind.GatewayPreview && !plan.gateway) {
            issue(NO_GATEWAY)
            return
        }
        val selected = preferences.voice?.language?.let(Locale::forLanguageTag)
        val locale = selected ?: voices?.let { automaticVoice(it, Locale.getDefault())?.locale }
        val sample = when (kind) {
            ReadingKind.DemoReply -> DEMO_REPLY
            ReadingKind.AndroidPreview -> voiceSample(locale?.language)
            else -> voiceSample(null)
        }
        lastIssue = null
        stopCount++
        automatic = false
        playback.start(sample, null, kind, plan)
    }

    internal fun showSettings() {
        inSettings = true
        checkVoices()
    }

    internal fun hideSettings() {
        inSettings = false
        if (status.kind != ReadingKind.Reply) stop()
        lookupId++
        lookup?.cancel()
        lookup = null
        checking = false
        voices = null
        catalogIssue = null
    }

    internal fun checkVoices() {
        if (disposed) return
        if (lastIssue == NO_ENGINE || lastIssue == NO_VOICE || lastIssue == MISSING_VOICE) lastIssue = null
        val id = ++lookupId
        lookup?.cancel()
        checking = true
        catalogIssue = null
        lookup = scope.launch {
            try {
                val installed = device.voices()
                if (id == lookupId) {
                    voices = installed
                    if (installed.isEmpty()) catalogIssue = NO_VOICE
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (id == lookupId) {
                    voices = emptyList()
                    catalogIssue = NO_ENGINE
                }
            } finally {
                if (id == lookupId) checking = false
            }
        }
    }

    internal fun simulateMissing() {
        val simulated = device as? DemoSpeech ?: return
        stop()
        lastIssue = null
        demoMissing = !demoMissing
        simulated.unavailable = demoMissing
        checkVoices()
    }

    internal fun selectDemoOutput(label: String) {
        if (!demo || demoOutput == label) return
        interrupt(AUDIO_CHANGED)
        demoOutput = label
    }

    internal fun leavingForSettings() {
        if (demo) return
        interrupt("Check the media output before resuming.")
        systemSettings = true
    }

    internal fun settingsUnavailable() {
        systemSettings = false
        issue("Couldn’t open Android settings. Open Settings on your device and check sound or text-to-speech.")
    }

    internal fun background() {
        if (!systemSettings || !paused) stop()
    }

    internal fun returned() {
        systemSettings = false
        if (inSettings) checkVoices()
    }

    internal fun dispose() {
        if (disposed) return
        disposed = true
        lookupId++
        lookup?.cancel()
        playback.dispose()
        windows.clear()
    }

    private fun issue(message: String) {
        if (disposed) return
        lastIssue = message
        report(message)
    }
}

private fun voiceSample(language: String?) = when (language) {
    "de" -> "So klingen meine Antworten."
    "es" -> "Así sonarán mis respuestas."
    "fr" -> "Voici comment je lirai mes réponses."
    "it" -> "Questa è la voce delle mie risposte."
    "ja" -> "この声で返信を読み上げます。"
    "pt" -> "É assim que as minhas respostas vão soar."
    "zh" -> "我会用这个声音朗读回复。"
    else -> "This is how replies will sound."
}
