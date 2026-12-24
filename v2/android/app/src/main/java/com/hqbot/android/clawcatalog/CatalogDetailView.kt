package com.hqbot.android.clawcatalog

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy

private fun CatalogDetail.scope(owner: CatalogOwner): String = when (entry) {
    is HubSkill -> "${owner.profile}’s workspace"
    is InstalledSkill -> "Viewed for ${owner.profile} · Changes apply to all agents on this gateway"
    is GatewayPlugin, is ListedPlugin -> "All agents on this gateway"
    is LibrarySkill -> "${entry.card.source} library"
    is CatalogTool -> "Agent ${owner.profile}"
}

private fun CatalogDetail.identity(owner: CatalogOwner): CatalogFacts = facts(
    "Gateway" to owner.accountLabel,
    "Active agent" to owner.profile,
    "Scope" to scope(owner),
    when (entry) {
        is LibrarySkill -> "Owner"
        is CatalogTool -> "Provided by"
        else -> "Publisher"
    } to (card.publisher ?: if (entry is CatalogTool) null else "Not reported"),
    "Source" to card.source,
    (if (entry is LibrarySkill) "Library revision" else "Version") to
        (card.version ?: if (entry is CatalogTool) null else "Not reported"),
)

@Composable
internal fun CatalogDetailView(navigation: CatalogNavigation, selection: CatalogSelection, back: () -> Unit) {
    val panel = selection.panel
    val detail = selection.detail
    val title = detail?.card?.name ?: selection.entry.card.name
    val parent = if (panel == null) navigation.previous?.detail?.card?.name ?: navigation.current.section.title else title
    Column(Modifier.fillMaxSize().semantics { paneTitle = panel?.title ?: title }) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = back) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to $parent") }
            Text(panel?.title ?: title, modifier = Modifier.weight(1f).padding(horizontal = 4.dp).semantics { heading() },
                style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (panel == null) IconButton(onClick = selection::refresh,
                enabled = detail != null || selection.problem != null) {
                Icon(Icons.Outlined.Refresh, "Refresh details")
            }
        }
        if (panel != null && detail != null) {
            key(panel, selection) { CatalogPanelView(navigation.reader, detail, panel) }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize().testTag("catalog.details"), state = selection.scroll,
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                val problem = selection.problem
                when {
                    problem != null -> item { CatalogProblemView(problem, selection::refresh) }
                    detail == null -> item { CatalogNotice("Loading details…") }
                    else -> {
                        item {
                            CatalogGroup {
                                if (title.length > 24) CatalogHeading(title)
                                Text(detail.card.state, style = MaterialTheme.typography.labelLarge)
                                detail.card.summary?.let { Text(it, style = MaterialTheme.typography.bodyLarge) }
                                if (navigation.reader.owner.sample) CatalogNote("Sample only · Changes stay on this page.")
                                CatalogFactsView(detail.identity(navigation.reader.owner))
                            }
                        }
                        if (detail.overview.isNotEmpty()) item {
                            CatalogGroup {
                                CatalogHeading(when (detail.entry) {
                                    is InstalledSkill -> "Requirements and eligibility"
                                    is HubSkill -> "ClawHub package"
                                    is ListedPlugin -> "Catalog verification"
                                    is GatewayPlugin -> "Gateway inspection"
                                    is LibrarySkill -> "Library details"
                                    is CatalogTool -> "Tool details"
                                })
                                CatalogFactsView(detail.overview)
                            }
                        }
                        if (detail.versions.isNotEmpty()) item {
                            VersionChoices(detail, selection)
                        }
                        if (detail.panels.isNotEmpty()) item {
                            CatalogGroup {
                                detail.panels.forEachIndexed { index, item ->
                                    if (index > 0) HorizontalDivider()
                                    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                        .clickable(role = Role.Button) { selection.panel = item },
                                        verticalAlignment = Alignment.CenterVertically) {
                                        Text(item.title, Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
                                        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null)
                                    }
                                }
                            }
                        }
                        item { CatalogControls(navigation, selection, detail) }
                    }
                }
            }
        }
    }
}

