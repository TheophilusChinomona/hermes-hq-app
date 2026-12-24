package com.hqbot.android

import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.File

class ShapeFaceTest {
    private val data by lazy { JSONObject(File("src/main/assets/face-parts.json").readText()) }
    private fun saved(theme: String, dot: Boolean? = null, tile: String = "none", version: Int = 6) =
        requireNotNull(Bot.parse(obj("name" to "default", "ui_meta" to obj("dispatch-head" to
            obj("v" to version, "theme" to theme, "tile" to tile, "color" to "ink", "form" to "round",
                "accentDot" to dot, "seed" to 7)))))

    @Test fun onlyAutomaticOrExplicitMainHeadHasTheDot() {
        assertTrue(Bot("default", "Hermes").portrait().dot)
        assertFalse(saved("shape").portrait().dot)
        assertFalse(saved("shape", true).portrait().dot)
        assertFalse(saved("hq").portrait().dot)
        assertTrue(saved("hq", true).portrait().dot)
    }

    @Test fun storedAndLocalFacesRoundTripWithoutChangingTheGateway() {
        val initial = saved("shape", tile = "color")
        assertEquals("color", initial.faceStyle.tile)
        assertEquals(initial.portrait(), Bot.parse(initial.json())?.portrait())
        val change = initial.copy(faceStyle = FaceStyle(), form = "clover", color = "sky", accentDot = true)
        val local = initial.withAppearance(obj("faces" to obj("default" to change.localLook())))
        assertEquals(change.portrait(), local.portrait())
        assertTrue(initial.faceStyle.shapes)
        assertEquals(initial.portrait(), change.withAppearance(obj("faces" to obj("default" to initial.localLook()))).portrait())
    }

    @Test fun oldShapeBoardsLoseTheirBackgroundAtTheSameVersionAsThePhone() {
        assertEquals("none", saved("shape", tile = "dark", version = 5).faceStyle.tile)
        assertEquals("dark", saved("shape", tile = "dark").faceStyle.tile)
        assertEquals("none", saved("hq", tile = "dark").faceStyle.tile)
    }

    @Test fun allEditorFormsAndColorsHaveMatchingSourceArt() {
        val forms = data.getJSONObject("forms")
        assertEquals(FaceStyle.shapeForms.toSet(), forms.keys().asSequence().toSet())
        assertEquals(data.child("options").namesOf("SHAPE_COLORS"), FaceStyle.shapeTones)
        for (color in FaceStyle.shapeTones) assertTrue(data.child("tones").child(color).text("accent").startsWith("#"))
        for (form in FaceStyle.shapeForms) {
            val item = forms.child(form)
            assertTrue(item.text("path").endsWith("Z"))
            assertTrue(item.getDouble("unit") > 0)
            assertEquals(3, item.getJSONArray("frame").length())
        }
    }

    @Test fun wobbleAndSizingMatchTheSharedPathExactly() {
        val expected = data.child("forms").child("blob")
        val (path, placement) = blobOutline(7)
        assertEquals(expected.text("path"), path)
        assertArrayEquals(FloatArray(3) { expected.getJSONArray("frame").getDouble(it).toFloat() }, placement, 1e-5f)
        assertNotEquals(path, blobOutline(8).first)
    }

    @Test fun sharedShapeKeepsItsStyleWhenTheTitleChanges() = runTest {
        val api = DemoGateway("default", SampleWorkspace(), this) {}
        val initial = api.bots().first()
        val change = initial.copy(form = "heart", color = "denim", faceStyle = FaceStyle("shape", "light"), accentDot = false)
        api.shareAppearance(initial, change) { true }
        val updated = api.bots().first()
        assertEquals(change.portrait(), updated.portrait())
        api.shareAppearance(updated, updated.copy(name = "Maple")) { true }
        val renamed = api.bots().first()
        assertEquals("Maple", renamed.name)
        assertEquals(change.portrait(), renamed.portrait())
    }
}
