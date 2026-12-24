package com.hqbot.android.camera

import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCharacteristics as Characteristics
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest as Request
import android.hardware.camera2.params.MeteringRectangle
import android.os.Build

/** Snapshot of a usable Camera2 device. Only advertised modes and stream sizes are used. */
internal class CameraLens private constructor(
    val id: String,
    private val characteristics: Characteristics,
    val streams: Streams,
    val front: Boolean,
    val imageFormat: Int
) {
    val sensor = characteristics[Characteristics.SENSOR_ORIENTATION] ?: 0
    private val keys = characteristics.availableCaptureRequestKeys
    private val active = characteristics[Characteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE]
        ?.takeUnless { it.isEmpty }?.let { SensorBox(it.left, it.top, it.width(), it.height()) }
    private val af = characteristics[Characteristics.CONTROL_AF_AVAILABLE_MODES] ?: intArrayOf()
    private val ae = characteristics[Characteristics.CONTROL_AE_AVAILABLE_MODES] ?: intArrayOf()
    private val hasFlash = characteristics[Characteristics.FLASH_INFO_AVAILABLE] == true
    private val flashes = buildList {
        if (hasFlash && Request.CONTROL_AE_MODE_ON_AUTO_FLASH in ae) add(Flash.Auto)
        if (hasFlash && Request.CONTROL_AE_MODE_ON_ALWAYS_FLASH in ae) add(Flash.On)
        add(Flash.Off)
    }
    private val ratio = if (Build.VERSION.SDK_INT >= 30 && Request.CONTROL_ZOOM_RATIO in keys) {
        characteristics[Characteristics.CONTROL_ZOOM_RATIO_RANGE]
    } else null
    private val zoom = when {
        ratio != null -> Zoom.range(ratio.lower, ratio.upper)
        active != null && Request.SCALER_CROP_REGION in keys ->
            Zoom.range(1f, characteristics[Characteristics.SCALER_AVAILABLE_MAX_DIGITAL_ZOOM] ?: 1f)
        else -> Zoom.range(1f, 1f)
    }
    private val continuous = Request.CONTROL_AF_MODE_CONTINUOUS_PICTURE in af
    private val single = Request.CONTROL_AF_MODE_AUTO in af
    val canTriggerFocus = (single || continuous) && Request.CONTROL_AF_TRIGGER in keys
    val canPreCapture = Request.CONTROL_AE_PRECAPTURE_TRIGGER in keys
    private val focusArea = active != null && canTriggerFocus &&
        (characteristics[Characteristics.CONTROL_MAX_REGIONS_AF] ?: 0) > 0
    private val exposureArea = active != null && (characteristics[Characteristics.CONTROL_MAX_REGIONS_AE] ?: 0) > 0

    fun controls(canSwitch: Boolean) = Lens(front, canSwitch, flashes, zoom, focusArea, exposureArea)

    fun configure(
        builder: Request.Builder, flash: Flash, factor: Float, point: Point?, jpegAngle: Int? = null
    ): Unit = with(builder) {
        val exposure = when (flash) {
            Flash.Auto -> Request.CONTROL_AE_MODE_ON_AUTO_FLASH
            Flash.On -> Request.CONTROL_AE_MODE_ON_ALWAYS_FLASH
            Flash.Off -> Request.CONTROL_AE_MODE_ON
        }
        if (exposure in ae) set(Request.CONTROL_AE_MODE, exposure)
        if (hasFlash && flash == Flash.Off && Request.FLASH_MODE in keys) {
            set(Request.FLASH_MODE, Request.FLASH_MODE_OFF)
        }
        when {
            single && ((point != null && focusArea) || !continuous) -> set(Request.CONTROL_AF_MODE, Request.CONTROL_AF_MODE_AUTO)
            continuous -> set(Request.CONTROL_AF_MODE, Request.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
        }

        // CONTROL_ZOOM_RATIO uses a post-zoom coordinate system. Legacy crop
        // regions and tap points both refer to the original active pixel array.
        val crop = if (Build.VERSION.SDK_INT >= 30 && ratio != null) {
            set(Request.CONTROL_ZOOM_RATIO, zoom.clamp(factor))
            active
        } else {
            active?.crop(zoom.clamp(factor))?.also {
                if (zoom.adjustable) set(Request.SCALER_CROP_REGION, Rect(it.left, it.top, it.right, it.bottom))
            }
        }
        if (point != null && crop != null) {
            val box = crop.meter(point, streams.preview)
            val region = arrayOf(MeteringRectangle(box.left, box.top, box.width, box.height, 900))
            if (focusArea) set(Request.CONTROL_AF_REGIONS, region)
            if (exposureArea) set(Request.CONTROL_AE_REGIONS, region)
        }
        if (Build.VERSION.SDK_INT >= 31 && Request.SCALER_ROTATE_AND_CROP in keys) {
            set(Request.SCALER_ROTATE_AND_CROP, Request.SCALER_ROTATE_AND_CROP_NONE)
        }
        if (jpegAngle != null && imageFormat == ImageFormat.JPEG) {
            set(Request.JPEG_ORIENTATION, jpegAngle)
            set(Request.JPEG_QUALITY, 90.toByte())
            // Review uses the full frame. The embedded thumbnail isn't needed.
            if (Request.JPEG_THUMBNAIL_SIZE in keys) {
                characteristics[Characteristics.JPEG_AVAILABLE_THUMBNAIL_SIZES]
                    ?.firstOrNull { it.width == 0 && it.height == 0 }
                    ?.let { set(Request.JPEG_THUMBNAIL_SIZE, it) }
            }
        }
    }

    companion object {
        fun select(manager: CameraManager, preferFront: Boolean): Pair<CameraLens, Lens>? {
            val devices = manager.cameraIdList.mapNotNull { id ->
                try {
                    val info = manager.getCameraCharacteristics(id)
                    val front = when (info[Characteristics.LENS_FACING]) {
                        Characteristics.LENS_FACING_BACK -> false
                        Characteristics.LENS_FACING_FRONT -> true
                        else -> return@mapNotNull null
                    }
                    val map = info[Characteristics.SCALER_STREAM_CONFIGURATION_MAP] ?: return@mapNotNull null
                    val previews = map.getOutputSizes(SurfaceTexture::class.java).orEmpty().map { FrameSize(it.width, it.height) }
                    // The Android 8.0 ranchu JPEG compressor crashes even with
                    // thumbnails disabled. Ask that driver for a YUV frame and
                    // use Android's separate image encoder for review.
                    val yuv = if (Build.VERSION.SDK_INT == 26 && Build.HARDWARE == "ranchu") {
                        val photos = map.getOutputSizes(ImageFormat.YUV_420_888).orEmpty()
                            .map { FrameSize(it.width, it.height) }
                            .filter { it.boundedPreview && it.width % 2 == 0 && it.height % 2 == 0 }
                        chooseStreams(photos, previews)
                    } else null
                    val streams = yuv ?: chooseStreams(
                        map.getOutputSizes(ImageFormat.JPEG).orEmpty().map { FrameSize(it.width, it.height) }, previews
                    ) ?: return@mapNotNull null
                    CameraLens(id, info, streams, front, if (yuv == null) ImageFormat.JPEG else ImageFormat.YUV_420_888)
                } catch (_: Exception) {
                    // A removable or inaccessible camera shouldn't hide another usable lens.
                    null
                }
            }
            val lens = devices.firstOrNull { it.front == preferFront } ?: devices.firstOrNull() ?: return null
            return lens to lens.controls(devices.any { it.front != lens.front })
        }
    }
}
