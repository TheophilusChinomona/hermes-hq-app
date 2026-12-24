package com.hqbot.android.profilebackup

import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.math.BigDecimal

internal const val MAX_FILE_BYTES = 2 * 1024 * 1024
internal const val MAX_DEPTH = 48
internal const val MAX_NODES = 72_000

internal fun validKey(key: String): Boolean =
    key.length in 1..512 && key.none { it.code < 32 } &&
        key != "constructor" && key != "prototype" && key != "__proto__"

internal fun readBounded(input: InputStream, checkActive: () -> Unit = {}): ByteArray {
    val bytes = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        checkActive()
        val count = input.read(buffer, 0, minOf(buffer.size, MAX_FILE_BYTES + 1 - bytes.size()))
        if (count < 0) return bytes.toByteArray()
        if (count == 0) fail(Problem.DocumentRead)
        if (bytes.size() + count > MAX_FILE_BYTES) fail(Problem.TooLarge)
        bytes.write(buffer, 0, count)
    }
}

internal fun encodeSettings(values: Map<Setting, PortableValue>): ByteArray {
    val bytes = (settingsObject(values).toString(2) + "\n").toByteArray(Charsets.UTF_8)
    if (bytes.size > MAX_FILE_BYTES) fail(Problem.TooLarge)
    return bytes
}

internal fun decodeSettings(bytes: ByteArray): PortableSettings {
    if (bytes.size > MAX_FILE_BYTES) fail(Problem.TooLarge)
    try {
        val text = bytes.decodeToString(throwOnInvalidSequence = true).removePrefix("\uFEFF")
        val record = StrictDocument(text).read()
        // iOS and Electron both export an unwrapped config object. Do not guess the
        // meaning of an envelope, even one with plausible settings at its root.
        if (listOf("format", "version", "schema", "preferences", "config", "workspacePins", "nativePins")
                .any { record.has(it) }) fail(Problem.WrongFormat)
        return projectSettings(record, fromFile = true)
    } catch (failure: BackupFailure) {
        throw failure
    } catch (_: Exception) {
        fail(Problem.InvalidFile)
    }
}

// Android's JSONTokener deliberately accepts comments, unquoted names, duplicate
// keys and missing array elements. A settings file must have exactly one meaning on
// both Android and the JVM, with limits enforced *before* recursion or allocation.
private class StrictDocument(private val text: String) {
    private var cursor = 0
    private var nodes = 0

    fun read(): JSONObject {
        val root = value(0) as? JSONObject ?: invalid()
        space()
        if (root.length() == 0 || cursor != text.length) invalid()
        return root
    }

    private fun invalid(): Nothing = fail(Problem.InvalidFile)

    private fun space() {
        while (cursor < text.length && text[cursor] in " \n\r\t") cursor++
    }

    private fun eat(c: Char): Boolean {
        if (text.getOrNull(cursor) != c) return false
        cursor++
        return true
    }

    private fun value(depth: Int): Any {
        if (++nodes > MAX_NODES || depth > MAX_DEPTH) invalid()
        space()
        return when (text.getOrNull(cursor)) {
            '{' -> {
                cursor++
                val result = JSONObject()
                space()
                if (!eat('}')) {
                    do {
                        space()
                        val key = string()
                        if (!validKey(key) || result.has(key)) invalid()
                        space()
                        if (!eat(':')) invalid()
                        result.put(key, value(depth + 1))
                        space()
                    } while (eat(','))
                    if (!eat('}')) invalid()
                }
                result
            }
            '[' -> {
                cursor++
                val array = JSONArray()
                space()
                if (!eat(']')) {
                    do {
                        array.put(value(depth + 1))
                        space()
                    } while (eat(','))
                    if (!eat(']')) invalid()
                }
                array
            }
            '"' -> string()
            'n' -> literal("null", JSONObject.NULL)
            't' -> literal("true", true)
            'f' -> literal("false", false)
            else -> number()
        }
    }

    private fun literal(token: String, value: Any): Any {
        if (!text.startsWith(token, cursor)) invalid()
        cursor += token.length
        return value
    }

    private fun digits() {
        val start = cursor
        while (cursor < text.length && text[cursor] in '0'..'9') cursor++
        if (cursor == start) invalid()
    }

    private fun number(): BigDecimal {
        val start = cursor
        eat('-')
        if (!eat('0')) digits()
        if (eat('.')) digits()
        if (eat('e') || eat('E')) {
            if (!eat('+')) eat('-')
            digits()
        }
        if (cursor - start > 96) invalid()
        val n = text.substring(start, cursor).toBigDecimalOrNull() ?: invalid()
        if (n.scale() !in -320..320 || !n.toDouble().isFinite()) invalid()
        return n
    }

    private fun string(): String {
        if (!eat('"')) invalid()
        val result = StringBuilder()
        var high = false
        while (cursor < text.length) {
            val c = text[cursor++]
            if (c == '"') {
                if (high) invalid()
                return result.toString()
            }
            if (c.code < 32) invalid()
            val decoded = if (c == '\\') escaped() else c
            if (high != decoded.isLowSurrogate()) invalid()
            high = decoded.isHighSurrogate()
            result.append(decoded)
        }
        invalid()
    }

    private fun escaped(): Char {
        if (cursor == text.length) invalid()
        return when (val c = text[cursor++]) {
            '"', '/', '\\' -> c
            'b' -> '\b'
            'f' -> '\u000c'
            'n' -> '\n'
            'r' -> '\r'
            't' -> '\t'
            'u' -> {
                var code = 0
                repeat(4) {
                    val digit = text.getOrNull(cursor++) ?: invalid()
                    if (digit !in "0123456789abcdefABCDEF") invalid()
                    code = code * 16 + digit.digitToInt(16)
                }
                code.toChar()
            }
            else -> invalid()
        }
    }
}
