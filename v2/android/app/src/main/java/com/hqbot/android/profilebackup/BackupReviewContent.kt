package com.hqbot.android.profilebackup

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

@Composable
internal fun ExportSelection(screen: BackupScreen.Select, flow: BackupFlow) {
    Description("Choose the settings to include. Only the values you review will go into the copy.")
    Choices(screen.review, screen.fields, flow::select)
    Button(
        onClick = flow::reviewExport,
        enabled = screen.fields.isNotEmpty(),
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("profilebackup.reviewExport"),
    ) { Text("Review export") }
}

@Composable
private fun Omissions(review: Review) {
    if (review.skipped > 0) {
        val count = review.skipped
        val what = if (count == 1) "entry" else "entries"
        Description("Excluded $count protected or unsupported $what. No excluded value will be copied or changed.")
        if (review.unavailable.isNotEmpty()) {
            Description("Unavailable here — " + review.unavailable.joinToString { it.label } + ".")
            if (review.unavailable.any { it.isList }) {
                Description("A list with an unsupported group is left out in full.")
            }
        }
    }
    if (review.unchanged > 0) Description(settingCount(review.unchanged) + " already matched.")
}

@Composable
private fun Choices(review: Review, fields: Set<Setting>, select: (Set<Setting>) -> Unit) {
    Omissions(review)
    val all = fields.size == review.rows.size
    val export = review.operation == Operation.Export
    TextButton(
        onClick = { select(if (all) emptySet() else review.fields) },
        modifier = Modifier.heightIn(min = 48.dp).testTag("profilebackup.toggleAll"),
    ) { Text((if (all) "Clear selection" else "Select all") + " · " + fields.size + " of " + review.rows.size) }
    for (section in Section.entries) {
        val rows = review.rows.filter { it.setting.section == section }
        if (rows.isEmpty()) continue
        GroupTitle(section.title)
        SettingGroup {
            rows.forEachIndexed { index, row ->
                if (index > 0) HorizontalDivider()
                val field = row.setting
                val description = if (export) field.describe(row.after) else buildString {
                    append("Now · " + field.describe(checkNotNull(row.before)))
                    append("\nAfter · " + field.describe(row.after))
                    if (row.added.isNotEmpty()) append("\nAdds " + row.added.joinToString(", "))
                    if (row.removed.isNotEmpty()) append("\nRemoves " + row.removed.joinToString(", "))
                }
                ChoiceRow(field.label, description, field in fields, "setting." + field.path) { chosen ->
                    select(if (chosen) fields + field else fields - field)
                }
            }
        }
    }
}

@Composable
private fun ExportSummary(screen: BackupScreen.Confirm, flow: BackupFlow, demo: Boolean) {
    Description(
        if (demo) "This replaces your last demo copy in memory."
        else "This is a plain JSON file. Choose a trusted location. No Bot name or account ID is included.",
    )
    GroupTitle(settingCount(screen.rows.size) + " in the copy")
    SettingGroup {
        screen.rows.forEachIndexed { index, row ->
            if (index > 0) HorizontalDivider()
            Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(row.setting.label, style = MaterialTheme.typography.titleSmall)
                Description(row.setting.describe(row.after))
                if (row.setting.isList && (row.after as? PortableValue.Groups)?.names?.isEmpty() == true) {
                    Description("Importing this empty list can clear enabled tool groups.")
                }
            }
        }
    }
    TextButton(onClick = flow::editSelection, modifier = Modifier.heightIn(min = 48.dp)) { Text("Edit selection") }
}

