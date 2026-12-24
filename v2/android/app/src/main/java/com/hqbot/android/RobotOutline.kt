package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

internal data class Point2(val x: Double, val y: Double) {
    constructor(array: JSONArray) : this(array.getDouble(0), array.getDouble(1))
    operator fun plus(p: Point2) = Point2(x + p.x, y + p.y)
    operator fun minus(p: Point2) = Point2(x - p.x, y - p.y)
    operator fun times(k: Double) = Point2(x * k, y * k)
    fun turn(a: Double) = Point2(x * cos(a) - y * sin(a), x * sin(a) + y * cos(a))
    fun svg() = x.roundToInt().toString() + " " + y.roundToInt()
}

internal data class RobotOutline(val edge: String, val inset: String, val lines: String, val antenna: Point2,
    val twin: Point2, val ear: Point2, val tuft: Point2?, val size: Double, val visor: Point2, val scale: Double)

/** The lit cuts follow the sampled curve, including a soft model's own seeded variation.
 * Keep double precision up to the same rounding points as the shared robot artist. */
internal fun robotOutline(data: JSONObject, shape: String, seed: Int): RobotOutline {
    val model = data.getJSONObject("models").optJSONObject(shape)
    if (model == null) {
        val d = data.getJSONObject("dome")
        return RobotOutline(d.getString("d"), d.getString("inset"), d.getString("lights"),
            Point2(d.getJSONArray("antenna")), Point2(d.getJSONArray("antenna2")), Point2(d.getJSONArray("ear")),
            null, 1.0, Point2(d.getJSONArray("at")), d.getDouble("k"))
    }
    val points = model.getJSONArray("points")
    val size = model.getDouble("size")
    val radius = 370 * size
    val center = Point2(model.getJSONArray("at"))
    val eyes = Point2(model.getJSONArray("eyes"))
    val tilt = model.optDouble("tilt", -5.0) * PI / 180
    val soft = model.optBoolean("soft")
    val a = seed % 997 / 997.0 * 2 * PI
    val b = seed % 613 / 613.0 * 2 * PI
    val vertices = List(points.length()) { i ->
        val p = Point2(points.getJSONArray(i))
        if (!soft) p else {
            val t = atan2(p.y, p.x)
            p * (1 + .02 * (sin(3 * t + a) * .6 + sin(5 * t + b) * .4))
        }
    }
    val samples = ArrayList<Point2>(vertices.size * 6)
    val outline = robotSpline(vertices, samples)
    check(outline.isNotEmpty())
    val band = samples.filter { abs(it.y - eyes.x) < .1 }
    val right = band.maxOf { it.x }
    val width = right - band.minOf { it.x }
    val height = samples.maxOf { it.y } - samples.minOf { it.y }
    val scale = min(width * radius * eyes.y / 564, height * radius * .6 / 344)
    val face = Point2(right - width * .035 - 564 * scale / radius / 2, eyes.x).turn(tilt)
    val unit = vertices.map { it.turn(tilt) }
    samples.clear()
    val edge = robotSpline(unit.map { center + it * radius }, samples)
    val inset = robotSpline(unit.map { center + it * (radius - 24) })
    fun pull(p: Point2, distance: Double): Point2 {
        val d = p - center
        return p - d * (distance / hypot(d.x, d.y).coerceAtLeast(.0001))
    }
    val polar = samples.map { p -> p to (atan2(p.y - center.y, p.x - center.x) * 180 / PI) }
    fun cut(from: Int, to: Int, gap: Int, width: Int): String {
        val span = polar.map { (p, angle) -> p to ((angle - from + 360) % 360) }
            .filter { it.second <= to - from }.sortedBy { it.second }
        if (span.size < 3) return ""
        val outer = span.map { pull(it.first, gap.toDouble()) }
        val inner = span.mapIndexed { i, dot ->
            pull(dot.first, gap + width * max(0.0, sin(PI * i / (span.size - 1))).pow(.6))
        }
        return (outer + inner.asReversed()).joinToString("L", prefix = "M", postfix = "Z") { it.svg() }
    }
    val lines = cut(-182, -132, 26, 26) + cut(-172, -140, 66, 16) + cut(-100, -66, 30, 15) +
        cut(-54, -8, 26, 28) + cut(18, 54, 22, 14) + cut(70, 112, 40, 9)
    fun furthest(x: Double, y: Double) = samples.maxBy { (it.x - center.x) * x + (it.y - center.y) * y }
    val up = model.optJSONArray("up")?.let(::Point2) ?: Point2(-.42, -.9)
    val antenna = pull(furthest(up.x, up.y), 26.0) - Point2(362.0, 268.0)
    val twin = pull(furthest(if (up.x == 0.0) .42 else -up.x, up.y), 26.0)
    val ear = furthest(-1.0, .25) - Point2(163.0, 598.0)
    val tuft = furthest(-.34, -.94) + Point2(6.0, 60.0)
    return RobotOutline(edge, inset, lines, antenna, twin, ear, tuft, size, center + face * radius, scale)
}

private fun robotSpline(points: List<Point2>, samples: MutableList<Point2>? = null) = buildString {
    val count = points.size
    append("M").append(points.first().svg())
    for (i in 0 until count) {
        val before = points[(i + count - 1) % count]
        val p = points[i]
        val q = points[(i + 1) % count]
        val after = points[(i + 2) % count]
        val a = p + (q - before) * (1.0 / 6)
        val b = q - (after - p) * (1.0 / 6)
        append("C").append(a.svg()).append(' ').append(b.svg()).append(' ').append(q.svg())
        if (samples != null) for (step in 0..5) {
            val t = step / 6.0
            val u = 1 - t
            samples.add(p * (u * u * u) + a * (3 * u * u * t) + b * (3 * u * t * t) + q * (t * t * t))
        }
    }
    append('Z')
}