@Composable
private fun CatalogFactsView(rows: CatalogFacts) {
    rows.forEach { (label, value) ->
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
            verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
private fun VersionChoices(detail: CatalogDetail, selection: CatalogSelection) {
    CatalogGroup {
        CatalogHeading("Select a version")
        Column(Modifier.fillMaxWidth().selectableGroup()) {
            detail.versions.forEach { version ->
                val checked = version == selection.chosenVersion
                Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .selectable(checked, role = Role.RadioButton, onClick = { selection.choose(version) })
                    .padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    RadioButton(selected = checked, onClick = null)
                    Text(version, Modifier.weight(1f))
                }
            }
        }
        if (detail.entry is ListedPlugin) {
            CatalogNote("OpenClaw resolves the latest version when it installs this plugin. HQ checks the version before and after.")
        }
    }
}

@Composable
private fun CatalogControls(navigation: CatalogNavigation, selection: CatalogSelection, detail: CatalogDetail) {
    val change = detail.change
    val reader = navigation.reader
    val enabled = when (val item = detail.entry) {
        is InstalledSkill -> item.enabled
        is GatewayPlugin -> if (item.installed == true) item.enabled else null
        else -> null
    }
    val reason = when {
        detail.entry is LibrarySkill || detail.entry is CatalogTool -> detail.restriction
        navigation.reviewer.uncertain -> CatalogOutcome.Unknown.message
        reader.owner.readOnly -> "You can browse this read-only gateway."
        !reader.owner.knownAgent -> "The current agent isn’t in the gateway’s roster."
        detail.restriction != null -> detail.restriction
        change != null && !navigation.reviewer.allows(change) -> "This connection doesn’t permit this change."
        else -> null
    }
    if (change == null && enabled == null && reason == null) return
    val allowed = reason == null && change != null && navigation.review == null && !navigation.sending
    CatalogGroup {
        if (enabled != null) {
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(
                value = enabled, enabled = allowed, role = Role.Switch, onValueChange = { navigation.stage(detail) },
            ), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Column(Modifier.weight(1f)) {
                    Text("Enabled", style = MaterialTheme.typography.titleSmall)
                    CatalogNote("Applies to all agents on this gateway.")
                }
                Switch(checked = enabled, enabled = allowed, onCheckedChange = null)
            }
            if (allowed) CatalogNote("Review before changing this setting.")
        } else if (change != null) {
            val selected = selection.chosenVersion != null && selection.chosenVersion == detail.activeVersion
            if (!selected && allowed) CatalogNote("Select a version to review this installation.")
            Button(onClick = { navigation.stage(detail) }, enabled = allowed && selected,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text("Review installation")
            }
        }
        if (reason != null) CatalogNote(reason)
        val onGateway = detail.installed
        if (onGateway != null && (onGateway is InstalledSkill || onGateway is GatewayPlugin && onGateway.installed == true)) {
            val section = if (onGateway is InstalledSkill) CatalogSection.Skills else CatalogSection.Plugins
            if (section in navigation.sections) TextButton(onClick = { navigation.showInstalled(section, onGateway) }) {
                Text("View installed details")
            }
        } else if (detail.entry is GatewayPlugin && detail.entry.installed == false &&
            CatalogSection.Catalog in navigation.sections) {
            TextButton(onClick = { navigation.findPlugin(detail.entry) }) { Text("Find in catalog") }
        }
    }
}

@Composable
private fun CatalogPanelView(reader: CatalogReader, detail: CatalogDetail, panel: CatalogPanel) {
    var problem by remember { mutableStateOf<CatalogProblem?>(null) }
    var revision by remember { mutableIntStateOf(0) }
    var text by remember { mutableStateOf<String?>(null) }
    if (panel !is CatalogPanel.ListPanel) {
        LaunchedEffect(detail, panel, revision) {
            problem = null
            text = loadCatalog({ problem = it }) { reader.document(detail, panel) }
        }
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { CatalogNote("${detail.card.name} · ${detail.scope(reader.owner)}") }
        val error = problem
        val content = text
        when {
            panel is CatalogPanel.ListPanel -> items(panel.rows) { entry ->
                CatalogGroup { CatalogFactsView(listOf(entry)) }
            }
            error != null -> item { CatalogProblemView(error) { revision++ } }
            content != null -> item { Text(content, style = MaterialTheme.typography.bodyLarge) }
            else -> item { CatalogNotice("Reading document…") }
        }
    }
}

@Composable
internal fun CatalogConfirmation(
    owner: CatalogOwner,
    review: CatalogReview,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val change = review.change
    val detail = review.detail
    val objectName = when (change) {
        is CatalogChange.InstallSkill, is CatalogChange.ToggleSkill -> "skill"
        is CatalogChange.InstallPlugin, is CatalogChange.TogglePlugin -> "plugin"
    }
    val consequence = when (change) {
        is CatalogChange.InstallSkill ->
            "Adds this release to ${owner.profile}’s workspace. It can change how the agent uses tools."
        is CatalogChange.InstallPlugin ->
            "Installs and enables code on this gateway for all agents. OpenClaw resolves the latest release at install time. It may change. HQ checks the installed version afterward."
        is CatalogChange.ToggleSkill ->
            "Changes the skill configuration for all agents on this gateway."
        is CatalogChange.TogglePlugin -> if (change.turnOn)
            "Allows the plugin to run on this gateway for all agents."
        else "Disables the plugin for every agent on this gateway."
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(securePolicy = if (owner.sample) SecureFlagPolicy.Inherit else SecureFlagPolicy.SecureOn),
        title = { Text("${change.verb} $objectName?") },
        text = {
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                CatalogHeading(detail.card.name)
                Text(consequence)
                if (owner.sample) CatalogNotice("Sample only. No gateway will be changed.")
                val state = when (change.enabled) {
                    true -> "Disabled → Enabled"
                    false -> "Enabled → Disabled"
                    null -> if (change is CatalogChange.InstallPlugin) "Not installed → Installed and enabled"
                        else "Not installed → Installed"
                }
                CatalogFactsView(facts("Change" to state))
                CatalogFactsView(detail.identity(owner))
                CatalogFactsView(detail.overview)
                for (panel in detail.panels.filterIsInstance<CatalogPanel.ListPanel>()) {
                    CatalogHeading(panel.title)
                    CatalogFactsView(panel.rows)
                }
            }
        },
        confirmButton = { Button(onClick = onConfirm, modifier = Modifier.heightIn(min = 48.dp)) { Text(change.verb) } },
        dismissButton = { TextButton(onClick = onDismiss, modifier = Modifier.heightIn(min = 48.dp)) { Text("Cancel") } },
    )
}
