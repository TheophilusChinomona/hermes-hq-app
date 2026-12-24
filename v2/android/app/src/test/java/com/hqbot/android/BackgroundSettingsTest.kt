package com.hqbot.android

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class BackgroundSettingsTest {
    private val app = BackgroundPlace.APP
    private val chats = BackgroundPlace.CHATS
    private val thread = BackgroundPlace.THREAD
    private val first = threadKey("ivy", "studio")
    private val second = threadKey("ivy", "garden")
    private val picture = Backdrop("photo", 22, photo = "acecd245-1bcd-4612-a962-13feb5e50019")

    @Test fun appAndChatInheritSourceWithoutSharingWashOrBlur() {
        val initial = JSONObject()
        assertFalse(initial.resolvedBackdrop(thread, first).active)
        val prefs = initial.withBackdrop(app, "", picture)
        assertEquals(picture, prefs.resolvedBackdrop(app))
        assertEquals(picture.photo, prefs.resolvedBackdrop(chats).photo)
        assertEquals(30, prefs.resolvedBackdrop(thread, first).wash)
        val changed = prefs.withBackdrop(chats, "", Backdrop("app", 64, blur = true))
        assertEquals(picture, changed.resolvedBackdrop(app))
        assertTrue(changed.resolvedBackdrop(thread, first).blur)
        assertEquals(64, changed.resolvedBackdrop(thread, first).wash)
        assertFalse(prefs.resolvedBackdrop(thread, first).blur)
    }

    @Test fun overridingAndRestoringOneChatDoesNotChangeOthers() {
        val p = obj("bubble" to "orange").withBackdrop(app, "", picture)
        val individual = Backdrop("meadow", 3, blur = true, bubble = "violet")
        val custom = p.withBackdrop(thread, first, individual)
        assertEquals(individual, custom.resolvedBackdrop(thread, first))
        assertEquals("orange", custom.resolvedBackdrop(thread, second).bubble)
        assertEquals(picture.photo, custom.resolvedBackdrop(thread, second).photo)
        val inherited = custom.withBackdrop(thread, first, Backdrop("chats", 30, bubble = "teal"))
        assertEquals("teal", inherited.resolvedBackdrop(thread, first).bubble)
        assertEquals(picture.photo, inherited.resolvedBackdrop(thread, first).photo)
        val reset = inherited.withBackdrop(thread, first, Backdrop("chats", 30))
        assertFalse(reset.has(THREAD_BACKGROUNDS))
        assertEquals(p.resolvedBackdrop(thread, first), reset.resolvedBackdrop(thread, first))
    }

    @Test fun photosFollowChatIdentityAndCannotBeSmuggledIntoBackupsOrSync() {
        val mine = obj(DENSITY to "Roomy").withBackdrop(thread, first, picture)
        val renamed = mine.rebindProfile("ivy", "wren")
        assertEquals(picture.photo, renamed.resolvedBackdrop(thread, threadKey("wren", "studio")).photo)
        assertEquals("", renamed.resolvedBackdrop(thread, first).photo)
        assertEquals(setOf(picture.photo), renamed.backgroundPhotos())
        val gone = mine.rebindProfile("ivy", null)
        assertTrue(gone.backgroundPhotos().isEmpty())
        assertFalse(exportPreferences(mine).toString().contains(picture.photo))
        assertEquals(RowSpacing.Roomy, RowSpacing.read(restorePreferences(exportPreferences(mine))))
        for (doc in SharedDoc.entries) assertFalse(doc.project(mine).toString().contains(picture.photo))
    }

    @Test fun resetOnlyAffectsTheLook() {
        val original = obj("theme" to "dark", DENSITY to "Compact", "contrast" to true, "scale" to 1.25,
            "markdown" to false, "timestamps" to true, "offline" to true, "pins" to JSONArray().put("tasks"),
            "faces" to obj("default" to obj("name" to "Otto")), DEVICE_PERSON to obj("name" to "Robin"),
            "synced" to true, "links" to false, "replySound" to true, "sendSound" to true,
            "chatModels" to obj(first to obj("model" to "example"))).withBackdrop(app, "", picture)
        val reset = original.resetAppearance()
        for (key in appearanceFields) assertFalse(key, reset.has(key))
        assertEquals(RowSpacing.Standard, RowSpacing.read(reset))
        for (key in listOf("markdown", "timestamps", "offline", "pins", "faces", DEVICE_PERSON, "synced",
            "links", "replySound", "sendSound", "chatModels")) assertEquals(original.get(key).toString(), reset.get(key).toString())
        assertTrue(original.getBoolean("contrast"))
    }

    @Test fun malformedColorsPathsAndCircularInheritanceFallBackToDefaults() {
        assertEquals("234CDC", washColor(" #234cdc "))
        assertNull(washColor("#040"))
        assertNull(washColor("ff112233"))
        assertNull(washColor("00001z"))
        for (source in listOf("../private", "photo", "app", "chats", "color", "content://photo/1")) {
            val prefs = obj(APP_BACKGROUND to obj("source" to source, "dim" to 110,
                "photo" to "../private", "color" to "no"))
            assertFalse(prefs.resolvedBackdrop(app).active)
            assertFalse(prefs.resolvedBackdrop(thread, first).active)
            assertEquals(80, prefs.resolvedBackdrop(app).wash)
            assertTrue(prefs.backgroundPhotos().isEmpty())
        }
        val item = obj("id" to "solidTest", "group" to "Solids", "title" to "Mineral", "dark" to "#223040")
        val entries = BackdropPreset.read(JSONArray().put(item).put(item)
            .put(obj("id" to "../private", "group" to "Missing", "title" to "Bad")))
        assertEquals("223040", entries.single().pigment(true))
    }

    @Test fun bothEnginesReachTheSameAppearanceEditorFromSearch() {
        for (engine in Engine.entries) {
            val pages = Directory.shown(engine, JSONObject())
            for ((label, key) in mapOf("App background" to APP_BACKGROUND, "Chat Background" to CHAT_BACKGROUND,
                "spacing" to DENSITY, "working ring" to ACTIVITY_RING, "reset appearance" to "resetAppearance")) {
                val hit = searchControls(label, pages, engine).single { it.title.equals(label, true) }
                assertEquals("appearance", hit.page)
                assertEquals(key, hit.key)
            }
        }
    }
}
