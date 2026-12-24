package com.hqbot.android.viewer

import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import org.json.JSONObject

internal enum class Control {
    ViewOnly, Available, Other, Requesting, Held, Releasing;

    val needsRelease get() = this == Held || this == Requesting || this == Releasing
}

internal const val CONTROL_LOST = "Control changed. Viewing stopped. Open the viewer again to watch."
internal const val RELEASE_UNKNOWN = "Viewing stopped. The gateway didn’t confirm the handoff. Check control on the gateway."

// A server saying "mine" is not consent. Only a local request on this connection can open the input gate.
internal data class ControlGate(val phase: Control = Control.ViewOnly, val epoch: Long? = null) {
    fun request(): ControlGate {
        check(phase == Control.Available)
        return copy(phase = Control.Requesting)
    }

    fun release(): ControlGate {
        check(phase == Control.Held || phase == Control.Requesting)
        return copy(phase = Control.Releasing)
    }

    fun observe(state: WatchState): ControlGate {
        if (epoch != null && state.epoch != null && state.epoch < epoch) throw ViewerProblem(CONTROL_LOST)
        val mine = state.mine && state.holder != Holder.Bot
        val next = when {
            phase == Control.Releasing && mine -> Control.Releasing
            phase == Control.Held && (!state.held || state.epoch != epoch || state.inputBlocked) ->
                throw ViewerProblem(CONTROL_LOST)
            mine && phase != Control.Requesting && phase != Control.Held -> throw ViewerProblem(CONTROL_LOST)
            mine && state.holder == Holder.Waiting -> Control.Requesting
            mine && (!state.held || state.inputBlocked || !state.usableTab) -> throw ViewerProblem(CONTROL_LOST)
            mine -> Control.Held
            phase == Control.Requesting && state.holder == Holder.Bot -> Control.Requesting
            phase == Control.Requesting -> throw ViewerProblem(CONTROL_LOST)
            state.holder != Holder.Bot -> Control.Other
            state.canRequest -> Control.Available
            else -> Control.ViewOnly
        }
        return ControlGate(next, state.epoch ?: epoch)
    }

    fun observe(lease: ScreenLease?, hash: String?, permitted: Boolean): ControlGate {
        if (epoch != null && (lease == null || lease.epoch < epoch)) throw ViewerProblem(CONTROL_LOST)
        val mine = lease?.ours(hash) == true
        val next = when {
            phase == Control.Releasing && mine -> throw ViewerProblem(RELEASE_UNKNOWN)
            phase == Control.Held && (!mine || lease?.epoch != epoch || !permitted) -> throw ViewerProblem(CONTROL_LOST)
            phase == Control.Requesting && (!mine || !permitted || epoch == null || lease.epoch <= epoch) ->
                throw ViewerProblem(CONTROL_LOST)
            mine && phase != Control.Requesting && phase != Control.Held -> throw ViewerProblem(CONTROL_LOST)
            mine -> Control.Held
            lease?.human == true -> Control.Other
            lease == null || hash == null || !validViewerHash(hash) || !permitted -> Control.ViewOnly
            else -> Control.Available
        }
        return ControlGate(next, lease?.epoch)
    }
}

internal data class Fraction(val x: Float, val y: Float) {
    val valid get() = x in 0f..1f && y in 0f..1f
}

internal enum class ManualAction(val label: String) {
    Click("Click"), Up("Scroll up"), Down("Scroll down"),
    Tab("Tab"), Enter("Enter"), Escape("Esc"),
    Back("Back"), Forward("Forward"), Reload("Reload");

    val navigation get() = this == Back || this == Forward || this == Reload
}

// Position and navigation commands are unavailable while the site presents a question.
internal fun ControlGate.browserInput(
    state: WatchState,
    tab: String?,
    action: ManualAction,
    point: Fraction,
): JSONObject? {
    if (phase != Control.Held || !state.held || epoch != state.epoch || !point.valid ||
        state.inputBlocked || state.dialog != null || state.tab != tab || tab == null || state.tabs.none { it.id == tab }
    ) return null
    fun normalized(value: Float) = (value * 10_000).roundToInt() / 10_000.0
    fun atCursor(kind: String) = type(kind).put("x", normalized(point.x)).put("y", normalized(point.y))
    val command = when (action) {
        ManualAction.Click -> atCursor("tap")
        ManualAction.Up, ManualAction.Down ->
            atCursor("scroll").put("dx", 0).put("dy", if (action == ManualAction.Up) -320 else 320)
        ManualAction.Tab, ManualAction.Enter, ManualAction.Escape -> type("key").put("key", action.name)
        ManualAction.Back, ManualAction.Forward, ManualAction.Reload -> type("nav").put("action", action.name.lowercase())
    }
    return command.put("epoch", epoch)
}

