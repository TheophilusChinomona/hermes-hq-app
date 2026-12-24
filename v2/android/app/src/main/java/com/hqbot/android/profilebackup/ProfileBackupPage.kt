package com.hqbot.android.profilebackup

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import java.time.LocalDate

/**
 * Content of More → Settings → Backup & Reset. The host owns the app bar, root
 * back action and current chat. Bind isCurrent to this opening and its Bot.
 */
@Composable
fun ProfileBackupPage(api: HqApi, isCurrent: () -> Boolean, onClose: () -> Unit) {
    val original = remember { api }
    val owner = remember { BackupOwner(api.accountId, api.profile, api.demo) }
    val firstCheck = remember { isCurrent }
    val live by rememberUpdatedState(api)
    val active by rememberUpdatedState(isCurrent)
    val demo = remember { if (owner.demo) FictionalBackups() else null }
    var target by remember {
        val id = owner.profile.lowercase()
        mutableStateOf(if (owner.demo) id.takeIf { it in fictionalBots } ?: "default" else owner.profile)
    }
    var detached by remember { mutableStateOf(false) }

    fun attached(): Boolean {
        val current = live
        return !detached && current === original && firstCheck() && active() &&
            owner.matches(current.accountId, current.profile, current.demo, current.profiles)
    }

    if (!attached()) {
        SideEffect { detached = true }
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
            Feedback(Notice(Problem.WrongBot.message + " If you were saving, check the result on that Bot.", true))
            TextButton(onClick = onClose) { Text("Close") }
        }
        return
    }

    val bot = target
    key(bot) {
        val scope = rememberCoroutineScope()
        val flow = remember {
            val transport = demo ?: ConfigRequest { path, method, body, profile ->
                original.request(path, method, body, profile)
            }
            val store = ProfileBackupStore(
                bot, transport,
                isCurrent = { target == bot && attached() },
                // Demo writes exist only in the page's in-memory fixture.
                readOnly = { demo == null && live.readOnly },
                now = SystemClock::elapsedRealtime,
            )
            BackupFlow(store, demo, scope)
        }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        DisposableEffect(flow) { onDispose { flow.dispose() } }
        DisposableEffect(flow, lifecycle) {
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_PAUSE) flow.pause()
            }
            lifecycle.addObserver(observer)
            onDispose { lifecycle.removeObserver(observer) }
        }
        val screen by flow.screen.collectAsState()
        val readOnly = demo == null && api.readOnly
        LaunchedEffect(readOnly) { if (readOnly) flow.approve(Consent()) }
        BackHandler(enabled = screen !is BackupScreen.Home) { flow.back() }

        val picker = screen as? BackupScreen.Picker
        if (demo == null && picker != null) key(picker) { DocumentPicker(flow, picker) }

        val name = if (demo == null) "@$bot" else fictionalBots.getValue(bot)
        BackupBody(screen, flow, name, demo, readOnly, onClose,
            chooseBot = { if (demo != null && it in fictionalBots && flow.screen.value is BackupScreen.Home) target = it },
        )
    }
}

// Register a fresh result handler for each explicit action. Closing, rotating or
// changing Bots drops the request. A late grant cannot fulfill a newer review.
@Composable
private fun DocumentPicker(flow: BackupFlow, request: BackupScreen.Picker) {
    val resolver = LocalContext.current.contentResolver
    val documents = remember(resolver) { BackupDocuments(resolver) }
    if (request.export == null) {
        val open = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (uri == null) flow.pickedFile(request, null)
            else flow.pickedFile(request) { documents.read(uri) }
        }
        LaunchedEffect(request) {
            flow.launchPicker(request) { open.launch(arrayOf("application/json", "text/json")) }
        }
    } else {
        val create = rememberLauncherForActivityResult(
            ActivityResultContracts.CreateDocument("application/json"),
        ) { uri ->
            if (uri == null) flow.pickedDestination(request, null)
            else flow.pickedDestination(request) { bytes, check -> documents.save(uri, bytes, check) }
        }
        LaunchedEffect(request) {
            flow.launchPicker(request) { create.launch("Hermes settings " + LocalDate.now() + ".json") }
        }
    }
}

@Composable
private fun BackupBody(
    screen: BackupScreen,
    flow: BackupFlow,
    bot: String,
    demo: FictionalBackups?,
    readOnly: Boolean,
    close: () -> Unit,
    chooseBot: (String) -> Unit,
) {
    val title = when (screen) {
        is BackupScreen.Home -> "Hermes settings"
        BackupScreen.Examples -> "Choose a demo file"
        is BackupScreen.Select -> "Choose settings to export"
        is BackupScreen.Confirm -> when (screen.review.operation) {
            Operation.Export -> "Review export"
            Operation.Import -> "Review import"
            Operation.Reset -> "Review reset"
        }
        is BackupScreen.Picker -> "Choose a document"
        is BackupScreen.Working -> "Hermes settings"
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        key(title, screen::class) {
            val keyboard = LocalInputModeManager.current
            val cancel = remember { FocusRequester() }
            val cancellable = screen !is BackupScreen.Home && screen !is BackupScreen.Picker &&
                (screen !is BackupScreen.Working || screen.canCancel)
            Column(
                Modifier.widthIn(max = 720.dp).fillMaxWidth()
                    .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp)
                    .semantics { paneTitle = title }.testTag("profilebackup.page"),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                if (demo != null && screen is BackupScreen.Home) {
                    DemoPicker(bot, fictionalBots, chooseBot)
                } else {
                    val label = if (demo != null) "Demo Bot · $bot" else "Current Bot · $bot"
                    Text(label, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.primary)
                }
                if (cancellable) {
                    TextButton(onClick = flow::cancel, modifier = Modifier.focusRequester(cancel)
                        .heightIn(min = 48.dp).testTag("profilebackup.cancel")) { Text("Cancel") }
                    LaunchedEffect(Unit) {
                        if (keyboard.inputMode == InputMode.Keyboard) cancel.requestFocus()
                    }
                }
                if (readOnly) Feedback(Notice(Problem.ReadOnly.message))
                when (screen) {
                    is BackupScreen.Home -> BackupHome(screen, demo != null, readOnly, flow, close)
                    BackupScreen.Examples -> ExamplePicker(demo?.hasCopy == true, flow::chooseExample)
                    is BackupScreen.Select -> ExportSelection(screen, flow)
                    is BackupScreen.Confirm -> ConfirmSettings(screen, flow, bot, demo != null, readOnly)
                    is BackupScreen.Working -> Feedback(Notice(screen.label))
                    is BackupScreen.Picker -> Feedback(Notice("Use the system file picker or cancel to return."))
                }
            }
        }
    }
}
