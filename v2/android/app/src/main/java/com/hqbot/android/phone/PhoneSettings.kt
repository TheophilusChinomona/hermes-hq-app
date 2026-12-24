@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.phone

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.calls.CallNote
import com.hqbot.android.calls.CallSwitch

private const val CREATE = "@create"

/** The editing state contains only new webhook inputs. A previously saved endpoint is never prefilled. */
internal data class SetupDraft(
    val number: String, val connection: String, val assistant: String,
    val callingFor: String = "", val recording: Boolean = false, val ask: Boolean = false,
    val questionUrl: String = "", val repair: Boolean = false, val outbound: String = "",
    val country: String = "", val eventUrl: String = "", val optimize: Boolean = false
) {
    override fun toString() = "SetupDraft"
    fun choices(): PhoneChoices {
        phoneRequire(number.isNotEmpty() && connection.isNotEmpty() && assistant.isNotEmpty(),
            "Choose a caller number, a connection and an assistant.")
        val voice = if (connection == CREATE || repair) {
            phoneRequire(outbound.isNotEmpty(), "Choose an outbound voice profile.")
            val target = if (outbound == CREATE) OutboundTarget.Create(country) else OutboundTarget.Use(outbound)
            VoiceTarget.Configure(connection.takeUnless { it == CREATE }, target,
                eventUrl.trim().takeIf { it.isNotEmpty() }?.let { PhoneHook.parse(it) })
        } else VoiceTarget.Use(connection)
        return PhoneChoices(number, voice,
            if (assistant == CREATE) AssistantTarget.Create else AssistantTarget.Use(assistant, optimize),
            callingFor, recording, when {
                !ask -> QuestionTarget.Off
                questionUrl.isBlank() -> QuestionTarget.Keep
                else -> QuestionTarget.Set(PhoneHook.parse(questionUrl.trim()))
            })
    }

    companion object {
        fun forDirectory(directory: PhoneDirectory, saved: SavedPhone?): SetupDraft {
            val line = if (saved == null) directory.numbers.singleOrNull()
                else directory.numbers.singleOrNull { it.id == saved.number && it.number == saved.from }
            val appId = saved?.connection ?: line?.connection
            val app = directory.connections.firstOrNull { it.id == appId }
            val assistant = directory.assistants.firstOrNull { it.id == saved?.assistant }
            return SetupDraft(line?.id.orEmpty(), app?.id.orEmpty(), assistant?.id.orEmpty(),
                saved?.callingFor.orEmpty(), saved?.recording == true, saved?.questionHook != null,
                outbound = app?.outbound.orEmpty(), country = line?.country.orEmpty())
        }
    }
}

@Composable
internal fun PhoneField(
    label: String, value: String, max: Int, enabled: Boolean = true, secret: Boolean = false,
    keyboard: KeyboardType = KeyboardType.Text, lines: Int = 1, change: (String) -> Unit
) {
    OutlinedTextField(value = value, onValueChange = { if (it.length <= max) change(it) },
        label = { Text(label) }, enabled = enabled, modifier = Modifier.fillMaxWidth(),
        singleLine = lines == 1, minLines = lines, maxLines = if (lines > 1) 8 else 1,
        visualTransformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None,
        keyboardOptions = KeyboardOptions(keyboardType = if (secret) KeyboardType.Password else keyboard,
            autoCorrectEnabled = false, imeAction = if (lines == 1) ImeAction.Next else ImeAction.Default))
}

private data class Option(val id: String, val label: String, val detail: String = "")

