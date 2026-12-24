package com.hqbot.android.viewer

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.hqbot.android.HqApi
import java.io.FileNotFoundException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeout
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONException
import org.json.JSONObject

internal typealias ViewerStream = suspend (String, Map<String, String>, WebSocketListener) -> WebSocket

internal data class ViewerTarget(
    val account: String,
    val chatProfile: String,
    val profile: String,
    val sessionId: String,
    val browser: Boolean,
    val demo: Boolean,
    val displayName: String? = null,
) {
    val name get() = if (demo) studioName(profile) else displayName?.takeIf { it.isNotBlank() }
        ?: profile.takeIf(::validProfile) ?: "Bot"
    val sameChat get() = if (demo) studioName(chatProfile) == name else chatProfile == profile

    fun current(api: HqApi) = api.demo == demo && api.accountId == account && api.profile == chatProfile &&
        (demo || account.isNotBlank() && validProfile(profile) && (profile == chatProfile || profile in api.profiles))
}

internal enum class ViewerStep { New, Checking, Ready, Connecting, Live, Stopped, Error }

internal class ViewerPicture(val serial: Long, val bitmap: Bitmap, val width: Int, val height: Int)
internal data class InputTarget(val epoch: Long, val tab: String?, val width: Int, val height: Int)

internal data class ViewerState(
    val step: ViewerStep = ViewerStep.New,
    val message: String? = null,
    val rows: List<BrowserRow> = emptyList(),
    val screen: ScreenStatus? = null,
    val watch: WatchState? = null,
    val control: ControlGate = ControlGate(),
    val switching: Boolean = false,
    val picture: ViewerPicture? = null,
    val studio: Studio? = null,
) {
    val hasPicture get() = picture != null || studio != null
    val width get() = picture?.width ?: STUDIO_WIDTH
    val height get() = picture?.height ?: STUDIO_HEIGHT
    val inputTarget: InputTarget?
        get() {
            val epoch = control.epoch ?: return null
            if (step != ViewerStep.Live || !hasPicture || switching || control.phase != Control.Held) return null
            return InputTarget(epoch, watch?.tab, width, height)
        }
}

