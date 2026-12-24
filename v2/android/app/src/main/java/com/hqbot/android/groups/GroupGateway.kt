package com.hqbot.android.groups

import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import org.json.JSONObject

/** HqApi.rpc normally uses Hermes /api/ws. A canonical-only transport must opt in to its
 * different session creation, prompt admission and interruption fields. */
enum class GroupSessionProtocol { Mobile, Canonical, Unavailable }

/** Optional host input through LocalGroupsPolicy. Change connectionKey on sign-in, reconnect or
 * account replacement. The parent should also enforce its write permission at RPC dispatch. */
data class GroupsPolicy(
    val readOnly: Boolean = false,
    val connectionKey: String = "",
    val sessions: GroupSessionProtocol = GroupSessionProtocol.Mobile,
    val hosted: Boolean = true,
    val profileApprovalModes: Boolean = false,
)

internal fun interface GroupRpc {
    suspend fun call(method: String, params: JSONObject): JSONObject
}

internal class MissingGroupMethod : Exception()
internal class MissingGroupSession : Exception()

private fun missingMethod(message: String) = Regex(
    """(?i)(?:\b(?:unknown method|method not found|no such method|unsupported method)\b|(?<!\d)-32601(?!\d))"""
).containsMatchIn(message)

private fun missingSession(message: String) =
    Regex("""(?i)(?:\b4007\b|\bsession not found\b|\b4001\b.*\bnot_found\b)""").containsMatchIn(message)

