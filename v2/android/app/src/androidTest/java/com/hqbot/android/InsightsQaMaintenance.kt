package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import java.text.NumberFormat

private const val STATUS = "/api/status"
private const val CHECK = "/api/hermes/update/check"
private const val ACTIVE = "/api/hermes/update/active-work"
private const val UPDATE = "/api/actions/hermes-update/status"
private const val RESTART = "/api/actions/gateway-restart/status"
private const val HIDDEN = "do not render the raw proof"

/** The server keeps the old action slot until the replacement actually appears.
 * Automatic and manual progress reads may race, but neither advances the action.
 */
internal class InsightsQaMaintenance(private val wire: InsightsQaGateway) {
    private enum class Phase { IDLE, STALE, RUNNING, FINISHED, VERIFIED }
    private val updating = wire.scenario == InsightsQaCase.UPDATE
    private val lost = wire.scenario == InsightsQaCase.RESTART_RECOVERY
    private val action = if (updating) "hermes-update" else "gateway-restart"
    private val profile = if (updating) "default" else wire.owner
    private val run = "paper-action-8"
    @Volatile private var phase = Phase.IDLE
    @Volatile private var version = "1.4.0"
    @Volatile private var target = "1.5.0"
    @Volatile private var waitForRoster = 0
    @Volatile private var reportedExit = false
    @Volatile var posts = 0
        private set

    private fun health(stale: Boolean = false) = obj("gateway_running" to true, "gateway_state" to "running",
        "can_update_hermes" to true, "version" to version, "active_sessions" to if (stale) 5 else 3,
        "gateway_heartbeat_stale_s" to if (stale) 45 else 0,
        "gateway_platforms" to obj("Canvas" to obj("state" to "connected"), "Folio" to "ready",
            "Relay" to obj("state" to "failed", "error_message" to HIDDEN)))

    fun overview(stale: Boolean = false) = wire.get(STATUS) { health(stale) }

    fun recentLogs(level: String? = null, failed: Boolean = false) {
        val parameters = mutableListOf("file" to "agent", "lines" to "200")
        if (level != null) parameters += "level" to level
        wire.get("/api/logs", wire.owner, *parameters.toTypedArray()) {
            if (failed) obj("ok" to false, "error" to HIDDEN)
            else obj("file" to "agent", "lines" to JSONArray(when (level) {
                "WARNING" -> listOf("WARNING Waiting for paper")
                "ERROR" -> listOf("ERROR Could not load the sample")
                else -> listOf("INFO Ready for paper", "WARNING Waiting for paper", "INFO password=$HIDDEN")
            }))
        }
    }

    fun diagnostics() {
        wire.get("/api/logs", wire.owner, "file" to "agent", "lines" to "30") {
            obj("file" to "agent", "lines" to JSONArray(listOf("INFO " + HIDDEN, "[WARN] " + HIDDEN,
                "11:30 ERROR " + HIDDEN, "DEBUG " + HIDDEN)))
        }
        wire.get("/api/hermes/update/receipt", "default") {
            obj("summary" to obj("action_id" to if (updating) run else "paper-action-2",
                "outcome" to "success", "post_version" to version))
        }
    }

    fun checkVersion(change: Boolean = false) = wire.get(CHECK, "default", "force" to "true") {
        if (change) target = "1.6.0"
        obj("current_version" to version, "source_version" to target, "install_method" to "git",
            "update_available" to true, "can_apply" to true, "behind" to 1, "channel" to "stable")
    }

    private fun work(busy: Boolean) = wire.get(ACTIVE, "default") {
        // A zero count alone is insufficient if the accompanying list has work.
        obj("count" to 0, "active_work" to JSONArray().apply { if (busy) put(obj("name" to HIDDEN)) })
    }

    fun review() {
        wire.get(STATUS, profile) { health() }
        work(false)
    }

    private fun old(name: String) = obj("name" to name, "action_id" to "paper-action-1", "pid" to 41,
        "running" to false, "exit_code" to 0)

    fun confirm(changed: Boolean = false, busy: Boolean = false) {
        if (updating) checkVersion(change = changed)
        if (changed) return
        reviewHealthAndSlots()
        work(busy)
        if (busy) return
        wire.post(if (updating) "/api/hermes/update" else "/api/gateway/restart", profile) {
            check(posts == 0 && phase == Phase.IDLE)
            posts++
            phase = if (lost) Phase.STALE else Phase.RUNNING
            if (lost) null else obj("ok" to true, "name" to action, "action_id" to run, "pid" to 48)
        }
    }

