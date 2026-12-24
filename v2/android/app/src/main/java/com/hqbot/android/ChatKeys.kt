package com.hqbot.android

import android.view.KeyEvent as AndroidKey
import org.json.JSONObject
import java.util.Locale

/** The iOS modifier mask also keeps the key choice independent of Bluetooth keyboard layout. */
internal data class KeyChord(
    val input: Char,
    val ctrl: Boolean = false, val alt: Boolean = false,
    val shift: Boolean = false, val meta: Boolean = false
) {
    val valid get() = (ctrl || meta || alt) && !input.isWhitespace() && !input.isISOControl() &&
        !input.isSurrogate() && input.category !in setOf(CharCategory.FORMAT, CharCategory.UNASSIGNED, CharCategory.NON_SPACING_MARK)
    val label get() = listOfNotNull("Ctrl".takeIf { ctrl }, "Alt".takeIf { alt }, "Shift".takeIf { shift },
        "Meta".takeIf { meta }, input.toString().uppercase(Locale.ROOT)).joinToString(" + ")

    val stored get() = ((if (shift) SHIFT else 0) or (if (ctrl) CONTROL else 0) or
        (if (alt) OPTION else 0) or (if (meta) COMMAND else 0)).toString() + ":" + input

    val conflict: String? get() = when {
        !valid -> "Use Ctrl, Alt or Meta with a letter, number or symbol."
        (ctrl || meta) && !alt && !shift && input in "acvxyz" -> "Reserved for text editing."
        (ctrl || meta) && shift && !alt && input in "vz" -> "Reserved for text editing."
        (ctrl || meta) && !alt && input in "fg" -> "Reserved for searching chat."
        (ctrl || meta) && !alt && !shift && input in "knwlr/[,123456789" -> "Reserved for navigation."
        (ctrl || meta) && !alt && shift && input in "kn/" -> "Reserved for navigation."
        (ctrl || meta) && alt && input in "ne" -> "Reserved for chat actions."
        else -> null
    }

    companion object {
        private const val SHIFT = 1 shl 17
        private const val CONTROL = 1 shl 18
        private const val OPTION = 1 shl 19
        private const val COMMAND = 1 shl 20
        private const val ALL = SHIFT or CONTROL or OPTION or COMMAND
        val default = KeyChord('d', ctrl = true, shift = true)

        fun parse(raw: String): KeyChord? {
            val flags = raw.substringBefore(':').toIntOrNull() ?: return null
            val key = raw.substringAfter(':', "").singleOrNull()?.lowercaseChar() ?: return null
            if (flags and ALL != flags) return null
            return KeyChord(key, flags and CONTROL != 0, flags and OPTION != 0, flags and SHIFT != 0,
                flags and COMMAND != 0).takeIf { it.valid }
        }

        fun from(event: AndroidKey): KeyChord? {
            if (AndroidKey.isModifierKey(event.keyCode)) return null
            val letter = event.getUnicodeChar(0)
            if (letter !in 1..65535) return null
            return KeyChord(letter.toChar().lowercaseChar(), event.isCtrlPressed, event.isAltPressed,
                event.isShiftPressed, event.isMetaPressed)
        }
    }
}

internal const val DICTATION_KEY = "dictationShortcut"
internal fun JSONObject.dictationKey(): KeyChord? {
    val raw = opt(DICTATION_KEY) as? String ?: return KeyChord.default
    if (raw.isEmpty()) return null
    return KeyChord.parse(raw)?.takeIf { it.conflict == null } ?: KeyChord.default
}

internal fun JSONObject.dictationInput(event: AndroidKey): Boolean =
    event.action == AndroidKey.ACTION_DOWN && event.repeatCount == 0 &&
        (event.isCtrlPressed || event.isAltPressed || event.isMetaPressed) &&
        dictationKey()?.let { it == KeyChord.from(event) } == true
