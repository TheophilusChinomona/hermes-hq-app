package com.hqbot.android

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import androidx.core.graphics.PathParser
import org.json.JSONObject
import kotlin.math.*

internal fun interface FacePainter {
    fun render(canvas: Canvas, width: Float, height: Float, pose: FacePose?)
}

internal class ShapeFaces(private val data: JSONObject) {
    val frame = path(data.getString("frame"))
    val panel = path(data.getString("panel"))
    val ideas by lazy { FaceIdeas(data.getJSONObject("ideas")) }
    val masks by lazy { data.getJSONObject("outlines") }
    val robotParts by lazy { data.getJSONObject("robots") }
    val glances by lazy { data.getJSONObject("gaze") }
    private val robots = android.util.LruCache<Pair<String, Int>, RobotPaths>(48)
    fun robot(style: FaceStyle, seed: Int): RobotPaths {
        val soft = robotParts.getJSONObject("models").optJSONObject(style.robot)?.optBoolean("soft") == true
        val key = style.robot to if (soft) seed else 0
        return robots[key] ?: RobotPaths(this, robotOutline(robotParts, style.robot, seed)).also { robots.put(key, it) }
    }
    val machine by lazy { RobotParts(this) }
    val bodies by lazy {
        val rows = data.getJSONArray("bodies")
        List(rows.length()) { i ->
            val row = rows.getJSONArray(i)
            IntArray(row.length()) { row.getInt(it) }
        }
    }
    fun hues(id: String): IntArray {
        val colors = data.getJSONObject("orb").optJSONArray(id)
        return if (colors != null) IntArray(3) { Color.parseColor(colors.getString(it)) }
        else intArrayOf(tone(id, "accent"), tone(id, "light"), tone(id, "deep"))
    }
    private val forms = data.getJSONObject("forms")
    private val tones = data.getJSONObject("tones")
    private val paths = mutableMapOf<String, Path>()

    fun path(value: String): Path = requireNotNull(PathParser.createPathFromPathData(value))
    fun form(name: String): JSONObject = forms.getJSONObject(name)
    fun outline(name: String) = paths.getOrPut(name) { path(form(name).getString("path")) }
    fun tone(id: String, field: String) = Color.parseColor(tones.getJSONObject(id).getString(field))
    fun swatch(name: String, dark: Boolean) = when (name) {
        "ink" -> if (dark) Color.WHITE else Color.BLACK
        else -> tone(name, "accent")
    }
}

// A blob is the one Shapes outline with a per-Bot seed. Recreate the shared Catmull–Rom spline.
// Fitting uses points sampled along the actual curve, including overshoot at its rounded edges.
internal fun blobOutline(seed: Int): Pair<String, FloatArray> {
    val a = seed % 997 / 997.0 * 2 * PI
    val b = seed % 613 / 613.0 * 2 * PI
    val vertices = Array(40) { i ->
        val angle = i / 40.0 * 2 * PI - PI / 2
        val x = cos(angle) * 1.05
        val y = sin(angle) * .9 + .03
        val t = atan2(y, x)
        val f = 300 * (1 + .08 * (.6 * sin(3 * t + a) + .4 * sin(5 * t + b)))
        doubleArrayOf(512 + x * f, 512 + y * f)
    }
    val lower = DoubleArray(2) { Double.MAX_VALUE }
    val upper = DoubleArray(2) { -Double.MAX_VALUE }
    fun pair(p: DoubleArray) = p[0].roundToInt().toString() + " " + p[1].roundToInt()
    val path = buildString {
        append("M").append(pair(vertices[0]))
        for (i in vertices.indices) {
            val previous = vertices[(i + 39) % 40]
            val p = vertices[i]
            val q = vertices[(i + 1) % 40]
            val next = vertices[(i + 2) % 40]
            val c = DoubleArray(2) { p[it] + (q[it] - previous[it]) / 6 }
            val d = DoubleArray(2) { q[it] - (next[it] - p[it]) / 6 }
            append("C").append(pair(c)).append(" ").append(pair(d)).append(" ").append(pair(q))
            repeat(6) { j ->
                val t = j / 6.0
                val u = 1 - t
                repeat(2) { k ->
                    val v = u*u*u*p[k] + 3*u*u*t*c[k] + 3*u*t*t*d[k] + t*t*t*q[k]
                    lower[k] = min(lower[k], v)
                    upper[k] = max(upper[k], v)
                }
            }
        }
        append('Z')
    }
    val k = 984.0 / max(upper[0] - lower[0], upper[1] - lower[1])
    fun offset(i: Int) = ((512 - k * (lower[i] + upper[i]) / 2) * 10).roundToInt() / 10f
    return path to floatArrayOf(offset(0), offset(1), (k * 1000).roundToInt() / 1000f)
}