    private fun reviewHealthAndSlots() {
        wire.get(STATUS, profile) { health() }
        wire.get(UPDATE, "default", "lines" to "30") { old("hermes-update") }
        wire.get(RESTART, wire.owner, "lines" to "30") { old("gateway-restart") }
    }

    fun replaceOldAction() {
        check(phase == Phase.STALE)
        phase = Phase.RUNNING
    }

    fun finish() {
        check(phase == Phase.RUNNING)
        if (wire.scenario == InsightsQaCase.RESTART) waitForRoster = Int.MAX_VALUE
        if (updating) version = target
        phase = Phase.FINISHED
    }

    fun reconnect() {
        check(phase == Phase.FINISHED && reportedExit)
        waitForRoster = wire.rosters + 1
    }

    private fun report(done: Boolean) = obj("name" to action, "action_id" to run, "pid" to 48,
        "running" to !done, "exit_code" to if (done) 0 else null,
        "lines" to JSONArray(listOf("INFO " + HIDDEN, "WARN " + HIDDEN)),
        "receipt" to if (updating && done) obj("action_id" to run, "outcome" to "success", "post_version" to target) else null)

    fun read(path: String, who: String, args: Map<String, Any>): JSONObject {
        check(who == profile && posts == 1)
        if (path == STATUS) {
            check(args.isEmpty() && phase == Phase.FINISHED && reportedExit)
            if (wire.rosters < waitForRoster) return obj("gateway_running" to false, "version" to version)
            phase = Phase.VERIFIED
            return health()
        }
        check(path == if (updating) UPDATE else RESTART)
        val query = if (updating) mapOf("lines" to "30", "action_id" to run) else mapOf("lines" to "30")
        check(args == query)
        return when (phase) {
            Phase.STALE -> old(action)
            Phase.RUNNING -> report(false)
            Phase.FINISHED -> {
                reportedExit = true
                report(true)
            }
            else -> error("No submitted action awaiting a report")
        }
    }

    fun verified() {
        wire.settled()
        assertEquals(1, posts)
        assertEquals(Phase.VERIFIED, phase)
    }
}

private fun maintenanceTag(id: String) = hasTestTag("maintenance." + id)
private fun InsightsQaFlows.step(id: String) {
    val node = await(maintenanceTag(id) and isEnabled())
    if (id == "cancel" || id == "confirm" || id == "back") node.performClick()
    else node.performScrollTo().assertIsDisplayed().performClick()
}

private fun InsightsQaFlows.status(id: String, text: String) {
    await(maintenanceTag(id) and hasText(text)).performScrollTo().assertIsDisplayed()
    absent(hasText(HIDDEN, substring = true))
}

private fun InsightsQaFlows.diagnostics(version: String) {
    wire.maintenance.diagnostics()
    step("diagnostics")
    status("logs", "4 entries · 1 error · 1 warning")
    await(hasText("Last update receipt · completed · Hermes " + version)).performScrollTo().assertIsDisplayed()
    wire.settled()
}

private fun InsightsQaFlows.review(updating: Boolean) {
    wire.maintenance.review()
    step(if (updating) "reviewUpdate" else "reviewRestart")
    val who = "@" + wire.owner
    val title = if (updating) "Update Hermes?" else "Restart gateway for " + who + "?"
    val effect = if (updating) "This updates Hermes for every Bot on this gateway and may restart their connections. You’re viewing " + who + "."
        else "The gateway for " + who + " will briefly disconnect. Replies could be interrupted."
    await(dialog and hasText(title)).assertIsDisplayed()
    await(dialog and hasText(effect)).performScrollTo().assertIsDisplayed()
    wire.settled()
    assertEquals(0, wire.maintenance.posts)
}

private fun InsightsQaFlows.version(target: String) {
    wire.maintenance.checkVersion()
    step("check")
    status("version", "Update available for every Bot.")
    await(hasText("Hermes 1.4.0 · Target " + target + " · Stable")).performScrollTo().assertIsDisplayed()
}

