package com.hqbot.android.scan

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import java.io.InputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** One temporary picker grant. Never resolve a path or retain access for later use. */
internal class ScanPhoto(
    private val resolver: ContentResolver,
    private val uri: Uri,
    private val scope: CoroutineScope,
    private val flow: ScanFlow,
    private val epoch: Long
) : ScanSource {
    private val main = Handler(Looper.getMainLooper())
    private val deadline = Runnable { flow.decoded(epoch, QrRead.Unreadable) }
    private val signal = CancellationSignal()
    @Volatile private var stream: InputStream? = null
    private var job: Job? = null

    override fun start() {
        main.postDelayed(deadline, 15_000L)
        job = scope.launch {
            val result = try {
                withContext(Dispatchers.IO) { read() }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                QrRead.Unreadable
            } catch (_: OutOfMemoryError) {
                QrRead.Unreadable
            }
            flow.decoded(epoch, result)
        }
    }

    override fun close() {
        main.removeCallbacks(deadline)
        job?.cancel()
        runCatching { signal.cancel() }
        runCatching { stream?.close() }
    }

    private fun read(): QrRead {
        if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.isNullOrBlank()) return QrRead.Unreadable
        signal.throwIfCanceled()
        val file = resolver.openAssetFileDescriptor(uri, "r", signal) ?: return QrRead.Unreadable
        val bitmap = file.use { asset ->
            val length = asset.length
            asset.createInputStream().use { input ->
                stream = input
                try {
                    withPhotoBytes(input, length, signal::throwIfCanceled, ::sampleBitmap)
                } finally {
                    stream = null
                }
            }
        } ?: return QrRead.Unreadable
        val width = bitmap.width
        val height = bitmap.height
        val luma = try {
            if (!boundedPixels(width, height)) return QrRead.Unreadable
            luminance(bitmap)
        } finally {
            bitmap.recycle()
        }
        try {
            signal.throwIfCanceled()
            return decodeQr(luma, width, height, signal::throwIfCanceled)
        } finally {
            luma.fill(0)
        }
    }

    private fun sampleBitmap(bytes: ByteArray, count: Int): Bitmap? {
        val options = BitmapFactory.Options().apply {
            inScaled = false
            inJustDecodeBounds = true
        }
        BitmapFactory.decodeByteArray(bytes, 0, count, options)
        signal.throwIfCanceled()
        options.inSampleSize = photoSample(options.outWidth, options.outHeight) ?: return null
        options.inJustDecodeBounds = false
        options.inPreferredConfig = Bitmap.Config.ARGB_8888
        return BitmapFactory.decodeByteArray(bytes, 0, count, options)
    }

    private fun luminance(bitmap: Bitmap): ByteArray {
        val width = bitmap.width
        val pixels = IntArray(width)
        val plane = ByteArray(width * bitmap.height)
        try {
            for (y in 0 until bitmap.height) {
                signal.throwIfCanceled()
                bitmap.getPixels(pixels, 0, width, 0, y, width, 1)
                for (x in pixels.indices) {
                    val color = pixels[x]
                    val gray = ((color ushr 16 and 255) + 2 * (color ushr 8 and 255) + (color and 255)) / 4
                    // Transparent QR artwork needs a white backing.
                    plane[y * width + x] = (255 - (255 - gray) * (color ushr 24) / 255).toByte()
                }
            }
            return plane
        } catch (failure: Throwable) {
            plane.fill(0)
            throw failure
        } finally {
            pixels.fill(0)
        }
    }
}
