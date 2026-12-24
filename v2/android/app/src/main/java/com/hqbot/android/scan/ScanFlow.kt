package com.hqbot.android.scan

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow

internal enum class ScanPhase {
    Waiting, Permission, Asking, Denied, Opening, Live, Paused, CameraError, Picking, Reading,
    Missing, Multiple, Invalid, PhotoError, Sample, Checking, Closed
}

internal data class ScanUi(
    val phase: ScanPhase = ScanPhase.Waiting,
    val epoch: Long = 0,
    val hasTorch: Boolean = false,
    val torch: Boolean = false,
    val canFocus: Boolean = false,
    val focus: ScanPoint? = null,
    val photoFailure: Boolean = false
) {
    val camera get() = phase == ScanPhase.Opening || phase == ScanPhase.Live
    val canChoose get() = when (phase) {
        ScanPhase.Opening, ScanPhase.Live,
        ScanPhase.Permission, ScanPhase.Denied, ScanPhase.Paused, ScanPhase.CameraError,
        ScanPhase.Invalid, ScanPhase.Missing, ScanPhase.Multiple, ScanPhase.PhotoError -> true
        else -> false
    }
}

internal interface ScanSource {
    fun start()
    fun close()
}

internal interface CameraFeed : ScanSource {
    fun light(enabled: Boolean)
    fun focus(point: ScanPoint)
}

/**
 * All transitions run on the main thread. Every source, launcher and UI action
 * belongs to one epoch. Retire it before releasing resources or calling the host.
 * Neither the decoded text nor the selected image belongs in observable state.
 */
