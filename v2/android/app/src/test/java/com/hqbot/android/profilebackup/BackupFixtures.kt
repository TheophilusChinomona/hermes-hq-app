package com.hqbot.android.profilebackup

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

internal val allApprovals = Consent(access = true, remove = true, reset = true)
internal val changeTwo = """{"display":{"theme":"dark"},"toolsets":[]}""".encodeToByteArray()

internal fun file(text: String) = decodeSettings(text.encodeToByteArray())

internal inline fun expectFailure(problem: Problem, block: () -> Unit) {
    try {
        block()
        throw AssertionError("Expected " + problem.name)
    } catch (e: BackupFailure) {
        assertEquals(problem, e.problem)
        assertEquals(problem.message, e.message)
        assertNull(e.cause)
    }
}

internal fun fictionalRecord() = JSONObject(
    """
    {
      "display":{"theme":"light","personality":"concise","show_reasoning":true,"custom":"omitted-demo"},
      "agent":{"max_turns":90,"image_input_mode":"auto","service_tier":"normal","token":"omitted-demo"},
      "compression":{"threshold":0.5,"target_ratio":0.2,"protect_last_n":20,"enabled":true},
      "memory":{"memory_enabled":true,"user_profile_enabled":false,"provider":"omitted-demo"},
      "toolsets":["terminal","web","memory"],
      "platform_toolsets":{"gui":["vision"],"cli":["terminal","web"]},
      "approvals":{"mode":"manual","mcp_reload_confirm":true},
      "model":{"default":"omitted-demo","api_key":"omitted-demo"},
      "providers":{"fictional":{"api_key":"omitted-demo"}},
      "mcp_servers":{"fictional":{"args":["--key","omitted-demo"],"env":{"VAR":"omitted-demo"}}},
      "ui_meta":{"device_id":"omitted-demo"},
      "bots":["Otto","Ivy","Wren","Herald","Juno"],
      "chats":["fictional draft"],"sessions":["fictional history"]
    }
    """.trimIndent(),
)

internal fun fictionalDefaults() = JSONObject(
    """
    {
      "display":{"theme":"system","personality":"","show_reasoning":true},
      "agent":{"max_turns":90,"token":""},
      "toolsets":["web"],"model":{"api_key":""},"mcp_servers":{},
      "providers":{},"ui_meta":{},"bots":[],"chats":[],"sessions":[]
    }
    """.trimIndent(),
)

internal fun mergeForFixture(current: JSONObject, patch: JSONObject) {
    val keys = patch.keys()
    while (keys.hasNext()) {
        val key = keys.next()
        val old = current.optJSONObject(key)
        val change = patch.optJSONObject(key)
        if (old != null && change != null) mergeForFixture(old, change)
        else current.put(key, patch.get(key))
    }
}

internal class FictionalGateway(val boundProfile: String = "ivy") : ConfigRequest {
    val current = fictionalRecord()
    val defaults = fictionalDefaults()
    val calls = mutableListOf<String>()
    val writes = mutableListOf<JSONObject>()
    var active = true
    var account = "fictional-workspace"
    var profile = boundProfile
    var profiles = fictionalBots.keys.toList()
    var demo = false
    var readOnly = false
    var clock = 1_000L
    private val owner = BackupOwner(account, boundProfile, false)

    fun store(worker: CoroutineDispatcher) = ProfileBackupStore(
        boundProfile, this,
        isCurrent = { active && owner.matches(account, profile, demo, profiles) },
        readOnly = { readOnly },
        now = { clock },
        worker = worker,
    )

    var onRead: suspend (String) -> JSONObject = { path ->
        if (path == DEFAULTS) defaults else current
    }
    var onWrite: suspend (JSONObject) -> JSONObject = { patch ->
        mergeForFixture(current, patch)
        JSONObject().put("ok", true)
    }

    override suspend fun send(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        calls += "$method $path"
        assertEquals(boundProfile, profile)
        if (method == "GET") {
            assertNull(body)
            assertTrue(path == CONFIG || path == DEFAULTS)
            return onRead(path)
        }
        assertEquals("PUT", method)
        assertEquals(CONFIG, path)
        assertNotNull(body)
        val envelope = checkNotNull(body)
        assertEquals(1, envelope.length())
        val fields = envelope.getJSONObject("config")
        assertTrue(fields.length() > 0)
        writes.add(fields)
        return onWrite(fields)
    }
}

internal fun TestScope.storeFor(gateway: FictionalGateway): ProfileBackupStore =
    gateway.store(StandardTestDispatcher(testScheduler))

internal fun TestScope.demoStore(demo: FictionalBackups, id: String = "default") =
    ProfileBackupStore(id, demo, { true }, { false }, worker = StandardTestDispatcher(testScheduler))
