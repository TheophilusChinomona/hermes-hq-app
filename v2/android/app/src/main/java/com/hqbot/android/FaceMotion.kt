package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

internal val hqForms = listOf("cloud", "pill", "round", "square", "hex", "drop", "flower", "sparkle",
    "clover", "heart", "sun", "triangle", "house", "cat", "bear", "bunny", "ghost", "crown", "flame",
    "leaf", "mushroom", "blob", "star")
internal val hqTones = listOf("lilac", "sky", "teal", "grass", "peach", "pink", "ink")
private val aliases = mapOf("purple" to "lilac", "blue" to "sky", "green" to "grass", "indigo" to "lilac",
    "orange" to "peach", "black" to "ink", "cyan" to "teal", "violet" to "lilac")

// Android and the other HQ clients need to agree even for profiles with no saved portrait.
internal class RandomSequence(private var state: Int) {
    fun index(size: Int): Int = (next() * size).toInt()
    fun next(): Double {
        state += 0x6D2B79F5
        var t = (state xor (state ushr 15)) * (1 or state)
        t = (t + (t xor (t ushr 7)) * (61 or t)) xor t
        return (t xor (t ushr 14)).toUInt().toLong() / 4294967296.0
    }
}

internal data class Portrait(val form: String, val tone: String, val seed: Int, val dot: Boolean, val style: FaceStyle = FaceStyle())

internal fun faceHash(handle: String): UInt {
    var hash = 2166136261u
    var offset = 0
    while (offset < handle.length) {
        val cp = handle.codePointAt(offset)
        hash = (hash xor cp.toUInt()) * 16777619u
        offset += Character.charCount(cp)
    }
    return hash
}

internal fun Bot.portrait(): Portrait {
    val handle = key.trim().lowercase().ifEmpty { "default" }
    val hash = faceHash(handle).takeUnless { it == 0u } ?: 1u
    val main = handle == "default"
    if (!faceStyle.hq) return Portrait(faceStyle.formFor(form),
        color.takeIf { it in FaceOptions.colors } ?: "mint", seed.coerceAtLeast(1), false, faceStyle)
    val shape = when (form) {
        "circle" -> "round"
        "petal" -> "flower"
        in hqForms -> form
        else -> if (main) "cloud" else hqForms[RandomSequence(hash.toInt()).index(13)]
    }
    val tint = aliases[color] ?: color.ifBlank { if (main) "lilac" else hqTones[(hash % 7u).toInt()] }
    return Portrait(shape, tint, seed.takeIf { it > 0 } ?: (hash % Int.MAX_VALUE.toUInt()).toInt().coerceAtLeast(1), accentDot ?: main)
}

internal fun ChatSnapshot.faceActivity(includeQuestions: Boolean = true): String {
    if (includeQuestions && questions.any { !it.expired() }) return "asking"
    if (!running) return ""
    val last = rows.lastOrNull() ?: return "thinking"
    if (last.role == "assistant" && last.partial) return "replying"
    if (last.role != "tool") return "thinking"
    return toolExpression(last.label) ?: "running"
}

internal data class EyePose(val x: Float, val y: Float, val angle: Float, val width: Float, val height: Float, val opacity: Float)
internal data class FacePose(val x: Float, val y: Float, val roll: Float, val sx: Float, val sy: Float, val lean: Float,
    val left: EyePose, val right: EyePose)

/** Sample the iPhone's authored curves at 30 Hz. Cache poses per routine, independent of screen size. */
internal class FaceMotion(private val source: JSONObject) {
    private fun JSONArray.table() = List(length()) { i ->
        val row = getJSONArray(i)
        DoubleArray(row.length()) { row.getDouble(it) }
    }
    private val easing = source.getJSONArray("easing").table()
    private val cache = mutableMapOf<Pair<String, Int>, List<FacePose>>()

    /** Keep the eyes expressive under Reduce Motion, with no head or body movement. */
    @Synchronized fun still(activity: String): FacePose? {
        val clip = source.optJSONArray(activity)?.optJSONObject(0) ?: return null
        val first = cache.getOrPut(activity to 0) { poses(clip) }.firstOrNull() ?: return null
        fun eye(initial: EyePose, x: Float) = when (activity) {
            "success" -> EyePose(x, -30f, 0f, 1f, .96f, 1f)
            "failure" -> EyePose(x, 29f, 0f, 1.06f, .55f, 1f)
            else -> initial
        }
        return FacePose(0f, 0f, 0f, 1f, 1f, 0f, eye(first.left, -67.5f), eye(first.right, 67.5f))
    }

    @Synchronized fun cycle(activity: String, seed: Int): List<FacePose> {
        val clips = source.optJSONArray(activity) ?: return emptyList()
        val indices = (0 until clips.length()).toMutableList()
        val random = RandomSequence(seed)
        for (i in indices.lastIndex downTo 1) {
            val j = random.index(i + 1)
            indices[i] = indices[j].also { indices[j] = indices[i] }
        }
        val selected = if (activity == "success" || activity == "failure") indices.take(1) else indices
        return selected.flatMap { i -> cache.getOrPut(activity to i) { poses(clips.getJSONObject(i)) } }
    }