internal class ShapePainter(
    private val art: ShapeFaces, head: Portrait, dark: Boolean, private val compact: Boolean,
) : FacePainter {
    private val tile = head.style.tile
    private val bare = tile == "none"
    private val black = tile == "dark"
    private val ink = head.tone == "ink"
    private val paper = head.tone == "paper"
    private fun brush(rgb: Int) = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = rgb }
    private val frame = brush(if (black) Color.BLACK else 0xff0a0a0a.toInt())
    private val panel = brush(when (tile) {
        "dark" -> 0xff1c1c1e.toInt()
        "color" -> art.tone(head.tone, "panel")
        else -> 0xfff7f5f0.toInt()
    })
    private val body = brush(when {
        ink -> if (black || bare && dark) Color.WHITE else Color.BLACK
        paper && (bare || black) -> 0xffefe9db.toInt()
        paper -> if (tile == "color") 0xfffffdf8.toInt() else 0xffd9d0bd.toInt()
        else -> art.tone(head.tone, "accent")
    })
    private val eyes = brush(when {
        ink -> if (black || bare && dark) Color.BLACK else Color.WHITE
        paper || dark -> 0xff1a1a1a.toInt()
        else -> Color.WHITE
    })
    private val rim = brush(0xffb8ad95.toInt()).apply { style = Paint.Style.STROKE; strokeWidth = 14f }
    private val data = art.form(head.form)
    private val blob = if (head.form == "blob") blobOutline(head.seed) else null
    private val shape = blob?.let { art.path(it.first) } ?: art.outline(head.form)
    private val fit = blob?.second ?: FloatArray(3) { data.getJSONArray("frame").getDouble(it).toFloat() }
    private val unit = data.getInt("unit").toFloat()
    private val eyeX = data.getInt("eyeX").toFloat()
    private val eyeY = data.getInt("eyeY").toFloat()
    private val w = unit * (if (compact) .18f else .15f) / 2
    private val slit = RectF(-w, -.19f * unit, w, .19f * unit)

    override fun render(canvas: Canvas, width: Float, height: Float, pose: FacePose?) = with(canvas) {
        val before = save()
        scale(width / 1024, height / 1024)
        if (!bare) {
            drawPath(art.frame, frame)
            drawPath(art.panel, panel)
            clipPath(art.panel)
        }
        if (pose != null) {
            translate(pose.x * 1.5f, pose.y * 1.5f)
            rotate(pose.roll, 512f, 512f)
            scale(pose.sx, pose.sy, 512f, 920f)
        }
        if (bare) {
            translate(fit[0], fit[1])
            scale(fit[2], fit[2])
        }
        drawPath(shape, body)
        if (bare && paper) drawPath(shape, rim)
        fun eye(side: Int, mark: EyePose?) {
            save()
            if (mark == null) {
                translate(eyeX + (.3f + side * .2f) * unit, eyeY - .28f * unit)
                rotate(-20f)
                eyes.alpha = 255
            } else {
                translate(eyeX + mark.x * unit / 337.5f, eyeY + mark.y * unit / 337.5f)
                rotate(mark.angle)
                scale(mark.width, mark.height)
                eyes.alpha = (mark.opacity * 255).roundToInt().coerceIn(0, 255)
            }
            drawRoundRect(slit, w, w, eyes)
            restore()
        }
        eye(-1, pose?.left)
        eye(1, pose?.right)
        restoreToCount(before)
    }
}
