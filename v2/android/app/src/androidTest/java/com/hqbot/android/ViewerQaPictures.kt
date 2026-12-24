package com.hqbot.android

import android.graphics.Bitmap
import java.io.ByteArrayOutputStream
import java.util.Base64
import okio.Buffer
import okio.ByteString
import org.json.JSONArray
import org.json.JSONObject

/** Generated colors only. Dimensions distinguish the selected frame without reading any screen pixels. */
internal class ViewerQaPicture(val width: Int, val height: Int, private val color: Int) {
    val jpeg: ByteArray by lazy {
        val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
        try {
            bitmap.eraseColor(color)
            val data = ByteArrayOutputStream()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, data))
            data.toByteArray()
        } finally {
            bitmap.recycle()
        }
    }

    val inline by lazy { "data:image/jpeg;base64," + Base64.getEncoder().encodeToString(jpeg) }
}

/** The display peer sends one solid tile and then stays quiet. It has no input implementation. */
internal class ViewerQaDisplay {
    private val version = "RFB 003.008\n"
    private val format = byteArrayOf(32, 24, 0, 1, 0, -1, 0, -1, 0, -1, 16, 8, 0, 0, 0, 0)
    private var phase = 0
    val greeting: ByteString get() = Buffer().writeUtf8(version).readByteString()
    val painted get() = phase == 7

    private fun update(incremental: Int) = Buffer().writeByte(3).writeByte(incremental).writeInt(0)
        .writeShort(128).writeShort(80).readByteString()

    // A response is emitted only after the preceding client message, including the initial full update request.
    fun receive(bytes: ByteString): ByteString? {
        val out = Buffer()
        when (phase++) {
            0 -> {
                require(bytes == greeting)
                out.writeByte(1).writeByte(1)
            }
            1, 2 -> {
                require(bytes.size == 1 && bytes[0].toInt() == 1)
                if (phase == 2) out.writeInt(0)
                else out.writeShort(128).writeShort(80).write(format).writeInt(0)
            }
            3 -> require(bytes == Buffer().writeInt(0).write(format).readByteString())
            4 -> require(bytes.size >= 8 && bytes[0].toInt() == 2 && bytes.size == 4 + 4 * bytes[3].toInt())
            5 -> {
                require(bytes == update(0))
                // Framebuffer update with one Tight fill rectangle covering the whole fictional image.
                out.writeShort(0).writeShort(1).writeInt(0).writeShort(128).writeShort(80)
                    .writeInt(7).writeByte(0x80).writeByte(34).writeByte(91).writeByte(142)
            }
            6 -> require(bytes == update(1))
            else -> error("Unexpected display message")
        }
        return if (out.size == 0L) null else out.readByteString()
    }
}

internal const val VIEWER_QA_STEP_PATH = "/studio/cache/images/computer_use_easel.jpg"

/** Two public steps plus newer, ineligible lookalikes. Only the older public step needs a GET. */
internal fun viewerQaHistory(): List<JSONObject> {
    fun step(row: Int, name: String) = obj(
        "role" to "tool", "row_id" to row, "tool_call_id" to "easel-$row", "name" to name,
        "profile" to "default", "session_id" to "room", "runtime_session_id" to "rt",
        "timestamp" to 1_700_000_000L + row, "admission_id" to "studio-turn", "content" to "Reviewed a sample"
    )
    val other = "/studio/cache/images/browser_screenshot_excluded.jpg"
    return listOf(
        step(2, "computer_use").put("arguments", obj("action" to "screenshot"))
            .put("screenshot_path", VIEWER_QA_STEP_PATH),
        step(3, "browser_navigate").put("result", obj("content" to JSONArray().put(obj(
            "type" to "image_url", "image_url" to obj("url" to ViewerQaPicture(88, 64, 0xff328764.toInt()).inline)
        )))),
        step(4, "browser_scroll").put("profile", "ivy").put("screenshot_path", other),
        step(5, "browser_click").put("session_id", "side").put("screenshot_path", other),
        step(6, "browser_type").put("redacted", true).put("screenshot_path", other),
        step(7, "browser_snapshot").put("display_content", "").put("screenshot_path", other)
    )
}