    private fun cubic(t: Double, p: Double, q: Double): Double =
        3 * t * (1 - t) * ((1 - t) * p + t * q) + t * t * t

    private fun sample(keys: List<DoubleArray>, t: Double): DoubleArray {
        val i = keys.indexOfFirst { it[0] > t }
        if (i <= 0) return (if (i < 0) keys.last() else keys.first()).drop(2).toDoubleArray()
        val a = keys[i - 1]
        val b = keys[i]
        val curve = easing[b[1].toInt()]
        val fraction = (t - a[0]) / (b[0] - a[0])
        var lo = 0.0
        var hi = 1.0
        repeat(13) {
            val mid = (lo + hi) / 2
            if (cubic(mid, curve[0], curve[2]) < fraction) lo = mid else hi = mid
        }
        val k = cubic((lo + hi) / 2, curve[1], curve[3])
        return DoubleArray(a.size - 2) { j -> a[j + 2] + (b[j + 2] - a[j + 2]) * k }
    }

    private class Spring(hz: Double, val dt: Double, var value: Double) {
        val w = 2 * PI * hz
        val decay = exp(-w * dt)
        var velocity = 0.0
        var previous = value
        fun step(next: Double): Double {
            val target = (previous + next) / 2
            previous = next
            val distance = value - target
            val impulse = velocity + w * distance
            value = target + (distance + impulse * dt) * decay
            velocity = (velocity - w * impulse * dt) * decay
            return value
        }
    }

    private fun poses(clip: JSONObject): List<FacePose> {
        val length = clip.getDouble("length")
        val steps = ceil(length * 30).toInt()
        val dt = length / steps
        val body = clip.getJSONArray("body").table()
        val eyes = clip.getJSONArray("eyes").table()
        fun target(t: Double): DoubleArray {
            val b = sample(body, t)
            val e = sample(eyes, t)
            return b + doubleArrayOf(b[3] + 34 * e[0], b[4] + 26 * e[1], e[3], e[4], e[2])
        }
        var last = target(0.0)
        val a = listOf(4.4, 4.4, 2.8, 2.8, 2.8, 4.4, 6.2, 6.2, 5.2, 4.6).mapIndexed { i, hz -> Spring(hz, dt, last[i]) }
        val b = listOf(6.8, 6.8, 4.8, 4.8, 4.8, 6.8, 9.5, 9.5, 8.0, 7.2).mapIndexed { i, hz -> Spring(hz, dt, last[i]) }
        val rad = PI / 180
        return List(steps) { i ->
            val raw = target(i * dt)
            val u = ((i * dt - length + .25) / .25).coerceIn(0.0, 1.0)
            val settle = u * u * (3 - 2 * u)
            val p = DoubleArray(raw.size) { j ->
                if (j < a.size) b[j].step(a[j].step(raw[j])) * (1 - settle) + raw[j] * settle else raw[j]
            }
            val stretch = p[5] - .04 * tanh(abs(p[1] - last[1]) / dt)
            val lean = .12 * tanh(((last[2] - p[2]) + (last[3] - p[3]) * .5) * rad / (dt * 3))
            val sx = (1 + stretch) * (1 - .36 * sin(p[3] * rad).pow(2))
            val sy = (1 - stretch) * (1 - .36 * sin(p[4] * rad).pow(2))
            val yaw = p[6] * rad
            val pitch = p[7] * rad
            fun eye(side: Int): EyePose {
                val dx = side * 67.5
                val depth = 104 * cos(pitch)
                val near = 1 / (1 - (depth * cos(yaw) - dx * sin(yaw)) / 1595)
                val x = (dx * cos(yaw) + depth * sin(yaw)) * near - dx * .07
                val y = 104 * sin(pitch) * near
                val facing = cos(yaw) * cos(pitch) - side * .24 * sin(yaw)
                val shut = (if (side < 0) p[10] else (p[10] + last[10]) / 2).coerceIn(0.0, 1.0)
                val w = max(.22, abs(facing)) * (1 + .16 * shut)
                val h = max(.185, cos(pitch) * (1 + .16 * p[8] + side * .075 * p[9]) * (1 - .9 * shut))
                val angle = 5 * tanh((p[6] - last[6]) / 10) + 2 * p[9]
                return EyePose(x.toFloat(), (y + 30 * (1 - h) * shut).toFloat(), angle.toFloat(),
                    w.toFloat(), h.toFloat(), ((facing - .05) / .25).coerceIn(0.0, 1.0).toFloat())
            }
            FacePose((p[0] * 638).toFloat(), (p[1] * 638).toFloat(), p[2].toFloat(), sx.toFloat(),
                sy.toFloat(), lean.toFloat(), eye(-1), eye(1)).also { last = p }
        }
    }
}
