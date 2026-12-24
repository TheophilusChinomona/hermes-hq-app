package com.hqbot.android.camera

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Matrix
import android.media.ExifInterface
import android.view.TextureView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.io.ByteArrayInputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Transient resources of a single composition. Release is also called before decoding a still. */
internal class CameraCapture(private val scope: CoroutineScope) {
    private var preview: Camera2Preview? = null
    private var processing: Job? = null
    var reviewBitmap by mutableStateOf<Bitmap?>(null)
        private set

    fun connect(view: TextureView, flow: CameraFlow, epoch: Long) {
        if (flow.demo || !flow.valid(epoch, Phase.Opening)) return
        preview?.close()
        try {
            preview = Camera2Preview(view, scope, flow, epoch) { token, bytes, yuv ->
                develop(flow, token, bytes, null, yuv)
            }
            preview?.start()
        } catch (_: RuntimeException) {
            flow.fail(epoch)
        }
    }

    fun focus(flow: CameraFlow, epoch: Long, point: Point): Boolean {
        if (!flow.valid(epoch, Phase.Live)) return false
        val lens = flow.state.lens ?: return false
        if (!lens.focus && !lens.exposure) return false
        if (!flow.demo) preview?.focus(point)
        return flow.valid(epoch, Phase.Live)
    }

    fun flash(flow: CameraFlow, epoch: Long) {
        flow.cycleFlash(epoch)
        if (flow.valid(epoch, Phase.Live)) preview?.settingsChanged()
    }

    fun zoom(flow: CameraFlow, epoch: Long, target: Float) {
        val before = flow.state.zoom
        flow.zoom(epoch, target)
        if (before != flow.state.zoom && flow.valid(epoch, Phase.Live)) preview?.settingsChanged()
    }

    fun shoot(flow: CameraFlow, epoch: Long, landscape: Boolean) {
        if (!flow.shutter(epoch)) return
        if (flow.demo) {
            develop(flow, epoch, null, DemoCamera(flow.state, landscape))
        } else {
            preview?.capture() ?: flow.fail(epoch)
        }
    }

    private fun develop(flow: CameraFlow, epoch: Long, bytes: ByteArray?, demo: DemoCamera?, yuv: YuvStill? = null) {
        if (!flow.develop(epoch)) {
            bytes?.fill(0)
            yuv?.clear()
            return
        }
        processing = scope.launch(start = CoroutineStart.UNDISPATCHED) {
            var original = bytes
            var decoded: Bitmap? = null
            try {
                // Keep references across the dispatcher change so prompt cancellation
                // can dispose an unpublished result even if the caller has gone away.
                withContext(Dispatchers.Default) {
                    ensureActive()
                    if (demo != null) original = demo.jpeg()
                    if (yuv != null) original = yuv.jpeg()
                    ensureActive()
                    decoded = decodeReview(requireNotNull(original))
                }
                if (flow.review(epoch, requireNotNull(original))) {
                    reviewBitmap = decoded
                    decoded = null
                    original = null
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                flow.fail(epoch)
            } catch (_: OutOfMemoryError) {
                flow.fail(epoch)
            } finally {
                yuv?.clear()
                original?.fill(0)
                decoded?.recycle()
            }
        }
    }

    fun release() {
        preview?.close()
        preview = null
        processing?.cancel()
        processing = null
        // A published bitmap may still be on the render thread. Drop our reference
        // instead of recycling storage underneath a pending draw.
        reviewBitmap = null
    }
}

/** Read EXIF solely to display the original JPEG upright. Only the parent normalizes it for import. */
private fun decodeReview(bytes: ByteArray): Bitmap {
    require(looksLikeJpeg(bytes))
    val options = BitmapFactory.Options().apply {
        inJustDecodeBounds = true
        inScaled = false
    }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
    val size = FrameSize(options.outWidth, options.outHeight)
    require(options.outMimeType == "image/jpeg" && size.boundedPhoto)
    options.inSampleSize = size.reviewSample()
    options.inJustDecodeBounds = false
    val orientation = ExifInterface(ByteArrayInputStream(bytes))
        .getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL)
    val raw = requireNotNull(BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options))
    val transform = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> transform.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> transform.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> transform.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> {
            transform.setRotate(90f)
            transform.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_90 -> transform.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> {
            transform.setRotate(270f)
            transform.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_270 -> transform.setRotate(270f)
        else -> return raw
    }
    return try {
        Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, transform, true)
    } finally {
        raw.recycle()
    }
}