internal class ScanFlow(
    val demo: Boolean,
    private val current: () -> Boolean,
    private val foreground: () -> Boolean,
    private val permission: () -> Boolean,
    private val onCode: (String) -> Boolean,
    private val onClose: () -> Unit
) {
    private val changes = MutableStateFlow(ScanUi())
    val ui = changes.asStateFlow()
    val state get() = changes.value
    private var source: ScanSource? = null
    private var launched = false
    private var grant: Boolean? = null
    private var pickerOrigin: ScanUi? = null
    private var selected: ((Long) -> ScanSource)? = null

    private fun enter(phase: ScanPhase, photoFailure: Boolean = false) {
        val old = source
        source = null
        // Cancelling the picker returns to the same choice. Never re-open a
        // camera or restore its torch as a side effect of dismissing Photos.
        pickerOrigin = if (phase == ScanPhase.Picking && !state.camera) state else null
        selected = null
        grant = null
        launched = false
        changes.value = ScanUi(phase, state.epoch + 1, photoFailure = photoFailure)
        old?.close()
    }

    fun dispose() {
        if (state.phase != ScanPhase.Closed) enter(ScanPhase.Closed)
    }

    private fun stillCurrent() = try {
        current()
    } catch (_: RuntimeException) {
        // The host may already have disposed the previous account.
        false
    }

    fun owned(): Boolean {
        if (state.phase == ScanPhase.Closed) return false
        if (stillCurrent()) return true
        dispose()
        return false
    }

    fun close() {
        if (!owned()) return
        dispose()
        if (stillCurrent()) onClose()
    }

    fun pause(stopped: Boolean = false) {
        if (!owned()) return
        // Camera permission and the system picker take focus themselves. No
        // stream runs during either handoff. A stopped read is never resumed.
        if (state.camera || state.phase == ScanPhase.Reading ||
            (stopped && (state.phase == ScanPhase.Asking || selected != null))
        ) enter(ScanPhase.Paused)
    }

    fun reconcile() {
        if (!owned()) return
        if (!foreground()) return pause()
        when (state.phase) {
            ScanPhase.Waiting -> enter(when {
                demo -> ScanPhase.Sample
                permission() -> ScanPhase.Opening
                else -> ScanPhase.Permission
            })
            ScanPhase.Asking -> grant?.let {
                enter(if (it && permission()) ScanPhase.Opening else ScanPhase.Denied)
            }
            ScanPhase.Picking -> selected?.let { create ->
                enter(ScanPhase.Reading)
                if (active(state.epoch)) {
                    source = create(state.epoch)
                    source?.start()
                }
            }
            ScanPhase.Opening, ScanPhase.Live -> if (!permission()) enter(ScanPhase.Denied)
            else -> Unit
        }
    }

    private fun active(epoch: Long): Boolean {
        if (epoch != state.epoch || !owned()) return false
        if (!foreground()) {
            pause()
            return false
        }
        if (state.camera && !permission()) {
            enter(ScanPhase.Denied)
            return false
        }
        return true
    }

    fun useCamera(epoch: Long) {
        if (demo || !state.canChoose || state.camera || !active(epoch)) return
        enter(if (permission()) ScanPhase.Opening else ScanPhase.Asking)
    }

    fun choosePhoto(epoch: Long) {
        if (!demo && state.canChoose && active(epoch)) enter(ScanPhase.Picking)
    }

    fun launch(epoch: Long, action: () -> Unit) {
        if (demo || launched || epoch != state.epoch || !owned()) return
        if (state.phase != ScanPhase.Asking && state.phase != ScanPhase.Picking) return
        if (!foreground()) return enter(ScanPhase.Paused)
        launched = true
        try {
            action()
        } catch (_: RuntimeException) {
            if (epoch == state.epoch) requestFailed(epoch)
        }
    }

    fun requestFailed(epoch: Long) {
        if (epoch != state.epoch || !owned() || !launched || selected != null || grant != null) return
        when (state.phase) {
            ScanPhase.Picking -> enter(ScanPhase.PhotoError, photoFailure = true)
            ScanPhase.Asking -> enter(ScanPhase.Denied)
            else -> Unit
        }
    }

    fun permissionReturned(epoch: Long, granted: Boolean) {
        if (epoch != state.epoch || !launched || grant != null || !owned() || state.phase != ScanPhase.Asking) return
        grant = granted
        reconcile()
    }

    /** Defer opening the one chosen URI until the dialog has regained focus. */
    fun picked(epoch: Long, create: ((Long) -> ScanSource)?) {
        if (epoch != state.epoch || !launched || selected != null || !owned() || state.phase != ScanPhase.Picking) return
        if (create == null) {
            val origin = pickerOrigin
            return enter(origin?.phase ?: ScanPhase.Paused, origin?.photoFailure == true)
        }
        selected = create
        reconcile()
    }

    fun cameraActive(epoch: Long) = !demo && state.camera && active(epoch)

    fun attach(epoch: Long, feed: CameraFeed) {
        if (!cameraActive(epoch) || state.phase != ScanPhase.Opening || source != null) return feed.close()
        source = feed
        feed.start()
    }

    fun detach(feed: CameraFeed) {
        if (source === feed) enter(ScanPhase.Paused)
    }

    fun ready(epoch: Long, torch: Boolean, focus: Boolean) {
        if (!cameraActive(epoch) || state.phase != ScanPhase.Opening || source !is CameraFeed) return
        changes.value = state.copy(phase = ScanPhase.Live, hasTorch = torch, canFocus = focus)
    }

    fun cameraFailed(epoch: Long) {
        if (cameraActive(epoch)) enter(ScanPhase.CameraError)
    }

    fun light(epoch: Long, enabled: Boolean) {
        if (!state.hasTorch || state.torch == enabled || !cameraActive(epoch)) return
        changes.value = state.copy(torch = enabled)
        (source as? CameraFeed)?.light(enabled)
    }

    fun focus(epoch: Long, point: ScanPoint) {
        if (!state.canFocus || !cameraActive(epoch) || !point.x.isFinite() || !point.y.isFinite()) return
        changes.value = state.copy(focus = point)
        (source as? CameraFeed)?.focus(point)
    }

    fun focused(epoch: Long) {
        if (cameraActive(epoch)) changes.value = state.copy(focus = null)
    }

    fun decoded(epoch: Long, read: QrRead) {
        val photo = state.phase == ScanPhase.Reading
        if (demo || (!photo && state.phase != ScanPhase.Live) || !active(epoch)) return
        when (read) {
            QrRead.Missing -> if (photo) enter(ScanPhase.Missing, true)
            QrRead.Multiple -> enter(ScanPhase.Multiple, photo)
            QrRead.Invalid -> enter(ScanPhase.Invalid, photo)
            QrRead.Unreadable -> if (photo) enter(ScanPhase.PhotoError, true) else enter(ScanPhase.CameraError)
            is QrRead.Code -> deliver(read.text, photo)
        }
    }

    fun sample(epoch: Long) {
        if (!demo || (state.phase != ScanPhase.Sample && state.phase != ScanPhase.Invalid) || !active(epoch)) return
        deliver("hermes://connect?url=https%3A%2F%2Fstudio.example.test", photo = false)
    }

    private fun deliver(text: String, photo: Boolean) {
        val camera = state.camera
        enter(ScanPhase.Checking)
        if (!owned()) return
        if (!foreground()) return enter(ScanPhase.Paused)
        if (camera && !permission()) return enter(ScanPhase.Denied)
        val accepted = try {
            validQrText(text) && onCode(text)
        } catch (_: Exception) {
            false
        }
        if (!owned()) return
        if (accepted) close() else enter(ScanPhase.Invalid, photo)
    }
}
