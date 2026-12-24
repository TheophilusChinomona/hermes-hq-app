package com.hqbot.android

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.gallery.GalleryPlayer
import com.hqbot.android.gallery.readMediaDetails
import com.hqbot.android.memorecorder.LocalMemoSpeeds
import com.hqbot.android.memorecorder.MemoSpeeds
import com.hqbot.android.speech.SpeechReader
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.first

/** Exactly one explicitly requested take per foreground chat. A draft is bound to
 * the local file ID. Saved messages can read only their own conversation's file. */
internal data class MemoClip(val rowId: String, val file: ChatMedia, val local: Picked? = null) {
    fun belongsTo(m: HqModel): Boolean = if (local != null) {
        val draft = m.draft()
        !draft.uncertain && draft.recording?.matches(local) == true && local in draft.files
    } else {
        m.online && m.chat?.rows?.any { it.key == rowId && it.memoPresentation()?.file == file } == true
    }

    override fun toString() = "MemoClip"
}

internal class MemoPlayback(
    private val m: HqModel,
    private val thread: ThreadRef,
    private val gateway: MobileGateway?,
    private val owner: String?,
    private val speech: SpeechReader,
    private val lifecycle: Lifecycle,
    private val speeds: MemoSpeeds,
    private val allowed: () -> Boolean,
) {
    var clip by mutableStateOf<MemoClip?>(null)
        private set
    var player by mutableStateOf<GalleryPlayer?>(null)
        private set
    var failed by mutableStateOf(false)
        private set
    var attempt by mutableIntStateOf(0)
        private set

    val speed get() = speeds.value
    private fun valid(item: MemoClip) = allowed() && m.inForeground && m.nav.page == "conversation" &&
        lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
        m.account?.key == owner && m.selected?.key == thread.key && m.api === gateway &&
        !m.switching && !m.changing && !m.credentialsForm && m.pendingPicker == null &&
        m.sending[thread.key] != true && m.activeMemo == null && item.belongsTo(m)

    fun stop() {
        clip = null
        player?.release()
        player = null
        failed = false
    }

    fun toggle(item: MemoClip) {
        if (!valid(item)) return
        speech.stop()
        if (clip == item && !failed && player?.failed != true) {
            val output = player
            if (output?.canPlay == true) output.toggle() else stop()
        } else {
            stop()
            attempt++
            clip = item
        }
    }

    fun cycleSpeed() {
        val output = player
        if (output?.fixedSpeed == true) return
        speeds.select(speed.next())
        output?.selectRate(speed.rate)
    }

    fun seek(fraction: Float) {
        val selected = clip ?: return
        if (!fraction.isFinite() || !valid(selected)) return
        player?.let { it.seek((it.duration * fraction.coerceIn(0f, 1f)).toInt()) }
    }

    fun checkOwner() {
        clip?.let { if (!valid(it) || speech.speaking) stop() }
    }

    suspend fun load(item: MemoClip, request: Int, context: android.content.Context) {
        fun current() = request == attempt && clip === item && valid(item) && !speech.speaking
        if (!current()) return
        try {
            val limit = minOf(m.prefs.fileLimit() * FILE_MB, 25 * FILE_MB)
            val data = loadChatAttachment(m, thread, gateway, item.file, item.local, limit)
            if (!current()) return
            val details = withContext(Dispatchers.IO) { readMediaDetails(data, audioOnly = true) }
            if (!current()) return
            val output = GalleryPlayer(context, data, details, mutableIntStateOf(0), speech = true)
            player = output
            output.prepare()
            val ready = withTimeoutOrNull(15_000L) {
                snapshotFlow { output.ready || output.failed }.first { it }
            } == true
            if (!current()) return
            if (!ready || output.failed) {
                output.fail()
                return
            }
            output.selectRate(speed.rate)
            output.toggle()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            if (current()) {
                player?.release()
                player = null
                failed = true
            }
        } finally {
            if (request == attempt && clip === item && !current()) stop()
        }
    }
}

@Composable
internal fun rememberMemoPlayback(m: HqModel, thread: ThreadRef, speech: SpeechReader, enabled: Boolean): MemoPlayback {
    val context = LocalContext.current.applicationContext
    val speeds = LocalMemoSpeeds.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val allowed by rememberUpdatedState(enabled)
    val playback = remember(m, m.account?.key, thread.key, m.api, speech, speeds, lifecycle) {
        MemoPlayback(m, thread, m.api, m.account?.key, speech, lifecycle, speeds) { allowed }
    }
    DisposableEffect(lifecycle, playback) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) playback.stop()
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            playback.stop()
        }
    }
    LaunchedEffect(playback, enabled, m.chat?.rows, m.draft().recording, m.changing,
        m.inForeground, m.online, speech.speaking, m.credentialsForm) {
        playback.checkOwner()
    }
    val clip = playback.clip
    val request = playback.attempt
    LaunchedEffect(playback, clip, request) {
        if (clip != null) playback.load(clip, request, context)
    }
    val output = playback.player
    LaunchedEffect(output, output?.playing) {
        if (output != null) while (output.playing) {
            output.tick()
            delay(125L)
        }
    }
    return playback
}
