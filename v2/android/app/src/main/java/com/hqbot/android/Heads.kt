package com.hqbot.android

import android.animation.ValueAnimator
import android.content.res.AssetManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas as FaceCanvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.core.graphics.PathParser
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

internal val LocalHeads = staticCompositionLocalOf<HeadArt> { error("No HQ portraits") }

internal class HeadArt(private val assets: AssetManager) {
    private fun document(name: String) = assets.open(name).bufferedReader().use { JSONObject(it.readText()) }
    private val art = document("hq-art.json")
    val saved by lazy { ShapeFaces(document("face-parts.json")) }
    fun dotRows(pattern: String, compact: Boolean): List<String> {
        val rows = art.getJSONObject("dots").getJSONObject(pattern)
            .getJSONArray(if (compact) "small" else "large")
        return List(rows.length()) { rows.getString(it) }
    }
    val motion by lazy { FaceMotion(document("hq-motion.json")) }
    private val shapes = mutableMapOf<String, HeadShape>()
    private val colors = mutableMapOf<Pair<Boolean, String>, IntArray>()

    fun palette(dark: Boolean, key: String) = colors.getOrPut(dark to key) {
        val palettes = art.getJSONObject(if (dark) "darkPalettes" else "palettes")
        val row = palettes.optJSONArray(key) ?: palettes.getJSONArray("lilac")
        IntArray(6) { Color.parseColor(row.getString(it)) }
    }

    fun shape(form: String) = shapes.getOrPut(form) { HeadShape(art.getJSONObject("forms").getJSONObject(form)) }
}

internal class HeadShape(o: JSONObject) {
    private fun JSONObject.number(key: String) = getDouble(key).toFloat()
    val body: Path = checkNotNull(PathParser.createPathFromPathData(o.getString("path")))
    @Suppress("DEPRECATION")
    val bounds = RectF().also { body.computeBounds(it, true) }
    val rotation = o.number("rotation")
    val eyeX = o.number("eyeX")
    val eyeY = o.number("eyeY")
    val centerY = o.optDouble("centerY", 506 + .69 * (eyeY - 447)).toFloat()
    val eyeTilt = o.number("eyeTilt")
    val eyeScale = o.number("eyeScale")
    val dotX = o.number("dotX")
    val dotY = o.number("dotY")
    val inkAccent = o.getString("inkAccent")
    val gap = Path().apply { addCircle(dotX, dotY, 83f, Path.Direction.CW) }
}

private class PortraitPainter(art: HeadArt, portrait: Portrait, dark: Boolean, private val dot: Boolean) : FacePainter {
    private val shape = art.shape(portrait.form)
    private val colors = art.palette(dark, portrait.tone)
    private val dots = if (portrait.tone == "ink") art.palette(dark, shape.inkAccent) else colors
    private val bodyInk = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        with(shape.bounds) {
            shader = LinearGradient(left + width() * .32f, top, left + width() * .85f, bottom,
                colors.copyOf(4), floatArrayOf(0f, .32f, .79f, 1f), Shader.TileMode.CLAMP)
        }
    }
    private val outline = if (portrait.tone == "paper") Paint(Paint.ANTI_ALIAS_FLAG).apply {
        strokeWidth = 6f
        color = 0xffb8ad95.toInt()
        style = Paint.Style.STROKE
    } else null
    private val spot = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        shader = LinearGradient(shape.dotX - 61, shape.dotY - 36.6f, shape.dotX + 61, shape.dotY + 36.6f,
            dots[4], dots[5], Shader.TileMode.CLAMP)
    }
    private val eyeInk = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = when {
            portrait.tone == "ink" -> if (dark) Color.BLACK else Color.WHITE
            dark || portrait.tone == "paper" -> 0xff171520.toInt()
            else -> Color.WHITE
        }
    }

    private fun Canvas.eye(pose: EyePose?, dx: Float) {
        save()
        if (pose != null) {
            translate(pose.x, pose.y)
            rotate(pose.angle)
            scale(pose.width, pose.height)
            eyeInk.alpha = (pose.opacity * 255).toInt()
        } else {
            translate(dx, 0f)
            eyeInk.alpha = 255
        }
        drawRoundRect(-30f, -68f, 30f, 68f, 30f, 30f, eyeInk)
        restore()
    }

    override fun render(canvas: Canvas, width: Float, height: Float, pose: FacePose?) = with(canvas) {
        save()
        scale(width / 638f, height / 638f)
        translate(-188f, -192f)
        if (pose != null) {
            translate(pose.x, pose.y)
            rotate(pose.roll, 506f, 512f)
            translate(506f, 793f)
            skew(pose.lean / pose.sy, 0f)
            scale(pose.sx, pose.sy)
            translate(-506f, -793f)
        }
        save()
        if (dot) clipOutPath(shape.gap)
        rotate(shape.rotation, 506f, 512f)
        drawPath(shape.body, bodyInk)
        if (outline != null) drawPath(shape.body, outline)
        restore()
        save()
        if (pose == null) {
            translate(shape.eyeX, shape.eyeY)
            rotate(shape.eyeTilt)
        } else translate(506f, shape.centerY)
        scale(shape.eyeScale, shape.eyeScale)
        eye(pose?.left, -67.5f)
        eye(pose?.right, 67.5f)
        restore()
        if (dot) drawCircle(shape.dotX, shape.dotY, 61f, spot)
        restore()
    }
}

