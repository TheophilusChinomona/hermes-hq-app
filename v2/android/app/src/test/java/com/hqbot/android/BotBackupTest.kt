package com.hqbot.android

import org.junit.Assert.*
import org.junit.Test

class BotBackupTest {
    @Test fun profileCopiesAreDetailsOfBackupAndResetOnHermesOnly() {
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, obj())
            assertTrue(pages.any { it.id == "backup-reset" && it.setting && !it.pinnable })
            assertFalse(pages.any { it.id == BOT_BACKUP })
            for (query in listOf("Bot settings backup", "Hermes settings export", "profile JSON")) {
                val hits = searchControls(query, pages, engine)
                if (engine == Engine.OPENCLAW) assertTrue(hits.isEmpty()) else {
                    assertEquals(BOT_BACKUP, hits.single().key)
                    assertEquals("backup-reset", hits.single().page)
                }
            }
        }
        val route = Navigation().select("more").direct("backup-reset").direct(BOT_BACKUP)
        assertEquals(listOf("settings", "backup-reset", BOT_BACKUP), route.stack)
        assertEquals("backup-reset", route.back().page)
        assertEquals("settings", route.back().back().page)
    }
}