// One instance per visit to a single target. Every mutable UI field and every input decision lives on Main.
// Socket failures set transportLost immediately, before their UI callback reaches the main dispatcher.
internal abstract class ViewerSession(
    val api: HqApi,
    val target: ViewerTarget,
    dispatcher: CoroutineDispatcher = Dispatchers.Main.immediate,
) {
    protected val scope = CoroutineScope(SupervisorJob() + dispatcher)
    var state by mutableStateOf(ViewerState())
        protected set

    @Volatile protected var stopped = false
    @Volatile protected var transportLost = false
    private var presented: CompletableDeferred<Unit>? = null

    fun foreground(visible: Boolean) {
        if (stopped) return
        if (!visible) {
            if (state.step != ViewerStep.New) stop("Viewing stopped when this window lost focus.")
        } else if (state.step == ViewerStep.New && current()) {
            state = ViewerState(step = ViewerStep.Checking)
            guarded { checkSetup() }
        }
    }

    fun stop(message: String? = null, error: Boolean = false) {
        if (stopped) return
        stopped = true
        val uncertain = error && !target.demo && state.control.phase.needsRelease &&
            message != RELEASE_UNKNOWN && message != CONTROL_LOST
        try {
            closeViewer()
        } finally {
            presented?.cancel()
            presented = null
            scope.cancel()
            val detail = if (uncertain) "${message.orEmpty()} Check the gateway to confirm control was returned." else message
            state = ViewerState(if (error) ViewerStep.Error else ViewerStep.Stopped, detail)
        }
    }

    protected fun fail(message: String) = stop(message, error = true)

    protected fun current(): Boolean {
        if (stopped) return false
        if (!target.current(api)) {
            stop("The active Bot or gateway changed. Open the viewer again.")
            return false
        }
        return !transportLost
    }

    protected fun disconnected(message: String) {
        transportLost = true
        scope.launch { fail(message) }
    }

    protected fun guarded(block: suspend () -> Unit) = scope.launch {
        if (!current()) return@launch
        try {
            block()
        } catch (e: ViewerProblem) {
            fail(e.detail)
        } catch (_: TimeoutCancellationException) {
            fail("The gateway took too long to answer. Check the connection and try again.")
        } catch (_: CancellationException) {
            if (isActive) fail("The connection was interrupted. Try again.")
        } catch (_: JSONException) {
            fail("The gateway sent an unreadable update. Check the viewing service and try again.")
        } catch (_: Exception) {
            fail("Couldn’t reach the viewing service. Check your gateway connection and try again.")
        } catch (_: OutOfMemoryError) {
            fail("This picture needs more memory. Try a smaller screen resolution.")
        }
    }

    protected abstract suspend fun checkSetup()
    protected open fun closeViewer() {}
    protected abstract suspend fun connect(row: BrowserRow?)
    protected abstract suspend fun requestInput()
    protected abstract suspend fun releaseInput()
    protected abstract fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget)
    protected open fun selectTab(id: String?) {}
    open fun resize(size: ViewSize) {}

    fun join(id: String? = null) {
        if (!current() || state.step != ViewerStep.Ready) return
        val row = if (target.browser) {
            state.rows.firstOrNull { it.id == id } ?: return
        } else null
        if (!target.browser && state.screen == null) return
        state = state.copy(step = ViewerStep.Connecting, message = null)
        guarded { connect(row) }
    }

    fun take() {
        if (!current() || state.step != ViewerStep.Live || !state.hasPicture || state.switching ||
            state.control.phase != Control.Available
        ) return
        state = state.copy(control = state.control.request())
        guarded { requestInput() }
    }

    fun give() {
        if (!current() || state.control.phase !in setOf(Control.Requesting, Control.Held)) return
        state = state.copy(control = state.control.release())
        guarded { releaseInput() }
    }

    fun command(action: ManualAction, point: Fraction, stamp: InputTarget) {
        if (!current() || state.inputTarget != stamp || !point.valid || !target.browser && action.navigation) return
        sendInput(action, point, stamp)
    }

    private var answered: Pair<Long, Long>? = null
    protected open fun browserPacket(data: org.json.JSONObject): Boolean = false

    fun browserEntry(entry: WatchEntry, stamp: InputTarget, expected: WatchState): Boolean {
        if (!target.browser || api.readOnly || !current() || state.inputTarget != stamp || state.watch != expected)
            return false
        val packet = state.control.browserEntry(expected, stamp, entry) ?: return false
        val answer = expected.dialog?.let { stamp.epoch to it.id }
        if (answer != null && answered == answer) return false
        if (!browserPacket(packet)) return false
        if (answer != null) answered = answer
        return true
    }

    protected open fun pressKeys(keys: DisplayKeys): Boolean = false

    fun keyboard(keys: DisplayKeys, stamp: InputTarget): Boolean {
        if (target.browser || api.readOnly || !current() || state.inputTarget != stamp ||
            state.screen?.inputNotice != null) return false
        return pressKeys(keys)
    }

    fun tab(id: String?) {
        if (!current() || !target.browser || state.step != ViewerStep.Live ||
            state.switching || state.control.phase.needsRelease
        ) return
        val watch = state.watch ?: return
        if (id == null && watch.follow || id != null && watch.tabs.none { it.id == id }) return
        selectTab(id)
    }

    // One outstanding frame. An ack / incremental request follows presentation, or discarding stale pixels.
    protected suspend fun present(picture: ViewerPicture) {
        if (!current()) return
        val signal = CompletableDeferred<Unit>()
        presented = signal
        state = state.copy(step = ViewerStep.Live, picture = picture)
        withTimeout(8_000) { signal.await() }
        presented = null
    }

    fun painted(serial: Long) {
        if (state.picture?.serial == serial) presented?.complete(Unit)
    }

    protected fun clearPicture() {
        state = state.copy(picture = null)
        presented?.complete(Unit)
    }
}

// HqApi exposes no typed HTTP status. Only an explicit missing-route response allows legacy discovery.
internal fun routeMissing(error: Exception): Boolean {
    if (error is com.hqbot.android.GatewayError) return error.code == 404
    if (error is FileNotFoundException) return true
    val message = error.message?.trim() ?: return false
    return Regex("(?i)^(?:HTTP(?:/\\d(?:\\.\\d)?)?\\s+)?404(?:\\b.*)?$").matches(message)
}

internal suspend fun HqApi.pluginHealth(path: String): JSONObject? {
    require(path == SCREEN_HEALTH || path == LEGACY_SCREEN_HEALTH || BrowserPlugin.entries.any { it.health == path })
    return try {
        withTimeout(8_000) { request(path, profile = "default") }
    } catch (e: Exception) {
        if (e is CancellationException || !routeMissing(e)) throw e
        null
    }
}

// Read JPEG dimensions before allocating. Only display images can be sampled, never a tile of the framebuffer.
internal fun decodeJpeg(bytes: ByteArray, width: Int? = null, height: Int? = null): Bitmap {
    if (bytes.size !in 5..IMAGE_LIMIT || bytes[0] != (-1).toByte() || bytes[1] != (-40).toByte()) invalidFrame()
    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
    val w = opts.outWidth
    val h = opts.outHeight
    if (opts.outMimeType != "image/jpeg" || w !in 1..8192 || h !in 1..8192 || w * h > 33_554_432) invalidFrame()
    if (width != null && (w != width || h != height)) invalidFrame()
    opts.inJustDecodeBounds = false
    opts.inSampleSize = 1
    opts.inPreferredConfig = Bitmap.Config.ARGB_8888
    if (width == null) {
        while ((w / opts.inSampleSize) * (h / opts.inSampleSize) > 4_194_304) opts.inSampleSize *= 2
    }
    return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts) ?: invalidFrame()
}
