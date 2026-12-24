package com.hqbot.android.clawlive

import android.graphics.Bitmap
import com.hqbot.android.HqApi
import com.hqbot.android.viewer.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

/** Reuse HQ's bounded framebuffer decoder, presentation acknowledgements and accessible zoom controls.
 * A viewer has no remote-input gate, even if an older gateway advertises control. */
internal class ClawScreen(
    api: HqApi,
    private val live: LiveConnection,
    private val choice: LiveTarget,
) : ViewerSession(api, ViewerTarget(api.accountId, api.profile, api.profile, "", choice is LiveTab, false)) {
    private var serial = 0L
    override suspend fun checkSetup() {
        state = ViewerState(ViewerStep.Connecting)
        live.watch(choice) { feed ->
            if (choice is LiveTab) browser(feed) else desktop(feed)
        }
    }

    private suspend fun browser(feed: LiveFeed) {
        while (current() && live.current()) {
            val frame = feed.next(!state.hasPicture)
            val bitmap = withContext(Dispatchers.Default) { decodeJpeg(browserPixels(frame.toByteArray())) }
            if (!current() || !live.current()) return
            present(ViewerPicture(++serial, bitmap, bitmap.width, bitmap.height))
        }
    }

    private suspend fun desktop(feed: LiveFeed) {
        val jpeg = JpegTile { bytes, buffer, x, y, w, h ->
            val tile = decodeJpeg(bytes, w, h)
            try { tile.getPixels(buffer.argb, y * buffer.width + x, buffer.width, 0, 0, w, h) }
            finally { tile.recycle() }
        }
        val buffers = arrayOfNulls<Bitmap>(2)
        var back = 0
        DisplayFrames(jpeg).use { frames ->
            while (current() && live.current()) {
                val bytes = feed.next(frames.awaitingBytes || !state.hasPicture)
                val (batch, bitmap) = withContext(Dispatchers.Default) {
                    val changed = frames.accept(bytes.toByteArray())
                    val pixels = frames.pixels
                    val next = if (changed.painted && pixels != null) {
                        val image = buffers[back]?.takeIf { it.width == pixels.width && it.height == pixels.height }
                            ?: Bitmap.createBitmap(pixels.width, pixels.height, Bitmap.Config.ARGB_8888)
                                .also { buffers[back] = it }
                        image.setPixels(pixels.argb, 0, pixels.width, 0, 0, pixels.width, pixels.height)
                        back = 1 - back
                        image
                    } else null
                    changed to next
                }
                if (!current() || !live.current()) return
                batch.replies.forEach(feed::reply)
                if (batch.resized) clearPicture()
                if (bitmap != null) present(ViewerPicture(++serial, bitmap, bitmap.width, bitmap.height))
                batch.nextRequest?.let { delay(35); feed.reply(it) }
            }
        }
    }

    override suspend fun connect(row: BrowserRow?) = Unit
    override suspend fun requestInput() = Unit
    override suspend fun releaseInput() = Unit
    override fun sendInput(action: ManualAction, point: Fraction, stamp: InputTarget) = Unit
}
