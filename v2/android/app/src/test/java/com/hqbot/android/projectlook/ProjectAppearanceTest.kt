package com.hqbot.android.projectlook

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Offline fixtures for a single projectLooks entry. No Android services or Compose runtime. */
class ProjectAppearanceTest {
    @Test fun headerInitialsUseTheNativeProjectTint() {
        assertEquals(4, projectTileIndex("/fixture/studio"))
        assertEquals(4, projectTileIndex("/FIXTURE/Studio"))
        assertEquals(1, projectTileIndex("studio"))
    }

    @Test
    fun missingAndResetEntriesUseTheDefaultFolder() {
        val empty = ProjectAppearance.fromJson(null)
        assertEquals(ProjectAppearance(), empty)
        assertTrue(empty.empty)
        assertEquals("Default Folder", empty.summaryLabel)
        assertEquals(0, empty.toJson().length())
        val old = JSONObject("""{"symbol":"book.fill","color":4,"style":"solid"}""")
        val reset = ProjectAppearance.fromJson(old).reset()
        assertTrue(reset.empty)
        assertEquals(0, reset.toJson(old).length())
        assertEquals(3, old.length())
        assertFalse(ProjectAppearance(style = "letters").empty)
    }

    @Test
    fun oldRecordsDoNotAcquireAStyleWhenReadOrRecolored() {
        val emoji = ProjectAppearance.fromJson(JSONObject("""{"emoji":"🌊","color":5}"""))
        assertEquals(ProjectAppearance(emoji = "🌊", color = 5), emoji)
        assertEquals("🌊 · Mint", emoji.summaryLabel)
        assertEquals(ProjectIconStyle.Emoji, emoji.iconStyle)
        val changed = emoji.copy(color = 6).toJson()
        assertEquals("🌊", changed.getString("emoji"))
        assertEquals(6, changed.getInt("color"))
        assertFalse(changed.has("style"))
        assertFalse(changed.has("symbol"))
        val hammer = ProjectAppearance.fromJson(JSONObject("""{"symbol":" hammer.fill ","color":8}"""))
        assertEquals("Tools · Blue", hammer.summaryLabel)
        assertEquals("hammer.fill", hammer.toJson().getString("symbol"))
        assertEquals(ProjectIconStyle.Solid, hammer.iconStyle)
        assertNull(hammer.style)
        assertEquals("Teal Folder", ProjectAppearance(color = 6).summaryLabel)
        assertEquals(hammer, ProjectAppearance.fromJson(hammer.toJson()))
    }

    @Test
    fun decodeAndEncodeUseTheSameMutualExclusionAndValidation() {
        val both = JSONObject("""{"emoji":" 🚀🌊 ","symbol":"hammer.fill","color":2}""")
        assertEquals(ProjectAppearance(emoji = "🌊", color = 2), ProjectAppearance.fromJson(both))
        val direct = ProjectAppearance(emoji = "ab", symbol = "book.fill", color = 99)
        assertEquals(ProjectAppearance(emoji = "b"), direct.normalized())
        assertEquals(1, direct.toJson(both).length())
        assertEquals("b", direct.toJson().getString("emoji"))
        val blank = ProjectAppearance.fromJson(JSONObject("""{"emoji":" ","symbol":" globe ","color":3}"""))
        assertEquals(ProjectAppearance(symbol = "globe", color = 3), blank)
        for (bad in listOf("", "a".repeat(65), "bad name!", "book/fill", "имя", "a\nb", "↩")) {
            assertNull(ProjectAppearance.fromJson(JSONObject().put("symbol", bad)).symbol)
            assertFalse(ProjectAppearance(symbol = bad).toJson().has("symbol"))
        }
        for (good in listOf("A".repeat(64), "future_id-3.square.fill", "chevron.left.forwardslash.chevron.right")) {
            assertEquals(good, ProjectAppearance.fromJson(JSONObject().put("symbol", good)).symbol)
        }
        val nulls = JSONObject("""{"emoji":null,"symbol":false,"color":{},"style":null}""")
        assertEquals(ProjectAppearance(), ProjectAppearance.fromJson(nulls))
    }

    @Test
    fun sessionPaletteUsesTheSharedIndicesAndNumericWireValues() {
        assertEquals(
            listOf("Red", "Orange", "Yellow", "Lime", "Green", "Mint", "Teal", "Sky", "Blue", "Purple", "Magenta", "Pink"),
            projectColorNames,
        )
        for (i in 0..11) {
            val parsed = ProjectAppearance.fromJson(JSONObject().put("color", i.toString()))
            assertEquals(i, parsed.color)
            assertTrue(parsed.toJson().get("color") is Number)
        }
        assertEquals(6, ProjectAppearance.fromJson(JSONObject().put("color", 6.75)).color)
        for (raw in listOf(-1, 12, 2_000_000_000, true, " 3 ", "green", "NaN", "1e400", JSONObject.NULL)) {
            assertNull(ProjectAppearance.fromJson(JSONObject().put("color", raw)).color)
        }
        assertFalse(ProjectAppearance(color = -1).toJson().has("color"))
    }

