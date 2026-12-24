package com.hqbot.android.profiles

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp

internal val ProfileChange.screenTitle: String
    get() = when (this) {
        is ProfileChange.Create -> if (duplicate) "Duplicate Bot" else "New Bot"
        is ProfileChange.Edit -> "Edit Bot"
        is ProfileChange.Transfer -> "Copy model settings"
        is ProfileChange.Rename -> "Change handle"
        is ProfileChange.Delete -> "Delete Bot"
    }

private val ProfileChange.actionLabel: String
    get() = when (this) {
        is ProfileChange.Create -> if (duplicate) "Duplicate Bot" else "Create Bot"
        is ProfileChange.Edit -> "Save changes"
        is ProfileChange.Transfer -> "Replace default model"
        is ProfileChange.Rename -> "Change handle"
        is ProfileChange.Delete -> "Delete Bot permanently"
    }

@Composable
internal fun ProfileWorkflow(state: ProfileManagerState, change: ProfileChange, back: () -> Unit) {
    val policy = state.session.policy()
    val focus = LocalFocusManager.current
    val pending = state.uncertain
    val review = state.review
    // New stages start at the top with the scope and effects visible. No default action
    // is bound to the keyboard's Done key, even after typing the exact confirmation.
    key(pending, review) {
        val scroll = rememberScrollState()
        LaunchedEffect(state.error, state.status, state.notice) {
            if (state.error != null || state.status != null || state.notice != null) scroll.scrollTo(0)
        }
        Column(
            Modifier.fillMaxSize().verticalScroll(scroll).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            ProfileStatus(state)
            when {
                pending != null -> CheckProfileResult(state, change, pending, back)
                review != null -> {
                    ReviewSummary(change, state.session.demo)
                    state.costWarning?.let {
                        HorizontalDivider()
                        ProfileHeading("This model may cost more")
                        ProfileNote(it, error = true, announce = true)
                    }
                    val typed = change.confirmation
                    if (typed != null) {
                        HorizontalDivider()
                        ProfileFact("Type this name and handle to confirm", typed)
                        ProfileField(
                            "Bot name and handle", state.confirmation, enabled = !state.busy,
                            onValue = { state.confirmation = it },
                        )
                    }
                    val problem = change.problem(state.directory, policy)
                    if (problem != null) ProfileNote(problem, error = true)
                    val destructive = change is ProfileChange.Delete
                    Button(
                        enabled = !state.busy && problem == null && (typed == null || state.confirmation == typed),
                        onClick = {
                            focus.clearFocus()
                            state.submit()
                        },
                        colors = if (destructive) ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.error,
                            contentColor = MaterialTheme.colorScheme.onError,
                        ) else ButtonDefaults.buttonColors(),
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) {
                        Text(if (review.approveModelCost) "Accept cost and replace model" else change.actionLabel)
                    }
                    TextButton(onClick = back, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) {
                        Text(if (destructive) "Cancel" else "Go back")
                    }
                }
                else -> {
                    when (change) {
                        is ProfileChange.Create -> TemplateEditor(change, state::edit)
                        is ProfileChange.Edit -> {
                            ProfileHeading(change.target.label)
                            ProfileNote("This changes the name everyone sees. The handle stays @${change.target.id}.")
                            if (state.error != null) {
                                TextButton(onClick = state::refreshEdit, enabled = !state.busy) {
                                    Text("Refresh and keep my edits")
                                }
                            }
                            ProfileField("Display name", change.title, enabled = !state.busy) { state.edit(change.copy(title = it)) }
                            ProfileField("Description", change.description, multiline = true, enabled = !state.busy) {
                                state.edit(change.copy(description = it))
                            }
                        }
                        is ProfileChange.Transfer -> TransferPicker(state.directory, policy, change, state::edit)
                        is ProfileChange.Rename -> {
                            ProfileHeading(change.target.label)
                            ProfileNote("Choose a new handle for mentions and references on this gateway.")
                            ProfileField("New handle", change.next, handle = true) { state.edit(change.copy(next = it)) }
                        }
                        is ProfileChange.Delete -> ReviewSummary(change, state.session.demo)
                    }
                    val problem = change.problem(state.directory, policy)
                    if (problem != null && problem != state.error) {
                        val initialHint = when (change) {
                            is ProfileChange.Create -> change.handle.isEmpty()
                            is ProfileChange.Edit -> !change.titleChanged && !change.descriptionChanged
                            is ProfileChange.Transfer -> change.target == null
                            is ProfileChange.Rename -> change.next.isEmpty()
                            is ProfileChange.Delete -> false
                        }
                        ProfileNote(problem, error = !initialHint)
                    }
                    Button(
                        onClick = {
                            focus.clearFocus()
                            state.reviewDraft()
                        },
                        enabled = problem == null && !state.busy,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    ) { Text("Review changes") }
                    TextButton(onClick = back, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) {
                        Text("Cancel")
                    }
                }
            }
        }
    }
}