@Composable
private fun Approvals(screen: BackupScreen.Confirm, flow: BackupFlow, bot: String) {
    val consent = screen.consent
    if (screen.needsAccess) {
        val selected = screen.rows.filter { it.setting.sensitive }
        val impact = buildList {
            if (selected.any { it.setting.isList || it.setting == Setting.Enforcement })
                add("Changes which tools $bot can use or when they’re required.")
            val mode = selected.firstOrNull { it.setting == Setting.ApprovalMode }?.after
            if (mode is PortableValue.Choice) {
                add(when (mode.name) {
                    "off" -> "Turns off approval prompts in all chats and jobs for $bot."
                    "smart" -> "Hermes decides when to ask for approval in all chats and jobs for $bot."
                    else -> "Hermes asks before actions that require approval in all chats and jobs for $bot."
                })
            }
            if (selected.any { it.setting == Setting.ApprovalTime || it.setting == Setting.Reload })
                add("Changes how Hermes handles requests for permission.")
            if (selected.any { it.setting == Setting.Checkpoints })
                add("Changes whether Hermes makes a checkpoint before editing files.")
            if (selected.any { it.setting.section == Section.Context }) {
                add("Memory settings affect what the Bot keeps across chats.")
            }
        }.joinToString("\n")
        SettingGroup {
            ChoiceRow("Approve access changes", impact, consent.access, "approveAccess") {
                flow.approve(consent.copy(access = it), screen)
            }
        }
    }
    if (screen.needsApprovalWarning) {
        SettingGroup {
            ChoiceRow(
                "Allow actions without approval",
                "Hermes will be able to act without asking in every chat and job for $bot.",
                consent.withoutPrompts, "approveWithoutPrompts",
            ) { flow.approve(consent.copy(withoutPrompts = it), screen) }
        }
    }
    if (screen.needsRemoval) {
        val removals = screen.rows.filter { it.removed.isNotEmpty() }
        val warning = removals.joinToString("\n") { row ->
            row.setting.label + " loses " + row.removed.joinToString(", ") + "."
        } + if (removals.any { it.clearsList }) {
            "\nAn empty list removes every group in that list. This can disable most tools."
        } else ""
        SettingGroup {
            ChoiceRow("Confirm tool removal", warning, consent.remove, "approveRemoval") {
                flow.approve(consent.copy(remove = it), screen)
            }
        }
    }
    if (screen.resetting) {
        SettingGroup {
            ChoiceRow(
                "Confirm reset for $bot",
                "The selected values will be replaced with Hermes defaults. Export first to keep a copy.",
                consent.reset, "approveReset",
            ) { flow.approve(consent.copy(reset = it), screen) }
        }
    }
}

@Composable
private fun OutcomePicker(screen: BackupScreen.Confirm, flow: BackupFlow) {
    var expanded by remember { mutableStateOf(false) }
    GroupTitle("Demo result")
    Box {
        OutlinedButton(
            onClick = { expanded = true },
            modifier = Modifier.heightIn(min = 48.dp).testTag("profilebackup.outcome"),
        ) {
            Text(screen.outcome.label, Modifier.weight(1f))
            Icon(Icons.Outlined.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            Outcome.entries.forEach { outcome ->
                DropdownMenuItem(
                    text = { Text(outcome.label) },
                    onClick = { expanded = false; flow.simulate(outcome) },
                    modifier = Modifier.testTag("profilebackup.outcome." + outcome.name),
                )
            }
        }
    }
}

@Composable
internal fun ConfirmSettings(
    screen: BackupScreen.Confirm,
    flow: BackupFlow,
    bot: String,
    demo: Boolean,
    readOnly: Boolean,
) {
    if (screen.exporting) {
        ExportSummary(screen, flow, demo)
    } else {
        val source = if (screen.resetting) "Hermes defaults" else "the chosen file"
        Description("Only checked settings on $bot will change to values from $source. Keys, other settings, Bots and chats stay in place.")
        if (screen.review.rows.any { it.setting.isList }) {
            Description("Each checked list replaces the whole list. An empty list clears it. Omitted lists stay as they are.")
        }
        if (!screen.resetting) Description("Only import files you trust.")
        Choices(screen.review, screen.fields, flow::select)
        if (demo) OutcomePicker(screen, flow)
        if (!readOnly && screen.fields.isNotEmpty()) Approvals(screen, flow, bot)
    }

    val label = when {
        screen.exporting -> if (demo) "Save demo copy" else "Save JSON file"
        screen.resetting -> "Reset " + settingCount(screen.fields.size)
        else -> "Import " + settingCount(screen.fields.size)
    }
    val destructive = screen.resetting || screen.needsRemoval || screen.needsApprovalWarning
    Button(
        onClick = { flow.commit(screen) },
        enabled = screen.ready && (screen.exporting || !readOnly),
        colors = if (destructive) ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.error,
            contentColor = MaterialTheme.colorScheme.onError,
        ) else ButtonDefaults.buttonColors(),
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("profilebackup.confirm"),
    ) { Text(label) }
    TextButton(onClick = flow::cancel, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Cancel") }
}
