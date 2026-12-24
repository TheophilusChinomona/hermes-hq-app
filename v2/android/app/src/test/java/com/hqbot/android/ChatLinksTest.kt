package com.hqbot.android

import com.hqbot.android.weblinks.WebLinkPolicy
import com.hqbot.android.weblinks.WebLinkPreferences
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ChatLinksTest {
    @Test fun everySavedAddressExcludesTheHostAcrossConnectionTypes() {
        val accounts = listOf(
            Account("a", "a", "ssh://reader@host.park.com:322/4410", Engine.HERMES),
            Account("b", "b", "wss://Blue.park.com/", Engine.OPENCLAW),
            Account("c", "c", "https://green.park.com./prefix", Engine.HERMES), Account.demo)
        val hosts = previewHosts(accounts)
        assertEquals(setOf("host.park.com", "blue.park.com", "green.park.com"), hosts)
        for (host in hosts) {
            assertNotNull(WebLinkPolicy.metadataUrl("https://$host/garden"))
            assertNull(WebLinkPolicy.metadataUrl("https://$host/garden", hosts))
            assertNull(WebLinkPolicy.metadataUrl("https://files.$host/summary", hosts))
        }
    }

    @Test fun approvalIsDeviceOnlyEvenWithSharedSettingsAndAnImportedBackup() {
        val prefs = obj(LINK_PREVIEWS to WebLinkPreferences.ReviewedTitles.deviceValue)
        assertEquals(WebLinkPreferences.ReviewedTitles, linkPreferences(prefs))
        assertEquals(WebLinkPreferences.LocalCards, linkPreferences(JSONObject()))
        assertEquals(WebLinkPreferences.LocalCards, linkPreferences(obj(LINK_PREVIEWS to true)))
        assertFalse(exportPreferences(prefs).toString().contains(LINK_PREVIEWS))
        val injected = obj("format" to "hq.android.preferences.v1", "settings" to prefs)
        assertEquals(WebLinkPreferences.LocalCards, linkPreferences(restorePreferences(injected)))
        assertTrue(SharedDoc.entries.none { LINK_PREVIEWS in it.localKeys })
        val clean = JSONObject()
        SharedDoc.SETTINGS.adopt(clean, prefs)
        assertFalse(clean.has(LINK_PREVIEWS))
    }

    @Test fun searchTermsOpenOneLocalChoiceInChat() {
        for (engine in Engine.entries) {
            val hit = searchControls("Load page titles", Directory.shown(engine, JSONObject()), engine).single()
            assertEquals("chat", hit.page)
            assertEquals(LINK_PREVIEWS, hit.key)
        }
    }
}
