package com.hqbot.android.camera

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.CaptureResult
import android.hardware.camera2.TotalCaptureResult
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.os.Handler
import android.os.Looper
import android.view.OrientationEventListener
import android.view.Surface
import android.view.TextureView
import android.view.View
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * One TextureView, one device, one session and at most one still. Camera callbacks
 * use the main looper so an onOpened arriving after disposal can always close its
 * device. Potentially blocking discovery and session setup run on the IO dispatcher.
 */
internal class Camera2Preview(
    private val view: TextureView,
    private val scope: CoroutineScope,
    private val flow: CameraFlow,
    private val epoch: Long,
    private val onPhoto: (Long, ByteArray?, YuvStill?) -> Unit
) : TextureView.SurfaceTextureListener, DisplayManager.DisplayListener {
    private val context = view.context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val displays = context.getSystemService(DisplayManager::class.java)
    private var opening: Job? = null
    private var configuring: Job? = null
    @Volatile private var closed = false
    private var device: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var surface: Surface? = null
    private var reader: ImageReader? = null
    private lateinit var camera: CameraLens
    private lateinit var controls: Lens
    private var geometry: Viewfinder? = null
    private var point: Point? = null
    private var repeating = false
    private var deviceDegrees = OrientationEventListener.ORIENTATION_UNKNOWN
    private var jpegDegrees = 0
    private val orientation = object : OrientationEventListener(context) {
        override fun onOrientationChanged(angle: Int) {
            if (!closed && angle >= 0) deviceDegrees = angle
        }
    }
    private val deadline = Runnable { fail() }
    private val resetFocus = Runnable {
        if (current(Phase.Live)) guarded {
            cancelFocus()
            repeatPreview()
        }
    }

    private fun current(vararg phases: Phase) = !closed && flow.valid(epoch, *phases)
    private fun fail() { if (!closed) flow.fail(epoch) }

    private inline fun guarded(block: () -> Unit) {
        try {
            block()
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            fail()
        } catch (_: OutOfMemoryError) {
            fail()
        }
    }

    fun start() {
        if (flow.demo || !current(Phase.Opening)) return
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        view.isFocusable = false
        view.surfaceTextureListener = this
        main.postDelayed(deadline, 10_000L)
        view.surfaceTexture?.let { onSurfaceTextureAvailable(it, view.width, view.height) }
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        if (opening != null || !current(Phase.Opening)) return
        opening = scope.launch {
            guarded {
                val manager = requireNotNull(context.getSystemService(CameraManager::class.java))
                val front = flow.state.front
                val choice = withContext(Dispatchers.IO) { CameraLens.select(manager, front) }
                if (!current(Phase.Opening)) return@guarded
                if (choice == null || view.surfaceTexture !== texture) return@guarded fail()
                camera = choice.first
                controls = choice.second
                val (photo, preview) = camera.streams
                texture.setDefaultBufferSize(preview.width, preview.height)
                surface = Surface(texture)
                reader = ImageReader.newInstance(photo.width, photo.height, camera.imageFormat, 2)
                reader?.setOnImageAvailableListener(::readPhoto, main)
                displays?.registerDisplayListener(this@Camera2Preview, main)
                if (orientation.canDetectOrientation()) orientation.enable()
                transform()
                if (!current(Phase.Opening)) return@guarded
                withContext(Dispatchers.IO) {
                    if (closed) return@withContext
                    if (context.checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                        throw SecurityException()
                    }
                    if (!closed) manager.openCamera(camera.id, deviceEvents, main)
                }
            }
        }
    }

    private val deviceEvents = object : CameraDevice.StateCallback() {
        @Suppress("DEPRECATION") // Handler-based session creation also supports API 26 and 27.
        override fun onOpened(opened: CameraDevice) {
            if (!current(Phase.Opening)) {
                opened.close()
                return
            }
            device = opened
            configuring = scope.launch {
                guarded {
                    if (!current(Phase.Opening)) return@guarded
                    val targets = listOf(requireNotNull(surface), requireNotNull(reader).surface)
                    withContext(Dispatchers.IO) {
                        if (!closed) opened.createCaptureSession(targets, sessionEvents, main)
                    }
                }
            }
        }

        override fun onDisconnected(disconnected: CameraDevice) {
            if (disconnected !== device) disconnected.close()
            fail()
        }

        override fun onError(failed: CameraDevice, error: Int) {
            if (failed !== device) failed.close()
            fail()
        }
    }

    private val sessionEvents = object : CameraCaptureSession.StateCallback() {
        override fun onConfigured(configured: CameraCaptureSession) {
            if (!current(Phase.Opening)) {
                configured.close()
                return
            }
            session = configured
            guarded {
                repeatPreview()
                repeating = true
            }
        }

        override fun onConfigureFailed(failed: CameraCaptureSession) {
            failed.close()
            fail()
        }

        override fun onClosed(ended: CameraCaptureSession) {
            if (ended === session) fail()
        }
    }

    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
        // An owner predicate can read ordinary host state that Compose cannot observe.
        if (closed || !repeating || !flow.ownerValid()) return
        // Never enable the shutter against an empty or frozen initial surface.
        if (flow.state.phase == Phase.Opening && current(Phase.Opening)) {
            main.removeCallbacks(deadline)
            flow.ready(epoch, controls)
        }
    }

    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = transform()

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
        if (displayId == view.display?.displayId) transform()
    }

    private fun transform() {
        if (!::camera.isInitialized || !current(Phase.Opening, Phase.Live, Phase.Capturing)) return
        val size = FrameSize(view.width, view.height)
        if (!size.valid) return
        val display = (view.display?.rotation ?: Surface.ROTATION_0) * 90
        val frame = Viewfinder(camera.streams.preview, size, camera.sensor, display, camera.front)
        geometry = frame
        val cx = size.width / 2f
        val cy = size.height / 2f
        view.setTransform(Matrix().apply {
            setScale(frame.scaleX, frame.scaleY, cx, cy)
            postRotate(-display.toFloat(), cx, cy)
        })
    }

    private fun request(still: Boolean = false): CaptureRequest.Builder {
        val template = if (still) CameraDevice.TEMPLATE_STILL_CAPTURE else CameraDevice.TEMPLATE_PREVIEW
        val builder = requireNotNull(device).createCaptureRequest(template)
        builder.addTarget(if (still) requireNotNull(reader).surface else requireNotNull(surface))
        val state = flow.state
        camera.configure(builder, controls.effectiveFlash(state.flash), state.zoom, point, if (still) jpegDegrees else null)
        return builder
    }

    private fun repeatPreview(callback: CameraCaptureSession.CaptureCallback? = null) {
        requireNotNull(session).setRepeatingRequest(request().build(), callback, main)
    }

    fun settingsChanged() {
        if (!current(Phase.Live)) return
        guarded {
            cancelFocus()
            repeatPreview()
        }
    }

    private fun cancelFocus() {
        main.removeCallbacks(resetFocus)
        if (point == null) return
        if (camera.canTriggerFocus) {
            val cancel = request().apply {
                set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_CANCEL)
            }
            requireNotNull(session).capture(cancel.build(), null, main)
        }
        point = null
    }

    fun focus(at: Point) {
        if (!current(Phase.Live) || (!controls.focus && !controls.exposure)) return
        guarded {
            cancelFocus()
            point = geometry?.toBuffer(at) ?: return@guarded
            repeatPreview()
            if (controls.focus) {
                val trigger = request().apply {
                    set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START)
                }
                requireNotNull(session).capture(trigger.build(), null, main)
            }
            main.postDelayed(resetFocus, 3_000L)
        }
    }

    fun capture() {
        if (!current(Phase.Capturing)) return
        main.removeCallbacks(resetFocus)
        main.postDelayed(deadline, 10_000L)
        val display = (view.display?.rotation ?: Surface.ROTATION_0) * 90
        jpegDegrees = jpegRotation(camera.sensor, display, deviceDegrees, camera.front)
        guarded {
            if (camera.canTriggerFocus) meter(focusing = true) else expose()
        }
    }

    private fun expose() {
        if (!current(Phase.Capturing)) return
        if (camera.canPreCapture && flow.state.activeFlash != Flash.Off) meter(focusing = false)
        else takePicture()
    }

    // Wait for the trigger's own result before considering following frames.
    // Fixed-focus and legacy devices may never report a terminal AF/AE state.
    private var meterTimeout: Runnable? = null
    private fun meter(focusing: Boolean) {
        val trigger = request().apply {
            if (focusing) set(CaptureRequest.CONTROL_AF_TRIGGER, CaptureRequest.CONTROL_AF_TRIGGER_START)
            else set(CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER, CaptureRequest.CONTROL_AE_PRECAPTURE_TRIGGER_START)
        }.build()
        val step = object : CameraCaptureSession.CaptureCallback(), Runnable {
            override fun run() {
                if (meterTimeout !== this || !current(Phase.Capturing)) return
                main.removeCallbacks(this)
                meterTimeout = null
                guarded { if (focusing) expose() else takePicture() }
            }

            override fun onCaptureCompleted(
                session: CameraCaptureSession, request: CaptureRequest, result: TotalCaptureResult
            ) {
                if (meterTimeout !== this || !current(Phase.Capturing)) return
                val ready = if (focusing) {
                    val af = result[CaptureResult.CONTROL_AF_STATE]
                    af == null || af == CaptureResult.CONTROL_AF_STATE_FOCUSED_LOCKED ||
                        af == CaptureResult.CONTROL_AF_STATE_NOT_FOCUSED_LOCKED
                } else {
                    val ae = result[CaptureResult.CONTROL_AE_STATE]
                    ae != CaptureResult.CONTROL_AE_STATE_SEARCHING && ae != CaptureResult.CONTROL_AE_STATE_PRECAPTURE
                }
                if (ready) run() else if (request === trigger) guarded { repeatPreview(this) }
            }
        }
        meterTimeout = step
        main.postDelayed(step, if (focusing) 900L else 1_500L)
        requireNotNull(session).capture(trigger, step, main)
    }

    private fun takePicture() {
        if (!current(Phase.Capturing)) return
        val still = request(still = true).build()
        val active = requireNotNull(session)
        active.stopRepeating()
        if (!current(Phase.Capturing)) return
        active.capture(still, object : CameraCaptureSession.CaptureCallback() {
            override fun onCaptureFailed(
                session: CameraCaptureSession, request: CaptureRequest, failure: CaptureFailure
            ) = fail()

            override fun onCaptureSequenceAborted(session: CameraCaptureSession, sequenceId: Int) = fail()
        }, main)
    }

    private fun readPhoto(source: ImageReader) {
        if (source !== reader || !current(Phase.Capturing)) return
        guarded {
            val image = source.acquireNextImage() ?: return@guarded
            var jpeg: ByteArray? = null
            var yuv: YuvStill? = null
            try {
                require(image.format == camera.imageFormat)
                if (image.format == ImageFormat.YUV_420_888) {
                    yuv = YuvStill.read(image, jpegDegrees)
                } else {
                    val buffer = image.planes.single().buffer
                    require(buffer.remaining() in 5..MAX_JPEG_BYTES)
                    jpeg = ByteArray(buffer.remaining()).also { buffer.get(it) }
                }
            } finally {
                image.close()
            }
            if (current(Phase.Capturing)) onPhoto(epoch, jpeg, yuv) else {
                jpeg?.fill(0)
                yuv?.clear()
            }
        }
    }

    fun close() {
        if (closed) return
        closed = true
        opening?.cancel()
        configuring?.cancel()
        main.removeCallbacks(deadline)
        main.removeCallbacks(resetFocus)
        meterTimeout?.let { main.removeCallbacks(it) }
        meterTimeout = null
        view.surfaceTextureListener = null
        view.alpha = 0f
        runCatching { orientation.disable() }
        runCatching { displays?.unregisterDisplayListener(this) }
        runCatching { reader?.setOnImageAvailableListener(null, null) }
        runCatching { session?.stopRepeating() }
        runCatching { session?.abortCaptures() }
        runCatching { session?.close() }
        runCatching { device?.close() }
        runCatching { reader?.close() }
        runCatching { surface?.release() }
        session = null
        device = null
        reader = null
        surface = null
    }
}
