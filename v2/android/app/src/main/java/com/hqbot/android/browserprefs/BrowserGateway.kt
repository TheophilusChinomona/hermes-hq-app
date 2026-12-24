package com.hqbot.android.browserprefs

import com.hqbot.android.HqApi
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject
import java.util.Locale

private const val ADD_ON = "/api/plugins/hermes-hq-browser"
private const val CONFIG = "/api/config"

internal class BrowserAddressRevision(value: String) {
    private val digest = java.security.MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
    override fun equals(other: Any?) = other is BrowserAddressRevision && digest.contentEquals(other.digest)
    override fun hashCode() = digest.contentHashCode()
    override fun toString() = "[private]"
}

internal data class BrowserScope(
    val account: String,
    val current: String,
    val bots: List<String>,
    val demo: Boolean,
    val readOnly: Boolean = false,
) {
    constructor(api: HqApi) : this(
        api.accountId, api.profile, browserBots(api.profile, api.profiles), api.demo, api.readOnly,
    )
}

internal class BrowserGateway(
    private val scope: BrowserScope,
    private val currentScope: () -> BrowserScope,
    private val request: suspend (String, String, JSONObject?, String) -> JSONObject,
) : BrowserPreferences {
    constructor(scope: BrowserScope, active: () -> HqApi) : this(
        scope, { BrowserScope(active()) },
        { path, method, body, bot ->
            val api = active()
            check(BrowserScope(api) == scope)
            api.request(path, method, body, bot)
        },
    )

    private suspend fun checkScope(bot: String) {
        currentCoroutineContext().ensureActive()
        check(!scope.demo && scope.account.isNotBlank() && scope == currentScope())
        check(validBot(bot) && bot in scope.bots)
    }

    override suspend fun read(bot: String): BrowserReport = coroutineScope {
        checkScope(bot)
        suspend fun get(path: String, owner: String = bot): JSONObject? {
            checkScope(bot)
            val response = tryRead { request(path, "GET", null, owner) }
            checkScope(bot)
            return response?.takeIf { it.opt("ok") != false && it.isNull("error") }
        }

        // /health and /cloud belong to the gateway. /choice and the config routes belong to one Bot.
        val config = async { get(CONFIG) }
        val schema = async { get("$CONFIG/schema") }
        val status = async { get("/api/status") }
        val health = get("$ADD_ON/health", "default")
        val addOn = BrowserWire.health(health)
        val choice = async { if (addOn.canReadChoice) get("$ADD_ON/choice") else null }
        val account = if (addOn.canReadCloud) get("$ADD_ON/cloud", "default") else null
        val cloud = BrowserWire.cloud(account, addOn, scope.bots)
        val record = config.await()
        val fields = schema.await()
        val host = status.await()
        val result = choice.await()
        checkScope(bot)
        val mismatch = listOfNotNull(record, fields, host, result).any {
            (!it.isNull("profile") && it.opt("profile") != bot) ||
                (!it.isNull("profile_id") && it.opt("profile_id") != bot)
        }
        BrowserReport(
            bot = bot,
            writable = !scope.readOnly && !listOfNotNull(result, record, fields, host, account, health).any { BrowserWire.isLocked(it) },
            addOn = addOn,
            choice = if (mismatch) null else BrowserWire.choice(result, bot, addOn),
            cloud = cloud,
            policy = if (mismatch) null else BrowserWire.policy(record, fields, host),
            wrongBot = mismatch,
        )
    }

    val roster: List<String> get() = scope.bots

    internal suspend fun update(report: BrowserReport, action: BrowserAction, credential: String): JSONObject {
        checkScope(report.bot)
        check(!scope.readOnly && report.allows(action))
        val body = action.body(report, credential)
        val result = try {
            if (action.gatewayWide) request("$ADD_ON/cloud", "POST", body, "default")
            else request("$ADD_ON/choice", "POST", body, report.bot)
        } finally {
            body.remove("key")
        }
        checkScope(report.bot)
        return result
    }

    override suspend fun restrict(bot: String, change: Restriction): Boolean {
        checkScope(bot)
        check(!scope.readOnly)
        val browser = JSONObject().put(change.field, false)
        val body = JSONObject().put("config", JSONObject().put("browser", browser))
        val result = request(CONFIG, "PUT", body, bot)
        checkScope(bot)
        return result.opt("ok") == true && result.isNull("error") &&
            (result.isNull("profile") || result.opt("profile") == bot)
    }
}

// Project directly to finite states. Never return a gateway object, echoed text, endpoint,
// source metadata, provider identifier, account hint or error body to a screen.
internal object BrowserWire {
    fun health(value: JSONObject?): BrowserAddOn {
        if (value == null) return BrowserAddOn(AddOnState.UNAVAILABLE)
        val flags = value.optJSONObject("features")
        val current = (value.opt("protocol") as? Number)?.toDouble() == 3.0
        if (value.opt("installed") != true || !current || flags == null || flags.opt("control") != true) {
            val drift = current && (value.optJSONArray("drift")?.length() ?: 0) > 0
            return BrowserAddOn(when {
                drift -> AddOnState.INCOMPATIBLE
                value.isNull("protocol") -> AddOnState.UNAVAILABLE
                else -> AddOnState.UPDATE
            })
        }
        return BrowserAddOn(
            state = AddOnState.READY,
            choice = flags.opt("choice") == true,
            cloud = flags.opt("cloud") == true,
            allBots = flags.opt("cloud") == true && flags.opt("cloud_all") == true,
            hosted = value.opt("hosted") == true,
        )
    }

