package com.hqbot.android.scan

import android.graphics.ImageFormat
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCharacteristics as Info
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest as Request
import android.hardware.camera2.params.MeteringRectangle
import android.os.Build

internal class ScanLens private constructor(val id: String, val size: ScanSize, info: Info) {
    val sensor = info[Info.SENSOR_ORIENTATION] ?: 0
    private val keys = info.availableCaptureRequestKeys
    private val af = info[Info.CONTROL_AF_AVAILABLE_MODES] ?: intArrayOf()
    private val ae = info[Info.CONTROL_AE_AVAILABLE_MODES] ?: intArrayOf()
    private val array = info[Info.SENSOR_INFO_ACTIVE_ARRAY_SIZE]?.takeUnless { it.isEmpty }
    private val afRegion = (info[Info.CONTROL_MAX_REGIONS_AF] ?: 0) > 0 && Request.CONTROL_AF_REGIONS in keys
    private val aeRegion = (info[Info.CONTROL_MAX_REGIONS_AE] ?: 0) > 0 && Request.CONTROL_AE_REGIONS in keys
    private val automatic = Request.CONTROL_AF_MODE_AUTO in af
    private val continuous = listOf(
        Request.CONTROL_AF_MODE_CONTINUOUS_PICTURE, Request.CONTROL_AF_MODE_CONTINUOUS_VIDEO
    ).firstOrNull { it in af }
    val canFocus = (automatic || continuous != null) && Request.CONTROL_AF_TRIGGER in keys
    val needsTrigger = canFocus && continuous == null
    val hasTorch = info[Info.FLASH_INFO_AVAILABLE] == true && Request.FLASH_MODE in keys &&
        Request.CONTROL_AE_MODE_ON in ae

    fun apply(builder: Request.Builder, transform: ScanTransform, point: ScanPoint?, torch: Boolean) {
        if (Build.VERSION.SDK_INT >= 31 && Request.SCALER_ROTATE_AND_CROP in keys) {
            builder.set(Request.SCALER_ROTATE_AND_CROP, Request.SCALER_ROTATE_AND_CROP_NONE)
        }
        if (Request.CONTROL_AE_MODE_ON in ae) builder.set(Request.CONTROL_AE_MODE, Request.CONTROL_AE_MODE_ON)
        if (hasTorch) builder.set(Request.FLASH_MODE, if (torch) Request.FLASH_MODE_TORCH else Request.FLASH_MODE_OFF)
        when {
            automatic && (point != null || continuous == null) ->
                builder.set(Request.CONTROL_AF_MODE, Request.CONTROL_AF_MODE_AUTO)
            continuous != null -> builder.set(Request.CONTROL_AF_MODE, continuous)
        }
        val area = array ?: return
        if (!afRegion && !aeRegion) return
        val box = transform.meter(point ?: ScanPoint.Center, area.left, area.top, area.width(), area.height())
        val regions = arrayOf(MeteringRectangle(box.x, box.y, box.side, box.side, 900))
        if (afRegion && canFocus) builder.set(Request.CONTROL_AF_REGIONS, regions)
        if (aeRegion) builder.set(Request.CONTROL_AE_REGIONS, regions)
    }

    companion object {
        fun rear(manager: CameraManager): ScanLens? {
            for (id in manager.cameraIdList) {
                try {
                    val info = manager.getCameraCharacteristics(id)
                    if (info[Info.LENS_FACING] != Info.LENS_FACING_BACK) continue
                    val map = info[Info.SCALER_STREAM_CONFIGURATION_MAP] ?: continue
                    val size = scanStream(
                        map.getOutputSizes(SurfaceTexture::class.java).orEmpty().map { ScanSize(it.width, it.height) },
                        map.getOutputSizes(ImageFormat.YUV_420_888).orEmpty().map { ScanSize(it.width, it.height) }
                    ) ?: continue
                    return ScanLens(id, size, info)
                } catch (_: Exception) {
                    // A detached or unavailable lens should not hide another rear camera.
                }
            }
            return null
        }
    }
}