internal val LocalStillFaces = staticCompositionLocalOf { false }
internal val LocalBotPortraits = androidx.compose.runtime.compositionLocalOf<Map<String, Bot>> { emptyMap() }

@Composable internal fun Face(bot: Bot, size: Dp = 48.dp, modifier: Modifier = Modifier) {
    val art = LocalHeads.current
    val portrait = bot.portrait()
    val dark = darkMode
    if (bot.photo.isNotBlank()) {
        val bitmap by key(bot.photo) {
            produceState<android.graphics.Bitmap?>(null) {
                value = withContext(Dispatchers.Default) { decodePortrait(bot.photo) }
            }
        }
        val image = bitmap
        if (image != null) {
            Image(image.asImageBitmap(), null, modifier.size(size).clip(CircleShape), contentScale = ContentScale.Crop)
            return
        }
    }
    val dot = size >= 32.dp && portrait.dot
    val compact = size < 64.dp
    val matrixActivity = if (portrait.style.matrix) bot.activity else ""
    val painter = remember(art, portrait, dark, dot, size, matrixActivity) {
        when {
            portrait.style.hq -> PortraitPainter(art, portrait, dark, dot)
            portrait.style.shapes -> ShapePainter(art.saved, portrait, dark, compact)
            portrait.style.matrix -> MatrixPainter(art.saved, portrait, dark, size.value, matrixActivity)
            else -> TilePainter(art, portrait, compact)
        }
    }
    val active = bot.activity.isNotEmpty() && size >= 32.dp
    val still = LocalStillFaces.current || !ValueAnimator.areAnimatorsEnabled()
    val frames = if (!active) emptyList() else key(bot.activity, portrait.seed, still) {
        val cycle by produceState<List<FacePose>>(emptyList()) {
            value = withContext(Dispatchers.Default) {
                if (still) listOfNotNull(art.motion.still(bot.activity))
                else art.motion.cycle(bot.activity, portrait.seed)
            }
        }
        cycle
    }
    val progress = when {
        frames.size <= 1 -> null
        bot.activity == "success" || bot.activity == "failure" -> key(bot.activity, portrait.seed) {
            val once = remember { Animatable(0f) }
            LaunchedEffect(frames) {
                once.animateTo(frames.size.toFloat(), tween(frames.size * 1000 / 30, easing = LinearEasing))
            }
            once.asState()
        }
        else -> rememberInfiniteTransition(label = "Bot activity").animateFloat(
            0f, frames.size.toFloat(), infiniteRepeatable(tween(frames.size * 1000 / 30, easing = LinearEasing)), label = "Face")
    }
    FaceCanvas(modifier.size(size)) {
        val pose = if (frames.isEmpty()) null else frames[(progress?.value?.toInt() ?: 0).coerceIn(frames.indices)]
        drawIntoCanvas { painter.render(it.nativeCanvas, this.size.width, this.size.height, pose) }
    }
}
