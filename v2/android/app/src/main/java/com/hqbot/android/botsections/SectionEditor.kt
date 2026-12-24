package com.hqbot.android.botsections

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.outlined.ArrowDownward
import androidx.compose.material.icons.outlined.ArrowUpward
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.RemoveCircleOutline
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalAccessibilityManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import org.json.JSONObject

/**
 * create optionally files profile. move with a blank profile opens a Bot picker.
 * manage accepts a section ID or shows all user sections when blank.
 * save replaces the account's entire dedicated section document. For demo it
 * must only replace the in-memory copy. No demo action calls Hermes or refresh.
 */
@Composable
fun SectionEditor(
    api: HqApi,
    bots: List<SectionBot>,
    state: JSONObject,
    mode: String,
    profile: String,
    section: String,
    current: () -> Boolean,
    save: (JSONObject) -> Unit,
    refresh: () -> Unit,
    onClose: () -> Unit,
) {
    key(mode, profile, section) {
        val owner = remember { api.accountId }
        val openedProfile = remember { api.profile }
        val demo = remember { api.demo }
        val doc = remember(state) { SectionBook.read(state) }
        val initial = remember { doc.scoped(owner, demo) }
        val sameAccount = api.accountId == owner && api.profile == openedProfile && api.demo == demo
        if (!sameAccount || !current() || initial == null || doc.scoped(owner, demo) == null ||
            api.readOnly && !demo) {
            AlertDialog(
                onDismissRequest = onClose,
                title = { Text("Bot sections") },
                text = {
                    Text(
                        if (sameAccount && api.readOnly && !demo) "This gateway is read-only."
                        else "The account or Bot changed. Reopen this editor from Bots."
                    )
                },
                confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
            )
        } else {
            val latestApi by rememberUpdatedState(api)
            val latestBots by rememberUpdatedState(bots)
            val latestDoc by rememberUpdatedState(doc)
            val isCurrent by rememberUpdatedState(current)
            val replace by rememberUpdatedState(save)
            val reload by rememberUpdatedState(refresh)
            val close by rememberUpdatedState(onClose)
            val scope = rememberCoroutineScope()
            val model = remember {
                var lastInput = doc
                var lastSave = initial.layout(bots).book
                val gateway = SectionGateway(
                    demo,
                    current = {
                        val active = latestApi
                        isCurrent() && active.accountId == owner && active.profile == openedProfile &&
                            active.demo == demo && (demo || !active.readOnly) &&
                            (latestDoc == lastInput || lastSave.acceptsRefresh(latestDoc))
                    },
                    rpc = { method, params ->
                        val active = latestApi
                        if (method == "profiles.configure") {
                            val target = params.stringField("name")
                            if (target.isBlank() || latestBots.count { it.key == target } != 1 ||
                                active.profiles.isNotEmpty() && target !in active.profiles) unavailable()
                        }
                        active.rpc(method, params)
                    },
                )
                SectionDialogModel(
                    scope, initial, { latestBots }, gateway,
                    save = {
                        lastInput = latestDoc
                        lastSave = SectionBook.read(it)
                        replace(it)
                    },
                    refresh = { reload() },
                    close = { close() },
                )
            }
            LaunchedEffect(model) { model.open(mode, profile, section) }
            SectionDialog(model, bots)
        }
    }
}

