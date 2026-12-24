package com.hqbot.android.groups

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue

/** A recording, purely in-process fake. There are no Android objects, credentials or sockets. */
internal class GroupFixture(
    policy: GroupsPolicy = GroupsPolicy(),
    val sample: GroupDemo = GroupDemo { 1_790_000_000_000L },
) {
    data class Call(val method: String, val args: JSONObject)
    var connected = true
    val calls = mutableListOf<Call>()
    var before: (String, JSONObject) -> JSONObject? = { _, _ -> null }
    var after: (String, JSONObject, JSONObject) -> JSONObject = { _, _, value -> value }
    val transport = GroupRpc { method, args ->
        calls += Call(method, args.cloneJson())
        val value = before(method, args) ?: sample.call(method, args)
        after(method, args, value)
    }
    val gateway = GroupGateway(sample.profiles, policy, transport) { connected }
    val repo = GroupRepository(gateway)
    val hosted get() = repo.hosted
    val writes get() = calls.filterNot { it.method in setOf("profiles.list", "groups.capabilities", "groups.list",
        "groups.state", "groups.log", "config.get", "session.resume", "session.list") }
    fun named(method: String) = calls.filter { it.method == method }.map { it.args }
    suspend fun room(id: String) = repo.index().rooms.single { it.id == id }
    suspend fun open(id: String) = hosted.load(room(id), refresh = true)
    suspend fun journal(key: String = "fiction") = GroupJournal(sample.storage, key).also { it.open() }
    fun expectNoWrites() = assertTrue(writes.joinToString { it.method }, writes.isEmpty())
}

internal suspend fun refused(expected: String? = null, action: suspend () -> Unit) {
    try {
        action()
    } catch (e: GroupProblem) {
        if (expected != null) assertEquals(expected, e.words)
        return
    }
    throw AssertionError("Expected this group action to stop before writing")
}

internal fun profilesWith(
    envelope: JSONObject?, revisions: Boolean = true, meta: JSONObject = json(),
    readOnly: Boolean = false,
): GroupProfiles {
    val ids = listOf("default", "ivy", "research", "ink")
    val bots = ids.map { id ->
        val fields = json(BOT_META to if (id == "ivy") meta else json("title" to id))
        if (id == "default" && envelope != null) fields.put(GROUP_META, envelope)
        json("name" to id, "path" to "/fiction/$id", "ui_meta" to fields,
            "ui_meta_revisions" to if (revisions) json(GROUP_META to 7, BOT_META to 2) else null)
    }
    return GroupProfiles.read(json("profiles" to bots, "install_id" to "sample", "read_only" to readOnly), ids, GroupsPolicy())
}
