package com.hqbot.android.profilebackup

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.FileDownload
import androidx.compose.material.icons.outlined.FileUpload
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp

@Composable
internal fun Feedback(notice: Notice) {
    val colors = MaterialTheme.colorScheme
    Surface(
        modifier = Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("profilebackup.status"),
        color = if (notice.error) colors.errorContainer else colors.secondaryContainer,
        contentColor = if (notice.error) colors.onErrorContainer else colors.onSecondaryContainer,
        shape = MaterialTheme.shapes.medium,
    ) {
        Text(notice.text, Modifier.padding(14.dp), style = MaterialTheme.typography.bodyMedium)
    }
}

@Composable
internal fun Description(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun GroupTitle(title: String) {
    Text(title, Modifier.padding(top = 4.dp).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun SettingGroup(content: @Composable () -> Unit) {
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        contentColor = MaterialTheme.colorScheme.onSurface,
    ) { Column { content() } }
}

@Composable
internal fun ChoiceRow(
    label: String,
    description: String,
    checked: Boolean,
    tag: String,
    change: (Boolean) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .toggleable(value = checked, role = Role.Checkbox, onValueChange = change)
            .testTag("profilebackup.$tag").padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = checked, onCheckedChange = null)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(label, style = MaterialTheme.typography.titleSmall)
            Description(description)
        }
    }
}

@Composable
private fun BackupAction(
    name: String,
    details: String,
    tag: String,
    icon: ImageVector? = null,
    destructive: Boolean = false,
    enabled: Boolean = true,
    click: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val accent = when {
        !enabled -> colors.onSurfaceVariant
        destructive -> colors.error
        else -> colors.primary
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled, role = Role.Button, onClick = click)
            .testTag("profilebackup.$tag").padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, contentDescription = null, modifier = Modifier.size(24.dp), tint = accent)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(name, style = MaterialTheme.typography.titleMedium, color = accent)
            Description(details)
        }
    }
}

@Composable
internal fun BackupHome(
    screen: BackupScreen.Home,
    demo: Boolean,
    readOnly: Boolean,
    flow: BackupFlow,
    close: () -> Unit,
) {
    screen.status?.let { Feedback(it) }
    if (screen.verify.isNotEmpty()) {
        OutlinedButton(
            onClick = flow::verify,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("profilebackup.verify"),
        ) { Text("Check current values") }
    }
    if (demo) {
        Description("Offline demo. Copies and changes stay in memory until you leave this page.")
    } else {
        Description("These settings belong to this Bot across devices. App preferences have their own backup.")
    }
    SettingGroup {
        BackupAction(
            "Export settings",
            if (demo) "Choose values and review a demo copy." else "Choose values to save in a JSON file.",
            "export", Icons.Outlined.FileDownload,
        ) { flow.start(Operation.Export) }
        HorizontalDivider()
        BackupAction(
            "Import settings",
            if (demo) "Review a demo file or your last copy." else "Choose a Hermes JSON file and review each change.",
            "import", Icons.Outlined.FileUpload, enabled = !readOnly,
        ) { flow.start(Operation.Import) }
        HorizontalDivider()
        BackupAction(
            "Reset to defaults",
            "Compare supported settings with Hermes defaults. Keys, Bots and chats stay in place.",
            "reset", Icons.Outlined.RestartAlt, destructive = true, enabled = !readOnly,
        ) { flow.start(Operation.Reset) }
    }
    Description("Backups leave out passwords, keys, tokens, account details, custom text and connections. Other unsupported settings stay as they are.")
    TextButton(onClick = close, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Done") }
}

@Composable
internal fun DemoPicker(current: String, options: Map<String, String>, select: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(
            onClick = { expanded = true },
            modifier = Modifier.heightIn(min = 48.dp).testTag("profilebackup.bot"),
        ) {
            Text("Demo Bot · $current")
            Icon(Icons.Outlined.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (id, label) ->
                DropdownMenuItem(
                    text = { Text(label) },
                    onClick = { expanded = false; select(id) },
                    modifier = Modifier.testTag("profilebackup.bot.$id"),
                )
            }
        }
    }
}

@Composable
internal fun ExamplePicker(hasCopy: Boolean, choose: (Example) -> Unit) {
    Description("Choose an in-memory example. You can cancel during review.")
    SettingGroup {
        Example.entries.forEachIndexed { index, example ->
            if (index > 0) HorizontalDivider()
            val enabled = example != Example.Saved || hasCopy
            BackupAction(
                example.title, if (enabled) example.detail else "Export settings first to create a demo copy.",
                "example." + example.name, enabled = enabled,
            ) { choose(example) }
        }
    }
}