internal fun InsightsQaFlows.statusAndMaintenance() {
    val page = InsightsQaPage.HEALTH
    val service = wire.maintenance
    val updating = wire.scenario == InsightsQaCase.UPDATE
    val lost = wire.scenario == InsightsQaCase.RESTART_RECOVERY
    service.overview(stale = true)
    if (updating) search(page) else more(page)
    row("Running")
    row("1.4.0")
    row("Active sessions")
    row(NumberFormat.getIntegerInstance().format(5))
    row("Gateway heartbeat is overdue.")
    item(action("Current Bot") and hasText(wire.name))
    row("2 of 3 connected · 1 with errors")
    for (word in listOf("Canvas", "connected", "Folio", "ready", "Relay", "error")) row(word)
    absent(hasText(HIDDEN, substring = true))
    if (lost) {
        pin(page)
        service.overview()
        openPin()
    } else {
        item(hasContentDescription("Refresh status"))
        service.overview()
        icon("Refresh status")
    }
    row(NumberFormat.getIntegerInstance().format(3))
    absent(hasText("Gateway heartbeat is overdue."))
    if (updating) {
        service.recentLogs()
        choose("Recent Logs")
        shown("All · 3 shown · Newest first")
        shown("INFO Ready for paper")
        absent(hasText(HIDDEN, substring = true))
        enter("waiting", hasAnyAncestor(hasTestTag("logs.page")))
        shown("All · 1 shown · Newest first")
        shown("WARNING Waiting for paper")
        absent(hasText("INFO Ready for paper"))
        enter("", hasAnyAncestor(hasTestTag("logs.page")))
        service.recentLogs("WARNING")
        tap("Warnings")
        shown("Warnings · 1 shown · Newest first")
        service.recentLogs("ERROR", failed = true)
        tap("Errors")
        shown("Couldn’t refresh. Showing the last update for Warnings.")
        shown("WARNING Waiting for paper")
        absent(hasText(HIDDEN, substring = true))
        service.recentLogs("ERROR")
        icon("Refresh logs")
        shown("Errors · 1 shown · Newest first")
        shown("ERROR Could not load the sample")
        tap("Save a copy")
        shown("Save these logs?")
        tap("Cancel")
        service.overview()
        tap("Done")
        row("2 of 3 connected · 1 with errors")
    }
    choose("Gateway maintenance")
    await(maintenanceTag("page"))
    shown("Current gateway · @" + wire.owner)
    absent(hasText("Offline demo"))
    if (!lost) version("1.5.0")
    review(updating)
    step("cancel")
    absent(maintenanceTag("progress"))
    assertEquals(0, service.posts)
    if (lost || updating) {
        review(updating)
        service.confirm(changed = updating, busy = lost)
        step("confirm")
        status("status", if (lost) "Hermes has active work. Nothing was started. Wait for it to finish."
            else "The gateway or update changed. Check again and review the new details.")
        wire.settled()
        assertEquals(0, service.posts)
        absent(maintenanceTag("progress"))
        if (updating) version("1.6.0")
    }
    review(updating)
    service.confirm()
    step("confirm")
    if (lost) {
        status("progress", "HQ can’t match this result to the request yet.")
        assertEquals(1, service.posts)
        service.replaceOldAction()
        step("refreshProgress")
    }
    status("progress", if (updating) "Updating Hermes…" else "Restarting the gateway…")
    await(hasText("2 entries · 0 errors · 1 warning")).performScrollTo().assertIsDisplayed()
    ui.onNode(maintenanceTag("reviewRestart")).assertIsNotEnabled()
    ui.onNode(maintenanceTag("check")).assertIsNotEnabled()
    service.finish()
    if (!lost && !updating) {
        status("progress", "The gateway isn’t responding. The restart may still be in progress.")
        val before = wire.homeReads
        service.reconnect()
        step("reconnect")
        eventually { wire.homeReads > before && ui.runOnIdle { model().online && !model().refreshing } }
    }
    val version = if (updating) "1.6.0" else "1.4.0"
    status("progress", if (updating) "Hermes updated to 1.6.0. The gateway is responding."
        else "Restart completed. The gateway is responding.")
    service.verified()
    diagnostics(version)
    service.overview()
    step("back")
    row(version)
    row("Running")
    service.verified()
    inWorkspace()
}
