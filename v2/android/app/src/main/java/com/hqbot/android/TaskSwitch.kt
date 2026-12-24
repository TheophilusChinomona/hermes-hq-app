package com.hqbot.android

import androidx.compose.runtime.*
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.TASKS
import com.hqbot.android.work.WorkClient
import com.hqbot.android.work.readOnly
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

// Last gateway confirmation, private to this account. "showTasks" is the independent device preference.
internal const val GATEWAY_TASKS = "gatewayTasksEnabled"
internal fun JSONObject.tasksVisible() = optBoolean("showTasks", true) && optBoolean(GATEWAY_TASKS, true)

internal data class TaskSwitchValue(val enabled: Boolean?, val writable: Boolean)

internal class TaskSwitchWire(private val api: HqApi, private val active: () -> Boolean) {
    private val client = WorkClient(api) { check(active()); api }

    suspend fun read(): TaskSwitchValue {
        check(active())
        val settings = client.request("$TASKS/settings")
        check(active())
        val value = settings.opt("enabled") as? Boolean
        return TaskSwitchValue(value, value != null && !settings.readOnly() && !api.readOnly)
    }

    suspend fun change(before: Boolean, next: Boolean) {
        check(before != next && !api.readOnly && active())
        // The repository re-reads settings, compares the reviewed field, preserves every
        // unrelated option and checks the PUT receipt. A lost reply is never retried.
        PlanRepository(client).settings(obj("enabled" to before), obj("enabled" to next))
        check(read().enabled == next)
    }
}

internal class TaskSwitch(private val model: HqModel, private val scope: () -> CoroutineScope) {
    private var revision = 0L
    private var source by mutableStateOf<HqApi?>(null)
    var state by mutableStateOf<TaskSwitchValue?>(null)
        private set
    var saving by mutableStateOf(false)
        private set
    var checking by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set

    fun clear() {
        revision++
        source = null
        state = null
        failed = false
        saving = false
        checking = false
    }

    private fun current(api: HqApi) = model.api === api && model.currentGateway(api) && model.engine != Engine.OPENCLAW

    private fun apply(value: Boolean) {
        if (model.prefs.optBoolean(GATEWAY_TASKS, true) != value) model.set(GATEWAY_TASKS, value)
    }

    fun observed(api: HqApi, value: Boolean?) {
        if (!current(api) || saving || value == null) return
        revision++
        checking = false
        state = null
        apply(value)
    }

    suspend fun refresh(api: HqApi) {
        if (!current(api) || saving) return
        val ticket = ++revision
        source = api
        checking = true
        failed = false
        state = null
        try {
            val result = TaskSwitchWire(api) { current(api) }.read()
            if (ticket == revision && current(api)) {
                state = result
                result.enabled?.let(::apply)
            }
        } catch (e: CancellationException) { throw e }
        catch (_: Exception) { if (ticket == revision) failed = true }
        finally { if (ticket == revision) checking = false }
    }

    fun update(api: HqApi, before: Boolean) {
        if (source !== api || !current(api) || saving || checking || !model.inForeground ||
            model.switching || state != TaskSwitchValue(before, true)) return
        val ticket = ++revision
        saving = true
        scope().launch {
            try {
                TaskSwitchWire(api) { current(api) && model.inForeground && !model.switching }.change(before, !before)
                if (ticket == revision && current(api)) {
                    state = TaskSwitchValue(!before, true)
                    apply(!before)
                }
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                if (ticket == revision && current(api)) {
                    state = null
                    failed = true
                    model.notice = "Couldn’t confirm the change to Tasks. Check the gateway before trying again."
                }
            } finally {
                if (ticket == revision) {
                    saving = false
                    if (model.api !== api && model.inForeground) model.api?.let { refresh(it) }
                }
            }
        }
    }
}

@Composable internal fun SharedTaskSetting(m: HqModel) {
    val api = m.api
    val control = m.taskSwitch
    val scope = rememberCoroutineScope()
    val enabled = m.prefs.optBoolean(GATEWAY_TASKS, true)
    var review by remember(api, enabled) { mutableStateOf(false) }
    SettingAnchor(m, "workspace", GATEWAY_TASKS) {
        when {
            api == null || !m.online -> LinkRow("Tasks for all Bots", "tasks", "Reconnect to check the shared list.")
            control.saving -> LinkRow("Tasks for all Bots", "tasks", "Saving the shared setting…")
            control.checking -> LinkRow("Tasks for all Bots", "tasks", "Checking the gateway…")
            control.failed -> LinkRow("Tasks for all Bots", "tasks", "Couldn’t verify the setting. Tap to check again.",
                { scope.launch { control.refresh(api) } })
            control.state?.enabled == null -> LinkRow("Tasks for all Bots", "tasks", "This gateway doesn’t offer a shared Tasks switch.")
            !control.state!!.writable -> LinkRow("Tasks for all Bots", "tasks", if (enabled) "On · Read-only" else "Off · Read-only")
            else -> Toggle("Tasks for all Bots", enabled,
                "Turning this off hides Tasks and stops Bots from adding or working on tasks. Your lists are kept.") { review = true }
        }
    }
    if (review && api != null) Confirm(
        if (enabled) "Turn off Tasks for every Bot?" else "Turn Tasks back on?",
        if (enabled) "This applies to the entire gateway. Your lists and saved pins will be here when you turn Tasks back on."
        else "Bots on this gateway can work on tasks again. Your device’s visibility setting still applies.",
        if (enabled) "Turn off Tasks" else "Turn on Tasks", { review = false }
    ) { control.update(api, enabled) }
}
