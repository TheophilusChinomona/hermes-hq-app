package com.hqbot.android

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class MessageColorsTest {
    private val ivy = "hqn.botMessageColour.{account}.ivy"
    private val otto = "hqn.botMessageColour.{account}.default"
    private val colors = SharedDoc.SETTINGS

    @Test fun choicesAndProfileTokensMatchAppleAndDoNotEncodeAnAccountName() {
        val preferences = obj("bubble" to "botFace", BOT_MESSAGE_COLORS to obj("ivy" to "face",
            "default" to "#abcdEF", "wren" to "blue", "old" to "other", "api-key" to "pink",
            "constructor" to "orange", "bad{account}" to "red"))
        val projection = colors.project(preferences)
        assertEquals(4, projection.length())
        assertEquals("botFace", projection.get(MESSAGE_COLOR_WIRE))
        assertEquals("#abcdEF", projection.get(otto))
        assertEquals("blue", projection.get("hqn.botMessageColour.{account}.wren"))
        assertEquals("face", projection.get(ivy))
        val sent = colors.reconcile(null, projection, null, 200).update!!
        assertEquals("face", sent.child("data").child(ivy).child("v").getString("s"))
        val received = colors.reconcile(null, JSONObject(), sent, 201)
        assertNull(received.update)
        val other = obj("account" to "different", BOT_MESSAGE_COLORS to obj("api-key" to "red"))
        colors.adopt(other, received.value)
        assertEquals("different", other.get("account"))
        assertEquals("face", other.child(BOT_MESSAGE_COLORS).getString("ivy"))
        assertEquals("red", other.child(BOT_MESSAGE_COLORS).getString("api-key"))
    }

    @Test fun independentConcurrentChangesMergeAndReturningToAppWritesATombstone() {
        val base = obj(ivy to "blue", otto to "pink")
        val original = colors.reconcile(null, base, null, 50).update!!
        val theirs = colors.reconcile(base, base.copyObject().put(otto, "green"), original, 51).update!!
        val local = base.copyObject().apply { remove(ivy) }
        val synced = colors.reconcile(base, local, theirs, 52)
        assertFalse(synced.value.has(ivy))
        assertEquals("green", synced.value.get(otto))
        assertTrue(synced.update!!.child("data").child(ivy).isNull("v"))
        val after = colors.reconcile(synced.value, synced.value, synced.update, 53)
        assertNull(after.update)
        assertTrue(sameJson(after.value, synced.value))
    }

    @Test fun invalidOrForeignKeysCannotAddBotDefaultsOrOverwriteForeignContent() {
        val values = obj(ivy to obj("at" to 7, "v" to obj("s" to "botFace")),
            "hqn.botMessageColour.actual-account.default" to obj("v" to obj("s" to "indigo")),
            "hqn.botMessageColour.{account}.token" to obj("v" to obj("s" to "teal")),
            MESSAGE_COLOR_WIRE to obj("v" to obj("s" to "#f00")))
        val doc = obj("v" to 1, "at" to 7, "data" to values)
        val result = colors.reconcile(null, obj(ivy to "red", otto to "orange"), doc, 10)
        assertEquals(1, result.value.length())
        assertEquals("orange", result.value.get(otto))
        assertTrue(sameJson(values.get(ivy), result.update!!.child("data").get(ivy)))
    }

    @Test fun customAndFaceColorsAreLegibleAcrossAllThemes() {
        val choices = messageColors.keys + setOf("face", "botFace", "#000000", "#FFFFFF", "#09E89C", "#E3CABC")
        for (skin in skins) for (dark in listOf(false, true)) for (high in listOf(false, true)) {
            val palette = skin.colors(dark, false).readable(high)
            for (choice in choices) {
                val tones = if (choice == "face") hqTones + listOf("paper", "unknown") else listOf("ink")
                for (tone in tones) {
                    val (fill, text) = checkNotNull(bubblePaint(choice, tone, palette, high))
                    assertTrue(listOf(skin.id, choice, tone, high).toString(),
                        fill.skinContrast(text) >= if (high) 7.0 else 4.5)
                    if (choice != "graphite" && tone !in setOf("paper", "unknown")) assertEquals(0xffffff, text)
                }
            }
        }
    }

    @Test fun invalidValuesDoNotInventAnOverride() {
        for (bad in listOf("app", "", "#fff", "#00000000", "#ffxxgg", "orange ", true, 4, JSONObject.NULL)) {
            assertNull(messageChoice(bad, false))
            assertNull(messageChoice(bad, true))
        }
        assertNull(messageChoice("botFace", false))
        assertNull(messageChoice("face", true))
    }

    @Test fun perChatAndPerBotFollowPrecedenceRenameAndRemoval() {
        val thread = threadKey("ivy", "room")
        val prefs = obj("bubble" to "indigo", BOT_MESSAGE_COLORS to obj("ivy" to "face", "wren" to "red"))
        assertEquals("face", prefs.messageColor("ivy", thread, "indigo"))
        assertEquals("indigo", prefs.messageColor("otto", thread, "indigo"))
        prefs.put(THREAD_BACKGROUNDS, obj(thread to obj("source" to "chats", "bubble" to "teal")))
        assertEquals("teal", prefs.messageColor("ivy", thread, "indigo"))
        val renamed = prefs.rebindProfile("ivy", "studio")
        assertEquals("face", renamed.messageColor("studio", "", "indigo"))
        assertEquals("indigo", renamed.messageColor("ivy", "", "indigo"))
        assertEquals("indigo", renamed.rebindProfile("studio", null).messageColor("studio", "", "indigo"))
        assertEquals("red", renamed.messageColor("wren", "", "indigo"))
        assertFalse(renamed.resetAppearance().has(BOT_MESSAGE_COLORS))
    }
}
