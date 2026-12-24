package com.hqbot.android.modelpolicies

import com.hqbot.android.HqApi
import org.json.JSONArray
import org.json.JSONObject

internal fun HqApi.policyOwner() = Owner(accountId, profile, demo)

private fun unpack(value: Any?, depth: Int = 0): Any? {
    ensure(depth < 48)
    return when {
        value == null || value === JSONObject.NULL -> null
        value is JSONObject -> buildMap<String, Any?> {
            val keys = value.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                put(key, unpack(value.get(key), depth + 1))
            }
        }
        value is JSONArray -> List(value.length()) { unpack(value.get(it), depth + 1) }
        value is String || value is Boolean || value is Number -> value
        else -> problem(UNREADABLE)
    }
}
private fun pack(value: Any?): Any = when (value) {
    null -> JSONObject.NULL
    is Map<*, *> -> JSONObject().apply { value.fields().forEach { (k, v) -> put(k, pack(v)) } }
    is List<*> -> JSONArray().apply { value.forEach { put(pack(it)) } }
    is String, is Number, is Boolean -> value
    else -> problem(UNREADABLE)
}

/** Optional hook for the parent's chat and default-model menus. Pass the result
 * of profiles.list with include_sessions=false for the current gateway.
 * A missing or unreadable document leaves every original choice visible. */
fun modelMenusFromProfiles(profiles: JSONObject): ModelMenus = try {
    val row = ownerRow(unpack(profiles).fields())
    readMenus(syncDocument(row, MENU_DOC).data).menus
} catch (_: Exception) {
    ModelMenus()
}

internal class HqPolicyWire(private val latest: () -> HqApi) : PolicyWire {
    override val owner get() = latest().policyOwner()
    override val profiles get() = latest().profiles
    private val initial = owner

    private fun current(): HqApi = latest().also {
        ensure(!it.demo && it.policyOwner() == initial, WRONG_BOT)
    }

    override suspend fun request(path: String, method: String, body: Fields?, profile: String): Fields {
        val api = current()
        ensure(profile in api.profiles && validProfile(profile), WRONG_BOT)
        val result = api.request(path, method, body?.let { pack(it) as JSONObject }, profile)
        current()
        return unpack(result).fields()
    }

    override suspend fun rpc(method: String, params: Fields): Fields {
        ensure(method == ROSTER || method == CONFIGURE)
        val result = current().rpc(method, pack(params) as JSONObject)
        current()
        return unpack(result).fields()
    }
}