@Composable
private fun PhonePicker(title: String, selection: String, options: List<Option>, enabled: Boolean,
    change: (String) -> Unit) {
    var opened by remember { mutableStateOf(false) }
    val selected = options.firstOrNull { it.id == selection }
    Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).clickable(enabled = enabled && options.isNotEmpty(),
        role = Role.Button, onClickLabel = "Choose $title") { opened = true }.padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, style = MaterialTheme.typography.labelLarge)
            Text(selected?.label ?: "Choose…", color = MaterialTheme.colorScheme.primary)
            if (!selected?.detail.isNullOrBlank()) CallNote(selected?.detail.orEmpty())
        }
        Icon(Icons.Outlined.ArrowDropDown, null)
    }
    if (opened) AlertDialog(
        onDismissRequest = { opened = false },
        title = { Text(title) },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 360.dp).selectableGroup()) {
                items(options, key = { it.id }) { option ->
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                        .selectable(selected = option.id == selection, role = Role.RadioButton, onClick = {
                            opened = false
                            change(option.id)
                        }).padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        RadioButton(selected = option.id == selection, onClick = null)
                        Column(Modifier.weight(1f)) {
                            Text(option.label)
                            if (option.detail.isNotBlank()) CallNote(option.detail)
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = { opened = false }) { Text("Cancel") } },
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn)
    )
}

@Composable
internal fun PhonePortal(ui: PhonePageHost) {
    if (ui.owner.demo) return
    val browser = LocalUriHandler.current
    OutlinedButton(onClick = {
        if (ui.present()) runCatching { browser.openUri(PORTAL) }
            .onFailure { ui.error = "Couldn’t open the samplehost portal. Check your browser." }
    }, modifier = Modifier.heightIn(min = 48.dp)) { Text("Open samplehost portal") }
}

@Composable
private fun PhoneConnect(ui: PhonePageHost, state: PhoneView, cancel: () -> Unit) {
    var key by remember { mutableStateOf("") }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) key = ""
        }
        lifecycle.addObserver(observer)
        onDispose { key = ""; lifecycle.removeObserver(observer) }
    }
    PhoneSection(if (state.connected) "Replace API key" else "Connect samplehost") {
        CallNote("Verify your own API key directly with api.samplehost.invalid. It stays encrypted on this device for Bots on this account. HQ won’t place a call or buy a number.")
        if (state.connected) CallNote("Replacing the key keeps history. Choose a number and assistant again after verification.")
        PhoneField("samplehost API key", key, 1024, enabled = !ui.busy && state.canConfigure, secret = true) { key = it }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(enabled = !ui.busy && state.canConfigure && key.isNotBlank(),
                modifier = Modifier.heightIn(min = 48.dp).testTag("phone.connect"),
                onClick = {
                    val entered = key
                    key = ""
                    ui.work {
                        ui.model.connect(ui.owner, entered, replace = state.connected)
                        ui.setupDraft = null
                        ui.setupOriginal = null
                        ui.notice = "samplehost verified. Choose and review your phone setup."
                        cancel()
                    }
                }) { Text(if (state.connected) "Verify and replace key" else "Verify and save key") }
            if (state.connected) TextButton(onClick = cancel, enabled = !ui.busy) { Text("Cancel") }
        }
    }
}

