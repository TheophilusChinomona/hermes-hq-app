package com.hqbot.android

import android.content.res.AssetManager
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.IOException
import kotlin.math.roundToInt

/** Identity distinguishes consecutive taps on the same tab. */
internal class DockTap(val page: String)

// Each sheet is 8 by 8 with a four-point margin around each 24-point symbol.
// Keep alpha only for at most the five visible destinations (2.8 MiB).
private val sheets = LruCache<String, ImageBitmap>(5)

internal suspend fun dockSheet(assets: AssetManager, name: String): ImageBitmap? {
    sheets.get(name)?.let { return it }
    return withContext(Dispatchers.Default) {
        try {
            val image = assets.open("tab-motion/$name.png").use { BitmapFactory.decodeStream(it) }
                ?: return@withContext null
            try {
                if (image.width != 768 || image.height != 768) return@withContext null
                val sheet = image.extractAlpha().asImageBitmap()
                sheets.put(name, sheet)
                sheet
            } finally {
                image.recycle()
            }
        } catch (_: IOException) {
            // A custom pin can have static artwork only.
            null
        }
    }
}

internal fun dockFrame(progress: Float) = (progress * 64).toInt().coerceIn(0, 63)

@Composable
internal fun DockGlyph(icon: String, selected: Boolean, tap: DockTap?, labeled: Boolean, done: (DockTap) -> Unit) {
    val name = hqIconName(icon)
    val assets = LocalContext.current.assets
    val progress = remember { Animatable(0f) }
    var image by remember(name, tap) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(name, tap) {
        if (tap != null) {
            val sheet = dockSheet(assets, name)
            if (sheet != null) {
                progress.snapTo(0f)
                image = sheet
                progress.animateTo(1f, tween(1067, easing = LinearEasing))
                image = null
            }
            done(tap)
        }
    }
    val sheet = image
    val color = if (!selected) muted else if (labeled) accent else ink
    if (sheet == null || !selected) {
        HqIcon(icon, 24.dp, selected, color)
    } else {
        val tint = remember(color) { ColorFilter.tint(color) }
        Canvas(Modifier.size(32.dp).testTag("tab-motion-${tap?.page}")) {
            val frame = dockFrame(progress.value)
            drawImage(
                sheet, srcOffset = IntOffset(frame % 8 * 96, frame / 8 * 96), srcSize = IntSize(96, 96),
                dstSize = IntSize(size.width.roundToInt(), size.height.roundToInt()), colorFilter = tint,
            )
        }
    }
}

@Composable
internal fun TabBadge(page: String, badge: DockBadge, always: Boolean) {
    val label = badge.label(always)
    val fill = when {
        badge.needsReply -> Color(0xFFFF9F0A)
        label != null -> Color(0xFF085CC5)
        darkMode -> Color(0xFF0A84FF)
        else -> Color(0xFF007AFF)
    }
    // The containing layer isolates the cutout to the glyph and activity ring.
    // The tab itself speaks the full count, including numbers larger than 99.
    val shape = Modifier.offset(x = 10.dp, y = (-8).dp)
        .testTag("tab-dot-$page").clearAndSetSemantics { }
        .drawBehind {
            val margin = 2.dp.toPx()
            val radius = size.height / 2 + margin
            drawRoundRect(Color.Transparent, Offset(-margin, -margin),
                Size(size.width + 2 * margin, size.height + 2 * margin),
                CornerRadius(radius), blendMode = BlendMode.Clear)
        }.background(fill, CircleShape)
    if (label == null) Box(shape.size(8.dp))
    else {
        val outline = if (badge.needsReply) Modifier.border(1.dp, Color.Black.copy(alpha = .56f), CircleShape)
            else Modifier
        Box(shape.then(outline).defaultMinSize(17.dp, 17.dp).padding(horizontal = 4.dp),
            contentAlignment = Alignment.Center) {
            val size = (11f * LocalDensity.current.fontScale).coerceIn(10f, 13f)
            Text(label, fontWeight = FontWeight.Bold, maxLines = 1,
                fontSize = with(LocalDensity.current) { size.dp.toSp() },
                lineHeight = with(LocalDensity.current) { 16.dp.toSp() },
                letterSpacing = 0.sp, color = if (badge.needsReply) Color.Black else Color.White)
        }
    }
}
