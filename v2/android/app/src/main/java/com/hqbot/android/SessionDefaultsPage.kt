package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

@Composable internal fun SessionDefaultsPage(m: HqModel, api: HqApi) = key(api, api.profile) {
    val saved = m.prefs.child(FOLDER_DEFAULTS).text(api.profile)
    var folder by remember(saved) { mutableStateOf(saved) }
    var checking by remember { mutableStateOf(false) }
    var issue by remember { mutableStateOf("") }
    var refresh by remember { mutableIntStateOf(0) }
    var policy by remember { mutableStateOf<ArchivePolicy?>(null) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf("") }
    var enabled by remember { mutableStateOf(false) }
    var days by remember { mutableStateOf("") }
    var review by remember { mutableStateOf<ArchivePolicy?>(null) }
    val jobs = rememberCoroutineScope()
    val name = m.bot?.let(m::styled)?.name ?: api.profile
    fun current() = m.api === api && m.currentGateway(api) && !m.switching && m.nav.page == SESSION_SETTINGS &&
        api.profile == m.bot?.key && m.inForeground
    fun display(value: ArchivePolicy) {
        policy = value
        days = value.days.toString()
        enabled = value.enabled
    }
    LaunchedEffect(refresh) {
        error = ""
        try {
            val stored = if (api.demo) ArchivePolicy.parse(obj("sessions" to m.prefs.child(ARCHIVE_SETTINGS).child(api.profile)))
                else api.autoArchive()
            display(stored)
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) { error = e.notice() }
    }
    val before = policy
    val period = if (!enabled) before?.days else days.toIntOrNull()?.takeIf { it > 0 }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 22.dp)) {
        SettingAnchor(m, SESSION_SETTINGS, "autoArchive") {
            Column(Modifier.fillMaxWidth()) {
                Section("Sessions · " + name)
                if (error.isNotEmpty()) {
                    Text(error, Modifier.padding(horizontal = 20.dp), color = MaterialTheme.colorScheme.error)
                    TextButton({ refresh++ }, Modifier.padding(horizontal = 12.dp)) { Text("Try again") }
                } else if (before == null) LinearProgressIndicator(Modifier.fillMaxWidth())
                else {
                    Toggle("Auto-Archive Stale Chats", enabled, "Pinned chats stay in Sessions. You can restore archived chats at any time.") {
                        if (!saving) enabled = it
                    }
                    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (enabled) {
                            Input("Archive after (days)", days, enabled = !saving, keyboard = KeyboardType.Number) {
                                if (it.length <= 10 && it.all(Char::isDigit)) days = it
                            }
                            if (period == null) Text("Enter a whole number of days, at least one.", color = MaterialTheme.colorScheme.error)
                        }
                        val after = period?.let { ArchivePolicy(enabled, it) }
                        Button({ review = after }, enabled = after != null && after != before && !saving,
                            modifier = Modifier.testTag("sessions.archive.review")) {
                            Text(if (saving) "Saving…" else "Review changes")
                        }
                    }
                }
            }
        }
        SettingAnchor(m, SESSION_SETTINGS, "defaultFolder") {
            Column(Modifier.fillMaxWidth()) {
                Section("Default Project Folder")
                Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text("New chats with " + name + " start in this folder on the gateway computer. Choosing a project or another folder takes precedence.", color = muted)
                    Input("Folder", folder, enabled = !checking) { folder = it; issue = "" }
                    if (api.demo) Text("Try /studio, /studio/gallery or /studio/notes.", color = muted)
                    if (issue.isNotBlank()) Text(issue, color = MaterialTheme.colorScheme.error)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        Button({
                            if (!current() || checking) return@Button
                            checking = true
                            issue = ""
                            jobs.launch {
                                try {
                                    val path = folderPath(folder)
                                    if (path.isEmpty() || !api.projectFolderExists(path)) {
                                        issue = "Couldn’t open this folder. Check the path on the gateway."
                                    } else if (current() && saved == m.prefs.child(FOLDER_DEFAULTS).text(api.profile)) {
                                        m.setScoped(FOLDER_DEFAULTS, api.profile, path)
                                        m.notice = "Project folder saved for " + name + "."
                                    }
                                } catch (e: CancellationException) { throw e }
                                catch (e: Exception) { issue = e.notice() }
                                finally { checking = false }
                            }
                        }, enabled = !checking && folder.isNotBlank() && folder.trim() != saved) {
                            Text(if (checking) "Checking…" else "Save folder")
                        }
                        if (saved.isNotEmpty()) TextButton({
                            if (current()) {
                                m.setScoped(FOLDER_DEFAULTS, api.profile, null)
                                folder = ""
                                issue = ""
                                m.notice = "New chats will use the Bot’s usual folder."
                            }
                        }, enabled = !checking) { Text("Clear folder") }
                    }
                    Text(if (saved.isBlank()) "Using the Bot’s usual folder." else "Saved for new chats on this device.", color = muted)
                }
            }
        }
    }
    review?.let { after ->
        val action = if (after.enabled) "Archive chats after " + after.days + if (after.days == 1) " day" else " days"
            else "Stop archiving inactive chats"
        Confirm("Apply to " + name + "?", action + ". Pinned sessions stay put. Chats already archived remain recoverable.",
            "Apply", { review = null }) {
            if (!current() || saving || before == null) return@Confirm
            saving = true
            jobs.launch {
                try {
                    if (api.demo) m.sampleArchive(api.profile, after)
                    else api.changeArchivePolicy(before, after, ::current)
                    if (current()) {
                        display(after)
                        m.notice = "Archive settings saved."
                    }
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { error = e.notice() }
                finally { saving = false }
            }
        }
    }
}