@Composable
internal fun PhoneSettings(ui: PhonePageHost, state: PhoneView) {
    var guide by remember { mutableStateOf(false) }
    var replacing by remember { mutableStateOf(false) }
    val saved = state.setup
    if (!ui.owner.demo) {
        CallNote("Activate a voice number and check verification, credit and rates in the samplehost portal.")
        PhonePortal(ui)
    }
    if ((!state.connected || replacing) && !ui.owner.demo) {
        PhoneConnect(ui, state) { replacing = false }
    } else {
        PhoneSection(if (saved == null) "Choose your phone setup" else "Caller · ${saved.from}") {
            if (saved != null) CallNote("${saved.connectionName} · ${saved.assistantName} · " +
                if (saved.recording) "Recording on" else "Recording off")
            CallNote("Read the account, number, connection, outbound destinations and assistant. Checking changes nothing.")
            OutlinedButton(onClick = {
                ui.work {
                    val checked = ui.model.checkSetup(ui.owner)
                    if (ui.setupDraft == null || ui.setupDraft == ui.setupOriginal) {
                        val draft = SetupDraft.forDirectory(checked.directory, saved)
                        ui.setupDraft = draft
                        ui.setupOriginal = draft
                    }
                    ui.notice = "Phone resources checked."
                }
            }, enabled = !ui.busy, modifier = Modifier.heightIn(min = 48.dp).testTag("phone.check")) {
                Text(if (state.inventory == null) "Check my setup" else "Check again")
            }
            state.inventory?.checks?.forEach { row ->
                CallNote("${row.state.label} · ${row.text}", error = row.state == CheckState.Fix)
            }
        }
        if (ui.owner.demo) CallNote("To practice a repair, choose the second caller number, turn on Repair connection and select Studio outbound. Review before applying.")
        state.active?.let { row ->
            CallNote("Finish the current call before changing the phone setup.")
            PhoneRow(row) { ui.open(PhoneEntry.Detail(row.call.id)) }
        }
        val directory = state.inventory?.directory
        if (directory != null && state.canEditSetup) {
            if (directory.numbers.isEmpty()) {
                CallNote("No active caller number. Activate one in the portal, then check again.")
            } else {
                val draft = ui.setupDraft ?: SetupDraft.forDirectory(directory, saved)
                LaunchedEffect(directory, saved) {
                    if (ui.setupDraft == null) {
                        ui.setupDraft = draft
                        ui.setupOriginal = draft
                    }
                }
                PhoneSelection(ui, directory, draft, saved, state.canConfigure)
            }
        }
        if (!ui.owner.demo && state.canConfigure) {
            TextButton(enabled = !ui.busy, onClick = { replacing = true }) { Text("Replace API key") }
            TextButton(enabled = !ui.busy, onClick = {
                ui.prompt = PhonePrompt("Disconnect samplehost?",
                    "Remove the key and phone setup for all Bots on this account from this device. Local history, numbers and subscriptions stay in place.",
                    "Disconnect") {
                    ui.work {
                        ui.model.disconnect(ui.owner)
                        ui.setupDraft = null
                        ui.setupOriginal = null
                        ui.notice = "samplehost disconnected on this device."
                    }
                }
            }) { Text("Disconnect samplehost", color = MaterialTheme.colorScheme.error) }
        }
    }
    TextButton(onClick = { guide = !guide }) { Text(if (guide) "Hide setup guide" else "Setup and how to use") }
    if (guide) PhoneSection("Using phone calls") {
        Text("1. Use your own samplehost account and active voice number. Create a key in the portal and verify it here.")
        Text("2. Choose a Voice API (Call Control) application with a trusted HTTPS webhook and enabled outbound destinations. TeXML and SIP connections can’t place these calls.")
        Text("3. Choose a telephony assistant. Review the routing, recording, destination countries and cost before applying changes.")
        Text("4. Open a proposal or choose Phone call from a saved chat. Check the recipient, opening line and cost before placing the call.")
        Text("5. Watch for questions, send guidance and end the call. A result can be added to the original draft after review. You decide whether to send it.")
    }
}

