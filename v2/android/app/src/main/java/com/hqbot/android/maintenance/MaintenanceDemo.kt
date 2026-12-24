package com.hqbot.android.maintenance

import org.json.JSONArray
import org.json.JSONObject

internal enum class DemoScenario(val label: String) {
    Success("Success"),
    Failure("Failure"),
    Disconnect("Lost connection"),
    Working("Pending work"),
}

/** In memory for one page only. No host, transport, reconnect callback or storage. */
internal class MaintenanceDemo : MaintenanceGateway {
    private data class Run(
        val action: MaintenanceAction,
        val number: Int,
        val fails: Boolean,
        var step: Int = 0,
    ) {
        val finished: Boolean get() = step >= 3
        val id: String get() = "demo-$number"
    }

    private val runs = mutableMapOf<MaintenanceAction, Run>()
    private var serial = 0
    private var installed = false
    private var offline = false
    var scenario = DemoScenario.Success
        private set

    private val version: String get() = if (installed) "0.23.0" else "0.22.5"

    fun reset(next: DemoScenario) {
        scenario = next
        runs.clear()
        installed = false
        offline = false
    }

    fun reconnect() {
        offline = false
    }

    override suspend fun request(route: MaintenanceRoute, profile: String, actionId: String?): JSONObject {
        check(!offline)
        return when (route) {
            MaintenanceRoute.Check -> JSONObject()
                .put("current_version", version)
                .put("source_version", "0.23.0")
                .put("channel", "stable")
                .put("install_method", "git")
                .put("behind", if (installed) 0 else 3)
                .put("can_apply", true)
                .put("update_available", !installed)
            MaintenanceRoute.Version, MaintenanceRoute.ProfileStatus -> JSONObject()
                .put("version", version)
                .put("can_update_hermes", true)
                .put("gateway_running", true)
            MaintenanceRoute.ActiveWork -> JSONObject().put("count", if (scenario == DemoScenario.Working) 1 else 0)
            MaintenanceRoute.Restart -> begin(MaintenanceAction.Restart)
            MaintenanceRoute.Update -> begin(MaintenanceAction.Update)
            MaintenanceRoute.RestartStatus -> report(MaintenanceAction.Restart, null)
            MaintenanceRoute.UpdateStatus -> report(MaintenanceAction.Update, actionId)
            MaintenanceRoute.Receipt -> JSONObject().apply {
                runs[MaintenanceAction.Update]?.let { put("summary", receipt(it)) }
            }
            MaintenanceRoute.Logs -> JSONObject().put("file", "agent").put("lines", JSONArray().apply {
                repeat(12) { put("INFO") }
                put("WARNING")
                if (runs.values.any { it.finished && it.fails }) put("ERROR")
            })
        }
    }

    private fun begin(action: MaintenanceAction): JSONObject {
        check(scenario != DemoScenario.Working && runs.values.none { !it.finished })
        val run = Run(action, ++serial, scenario == DemoScenario.Failure)
        runs[action] = run
        if (scenario == DemoScenario.Disconnect) {
            // The fictional request reached the gateway, but its acknowledgement did not.
            offline = true
            error("Offline")
        }
        return JSONObject().put("ok", true).put("name", action.wireName).put("action_id", run.id)
    }

    private fun report(action: MaintenanceAction, actionId: String?): JSONObject {
        val json = JSONObject().put("name", action.wireName)
        val run = runs[action] ?: return json.put("running", false)
        check(actionId == null || actionId == run.id)
        if (!run.finished) run.step++
        if (run.finished && !run.fails && action == MaintenanceAction.Update) installed = true
        json.put("action_id", run.id).put("running", !run.finished)
        if (run.finished) json.put("exit_code", if (run.fails) 1 else 0)
        if (action == MaintenanceAction.Update) json.put("receipt", receipt(run))
        return json.put("lines", JSONArray().apply {
            repeat(run.step) { put("INFO") }
            if (run.finished && run.fails) put("ERROR")
        })
    }

    private fun receipt(run: Run): JSONObject = JSONObject().put("action_id", run.id)
        .put("outcome", if (!run.finished) "running" else if (run.fails) "failed" else "success")
        .put("post_version", version)

    companion object {
        val bots = listOf("Otto", "Herald", "Ivy", "Wren", "Juno")
    }
}
