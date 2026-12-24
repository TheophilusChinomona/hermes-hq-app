package com.hqbot.android.compare

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.input.key.*
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

internal sealed interface Artwork {
    data class Local(val bitmap: ImageBitmap) : Artwork
    data class Drawing(val variant: Int, val view: String) : Artwork
}

private val demoDrawings: Map<String, Artwork.Drawing> by lazy {
    buildMap {
        val packs = listOf("pebble", "wick", "kite", "bramble")
        val stays = listOf("lark", "cinder", "marigold")
        for ((index, name) in (packs + stays).withIndex()) {
            val views = if (name in packs) listOf("front", "back", "detail")
                else listOf("facade", "room", "terrace")
            for (view in views) {
                val key = comparisonPhotoKey("https://example.com/art/$name/$view") ?: continue
                put(key, Artwork.Drawing(index, view))
            }
        }
    }
}

internal fun artworkFor(item: Choice, demo: Boolean, local: Map<String, ImageBitmap>): List<Artwork> =
    item.photos.mapNotNull { key ->
        if (demo) demoDrawings[key] else local[key]?.let { Artwork.Local(it) }
    }

@Composable
internal fun Gallery(item: Choice, art: List<Artwork>) {
    val pager = rememberPagerState(pageCount = { art.size })
    val scope = rememberCoroutineScope()
    var expanded by remember(item.id) { mutableStateOf(false) }
    fun move(delta: Int) {
        val index = pager.currentPage + delta
        if (index in art.indices) scope.launch { pager.scrollToPage(index) }
    }
    val viewer: @Composable () -> Unit = {
        Column(
            Modifier.fillMaxWidth().testTag("comparison.gallery").onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) false
                else when (event.key) {
                    Key.DirectionLeft -> { move(-1); true }
                    Key.DirectionRight -> { move(1); true }
                    else -> false
                }
            },
        ) {
            val size = if (expanded) Modifier.weight(1f) else Modifier.height(200.dp)
            HorizontalPager(
                state = pager,
                modifier = size.fillMaxWidth().clip(MaterialTheme.shapes.large),
            ) { index ->
                val button = if (expanded) Modifier else Modifier.clickable(onClickLabel = "Enlarge image") { expanded = true }
                ComparisonArt(
                    art[index], "${item.title}, image ${index + 1} of ${art.size}",
                    Modifier.fillMaxSize().then(button),
                )
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                IconButton(
                    onClick = { move(-1) }, enabled = pager.currentPage > 0,
                    modifier = Modifier.testTag("comparison.previous"),
                ) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Previous image") }
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    val label = "${pager.currentPage + 1} of ${art.size}"
                    if (expanded) Text(label)
                    else TextButton(onClick = { expanded = true }) { Text("Enlarge · $label") }
                }
                IconButton(
                    onClick = { move(1) }, enabled = pager.currentPage < art.lastIndex,
                    modifier = Modifier.testTag("comparison.next"),
                ) { Icon(Icons.AutoMirrored.Outlined.ArrowForward, "Next image") }
            }
        }
    }
    if (expanded) ComparisonOverlay("Image gallery", close = { expanded = false }) { viewer() }
    else viewer()
}

