package com.hqbot.android

import java.io.File
import kotlinx.coroutines.test.runTest
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class ThemedFaceTest {
    private val data by lazy { JSONObject(File("src/main/assets/face-parts.json").readText()) }
    private val ideas by lazy { FaceIdeas(data.child("ideas")) }
    private val bot = Bot("iris", "Iris")

    @Test fun seededIdeasMatchTheReferenceClients() {
        val cases = mapOf(
            "hq" to "sun,sky,708003,none hex,peach,646363,none",
            "shape" to "round,red,366318,none square,grape,917872,none",
            "matrix" to "drop,magenta,46557,none cloud,cocoa,985516,none",
            "robot" to "cloud,sky,364561,light heart,mint,292348,light",
            "dots" to "blob,peach,813426,dark heart,mint,890947,light",
            "orb" to "triangle,teal,169663,color triangle,sky,882133,light",
            "pixel" to "cloud,peach,350900,dark cloud,coral,722816,dark",
            "glyph" to "cloud,paper,449996,dark square,sky,499946,dark",
        )
        assertEquals(cases.keys.toList(), FaceOptions.offeredThemes)
        for ((theme, expected) in cases) {
            val options = ideas.suggestions(bot, theme, 0)
            assertEquals(10, options.size)
            assertEquals(theme, expected, listOf(options.first(), options.last()).joinToString(" ") {
                listOf(it.form, it.tone, it.seed, it.style.tile).joinToString(",")
            })
            assertNotEquals(options, ideas.suggestions(bot, theme, 1))
            for (option in options) {
                val selected = bot.withFace(option)
                assertEquals(option, Bot.parse(selected.json())?.portrait())
                assertEquals(option, bot.withAppearance(obj("faces" to obj(bot.key to selected.localLook()))).portrait())
            }
        }
        assertEquals("🛰️", ideas.suggestions(bot, "glyph", 0).first().style.glyph)
        assertEquals("bulb", ideas.suggestions(bot, "robot", 0).first().style.antenna)
        assertEquals("grid", ideas.suggestions(bot, "dots", 0).last().style.pattern)
    }

    @Test fun saveReadbackAndRenameKeepEachThemeAndTheOriginalSeed() = runTest {
        val api = DemoGateway("default", SampleWorkspace(), this) {}
        for ((i, theme) in FaceOptions.offeredThemes.withIndex()) {
            val first = api.bots().first()
            val next = first.withFace(ideas.suggestions(bot, theme, i).first())
            api.shareAppearance(first, next) { true }
            val updated = api.bots().first()
            assertEquals(theme, next.portrait(), updated.portrait())
            api.shareAppearance(updated, updated.copy(name = "Studio " + i)) { true }
            assertEquals(next.portrait(), api.bots().first().portrait())
        }
    }

    @Test fun descriptionAppliesNamedPartsAfterSubjectAndEmojiWins() {
        val initial = bot.portrait()
        assertNull(ideas.describe("xyzzy", initial))
        val book = ideas.describe("A blue robot with goggles for reading", initial)!!
        assertEquals("robot", book.portrait.style.theme)
        assertEquals("sky", book.portrait.tone)
        assertEquals("goggles", book.portrait.style.visor)
        assertTrue("blue" in book.understood)
        val letter = ideas.describe("purple robot 🦉", initial)!!
        assertEquals("glyph", letter.portrait.style.theme)
        assertEquals("🦉", letter.portrait.style.glyph)
        assertEquals("cat", ideas.describe("a cat", initial)!!.portrait.form)
        assertEquals("leaf", ideas.describe("a leaf", initial)!!.portrait.form)
        assertEquals("wide", ideas.describe("a wide matrix", initial)!!.portrait.form)
        assertEquals("none", ideas.describe("shapes heart", initial)!!.portrait.style.tile)
    }

    @Test fun lettersAndEmojiAreLimitedToOneMarkOrTwoLetters() {
        assertEquals("MH", cleanFaceGlyph(" M...HQ "))
        assertEquals("🇨🇦", cleanFaceGlyph("x🇨🇦 🇳🇿"))
        assertEquals("🧑🏽‍🚀", cleanFaceGlyph("HQ 🧑🏽‍🚀🫧"))
        assertEquals("✨", cleanFaceGlyph("\u0000..."))
        assertEquals("東京", cleanFaceGlyph("東京駅"))
    }

    @Test fun retiredColorsRemainReadableButOnlyTheirReplacementCanBePicked() {
        val design = FaceStyle.read(obj("theme" to "shape", "v" to 6, "tile" to "color"))
        assertFalse("lime" in design.tones())
        assertEquals("grass", design.tintFor("lime"))
        assertEquals("lime", bot.copy(faceStyle = design, color = "lime").portrait().tone)
        assertEquals("pebble", FaceStyle("matrix").formFor("blob"))
        assertEquals("pill", design.formFor("wide"))
        assertEquals("round", FaceStyle("matrix").formFor("broken"))
    }

    @Test fun unsupportedPartsAreNotWrittenBackAsInstructionsOrArt() {
        val input = obj("theme" to "robot", "ears" to "../unknown", "antenna" to false, "shape" to JSONObject.NULL,
            "headset" to true, "seed" to 48, "extra" to "unknown")
        val design = FaceStyle.read(input)
        assertEquals("none", design.antenna)
        assertEquals("headset", design.ears)
        assertFalse(design.record().has("extra"))
        assertEquals("blob", design.robot)
        assertEquals(FaceStyle(), FaceStyle.read(obj("theme" to "persona", "shape" to "cat")))
    }

    @Test fun softRobotGeometryMatchesTheSharedArtistAcrossSeeds() {
        val data = data.child("robots")
        val cases = mapOf(
            "cat" to Triple(.86738177955, 574.5353663, 586.7724988),
            "blob" to Triple(.98273143677, 593.3524089, 524.4756392),
            "cloud" to Triple(.83937469120, 615.3988781, 593.56),
            "pebble" to Triple(.7992, 652.3524306, 549.3722590),
        )
        for ((key, expected) in cases) {
            val shape = robotOutline(data, key, 72653)
            assertEquals(expected.first, shape.scale, .00001)
            assertEquals(expected.second, shape.visor.x, .00001)
            assertEquals(expected.third, shape.visor.y, .00001)
        }
        for (name in FaceOptions.shapes) {
            val one = robotOutline(data, name, 1)
            val two = robotOutline(data, name, 2)
            assertEquals(name in listOf("cloud", "blob"), one.edge != two.edge)
            assertTrue(one.lines.isNotBlank())
            assertTrue(one.scale > 0)
        }
    }

    @Test fun masksKeepBothSlitsInsideTheFaceForBothSizes() {
        for (form in FaceOptions.outlines) for (small in listOf(false, true)) {
            val grid = MatrixMask(data.child("outlines").child(form), null, small)
            assertEquals(if (small) 15 else 20, grid.size)
            var holes = 0
            for (y in 0 until grid.size) for (x in 0 until grid.size) {
                if (grid.slit(x, y) && grid.lit(x, y)) holes++
            }
            assertTrue(form, holes >= 6)
        }
    }

    @Test fun seededPixelsAlwaysHaveTwoEyesAndAContinuousBody() {
        val shapes = data.getJSONArray("bodies")
        val bodies = List(shapes.length()) { i ->
            val row = shapes.getJSONArray(i)
            IntArray(row.length()) { row.getInt(it) }
        }
        repeat(100) { seed ->
            val picture = PixelFace(seed, bodies)
            val eyes = picture.spots.filter { it.paint == PixelFace.Paint.Eye }
            assertEquals(listOf(6, 10), eyes.map { it.column })
            assertTrue(eyes.all { it.row == 7 })
            val cells = picture.spots.filter { it.paint == PixelFace.Paint.Body }
            assertTrue(cells.size >= 48)
            assertTrue(cells.all { x -> x.copy(column = 16 - x.column) in cells })
            assertEquals(picture.spots, PixelFace(seed, bodies).spots)
        }
    }
}
