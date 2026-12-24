package com.hqbot.android.projects

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.ActionIcon
import com.hqbot.android.LocalActionModel
import com.hqbot.android.PlateButton
import com.hqbot.android.controlPlate

/** The project, not the global Sessions button, owns New Chat while its page is open. */
@Composable
internal fun ProjectTopBar(
    state: ProjectsState, project: Project?, canStart: Boolean,
    callbacks: ProjectCallbacks, back: () -> Unit,
) {
    val strong = LocalActionModel.current?.prefs?.optBoolean("contrast") == true
    Row(Modifier.fillMaxWidth().padding(top = 6.dp, bottom = 8.dp).heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            Row(Modifier.controlPlate(strong, CircleShape).clickable(role = Role.Button, onClick = back)
                .heightIn(min = 48.dp).padding(start = 8.dp, end = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, "Back")
                Text("Projects", maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        if (project != null && canStart && state.canEdit && !project.archived &&
            !state.prefs[project.key].archived && validFolder(project.root) && state.availableBots(project).isNotEmpty()) {
            val bot = if (state.settingsReady) state.defaultBot(project) else null
            val label = if (bot == null) "New chat in " + project.name else "New chat with " + state.prefs.botName(bot)
            PlateButton(strong) {
                ActionIcon(label, "edit") {
                    if (state.selected == project.selection && state.canEdit) state.startChat(project, callbacks)
                }
            }
        }
    }
}
