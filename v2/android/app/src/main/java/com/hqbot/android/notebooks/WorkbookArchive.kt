package com.hqbot.android.notebooks

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Locale
import java.util.zip.CRC32
import java.util.zip.Inflater

/**
 * A read-once view over ordinary single-disk ZIPs. Check both directories before reading
 * any content. Only requested XML parts are inflated, and nothing is extracted to disk.
 */
internal class WorkbookArchive(private val bytes: ByteArray, private val checkpoint: () -> Unit) {
    private data class Part(val start: Int, val packed: Int, val size: Int, val method: Int, val crc: Long)

    private val input = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    private val parts = mutableMapOf<String, Part>()

    private fun u16(offset: Int) = input.getShort(offset).toInt() and 0xffff
    private fun u32(offset: Int) = input.getInt(offset).toLong() and 0xffffffffL
    private fun offset(at: Int): Int {
        val value = u32(at)
        require(value <= bytes.size.toLong())
        return value.toInt()
    }

    init {
        withinLimit(bytes.size <= WORKBOOK_BYTE_LIMIT)
        require(bytes.size >= 22)
        val end = (bytes.size - 22 downTo maxOf(0, bytes.size - 65_557)).firstOrNull {
            u32(it) == 0x06054b50L && it + 22 + u16(it + 20) == bytes.size
        } ?: throw IllegalArgumentException()
        require(u16(end + 4) == 0 && u16(end + 6) == 0 && u16(end + 8) == u16(end + 10))
        val count = u16(end + 10)
        withinLimit(count in 1..512)
        val directory = offset(end + 16)
        require(directory + offset(end + 12) == end)
        val names = hashSetOf<String>()
        val records = mutableListOf<IntRange>()
        var at = directory
        var remaining = 20_000_000L
        repeat(count) {
            checkpoint()
            require(at + 46 <= end && u32(at) == 0x02014b50L && u16(at + 34) == 0)
            val flags = u16(at + 8)
            val method = u16(at + 10)
            // UTF-8, deflate options and ordinary 32-bit data descriptors only.
            require((flags and 0x080e) == flags && (method == 0 || method == 8))
            val crc = u32(at + 16)
            val packed = offset(at + 20)
            val size = u32(at + 24)
            remaining -= size
            withinLimit(size <= 8_000_000 && remaining >= 0)
            if (method == 0) require(packed.toLong() == size)
            val length = u16(at + 28)
            val next = at + 46 + length + u16(at + 30) + u16(at + 32)
            require(length in 1..512 && next <= end)
            val nameBytes = bytes.copyOfRange(at + 46, at + 46 + length)
            val name = decodeStrict(nameBytes)
            require(name.toByteArray().contentEquals(nameBytes) && validPartName(name))
            require(names.add(name.lowercase(Locale.ROOT)))
            val local = offset(at + 42)
            require(local + 30 + length <= directory && u32(local) == 0x04034b50L)
            require(u16(local + 6) == flags && u16(local + 8) == method && u16(local + 26) == length)
            require(nameBytes.contentEquals(bytes.copyOfRange(local + 30, local + 30 + length)))
            val start = local + 30 + length + u16(local + 28)
            var finish = start + packed
            require(finish <= directory)
            if ((flags and 8) == 0) {
                require(u32(local + 14) == crc && u32(local + 18) == packed.toLong() && u32(local + 22) == size)
            } else {
                require(finish + 12 <= directory)
                if (u32(finish) == 0x08074b50L) finish += 4
                require(finish + 12 <= directory && u32(finish) == crc &&
                    u32(finish + 4) == packed.toLong() && u32(finish + 8) == size)
                finish += 12
            }
            records += local until finish
            if (name.endsWith('/')) require(size == 0L)
            else parts[name] = Part(start, packed, size.toInt(), method, crc)
            at = next
        }
        require(at == end)
        var previousEnd = 0
        for (record in records.sortedBy { it.first }) {
            require(record.first >= previousEnd)
            previousEnd = record.last + 1
        }
    }

    private fun validPartName(name: String): Boolean {
        if (name.isEmpty() || name.any { it.isISOControl() || it in "\\:%?#" }) return false
        val pieces = name.removeSuffix("/").split('/')
        if (pieces.size > 16 || pieces.any { it.isBlank() || it == "." || it == ".." || it != it.trim() }) return false
        val lower = name.lowercase(Locale.ROOT)
        return !lower.endsWith("vbaproject.bin") && !lower.startsWith("xl/macrosheets/")
    }

    fun xml(name: String): String? {
        val part = parts.remove(name) ?: return null
        checkpoint()
        val raw = if (part.method == 0) bytes.copyOfRange(part.start, part.start + part.size)
            else inflate(part)
        require(CRC32().apply { update(raw, 0, part.size) }.value == part.crc)
        return Charsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(raw, 0, part.size)).toString().removePrefix("\uFEFF")
    }

    private fun inflate(part: Part): ByteArray {
        val stream = Inflater(true)
        try {
            // One output sentinel detects a forged short size, including an empty part.
            val output = ByteArray(part.size + 1)
            stream.setInput(bytes, part.start, part.packed)
            var used = 0
            while (!stream.finished()) {
                checkpoint()
                val read = stream.inflate(output, used, minOf(32_768, output.size - used))
                require(read > 0 || stream.finished())
                used += read
                require(used <= part.size)
            }
            require(used == part.size && stream.bytesRead == part.packed.toLong())
            return output
        } finally {
            stream.end()
        }
    }
}