// A single reviewed action can involve several RPCs. Check the binding on BOTH sides of
// every suspension so a result from the previous account can never authorize the next call.
internal class GroupGateway(
    val profiles: List<String>, val policy: GroupsPolicy, private val transport: GroupRpc,
    private val connection: () -> Any? = { null },
    private val isCurrent: () -> Boolean = { true },
) {
    private val changes = Mutex()
    private var closed = false
    private var install: String? = null
    private var reviewedConnection: Any? = null
    fun close() { closed = true }
    suspend fun guard() {
        currentCoroutineContext().ensureActive()
        requireGroup(!closed && isCurrent() &&
            (reviewedConnection == null || reviewedConnection === connection()), SCOPE_CHANGED)
    }
    suspend fun <T> changing(action: suspend () -> T): T {
        guard()
        requireGroup(!policy.readOnly, READ_ONLY)
        requireGroup(changes.tryLock(), "Wait for the previous group action.")
        try {
            reviewedConnection = connection()
            return action()
        } finally {
            reviewedConnection = null
            changes.unlock()
        }
    }

    suspend fun call(method: String, params: JSONObject = JSONObject(), profile: String = ""): JSONObject {
        guard()
        requireGroup(!params.has("profile"), SCOPE_CHANGED)
        if (method !in setOf("profiles.list", "profiles.configure")) {
            requireGroup(profile.profileId() && profile in profiles, SCOPE_CHANGED)
            params.put("profile", profile)
        }
        val reading = method in setOf("groups.capabilities", "groups.list", "groups.state", "groups.log",
            "profiles.list", "config.get", "session.resume", "session.list")
        requireGroup(reading || !policy.readOnly, READ_ONLY)
        val result = try {
            transport.call(method, params)
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (error: Exception) {
            guard()
            val code = (error as? com.hqbot.android.GatewayError)?.code
            if (reading && code == -32601) throw MissingGroupMethod()
            if (method == "session.resume" && code == 4007) throw MissingGroupSession()
            val message = error.message.orEmpty()
            if (reading && missingMethod(message)) throw MissingGroupMethod()
            if (method == "session.resume" && missingSession(message)) throw MissingGroupSession()
            throw error
        }
        guard()
        val error = result.optJSONObject("error")
        if (reading && error?.optInt("code") == -32601) throw MissingGroupMethod()
        if (method == "session.resume" && (error?.optInt("code") == 4007 ||
            error?.optInt("code") == 4001 && error?.str("message") == "not_found")) throw MissingGroupSession()
        requireGroup(result.opt("ok") != false && result.opt("success") != false &&
            (result.isNull("error") || result.opt("error") == false || result.opt("error") == ""),
            if (reading) INVALID else UNCONFIRMED)
        return result
    }

    suspend fun registry(): GroupProfiles {
        val data = GroupProfiles.read(call("profiles.list", json("include_sessions" to false)), profiles, policy)
        requireGroup(install == null || install == data.install, SCOPE_CHANGED)
        install = data.install
        return data
    }

    suspend fun capabilities(owner: String): GroupFeatures {
        if (!policy.hosted) return GroupFeatures(absent = true, readOnly = policy.readOnly)
        val raw = try {
            call("groups.capabilities", profile = owner)
        } catch (_: MissingGroupMethod) {
            return GroupFeatures(absent = true, readOnly = policy.readOnly)
        }
        val methods = raw.strings("methods")
        val seats = if (raw.isNull("seatable_profiles")) null else raw.strings("seatable_profiles").toSet()
        val valid = raw.opt("driver") is Boolean && raw.optJSONArray("methods") != null &&
            raw.items("methods").size == methods.size && (seats == null ||
            raw.optJSONArray("seatable_profiles") != null && raw.items("seatable_profiles").all { it is String })
        return GroupFeatures(raw.flag("driver"), methods.toSet(), seats, policy.readOnly || raw.locked() || !valid,
            (raw.count("max_log_limit") ?: 180L).coerceIn(1, 180).toInt(), raw.str("authority_gateway_id"),
            known = valid)
    }

    companion object {
        fun live(api: HqApi, policy: GroupsPolicy, current: () -> HqApi, active: () -> Boolean): GroupGateway {
            val account = api.accountId
            val selected = api.profile
            val profiles = (api.profiles + selected).filter { it.profileId() }.distinct()
            requireGroup(!api.demo && account.isNotBlank() && selected in profiles, SCOPE_CHANGED)
            return GroupGateway(profiles, policy, GroupRpc { method, params ->
                current().rpc(method, params)
            }, connection = { if (policy.connectionKey.isEmpty()) current() else policy.connectionKey }) {
                val now = current()
                active() && !now.demo && now.accountId == account && now.profile == selected &&
                    (now.profiles + now.profile).filter { it.profileId() }.toSet() == profiles.toSet()
            }
        }
    }
}

internal class GroupProfiles private constructor(
    val rows: Map<String, JSONObject>, val bots: List<GroupBot>, val owner: String, val install: String,
    val readOnly: Boolean, val valid: Boolean,
) {
    val primary get() = rows[owner] ?: refuse(INVALID)
    fun bot(name: String) = bots.singleOrNull { it.profile == name }
    fun revision(name: String, key: String): Long? {
        val revs = rows[name]?.optJSONObject("ui_meta_revisions") ?: return null
        return if (revs.has(key)) revs.count(key) else 0
    }
    fun value(name: String, key: String) = rows[name]?.optJSONObject("ui_meta")?.opt(key)
    val writable get() = !readOnly && valid && bot(owner)?.readOnly == false && revision(owner, GROUP_META) != null

    companion object {
        fun read(value: JSONObject, visible: List<String>, policy: GroupsPolicy): GroupProfiles {
            val all = value.strictRows("profiles")
            val rows = all.associateBy { it.str("name") }
            val install = value.str("install_id")
            val owner = if ("default" in rows) "default" else all.singleOrNull { it.flag("is_default") }?.str("name").orEmpty()
            val valid = rows.size == all.size && rows.keys.all { it.profileId() } && owner in visible &&
                all.all { it.isNull("ui_meta") || it.optJSONObject("ui_meta") != null }
            val bots = rows.mapNotNull { (name, row) ->
                if (name !in visible || !name.profileId()) return@mapNotNull null
                val meta = row.obj("ui_meta").obj(BOT_META)
                val display = meta.str("title").trim().ifEmpty { row.str("display_name").trim() }
                    .ifBlank { if (name == "default") "Hermes" else name }
                GroupBot(name, display, digest(install, name, row.str("path"), row.str("profile_id")),
                    meta.flag("hidden") || row.flag("hidden"), row.locked() || meta.locked(),
                    row.strings("previous_names") + row.str("display_name"))
            }
            return GroupProfiles(rows, bots, owner, install, policy.readOnly || value.locked(), valid)
        }
    }
}