@Composable
internal fun ComparisonArt(art: Artwork, title: String, modifier: Modifier) {
    if (art is Artwork.Local) {
        Image(art.bitmap, title, modifier, contentScale = ContentScale.Fit)
        return
    }
    art as Artwork.Drawing
    val palette = MaterialTheme.colorScheme
    val accent = when (art.variant % 3) {
        0 -> palette.primary
        1 -> palette.tertiary
        else -> palette.secondary
    }
    val fabric = when (art.variant % 3) {
        0 -> palette.primaryContainer
        1 -> palette.tertiaryContainer
        else -> palette.secondaryContainer
    }
    val dark = palette.onSurface
    val light = palette.surface
    val description = "$title, fictional ${art.view} illustration"
    Canvas(modifier.semantics { contentDescription = description }) {
        drawRect(palette.surfaceContainerHighest)
        val factor = minOf(size.width / 320f, size.height / 180f)
        withTransform({
            translate((size.width - 320f * factor) / 2, (size.height - 180f * factor) / 2)
            scale(factor, factor, pivot = Offset.Zero)
        }) {
            fun block(x: Float, y: Float, w: Float, h: Float, color: Color, r: Float = 4f) {
                drawRoundRect(color, Offset(x, y), Size(w, h), CornerRadius(r, r))
            }
            fun outline(x: Float, y: Float, w: Float, h: Float, r: Float, color: Color, weight: Float) {
                drawRoundRect(color, Offset(x, y), Size(w, h), CornerRadius(r, r), style = Stroke(weight))
            }
            fun line(x: Float, y: Float, endX: Float, endY: Float, color: Color, width: Float = 2f) {
                drawLine(color, Offset(x, y), Offset(endX, endY), width)
            }
            fun tree(x: Float, y: Float) {
                block(x - 3, y, 6f, 25f, dark)
                drawCircle(accent, 17f, Offset(x, y - 9))
                drawCircle(fabric, 11f, Offset(x + 4, y - 16))
            }
            drawOval(dark.copy(alpha = 0.12f), Offset(65f, 146f), Size(190f, 18f))
            when (art.view) {
                "front", "back" -> {
                    val wide = if (art.variant == 3) 11f else 0f
                    outline(144f, 15f, 32f, 27f, 11f, dark, 6f)
                    block(98f - wide, 88f, 124f + 2 * wide, 54f, dark, 12f)
                    block(108f - wide, 28f, 104f + 2 * wide, 126f, accent, 26f)
                    block(115f - wide, 33f, 90f + 2 * wide, 113f, fabric, 23f)
                    if (art.view == "back") {
                        block(149f, 49f, 22f, 82f, accent, 10f)
                        for (x in listOf(122f - wide, 181f + wide)) {
                            block(x, 38f, 17f, 105f, dark, 9f)
                            block(x + 3, 44f, 11f, 69f, accent, 6f)
                            block(x - 2, 116f, 21f, 12f, light)
                        }
                    } else {
                        block(114f - wide, 86f, 92f + 2 * wide, 59f, accent, 14f)
                        line(121f - wide, 100f, 199f + wide, 100f, fabric)
                        block(183f, 98f, 5f, 15f, dark)
                        if (art.variant == 2) block(101f, 26f, 118f, 20f, dark, 8f)
                        else outline(125f - wide, 44f, 70f + 2 * wide, 33f, 14f, accent, 2f)
                        drawCircle(accent, 7f, Offset(160f, 60f))
                        drawCircle(fabric, 3f, Offset(160f, 60f))
                    }
                }
                "detail" -> {
                    block(52f, 20f, 216f, 138f, fabric, 20f)
                    block(52f, 75f, 216f, 83f, accent, 16f)
                    line(53f, 75f, 267f, 75f, dark, 9f)
                    for (i in 0..22) line(61f + 9 * i, 70f, 61f + 9 * i, 80f, light)
                    block(180f, 62f, 30f, 25f, dark)
                    outline(187f, 79f, 16f, 39f, 6f, dark, 7f)
                }
                "facade" -> {
                    drawCircle(fabric, 23f, Offset(244f, 46f))
                    block(77f, 37f, 166f, 111f, fabric)
                    block(68f, 29f, 184f, 12f, accent)
                    for (floor in 0..2) for (column in 0..4) {
                        if (floor != 2 || column != 2) {
                            val x = 90f + 30 * column
                            val y = 49f + 32 * floor
                            block(x, y, 20f, 23f, accent, 2f)
                            line(x + 10, y, x + 10, y + 23, fabric)
                        }
                    }
                    block(145f, 109f, 30f, 39f, dark)
                    block(136f, 102f, 48f, 10f, accent)
                    tree(67f, 124f)
                    tree(256f, 124f)
                }
                "room" -> {
                    block(37f, 16f, 246f, 137f, fabric, 12f)
                    block(202f, 26f, 68f, 70f, accent)
                    drawCircle(light, 10f, Offset(251f, 49f))
                    line(236f, 27f, 236f, 95f, fabric, 4f)
                    block(54f, 60f, 136f, 76f, dark, 10f)
                    block(63f, 75f, 54f, 28f, light, 10f)
                    block(123f, 75f, 54f, 28f, light, 10f)
                    block(49f, 95f, 147f, 45f, light, 10f)
                    block(49f, 111f, 147f, 23f, accent)
                    block(212f, 107f, 47f, 33f, dark, 3f)
                }
                else -> {
                    drawCircle(fabric, 31f, Offset(218f, 50f))
                    block(36f, 109f, 248f, 44f, accent, 16f)
                    for (i in 0..3) line(68f + i * 44, 125f, 94f + i * 44, 125f, fabric)
                    line(98f, 51f, 98f, 107f, dark, 5f)
                    drawArc(accent, 180f, 180f, true, Offset(45f, 22f), Size(106f, 68f))
                    tree(246f, 82f)
                }
            }
        }
    }
}
