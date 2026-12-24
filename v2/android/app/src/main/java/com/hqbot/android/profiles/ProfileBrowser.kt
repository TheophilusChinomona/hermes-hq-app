package com.hqbot.android.profiles

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

@Composable
internal fun ProfileNote(text: String, error: Boolean = false, announce: Boolean = false) {
    Text(
        text,
        style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = if (announce) Modifier.semantics { liveRegion = LiveRegionMode.Polite } else Modifier,
    )
}

@Composable
internal fun ProfileStatus(state: ProfileManagerState) {
    if (state.session.demo) ProfileNote("Demo · Changes stay in memory on this device.")
    state.status?.let { ProfileNote(it, announce = true) }
    state.notice?.let { ProfileNote(it, announce = true) }
    state.error?.let { ProfileNote(it, error = true, announce = true) }
}

@Composable
internal fun ProfileHeading(label: String) {
    Text(
        label,
        style = MaterialTheme.typography.titleMedium,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
internal fun ProfileFact(label: String, value: String) {
    Column(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyLarge)
    }
}

private fun ManagedBot.summary(policy: ProfilePolicy): String {
    val tags = buildList {
        if (primary) add("Default")
        if (id.equals(policy.current, true)) add("Current")
        else if (active) add("Active")
        if (working) add("Working")
        if (hidden) add("Hidden")
        if (pinned) add("Pinned")
        if (policy.protects(id) && !primary && !id.equals(policy.current, true)) add("Protected")
    }
    return (listOf("@$id") + tags).joinToString(" · ")
}

private fun ManagedBot.modelSummary(): String = listOfNotNull(
    model, provider, skills?.let { if (it == 1) "1 skill" else "$it skills" },
).joinToString(" · ")

@Composable
private fun ProfileIdentity(bot: ManagedBot, policy: ProfilePolicy, showModel: Boolean) {
    val colors = MaterialTheme.colorScheme
    Row(
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Surface(
            modifier = Modifier.clearAndSetSemantics {},
            shape = CircleShape,
            color = if (bot.primary) colors.primaryContainer else colors.secondaryContainer,
        ) {
            Box(Modifier.defaultMinSize(40.dp, 40.dp).padding(6.dp), contentAlignment = Alignment.Center) {
                val initial = bot.title.ifBlank { bot.id }.let { String(Character.toChars(it.codePointAt(0))) }
                Text(initial.uppercase(), style = MaterialTheme.typography.titleMedium)
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(bot.title, style = MaterialTheme.typography.titleMedium)
            ProfileNote(bot.summary(policy))
            if (showModel) bot.modelSummary().takeIf { it.isNotBlank() }?.let { ProfileNote(it) }
        }
    }
}

@Composable
internal fun ProfileBrowser(state: ProfileManagerState, listState: LazyListState) {
    val directory = state.directory
    val policy = state.session.policy()
    val displayed = directory.rows.filter { it.matches(state.query) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val search: (String) -> Unit = {
        state.query = it
        scope.launch { listState.scrollToItem(0) }
    }
    LazyColumn(
        state = listState,
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 16.dp),
    ) {
        item(key = "directory-header") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                ProfileStatus(state)
                OutlinedTextField(
                    value = state.query, onValueChange = search, singleLine = true,
                    label = { Text("Find a Bot") },
                    placeholder = { Text("Name, handle, model or provider") },
                    leadingIcon = { Icon(Icons.Outlined.Search, null) },
                    trailingIcon = {
                        if (state.query.isNotEmpty()) {
                            IconButton(onClick = { search("") }) { Icon(Icons.Outlined.Close, "Clear search") }
                        }
                    },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
                    modifier = Modifier.fillMaxWidth(),
                )
                directory.readOnlyReason?.let { ProfileNote(it, error = true) }
                if (directory.unfinished.isNotEmpty()) {
                    ProfileNote(
                        "Unfinished deletion on the gateway for " +
                            directory.unfinished.joinToString { "@$it" } +
                            ". Check the gateway before reusing these handles.",
                        error = true,
                    )
                }
                if (!state.busy && directory.rows.isNotEmpty() && directory.readOnlyReason == null) {
                    OutlinedButton(
                        onClick = {
                            focus.clearFocus()
                            state.start(ProfileChange.Create("", ProfileTemplate.Planner))
                        },
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) {
                        Icon(Icons.Outlined.Add, null)
                        Text("New Bot from template", Modifier.padding(start = 8.dp))
                    }
                }
                if (displayed.isNotEmpty()) {
                    val count = if (displayed.size == 1) "1 profile" else "${displayed.size} profiles"
                    ProfileHeading(count)
                } else if (!state.busy && state.query.isNotBlank()) {
                    ProfileNote("No Bots match this search. Try a different name, handle or model.")
                    TextButton(onClick = { search("") }) { Text("Clear search") }
                } else if (!state.busy) {
                    TextButton(onClick = state::refresh) { Text("Refresh profiles") }
                }
            }
        }
        items(displayed, key = { "bot/" + it.id }) { bot ->
            Row(
                Modifier.fillMaxWidth().heightIn(min = 64.dp)
                    .clickable(enabled = !state.busy, role = Role.Button, onClickLabel = "View profile") {
                        focus.clearFocus()
                        state.open(bot)
                    }.padding(vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(Modifier.weight(1f)) { ProfileIdentity(bot, policy, showModel = true) }
                Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null)
            }
            HorizontalDivider(Modifier.padding(start = 52.dp))
        }
    }
}