internal fun ControlGate.screenInput(
    expectedEpoch: Long?,
    action: ManualAction,
    point: Fraction,
    width: Int,
    height: Int,
): List<ByteArray> {
    if (phase != Control.Held || epoch == null || epoch != expectedEpoch || !point.valid ||
        width !in 1..8192 || height !in 1..8192 || action.navigation
    ) return emptyList()
    val symbol = when (action) {
        ManualAction.Tab -> 0xff09
        ManualAction.Enter -> 0xff0d
        ManualAction.Escape -> 0xff1b
        else -> null
    }
    if (symbol != null) {
        fun key(down: Boolean) = ByteBuffer.allocate(8).put(4).put(if (down) 1.toByte() else 0.toByte())
            .putShort(0).putInt(symbol).array()
        return listOf(key(true), key(false))
    }
    val x = (point.x * (width - 1)).roundToInt()
    val y = (point.y * (height - 1)).roundToInt()
    val mask = when (action) {
        ManualAction.Click -> 1
        ManualAction.Up -> 8
        ManualAction.Down -> 16
        else -> return emptyList()
    }
    fun pointer(buttons: Int) = ByteBuffer.allocate(6).put(5).put(buttons.toByte())
        .putShort(x.toShort()).putShort(y.toShort()).array()
    return listOf(pointer(mask), pointer(0))
}

internal data class ViewTransform(val zoom: Float = 1f, val panX: Float = 0f, val panY: Float = 0f)

// Shared by painting, local zoom, accessibility movement and tap hit testing. Letterboxing is never clickable.
internal class ViewPlacement(
    stageWidth: Int,
    stageHeight: Int,
    imageWidth: Int,
    imageHeight: Int,
    transform: ViewTransform,
) {
    private val w = stageWidth.coerceAtLeast(1).toFloat()
    private val h = stageHeight.coerceAtLeast(1).toFloat()
    private val cx = w / 2
    private val cy = h / 2
    private val iw = imageWidth.coerceAtLeast(1)
    private val ih = imageHeight.coerceAtLeast(1)
    private val fit = min(w / iw, h / ih)
    val zoom = transform.zoom.finiteOr(1f).coerceIn(1f, 4f)
    val width = iw * fit * zoom
    val height = ih * fit * zoom
    private val x = clamp(transform.panX, width, w)
    private val y = clamp(transform.panY, height, h)
    val left = cx + x - width / 2
    val top = cy + y - height / 2

    private fun Float.finiteOr(fallback: Float) = if (isFinite()) this else fallback
    private fun clamp(offset: Float, content: Float, stage: Float): Float {
        val edge = max(0f, (content - stage) / 2)
        return offset.finiteOr(0f).coerceIn(-edge, edge)
    }

    fun change(
        factor: Float = 1f,
        dx: Float = 0f,
        dy: Float = 0f,
        anchorX: Float = cx,
        anchorY: Float = cy,
    ): ViewTransform {
        val target = (zoom * factor.finiteOr(1f)).coerceIn(1f, 4f)
        if (target == 1f) return ViewTransform()
        val scale = target / zoom
        return ViewTransform(
            target,
            clamp(x * scale + (anchorX - cx) * (1 - scale) + dx, width * scale, w),
            clamp(y * scale + (anchorY - cy) * (1 - scale) + dy, height * scale, h),
        )
    }

    fun hit(px: Float, py: Float): Fraction? {
        if (px !in 0f..w || py !in 0f..h) return null
        return Fraction((px - left) / width, (py - top) / height).takeIf { it.valid }
    }

    fun keepVisible(point: Fraction): ViewTransform {
        val px = left + width * point.x
        val py = top + height * point.y
        return change(dx = px.coerceIn(0f, w) - px, dy = py.coerceIn(0f, h) - py)
    }
}
