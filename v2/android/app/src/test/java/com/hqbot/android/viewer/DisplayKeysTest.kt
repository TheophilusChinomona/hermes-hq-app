package com.hqbot.android.viewer

import java.nio.ByteBuffer
import org.junit.Assert.*
import org.junit.Test

class DisplayKeysTest {
    private fun decode(keys: DisplayKeys?) = checkNotNull(keys).events().map { packet ->
        assertEquals(8, packet.size)
        val bytes = ByteBuffer.wrap(packet)
        assertEquals(4, bytes.get().toInt())
        val down = bytes.get().toInt()
        assertTrue(down == 1 || down == 0)
        assertEquals(0, bytes.short.toInt())
        val symbol = bytes.int
        if (down == 1) symbol else -symbol
    }

    @Test fun modifiersPressedInWireOrderAndReleasedInReverse() {
        val held = setOf(HoldKey.Meta, HoldKey.Shift, HoldKey.Alt, HoldKey.Ctrl)
        val press = listOf(0xffe1, 0xffe3, 0xffe9, 0xffeb, 0xff09)
        assertEquals(press + press.reversed().map { -it }, decode(DisplayKeys.named("Tab", held)))
    }

    @Test fun latinAndComposedUnicodeMapToCodePoints() {
        val down = listOf(0x61, 0xe9, 0x01005149, 0x0101f642)
        val text = DisplayKeys.typed("aé光🙂", emptySet())
        assertEquals(down.flatMap { listOf(it, -it) }, decode(text))
        assertEquals("Text · 4", text?.description)
    }

    @Test fun supportsFunctionKeysAndNamedNavigation() {
        assertEquals(0xffc9, decode(DisplayKeys.named("F12", emptySet())).first())
        assertEquals(0xff55, decode(DisplayKeys.named("Page Up", emptySet())).first())
        assertEquals(0xffff, decode(DisplayKeys.named("Delete", emptySet())).first())
        assertNull(DisplayKeys.named("Missing", emptySet()))
    }

    @Test fun onlyOneDeliberateKeyCanBeModified() {
        val held = setOf(HoldKey.Ctrl)
        assertNull(DisplayKeys.typed("ae", held))
        assertEquals(listOf(0xffe3, 0x61, -0x61, -0xffe3), decode(DisplayKeys.typed("a", held)))
        assertFalse(DisplayKeys.typed("x", held)!!.description.contains('x'))
    }

    @Test fun neverInsertsControlCharactersOrSilentlyTruncates() {
        for (value in listOf("", "\u0000", "abc\n", "\ta", "\r", "\u2028", "\u202Eabc", "\udc00", "\ud800", "b".repeat(257))) {
            assertNull(DisplayKeys.typed(value, emptySet()))
        }
        assertEquals(512, decode(DisplayKeys.typed("🙂".repeat(256), emptySet())).size)
    }
}