@Composable
private fun ProfileActionRow(label: String, detail: String, danger: Boolean = false, action: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .clickable(role = Role.Button, onClick = action).padding(vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                label, style = MaterialTheme.typography.titleMedium,
                color = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
            )
            ProfileNote(detail)
        }
        Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null)
    }
}

@Composable
internal fun ProfileDetails(state: ProfileManagerState, bot: ManagedBot) {
    val directory = state.directory
    val policy = state.session.policy()
    val protectedReason = directory.lock(bot, policy)
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        ProfileStatus(state)
        ProfileIdentity(bot, policy, showModel = false)
        if (bot.description.isNotBlank()) Text(bot.description, style = MaterialTheme.typography.bodyLarge)
        if (bot.previousNames.isNotEmpty()) ProfileFact("Previous handles", bot.previousNames.joinToString { "@$it" })
        HorizontalDivider()
        ProfileFact("Default model", bot.model ?: "Not reported")
        bot.provider?.let { ProfileFact("Provider", it) }
        bot.skills?.let { ProfileFact("Skills installed", it.toString()) }
        if (directory.readOnlyReason == null && bot.identityIssue == null &&
            directory.unfinished.none { it.equals(bot.id, true) } && bot.choice != null) {
            HorizontalDivider()
            ProfileHeading("Reuse model settings")
            if (bot.path != null && !bot.working) {
                ProfileActionRow("Duplicate Bot", "Review a copy of the Bot’s configuration, skills and instructions.") {
                    state.duplicate(bot)
                }
            }
            ProfileActionRow("Use as template", "Create an independent Bot with this model and provider.") {
                state.start(
                    ProfileChange.Create(
                        suggestCopy(bot.id, directory.taken(policy)), ProfileTemplate.Blank, source = bot,
                    ),
                )
            }
            if (directory.rows.any { it.id != bot.id && it.choice != bot.choice && directory.lock(it, policy) == null }) {
                ProfileActionRow("Copy to another Bot", "Choose which Bot’s default model to replace.") {
                    state.start(ProfileChange.Transfer(bot))
                }
            }
        }
        HorizontalDivider()
        if (protectedReason != null) {
            ProfileNote(protectedReason)
        } else {
            if (bot.revision != null && bot.editableMeta != null) {
                ProfileActionRow("Edit Bot", "Change the display name and description. Keep @${bot.id}.") {
                    state.start(ProfileChange.Edit(bot))
                }
            } else {
                ProfileNote("The gateway’s display record can’t be safely edited here. Check Bot Info.")
            }
            ProfileActionRow("Change handle", "Rename @${bot.id} on the gateway.") {
                state.start(ProfileChange.Rename(bot))
            }
            ProfileActionRow("Delete Bot", "Permanently remove this Bot and its chats.", danger = true) {
                state.start(ProfileChange.Delete(bot))
            }
        }
    }
}
