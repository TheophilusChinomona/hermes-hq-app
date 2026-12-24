package com.hqbot.android.scan

import android.Manifest
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.Surface
import android.view.TextureView
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Main owns all handles and drains the YUV reader. Blocking camera setup and QR
 * detection run off main. A late Camera2 callback always has a live looper on
 * which to close its device, even after this opening's coroutine was cancelled.
 */
internal class ScanCamera(
    private val view: TextureView,
    private val scope: CoroutineScope,
    private val flow: ScanFlow,
    private val epoch: Long
) : CameraFeed, TextureView.SurfaceTextureListener, DisplayManager.DisplayListener {
    private val context = view.context.applicationContext
    private val displays = context.getSystemService(DisplayManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val pacer = FramePacer()
    private var opening: Job? = null
    private var configuring: Job? = null
    private var decoding: Job? = null
    @Volatile private var closed = false
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var preview: Surface? = null
    private var reader: ImageReader? = null
    private lateinit var lens: ScanLens
    private lateinit var transform: ScanTransform
    private var metering: ScanPoint? = null
    private var torch = false
    private var lastPreview = 0L
    private var lastImage = 0L

    private fun active() = !closed && flow.cameraActive(epoch)
    private fun fail() { if (!closed) flow.cameraFailed(epoch) }

    private inline fun guarded(action: () -> Unit) {
        if (closed) return
        try {
            action()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            fail()
        } catch (_: OutOfMemoryError) {
            fail()
        }
    }

    private val watchdog = object : Runnable {
        override fun run() {
            if (!active()) return
            val age = SystemClock.elapsedRealtime() - minOf(lastPreview, lastImage)
            if (age >= 10_000L) fail() else main.postDelayed(this, 10_000L - age)
        }
    }

    override fun start() {
        if (!active()) return
        guarded {
            lastPreview = SystemClock.elapsedRealtime()
            lastImage = lastPreview
            main.postDelayed(watchdog, 10_000L)
            view.surfaceTextureListener = this
            view.surfaceTexture?.let { onSurfaceTextureAvailable(it, view.width, view.height) }
        }
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        if (opening != null || !active()) return
        opening = scope.launch {
            guarded {
                val manager = requireNotNull(context.getSystemService(CameraManager::class.java))
                val rear = withContext(Dispatchers.IO) { ScanLens.rear(manager) }
                if (!active()) return@guarded
                if (rear == null || view.surfaceTexture !== texture) return@guarded fail()
                lens = rear
                val size = lens.size
                texture.setDefaultBufferSize(size.width, size.height)
                preview = Surface(texture)
                reader = ImageReader.newInstance(size.width, size.height, ImageFormat.YUV_420_888, 3)
                reader?.setOnImageAvailableListener(::imageAvailable, main)
                displays?.registerDisplayListener(this@ScanCamera, main)
                orient()
                if (!active()) return@guarded
                withContext(Dispatchers.IO) {
                    if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        throw SecurityException()
                    }
                    if (!closed) manager.openCamera(lens.id, devices, main)
                }
            }
        }
    }

    private val devices = object : CameraDevice.StateCallback() {
        @Suppress("DEPRECATION") // This session overload supports Android 8 and 8.1.
        override fun onOpened(camera: CameraDevice) {
            if (!active()) {
                runCatching { camera.close() }
                return
            }
            device = camera
            configuring = scope.launch {
                guarded {
                    if (!active()) return@guarded
                    val targets = listOf(requireNotNull(preview), requireNotNull(reader).surface)
                    withContext(Dispatchers.IO) {
                        if (!closed) camera.createCaptureSession(targets, sessions, main)
                    }
                }
            }
        }

        override fun onDisconnected(camera: CameraDevice) {
            if (camera !== device) runCatching { camera.close() }
            fail()
        }

        override fun onError(camera: CameraDevice, error: Int) = onDisconnected(camera)

        override fun onClosed(camera: CameraDevice) {
            if (camera === device) fail()
        }
    }

    private val sessions = object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(configured: CameraCaptureSession) {
            if (!active()) {
                runCatching { configured.close() }
                return
            }
            session = configured
            guarded {
                repeatPreview()
                if (lens.needsTrigger) triggerFocus()
            }
        }

        override fun onConfigureFailed(failed: CameraCaptureSession) {
            runCatching { failed.close() }
            fail()
        }

        override fun onClosed(ended: CameraCaptureSession) {
            if (ended === session) fail()
        }
    }

    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
        if (closed || session == null) return
        lastPreview = SystemClock.elapsedRealtime()
        if (flow.state.phase == ScanPhase.Opening) flow.ready(epoch, lens.hasTorch, lens.canFocus)
    }

    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = guarded { orient() }

    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
        fail()
        close()
        return true
    }

    override fun onDisplayAdded(displayId: Int) = Unit
    override fun onDisplayRemoved(displayId: Int) {
        if (displayId == view.display?.displayId) fail()
    }

    override fun onDisplayChanged(displayId: Int) {
        if (displayId == view.display?.displayId) guarded { orient() }
    }

    private fun orient() {
        if (!::lens.isInitialized || !active()) return
        val angle = (view.display?.rotation ?: Surface.ROTATION_0) * 90
        transform = ScanTransform(lens.size, lens.sensor, angle)
        val cx = view.width / 2f
        val cy = view.height / 2f
        view.setTransform(Matrix().apply {
            setScale(transform.scaleX, transform.scaleY, cx, cy)
            postRotate(-angle.toFloat(), cx, cy)
        })
    }

    private fun request(trigger: Int? = null): CaptureRequest {
        val builder = requireNotNull(device).createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW)
        builder.addTarget(requireNotNull(preview))
        builder.addTarget(requireNotNull(reader).surface)
        lens.apply(builder, transform, metering, torch)
        if (trigger != null) builder.set(CaptureRequest.CONTROL_AF_TRIGGER, trigger)
        return builder.build()
    }

    private fun repeatPreview() {
        requireNotNull(session).setRepeatingRequest(request(), null, main)
    }

    override fun light(enabled: Boolean) {
        if (!active() || !lens.hasTorch) return
        guarded {
            torch = enabled
            repeatPreview()
        }
    }

    private fun cancelFocus() {
        main.removeCallbacks(resetFocus)
        requireNotNull(session).capture(request(CaptureRequest.CONTROL_AF_TRIGGER_CANCEL), null, main)
    }

    private fun triggerFocus() {
        requireNotNull(session).capture(request(CaptureRequest.CONTROL_AF_TRIGGER_START), null, main)
        main.postDelayed(resetFocus, 2_500L)
    }

    private val resetFocus = Runnable {
        if (active()) guarded {
            cancelFocus()
            metering = null
            repeatPreview()
            flow.focused(epoch)
            // Single-shot autofocus needs another trigger to track distance.
            if (lens.needsTrigger && active()) triggerFocus()
        }
    }

    override fun focus(point: ScanPoint) {
        if (!active() || !lens.canFocus) return
        guarded {
            cancelFocus()
            metering = point
            repeatPreview()
            triggerFocus()
        }
    }

    private fun imageAvailable(from: ImageReader) {
        if (closed || from !== reader) return
        guarded {
            lastImage = SystemClock.elapsedRealtime()
            val inspect = flow.state.phase == ScanPhase.Live && pacer.acquire(lastImage)
            if (inspect && !active()) return@guarded
            val image = from.acquireLatestImage()
            if (image == null) {
                if (inspect) pacer.complete()
                return@guarded
            }
            val side: Int
            val bytes = try {
                if (!inspect) return@guarded
                val crop = image.cropRect
                val size = ScanSize(crop.width(), crop.height())
                side = size.shortSide
                val plane = image.planes.first()
                finderLuma(plane.buffer, plane.rowStride, plane.pixelStride, size, crop.left, crop.top)
            } finally {
                image.close()
            }
            decoding = scope.launch(start = CoroutineStart.UNDISPATCHED) {
                try {
                    guarded {
                        val read = withContext(Dispatchers.Default) {
                            decodeQr(bytes, side, side) { ensureActive() }
                        }
                        if (active()) flow.decoded(epoch, read)
                    }
                } finally {
                    bytes.fill(0)
                    pacer.complete()
                }
            }
        }
    }

    override fun close() {
        if (closed) return
        closed = true
        view.alpha = 0f
        view.surfaceTextureListener = null
        main.removeCallbacks(watchdog)
        main.removeCallbacks(resetFocus)
        opening?.cancel()
        configuring?.cancel()
        decoding?.cancel()
        runCatching { displays?.unregisterDisplayListener(this) }
        runCatching { reader?.setOnImageAvailableListener(null, null) }
        runCatching { session?.stopRepeating() }
        runCatching { session?.abortCaptures() }
        runCatching { session?.close() }
        runCatching { device?.close() }
        runCatching { reader?.close() }
        runCatching { preview?.release() }
        session = null
        device = null
        reader = null
        preview = null
    }
}
