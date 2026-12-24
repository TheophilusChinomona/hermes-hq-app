package com.hqbot.android.quota

import android.animation.ValueAnimator
import android.graphics.Paint
import android.graphics.Typeface
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Fill
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

internal data class MeterColors(val normal: Color, val warning: Color, val low: Color) {
    operator fun get(level: Level): Color = when (level) {
        Level.Normal -> normal
        Level.Warning -> warning
        Level.Low -> low
    }
}

@Composable
internal fun meterColors(text: Boolean = false): MeterColors {
    val dark = MaterialTheme.colorScheme.surface.luminance() < .4f
    return when {
        dark -> MeterColors(Color(0xFF49D878), Color(0xFFFFB44D), Color(0xFFFF7871))
        text -> MeterColors(Color(0xFF12703B), Color(0xFF914700), Color(0xFFBD2824))
        else -> MeterColors(Color(0xFF25A85A), Color(0xFFEA8904), Color(0xFFE33D37))
    }
}

private fun DrawScope.logo(layers: List<QuotaPath>, at: Offset, diameter: Float, ink: Color) {
    val ratio = diameter / 24f
    withTransform({
        translate(at.x - diameter / 2, at.y - diameter / 2)
        scale(ratio, ratio, pivot = Offset.Zero)
    }) {
        layers.forEach { layer ->
            val style = if (layer.stroke == 0f) Fill
                else Stroke(layer.stroke, cap = StrokeCap.Round, join = StrokeJoin.Round)
            val gradient = layer.gradient
            if (gradient != null) drawPath(layer.path, gradient, alpha = layer.alpha, style = style)
            else drawPath(layer.path, if (layer.color == Color.Unspecified) ink else layer.color,
                alpha = layer.alpha, style = style)
        }
    }
}

@Composable
internal fun ProviderLogo(brand: String) {
    val paths = remember(brand) { quotaArtwork(brand) }
    val ink = MaterialTheme.colorScheme.onSurface
    Canvas(Modifier.size(21.dp)) { logo(paths, center, size.minDimension, ink) }
}

@Composable
internal fun QuotaRings(marks: List<QuotaMark>) {
    val colors = meterColors()
    val ink = MaterialTheme.colorScheme.onSurface
    val secondary = MaterialTheme.colorScheme.onSurfaceVariant
    val paths = remember(marks.map { it.block?.brand }) {
        marks.map { mark -> mark.block?.let { quotaArtwork(it.brand) }.orEmpty() }
    }
    val countPaint = remember(secondary) {
        Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
            textAlign = Paint.Align.CENTER
            color = secondary.toArgb()
        }
    }
    // Clear each overlap in our own layer so the real header (including wallpaper) shows through.
    Canvas(Modifier.fillMaxSize().graphicsLayer { compositingStrategy = CompositingStrategy.Offscreen }) {
        val unit = .9.dp.toPx()
        val pitch = 24.dp.toPx() * if (layoutDirection == LayoutDirection.Rtl) -1 else 1
        val track = ink.copy(alpha = .18f)
        val line = 2.1f * unit
        for (index in marks.indices.reversed()) {
            val mark = marks[index]
            val at = Offset(center.x + (index - (marks.size - 1) / 2f) * pitch, center.y)
            drawCircle(Color.Transparent, 19 * unit, at, blendMode = BlendMode.Clear)
            val gauges = mark.block?.rings().orEmpty()
            if (gauges.isEmpty()) {
                val dashed = if (mark.block == null) null
                    else PathEffect.dashPathEffect(floatArrayOf(5 * unit, 5 * unit))
                drawCircle(track, 15.75f * unit, at, style = Stroke(width = line, pathEffect = dashed))
            } else {
                gauges.forEachIndexed { i, gauge ->
                    val radius = (15.75f - 4.25f * i) * unit
                    drawCircle(track, radius, at, style = Stroke(line))
                    if (gauge.left > 0.0) {
                        drawArc(
                            colors[gauge.level], -90f, 360f * gauge.left.toFloat(), false,
                            topLeft = Offset(at.x - radius, at.y - radius),
                            size = Size(2 * radius, 2 * radius),
                            style = Stroke(line, cap = StrokeCap.Round),
                        )
                    }
                }
            }
            if (mark.block != null) {
                logo(paths[index], at, (if (gauges.size > 1) 13 else 16) * unit, ink)
            } else {
                val text = "+${mark.overflow}"
                countPaint.textSize = 13 * unit
                val width = countPaint.measureText(text)
                if (width > 23 * unit) countPaint.textSize *= (23 * unit / width)
                val baseline = at.y - (countPaint.ascent() + countPaint.descent()) / 2f
                drawContext.canvas.nativeCanvas.drawText(text, at.x, baseline, countPaint)
            }
        }
    }
}

@Composable
internal fun UsageTicks(gauge: Gauge, modifier: Modifier = Modifier) {
    val color = meterColors()[gauge.level]
    val track = MaterialTheme.colorScheme.onSurface.copy(alpha = .105f)
    val reduced = !ValueAnimator.areAnimatorsEnabled()
    var appeared by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { appeared = true }
    val animated by animateFloatAsState(
        targetValue = if (appeared || reduced) gauge.left.toFloat() else 0f,
        animationSpec = tween(480),
        label = "Usage remaining",
    )
    Canvas(modifier.fillMaxWidth().height(12.dp)) {
        val pitch = size.width / 28
        val width = pitch * .62f
        val gradient = Brush.verticalGradient(listOf(lerp(color, Color.White, .12f), color))
        fun ticks(filled: Boolean) {
            repeat(28) { index ->
                val top = Offset(index * pitch + (pitch - width) / 2, 0f)
                val bounds = Size(width, size.height)
                val radius = CornerRadius(width / 2)
                if (filled) drawRoundRect(gradient, top, bounds, radius)
                else drawRoundRect(track, top, bounds, radius)
            }
        }
        ticks(false)
        val fill = size.width * if (reduced) gauge.left.toFloat() else animated.coerceIn(0f, 1f)
        if (layoutDirection == LayoutDirection.Rtl) clipRect(left = size.width - fill) { ticks(true) }
        else clipRect(right = fill) { ticks(true) }
    }
}

@Composable
internal fun ShareMeter(shares: List<ModelShare>, colors: List<Color>) {
    val track = MaterialTheme.colorScheme.onSurface.copy(alpha = .105f)
    Canvas(Modifier.fillMaxWidth().height(7.dp).clip(CircleShape)) {
        val stroke = size.height
        drawLine(track, Offset(0f, center.y), Offset(size.width, center.y), stroke)
        val rtl = layoutDirection == LayoutDirection.Rtl
        var used = 0f
        shares.forEachIndexed { index, share ->
            val next = minOf(size.width, used + size.width * (share.percent / 100).toFloat())
            val x = if (rtl) size.width - next else used
            drawRect(colors[index % colors.size], Offset(x, 0f), Size(next - used, size.height))
            used = next
        }
    }
}
