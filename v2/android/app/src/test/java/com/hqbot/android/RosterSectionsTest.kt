package com.hqbot.android

import com.hqbot.android.botsections.PINNED_SECTION
import com.hqbot.android.botsections.SectionRow
import com.hqbot.android.botsections.botSections
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class RosterSectionsTest {
    private fun profile(meta: JSONObject) = obj("name" to "ivy",
        "ui_meta" to obj("hermes-bots" to meta), "ui_meta_revisions" to obj())

    @Test fun legacyDesktopPinAndNativeUnpinHaveDifferentResolvedStates() {
        val meta = obj("sectionId" to PINNED_SECTION, "sectionName" to "Pinned")
        val legacy = Bot.parse(profile(meta))!!
        assertTrue(legacy.pinned)
        assertEquals("", legacy.section)
        assertFalse(Bot.parse(profile(meta.put("pinnedFrom", JSONObject.NULL)))!!.pinned)
        val home = obj("id" to "g", "name" to "Gallery")
        val unpinned = Bot.parse(profile(meta.put("pinnedFrom", home)))!!
        assertFalse(unpinned.pinned)
        assertEquals("Gallery", unpinned.section)
        assertEquals("g", unpinned.sectionId)
        val pinned = Bot.parse(profile(meta.put("pinned", true)))!!
        assertEquals(pinned.membership(), Bot.parse(pinned.json())!!.membership())
        val row = botSections(listOf(pinned.membership()), obj()).first()
        assertEquals(SectionRow("g", "Gallery", listOf("ivy")), row)
    }

    @Test fun movingPinnedThroughAppearanceKeepsDesktopPinAndPreviousMetadata() {
        val row = profile(obj("sectionId" to PINNED_SECTION, "sectionName" to "Pinned",
            "pinned" to true, "extra" to 42))
        val before = Bot.parse(row)!!
        val write = appearanceWrite(row, before, before.copy(section = "Gallery"))
        val patch = write.body.child("ui_meta").child("hermes-bots")
        assertEquals(PINNED_SECTION, patch.text("sectionId"))
        assertEquals(42, patch.optInt("extra"))
        assertTrue(patch.optBoolean("pinned"))
        assertEquals("Gallery", patch.child("pinnedFrom").text("name"))
        assertFalse(row.child("ui_meta").child("hermes-bots").has("pinnedFrom"))
    }

    @Test fun collapsedSectionsUseStableIdsIncludingAfterRenameAndAcceptOlderNames() {
        val row = SectionRow("a", "Studio", listOf("ivy"))
        val after = row.toggle(listOf("Writing"))
        assertEquals("section:a", after.getString(1))
        assertEquals(row.collapseKey, row.copy(name = "Gallery").collapseKey)
        assertEquals("Writing", row.toggle(listOf("Writing", "Studio")).getString(0))
        assertEquals(0, row.toggle(listOf("Studio", row.collapseKey)).length())
    }
}