@Composable
private fun PhoneSelection(
    ui: PhonePageHost, directory: PhoneDirectory, draft: SetupDraft, saved: SavedPhone?, canReview: Boolean,
) {
    val enabled = !ui.busy
    val app = directory.connections.find { it.id == draft.connection }
    val editing = draft.connection == CREATE || draft.repair
    val needsRepair = app != null && directory.needsRepair(app)
    fun change(next: SetupDraft) {
        if (enabled) {
            ui.setupDraft = next
            ui.error = ""
        }
    }
    PhoneSection("Caller and routing") {
        PhonePicker("Caller number", draft.number, directory.numbers.map {
            Option(it.id, it.number, it.country)
        }, enabled) { id ->
            val line = directory.numbers.single { it.id == id }
            val connection = directory.connections.firstOrNull { it.id == line.connection }
            change(draft.copy(number = id, connection = connection?.id.orEmpty(),
                outbound = connection?.outbound.orEmpty(), country = line.country, eventUrl = "", repair = false))
        }
        PhoneField("Calling for (optional)", draft.callingFor, 80, enabled) { change(draft.copy(callingFor = it)) }
        CallNote("The assistant introduces itself as AI and says who it represents.")
        PhonePicker("Voice connection", draft.connection, directory.connections.map {
            Option(it.id, it.name, (if (directory.needsRepair(it)) "Needs repair · " else "") + it.id)
        } + Option(CREATE, "Create connection"), enabled) { id ->
            val selected = directory.connections.firstOrNull { it.id == id }
            change(draft.copy(connection = id, repair = false, outbound = selected?.outbound.orEmpty(),
                eventUrl = if (ui.owner.demo && id == CREATE) DEMO_EVENTS else ""))
        }
        if (app != null) {
            CallSwitch("Repair connection", draft.repair,
                if (needsRepair) "An enabled profile and an HTTPS event address are required."
                else "Changes affect every number using this connection.") { change(draft.copy(repair = it)) }
        }
        if (editing) {
            PhonePicker("Outbound voice profile", draft.outbound, directory.profiles.filter { it.enabled }.map {
                Option(it.id, it.name, it.countries.joinToString().ifBlank { "Check destinations in the portal" })
            } + Option(CREATE, "Create profile"), enabled) { change(draft.copy(outbound = it)) }
            if (draft.outbound == CREATE) {
                PhoneField("Destination country code", draft.country, 2, enabled) {
                    change(draft.copy(country = it.uppercase()))
                }
                CallNote("Use one two-letter country code. Only that destination will be enabled.")
            }
            PhoneField("Call events webhook", draft.eventUrl, 2048, enabled, secret = true) {
                change(draft.copy(eventUrl = it))
            }
            CallNote("Use an HTTPS address you control. It receives call details and numbers." +
                if (app?.events != null) " Leave blank to keep ${app.events.host}." else "")
        }
    }
    PhoneSection("Phone assistant") {
        PhonePicker("Assistant", draft.assistant, directory.assistants.map {
            Option(it.id, it.name, it.id)
        } + Option(CREATE, "Create assistant"), enabled) {
            change(draft.copy(assistant = it, optimize = false))
        }
        if (draft.assistant.isNotEmpty() && draft.assistant != CREATE) {
            CallSwitch("Optimize for calls", draft.optimize,
                "Enable telephony and tune transcription, interruptions and timing wherever this assistant is used.") {
                change(draft.copy(optimize = it))
            }
        }
        CallSwitch("Record calls", draft.recording,
            "Changes this assistant in samplehost. Get permission to record. Transcripts are separate.") {
            change(draft.copy(recording = it))
        }
        CallSwitch("Ask during calls", draft.ask, "Let the assistant ask you questions. You can always send guidance.") {
            change(draft.copy(ask = it, questionUrl = if (it && ui.owner.demo && saved?.questionHook == null)
                DEMO_QUESTIONS else ""))
        }
        if (draft.ask) {
            PhoneField("Question webhook", draft.questionUrl, 2048, enabled, secret = true) {
                change(draft.copy(questionUrl = it))
            }
            CallNote("Send questions to an HTTPS address you control." +
                if (saved?.questionHook != null) " Leave blank to keep ${saved.questionHook.host}." else "")
        }
    }
    val valid = draft.number in directory.numbers.map { it.id } &&
        (draft.connection == CREATE || app != null) && (!needsRepair || draft.repair) &&
        (!editing || (draft.outbound.isNotEmpty() && (draft.eventUrl.isNotBlank() || app?.events != null))) &&
        (draft.assistant == CREATE || directory.assistants.any { it.id == draft.assistant }) &&
        (!draft.ask || draft.questionUrl.isNotBlank() || saved?.questionHook != null)
    Button(enabled = canReview && enabled && valid, onClick = {
        ui.work { ui.review = ui.model.prepareSetup(ui.owner, draft.choices()) }
    }, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("phone.reviewSetup")) {
        Text("Review phone setup")
    }
}