    @Test
    fun futureFieldsAreDetachedAndSurviveEditsAsWellAsReset() {
        val record = JSONObject()
            .put("emoji", "🎯")
            .put("future", JSONObject().put("layers", JSONArray().put("cloud").put(4)))
            .put("nullable", JSONObject.NULL)
            .put("enabled", false)
        val original = ProjectAppearance.fromJson(record)
        record.getJSONObject("future").put("layers", JSONArray())
        val edit = original.copy(emoji = null, symbol = "star.square.fill", style = "tile", color = 8)
        val result = edit.toJson()
        assertFalse(result.has("emoji"))
        assertEquals("star.square.fill", result.getString("symbol"))
        assertEquals("tile", result.getString("style"))
        assertTrue(result.has("nullable") && result.isNull("nullable"))
        assertFalse(result.getBoolean("enabled"))
        assertEquals("cloud", result.getJSONObject("future").getJSONArray("layers").getString(0))
        result.getJSONObject("future").remove("layers")
        val reset = edit.reset().toJson()
        assertEquals(3, reset.length())
        assertEquals(4, reset.getJSONObject("future").getJSONArray("layers").getInt(1))
        assertEquals("🎯", record.getString("emoji"))
    }

    @Test
    fun latestEntryWinsForUnownedFieldsIncludingRemovals() {
        val start = ProjectAppearance.fromJson(JSONObject("""{"color":1,"obsolete":1,"future":{"scale":2}}"""))
        val latest = JSONObject("""{"color":1,"symbol":"folder","future":{"scale":3},"new":true}""")
        val result = start.copy(emoji = "📚", color = null).toJson(latest)
        assertFalse(result.has("obsolete"))
        assertFalse(result.has("symbol"))
        assertFalse(result.has("color"))
        assertEquals("📚", result.getString("emoji"))
        assertTrue(result.getBoolean("new"))
        assertEquals(3, result.getJSONObject("future").getInt("scale"))
        result.getJSONObject("future").put("scale", 9)
        assertEquals(3, latest.getJSONObject("future").getInt("scale"))
        assertEquals("folder", latest.getString("symbol"))
    }

    @Test
    fun unfamiliarSymbolsAndStylesArePreservedWithoutRewritingIdentifiers() {
        val record = JSONObject("""{"symbol":"cloud.sun.fill","style":"futureShape","color":0}""")
        val look = ProjectAppearance.fromJson(record)
        assertEquals("Cloud sun · Red", look.summaryLabel)
        val wire = AppearanceDraft(look).chooseColor(4).look.toJson()
        assertEquals("cloud.sun.fill", wire.getString("symbol"))
        assertEquals("futureShape", wire.getString("style"))
        assertEquals(4, wire.getInt("color"))
    }

    @Test
    fun aTypedCharacterCanReplaceTheOldOneAtEitherCaretPosition() {
        assertNull(oneProjectEmoji(null))
        assertNull(oneProjectEmoji("  \t\n"))
        assertEquals("🌊", oneProjectEmoji("🚀🌊"))
        assertEquals("🌊", oneProjectEmoji("🌊🚀", replacing = "🚀"))
        assertEquals("🌊", oneProjectEmoji("🚀🌊", replacing = "🚀"))
        assertEquals("🚀", oneProjectEmoji("🚀🚀", replacing = "🚀"))
        assertEquals("b", oneProjectEmoji(" ab "))
        for (item in listOf("👩🏽‍🚀", "👨‍👩‍👧‍👦", "🏳️‍🌈", "🇨🇦", "5️⃣", "🛠️", "e\u0301", "❤️")) {
            assertEquals(item, oneProjectEmoji("🧪$item"))
            assertEquals(item, oneProjectEmoji("$item🧪", "🧪"))
        }
    }

    @Test
    fun initialsUseUnicodeWordsAndCapUppercaseExpansions() {
        assertEquals("FG", projectInitials("  Field-guide   notes"))
        assertEquals("É", projectInitials("École"))
        assertEquals("東旅", projectInitials("東京 旅行"))
        assertEquals("E\u0301A", projectInitials("e\u0301tude_alpha"))
        assertEquals("7B", projectInitials("📚 7 books"))
        assertEquals("SS", projectInitials("ßeta Beta"))
        assertNull(projectInitials("🌊 . 🌗"))
        assertNull(projectInitials(""))
    }

    @Test
    fun defaultPhoneFolderTintUsesUnsignedUtf8Bytes() {
        assertEquals(0, projectFolderIndex(""))
        assertEquals(2, projectFolderIndex("a"))
        assertEquals(4, projectFolderIndex("é"))
        assertEquals(0, projectFolderIndex("📁"))
    }
}
