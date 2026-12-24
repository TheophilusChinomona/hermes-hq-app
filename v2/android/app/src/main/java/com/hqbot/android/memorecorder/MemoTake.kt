package com.hqbot.android.memorecorder

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.log10
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin

internal const val MEMO_RATE = 16_000
internal const val MEMO_BYTES = 8 * 1024 * 1024
internal const val MEMO_MIME = "audio/wav"
private const val HEADER = 44
internal const val MEMO_FRAMES = (MEMO_BYTES - HEADER) / 2
internal const val DEMO_FRAMES = 12 * MEMO_RATE
internal const val METER_FRAMES = MEMO_RATE / 10

internal enum class MemoSpeed(val rate: Float, val label: String) {
    Normal(1f, "1×"), Faster(1.5f, "1.5×"), DoubleTime(2f, "2×"), Slower(.75f, "0.75×");

    fun next() = entries[(ordinal + 1) % entries.size]
}

internal fun memoClock(frames: Int, total: Boolean = false): String {
    val seconds = (frames.coerceIn(0, MEMO_FRAMES) + if (total) MEMO_RATE / 2 else 0) / MEMO_RATE
    return "${seconds / 60}:" + (seconds % 60).toString().padStart(2, '0')
}

/**
 * A take is confined to the dialog's main thread. Each block holds 100 ms of mono PCM.
 * Pausing releases the input but leaves the last block open. Preview reads those same
 * samples. Only an explicit handoff materializes a WAV, with no extra metadata.
 */
internal class MemoTake(private val demo: Boolean) {
    val limit = if (demo) DEMO_FRAMES else MEMO_FRAMES
    private val blocks = ArrayList<ShortArray>()
    private val levels = ArrayList<Float>()
    private var energy = 0.0
    var frames = 0
        private set

    fun append(input: ShortArray, count: Int) {
        check(!demo)
        require(count in 0..input.size)
        var offset = 0
        val end = minOf(count, limit - frames)
        while (offset < end) {
            val inside = frames % METER_FRAMES
            if (inside == 0) blocks.add(ShortArray(METER_FRAMES))
            val part = minOf(end - offset, METER_FRAMES - inside)
            input.copyInto(blocks.last(), inside, offset, offset + part)
            for (i in offset until offset + part) {
                val sample = input[i].toDouble() / 32_768
                energy += sample * sample
            }
            offset += part
            frames += part
            if (frames % METER_FRAMES == 0) {
                levels.add(level(METER_FRAMES))
                energy = 0.0
            }
        }
    }

    // The illustrative meter is independent of the all-zero audio in the demo WAV.
    fun advanceDemo(count: Int) {
        check(demo)
        require(count >= 0)
        frames += minOf(count, limit - frames)
        while (levels.size * METER_FRAMES < frames) {
            val t = levels.size / 10.0
            levels.add((0.42 + 0.3 * sin(t * 4.1) * sin(t * 0.9 + 1) + 0.12 * sin(t * 17))
                .coerceIn(0.04, 1.0).toFloat())
        }
    }

    private fun level(count: Int): Float {
        if (energy == 0.0) return 0f
        val power = 10 * log10(energy / count)
        return ((power + 50) / 50).coerceIn(0.0, 1.0).toFloat()
    }

    private fun readings(last: Int): List<Float> {
        val partial = !demo && frames % METER_FRAMES != 0
        val start = (levels.size - last + if (partial) 1 else 0).coerceAtLeast(0)
        val values = ArrayList(levels.subList(start, levels.size))
        if (partial) values.add(level(frames % METER_FRAMES))
        return values
    }

    fun live() = readings(112)
    fun peaks() = memoPeaks(readings(Int.MAX_VALUE))

    /** Offset and return value count frames, not bytes. Never exposes the stored arrays. */
    fun read(offset: Int, into: ShortArray): Int {
        check(!demo)
        require(offset in 0..frames)
        val count = minOf(frames - offset, into.size)
        var copied = 0
        while (copied < count) {
            val pos = offset + copied
            val inside = pos % METER_FRAMES
            val part = minOf(count - copied, METER_FRAMES - inside)
            blocks[pos / METER_FRAMES].copyInto(into, copied, inside, inside + part)
            copied += part
        }
        return count
    }

    fun wave(): ByteArray {
        check(frames in 1..limit)
        val bytes = frames * 2
        val result = ByteBuffer.allocate(HEADER + bytes).order(ByteOrder.LITTLE_ENDIAN)
        result.put("RIFF".toByteArray(Charsets.US_ASCII))
        result.putInt(36 + bytes)
        result.put("WAVEfmt ".toByteArray(Charsets.US_ASCII))
        result.putInt(16)
        result.putShort(1) // PCM
        result.putShort(1) // mono
        result.putInt(MEMO_RATE)
        result.putInt(2 * MEMO_RATE)
        result.putShort(2)
        result.putShort(16)
        result.put("data".toByteArray(Charsets.US_ASCII))
        result.putInt(bytes)
        val payload = result.asShortBuffer()
        blocks.forEach { block -> payload.put(block, 0, minOf(block.size, payload.remaining())) }
        return result.array()
    }

    fun clear() {
        blocks.forEach { it.fill(0) }
        blocks.clear()
        levels.clear()
        frames = 0
        energy = 0.0
    }
}

/** Mobile recorder's 48 peak bins and the review row's adaptive, at-most-40 bars. */
internal fun memoPeaks(levels: List<Float>): List<Float> = List(48) { index ->
    val start = index * levels.size / 48
    val end = maxOf(start + 1, (index + 1) * levels.size / 48)
    var peak = 0f
    for (i in start until minOf(levels.size, end)) peak = maxOf(peak, levels[i])
    (peak.coerceIn(0f, 1f) * 1_000).roundToInt() / 1_000f
}

internal fun memoBars(peaks: List<Float>, count: Int): List<Float> {
    val n = count.coerceIn(0, 40)
    if (n == 0 || peaks.isEmpty()) return List(n) { 0.18f }
    val sampled = List(n) { index ->
        val first = index * peaks.size / n
        val end = ((index + 1) * peaks.size + n - 1) / n
        peaks.subList(first, end).maxOrNull() ?: 0f
    }
    val high = sampled.maxOrNull() ?: 0f
    val quiet = 0.8f * sampled.sorted()[n / 10]
    val floor = if (high - quiet < 0.05f) 0f else quiet
    return sampled.map {
        val normalized = if (high > floor) (it - floor) / (high - floor) else 0f
        normalized.coerceIn(0f, 1f).pow(0.75f).coerceAtLeast(0.12f)
    }
}

internal fun memoLiveHeight(level: Float) = ((level - 0.18f) / 0.68f).coerceIn(0f, 1f).pow(0.8f)
