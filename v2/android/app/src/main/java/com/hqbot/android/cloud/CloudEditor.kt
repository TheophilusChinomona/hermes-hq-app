package com.hqbot.android.cloud

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay

@Composable
internal fun EditorPage(flow: CloudFlow, form: Form, canBrowse: Boolean) {
    val current = flow.view ?: return
    val agent = current.selected
    val change = form.change
    val values = flow.inputs
    val focus = LocalFocusManager.current
    val pending = if (agent != null) "Editing ${agent.name}" else "New hosted agent"
    val scope = agent?.organization ?: current.directory.organization
    CloudNote(listOfNotNull(pending, scope).joinToString(" · "))
    if (agent != null && change in setOf(Change.Resize, Change.Grow, Change.Rename, Change.Relay)) {
        CloudGroup("Current settings") {
            when (change) {
                Change.Resize -> CloudFact("Compute", agent.size?.let(::titleWord))
                Change.Grow -> CloudFact("Storage", agent.disk?.let { "$it GB" })
                Change.Rename -> CloudFact("Name", agent.name)
                Change.Relay -> CloudFact("Team Gateway", if (agent.team?.enabled == true) "On" else "Off")
                else -> Unit
            }
        }
    }
    if (change == Change.SetVariable) {
        CloudNote("Use a non-secret setting such as TZ. Enter its value only when confirming. Manage keys and other credentials in Nous Portal.")
    }
    if (change == Change.Relay) CloudNote("Team Gateway connects this agent to messaging services such as Slack and Discord.")
    for (field in form.fields) {
        val value = values[field.key].orEmpty()
        if (field.options.isNotEmpty()) {
            CloudChoice(field, value) { flow.input(field.key, it) }
            if (change == Change.Create && field.key == "region") {
                val suggested = remember(field.options) { nearbyRegion(field.options) }
                if (suggested != null) CloudNote("HQ suggests ${regionName(suggested)} based on this device’s time zone. Choose any listed region.")
            }
        } else {
            val duplicate = field.key in setOf("name", "new_name") &&
                current.directory.agents.any { it.id != agent?.id && it.name.equals(value.trim(), true) }
            val invalidName = field.key == "variable" && value.isNotEmpty() && !canSetName(value.trim())
            val invalid = duplicate || invalidName || value.isNotEmpty() && !field.accepts(value.trim())
            val hint = when {
                duplicate -> "This name is already in use."
                invalidName -> "Use letters, digits and underscores. Start with a letter or underscore and avoid secret names."
                value.length > field.max -> "Use at most ${field.max} characters."
                invalid -> "Check this field before continuing."
                else -> "${value.length} of ${field.max} characters"
            }
            OutlinedTextField(
                value, { flow.input(field.key, it.take(field.max + 1)) },
                modifier = Modifier.fillMaxWidth().testTag("cloud.field.${field.key}"),
                singleLine = true, shape = RoundedCornerShape(9.dp), isError = invalid,
                label = { Text(field.label) }, supportingText = { Text(hint) },
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
            )
        }
    }
    val size = values["size"] ?: values["tier"]
    if (change == Change.Create || change == Change.Resize) {
        PricePreview(size, agent, flow.owner.demo, choosing = size != null)
        if (change == Change.Create) CreditNote(current.directory.balance, flow.owner.demo)
    }
    if (change == Change.Grow) CloudNote(change.warning)
    if (canBrowse && change.paid) CloudAction("Check prices in Nous Portal") { flow.external(CloudLink.Kind.Prices) }
    val ready = try {
        current.preview(change, values)
        true
    } catch (_: CloudFailure) { false }
    CloudAction("Review change", enabled = ready, primary = true, onClick = flow::reviewChange)
    CloudAction("Cancel", onClick = flow::back)
}

@Composable
private fun CreditNote(balance: java.math.BigDecimal?, sample: Boolean) {
    if (sample) return
    val low = balance != null && balance < referenceMinimumCredit
    val message = if (low) "The reported balance is below that amount." else "Check the current minimum in Nous Portal."
    CloudNote("On $PRICE_DATE, creating an agent required ${referenceMinimumCredit.dollars()} in credit. $message", error = low)
}

@Composable
private fun PricePreview(size: String?, agent: Agent?, sample: Boolean, choosing: Boolean = false) {
    val reference = referenceSize(size)
    if (reference == null) {
        CloudNote(when {
            choosing && size.isNullOrEmpty() -> "Choose a size to review its cost."
            sample -> "No sample rate is available for this size."
            else -> "HQ has no reference rate for this size. Check current prices in Nous Portal."
        })
        return
    }
    val old = referenceSize(agent?.size)
    CloudGroup(if (sample) "Sample rates" else "Reference rates · $PRICE_DATE") {
        CloudFact("While running", "${reference.daily} per day")
        CloudFact("30 days running", reference.month)
        CloudFact("While stopped", "${reference.stopped.dollars()} per day")
        if (old != null && old != reference) {
            val delta = reference.running - old.running
            CloudFact("Running cost change", "${delta.abs().dollars()} ${if (delta.signum() > 0) "more" else "less"} per day")
        }
        if (reference.memory >= 8) CloudFact("Bot Screen", "Included with this reference size")
    }
    CloudNote(if (sample) "All amounts are fictional. No machine will be purchased."
    else "Historical examples for the included disk. Extra storage can cost more. Nous Portal shows current prices and required credit.")
}

