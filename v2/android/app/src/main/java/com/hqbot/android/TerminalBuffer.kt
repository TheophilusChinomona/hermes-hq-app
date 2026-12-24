package com.hqbot.android

import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.nio.charset.CodingErrorAction

/** Small, bounded VT text surface. Network frames can end in the middle of a code point or escape.
 * OSC, DCS and device interrogation never reach the clipboard, intents or a response channel. */
internal class TerminalBuffer(cols: Int, rows: Int) {
    var cols = cols.coerceIn(12, 240)
        private set
    var rows = rows.coerceIn(4, 120)
        private set
    var offset = 0L
        private set
    private val lines = mutableListOf(StringBuilder())
    private var top = 0
    private var x = 0
    private var y = 0
    private var savedX = 0
    private var savedY = 0
    private var mode = 0
    private var wrap = true
    private val sequence = StringBuilder()
    private val decoder = Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPLACE)
        .onUnmappableCharacter(CodingErrorAction.REPLACE)
    private var tail = byteArrayOf()
    private var alternate: List<String>? = null

    fun resize(columns: Int, height: Int) {
        cols = columns.coerceIn(12, 240)
        rows = height.coerceIn(4, 120)
        x = x.coerceAtMost(cols - 1)
        if (y >= rows) { top += y - rows + 1; y = rows - 1 }
    }
    fun resume(start: Long, resumed: Boolean) {
        require(start >= 0)
        if (!resumed || start != offset) reset()
        offset = start
    }
    fun reset() {
        lines.clear()
        lines.add(StringBuilder())
        x = 0; y = 0; top = 0; savedX = 0; savedY = 0
        tail = byteArrayOf(); decoder.reset(); offset = 0
        mode = 0; wrap = true; sequence.clear(); alternate = null
    }
    fun receive(bytes: ByteArray) {
        require(bytes.size <= 4 * 1024 * 1024)
        val input = ByteBuffer.wrap(tail + bytes)
        val output = CharBuffer.allocate(4096)
        do {
            val result = decoder.decode(input, output, false)
            output.flip()
            while (output.hasRemaining()) character(output.get())
            output.clear()
        } while (result.isOverflow)
        tail = ByteArray(input.remaining()).also { input.get(it) }
        offset += bytes.size
    }
    private fun row(index: Int = y): StringBuilder {
        while (lines.size <= top + index) lines.add(StringBuilder())
        return lines[top + index]
    }
    private fun down() {
        y++
        if (y == rows) {
            top++
            y--
            if (top > 1500) { lines.subList(0, 300).clear(); top -= 300 }
        }
        row()
    }
    private fun character(c: Char) {
        when (mode) {
            1 -> {
                mode = 0
                when (c) {
                    '[' -> { mode = 2; sequence.clear() }
                    ']', 'P', '^', '_' -> mode = 3
                    '(', ')', '*', '+', '#' -> mode = 5
                    '7' -> { savedX = x; savedY = y }
                    '8' -> { x = minOf(savedX, cols - 1); y = minOf(savedY, rows - 1) }
                    'D' -> down()
                    'M' -> y = maxOf(y - 1, 0)
                    'E' -> { x = 0; down() }
                    'c' -> { row(); lines.subList(top, lines.size).clear(); x = 0; y = 0 }
                }
            }
            2 -> {
                if (c in '@'..'~') { dispatch(c); mode = 0 }
                else if (sequence.length < 128) sequence.append(c)
            }
            3 -> if (c == '\u0007') mode = 0 else if (c == '\u001b') mode = 4
            4 -> mode = if (c == '\\') 0 else 3
            5 -> mode = 0
            else -> when (c) {
                '\u001b' -> mode = 1
                '\r' -> x = 0
                '\n', '\u000b', '\u000c' -> down()
                '\b' -> x = maxOf(0, x - 1)
                '\t' -> x = minOf(cols - 1, (x / 8 + 1) * 8)
                else -> if (!c.isISOControl()) {
                    if (x >= cols) {
                        if (wrap) { down(); x = 0 } else x = cols - 1
                    }
                    val line = row()
                    while (line.length <= x) line.append(' ')
                    line[x++] = c
                }
            }
        }
    }
    private fun dispatch(c: Char) {
        val raw = sequence.toString()
        val fields = raw.trimStart('?').split(';').map { (it.toIntOrNull() ?: 0).coerceIn(0, 1000) }
        val amount = fields.first().coerceAtLeast(1)
        val current = row()
        when (c) {
            'A' -> y = (y - amount).coerceAtLeast(0)
            'B', 'e' -> y = (y + amount).coerceAtMost(rows - 1)
            'C', 'a' -> x = (x + amount).coerceAtMost(cols - 1)
            'D' -> x = (x - amount).coerceAtLeast(0)
            'E' -> { x = 0; y = (y + amount).coerceAtMost(rows - 1) }
            'F' -> { x = 0; y = (y - amount).coerceAtLeast(0) }
            'G', '\u0060' -> x = (amount - 1).coerceAtMost(cols - 1)
            'H', 'f' -> {
                x = ((fields.getOrNull(1) ?: 1) - 1).coerceIn(0, cols - 1)
                y = (amount - 1).coerceAtMost(rows - 1)
            }
            'd' -> y = (amount - 1).coerceAtMost(rows - 1)
            'J' -> when (fields.first()) {
                0 -> { current.setLength(minOf(x, current.length)); lines.subList(top + y + 1, lines.size).clear() }
                1 -> { repeat(y) { row(it).clear() }; repeat(minOf(current.length, x + 1)) { current[it] = ' ' } }
                2 -> lines.subList(top, lines.size).clear()
                3 -> { lines.subList(0, top).clear(); top = 0 }
            }
            'K' -> when (fields.first()) {
                0 -> current.setLength(minOf(x, current.length))
                1 -> repeat(minOf(current.length, x + 1)) { current[it] = ' ' }
                2 -> current.clear()
            }
            'X' -> for (i in x until minOf(current.length, x + amount)) current[i] = ' '
            'P' -> if (x < current.length) current.delete(x, minOf(current.length, x + amount))
            '@' -> if (x < current.length) {
                current.insert(x, " ".repeat(minOf(amount, cols)))
                current.setLength(minOf(current.length, cols))
            }
            's' -> { savedX = x; savedY = y }
            'u' -> { x = minOf(savedX, cols - 1); y = minOf(savedY, rows - 1) }
            'h', 'l' -> when (raw) {
                "?7" -> wrap = c == 'h'
                "?1049", "?47" -> {
                    if (c == 'h' && alternate == null) {
                        alternate = lines.map { it.toString() }
                        savedX = x; savedY = y; x = 0; y = 0; top = 0; lines.clear()
                    } else if (c == 'l') alternate?.let { saved ->
                        lines.clear()
                        saved.forEach { lines.add(StringBuilder(it)) }
                        top = (lines.size - rows).coerceAtLeast(0)
                        x = minOf(savedX, cols - 1); y = minOf(savedY, rows - 1)
                        alternate = null
                    }
                }
            }
        }
    }

    fun visible(cursor: Boolean = true): String {
        row()
        return lines.mapIndexed { i, line ->
            if (!cursor || i != top + y) line.toString().trimEnd()
            else line.toString().padEnd(x, ' ').let { it.take(x) + "▏" + it.drop(x) }
        }.joinToString("\n")
    }
}
