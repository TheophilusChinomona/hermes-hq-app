package com.hqbot.android.clawimport

import com.hqbot.android.HqApi
import java.security.MessageDigest
import java.util.Base64
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

internal const val AGENTS = "agents.list"
internal const val PLAN = "migrations.memory.plan"
internal const val IMPORT = "migrations.memory.apply"
internal const val PREVIEW = "memory.sessionBackfill.preview"
internal const val BACKFILL = "memory.sessionBackfill.apply"
internal const val ROLLBACK = "memory.sessionBackfill.rollback"
internal const val READ_FILE = "agents.workspace.get"
internal const val SEARCH = "memory.search"

// Requirements for the host's existing grants. The route still opens on PLAN or PREVIEW.
// OpenClawFrame.sessionReadMethods, electron/claw/{migration,memory}.ts and ClawRoutes.kt.
internal val importScopes: Map<String, String> = mapOf(
    AGENTS to "operator.sessions.read",
    PLAN to "operator.admin",
    IMPORT to "operator.admin",
    PREVIEW to "operator.admin",
    BACKFILL to "operator.admin",
    ROLLBACK to "operator.admin",
    READ_FILE to "operator.read",
    SEARCH to "operator.read",
)

internal val importMutations: Set<String> = setOf(IMPORT, BACKFILL, ROLLBACK)

internal const val MAX_FILES = 500
internal const val BATCH_DAYS = 14
internal const val MAX_BATCHES = 100

internal enum class Problem(val description: String) {
    Access("Access changed. Check the active gateway, agent and permissions."),
    Target("The gateway returned a different destination. Refresh and review the agent again."),
    Incomplete("The gateway returned incomplete information. Refresh to check again."),
    Changed("The plan or preview changed. Refresh and review it again before applying."),
    Roster("The agent list changed. Choose the destination again."),
    Withheld("The gateway marked this information as private. It can’t be used for this import."),
    Dates("Choose a start date on or before the end date."),
    Selection("Select between 1 and 500 eligible files from one source."),
    Timeout("OpenClaw took too long to respond. Check the connection."),
    Connection("Couldn’t reach OpenClaw. Check the connection and refresh."),
    Search("Enter a short search term without private information."),
    Missing("The destination file couldn’t be verified. Check its path in Memory."),
}

internal class ImportFailure(val reason: Problem) : Exception()

internal fun requireImport(valid: Boolean, problem: Problem = Problem.Incomplete) {
    if (!valid) throw ImportFailure(problem)
}

// Bind a page to the signed-in identity and the host's original roster, independently
// of the agent chosen inside the page. Never substitute the gateway's default agent.
internal data class ImportOwner(
    val account: String,
    val profile: String,
    val roster: Set<String>,
    val demo: Boolean,
) {
    constructor(api: HqApi) : this(api.accountId, api.profile, api.profiles.toSet(), api.demo)

    fun matches(api: HqApi): Boolean = account.isNotBlank() && profile in roster && agentId(profile) &&
        account == api.accountId && profile == api.profile && demo == api.demo && roster == api.profiles.toSet()
}

private val agentPattern = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,127}")
private val reserved = setOf("constructor", "toString", "valueOf", "isPrototypeOf",
    "toLocaleString", "hasOwnProperty", "propertyIsEnumerable")
internal fun agentId(value: String): Boolean = value.matches(agentPattern) && value !in reserved &&
    visible(value) == value

internal fun agentParams(agent: String): JSONObject = JSONObject().put("agentId", agent)
internal fun planParams(agent: String, overwrite: Boolean): JSONObject = agentParams(agent).apply {
    if (overwrite) put("overwrite", true)
}

// Display only bounded, plain fields. Never render an exception, a raw response, an
// idempotency key or a fingerprint. Hide a suspicious line before shortening it.
private val controls = Regex("""[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\uFFFD]""")
private val secret = Regex(
    """(?i)(?:\b(?:password|passwd|passphrase|cookie|authorization|credentials?|bearer|""" +
        """(?:api|private|access|signing|client)[ _-]?key|(?:setup|pairing|login)[ _-]?code|""" +
        """(?:auth|access|refresh|session|device|bootstrap)?[ _-]?token|secret)\b|-----BEGIN|""" +
        """\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|eyJ|AKIA|AIza)[a-z0-9_.+-]{5,}|""" +
        """[a-z0-9_+=-]{40,}|://|www\.|[^\s@]+@[^\s@]+|[?&#][^\s=?#&]+=|__OPENCLAW_)""",
)
internal fun visible(value: String?, max: Int = 512): String? {
    if (value == null || value.length > max || value.isBlank() || controls.containsMatchIn(value) ||
        secret.containsMatchIn(value) || value.trimStart().startsWith("{") || value.trimStart().startsWith("[{")
    ) return null
    return value.trim()
}

internal fun JSONObject.text(name: String): String? = visible(opt(name) as? String)
internal fun JSONObject.wire(name: String): String? = (opt(name) as? String)?.takeIf {
    it.isNotBlank() && it.length <= 2048 && it == it.trim() && !controls.containsMatchIn(it)
}

internal fun JSONObject.flag(name: String): Boolean? {
    if (isNull(name)) return null
    return opt(name) as? Boolean ?: throw ImportFailure(Problem.Incomplete)
}

