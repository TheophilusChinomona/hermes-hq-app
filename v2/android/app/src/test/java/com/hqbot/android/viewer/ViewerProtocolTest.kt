package com.hqbot.android.viewer

import java.io.FileNotFoundException
import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ViewerProtocolTest {
    private val id = "0123456789abcdef01234567"

    @Test fun watchTargetsAreExactlyTheTwoDocumentedPlugins() {
        assertEquals("/api/plugins/hermes-hq-browser/health", BrowserPlugin.HQ.health)
        assertEquals("/api/plugins/dispatch-browser/activity", BrowserPlugin.Legacy.activity)
        for (plugin in BrowserPlugin.entries) {
            assertEquals("${plugin.root}/sessions/$id/watch", plugin.watch(id))
            for (bad in listOf(id.uppercase(), id.dropLast(1), id + "a", "../$id", "$id?x", "$id\n", "g".repeat(24))) {
                assertTrue(runCatching { plugin.watch(bad) }.isFailure)
            }
        }
        assertEquals("/api/display/ws", DISPLAY_PATH)
        assertTrue(validProfile("studio_2.home"))
        assertFalse(validProfile("a/b"))
        assertFalse(validProfile("default?profile=ivy"))
    }

    @Test fun legacyDiscoveryOnlyFollowsAnExplicitMissingRoute() {
        assertTrue(routeMissing(FileNotFoundException()))
        assertTrue(routeMissing(IOException("HTTP 404 Not Found")))
        assertTrue(routeMissing(IOException("404")))
        assertFalse(routeMissing(IOException("HTTP 403")))
        assertFalse(routeMissing(IOException("500: upstream 404")))
        assertFalse(routeMissing(IOException("timed out")))
    }

    @Test fun pluginDiscoveryRequiresTheInstalledVersionAndControlFeature() {
        val health = JSONObject("""{"protocol":3,"installed":true,"features":{"control":true}}""")
        assertEquals(BrowserSetup.Ready, browserSetup(health))
        assertEquals(BrowserSetup.Update, browserSetup(health.put("protocol", "3")))
        assertEquals(BrowserSetup.Update, browserSetup(health.put("protocol", 3.1)))
        health.put("protocol", 3).getJSONObject("features").put("control", "true")
        assertEquals(BrowserSetup.Update, browserSetup(health))
        health.put("installed", false).put("drift", JSONArray().put("incompatible"))
        assertEquals(BrowserSetup.Incompatible, browserSetup(health))
        assertEquals(BrowserSetup.Update, browserSetup(health.put("missing", JSONArray().put("component"))))
        assertEquals(BrowserSetup.Missing, browserSetup(JSONObject()))
    }

    @Test fun activityFiltersByBotPrefersThisChatAndNeverUsesAUrlAsTheDestination() {
        val list = JSONObject(
            """{"schema":"dispatch-browser.list.v3","browsers":[
            {"id":"aaaaaaaaaaaaaaaaaaaaaaaa","profile":"ivy","session_id":"studio","active":true},
            {"id":"bbbbbbbbbbbbbbbbbbbbbbbb","profile":"default","url":"https://proofs.example/set/1","agent_at":990},
            {"id":"$id","profile":"default","session_ids":["studio","other"],"url":"https://www.studio.example/path?a=1#b","agent_at":800},
            {"id":"$id","profile":"default","url":"https://duplicate.example/"},
            {"id":"../wrong","profile":"default"}]}"""
        )
        val rows = browserRows(list, "default", "studio", now = 1000.0)
        assertEquals(2, rows.size)
        assertEquals(id, rows.first().id)
        assertTrue(rows.first().thisChat)
        assertEquals("studio.example", rows.first().site)
        assertFalse(rows.first().active)
        assertTrue(rows.last().active)
        assertFalse(rows.last().thisChat)
        assertEquals("proofs.example", browserRows(list, "default", "").first().site)
        assertTrue(browserRows(list, "herald", "studio").isEmpty())
        assertNull(siteName("file:///example"))
        assertNull(siteName("data:image/png,example"))
        assertNull(siteName("https://sample@studio.example/"))
        assertTrue(runCatching { browserRows(list.put("schema", "other"), "default", "") }.isFailure)
    }

    private fun stateJson() = JSONObject(
        """{"type":"state","tab":"a","tabs":[{"id":"a","title":"Proofs"},{"id":"b","url":"https://art.example/"}],
        "control":{"state":"person","mine":true,"epoch":8}}"""
    )

    @Test fun framesRequireJpegMetadataAndTheCorrectTabAndEpoch() {
        val state = watchState(stateJson())
        val packet = JSONObject(
            """{"type":"frame","seq":1,"width":800,"height":600,"image":"data:image/jpeg;base64,/9j/AAAA","epoch":8,"tab":"a"}"""
        )
        val frame = WatchFrame.parse(packet)
        assertTrue(frame.matches(state))
        assertEquals(6, frame.jpeg().size)
        assertFalse(frame.matches(state.copy(tab = "b")))
        assertFalse(frame.matches(state.copy(epoch = 9)))
        assertFalse(frame.matches(state.copy(epoch = null)))
        for ((field, bad) in listOf("seq" to 0, "seq" to 2.5, "epoch" to "8", "height" to 8193, "width" to 0, "image" to "data:image/png;base64,AAAA")) {
            val changed = JSONObject(packet.toString()).put(field, bad)
            assertTrue(runCatching { WatchFrame.parse(changed) }.isFailure)
        }
    }

    @Test fun onlyTheCurrentTabAndConfirmedControlCanReceiveAnAction() {
        val state = watchState(stateJson())
        val gate = ControlGate(Control.Held, 8)
        val point = Fraction(.125f, .5f)
        fun click(s: WatchState, focus: String = "a") = gate.browserInput(s, focus, ManualAction.Click, point)
        val packet = click(state)!!
        assertEquals("tap", packet.getString("type"))
        assertEquals(8L, packet.getLong("epoch"))
        assertEquals(.125, packet.getDouble("x"), .0001)
        assertNull(click(state, "b"))
        assertNull(click(state.copy(epoch = 9)))
        assertNull(click(state.copy(holder = Holder.Waiting)))
        assertNull(click(state.copy(mine = false)))
        assertNull(click(state.copy(tabs = emptyList())))
        assertNull(click(watchState(stateJson().put("dialog", JSONObject()))))
        assertNull(click(watchState(stateJson().put("field", JSONObject().put("focus", "password")))))
        assertNull(gate.browserInput(state, "a", ManualAction.Click, Fraction(Float.NaN, .5f)))
        assertNull(gate.release().browserInput(state, "a", ManualAction.Click, point))
        assertEquals("reload", gate.browserInput(state, "a", ManualAction.Reload, point)!!.getString("action"))
        assertEquals(-320, gate.browserInput(state, "a", ManualAction.Up, point)!!.getInt("dy"))
    }

    @Test fun displayStatusHonoursProfileSupportAndRunningFlags() {
        val ok = JSONObject(
            """{"profile":"ivy","installed":true,"running":true,"supported":true,"display":"This Mac",
            "geometry":"1280x720","lease":{"holder":"agent","epoch":0}}"""
        )
        val display = screenStatus(ok, "ivy")
        assertTrue(display.mac)
        assertEquals("Shared Mac screen · 1280×720", display.label)
        assertFalse(display.lease!!.human)
        assertTrue(runCatching { screenStatus(ok, "herald") }.isFailure)
        for (key in listOf("supported", "installed", "running")) {
            assertTrue(runCatching { screenStatus(JSONObject(ok.toString()).put(key, false), "ivy") }.isFailure)
            assertTrue(runCatching { screenStatus(JSONObject(ok.toString()).put(key, "true"), "ivy") }.isFailure)
        }
        assertTrue(runCatching { screenStatus(ok.put("blocker", "unavailable"), "ivy") }.isFailure)
        assertNull(screenLease(JSONObject("""{"lease":{"holder":"agent","epoch":-1}}""")))
        assertNull(screenLease(JSONObject("""{"lease":{"holder":"agent","epoch":"1"}}""")))
    }

    @Test fun macViewingAndInputPermissionsAreIndependent() {
        val ok = JSONObject(
            """{"ok":true,"installed":true,"enabled":true,"platform":"darwin","control":true,"drift":[],
            "helper":{"ok":true,"tcc":{"screen":true,"events":true}}}"""
        )
        assertNull(macInputNotice(ok))
        val helper = ok.getJSONObject("helper")
        helper.put("secure_input", true)
        assertTrue(macInputNotice(ok)!!.contains("Protected"))
        helper.put("secure_input", false)
        helper.getJSONObject("tcc").put("events", false)
        assertTrue(macInputNotice(ok)!!.contains("Accessibility"))
        helper.getJSONObject("tcc").put("screen", false)
        assertTrue(runCatching { macInputNotice(ok) }.isFailure)
        helper.getJSONObject("tcc").put("screen", true)
        helper.put("locked", true)
        assertTrue(runCatching { macInputNotice(ok) }.isFailure)
        helper.put("locked", false).put("running", false)
        assertTrue(runCatching { macInputNotice(ok) }.isFailure)
    }
}