@Composable
private fun SectionDialog(model: SectionDialogModel, bots: List<SectionBot>) {
    val page = model.page
    val records = model.book.records
    if (page is SectionPage.Deleted) {
        val accessibility = LocalAccessibilityManager.current
        LaunchedEffect(page) {
            val timeout = accessibility?.calculateRecommendedTimeoutMillis(
                8_000L, containsText = true, containsControls = true,
            ) ?: 8_000L
            delay(timeout)
            if (model.page === page) model.back()
        }
    }
    AlertDialog(
        onDismissRequest = model::back,
        title = { Text(page.heading()) },
        text = {
            key(page) {
                Column(
                    Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (model.book.demo) Hint("Demo changes last for this session.")
                    when (page) {
                        SectionPage.PickBot -> {
                            if (bots.isEmpty()) Text("There are no Bots to move.")
                            bots.forEach { bot ->
                                ActionRow(bot.label(), enabled = bot.key.isNotBlank()) {
                                    model.move(bot.key, page)
                                }
                            }
                        }
                        SectionPage.Sections -> {
                            if (records.isEmpty()) Text("Create a section to organize your Bots.")
                            records.forEach { item ->
                                ActionRow(item.label(records), Icons.Outlined.Folder) { model.manage(item) }
                            }
                            ActionRow("New Section…", Icons.Outlined.CreateNewFolder) { model.name() }
                        }
                        is SectionPage.Move -> {
                            Text(page.bot.label(), style = MaterialTheme.typography.titleMedium)
                            if (page.bot.pinned) Hint("This Bot stays pinned. Choose where it goes when unpinned.")
                            records.forEach { item ->
                                val here = item.id == page.home?.id
                                ActionRow(
                                    item.label(records), Icons.Outlined.Folder,
                                    enabled = !here, checked = here,
                                ) { model.prepare(SectionEdit.FileBot(page.bot.key, item)) }
                            }
                            ActionRow("New Section…", Icons.Outlined.CreateNewFolder) { model.name(bot = page.bot) }
                            if (page.canRemove) {
                                ActionRow("Remove from Section", Icons.Outlined.RemoveCircleOutline) {
                                    model.prepare(SectionEdit.FileBot(page.bot.key, null))
                                }
                            }
                        }
                        is SectionPage.Manage -> {
                            val item = page.item
                            val index = records.indexOf(item)
                            Text(item.label(records), style = MaterialTheme.typography.titleMedium)
                            ActionRow("Rename…", Icons.Outlined.Edit) { model.name(item) }
                            ActionRow("Move Up", Icons.Outlined.ArrowUpward, enabled = index > 0) {
                                model.reorder(item, -1)
                            }
                            ActionRow("Move Down", Icons.Outlined.ArrowDownward, enabled = index in 0 until records.lastIndex) {
                                model.reorder(item, 1)
                            }
                            ActionRow("Delete Section", Icons.Outlined.Delete, destructive = true) {
                                model.prepare(SectionEdit.Delete(item, index))
                            }
                        }
                        is SectionPage.Name -> SectionNameField(page, model)
                        is SectionPage.Discard -> Text("The section name you entered will be lost.")
                        is SectionPage.Confirm -> ReviewChanges(page.review)
                        is SectionPage.Reading -> Status("Checking sections…")
                        is SectionPage.Saving -> {
                            val total = page.review.writes.size
                            Status(
                                when {
                                    page.stop -> "Finishing the current change before restoring the section…"
                                    total > 1 -> "Saved " + page.completed + " of $total changes."
                                    else -> "Saving changes…"
                                }
                            )
                        }
                        is SectionPage.Problem -> {
                            Status(page.message, error = true)
                            page.undo?.let { undo ->
                                ActionRow("Undo moves", Icons.AutoMirrored.Outlined.Undo) { model.prepare(undo, null) }
                            }
                        }
                        is SectionPage.Deleted -> Status("Deleted “" + page.undo.deletion.item.name + "”.")
                        is SectionPage.Restored -> {
                            val count = page.skipped
                            Status(
                                if (count == 1) "One Bot changed or is unavailable. Its section was left alone."
                                else "$count Bots changed or are unavailable. Their sections were left alone."
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            when (page) {
                is SectionPage.Name -> {
                    val valid = page.changed && nameProblem(page.draft, records, page.item?.id.orEmpty()) == null
                    Button(onClick = { model.submit(page) }, enabled = valid) {
                        Text(if (page.bot == null && page.item == null) "Create" else "Review")
                    }
                }
                is SectionPage.Confirm -> {
                    val edit = page.review.edit
                    val label = when (edit) {
                        is SectionEdit.Delete -> "Delete Section"
                        is SectionEdit.Rename -> "Rename"
                        is SectionEdit.Restore -> "Restore"
                        is SectionEdit.FileBot -> when {
                            edit.create -> "Create and move"
                            edit.to == null -> "Remove"
                            else -> "Move"
                        }
                    }
                    if (edit is SectionEdit.Delete) {
                        DestructiveButton(label) { model.confirm(page) }
                    } else Button(onClick = { model.confirm(page) }) { Text(label) }
                }
                is SectionPage.Saving -> if (page.review.edit is SectionEdit.Delete) {
                    TextButton(onClick = { page.stop = true }, enabled = !page.stop) { Text("Undo") }
                }
                is SectionPage.Deleted -> Button(onClick = { model.prepare(page.undo, null) }) { Text("Undo") }
                is SectionPage.Problem -> page.retry?.let { retry ->
                    Button(onClick = { model.prepare(retry, page.back) }) {
                        Text(if (retry is SectionEdit.Restore) "Try again" else "Review again")
                    }
                }
                is SectionPage.Discard -> DestructiveButton("Discard") { model.returnTo(page.form.back) }
                else -> Unit
            }
        },
        dismissButton = {
            if (page !is SectionPage.Saving) {
                val label = when (page) {
                    is SectionPage.Discard -> "Keep editing"
                    is SectionPage.Deleted, is SectionPage.Restored -> "Done"
                    is SectionPage.Confirm -> "Back"
                    is SectionPage.Problem -> if (page.back == null) "Close" else "Back"
                    else -> "Cancel"
                }
                TextButton(onClick = model::back) { Text(label) }
            }
        },
    )
}

private fun SectionPage.heading(): String = when (this) {
    SectionPage.PickBot -> "Choose a Bot"
    SectionPage.Sections -> "Bot sections"
    is SectionPage.Move -> "Move to Section"
    is SectionPage.Manage -> "Manage Section"
    is SectionPage.Name -> if (item == null) "New Section" else "Rename Section"
    is SectionPage.Discard -> "Discard changes?"
    is SectionPage.Confirm -> if (review.edit is SectionEdit.Delete) "Delete section?" else "Review changes"
    is SectionPage.Reading -> "Bot sections"
    is SectionPage.Saving -> "Saving changes"
    is SectionPage.Problem -> "Couldn’t finish"
    is SectionPage.Deleted -> "Section deleted"
    is SectionPage.Restored -> "Section restored"
}

private fun SectionBot.label() = if (name.isBlank() || name == key) "@$key" else "$name · @$key"

private fun UserSection.label(records: List<UserSection>) =
    if (records.count { it.name.foldName() == name.foldName() } > 1) "$name · $id" else name

@Composable
private fun SectionNameField(form: SectionPage.Name, model: SectionDialogModel) {
    val focus = remember { FocusRequester() }
    val problem = nameProblem(form.draft, model.book.records, form.item?.id.orEmpty())
    val invalid = form.draft.isNotEmpty() && problem != null
    form.bot?.let { Text(it.label(), style = MaterialTheme.typography.titleMedium) }
    OutlinedTextField(
        value = form.draft,
        onValueChange = { form.draft = it },
        modifier = Modifier.fillMaxWidth().focusRequester(focus),
        label = { Text("Section name") },
        singleLine = true,
        isError = invalid,
        supportingText = { Text(if (invalid) problem.orEmpty() else "Up to 40 characters") },
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words, imeAction = ImeAction.Done),
        keyboardActions = KeyboardActions(onDone = { model.submit(form) }),
    )
    if (form.item == null && form.bot == null) Hint("Empty sections and section order stay on this device.")
    LaunchedEffect(focus) { focus.requestFocus() }
}

@Composable
private fun ReviewChanges(review: SectionReview) {
    val change = review.edit
    val count = review.writes.size
    val total = if (count == 1) "1 Bot" else "$count Bots"
    val records = review.book.records
    val description = when (change) {
        is SectionEdit.Rename -> when {
            count == 0 -> "Rename “" + change.item.label(records) + "” to “" + change.name + "” on this device."
            change.item.name == change.name -> "Finish updating $total in “" + change.name + "”."
            else -> "Rename “" + change.item.label(records) + "” to “" + change.name + "” for $total."
        }
        is SectionEdit.Delete -> "Delete “" + change.item.label(records) + "” and move $total to Unassigned."
        is SectionEdit.FileBot -> when {
            change.create -> "Create “" + change.to?.name + "” and move this Bot there."
            change.to == null -> "Move this Bot to Unassigned."
            else -> "Move this Bot to “" + change.to.label(records) + "”."
        }
        is SectionEdit.Restore -> "Restore “" + change.deletion.item.name + "”."
    }
    Text(description, style = MaterialTheme.typography.bodyLarge)
    if (count > 0 && !review.book.demo) Hint("Section membership is shared across devices.")
    for (write in review.writes) {
        val profile = write.profile
        Column(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Text(profile.bot.label(), style = MaterialTheme.typography.titleSmall)
            if (change is SectionEdit.FileBot) {
                val source = write.from?.label(records) ?: when {
                    !profile.bot.hasSection() -> UNASSIGNED
                    profile.bot.sectionName.isNotBlank() -> profile.bot.sectionName
                    else -> profile.bot.sectionId
                }
                Hint("From “$source”")
            }
            if (profile.bot.pinned) Hint("Stays pinned. The new section applies when unpinned.")
            if (profile.hidden) Hint("Stays hidden.")
        }
    }
}

@Composable
private fun ActionRow(
    label: String,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    checked: Boolean = false,
    destructive: Boolean = false,
    action: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val ink = when {
        checked -> colors.primary
        !enabled -> colors.onSurface.copy(alpha = 0.38f)
        destructive -> colors.error
        else -> colors.onSurface
    }
    Row(
        Modifier.fillMaxWidth().clip(MaterialTheme.shapes.small)
            .clickable(enabled = enabled, role = Role.Button, onClick = action)
            .semantics { if (checked) selected = true }
            .heightIn(min = 48.dp).padding(horizontal = 8.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(if (checked) Icons.Outlined.Check else icon, contentDescription = null, tint = ink)
        Text(label, modifier = Modifier.weight(1f), color = ink, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
private fun Hint(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun Status(text: String, error: Boolean = false) {
    Text(
        text, modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
    )
}

@Composable
private fun DestructiveButton(label: String, action: () -> Unit) {
    Button(
        onClick = action,
        colors = ButtonDefaults.buttonColors(
            containerColor = MaterialTheme.colorScheme.error,
            contentColor = MaterialTheme.colorScheme.onError,
        ),
    ) { Text(label) }
}
