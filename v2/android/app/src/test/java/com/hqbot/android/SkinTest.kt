package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class SkinTest {
    @Test fun hqUsesTheMobileOverlayWithoutChangingDesktopLook() {
        val hq = JSONObject().activeSkin(Engine.HERMES)
        val day = hq.colors(night = false, desktop = false)
        val night = hq.colors(night = true, desktop = false)
        assertEquals(0xffffff, day.page)
        assertEquals(0x1476dd, day.accent)
        assertEquals(0x1476dd, day.readable(false).outgoing)
        assertEquals(0xf2f2f2, day.bubble)
        assertEquals(0xca303f, day.danger)
        assertEquals(0x008456, day.positive)
        assertEquals(0, night.page)
        assertEquals(0, night.sidebar)
        assertEquals(0x202020, night.surface)
        assertEquals(0x202020, night.pop)
        assertEquals(0x202020, night.bubble)
        assertEquals(0x116dd2, night.readable(false).outgoing)
        assertEquals(0x0d0d23, hq.colors(night = true, desktop = true).page)
    }

    @Test fun paletteIsPartitionedByEngineAndFixedThemesKeepTheirNightControls() {
        assertEquals(32, skins.size)
        assertEquals(32, allSkinIds.size)
        assertEquals(21, hermesSkinIds.size)
        assertEquals(6, skins.count { it.fixed })
        val defaults = JSONObject()
        assertEquals("nous", defaults.activeSkin(Engine.DEMO).id)
        assertEquals("nous", defaults.activeSkin(Engine.HERMES).id)
        assertEquals("HQ", defaults.activeSkin(Engine.HERMES).name)
        assertEquals("oc-claw", defaults.activeSkin(Engine.OPENCLAW).id)
        val prefs = obj(SKIN to "paper", CLAW_SKIN to "oc-crt")
        assertEquals("paper", prefs.activeSkin(Engine.HERMES).id)
        assertEquals("oc-crt", prefs.activeSkin(Engine.OPENCLAW).id)
        assertEquals("nous", prefs.put(SKIN, "oc-crt").activeSkin(Engine.HERMES).id)
        for (skin in skins.filter { it.fixed }) {
            assertTrue(skin.name, skin.colors(night = false, desktop = false).isDark)
            assertTrue(skin.name, skin.colors(night = true, desktop = false).isDark)
        }
    }

    @Test fun bothPalettesRetainContrastInLightDarkAndIncreasedContrast() {
        for (skin in skins) for (night in listOf(false, true)) for (desktop in listOf(false, true)) {
            val original = skin.colors(night, desktop)
            for (high in listOf(false, true)) {
                val c = original.readable(high)
                fun legible(text: Int, background: Int, ratio: Double = 4.5) {
                    val contrast = text.skinContrast(background)
                    assertTrue(listOf(skin.id, night, desktop, high, text, background, contrast).toString(), contrast >= ratio)
                }
                for (surface in listOf(c.page, c.surface, c.pop, c.bubble)) {
                    legible(c.text, surface, if (high) 7.0 else 4.5)
                    legible(c.muted, surface, if (high) 6.0 else 4.5)
                    legible(c.accent, surface)
                    legible(c.danger, surface)
                }
                legible(c.outgoingText, c.outgoing)
                legible(c.codeText, c.code)
                assertEquals(original.page, c.page)
                assertEquals(original.isDark, c.isDark)
            }
        }
    }

    @Test fun namedThemesOpenTheExactChoiceAndFollowTheVisibleEngine() {
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, obj())
            for (skin in skins) {
                val hits = searchControls(skin.name + " theme", pages, engine)
                    .filter { it.key == SKIN_LINK + skin.id }
                assertEquals(skin.name, if (skin.claw && engine != Engine.OPENCLAW) 0 else 1, hits.size)
                assertTrue(hits.all { it.page == "appearance" })
            }
            assertEquals("pick-theme/rose-pine", themeMatches("rose pine", pages, engine).single().key)
            assertTrue(themeMatches("theme", pages, engine).isEmpty())
            assertTrue(themeMatches("H", pages, engine).isEmpty())
            assertEquals("pick-theme/nous", themeMatches("HQ theme", pages, engine).single().key)
            assertEquals(setOf("pick-theme/nous", "pick-theme/nous-alt"),
                themeMatches("Nous theme", pages, engine).map { it.key }.toSet())
            assertTrue(themeMatches("Paper", emptyList(), engine).isEmpty())
            assertFalse(Directory.validPin(THEME_PAGE))
            assertTrue(GatewayReads.available(THEME_PAGE, true))
        }
    }

    @Test fun syncAndBackupPreserveTheOtherServiceAndOnlyUseInstalledSkins() {
        val prefs = obj(SKIN to "solarized", DESKTOP_LOOK to true, CLAW_SKIN to "oc-claw",
            FOLLOW_GATEWAY_THEME to true, "markdown" to false, "accent" to "teal", "bubble" to "orange")
        val settings = SharedDoc.SETTINGS
        val projection = settings.project(prefs)
        assertTrue(projection.optBoolean("hqn.theme.desktopLook"))
        assertEquals("solarized", projection.text("hqn.theme.skin"))
        assertFalse(projection.has("hqn.theme.openClawSkin"))
        val exported = exportPreferences(prefs)
        val restored = restorePreferences(exported)
        assertEquals("solarized", restored.text(SKIN))
        assertEquals("oc-claw", restored.text(CLAW_SKIN))
        assertFalse(restored.has(FOLLOW_GATEWAY_THEME))
        assertTrue(restored.optBoolean(DESKTOP_LOOK))
        exported.getJSONObject("settings").put(SKIN, "oc-claw")
        assertThrows(IllegalArgumentException::class.java) { restorePreferences(exported) }
        settings.adopt(prefs, obj("hqn.theme.skin" to "midnight"))
        assertEquals("midnight", prefs.text(SKIN))
        assertEquals("oc-claw", prefs.text(CLAW_SKIN))
        assertEquals("teal", prefs.text("accent"))
        val reset = prefs.resetAppearance()
        assertFalse(reset.optBoolean("markdown", true))
        assertFalse(reset.has("accent"))
        assertFalse(reset.has(CLAW_SKIN))
        assertFalse(reset.has(FOLLOW_GATEWAY_THEME))
        assertEquals("nous", reset.activeSkin(Engine.HERMES).id)
    }
}
