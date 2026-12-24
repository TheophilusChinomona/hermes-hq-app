package com.hqbot.android.viewer

import java.nio.ByteBuffer

internal enum class HoldKey(val title: String, val symbol: Int) {
    Shift("Shift", 0xffe1), Ctrl("Ctrl", 0xffe3), Alt("Alt", 0xffe9), Meta("Meta", 0xffeb)
}

internal val screenKeys = linkedMapOf(
    "Esc" to 0xff1b, "Tab" to 0xff09, "Enter" to 0xff0d, "Backspace" to 0xff08, "Delete" to 0xffff,
    "Left" to 0xff51, "Up" to 0xff52, "Right" to 0xff53, "Down" to 0xff54,
    "Home" to 0xff50, "End" to 0xff57, "Page Up" to 0xff55, "Page Down" to 0xff56
).apply { for (i in 1..12) put("F$i", 0xffbd + i) }

/** A deliberate, foreground gesture. No stored or replayable input, even after a control request. */
internal class DisplayKeys private constructor(
    private val keys: List<Int>,
    val held: Set<HoldKey>,
    val description: String
) {
    fun events(): List<ByteArray> {
        val modifiers = HoldKey.entries.filter { it in held }
        fun event(key: Int, down: Boolean) = ByteBuffer.allocate(8)
            .put(4).put(if (down) 1.toByte() else 0.toByte()).putShort(0).putInt(key).array()
        return buildList {
            for (key in keys) {
                for (modifier in modifiers) add(event(modifier.symbol, true))
                add(event(key, true))
                add(event(key, false))
                for (modifier in modifiers.asReversed()) add(event(modifier.symbol, false))
            }
        }
    }

    companion object {
        private fun label(held: Set<HoldKey>, key: String) =
            (HoldKey.entries.filter { it in held }.map { it.title } + key).joinToString(" + ")
        fun named(name: String, held: Set<HoldKey>): DisplayKeys? {
            val key = screenKeys[name] ?: return null
            return DisplayKeys(listOf(key), held.toSet(), label(held, name))
        }

        // Only an explicit key can insert Enter or Tab. Pasting never runs a second line.
        fun typed(text: String, held: Set<HoldKey>): DisplayKeys? {
            if (text.length !in 1..512) return null
            val keys = ArrayList<Int>()
            var index = 0
            while (index < text.length) {
                val scalar = Character.codePointAt(text, index)
                if (Character.isISOControl(scalar) || scalar in 0xd800..0xdfff ||
                    scalar in 0x2028..0x202e || scalar in 0x2066..0x2069 || scalar == 0xfeff) return null
                keys.add(if (scalar <= 255) scalar else 0x01000000 + scalar)
                index += Character.charCount(scalar)
            }
            if (keys.size > 256 || held.isNotEmpty() && keys.size != 1) return null
            val detail = if (held.isEmpty()) "Text · " + keys.size else label(held, "character")
            return DisplayKeys(keys, held.toSet(), detail)
        }
    }
}