@Composable
private fun ProfileField(
    label: String,
    value: String,
    handle: Boolean = false,
    multiline: Boolean = false,
    enabled: Boolean = true,
    onValue: (String) -> Unit,
) {
    OutlinedTextField(
        value = value, onValueChange = onValue, label = { Text(label) },
        enabled = enabled, singleLine = !multiline, minLines = if (multiline) 3 else 1,
        maxLines = if (multiline) 7 else 1,
        modifier = Modifier.fillMaxWidth(),
        keyboardOptions = KeyboardOptions(
            autoCorrectEnabled = false,
            keyboardType = if (handle) KeyboardType.Ascii else KeyboardType.Text,
            imeAction = if (multiline) ImeAction.Default else ImeAction.Done,
        ),
    )
}

@Composable
private fun ProfileOption(title: String, detail: String, selected: Boolean, choose: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp)
            .selectable(selected = selected, role = Role.RadioButton, onClick = choose)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        RadioButton(selected, onClick = null)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (detail.isNotEmpty()) ProfileNote(detail)
        }
    }
}

@Composable
private fun TemplateEditor(change: ProfileChange.Create, edit: (ProfileChange) -> Unit) {
    val source = change.source
    if (source != null) {
        ProfileHeading("From ${source.label}")
        ProfileFact("Model and provider", source.choice?.label.orEmpty())
        if (change.duplicate) DuplicateNotice() else
            ProfileNote("Only these two settings come from @${source.id}. The new Bot starts separately.")
    }
    ProfileField("New Bot handle", change.handle, handle = true) { edit(change.copy(handle = it)) }
    ProfileNote("You can edit the display name after creation.")
    if (change.duplicate) {
        ProfileField("New Bot description", change.description.orEmpty(), multiline = true) {
            edit(change.copy(description = it))
        }
        return
    }
    ProfileHeading("Starter instructions")
    Column(Modifier.selectableGroup()) {
        for (template in ProfileTemplate.entries) {
            if (source == null && template == ProfileTemplate.Blank) continue
            ProfileOption(template.title, template.about, template == change.template) {
                edit(change.copy(template = template))
            }
        }
    }
    if (change.template.instructions.isNotEmpty()) ProfileFact("Instructions", change.template.instructions)
    ProfileField("New Bot description", change.description ?: change.template.about, multiline = true) {
        edit(change.copy(description = it))
    }
}

@Composable
private fun TransferPicker(
    directory: ProfileDirectory,
    policy: ProfilePolicy,
    change: ProfileChange.Transfer,
    edit: (ProfileChange) -> Unit,
) {
    ProfileHeading("From ${change.source.label}")
    ProfileFact("Model and provider", change.source.choice?.label.orEmpty())
    ProfileNote("Choose a Bot to receive both settings. Active, protected and matching Bots are excluded.")
    var search by remember { mutableStateOf("") }
    val choices = directory.rows.filter {
        it.id != change.source.id && it.choice != change.source.choice &&
            directory.lock(it, policy) == null && it.matches(search)
    }
    ProfileField("Find a receiving Bot", search) { search = it }
    if (choices.isEmpty()) {
        ProfileNote("No available Bots match this search.")
    } else {
        LazyColumn(Modifier.fillMaxWidth().heightIn(max = 320.dp).selectableGroup()) {
            items(choices, key = { it.id }) { candidate ->
                ProfileOption(
                    candidate.label, candidate.choice?.label ?: candidate.model ?: "No default model reported",
                    change.target == candidate,
                ) { edit(change.copy(target = candidate)) }
            }
        }
    }
    change.target?.let { ProfileFact("Receiving Bot", it.label) }
}

@Composable
private fun DuplicateNotice() {
    ProfileNote("Hermes copies the current configuration, installed skills, instructions and identity files on this gateway. This can include private text, provider keys and access to the same memory service.")
    ProfileNote("The copy starts without chat history or messaging channels. Confirm only if the new Bot should have this access.", error = true)
}

