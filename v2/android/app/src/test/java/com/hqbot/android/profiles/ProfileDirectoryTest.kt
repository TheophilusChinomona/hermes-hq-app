package com.hqbot.android.profiles

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProfileDirectoryTest {
    private val policy = ProfilePolicy("default", emptySet())

    @Test fun handlesUseTheSharedAsciiRulesAndLeaveSpaceForSuffixes() {
        for (bad in listOf(
            "", " ivy", "ivy ", "Ivy", "ivy\n", "ívÿ", "_ivy", "-ivy", "i.vy", "../ivy", "a/b",
            "%2F", "a".repeat(65), "default", "root", "test", "sudo", "hermes", "tmp", "active", "sessions", "import",
        )) assertNotNull(bad, handleProblem(bad, emptySet()))
        assertNotNull(handleProblem("ivy", setOf("IVY")))
        assertNull(handleProblem("7-a_b", emptySet()))
        val full = "a".repeat(64)
        assertNull(handleProblem(full, emptySet()))
        assertEquals("a".repeat(62) + "-3", suggestCopy(full, setOf(full, "a".repeat(62) + "-2")))
    }

    @Test fun discoverByNameHandleModelProviderAndPreviousNames() {
        val rest = JSONObject("""{"profiles":[
            {"name":"ivy","path":"/demo/ivy","skill_count":"7","display_name":"Ivy"},
            {"name":"default","path":"/demo","is_default":false,"skill_count":0},
            {"name":"wren","path":"/demo/wren","bot_title":"Wren"}
        ]}""")
        val rpc = JSONObject("""{"install_id":"fictional", "profiles":[
            {"name":"ivy","path":"/demo/ivy","model":"lab/writer-v2","provider":"studio","previous_names":["iris"],
             "ui_meta":{"hermes-bots":{"title":"Ivy Green","pinned":true,"hidden":true}},
             "ui_meta_revisions":{"hermes-bots":37}},
            {"name":"default","path":"/demo","display_name":"Otto"},
            {"name":"wren","path":"/demo/wren","provider":true,"model":4}
        ]}""")
        val directory = parseProfiles(rest, rpc)
        assertNull(directory.readOnlyReason)
        assertEquals(listOf("default", "ivy", "wren"), directory.rows.map { it.id })
        assertEquals(0, directory.rows.first().skills)
        assertTrue(directory.rows.first().primary)
        val ivy = directory.find("ivy")!!
        assertEquals("Ivy Green", ivy.title)
        assertEquals(7, ivy.skills)
        assertTrue(ivy.hidden && ivy.pinned)
        assertEquals(37L, ivy.revision)
        for (term in listOf(" green ", "@ivy", "wRiTer", "Studio", "@IRIS")) assertTrue(term, ivy.matches(term))
        assertFalse(ivy.matches("wren"))
        assertNull(directory.find("wren")!!.skills)
        assertNull(directory.find("wren")!!.choice)
    }

    @Test fun partialDuplicateMalformedAndConflictingListsStayBrowsableButLocked() {
        val good = JSONObject("""{"profiles":[{"name":"ivy","path":"/demo/ivy"}]}""")
        val cases = listOf(
            null,
            JSONObject("""{"profiles":{}}"""),
            JSONObject("""{"profiles":[null,{"name":"ivy"},7,{"name":false},{"name":"../other"}]}"""),
            JSONObject("""{"profiles":[{"name":"ivy"},{"name":"IVY","is_default":true}]}"""),
            JSONObject("""{"profiles":[{"name":"wren"}]}"""),
            JSONObject("""{"profiles":[{"name":"ivy"}],"read_only":true}"""),
            JSONObject("""{"profiles":[{"name":"ivy"}],"unfinished_deletes":[{}]}"""),
        )
        for (case in cases) {
            val directory = parseProfiles(case, good)
            assertNotNull(directory.readOnlyReason)
            assertNotNull(directory.lock(directory.find("ivy")!!, policy))
            assertNotNull(ProfileChange.Create("newbie", ProfileTemplate.Editor).problem(directory, policy))
        }
        val mismatch = parseProfiles(good, JSONObject("""{"profiles":[{"name":"ivy","path":"/other"}]}"""))
        assertNotNull(mismatch.lock(mismatch.find("ivy")!!, policy))
    }

    @Test fun unfinishedDeletionBlocksThatHandleAndDoesNotExposeServerDetails() {
        val root = JSONObject("""{"profiles":[{"name":"ivy","path":"/demo/ivy"}],
            "unfinished_deletes":[{"name":"ivy","message":"untrusted text","path":"/unrelated"},
            {"name":"old-ivy","message":"notice"},{"name":"ivy","message":"duplicate"}]}""")
        val directory = parseProfiles(root, root)
        assertEquals(setOf("ivy", "old-ivy"), directory.unfinished)
        assertNotNull(directory.lock(directory.find("ivy")!!, policy))
        assertNotNull(handleProblem("old-ivy", directory.taken(policy)))
        assertFalse(directory.toString().contains("untrusted text"))
        assertFalse(directory.toString().contains("/unrelated"))
    }

    @Test fun protectDefaultCurrentActiveBusyAndLocallyReservedBots() {
        val root = JSONObject("""{"active":"remote","profiles":[
            {"name":"default","is_default":false},{"name":"main","is_default":true},
            {"name":"remote"},{"name":"busy","canonical_session":{"id":"one","running":true}},
            {"name":"worker","worker_session":{"running":true}},{"name":"ivy","is_active":true},
            {"name":"daemon","gateway_running":true},{"name":"open"},{"name":"pending"},
            {"name":"available","previous_names":["retired"]}
        ]}""")
        val rows = root.getJSONArray("profiles")
        for (i in 0 until rows.length()) {
            val bot = rows.getJSONObject(i)
            bot.put("path", "/demo/" + bot.getString("name"))
        }
        val directory = parseProfiles(root, root)
        val local = ProfilePolicy("open", setOf("PENDING", "reserved"), setOf("cached"))
        for (bot in directory.rows) {
            if (bot.id == "available") {
                assertNull(directory.lock(bot, local))
                assertNull(ProfileChange.Delete(bot).problem(directory, local))
            } else {
                assertNotNull(bot.id, ProfileChange.Delete(bot).problem(directory, local))
                assertNotNull(bot.id, ProfileChange.Rename(bot, "free").problem(directory, local))
            }
        }
        for (id in listOf("reserved", "retired", "cached", "open")) assertNotNull(handleProblem(id, directory.taken(local)))
    }

    @Test fun noOpaqueDataOrUnsafeModelAddressBecomesATemplateOrEditableMetadata() {
        val row = JSONObject("""{"name":"ivy","path":"/demo/ivy","model":"https://local.invalid/demo",
            "provider":"studio","canonical_session":{"id":"demo-id","preview":"omitted preview"},
            "ui_meta":{"hermes-bots":{"title":"Ivy","unrecognized":"omitted field"},"unrelated":{"value":"omitted data"}},
            "ui_meta_revisions":{"hermes-bots":7}}""")
        val result = JSONObject().put("profiles", JSONArray().put(row))
        val directory = parseProfiles(result, result)
        val bot = directory.find("ivy")!!
        assertNull(bot.choice)
        assertNull(bot.editableMeta)
        assertFalse(bot.toString().contains("omitted"))
        assertNotNull(ProfileChange.Edit(bot, "Revised").problem(directory, policy))
        assertNotNull(ProfileChange.Create("new-bot", ProfileTemplate.Blank, bot).problem(directory, policy))
    }

    @Test fun neverCombineSeparateOrConflictingModelAndProviderReadings() {
        val registry = JSONObject("""{"profiles":[{"name":"ivy","provider":"studio","path":"/demo/ivy"}]}""")
        val roster = JSONObject("""{"profiles":[{"name":"ivy","model":"writer","path":"/demo/ivy"}]}""")
        assertNull(parseProfiles(registry, roster).find("ivy")!!.choice)
        val row = roster.getJSONArray("profiles").getJSONObject(0)
        row.put("provider", "elsewhere")
        assertNull(parseProfiles(registry, roster).find("ivy")!!.choice)
        row.put("provider", "studio")
        assertEquals(ModelChoice("writer", "studio"), parseProfiles(registry, roster).find("ivy")!!.choice)
        registry.getJSONArray("profiles").getJSONObject(0).put("model", "reviewer")
        assertNull(parseProfiles(registry, roster).find("ivy")!!.choice)
    }

    @Test fun blankAndUnchangedEditsCannotBeReviewedAndErasingNeedsConfirmation() {
        val directory = ProfileDemoState().directory
        val bot = directory.find("ivy")!!
        for (name in listOf("", " ", " Ivy ", "A".repeat(81), "Long\nname", "Ivy\u202e")) {
            assertNotNull(ProfileChange.Edit(bot, name).problem(directory, policy))
        }
        assertNotNull(ProfileChange.Edit(bot, description = "a".repeat(1001)).problem(directory, policy))
        assertNull(ProfileChange.Edit(bot, "New name").confirmation)
        assertEquals("Ivy @ivy", ProfileChange.Edit(bot, description = "").confirmation)
        assertEquals("Ivy @ivy", ProfileChange.Delete(bot).confirmation)
        assertEquals("Ivy @ivy", ProfileChange.Rename(bot, "leaf").confirmation)
    }
}
