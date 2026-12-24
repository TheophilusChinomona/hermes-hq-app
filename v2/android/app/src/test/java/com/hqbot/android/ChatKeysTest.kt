package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class ChatKeysTest {
    @Test fun chordsWithModifiersRoundTripWithoutStealingEditingOrNavigation() {
        val custom = KeyChord('j', ctrl = true, shift = true)
        assertEquals("Ctrl + Shift + J", custom.label)
        assertEquals(custom, KeyChord.parse(custom.stored))
        assertEquals("Meta + É", KeyChord('é', meta = true).label)
        assertEquals(null, KeyChord.parse("0:k"))
        assertEquals(null, KeyChord.parse("131072:k"))
        assertEquals(null, KeyChord.parse("262144: "))
        assertEquals(null, KeyChord.parse("262144:AB"))
        assertEquals(null, KeyChord.parse("262144:\n"))
        assertEquals(null, KeyChord.parse("262145:d"))
        for (symbol in "acfvxnzlk") {
            assertNotNull(KeyChord(symbol, ctrl = true).conflict)
            assertNotNull(KeyChord(symbol, meta = true).conflict)
        }
        assertNotNull(KeyChord('z', ctrl = true, shift = true).conflict)
        assertNull(custom.conflict)
    }

    @Test fun missingDisabledAndCorruptedShortcutsDiffer() {
        val local = obj()
        assertEquals(KeyChord.default, local.dictationKey())
        assertNull(local.put(DICTATION_KEY, "").dictationKey())
        assertEquals(KeyChord.default, local.put(DICTATION_KEY, "bad").dictationKey())
        assertEquals(KeyChord.default, local.put(DICTATION_KEY, "262144:c").dictationKey())
        assertEquals(KeyChord('p', alt = true), local.put(DICTATION_KEY, "524288:p").dictationKey())
    }

    @Test fun onlySoundPreferenceUsesTheSharedNumericTypeAndShortcutsStayLocal() {
        val prefs = obj(REPLY_VARIANT to 14, "replySound" to false, DICTATION_KEY to "524288:p")
        assertEquals(14, prefs.completionSound())
        val codec = SharedDoc.SETTINGS
        assertFalse(codec.enabled(prefs))
        val local = codec.project(prefs)
        val update = requireNotNull(codec.reconcile(null, local, null, 30).update)
        val remote = update.child("data")
        assertEquals(14, remote.child("hqn.completionSoundVariant").child("v").getInt("n"))
        assertFalse(remote.child("hqn.completionSoundOn").child("v").getBoolean("b"))
        assertFalse(update.toString().contains("524288"))
        val receiver = obj(DICTATION_KEY to "")
        codec.adopt(receiver, codec.reconcile(null, obj(), update, 100).value)
        assertEquals(14, receiver.completionSound())
        assertNull(receiver.dictationKey())
        val export = restorePreferences(exportPreferences(prefs))
        assertEquals(14, export.completionSound())
        assertFalse(export.has(DICTATION_KEY))
    }

    @Test fun rejectUnknownSoundsAndMalformedImports() {
        assertEquals(14, cueNames.size)
        for (n in listOf<Any>(0, 15, "8", 1.3, true, "Music Box")) {
            val source = obj(REPLY_VARIANT to n)
            assertEquals(1, source.completionSound())
            assertEquals(0, SharedDoc.SETTINGS.project(source).length())
            assertTrue(runCatching { restorePreferences(exportPreferences(source)) }.isFailure)
        }
        assertEquals(1, validSound(1.0))
        assertEquals(14, validSound(14))
    }

    @Test fun searchOpensTheSameFieldsForEachEngine() {
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, obj())
            assertEquals(DICTATION_KEY, searchControls("dictation shortcut", pages, engine).single().key)
            assertEquals(REPLY_VARIANT, searchControls("completion sound", pages, engine).single().key)
        }
    }
}
