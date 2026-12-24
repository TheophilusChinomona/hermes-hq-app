package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class TerminalTest {
    @Test fun utf8AcrossFramesAndEscapes() {
        val screen = TerminalBuffer(64, 24)
        val body = "\u001b[32mRésumé ✨\u001b[0m\r\nReady".toByteArray()
        body.forEach { screen.receive(byteArrayOf(it)) }
        assertEquals("Résumé ✨\nReady", screen.visible(false))
        assertEquals(body.size.toLong(), screen.offset)
        screen.receive("\rNext\u001b[K".toByteArray())
        assertEquals("Résumé ✨\nNext", screen.visible(false))
    }
    @Test fun offsetsResetMissingHistoryAndNeverDisplayPrivateOsc() {
        val buffer = TerminalBuffer(48, 20)
        buffer.receive("ok".toByteArray())
        buffer.resume(2, true)
        buffer.receive("\u001b]52;c;ignore\u0007.".toByteArray())
        assertEquals("ok.", buffer.visible(false))
        buffer.resume(500, true)
        assertEquals("", buffer.visible(false))
        assertEquals(500, buffer.offset)
        buffer.receive("a\u001b[?1049hnew\u001b[?1049l".toByteArray())
        assertEquals("a", buffer.visible(false))
        buffer.resume(0, false)
        assertEquals("", buffer.visible(false))
    }
    @Test fun oneRandomShellIdPerTab() {
        val first = terminalId()
        assertNotEquals(first, terminalId())
        assertEquals("151", terminalQuery(first, 48, 32, 151)["since"])
        assertThrows(IllegalArgumentException::class.java) { terminalQuery("new", 48, 32, 0) }
    }
}
