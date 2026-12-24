package com.hqbot.android.gallery

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.pdf.PdfRenderer
import android.media.ExifInterface
import android.os.Build
import android.os.ParcelFileDescriptor
import java.io.ByteArrayInputStream
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Semaphore

// Limit concurrent native decoders when several received tiles appear together.
internal val previewSlots = Semaphore(2)
internal const val TILE_SIDE = 256
internal data class DecodedPhoto(val bitmap: Bitmap, val original: PixelSize)

internal suspend fun <T> previewOrNull(block: suspend () -> T): T? = try {
    block()
} catch (cancel: CancellationException) {
    throw cancel
} catch (_: Exception) {
    null
} catch (_: OutOfMemoryError) {
    // A vendor decoder can still reject a bounded allocation on a low-memory device.
    null
}

internal fun decodePhoto(data: ByteArray, thumbnail: Boolean = false): DecodedPhoto {
    require(data.size in 1..FileKind.Photo.previewLimit)
    val side = if (thumbnail) TILE_SIDE else 4096
    val budget = if (thumbnail) TILE_SIDE * TILE_SIDE else MAX_PHOTO_PIXELS
    val original: PixelSize
    val bitmap: Bitmap
    if (Build.VERSION.SDK_INT >= 28) {
        var header: PixelSize? = null
        val source = ImageDecoder.createSource(ByteBuffer.wrap(data))
        // decodeBitmap yields a still frame, including for animated formats. ImageDecoder
        // applies orientation, so the same coordinate system is used on screen and on export.
        bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            val width = info.size.width
            val height = info.size.height
            val target = requireNotNull(photoTarget(width, height, info.mimeType, side, budget))
            header = PixelSize(width, height)
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
            decoder.setTargetSize(target.width, target.height)
        }
        original = requireNotNull(header)
    } else {
        val options = BitmapFactory.Options().apply {
            inJustDecodeBounds = true
            inScaled = false
        }
        BitmapFactory.decodeByteArray(data, 0, data.size, options)
        val w = options.outWidth
        val h = options.outHeight
        val target = requireNotNull(photoTarget(w, h, options.outMimeType, side, budget))
        options.inSampleSize = sampleSize(w, h, target)
        options.inJustDecodeBounds = false
        options.inPreferredConfig = Bitmap.Config.ARGB_8888
        options.inPreferredColorSpace = ColorSpace.get(ColorSpace.Named.SRGB)
        val raw = requireNotNull(BitmapFactory.decodeByteArray(data, 0, data.size, options))
        val orientation = if (options.outMimeType == "image/jpeg") {
            try {
                ExifInterface(ByteArrayInputStream(data)).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
            } catch (_: Exception) {
                1
            }
        } else 1
        original = if (orientation in 5..8) PixelSize(h, w) else PixelSize(w, h)
        bitmap = orient(raw, orientation)
    }
    require(bitmap.width in 1..side && bitmap.height in 1..side && bitmap.width.toLong() * bitmap.height <= budget)
    return DecodedPhoto(bitmap, original)
}

private fun orient(raw: Bitmap, orientation: Int): Bitmap {
    val matrix = Matrix()
    when (orientation) {
        ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
        ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
        ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
        ExifInterface.ORIENTATION_TRANSPOSE -> {
            matrix.setRotate(90f)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
        ExifInterface.ORIENTATION_TRANSVERSE -> {
            matrix.setRotate(-90f)
            matrix.postScale(-1f, 1f)
        }
        ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(-90f)
        else -> return raw
    }
    val oriented = Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, matrix, true)
    if (oriented !== raw) raw.recycle()
    return oriented
}

// PdfRenderer needs a seekable descriptor. Unlink the private cache entry *before*
// writing a byte, so a cancellation, a process death or a failed open leaves no document.
private suspend fun pdfDescriptor(cacheDir: File, data: ByteArray): ParcelFileDescriptor {
    val temporary = File.createTempFile("hq-gallery-", ".tmp", cacheDir)
    var removed = false
    try {
        return RandomAccessFile(temporary, "rw").use { output ->
            removed = temporary.delete()
            check(removed)
            var offset = 0
            while (offset < data.size) {
                currentCoroutineContext().ensureActive()
                val n = minOf(data.size - offset, 64 * 1024)
                output.write(data, offset, n)
                offset += n
            }
            output.seek(0)
            ParcelFileDescriptor.dup(output.fd)
        }
    } finally {
        if (!removed) temporary.delete()
    }
}

internal suspend fun <T> withPdf(cacheDir: File, data: ByteArray, block: suspend (PdfRenderer) -> T): T {
    require(data.size in 1..FileKind.Pdf.previewLimit)
    val descriptor = pdfDescriptor(cacheDir, data)
    val pdf = try {
        PdfRenderer(descriptor) // owns the descriptor on success
    } catch (error: Throwable) {
        descriptor.close()
        throw error
    }
    return pdf.use {
        require(it.pageCount in 1..MAX_PAGES)
        block(it)
    }
}

internal fun renderPage(pdf: PdfRenderer, page: Int, thumbnail: Boolean = false): Bitmap =
    pdf.openPage(page).use { source ->
        val size = requireNotNull(
            boundedSize(
                source.width, source.height,
                if (thumbnail) TILE_SIDE else 2560,
                if (thumbnail) TILE_SIDE * TILE_SIDE else 3 * MIB,
                upscale = true,
            ),
        )
        val bitmap = Bitmap.createBitmap(size.width, size.height, Bitmap.Config.ARGB_8888)
        bitmap.eraseColor(Color.WHITE)
        source.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
        bitmap
    }
