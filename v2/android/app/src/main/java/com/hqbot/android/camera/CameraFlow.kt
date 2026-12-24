package com.hqbot.android.camera

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal enum class Phase {
    Waiting, Permission, Asking, Denied, Opening, Live, Capturing, Developing, Review, Failed, Paused, Closed
}

internal data class CameraUi(
    val flash: Flash,
    val epoch: Long = 0,
    val phase: Phase = Phase.Waiting,
    val front: Boolean = false,
    val lens: Lens? = null,
    val grid: Boolean = false,
    val zoom: Float = 1f,
    val rejected: Boolean = false
) {
    val activeFlash get() = lens?.effectiveFlash(flash) ?: Flash.Off
    val usesCamera get() = phase == Phase.Opening || phase == Phase.Live || phase == Phase.Capturing
    val needsAccess get() = usesCamera || phase == Phase.Developing || phase == Phase.Review || phase == Phase.Failed
}

/**
 * All transitions, including permission and camera callbacks, run on the main thread.
 * A new epoch retires every callback, timeout and control from the previous take.
 * Nothing in the public state contains a photo or goes into saved instance state.
 */
internal class CameraFlow(
    val demo: Boolean,
    initialFlash: String,
    private val isCurrent: () -> Boolean,
    private val foreground: () -> Boolean,
    private val hasPermission: () -> Boolean,
    private val release: () -> Unit,
    private val onFlash: (String) -> Unit,
    private val onAttach: (ByteArray) -> Boolean,
    private val onClose: () -> Unit,
    private val onSystemCamera: () -> Unit
) {
    private val changes = MutableStateFlow(CameraUi(Flash.parse(initialFlash)))
    val ui = changes.asStateFlow()
    val state get() = changes.value
    private var permissionResult: Boolean? = null
    private var jpeg: ByteArray? = null
    private var attaching = false

    private fun reset(phase: Phase, front: Boolean = state.front) {
        changes.value = state.copy(
            phase = phase, epoch = state.epoch + 1, front = front,
            lens = null, zoom = 1f, rejected = false
        )
        permissionResult = null
        jpeg?.fill(0)
        jpeg = null
        release()
    }

    fun dispose() {
        if (state.phase != Phase.Closed) reset(Phase.Closed)
    }

    fun ownerValid(): Boolean {
        if (state.phase == Phase.Closed) return false
        if (isCurrent()) return true
        dispose()
        return false
    }

    fun lostFocus(stopped: Boolean = false) {
        if (!ownerValid()) return
        // The system permission dialog temporarily takes window focus. There is
        // no stream or image in Asking, and a real background transition retires it.
        if (state.needsAccess || (stopped && state.phase == Phase.Asking)) reset(Phase.Paused)
    }

    fun foregroundChanged() {
        if (!ownerValid()) return
        if (!foreground()) return lostFocus()
        when (state.phase) {
            Phase.Waiting -> open()
            Phase.Asking -> permissionResult?.let { granted ->
                if (granted && hasPermission()) open() else reset(Phase.Denied)
            }
            else -> if (state.needsAccess && !demo && !hasPermission()) reset(Phase.Denied)
        }
    }

    fun valid(epoch: Long, vararg phases: Phase): Boolean {
        if (epoch != state.epoch || !ownerValid() || state.phase !in phases) return false
        if (!foreground()) {
            lostFocus()
            return false
        }
        if (state.needsAccess && !demo && !hasPermission()) {
            reset(Phase.Denied)
            return false
        }
        return true
    }

    fun requestPermission(epoch: Long, launch: (Long) -> Unit) {
        if (demo || !valid(epoch, Phase.Permission, Phase.Denied)) return
        if (hasPermission()) return open()
        reset(Phase.Asking)
        val token = state.epoch
        if (!valid(token, Phase.Asking)) {
            if (state.phase == Phase.Asking) reset(Phase.Paused)
            return
        }
        try {
            launch(token)
        } catch (_: RuntimeException) {
            permissionReturned(token, false)
        }
    }

    fun permissionReturned(epoch: Long, granted: Boolean) {
        if (demo || epoch != state.epoch || !ownerValid() || state.phase != Phase.Asking || permissionResult != null) return
        permissionResult = granted
        foregroundChanged()
    }

    private fun open(front: Boolean = state.front) {
        if (!ownerValid() || !foreground()) return
        if (!demo && !hasPermission()) return reset(Phase.Permission)
        reset(Phase.Opening, front)
        if (demo) ready(state.epoch, Lens.demo(front))
    }

    fun retry(epoch: Long) {
        if (valid(epoch, Phase.Failed, Phase.Paused, Phase.Review) && !attaching) open()
    }

    fun ready(epoch: Long, lens: Lens) {
        if (!valid(epoch, Phase.Opening)) return
        changes.value = state.copy(phase = Phase.Live, front = lens.front, lens = lens)
    }

    fun fail(epoch: Long) {
        if (valid(epoch, Phase.Opening, Phase.Live, Phase.Capturing, Phase.Developing)) reset(Phase.Failed)
    }

    fun switchLens(epoch: Long) {
        if (valid(epoch, Phase.Live) && state.lens?.canSwitch == true) open(!state.front)
    }

    fun toggleGrid(epoch: Long) {
        if (valid(epoch, Phase.Live)) changes.value = state.copy(grid = !state.grid)
    }

    fun cycleFlash(epoch: Long) {
        if (!valid(epoch, Phase.Live)) return
        val lens = state.lens ?: return
        if (lens.flashes.size < 2) return
        val next = state.activeFlash.next(lens.flashes)
        changes.value = state.copy(flash = next)
        if (valid(epoch, Phase.Live)) onFlash(next.wire)
        ownerValid()
    }

    fun zoom(epoch: Long, requested: Float) {
        if (!valid(epoch, Phase.Live) || !requested.isFinite()) return
        val range = state.lens?.zoom ?: return
        changes.value = state.copy(zoom = range.clamp(requested))
    }

    fun shutter(epoch: Long): Boolean {
        if (!valid(epoch, Phase.Live)) return false
        changes.value = state.copy(phase = Phase.Capturing)
        return true
    }

    fun develop(epoch: Long): Boolean {
        if (!valid(epoch, Phase.Capturing)) return false
        changes.value = state.copy(phase = Phase.Developing)
        release()
        return valid(epoch, Phase.Developing)
    }

    /** Takes ownership of the bytes, including when the result is stale. */
    fun review(epoch: Long, data: ByteArray): Boolean {
        if (!valid(epoch, Phase.Developing)) {
            if (data !== jpeg) data.fill(0)
            return false
        }
        if (!looksLikeJpeg(data)) {
            data.fill(0)
            fail(epoch)
            return false
        }
        jpeg = data
        changes.value = state.copy(phase = Phase.Review)
        return true
    }

    fun usePhoto(epoch: Long) {
        if (attaching || !valid(epoch, Phase.Review)) return
        val source = jpeg ?: return
        attaching = true
        // A rejected import must not be able to mutate the next retry. The parent
        // may keep an accepted copy while it normalizes the photo asynchronously.
        val accepted = try {
            val copy = source.copyOf()
            if (!valid(epoch, Phase.Review)) {
                copy.fill(0)
                return
            }
            onAttach(copy)
        } catch (_: RuntimeException) {
            false
        } catch (_: OutOfMemoryError) {
            false
        } finally {
            attaching = false
        }
        if (!valid(epoch, Phase.Review)) return
        if (accepted) close() else changes.value = state.copy(rejected = true)
    }

    fun systemCamera(epoch: Long) {
        if (demo || !valid(epoch, Phase.Live, Phase.Failed)) return
        reset(Phase.Paused)
        if (!ownerValid() || !foreground()) return
        if (!hasPermission()) {
            changes.value = state.copy(phase = Phase.Denied)
            return
        }
        // The parent owns dismissal, the system request, and its result token.
        changes.value = state.copy(phase = Phase.Closed)
        onSystemCamera()
    }

    fun close() {
        if (!ownerValid() || attaching) return
        dispose()
        if (isCurrent()) onClose()
    }
}
