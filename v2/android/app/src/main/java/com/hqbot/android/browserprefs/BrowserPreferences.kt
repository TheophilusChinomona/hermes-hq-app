package com.hqbot.android.browserprefs

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

private val botId = Regex("[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}")

internal fun validBot(id: String): Boolean = !id.equals("all", ignoreCase = true) && botId.matches(id)

internal fun browserBots(current: String, roster: List<String>): List<String> =
    roster.ifEmpty { listOf(current) }.filter(::validBot).distinct()

internal sealed interface BrowserEdit

// These are the only /api/config fields that can be written. Both remove an existing permission.
internal enum class Restriction(val field: String) : BrowserEdit {
    STOP_REAL_PROFILE("use_real_profile"),
    RESTRICT_PRIVATE_URLS("allow_private_urls"),
}

internal enum class AddOnState { READY, UPDATE, INCOMPATIBLE, UNAVAILABLE }

internal data class BrowserAddOn(
    val state: AddOnState,
    val choice: Boolean = false,
    val cloud: Boolean = false,
    val allBots: Boolean = false,
    val hosted: Boolean = false,
) {
    val canReadChoice get() = state == AddOnState.READY && (choice || cloud)
    val canReadCloud get() = state == AddOnState.READY && cloud
}

// A choice is a report about the Bot on its gateway. No Chrome source, account, or path belongs here.
internal enum class BrowserKind {
    OWN, COPY, CLOUD, HOSTED, REAL, RELEASED, EXTERNAL, FIXED, REMOTE, CAMOFOX, OFF,
    NO_BROWSER, STARTING, UNKNOWN,
}

internal data class BrowserChoice(
    val kind: BrowserKind,
    val changeable: Boolean = false,
    val hosted: Boolean = false,
    val normalWindow: Boolean? = null,
    val canTakeOver: Boolean = false,
    val copiedAt: Long? = null,
) {
    val localChrome get() = !hosted && (kind == BrowserKind.OWN || kind == BrowserKind.COPY)
}

internal data class CloudReport(
    val configured: Boolean,
    val all: Boolean?,
    // null means the gateway did not report a list. Only roster matches are named.
    val skipped: List<String>? = null,
    val otherSkipped: Int = 0,
)

internal enum class Provider { LOCAL, CAMOFOX, BROWSER_USE, OTHER_CLOUD, UNKNOWN }
internal enum class ProfileBlock { NO_PROFILE, NO_DEFAULT_BROWSER, OTHER }

internal data class BrowserPolicy(
    val realProfile: Boolean?,
    val privateUrls: Boolean?,
    val localRouting: Boolean?,
    val otherToolsPrivateUrls: Boolean?,
    val hasAddress: Boolean?,
    val provider: Provider,
    val lightpanda: Boolean?,
    val blocker: ProfileBlock? = null,
    val supported: Set<Restriction> = emptySet(),
    val readOnly: Boolean = false,
    // In-memory equality only. The control address must not appear in a report or diagnostic.
    val addressRevision: BrowserAddressRevision? = null,
) {
    val cloud get() = provider == Provider.BROWSER_USE || provider == Provider.OTHER_CLOUD
}

internal data class BrowserReport(
    val bot: String,
    val addOn: BrowserAddOn,
    val choice: BrowserChoice?,
    val cloud: CloudReport?,
    val policy: BrowserPolicy?,
    val wrongBot: Boolean = false,
    val writable: Boolean = true,
) {
    val unavailable get() = !wrongBot && addOn.state == AddOnState.UNAVAILABLE &&
        policy == null && choice == null && cloud == null

    fun permits(change: Restriction): Boolean {
        val settings = policy ?: return false
        if (!writable || wrongBot || settings.readOnly || change !in settings.supported) return false
        return when (change) {
            Restriction.STOP_REAL_PROFILE -> settings.realProfile == true
            Restriction.RESTRICT_PRIVATE_URLS -> settings.privateUrls == true
        }
    }

    val usesCloud get() = choice?.kind == BrowserKind.CLOUD || policy?.cloud == true
    val fixedBrowser get() = when (choice?.kind) {
        BrowserKind.REMOTE, BrowserKind.FIXED, BrowserKind.EXTERNAL -> true
        else -> policy?.hasAddress == true
    }
}