internal fun JSONObject.count(name: String): Int? {
    if (isNull(name)) return null
    val value = (opt(name) as? Number)?.toDouble() ?: throw ImportFailure(Problem.Incomplete)
    requireImport(value in 0.0..Int.MAX_VALUE.toDouble() && value % 1.0 == 0.0)
    return value.toInt()
}

internal fun JSONObject.rows(name: String, max: Int, required: Boolean = false): List<JSONObject> {
    if (!required && isNull(name)) return emptyList()
    val array = optJSONArray(name) ?: throw ImportFailure(Problem.Incomplete)
    requireImport(array.length() <= max)
    return List(array.length()) { array.optJSONObject(it) ?: throw ImportFailure(Problem.Incomplete) }
}

internal fun JSONObject.strings(name: String, limit: Int = 32): List<String> {
    val array = optJSONArray(name) ?: return emptyList()
    return List(minOf(array.length(), limit)) { visible(array.opt(it) as? String) ?: "Content hidden" }
}

private val protectedFlags = listOf("isSensitive", "sensitive", "private", "isPrivate", "isSecret",
    "redacted", "isRedacted", "withheld", "hidden", "isHidden", "protected", "requiresApproval",
    "internal", "isInternal", "isProtected", "masked", "isMasked", "isWithheld", "confidential",
    "isConfidential", "doNotShare", "secretStore", "secretStoreExisting")
private val protectedKinds = setOf("private", "sensitive", "secret", "hidden", "withheld", "redacted",
    "internal", "protected", "credential", "credentials", "approval", "restricted", "confidential")

internal fun JSONObject.withheld(): Boolean =
    protectedFlags.any { !isNull(it) && opt(it) != false } ||
        listOf("visible", "public", "canView").any { !isNull(it) && opt(it) != true } ||
        listOf("visibility", "sensitivity", "classification", "type", "kind").any {
            (opt(it) as? String)?.trim()?.lowercase(Locale.ROOT) in protectedKinds
        }

internal fun JSONObject.checkReply() {
    requireImport(!withheld(), Problem.Withheld)
    requireImport(isNull("error") && flag("ok") != false && flag("success") != false &&
        flag("applied") != false && flag("stale") != true &&
        text("status")?.lowercase(Locale.ROOT) !in setOf("failed", "error", "denied", "rejected", "cancelled",
            "canceled", "pending", "queued", "accepted", "running"))
}

private val agentFields = listOf("agentId", "requestedAgentId", "effectiveAgentId", "targetAgentId",
    "destinationAgentId", "profileId", "profile")

/** Check identities on nested items, details, per-day totals and search hits as well as the envelope. */
internal fun JSONObject.checkTarget(owner: ImportOwner, agent: String) {
    fun visit(node: Any?, depth: Int) {
        requireImport(depth <= 20)
        when (node) {
            is JSONObject -> {
                requireImport(!node.withheld(), Problem.Withheld)
                val scope = (node.opt("agentScope") as? String)?.trim()?.lowercase(Locale.ROOT)
                requireImport(agentFields.all { node.isNull(it) || node.opt(it) == agent } &&
                    (node.isNull("accountId") || node.opt("accountId") == owner.account) &&
                    (node.isNull("agentScope") || !scope.isNullOrEmpty() && scope !in setOf("all", "global", "*")),
                    Problem.Target)
                if (!node.isNull("agentIds")) {
                    val ids = node.optJSONArray("agentIds")
                    requireImport(ids != null && ids.length() == 1 && ids.opt(0) == agent, Problem.Target)
                }
                for (field in listOf("key", "sessionKey")) {
                    val key = node.opt(field) as? String ?: continue
                    requireImport(!key.startsWith("agent:") || key.startsWith("agent:$agent:"), Problem.Target)
                }
                if (!node.isNull("agents")) {
                    val agents = node.rows("agents", 1)
                    requireImport(agents.all { (it.opt("agentId") ?: it.opt("id")) == agent }, Problem.Target)
                }
                node.keys().forEach { visit(node.opt(it), depth + 1) }
            }
            is JSONArray -> for (index in 0 until node.length()) visit(node.opt(index), depth + 1)
        }
    }
    visit(this, 0)
}

// Equality covers unshown fields too (including extra sample lines). Sort object keys
// so reordering JSON properties alone does not invalidate an otherwise identical review.
internal fun revision(raw: Any?): String {
    val digest = MessageDigest.getInstance("SHA-256")
    fun append(text: String) {
        digest.update(text.toByteArray(Charsets.UTF_8))
        digest.update(0.toByte())
    }
    fun visit(value: Any?) {
        when (value) {
            is JSONObject -> {
                append("{")
                value.keys().asSequence().sorted().forEach { key ->
                    append(JSONObject.quote(key))
                    visit(value.opt(key))
                }
                append("}")
            }
            is JSONArray -> {
                append("[")
                for (i in 0 until value.length()) visit(value.opt(i))
                append("]")
            }
            is String -> append(JSONObject.quote(value))
            else -> append(value.toString())
        }
    }
    visit(raw)
    return Base64.getEncoder().encodeToString(digest.digest())
}
