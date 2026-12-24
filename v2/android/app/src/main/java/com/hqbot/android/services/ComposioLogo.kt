package com.hqbot.android.services

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.util.LruCache
import android.util.Xml
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asAndroidPath
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.xmlpull.v1.XmlPullParser

/** Public, fixed-host artwork only. No project key, arbitrary logo URLs, disk cache
 * or web rendering. Unsupported formats use a native symbol. */
private object AppArtwork {
    private val cache = LruCache<String, ImageBitmap>(64)
    private val slots = Semaphore(4)

    suspend fun get(slug: String): ImageBitmap? {
        if (!simpleName(slug)) return null
        cache.get(slug)?.let { return it }
        return slots.withPermit {
            cache.get(slug) ?: optionalRead {
                publisherRequest(LOGO_HOST, "/api/$slug") { stream ->
                    val bytes = stream.limitedBytes(256 * 1024)
                    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                    val size = maxOf(options.outHeight, options.outWidth)
                    val bitmap = if (size > 0) {
                        insist(size <= 4096)
                        options.inJustDecodeBounds = false
                        while (size / options.inSampleSize.coerceAtLeast(1) > 144) {
                            options.inSampleSize = options.inSampleSize.coerceAtLeast(1) * 2
                        }
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                    } else vector(String(bytes, Charsets.UTF_8))
                    bitmap?.asImageBitmap()
                }?.also { cache.put(slug, it) }
            }
        }
    }

    // Simple viewBox and filled paths cover flat vector marks. Never expand
    // entities, use references, run scripts or resolve a second URL.
    private fun vector(raw: String): Bitmap? {
        if ("<svg" !in raw || "<!" in raw || '&' in raw) return null
        val xml = Xml.newPullParser()
        xml.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL, false)
        xml.setInput(raw.reader())
        val art = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(art)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        val fills = mutableListOf("#000000")
        var paths = 0
        var root = false
        fun attr(name: String) = xml.getAttributeValue(null, name)
        while (true) {
            when (xml.next()) {
                XmlPullParser.END_DOCUMENT -> return art.takeIf { root && paths > 0 }
                XmlPullParser.END_TAG -> fills.removeAt(fills.lastIndex)
                XmlPullParser.START_TAG -> {
                    if (xml.depth > 12 || attr("transform") != null || attr("style") != null || attr("stroke") != null) return null
                    val fill = attr("fill") ?: fills.last()
                    fills.add(fill)
                    when (xml.name) {
                        "svg" -> {
                            if (root || xml.depth != 1) return null
                            root = true
                            val box = attr("viewBox")?.trim()?.split(Regex("[ ,\\s]+"))?.map { it.toFloat() } ?: return null
                            if (box.size != 4 || box.any { !it.isFinite() } || box[2] <= 0f || box[3] <= 0f) return null
                            val scale = 96f / maxOf(box[2], box[3])
                            canvas.translate((96f - box[2] * scale) / 2, (96f - box[3] * scale) / 2)
                            canvas.scale(scale, scale)
                            canvas.translate(-box[0], -box[1])
                        }
                        "path" -> {
                            val data = attr("d") ?: return null
                            if (!root || data.length > 32768 || paths >= 100) return null
                            if (fill == "none") continue
                            val color = if (fill.startsWith("#") && fill.length == 4) {
                                "#" + fill.drop(1).map { "$it$it" }.joinToString("")
                            } else fill
                            paint.color = android.graphics.Color.parseColor(color)
                            val path = PathParser().parsePathString(data).toPath().asAndroidPath()
                            if (attr("fill-rule") == "evenodd") path.fillType = Path.FillType.EVEN_ODD
                            canvas.drawPath(path, paint)
                            paths++
                        }
                        "g", "title", "desc" -> Unit
                        else -> return null
                    }
                }
            }
        }
    }
}

@Composable
internal fun ComposioLogo(slug: String, fallback: ImageVector) {
    var image by remember(slug) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(slug) { image = AppArtwork.get(slug) }
    val picture = image
    Surface(Modifier.size(32.dp), shape = RoundedCornerShape(8.dp),
        color = if (picture == null) MaterialTheme.colorScheme.secondaryContainer else Color.White) {
        if (picture != null) Image(picture, null, Modifier.padding(4.dp))
        else Icon(fallback, null, Modifier.padding(6.dp), tint = MaterialTheme.colorScheme.onSecondaryContainer)
    }
}