@Composable
private fun ReviewSummary(change: ProfileChange, demo: Boolean) {
    val scope = if (demo) "in this demo" else "on this gateway"
    when (change) {
        is ProfileChange.Create -> {
            ProfileHeading("Create @${change.handle} $scope")
            change.source?.let {
                ProfileFact("Model and provider from ${it.label}", it.choice?.label.orEmpty())
            }
            ProfileFact("Description", change.about.ifEmpty { "None" })
            if (change.duplicate) {
                val original = requireNotNull(change.source)
                ProfileFact("Display name", original.copyTitle())
                ProfileNote("HQ also copies the face design and section when available. Photos and pins stay with the original Bot.")
                DuplicateNotice()
            } else {
                ProfileFact("Starter instructions", change.template.instructions.ifEmpty { "None" })
                ProfileNote("No chats, memory, files, private instructions, channels or skills are copied.")
            }
            if (!demo) ProfileNote("The new Bot may use this gateway’s default provider sign-in. Check its access before chatting.")
            if (change.source != null && !demo) ProfileNote("Future use of this model may incur charges.")
        }
        is ProfileChange.Edit -> {
            ProfileHeading("Edit ${change.target.label} $scope")
            if (change.titleChanged) {
                ProfileFact("Current display name", change.target.title)
                ProfileFact("New display name", change.title.trim())
            }
            if (change.descriptionChanged) {
                ProfileFact("Current description", change.target.description.ifBlank { "None" })
                ProfileFact("New description", change.description.trim().ifBlank { "Remove description" })
            }
            ProfileNote("The handle stays @${change.target.id}.")
        }
        is ProfileChange.Transfer -> {
            val target = requireNotNull(change.target)
            ProfileHeading("Replace the model for ${target.label}")
            ProfileFact("Current model", target.choice?.label ?: target.model ?: "Not reported")
            ProfileFact("New model from ${change.source.label}", requireNotNull(change.source.choice).label)
            ProfileNote("This changes the default model and provider $scope. The source Bot keeps its settings. Sign-ins stay separate.")
            if (!demo) ProfileNote("Chats and jobs using this default may cost more. Check provider access before use.")
        }
        is ProfileChange.Rename -> {
            ProfileHeading("Change the handle for ${change.target.label}")
            ProfileFact("New handle", "@${change.next}")
            ProfileNote("This renames the profile $scope. Its display name is a separate setting.")
            if (!demo) ProfileNote(
                "Hermes may stop this Bot’s gateway during the rename. Update links, mentions and scripts that use the old handle. Resolve pending requests and drafts first.",
            )
        }
        is ProfileChange.Delete -> {
            ProfileHeading("Delete ${change.target.label}?")
            ProfileNote(
                if (demo) "This removes the fictional Bot from this demo. You can’t undo the change here."
                else "This permanently deletes @${change.target.id} and its chats, memory, skills and settings on the gateway for everyone. You can’t undo this. Check drafts, jobs and group chats before continuing.",
                error = true,
            )
        }
    }
}

@Composable
private fun CheckProfileResult(
    state: ProfileManagerState,
    change: ProfileChange,
    pending: ProfileResult.Unconfirmed,
    back: () -> Unit,
) {
    ProfileNote(pending.message, error = true, announce = true)
    val directory = pending.directory
    if (directory != null) {
        ProfileHeading("Latest directory")
        directory.readOnlyReason?.let { ProfileNote(it, error = true) }
        for (id in listOfNotNull(change.target?.id, change.resultId).distinct()) {
            val bot = directory.find(id)
            ProfileFact("@$id", bot?.title ?: "Not listed")
            if (bot != null && change is ProfileChange.Edit) ProfileFact("Description", bot.description.ifEmpty { "None" })
            if (bot != null && change is ProfileChange.Transfer) ProfileFact("Model", bot.choice?.label ?: "Not reported")
            if (id in directory.unfinished) ProfileNote("The gateway reports an unfinished deletion.", error = true)
        }
    }
    HorizontalDivider()
    ProfileHeading("Your request")
    ReviewSummary(change, state.session.demo)
    Button(
        onClick = state::checkResult, enabled = !state.busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
    ) { Text("Check directory again") }
    TextButton(onClick = back, enabled = !state.busy, modifier = Modifier.fillMaxWidth()) { Text("Back to profiles") }
}
