package com.hqbot.android.groups

import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class GroupMirrorTest {
    private fun room() = json("name" to "Proofs", "roomId" to "proofs", "revision" to 3, "omitted" to 5,
        "members" to listOf(json("name" to "ivy", "extra" to 9), json("name" to "research")),
        "log" to listOf(GroupEntry("m", 1, "Check the proofs", "one").toMirror()), "newField" to "keep")
    private fun env(record: JSONObject = room()) = json("version" to 3, "rooms" to json("id:proofs" to record),
        "deleted" to json(), "futureSetting" to 4)

    @Test fun membershipOnlyRoomsCanBeReadWithoutWriting() {
        val source = profilesWith(null, meta = json("groups" to listOf("Design team", "Two")))
        val mirror = GroupMirror(source)
        assertEquals(listOf("Design team", "Two"), mirror.records.values.map { it.room.name })
        assertTrue(mirror.records.values.all { it.room.id.isEmpty() && it.room.members.single().profile == "ivy" })
        assertEquals(0, mirror.records.values.sumOf { it.entries.size })
        assertNull(source.value("default", GROUP_META))
    }

    @Test fun legacyKeysUpgradeWithoutChangingTheLocalDraftIdentity() {
        for (version in 1..2) {
            val tombs: Any = if (version == 1) array(listOf("Old")) else json("Old" to 4)
            val legacy = json("version" to version, "deleted" to tombs,
                "rooms" to json("Launch" to json("log" to emptyList<String>()), "Other" to json("log" to emptyList<String>())))
            val mirror = GroupMirror(profilesWith(legacy, meta = json("groups" to listOf("Launch", "Old"))))
            assertTrue(mirror.writable)
            assertEquals(2, mirror.records.size)
            val old = mirror.records.values.single { it.room.name == "Launch" }
            val next = old.copy(room = old.room.copy(id = old.room.localId, name = "Launch again"))
            val built = mirror.build(old, next, 9)
            assertEquals(3L, built.count("version"))
            assertTrue(built.obj("deleted").has("name:Launch"))
            assertTrue(built.obj("deleted").has("name:Old"))
            assertTrue(built.obj("rooms").has(next.room.mirrorKey))
            assertFalse(built.obj("rooms").has("name:Launch"))
            val revived = GroupMirror(profilesWith(built))
            assertTrue(revived.writable)
            assertEquals("Launch again", revived.records.getValue(old.room.key).room.name)
        }
    }

    @Test fun mirrorPreservesUnknownKeysAndBoundsOnlyTheEditedRoom() {
        val archive = json("name" to "Archive", "roomId" to "archive", "revision" to 9, "extra" to json("present" to true))
        val data = env()
        data.obj("rooms").put("id:archive", archive)
        val mirror = GroupMirror(profilesWith(data))
        val before = mirror.records.values.single { it.room.name == "Proofs" }
        val messages = (1..19).map { GroupEntry("m$it", it.toLong(), "x".repeat(1500), "proof") }
        val saved = mirror.build(before, before.copy(entries = messages), 50)
        val result = saved.obj("rooms").obj("id:proofs")
        assertEquals("keep", result.str("newField"))
        assertEquals(4L, saved.count("futureSetting"))
        assertEquals(9L, result.rows("members").first().count("extra"))
        assertEquals(stableJson(archive), stableJson(saved.obj("rooms").obj("id:archive")))
        assertEquals(16, result.rows("log").size)
        assertEquals(8L, result.count("omitted"))
        assertTrue(result.rows("log").all { it.flag("truncated") && it.str("text").length == 1200 })
        assertTrue(mirrorSize(saved) <= 48_000)
        assertEquals(1, data.obj("rooms").obj("id:proofs").rows("log").size)
    }

    @Test fun roomPictureChangesPreserveHistoryAndEnforceMirrorLimits() = runBlocking<Unit> {
        val mirror = GroupMirror(profilesWith(env()))
        val before = mirror.records.values.single()
        val picture = "data:image/jpeg;base64,/9j/2Q=="
        val edit = before.copy(room = before.room.copy(picture = picture))
        val changed = GroupMirror(profilesWith(mirror.build(before, edit, 1)))
        val updated = changed.records.values.single()
        assertEquals(picture, updated.room.picture)
        assertEquals(before.entries.single().text, updated.entries.single().text)
        val remove = updated.copy(room = updated.room.copy(picture = null))
        assertTrue(changed.build(updated, remove, 2).obj("rooms").obj("id:proofs").isNull("image"))
        refused { mirror.build(before, before.copy(room = before.room.copy(picture = "file:///fiction")), 3) }
        refused { mirror.build(before, before.copy(room = before.room.copy(picture = picture + "A".repeat(24000))), 4) }
    }

    @Test fun sharedSizeIncludesEscapedUnicodeAndRejectsAnUnfittableEnvelope() = runBlocking<Unit> {
        assertEquals(14, mirrorSize("🎨"))
        val data = env().put("unrelated", "π".repeat(9000))
        val mirror = GroupMirror(profilesWith(data))
        val before = mirror.records.values.single()
        refused { mirror.build(before, before, 0) }
        assertEquals(9000, data.str("unrelated").length)
    }

    @Test fun tombstonesDefeatStaleLocalMembershipAndPreventIdReuse() = runBlocking<Unit> {
        val data = env()
        val original = GroupMirror(profilesWith(data))
        val record = original.records.values.single()
        val deleted = original.build(record, null, 5)
        val absent = GroupMirror(profilesWith(deleted))
        assertTrue(absent.records.isEmpty())
        refused { absent.build(null, record, 6) }
        data.obj("deleted").put("id:proofs", 10)
        assertTrue(GroupMirror(profilesWith(data, meta = json("group" to "Proofs"))).records.isEmpty())
    }

    @Test fun damagedFutureOrUnversionedDataCannotBeOverwritten() = runBlocking<Unit> {
        val duplicate = room()
        duplicate.getJSONArray("log").put(duplicate.rows("log").first().cloneJson().put("text", "changed"))
        val sources = listOf(
            profilesWith(env().put("version", 4)), profilesWith(env(duplicate)),
            profilesWith(env(room().put("revision", "2"))), profilesWith(env(room().put("revision", JSONObject.NULL))),
            profilesWith(env(room().put("holdDetection", "yes"))), profilesWith(env(), revisions = false),
            profilesWith(env(), readOnly = true), profilesWith(env(), meta = json("groups" to "wrong")),
        )
        for (source in sources) {
            val mirror = GroupMirror(source)
            assertFalse(mirror.writable)
            val only = mirror.records.values.single()
            assertTrue(only.room.readOnly)
            refused { mirror.build(only, only, 4) }
        }
    }

    @Test fun sourceScopedSeatIsNeverAdoptedAsALocalProfile() {
        val raw = room()
        raw.rows("members").first().put("sourceScoped", true).put("connectionId", "other")
        val mixed = GroupMirror(profilesWith(env(raw))).records.values.single().room
        assertTrue(mixed.members.first().remote)
        assertFalse(mixed.members.first().canDrive)
        assertFalse(mixed.editableRoster)
        assertTrue(mixed.readOnly)
    }

    @Test fun appCreationRenameMembershipAndDisbandUseExpectedRevisions() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        val created = f.repo.create(index, "Poster team", listOf("ivy", "ink"), "poster") {}
        assertFalse(created.hosted)
        val local = GroupDriver(f.repo, f.journal())
        val first = local.load(created)
        val roster = rosterFor(listOf("ink", "research"), index.bots, first.room.members)
        f.repo.editApp(first, "Poster team 2", picked = roster)
        val updated = local.load(created)
        assertEquals("Poster team 2", updated.room.name)
        assertEquals(listOf("ink", "research"), updated.room.members.map { it.profile })
        val sources = f.gateway.registry()
        fun membership(profile: String) = (sources.value(profile, BOT_META) as JSONObject).memberGroups()
        assertEquals(listOf("Studio notes"), membership("ivy"))
        assertEquals(listOf("Studio notes", "Poster team 2"), membership("ink"))
        assertEquals(listOf("Poster team 2"), membership("research"))
        f.repo.editApp(updated, disband = true)
        assertFalse(f.repo.index().rooms.any { it.id == "poster" })
        assertTrue(f.writes.isNotEmpty())
        for ((method, args) in f.writes) {
            assertEquals("profiles.configure", method)
            val key = args.obj("ui_meta").keysList().single()
            assertNotNull(args.obj("ui_meta_expected_revisions").count(key))
            assertFalse(args.has("profile"))
        }
    }

    @Test fun failedMembershipPatchOnlyRollsBackVerifiedWrites() = runBlocking<Unit> {
        val f = GroupFixture()
        val index = f.repo.index()
        f.before = { method, args ->
            if (method == "profiles.configure" && args.str("name") == "ink")
                json("applied" to json("ui_meta_conflicts" to json(BOT_META to true)))
            else null
        }
        refused { f.repo.create(index, "Another team", listOf("ivy", "ink"), "another") {} }
        val writes = f.named("profiles.configure")
        assertEquals(listOf("ivy", "ink", "ivy"), writes.map { it.str("name") })
        assertEquals(2L, writes.last().obj("ui_meta_expected_revisions").count(BOT_META))
        assertEquals(listOf("Studio notes"), (f.gateway.registry().value("ivy", BOT_META) as JSONObject).memberGroups())
        assertFalse(f.repo.index().rooms.any { it.name == "Another team" })
    }

    @Test fun legacyOnlyGatewaysAreExplicitAndNeverReceiveHostedMethods() = runBlocking<Unit> {
        val f = GroupFixture(GroupsPolicy(hosted = false))
        val index = f.repo.index()
        assertEquals("studio", index.rooms.single().id)
        val created = f.repo.create(index, "Small group", listOf("ivy", "research"), "small") {}
        assertFalse(created.hosted)
        assertTrue(f.calls.none { it.method.startsWith("groups.") })
    }

    @Test fun losingCapabilitiesBlocksEvenAppRunWrites() = runBlocking<Unit> {
        val f = GroupFixture()
        val old = f.room("studio")
        f.after = { method, _, value ->
            if (method == "groups.capabilities") value.put("read_only", true)
            value
        }
        assertTrue(f.repo.fresh(old).room.readOnly)
        refused(READ_ONLY) { f.repo.append(old, GroupEntry("a", 1, "No", "b"), true) }
        f.expectNoWrites()
    }
}