internal enum class BrowserConflict {
    HQ_ADDRESS, OTHER_ADDRESS, CLOUD_PROFILE, ENGINE, NO_PROFILE, NO_DEFAULT_BROWSER,
    OTHER_BLOCK, CLOUD_ADDRESS, NO_LOCAL_ROUTE, BROWSER_EXCEPTION, OTHER_TOOLS, CLOUD_ACCOUNT,
}

internal fun BrowserReport.conflicts(): List<BrowserConflict> = buildList {
    if (cloud?.configured == false && (choice?.kind == BrowserKind.CLOUD || cloud.all == true)) {
        add(BrowserConflict.CLOUD_ACCOUNT)
    }
    val p = policy ?: return@buildList
    if (p.realProfile == true) {
        if (fixedBrowser) {
            add(if (choice?.localChrome == true && choice.changeable) BrowserConflict.HQ_ADDRESS
                else BrowserConflict.OTHER_ADDRESS)
        }
        if (usesCloud) add(BrowserConflict.CLOUD_PROFILE)
        if (p.lightpanda == true) add(BrowserConflict.ENGINE)
        when (p.blocker) {
            ProfileBlock.NO_PROFILE -> add(BrowserConflict.NO_PROFILE)
            ProfileBlock.NO_DEFAULT_BROWSER -> add(BrowserConflict.NO_DEFAULT_BROWSER)
            ProfileBlock.OTHER -> add(BrowserConflict.OTHER_BLOCK)
            null -> Unit
        }
    }
    if (fixedBrowser && usesCloud) add(BrowserConflict.CLOUD_ADDRESS)
    if (usesCloud && p.localRouting == false) add(BrowserConflict.NO_LOCAL_ROUTE)
    if (p.privateUrls == true && p.otherToolsPrivateUrls == false) add(BrowserConflict.BROWSER_EXCEPTION)
    if (p.privateUrls == false && p.otherToolsPrivateUrls == true) add(BrowserConflict.OTHER_TOOLS)
}

internal enum class SaveStatus { VERIFIED, CHANGED, UNVERIFIED, UNAVAILABLE }
internal data class SaveResult(val status: SaveStatus, val report: BrowserReport? = null, val receipt: CloudReport? = null)

internal interface BrowserPreferences {
    suspend fun read(bot: String): BrowserReport
    suspend fun restrict(bot: String, change: Restriction): Boolean
}

// /api/config accepts a sparse patch, with no conditional revision parameter. Compare the
// allowlisted projection immediately before the write, then verify it even after an ambiguous reply.
internal suspend fun BrowserPreferences.save(
    reviewed: BrowserReport,
    change: Restriction,
): SaveResult {
    if (!reviewed.permits(change)) return SaveResult(SaveStatus.UNAVAILABLE)
    val before = tryRead { read(reviewed.bot) } ?: return SaveResult(SaveStatus.UNAVAILABLE)
    if (before.unavailable) return SaveResult(SaveStatus.UNAVAILABLE)
    if (before != reviewed || !before.permits(change)) {
        return SaveResult(SaveStatus.CHANGED, before.takeIf { it.bot == reviewed.bot })
    }
    currentCoroutineContext().ensureActive()
    val accepted = tryRead { restrict(reviewed.bot, change) } == true
    val fresh = tryRead { read(reviewed.bot) }?.takeIf { it.bot == reviewed.bot && !it.wrongBot }
    val verified = accepted && when (change) {
        Restriction.STOP_REAL_PROFILE -> fresh?.policy?.realProfile == false
        Restriction.RESTRICT_PRIVATE_URLS -> fresh?.policy?.privateUrls == false
    }
    return SaveResult(if (verified) SaveStatus.VERIFIED else SaveStatus.UNVERIFIED, fresh)
}

// Request failures may contain arbitrary server text. Keep only the unavailable state.
internal suspend fun <T> tryRead(block: suspend () -> T): T? = try {
    block()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (_: Exception) {
    null
}
