package com.hqbot.android.livetiles

import java.math.BigDecimal
import java.util.Locale

// Android's JSONObject accepts comments, duplicate keys and non-JSON numbers. A
// version index can be written back, so reject ambiguous grammar and retain extra
// fields and the exact spelling of numbers supplied by other clients.
internal typealias JsonFields = Map<String, Any?>
private class DecimalToken(val raw: String)

private class FileJson(private val source: String) {
    private var offset = 0
    private var count = 0
    private fun peek() = source.getOrNull(offset) ?: '\u0000'
    private fun space() { while (peek() in " \t\r\n") offset++ }
    private fun take(c: Char): Boolean {
        if (peek() != c) return false
        offset++
        return true
    }

    private fun string(): String {
        verify(take('"'))
        val result = StringBuilder()
        while (!take('"')) {
            verify(peek() >= ' ')
            if (!take('\\')) {
                result.append(source[offset++])
                continue
            }
            verify(offset < source.length)
            result.append(when (val c = source[offset++]) {
                '"', '\\', '/' -> c
                't' -> '\t'
                'r' -> '\r'
                'n' -> '\n'
                'b' -> '\b'
                'f' -> '\u000c'
                'u' -> {
                    var value = 0
                    repeat(4) {
                        val ch = peek()
                        verify(ch in "0123456789abcdefABCDEF")
                        value = value * 16 + ch.digitToInt(16)
                        offset++
                    }
                    value.toChar()
                }
                else -> throw TileProblem(INVALID)
            })
        }
        val text = result.toString()
        verify(!unpaired.containsMatchIn(text))
        return text
    }

    private fun digits() {
        val start = offset
        while (peek() in '0'..'9') offset++
        verify(offset > start)
    }

    private fun number(): DecimalToken {
        val start = offset
        take('-')
        if (!take('0')) digits()
        if (take('.')) digits()
        if (take('e') || take('E')) {
            if (!take('-')) take('+')
            digits()
        }
        verify(offset - start <= 128)
        val token = source.substring(start, offset)
        verify(token.toDoubleOrNull()?.isFinite() == true)
        return DecimalToken(token)
    }

    private fun value(depth: Int): Any? {
        verify(depth <= 24 && ++count <= 32_000)
        space()
        return when (peek()) {
            '"' -> string()
            '{' -> {
                offset++
                space()
                val fields = linkedMapOf<String, Any?>()
                if (!take('}')) {
                    do {
                        space()
                        val key = string()
                        space()
                        verify(!fields.containsKey(key) && take(':'))
                        fields[key] = value(depth + 1)
                        space()
                    } while (take(','))
                    verify(take('}'))
                }
                fields
            }
            '[' -> {
                offset++
                space()
                val entries = mutableListOf<Any?>()
                if (!take(']')) {
                    do {
                        entries.add(value(depth + 1))
                        space()
                    } while (take(','))
                    verify(take(']'))
                }
                entries
            }
            't', 'f', 'n' -> {
                val word = when (peek()) { 't' -> "true"; 'f' -> "false"; else -> "null" }
                verify(source.startsWith(word, offset))
                offset += word.length
                when (word) { "true" -> true; "false" -> false; else -> null }
            }
            else -> number()
        }
    }

    fun parse(): JsonFields {
        val fields = value(0).fields()
        space()
        verify(offset == source.length)
        return fields
    }

    companion object { private val unpaired = Regex("""\p{Cs}""") }
}

internal fun fileJson(source: String): JsonFields = FileJson(source).parse()

@Suppress("UNCHECKED_CAST")
internal fun Any?.fields(): JsonFields = this as? JsonFields ?: throw TileProblem(INVALID)
internal fun Any?.numeric(): Double = (this as? DecimalToken)?.raw?.toDouble() ?: throw TileProblem(INVALID)
internal fun Any?.scalarText(): String? = when (this) {
    is String -> this
    is DecimalToken -> raw
    else -> null
}

private fun Any?.numberField(): Int {
    val raw = (this as? DecimalToken)?.raw ?: throw TileProblem(INVALID)
    val n = raw.toDouble()
    verify(n >= 0.0 && n < VERSION_LIMIT && n.toInt().toDouble() == n)
    // Do not round a fractional version to an integer through a Double conversion.
    verify(raw.toBigDecimalOrNull()?.compareTo(BigDecimal.valueOf(n.toLong())) == 0)
    return n.toInt()
}

