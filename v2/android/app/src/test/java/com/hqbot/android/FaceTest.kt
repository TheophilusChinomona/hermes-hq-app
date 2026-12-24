package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.util.Base64

class FaceTest {
    private fun asset(name: String) = JSONObject(File("src/main/assets/$name.json").readText())
    @Test fun consistentDefaultFacesIncludeUnicodeAndTheMainBot() {
        assertEquals(Portrait("cloud", "lilac", 322657247, true), Bot("default", "").portrait())
        assertEquals(Portrait("flower", "lilac", 318570846, false), Bot(" IVY ", "").portrait())
        assertEquals(Portrait("drop", "grass", 1658572492, false), Bot("research", "").portrait())
        assertEquals(Portrait("square", "ink", 1671080109, false), Bot("研究🪐", "").portrait())
        val known = Bot("a", "Ivy", form = "bunny", color = "pink", seed = 77, accentDot = false)
        assertEquals(known, Bot.parse(known.json()))
    }

    @Test fun everySharedFormAndPaletteHasAllDrawingInputs() {
        val art = asset("hq-art")
        val forms = art.child("forms")
        assertEquals(hqForms.toSet(), forms.keys().asSequence().toSet())
        for (key in hqForms) {
            val row = forms.child(key)
            assertTrue(row.text("path").isNotBlank())
            for (field in listOf("eyeX", "eyeY", "eyeTilt", "eyeScale", "dotX", "dotY", "rotation"))
                assertTrue(row.getDouble(field).isFinite())
            for (color in hqTones + row.text("inkAccent")) for (theme in listOf("palettes", "darkPalettes")) {
                assertEquals(6, art.child(theme).namesOf(color).size)
            }
        }
    }

    @Test fun gesturesPreserveEyeDimensionsAndUseTheActiveTool() {
        val document = asset("hq-motion")
        val motion = FaceMotion(document)
        for (category in document.keys().asSequence().filterNot { it == "easing" }) {
            val cycle = motion.cycle(category, 532)
            assertTrue(cycle.isNotEmpty())
            assertEquals(cycle, motion.cycle(category, 532))
            assertTrue(cycle.all { p -> p.sx > 0 && p.sy > 0 && p.lean.isFinite() &&
                listOf(p.left, p.right).all { it.x.isFinite() && it.width > 0 && it.height > 0 && it.opacity in 0f..1f } })
        }
        val ref = ThreadRef("ivy", "a", "Materials")
        val active = ChatSnapshot(ref, "a", listOf(Bubble("1", "tool", "", label = "web_search")), running = true)
        assertEquals("searching", active.faceActivity())
        assertEquals("", active.copy(running = false).faceActivity())
        assertEquals("replying", active.copy(rows = listOf(Bubble("2", "assistant", "Hi", partial = true))).faceActivity())
    }

