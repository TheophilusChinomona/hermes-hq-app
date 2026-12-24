package com.hqbot.android.clawtheme

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

internal val exampleOwner = ThemeOwner("sample", "Wren", listOf("Wren"), false, false, true, true)
internal val exampleLocal = ThemeLocal("oc-claw", "system", ClawSkin.entries.map { it.localId }.toSet(), false)

internal fun exampleList(id: String = "tide", mode: String = "light", scope: String = "profile"): JSONObject {
    val items = JSONArray()
    for (skin in ClawSkin.entries) items.put(JSONObject().put("id", skin.id).put("source", "builtin"))
    return JSONObject().put("themes", items)
        .put("current", JSONObject().put("id", id).put("mode", mode).put("scope", scope))
}

class ThemeCatalogTest {
    private fun catalog(reply: JSONObject, local: ThemeLocal = exampleLocal) =
        ThemeCatalog.read(reply, exampleOwner, local.available)

    @Test fun advertisesOnlyTheTwoThemeMethods() {
        assertEquals(mapOf("themes.list" to "operator.read"), themeReadScopes)
        assertEquals(mapOf("themes.set" to "operator.write"), themeWriteScopes)
    }

    @Test fun matchesThePinnedBuiltInsAndModesUsingOnlyIds() {
        val ids = listOf("claw", "knot", "dash", "absolutely", "tide", "beacon", "phosphor",
            "crt", "manuscript", "rose", "miami")
        assertEquals(ids, ClawSkin.entries.map { it.id })
        for (id in ids) for (mode in listOf("light", "dark", "system")) {
            val fresh = catalog(exampleList(id, mode))
            assertEquals("oc-$id", fresh.pull(exampleLocal)?.skin?.localId)
            assertEquals(mode, fresh.current?.mode?.id)
        }
        val aliased = exampleList("oc-rose")
        aliased.getJSONArray("themes").put(ClawSkin.Rose.ordinal, JSONObject().put("id", "rose")
            .put("name", "Control UI label").put("label", "Claw"))
        assertEquals("Rosé · Light", catalog(aliased).current?.label)
        assertNull(catalog(exampleList("Rosé")).current)
    }

    @Test fun noHostOrGatewayMatchMeansNoTransfer() {
        val limited = exampleLocal.copy(available = setOf("oc-claw", "tide", "oc-new"))
        assertNull(catalog(exampleList(), limited).pull(limited))
        val unlisted = exampleList().put("themes", JSONArray().put(JSONObject().put("id", "claw")))
        assertNull(catalog(unlisted).pull(exampleLocal))
        val missingTarget = exampleList().put("themes", JSONArray().put(JSONObject().put("id", "tide")))
        assertNull(catalog(missingTarget).target(exampleLocal))
        for (id in listOf("nous", "claw", "oc-new", "oc-oc-claw", "oc-user/claw", "oc-claw ")) {
            assertNull(catalog(exampleList()).target(exampleLocal.copy(skin = id)))
        }
        assertNull(catalog(exampleList()).target(exampleLocal.copy(mode = "automatic")))
        assertNull(catalog(exampleList("claw", "system")).target(exampleLocal))
    }

    @Test fun rejectsNonBuiltInsDuplicatesAndDefinitionsEvenWhenTheyLookFamiliar() {
        for (id in listOf("user/tide", "plugin/tide", "tide.css", "https://example.com/tide", "oc-oc-tide", "new")) {
            val data = exampleList(id)
            data.getJSONArray("themes").put(JSONObject().put("id", id).put("source", "builtin")
                .put("name", "Tide").put("definition", JSONObject().put("id", "tide")))
            assertNull(catalog(data).pull(exampleLocal))
        }
        for (source in listOf("user", "plugin", "other", "", JSONObject.NULL)) {
            val data = exampleList()
            data.getJSONArray("themes").getJSONObject(ClawSkin.Tide.ordinal).put("source", source)
            assertNull(catalog(data).pull(exampleLocal))
            data.getJSONArray("themes").getJSONObject(ClawSkin.Claw.ordinal).put("source", source)
            assertNull(catalog(data).target(exampleLocal))
        }
        val duplicate = exampleList()
        duplicate.getJSONArray("themes").put(JSONObject().put("id", "oc-tide").put("source", "plugin"))
            .put(JSONObject().put("id", "tide").put("source", "builtin"))
        assertNull(catalog(duplicate).current)
        val shadow = exampleList()
        shadow.getJSONObject("current").put("source", "user")
        assertNull(catalog(shadow).pull(exampleLocal))
    }

    @Test fun missingModeKeepsTheLocalModeButAnInvalidModeIsNeverApplied() {
        val data = exampleList()
        val current = data.getJSONObject("current")
        current.remove("mode")
        assertEquals(ThemeChoice(ClawSkin.Tide, ClawMode.System), catalog(data).pull(exampleLocal))
        assertNull(catalog(data).target(exampleLocal))
        for (mode in listOf("auto", "Dark", 1, false, JSONObject.NULL)) {
            current.put("mode", mode)
            assertNull(catalog(data).pull(exampleLocal))
        }
    }

    @Test fun onlyAnExplicitPersonalScopeCanBeReviewed() {
        for (scope in listOf("gateway", "admin", "unknown", "User", "", JSONObject.NULL, true)) {
            val data = exampleList()
            data.getJSONObject("current").put("scope", scope)
            assertNull(catalog(data).target(exampleLocal))
            assertEquals(ClawSkin.Tide, catalog(data).pull(exampleLocal)?.skin)
        }
        val omitted = exampleList()
        omitted.getJSONObject("current").remove("scope")
        assertNull(catalog(omitted).target(exampleLocal))
        for (scope in listOf("user", "profile")) {
            assertEquals(exampleLocal.selected(), catalog(exampleList(scope = scope)).target(exampleLocal))
        }
    }

    @Test fun scopeGrantsAndAccountEvidenceAreCheckedSeparately() {
        val owner = exampleOwner
        for (limited in listOf(owner.copy(canSet = false), owner.copy(readOnly = true),
            owner.copy(profiles = emptyList()), owner.copy(profiles = listOf("Wren", "wren")))) {
            assertTrue(limited.readable)
            assertFalse(limited.writable)
        }
        for (invalid in listOf(owner.copy(account = ""), owner.copy(profile = ""),
            owner.copy(canList = false), owner.copy(profile = "Other"))) {
            assertFalse(invalid.readable)
            assertFalse(invalid.writable)
        }
        for (key in listOf("accountId", "gatewayAccountId", "profile", "profileId", "agentId")) {
            assertThrows(IllegalStateException::class.java) { catalog(exampleList().put(key, "other")) }
            val data = exampleList()
            data.getJSONObject("current").put(key, "other")
            assertThrows(IllegalStateException::class.java) { catalog(data) }
        }
    }

    @Test fun neitherTheSavedDescriptorNorAnErrorProvesTheActiveSelection() {
        val intended = checkNotNull(exampleLocal.selected())
        val reply = exampleList().put("theme", JSONObject().put("id", "claw").put("mode", "system"))
        assertFalse(exampleOwner.acknowledges(reply, intended, ThemeScope.Profile))
        reply.remove("current")
        assertFalse(exampleOwner.acknowledges(reply, intended, ThemeScope.Profile))
        for (bad in listOf(exampleList().put("ok", false), exampleList().put("error", "offline"),
            exampleList().put("status", "denied"), exampleList().put("deliveryUncertain", true),
            exampleList().put("themes", JSONObject()))) {
            assertThrows(IllegalStateException::class.java) { catalog(bad) }
        }
    }
}
