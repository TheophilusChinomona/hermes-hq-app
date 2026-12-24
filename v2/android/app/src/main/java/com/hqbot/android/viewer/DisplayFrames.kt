package com.hqbot.android.viewer

import java.io.Closeable
import java.nio.ByteBuffer
import java.util.zip.DataFormatException
import java.util.zip.Inflater

// HQ's binary display stream, docs/spec/3x-screen.md §2.3. No network, host or credential support.
internal class DisplayPixels(val width: Int, val height: Int) {
    init {
        if (width !in 1..8192 || height !in 1..8192 || width * height > 8_388_608) {
            throw ViewerProblem("This screen is too large to view. Try a smaller display resolution.")
        }
    }

    val argb = IntArray(width * height) { BLACK }

    fun checkRect(x: Int, y: Int, w: Int, h: Int) {
        if (w <= 0 || h <= 0 || x + w > width || y + h > height) invalidFrame()
    }

    fun copy(x: Int, y: Int, w: Int, h: Int, sx: Int, sy: Int) {
        checkRect(sx, sy, w, h)
        val rows = if (sy < y) h - 1 downTo 0 else 0 until h
        for (row in rows) {
            val src = (sy + row) * width + sx
            argb.copyInto(argb, (y + row) * width + x, src, src + w)
        }
    }

    fun request(incremental: Boolean): ByteArray = ByteBuffer.allocate(10)
        .put(3).put(if (incremental) 1.toByte() else 0.toByte()).putInt(0)
        .putShort(width.toShort()).putShort(height.toShort()).array()

    companion object {
        const val BLACK = -0x1000000
    }
}

internal fun interface JpegTile {
    fun paint(bytes: ByteArray, buffer: DisplayPixels, x: Int, y: Int, w: Int, h: Int)
}

internal class DisplayBatch {
    val replies = mutableListOf<ByteArray>()
    var nextRequest: ByteArray? = null
    var painted = false
    var resized = false
}

internal class DisplayFrames(private val jpeg: JpegTile) : Closeable {
    private enum class Phase { Version, Legacy, Types, Result, Init, Message, Rect, Raw, Skip }
    private var phase = Phase.Version
    private var minor = 8
    private var buffer = ByteArray(8192)
    private var head = 0
    private var tail = 0
    private val available get() = tail - head
    private val streams = arrayOfNulls<Inflater>(4)
    private var left = 0
    private var skip = 0
    private var rawX = 0
    private var rawY = 0
    private var rawWidth = 0
    private var rawRows = 0
    private var dirty = false
    private var resized = false
    private var closed = false
    var pixels: DisplayPixels? = null
        private set

    val awaitingBytes get() = phase != Phase.Message || available > 0

    // A WebSocket frame can end anywhere, even inside a length or pixel. Raw pixels drain by row.
    fun accept(bytes: ByteArray): DisplayBatch {
        if (closed || bytes.size > IMAGE_LIMIT || available + bytes.size > 12 * 1024 * 1024) invalidFrame()
        if (tail + bytes.size > buffer.size) {
            val required = available + bytes.size
            val dest = if (required > buffer.size) ByteArray(maxOf(required, minOf(buffer.size * 2, 12 * 1024 * 1024))) else buffer
            buffer.copyInto(dest, 0, head, tail)
            buffer = dest
            tail -= head
            head = 0
        }
        bytes.copyInto(buffer, tail)
        tail += bytes.size
        val batch = DisplayBatch()
        while (step(batch)) {
            if (head == tail) {
                head = 0
                tail = 0
                break
            }
        }
        return batch
    }

    private fun u8(i: Int) = buffer[head + i].toInt() and 255
    private fun u16(i: Int) = (u8(i) shl 8) or u8(i + 1)
    private fun int(i: Int) = (u16(i) shl 16) or u16(i + 2)