    @Test fun generatedCopiesAreNotTreatedAsPhotos() {
        fun png(n: Int): String {
            val bytes = ByteBuffer.allocate(24).put(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10)).putLong(0).putInt(n).putInt(n)
            return "data:image/png;base64," + Base64.getEncoder().encodeToString(bytes.array())
        }
        assertTrue(mirrorPortrait(png(288)))
        assertTrue(mirrorPortrait(png(160)))
        assertFalse(mirrorPortrait(png(512)))
        assertFalse("https://example.invalid/picture".portraitData())
        assertFalse("data:image/svg+xml;base64,AAAA".portraitData())
    }

    @Test fun sharedChangesAreGuardedAndRetainOtherDevicesFields() {
        val row = obj("name" to "ivy", "ui_meta_revisions" to obj("hermes-bots" to 7, "dispatch-head" to 3, "hq-bot" to 5),
            "ui_meta" to obj("hermes-bots" to obj("title" to "Ivy", "hidden" to false, "other" to 1),
                "dispatch-head" to obj("theme" to "hq", "form" to "cloud", "newFlag" to true),
                "hq-bot" to obj("shape" to "circle", "shapeHeadRevision" to 5, "custom" to "keep")))
        val bot = Bot.parse(row)!!
        val edit = bot.copy(name = "Ivy II", section = "Désign & Art", form = "bear")
        val request = appearanceWrite(row, bot, edit)
        assertNull(request.asset)
        val meta = request.body.child("ui_meta")
        assertTrue(meta.child("dispatch-head").getBoolean("newFlag"))
        assertEquals("bear", meta.child("dispatch-head").text("form"))
        assertEquals("design-art", meta.child("hermes-bots").text("sectionId"))
        assertEquals(1, meta.child("hermes-bots").getInt("other"))
        assertEquals("keep", meta.child("hq-bot").text("custom"))
        assertFalse(meta.child("hq-bot").has("shape"))
        assertTrue(sameJson(row.child("ui_meta_revisions"), request.body.child("ui_meta_expected_revisions")))
        assertFalse(appearanceWrite(row, bot, bot.copy(name = "A")).body.child("ui_meta").has("dispatch-head"))
        for (other in listOf(bot.copy(key = "wrong"), bot.copy(headRevision = 2), bot.copy(profileRevision = 6)))
            assertThrows(GatewayError::class.java) { appearanceWrite(row, other, edit) }
        assertThrows(GatewayError::class.java) { appearanceWrite(row.put("locked", true), bot, edit) }
    }

    @Test fun aDeclinedOrUnconfirmedPhotoNeverUndoesTheReviewedTitle() = runTest {
        for (mode in listOf("declined", "lost", "stale", "wrong owner")) {
            val workspace = SampleWorkspace()
            val original = DemoGateway("default", workspace, this) {}
            val before = original.bots().first()
            val after = before.copy(name = "Spring studio", photo = "data:image/jpeg;base64,AQID")
            val writes = mutableListOf<String>()
            val api = object : HqApi by original {
                override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                    when (method) {
                        "profiles.configure" -> writes += method
                        "profiles.set_asset" -> {
                            writes += method
                            if (mode == "declined") return obj("ok" to false)
                            if (mode == "lost") throw GatewayError()
                            if (mode == "stale") return obj("ok" to true)
                            if (mode == "wrong owner") return obj("name" to "bob", "ok" to true)
                        }
                    }
                    return original.rpc(method, params)
                }
            }
            val error = runCatching { api.shareAppearance(before, after) { true } }.exceptionOrNull()
            assertTrue(mode, error?.message.orEmpty().contains("design was saved"))
            assertEquals(mode, listOf("profiles.configure", "profiles.set_asset"), writes)
            assertEquals(after.name, original.bots().first().name)
            assertEquals(before.photo, original.bots().first().photo)
        }
    }

    @Test fun aReadOnlyAppearanceCanNeverReachTheWire() = runTest {
        val base = DemoGateway("default", SampleWorkspace(), this) {}
        val before = base.bots().first()
        val locked = object : HqApi by base {
            override val readOnly = true
            override suspend fun rpc(method: String, params: JSONObject): JSONObject = error("Unexpected call")
        }
        val error = runCatching { locked.shareAppearance(before, before.copy(name = "Spring")) { true } }.exceptionOrNull()
        assertTrue(error is GatewayError && error.message.orEmpty().contains("read-only"))
    }

    @Test fun conflictOrAccountSwitchNeverReplacesAnAsset() = runTest {
        val workspace = SampleWorkspace()
        val api = DemoGateway("default", workspace, this) {}
        val first = api.bots().first()
        val change = first.copy(name = "New", form = "star", color = "grass", photo = "data:image/jpeg;base64,AQID")
        val writes = mutableListOf<String>()
        val decline = object : HqApi by api {
            override suspend fun rpc(method: String, params: JSONObject): JSONObject {
                writes += method
                return if (method == "profiles.configure") obj("applied" to obj("ui_meta_conflicts" to obj("hermes-bots" to true)))
                    else api.rpc(method, params)
            }
        }
        assertTrue(runCatching { decline.shareAppearance(first, change) { false } }.isFailure)
        assertTrue(writes.isEmpty())
        assertTrue(runCatching { decline.shareAppearance(first, change) { true } }.isFailure)
        assertEquals(listOf("profiles.list", "profiles.configure"), writes)
        api.shareAppearance(first, change) { true }
        val updated = api.bots().first()
        assertEquals("New", updated.name)
        assertEquals("star", updated.form)
        assertEquals(change.photo, updated.photo)
        assertTrue(runCatching { api.shareAppearance(first, change) { true } }.isFailure)
        api.shareAppearance(updated, updated.copy(photo = "", form = "clover")) { true }
        assertFalse(api.bots().first().hasAvatar)
    }
}