    fun choice(value: JSONObject?, bot: String, addOn: BrowserAddOn): BrowserChoice? {
        if (!addOn.canReadChoice || value == null || value.opt("profile") != bot ||
            value.opt("schema") != "hermes-hq-browser.choice.v1") return null
        val hosted = addOn.hosted || value.opt("hosted") == true
        val changeable = value.opt("changeable") == true
        val kind = when (value.opt("blocked")) {
            "cloud" -> BrowserKind.CLOUD
            "hosted" -> BrowserKind.HOSTED
            "real_profile" -> BrowserKind.REAL
            "released" -> BrowserKind.RELEASED
            "external" -> BrowserKind.EXTERNAL
            "fixed" -> BrowserKind.FIXED
            "remote" -> BrowserKind.REMOTE
            "camofox" -> BrowserKind.CAMOFOX
            "off" -> BrowserKind.OFF
            "no_browser" -> BrowserKind.NO_BROWSER
            "starting" -> BrowserKind.STARTING
            null, JSONObject.NULL, "" -> when {
                value.opt("mode") == "cloud" -> BrowserKind.CLOUD
                hosted -> BrowserKind.HOSTED
                value.opt("mode") == "copy" -> BrowserKind.COPY
                value.opt("mode") == "own" && changeable -> BrowserKind.OWN
                else -> BrowserKind.UNKNOWN
            }
            else -> BrowserKind.UNKNOWN
        }
        val window = when (value.opt("window")) {
            "normal" -> true
            "hidden" -> false
            else -> null
        }
        return BrowserChoice(
            kind = kind,
            changeable = changeable,
            hosted = hosted || kind == BrowserKind.HOSTED,
            normalWindow = if (!hosted && kind in setOf(BrowserKind.OWN, BrowserKind.COPY)) window else null,
            canTakeOver = value.opt("can_take_over") == true && !changeable && !hosted &&
                kind in setOf(BrowserKind.REAL, BrowserKind.RELEASED, BrowserKind.EXTERNAL, BrowserKind.FIXED),
            copiedAt = if (kind == BrowserKind.COPY) {
                (value.opt("copied_at") as? Number)?.toLong()?.takeIf { it in 1L..253402300799L }
            } else null,
        )
    }

    fun cloud(value: JSONObject?, addOn: BrowserAddOn, bots: List<String>): CloudReport? {
        if (!addOn.canReadCloud || value == null ||
            value.opt("schema") != "hermes-hq-browser.cloud.v1") return null
        val configured = value.opt("key_set") as? Boolean ?: return null
        val skipped = value.optJSONArray("skipped")
        val known = linkedSetOf<String>()
        var other = 0
        if (skipped != null) {
            val roster = bots.filter(::validBot).toSet()
            for (i in 0 until minOf(skipped.length(), 50)) {
                val id = skipped.opt(i) as? String ?: continue
                if (id in roster) known.add(id) else other++
            }
            other += (skipped.length() - 50).coerceAtLeast(0)
        }
        return CloudReport(
            configured = configured,
            all = if (addOn.allBots) value.opt("all") as? Boolean else null,
            skipped = skipped?.let { known.toList() },
            otherSkipped = other,
        )
    }

    fun isLocked(value: JSONObject) = value.locked()

    private fun JSONObject.locked(): Boolean =
        (has("read_only") && opt("read_only") != false) ||
            (has("readOnly") && opt("readOnly") != false) ||
            (has("managed") && opt("managed") != false) ||
            (has("writable") && opt("writable") != true)

    private fun JSONObject.word(field: String) =
        (opt(field) as? String)?.trim()?.lowercase(Locale.ROOT)

    fun policy(record: JSONObject?, schema: JSONObject?, status: JSONObject?): BrowserPolicy? {
        val browser = record?.optJSONObject("browser") ?: return null
        val fields = schema?.optJSONObject("fields") ?: schema
        val supported = Restriction.entries.filterTo(mutableSetOf()) { restriction ->
            val field = fields?.optJSONObject("browser.${restriction.field}")
            field != null && field.opt("type") == "boolean" && !field.locked()
        }
        val provider = when (browser.word("cloud_provider")) {
            "", "local", "none", "off", "false" -> Provider.LOCAL
            "camofox" -> Provider.CAMOFOX
            "hq-browser-use" -> Provider.BROWSER_USE
            null -> Provider.UNKNOWN
            else -> Provider.OTHER_CLOUD
        }
        val blocker = when (status?.opt("real_browser_profile_blocker")) {
            "no_default_browser" -> ProfileBlock.NO_DEFAULT_BROWSER
            "no_profile" -> ProfileBlock.NO_PROFILE
            null, JSONObject.NULL, "" -> null
            else -> ProfileBlock.OTHER
        }
        return BrowserPolicy(
            realProfile = browser.opt("use_real_profile") as? Boolean,
            privateUrls = browser.opt("allow_private_urls") as? Boolean,
            localRouting = browser.opt("auto_local_for_private_urls") as? Boolean,
            otherToolsPrivateUrls = record.optJSONObject("security")?.opt("allow_private_urls") as? Boolean,
            // Compare on preflight without exposing the value. Only /choice establishes ownership.
            hasAddress = if (browser.opt("cdp_url") is String) browser.opt("cdp_url") != "" else null,
            addressRevision = (browser.opt("cdp_url") as? String)?.takeIf { it.isNotBlank() }?.let(::BrowserAddressRevision),
            provider = provider,
            lightpanda = browser.word("engine")?.let { it == "lightpanda" },
            blocker = blocker,
            supported = supported,
            readOnly = record.locked() || browser.locked() || schema?.locked() == true ||
                status?.locked() == true,
        )
    }
}