    private fun step(out: DisplayBatch): Boolean {
        when (phase) {
            Phase.Version -> {
                if (available < 12) return false
                val line = String(buffer, head, 12, Charsets.US_ASCII)
                if (!Regex("RFB 003\\.[0-9]{3}\n").matches(line)) invalidFrame()
                minor = when (line.substring(8, 11).toInt()) {
                    in 3..6 -> 3
                    7 -> 7
                    in 8..999 -> 8
                    else -> invalidFrame()
                }
                head += 12
                out.replies += "RFB 003.00$minor\n".toByteArray(Charsets.US_ASCII)
                phase = if (minor == 3) Phase.Legacy else Phase.Types
            }
            Phase.Legacy, Phase.Result -> {
                if (available < 4) return false
                val expected = if (phase == Phase.Legacy) 1 else 0
                if (int(0) != expected) incompatible()
                head += 4
                shared(out)
            }
            Phase.Types -> {
                if (available < 1) return false
                val count = u8(0)
                if (available < count + 1) return false
                // The authenticated HQ bridge provides its private display directly. Never answer a challenge.
                if ((1..count).none { u8(it) == 1 }) incompatible()
                head += 1 + count
                out.replies += byteArrayOf(1)
                if (minor == 8) phase = Phase.Result else shared(out)
            }
            Phase.Init -> {
                if (available < 24) return false
                val nameLength = int(20)
                if (nameLength !in 0..4096) invalidFrame()
                if (available < 24 + nameLength) return false
                val screen = DisplayPixels(u16(0), u16(2))
                pixels = screen
                head += 24 + nameLength
                out.replies += byteArrayOf(0, 0, 0, 0, 32, 24, 0, 1, 0, -1, 0, -1, 0, -1, 16, 8, 0, 0, 0, 0)
                val formats = intArrayOf(7, 1, 0, -25, -254, -224, -223, -308)
                val encodings = ByteBuffer.allocate(4 + 4 * formats.size).put(2).put(0).putShort(formats.size.toShort())
                formats.forEach { encodings.putInt(it) }
                out.replies += encodings.array()
                out.replies += screen.request(incremental = false)
                phase = Phase.Message
            }
            Phase.Message -> {
                if (available < 1) return false
                when (u8(0)) {
                    0 -> {
                        if (available < 4) return false
                        if (out.nextRequest != null) invalidFrame() // only one update outstanding
                        left = u16(2)
                        head += 4
                        if (left == 0) endUpdate(out) else phase = Phase.Rect
                    }
                    1 -> {
                        if (available < 6) return false
                        skip = u16(4) * 6
                        head += 6
                        if (skip > 0) phase = Phase.Skip
                    }
                    2 -> head++ // Bell
                    3 -> {
                        if (available < 8) return false
                        skip = int(4)
                        if (skip !in 0..16_777_216) invalidFrame()
                        head += 8
                        if (skip > 0) phase = Phase.Skip // Never import the remote clipboard.
                    }
                    else -> invalidFrame()
                }
            }
            Phase.Skip -> {
                if (available == 0) return false
                val count = minOf(skip, available)
                head += count
                skip -= count
                if (skip == 0) phase = Phase.Message
            }
            Phase.Rect -> return rect(out)
            Phase.Raw -> {
                val count = minOf(available / (rawWidth * 4), rawRows)
                if (count == 0) return false
                val frame = pixels!!
                repeat(count) {
                    var dst = rawY++ * frame.width + rawX
                    repeat(rawWidth) {
                        frame.argb[dst++] = rgb(u8(2), u8(1), u8(0))
                        head += 4
                    }
                }
                rawRows -= count
                if (rawRows == 0) finishedRect(out, true)
            }
        }
        return true
    }

    private fun incompatible(): Nothing = throw ViewerProblem("The gateway couldn’t authorize this screen.")

    private fun shared(out: DisplayBatch) {
        out.replies += byteArrayOf(1)
        phase = Phase.Init
    }

    private fun finishedRect(out: DisplayBatch, painted: Boolean) {
        dirty = dirty || painted
        left--
        if (left == 0) endUpdate(out) else phase = Phase.Rect
    }

    private fun endUpdate(out: DisplayBatch) {
        phase = Phase.Message
        out.nextRequest = pixels!!.request(!resized)
        out.painted = dirty
        out.resized = resized
        left = 0
        dirty = false
        resized = false
    }

    private fun rect(out: DisplayBatch): Boolean {
        if (available < 12) return false
        val frame = pixels!!
        val x = u16(0)
        val y = u16(2)
        val w = u16(4)
        val h = u16(6)
        val encoding = int(8)
        if (encoding == -224) {
            head += 12
            endUpdate(out)
            return true
        }
        if (encoding == -223 || encoding == -308) {
            if (encoding == -308 && available < 16) return false
            val length = if (encoding == -308) 16 + 16 * u8(12) else 12
            if (available < length) return false
            head += length
            if ((encoding != -308 || y == 0) && (frame.width != w || frame.height != h)) {
                pixels = DisplayPixels(w, h)
                resized = true
                dirty = false
            }
            finishedRect(out, false)
            return true
        }
        frame.checkRect(x, y, w, h)
        when (encoding) {
            0 -> {
                head += 12
                rawX = x
                rawY = y
                rawWidth = w
                rawRows = h
                phase = Phase.Raw
            }
            1 -> {
                if (available < 16) return false
                frame.copy(x, y, w, h, u16(12), u16(14))
                head += 16
                finishedRect(out, true)
            }
            7 -> {
                if (!tight(frame, x, y, w, h)) return false
                finishedRect(out, true)
            }
            else -> invalidFrame()
        }
        return true
    }