// Match JSON.stringify for UTF-8 strings, including unescaped slashes.
internal fun versionJson(value: Any?): String = when (value) {
    is String -> buildString(value.length + 2) {
        append('"')
        for (c in value) when (c) {
            '"' -> append("\\\"")
            '\\' -> append("\\\\")
            '\b' -> append("\\b")
            '\u000c' -> append("\\f")
            '\n' -> append("\\n")
            '\r' -> append("\\r")
            '\t' -> append("\\t")
            else -> if (c < ' ') append("\\u" + c.code.toString(16).padStart(4, '0')) else append(c)
        }
        append('"')
    }
    is List<*> -> value.joinToString(",", "[", "]") { versionJson(it) }
    is Map<*, *> -> value.entries.joinToString(",", "{", "}") { versionJson(it.key) + ":" + versionJson(it.value) }
    is DecimalToken -> value.raw
    is Double -> jsNumber(value)
    is Int, is Boolean, null -> value.toString()
    else -> throw TileProblem(INVALID)
}

internal fun jsNumber(value: Double): String {
    verify(value.isFinite())
    if (value == 0.0) return "0"
    val n = BigDecimal.valueOf(value).stripTrailingZeros()
    return if (kotlin.math.abs(value) in 1e-6..1e20) n.toPlainString() else n.toString().lowercase(Locale.ROOT)
}

internal data class SavedDesign(
    val number: Int,
    val at: Double,
    val kind: String,
    val what: String?,
    val design: String,
    internal val raw: JsonFields
) {
    val description: String get() = when (kind) {
        "first" -> "When versions began"
        "outside" -> "Changed outside Tiles"
        else -> displayWords(what.orEmpty(), 600, if (kind == "made") "Original design" else "Changed in Tiles")
    }

    override fun toString() = "Version $number"
}

internal class VersionIndex private constructor(
    val current: Int,
    val rows: List<SavedDesign>,
    private val root: JsonFields
) {
    val shown get() = rows.firstOrNull { it.number == current }

    fun nextNumber(taken: Set<String>): Int {
        val first = (rows.maxOfOrNull { it.number } ?: 0) + 1
        for (number in first..minOf(first + 100, VERSION_LIMIT - 1)) {
            if ("v$number.html" !in taken) return number
        }
        throw TileProblem("HQ couldn’t find a free version number. Check the versions folder.")
    }

    fun updated(backup: Int?, design: String, nowSeconds: Double, restore: Int?): String {
        verify(restore == null || rows.any { it.number == restore })
        val next = rows.sortedBy { it.number }.map { it.raw }.toMutableList()
        if (backup != null) {
            verify(backup > (rows.maxOfOrNull { it.number } ?: 0) && backup < VERSION_LIMIT)
            next += linkedMapOf(
                "number" to backup, "at" to nowSeconds, "kind" to if (rows.isEmpty()) "first" else "outside",
                "file" to "v$backup.html", "design" to design
            )
            if (next.size > 60) {
                val oldest = next.indices.first { it > 0 && next[it]["number"].numberField() != restore }
                next.removeAt(oldest)
            }
        }
        val selected = restore ?: backup ?: throw TileProblem(STALE)
        val encoded = versionJson(root + mapOf("current" to selected, "versions" to next))
        verify(encoded.toByteArray().size < INDEX_LIMIT)
        verify(parse(encoded).current == selected)
        return encoded
    }

    companion object {
        private val hash = Regex("[a-f0-9]{20}")

        fun parse(raw: String?): VersionIndex {
            if (raw == null) return VersionIndex(0, emptyList(), emptyMap())
            verify(raw.toByteArray().size in 1 until INDEX_LIMIT)
            val index = fileJson(raw)
            val current = index["current"].numberField()
            val records = index["versions"] as? List<*> ?: throw TileProblem(INVALID)
            verify(records.size <= 60)
            val seen = mutableSetOf<Int>()
            val rows = records.map {
                val row = it.fields()
                val number = row["number"].numberField()
                val design = row["design"] as? String ?: throw TileProblem(INVALID)
                val kind = row["kind"] as? String ?: throw TileProblem(INVALID)
                verify(number > 0 && seen.add(number) && row["file"] == "v$number.html" &&
                    hash.matches(design) && (row["what"] == null || row["what"] is String))
                SavedDesign(number, row["at"].numeric(), kind, row["what"] as? String, design, row)
            }
            verify(if (rows.isEmpty()) current == 0 else current in seen)
            return VersionIndex(current, rows, index)
        }
    }
}
