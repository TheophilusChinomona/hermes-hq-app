package com.hqbot.android.browserprefs

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** Each operation is a fixed, reviewed request. There is no free-form configuration
 * editor, copied-profile source, browser endpoint or credential in a saved report. */
internal enum class BrowserAction(val gatewayWide: Boolean = false) : BrowserEdit {
    OWN, WINDOW, MANAGE, CLOUD, ALL_ON(true), ALL_OFF(true), SET_UP(true), FORGET(true),
}

internal fun BrowserReport.allows(action: BrowserAction): Boolean {
    if (!writable || wrongBot || !validBot(bot) || policy?.readOnly != false ||
        addOn.state != AddOnState.READY) return false
    val selected = choice
    val account = cloud
    val own = selected?.localChrome == true && selected.changeable
    val hosted = selected?.kind == BrowserKind.HOSTED
    return when (action) {
        BrowserAction.WINDOW -> addOn.choice && own && selected?.normalWindow != null
        BrowserAction.OWN -> (own && selected?.kind == BrowserKind.COPY && addOn.choice) ||
            (selected?.kind == BrowserKind.CLOUD && addOn.cloud && account != null)
        BrowserAction.MANAGE -> addOn.choice && selected?.canTakeOver == true && !selected.hosted &&
            !addOn.hosted && !selected.changeable && selected.kind in setOf(
                BrowserKind.REAL, BrowserKind.RELEASED, BrowserKind.EXTERNAL, BrowserKind.FIXED)
        BrowserAction.CLOUD -> addOn.cloud && account?.configured == true && (own || hosted)
        BrowserAction.ALL_ON -> addOn.allBots && account?.all == false && account.configured
        BrowserAction.ALL_OFF -> addOn.allBots && account?.all == true
        BrowserAction.SET_UP -> addOn.cloud && account?.configured == false
        BrowserAction.FORGET -> addOn.cloud && account?.configured == true &&
            account.all == false && !usesCloud
    }
}

internal fun validBrowserKey(value: String): Boolean =
    value.length in 1..4096 && value.all { it.code in 33..126 }

internal fun BrowserAction.body(report: BrowserReport, credential: String): JSONObject {
    check(report.allows(this))
    val action = this
    return JSONObject().apply {
        if (!action.gatewayWide) put("profile", report.bot)
        when (action) {
            BrowserAction.OWN -> put("mode", "own")
            BrowserAction.WINDOW -> put("window", if (report.choice?.normalWindow == true) "hidden" else "normal")
            BrowserAction.CLOUD -> put("mode", "cloud")
            BrowserAction.MANAGE -> put("take_over", true)
            BrowserAction.ALL_ON, BrowserAction.ALL_OFF -> put("all", action == BrowserAction.ALL_ON)
            BrowserAction.SET_UP -> put("key", credential.also { check(validBrowserKey(it)) })
            BrowserAction.FORGET -> put("key", "")
        }
    }
}

private fun BrowserAction.matches(before: BrowserReport, after: BrowserChoice?): Boolean {
    if (after == null) return false
    return when (this) {
        BrowserAction.MANAGE -> after.localChrome && after.changeable
        BrowserAction.WINDOW -> after.localChrome && after.changeable && after.kind == before.choice?.kind &&
            after.normalWindow != null && after.normalWindow != before.choice.normalWindow
        BrowserAction.CLOUD -> after.kind == BrowserKind.CLOUD
        BrowserAction.OWN -> if (before.choice?.hosted == true || before.addOn.hosted)
            after.kind == BrowserKind.HOSTED
        else after.localChrome && after.changeable &&
            (after.kind == BrowserKind.OWN || before.choice?.kind == BrowserKind.CLOUD)
        else -> false
    }
}

private fun BrowserAction.matches(before: BrowserReport, after: CloudReport?): Boolean {
    if (after == null) return false
    return when (this) {
        BrowserAction.SET_UP -> after.configured && after.all == before.cloud?.all
        BrowserAction.FORGET -> !after.configured && after.all == false
        BrowserAction.ALL_ON, BrowserAction.ALL_OFF ->
            after.configured == before.cloud?.configured && after.all == (this == BrowserAction.ALL_ON)
        else -> false
    }
}

// Do not claim a bulk change was verified if the exception list is incomplete.
internal fun JSONObject.completeBrowserExceptions(): Boolean {
    val rows = optJSONArray("skipped") ?: return false
    if (rows.length() > 10_000 || opt("truncated") == true || opt("has_more") == true) return false
    val seen = mutableSetOf<String>()
    return (0 until rows.length()).all { index ->
        val id = rows.opt(index) as? String
        id != null && validBot(id) && seen.add(id)
    }
}

// The gateway has no compare-and-swap operation. Read before and after every single
// submission. The all-Bots POST is the only authoritative source for the skipped list.
internal suspend fun BrowserGateway.applyBrowserAction(
    reviewed: BrowserReport,
    action: BrowserAction,
    credential: String = "",
): SaveResult {
    if (!reviewed.allows(action) || (action == BrowserAction.SET_UP && !validBrowserKey(credential)) ||
        (action != BrowserAction.SET_UP && credential.isNotEmpty())) return SaveResult(SaveStatus.UNAVAILABLE)
    val before = tryRead { read(reviewed.bot) } ?: return SaveResult(SaveStatus.UNAVAILABLE)
    if (before != reviewed || !before.allows(action)) {
        return SaveResult(SaveStatus.CHANGED, before.takeUnless { it.wrongBot })
    }
    currentCoroutineContext().ensureActive()
    val response = tryRead { update(before, action, credential) }
    val fresh = tryRead { read(before.bot) }?.takeUnless { it.wrongBot || it.unavailable }
    val accepted = response?.takeIf {
        (it.isNull("ok") || it.opt("ok") == true) && it.isNull("error") &&
            (it.isNull("profile_id") || it.opt("profile_id") == if (action.gatewayWide) "default" else before.bot) &&
            (!action.gatewayWide || it.isNull("profile") || it.opt("profile") == "default")
    }
    val confirmed = if (action.gatewayWide) BrowserWire.cloud(accepted, before.addOn, roster) else null
    val receipt = action in listOf(BrowserAction.ALL_ON, BrowserAction.ALL_OFF)
    val verified = fresh != null && fresh.bot == before.bot && fresh.addOn == before.addOn &&
        if (action.gatewayWide) {
            action.matches(before, confirmed) && action.matches(before, fresh.cloud) &&
                (!receipt || accepted?.completeBrowserExceptions() == true)
        } else {
            val choice = BrowserWire.choice(accepted, before.bot, before.addOn)
            action.matches(before, choice) && action.matches(before, fresh.choice) &&
                fresh.choice?.kind == choice?.kind
        }
    return SaveResult(if (verified) SaveStatus.VERIFIED else SaveStatus.UNVERIFIED, fresh,
        receipt = confirmed?.takeIf { verified && receipt })
}