@Composable
internal fun ReviewPage(flow: CloudFlow, ticket: Review, canBrowse: Boolean) {
    val preview = ticket.preview
    val change = preview.change
    val agent = preview.agent
    val owner = flow.owner
    val target = agent?.organization ?: preview.organization
    val current = agent?.address != null && dashboard(owner.currentGateway) == agent.address
    val previewOnly = !owner.mayChange
    var approved by remember(ticket) { mutableStateOf(false) }
    var typed by remember(ticket) { mutableStateOf("") }
    // One transient input at the final step. No saveable state, autofill or value in Preview.
    var variable by remember(ticket) { mutableStateOf("") }
    var expired by remember(ticket) { mutableStateOf(flow.remaining(ticket) <= 0L) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(ticket, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            try {
                delay(flow.remaining(ticket))
                expired = true
            } finally {
                // A trip to the browser or a locked device always needs fresh confirmation.
                variable = ""
                typed = ""
                approved = false
            }
        }
    }

    CloudGroup(change.title) {
        CloudRow(preview.name, change.warning, icon = Icons.Outlined.Info, destructive = change.destructive)
        CloudFact("Organization", target ?: "Not reported")
        if (!owner.demo) CloudFact("Dashboard", agent?.address)
        if (agent != null) {
            CloudFact("Status", agent.state.title)
            if (change == Change.Resize) CloudFact("Current size", agent.size?.let(::titleWord))
            if (change == Change.Grow) CloudFact("Current storage", agent.disk?.let { "$it GB" })
        }
        for (field in preview.form.fields) {
            val raw = preview.values[field.key]
            if (field.key == "name" && change == Change.Create) continue
            val label = if (change == Change.Rename) "New name" else field.label
            CloudFact(label, if (raw == null) "Portal default" else field.display(raw))
        }
        if (preview.paid || change == Change.Stop) {
            CloudDivider()
            CloudFact("Current estimate", agent?.spend?.line ?: if (agent == null) "Only reported for existing agents" else "Not reported")
            CloudFact("Current balance", preview.balance?.dollars() ?: "Not reported")
        }
    }
    if (current) CloudNote("HQ is using this gateway. Any interruption affects the current chat.", error = true)
    if (change == Change.Grow) {
        CloudNote("Nous Portal hasn’t provided a price for the larger disk. Check the price for this machine before approving.")
    } else if (preview.paid || change == Change.Stop) {
        PricePreview(preview.proposedSize ?: agent?.size, agent, owner.demo)
    }
    if (change == Change.Create) CreditNote(preview.balance, owner.demo)
    if (canBrowse && (preview.paid || change == Change.Stop)) {
        CloudGroup {
            CloudRow("Check current prices", "Nous Portal", external = true) { flow.external(CloudLink.Kind.Prices) }
            CloudDivider()
            CloudRow("Check balance and spending", "Nous Portal", external = true) { flow.external(CloudLink.Kind.Billing) }
        }
    }
    when {
        previewOnly -> CloudNote("Preview only. This device cannot submit the change.")
        expired -> CloudNote(Issue.Expired.words, error = true)
        else -> {
            if (preview.requiresName) {
                Text("Type “${preview.name}” to delete this agent.", style = MaterialTheme.typography.bodyLarge)
                OutlinedTextField(
                    typed, { typed = it.take(129) }, singleLine = true, label = { Text("Agent name") },
                    modifier = Modifier.fillMaxWidth().testTag("cloud.delete.name"),
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
                    isError = typed.isNotEmpty() && typed != preview.name,
                )
            }
            if (preview.requiresValue) {
                OutlinedTextField(
                    variable, { variable = it.take(257) }, singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("cloud.variable.value"),
                    keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                    visualTransformation = PasswordVisualTransformation(),
                    label = { Text("Non-secret value") },
                    isError = variable.isNotEmpty() && !safeVariable(variable),
                    supportingText = { Text("Use a short, non-secret setting. Do not enter passwords, keys or tokens.") },
                )
            }
            if (preview.paid) CostApproval(approved, owner.demo) { approved = it }
            val button = when (change) {
                Change.Wake, Change.WakeDesktop -> change.title
                else -> "Confirm ${change.title.replaceFirstChar { it.lowercaseChar() }}"
            }
            CloudAction(button, enabled = preview.approved(approved, typed, variable), primary = true, destructive = change.destructive) {
                flow.confirm(ticket, approved, typed, variable)
                variable = ""
                typed = ""
                approved = false
            }
        }
    }
    CloudAction(if (expired || previewOnly) "Back" else "Cancel", onClick = flow::back)
}

@Composable
internal fun SampleWorkspace(result: CloudResult.Sample, back: () -> Unit) {
    val agent = result.agent
    var selected by remember(result) { mutableStateOf("Chats") }
    CloudGroup {
        CloudRow(agent.name, if (result.desktop) "Hosted Desktop · Offline sample" else "Connected to this sample gateway",
            face = agent.id.hashCode())
        CloudFact("Status", agent.statusLine)
        CloudFact("Resources", agent.resources)
    }
    CloudNote("This preview stays inside HQ. Your real connections and drafts are unchanged.")
    if (result.desktop) {
        CloudGroup("Workspace") {
            listOf("Chats", "Files", "Jobs", "Settings").forEachIndexed { index, section ->
                if (index > 0) CloudDivider()
                CloudRow(section, if (selected == section) "Selected" else null, isSelected = selected == section) { selected = section }
            }
        }
    }
    CloudGroup("${agent.name} · $selected") {
        when (selected) {
            "Chats" -> CloudRow("Project notes", "${agent.name} collected the field notes and made a short reading list.")
            "Files" -> CloudRow("Field notes.txt", "Sample document · ${agent.name}")
            "Jobs" -> CloudRow("Weekly reading list", "Paused in this offline sample")
            else -> {
                CloudFact("Model", agent.model)
                CloudFact("Version", agent.version)
                CloudFact("Region", agent.region?.let(::regionName))
            }
        }
    }
    CloudAction("Back to ${agent.name}", primary = true, onClick = back)
}
