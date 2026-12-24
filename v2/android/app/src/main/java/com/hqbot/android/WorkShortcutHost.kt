package com.hqbot.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddToHomeScreen
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.work.WorkIcon

internal fun workIntent(context: Context, link: String): Intent {
    require(WorkShortcut.wellFormed(link))
    return destination(context, "tasks").setData(Uri.parse("hq-local://work/" + link))
}

internal class WorkShortcutHost(private val m: HqModel, private val source: MobileGateway) {
    val visit get() = m.workShortcut?.takeIf { it.account == source.accountId && it.route == m.nav.page }
    val demo get() = source.demo
    fun guard(occupied: () -> Boolean) { m.workOccupied = occupied }
    fun release(occupied: () -> Boolean) { if (m.workOccupied === occupied) m.workOccupied = null }
    val enabled get() = m.api === source && !m.switching && m.inForeground && m.online &&
        m.account?.key == source.accountId && (demo || m.currentGateway(source))
    fun consume(request: WorkShortcut): Boolean {
        if (visit !== request) return false
        m.workShortcut = null
        return enabled && request.stillValid(m.account?.key, m.prefs) && m.pages.any { it.id == request.route } &&
            (!request.addTask || !source.readOnly)
    }

    fun pin(context: Context, route: String, owner: String, target: String, label: String) {
        if (!enabled || m.pages.none { it.id == route } || owner.isNotEmpty() && m.bots.count { it.key == owner } != 1)
            return
        val salt = m.prefs.text(WORK_SALT).ifBlank { id() }
        val link = WorkShortcut.create(source.accountId, salt, route, owner, target) ?: return
        if (m.prefs.text(WORK_SALT) != salt) m.set(WORK_SALT, salt)
        if (demo) {
            m.notice = "Sample shortcut ready. Try opening it from Home screen shortcuts."
            m.sampleWorkLink = link
            return
        }
        if (!requestHomeShortcut(context, "work-" + link, label, workIntent(context, link)))
            m.notice = "This launcher can’t add the shortcut. You can still pin the page in Edit Tabs."
    }
}

internal val LocalWorkShortcuts = staticCompositionLocalOf<WorkShortcutHost?> { null }

@Composable
internal fun PinWorkItem(route: String, id: String, owner: String = "") {
    val access = LocalWorkShortcuts.current ?: return
    val context = LocalContext.current
    val kind = when (route) {
        "goals" -> "goal"
        "jobs" -> "job"
        else -> "task"
    }
    var review by remember(access, route, owner, id) { mutableStateOf(false) }
    WorkIcon(Icons.Outlined.AddToHomeScreen, "Add $kind to home screen", access.enabled, "work.pin.$kind") {
        review = true
    }
    if (review) {
        var name by remember { mutableStateOf("HQ " + kind) }
        AlertDialog(onDismissRequest = { review = false },
            title = { Text("Add $kind shortcut") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    Text(if (access.demo) "Try the shortcut in Home screen shortcuts. The sample won’t change your home screen."
                        else "Android will show this name on your home screen. The shortcut opens this $kind on the current gateway.")
                    Spacer(Modifier.height(12.dp))
                    OutlinedTextField(value = name, onValueChange = { value ->
                        if (value.length <= 28 && value.none { it.isISOControl() || it.category == CharCategory.FORMAT })
                            name = value
                    }, label = { Text("Shortcut name") }, singleLine = true, modifier = Modifier.testTag("work.pin.name"))
                    if (route == "jobs") {
                        Spacer(Modifier.height(12.dp))
                        Text("Opening a shortcut never starts the job.")
                    }
                }
            },
            confirmButton = {
                Button({
                    if (review) {
                        review = false
                        access.pin(context, route, owner, id, name.trim())
                    }
                }, Modifier.testTag("work.pin.confirm"), enabled = name.isNotBlank() && access.enabled) {
                    Text(if (access.demo) "Save sample" else "Continue")
                }
            },
            dismissButton = { TextButton({ review = false }) { Text("Cancel") } }
        )
    }
}
