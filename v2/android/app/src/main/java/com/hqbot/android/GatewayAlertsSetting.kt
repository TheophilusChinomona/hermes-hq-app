package com.hqbot.android

import android.app.NotificationManager
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable internal fun GatewayAlertsSetting(m: HqModel) {
    val owner = m.account ?: return
    val api = m.api
    val demo = owner.engine == Engine.DEMO
    val direct = demo || owner.engine == Engine.HERMES && owner.base.startsWith("https://")
    val context = LocalContext.current.applicationContext
    val scope = rememberCoroutineScope()
    val profiles = m.bots.map { it.key }.toSet()
    val permitted = m.prefs.optBoolean("notifications") &&
        (demo || context.getSystemService(NotificationManager::class.java).areNotificationsEnabled())
    var stored by remember(owner) { mutableStateOf<InboxKey?>(null) }
    var checking by remember(owner) { mutableStateOf(true) }
    var saving by remember(owner) { mutableStateOf(false) }
    var review by remember(owner, api, profiles, permitted) { mutableStateOf<Boolean?>(null) }
    var fast by remember(owner, api) { mutableStateOf(false) }
    val watch by InboxWatch.active.collectAsState()
    var confirmWatch by remember(owner, api, stored, permitted) { mutableStateOf(false) }
    var error by remember(owner) { mutableStateOf("") }
    val enabled = if (demo) m.inboxDemo else stored?.enabled == true
    val hasPending = !enabled && stored != null
    val different = enabled && !demo && profiles != stored?.profiles
    val supportsFast = demo || InboxChannel.project(context).isNotBlank()
    suspend fun read() {
        if (!demo) stored = m.inbox.saved(owner.key)
    }
    LaunchedEffect(owner, permitted, m.inForeground, watch) {
        if (!m.inForeground || saving) return@LaunchedEffect
        checking = true
        try { read() }
        catch (e: CancellationException) { throw e }
        catch (_: Exception) { error = "Couldn’t read this phone’s registration." }
        finally { checking = false }
    }
    fun current() = m.account == owner && !m.switching && m.inForeground && m.online && m.api === api &&
        api != null && m.bots.map { it.key }.toSet() == profiles && m.prefs.optBoolean("notifications")
    fun change(next: Boolean, quick: Boolean) {
        if (saving || checking || m.switching || m.account != owner || next && (!current() || !permitted || !direct)) return
        review = null
        error = ""
        if (demo) {
            m.inboxDemo = next
            return
        }
        saving = true
        scope.launch {
            try {
                if (next) {
                    m.inbox.enable(owner, checkNotNull(api), profiles, quick, ::current)
                    m.saveQuietProjects()
                } else if (!m.inbox.disable(owner)) {
                    error = "Off here. Reconnect and retry to remove this phone from the gateway."
                }
                read()
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) {
                runCatching { read() }
                error = if (next) "Couldn’t set up alerts. Check the Android add-on and this phone’s connection."
                    else "Couldn’t confirm removal. Check this gateway and try again."
            } finally { saving = false }
        }
    }
    SettingAnchor(m, "notifications", INBOX_PREFERENCE) {
        Column {
            val detail = when {
                saving -> "Updating registration…"
                checking -> "Checking this device…"
                error.isNotBlank() -> error
                hasPending -> "Setup or removal wasn’t confirmed. Alerts are off here."
                demo -> if (enabled) "On in this demo. No device is registered." else "Practice receiving alerts while HQ is closed."
                !direct -> "Use a direct HTTPS gateway for alerts while HQ is closed. SSH works while you’re connected."
                !permitted -> "Turn on Show alerts first."
                enabled && stored?.channelHash?.isNotEmpty() == true -> "Instant checks and periodic backup. Alerts hide message text."
                watch?.owner == owner.key -> "Following alerts now. Periodic checks continue afterward."
                enabled -> "Checking every 15 minutes or later. Short requests can expire between checks."
                m.readOnly -> "Unavailable on a read-only gateway."
                !m.online -> "Reconnect to register this phone."
                else -> "Receive replies and requests while HQ is closed. Requires the Android add-on on an HTTPS gateway."
            }
            if (saving || checking || !enabled && (!direct || !permitted || m.readOnly || !m.online)) {
                LinkRow("Gateway alerts", "notifications", detail)
            } else Toggle("Gateway alerts", enabled, detail) { review = it; fast = false }
            if (!saving && !checking && hasPending) LinkRow("Remove registration", "notifications",
                "Try to revoke this phone again.", { review = false })
            if (watch?.owner == owner.key) LinkRow("Stop following alerts", "notifications",
                "End this live connection and keep regular checks.", { InboxWatch.stop(context, owner.key) })
            if (enabled && direct && !demo && !saving && !checking && permitted && m.online && !m.readOnly) {
                val instant = stored?.channelHash?.isNotEmpty() == true
                if (different || supportsFast || stored?.watch != true)
                    LinkRow(if (different) "Update registered Bots" else "Update alert delivery", "notifications",
                        if (different) "Your Bot list has changed." else "Review this gateway’s delivery options.", {
                            fast = instant && supportsFast
                            review = true
                        })
                if (!instant && stored?.watch == true && watch == null)
                    LinkRow("Follow alerts for an hour", "notifications",
                        "Stay connected for time-sensitive replies and requests.", { confirmWatch = true })
            }
        }
    }
    if (review == true) {
        AlertDialog(onDismissRequest = { review = null }, title = { Text("Receive gateway alerts?") }, text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(if (demo) "Try alerts for the sample Bots. The demo stays on this device."
                    else "Register this phone for ${profiles.size} Bots on ${owner.name}. Periodic checks can miss a request that expires in 10 minutes. Alerts hide message text and commands.")
                if (supportsFast) Toggle("Check immediately", fast, if (demo) "Simulated in this example."
                    else "Use Firebase for wake-ups. Google receives an opaque phone ID and delivery timing. The gateway must support this app’s Firebase project.") { fast = it }
            }
        }, confirmButton = { TextButton({ change(true, fast) }) { Text(if (demo) "Try alerts" else "Register phone") } },
            dismissButton = { TextButton({ review = null }) { Text("Cancel") } })
    } else if (review == false) Confirm("Turn off gateway alerts?",
        if (demo) "Stop sample alerts on this device." else "Remove this phone’s registration. Alerts while HQ is connected keep using your other settings.",
        "Turn off", { review = null }) { change(false, false) }
    if (confirmWatch) Confirm("Follow alerts for an hour?",
        "Keep a connection to ${owner.name} while you use other apps. This uses extra battery and data. Stop at any time from the ongoing notification.",
        "Follow alerts", { confirmWatch = false }) {
        confirmWatch = false
        val key = stored
        if (!current() || !permitted || key == null || !InboxWatch.start(context, owner.key, key))
            error = "Couldn’t start live delivery. Check your notification settings and connection."
    }
}