    private fun rgb(r: Int, g: Int, b: Int) = DisplayPixels.BLACK or (r shl 16) or (g shl 8) or b

    // The low reset bits only take effect once the complete rectangle has arrived.
    private fun resetStreams(control: Int) {
        for (i in streams.indices) if (control and (1 shl i) != 0) streams[i]?.reset()
    }

    private fun tight(frame: DisplayPixels, x: Int, y: Int, w: Int, h: Int): Boolean {
        if (available < 13) return false
        val control = u8(12)
        val kind = control ushr 4
        if (kind == 8) {
            if (available < 16) return false
            resetStreams(control)
            val color = rgb(u8(13), u8(14), u8(15))
            repeat(h) {
                val offset = (y + it) * frame.width + x
                frame.argb.fill(color, offset, offset + w)
            }
            head += 16
            return true
        }
        if (kind > 9) invalidFrame()
        var at = 13
        var filter = 0
        var colors = 0
        var paletteAt = 0
        var unpacked = w * h * 3
        if (kind and 4 != 0) {
            if (available <= at) return false
            filter = u8(at++)
            if (filter !in 0..2) invalidFrame()
            if (filter == 1) {
                if (available <= at) return false
                colors = u8(at++) + 1
                if (colors < 2) invalidFrame()
                paletteAt = at
                at += colors * 3
                unpacked = if (colors == 2) ((w + 7) / 8) * h else w * h
            }
        }

        val encoded = kind == 9 || unpacked >= 12
        var length = unpacked
        if (encoded) {
            if (available <= at) return false
            val first = u8(at++)
            length = first and 127
            if (first and 128 != 0) {
                if (available <= at) return false
                val second = u8(at++)
                length = length or ((second and 127) shl 7)
                if (second and 128 != 0) {
                    if (available <= at) return false
                    length = length or (u8(at++) shl 14)
                }
            }
        }
        if (length !in 1..IMAGE_LIMIT) invalidFrame()
        if (available < at + length) return false
        resetStreams(control)
        val start = head + at
        if (kind == 9) {
            jpeg.paint(buffer.copyOfRange(start, start + length), frame, x, y, w, h)
        } else {
            val data = if (encoded) inflate(kind and 3, start, length, unpacked)
                else buffer.copyOfRange(start, start + length)
            var index = 0
            for (row in 0 until h) {
                var dst = (y + row) * frame.width + x
                for (col in 0 until w) {
                    val pixel = when (filter) {
                        1 -> {
                            val choice = if (colors == 2) {
                                val byte = data[row * ((w + 7) / 8) + col / 8].toInt()
                                (byte ushr (7 - col % 8)) and 1
                            } else data[index++].toInt() and 255
                            if (choice >= colors) invalidFrame()
                            val source = paletteAt + choice * 3
                            rgb(u8(source), u8(source + 1), u8(source + 2))
                        }
                        else -> {
                            if (filter == 2) undoGradient(data, index, col, row, w)
                            val r = data[index++].toInt() and 255
                            val g = data[index++].toInt() and 255
                            val b = data[index++].toInt() and 255
                            rgb(r, g, b)
                        }
                    }
                    frame.argb[dst++] = pixel
                }
            }
        }
        head += at + length
        return true
    }

    private fun undoGradient(data: ByteArray, at: Int, col: Int, row: Int, width: Int) {
        for (i in at..at + 2) {
            val l = if (col > 0) data[i - 3].toInt() and 255 else 0
            val t = if (row > 0) data[i - width * 3].toInt() and 255 else 0
            val corner = if (col > 0 && row > 0) data[i - width * 3 - 3].toInt() and 255 else 0
            data[i] = (data[i].toInt() + (l + t - corner).coerceIn(0, 255)).toByte()
        }
    }

    private fun inflate(slot: Int, offset: Int, length: Int, expected: Int): ByteArray {
        val stream = streams[slot] ?: Inflater().also { streams[slot] = it }
        val data = ByteArray(expected)
        try {
            stream.setInput(buffer, offset, length)
            var written = 0
            while (written < expected) {
                val count = stream.inflate(data, written, expected - written)
                if (count == 0) invalidFrame()
                written += count
            }
            // Consume the sync marker. Reject surplus output before it can spill into a later tile.
            if (!stream.finished() && stream.inflate(ByteArray(1)) != 0) invalidFrame()
            if (stream.remaining != 0 || stream.needsDictionary()) invalidFrame()
        } catch (_: DataFormatException) {
            invalidFrame()
        }
        return data
    }

    override fun close() {
        closed = true
        streams.forEach { it?.end() }
        pixels = null
        buffer = ByteArray(0)
    }
}
