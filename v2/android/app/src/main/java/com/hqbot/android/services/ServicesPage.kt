package com.hqbot.android.services

import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import com.hqbot.android.HqApi
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Body only. The host owns the gateway bar, dock, current conversation and draft. */
@Composable
internal fun ServicesPage(
    route: String, api: HqApi, onDraft: (String) -> Unit, book: InstructionBook,
    targetKey: String? = null, targetHandled: () -> Unit = {}, brainEffort: Boolean = false,
    checks: @Composable (String) -> Unit,
) {
    val live by rememberUpdatedState(api)
    val checkIns by rememberUpdatedState(checks)
    val draft by rememberUpdatedState(onDraft)
    val links = LocalUriHandler.current
    val demo = remember(api.accountId, api.demo, api.profiles.toList()) { if (api.demo) FictionalServices(api.profiles, api.profile) else null }
    // ProfileTools is recreated when the tab is reopened. Save only the chosen
    // Bot under the stable page owner and roster, never the transport wrapper.
    key(route, api.accountId, api.profile, api.demo, api.profiles.toList()) {
        var target by androidx.compose.runtime.saveable.rememberSaveable(api.accountId, api.profile, route) {
            mutableStateOf(api.profile)
        }
        // Retire reads, edits and approvals whenever the actual connection changes,
        // even if the replacement advertises the very same Bot names and grants.
        key(api, target) {
            val scope = rememberCoroutineScope()
            val root = remember {
                ServiceUi(ServiceGateway({ live }, target, demo), scope, { target = it }, { draft(it) }, { links.openUri(it) }, book, { checkIns(it) })
            }
            DisposableEffect(root) { onDispose { root.close() } }
            val ui = root.detail ?: root
            LaunchedEffect(ui, targetKey) {
                if (route == "config" && targetKey == "agent.reasoning_effort") {
                    ui.page.choices["field"] = targetKey
                    if (!brainEffort) targetHandled()
                }
                if (route == "messaging" && targetKey != null) {
                    openMessagingControl(ui, targetKey)
                    targetHandled()
                }
            }
            val backDispatcher = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
            val page = ui.page
            val handleBack = ui.nested || ui.busy || page.requestingSearch || page.query.isNotEmpty() || page.discard != null
            BackHandler(enabled = handleBack && !ui.leave) { ui.back() }
            LaunchedEffect(ui.leave) {
                if (ui.leave) {
                    withFrameNanos { }
                    backDispatcher?.onBackPressed()
                    ui.leave = false
                }
            }
            Box(Modifier.fillMaxSize().imePadding().testTag("service-" + route), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 760.dp).fillMaxSize().onPreviewKeyEvent {
                    if (it.key == Key.Escape && it.type == KeyEventType.KeyUp && handleBack && ui.review == null) {
                        ui.back()
                        true
                    } else false
                }) {
                    if (!brainEffort || ui.nested) ServiceTop(ui, route)
                    ServiceStatus(ui)
                    val valid = runCatching { ui.gateway.checkScope() }.isSuccess &&
                        (live.profiles.isEmpty() || target in live.profiles)
                    if (!valid) {
                        Hint("Choose a connected Bot on this gateway to continue.", error = true)
                    } else key(page) {
                        Box(Modifier.weight(1f).fillMaxWidth()) {
                            val render = page.body
                            if (render != null) render(ui) else when (route) {
                                "connect-apps" -> ConnectApps(ui)
                                "marketplace" -> Marketplace(ui)
                                "capabilities" -> Capabilities(ui)
                                "connectors" -> Connectors(ui)
                                "composio" -> ComposioBrowser(ui)
                                "messaging" -> Messaging(ui)
                                "webhooks" -> Webhooks(ui)
                                "providers" -> Providers(ui)
                                "config" -> HermesConfig(ui, if (brainEffort) targetHandled else null)
                                "instructions" -> Instructions(ui)
                                "vault" -> Passwords(ui)
                                else -> Hint("This service isn’t available on this gateway.", error = true)
                            }
                        }
                    }
                }
            }
            ui.review?.let { key(it) { ReviewDialog(ui, it) } }
        }
    }
}

internal typealias ServiceBody = @Composable (ServiceUi) -> Unit

internal class ServiceLayer(val title: String = "", val body: ServiceBody? = null) {
    var query by mutableStateOf("")
    var requestingSearch by mutableStateOf(false)
    val choices = mutableStateMapOf<String, String>()
    val scroll = LazyListState()
    var discard by mutableStateOf<(() -> Unit)?>(null)
    var canRefresh by mutableStateOf(true)
    var onRemoved: (() -> Unit)? = null
}

internal data class SecretField(val key: String, val label: String, val required: Boolean = true,
    val setting: EnvironmentKey? = null)
internal class ServiceReview(
    val title: String, val detail: String, val action: String, val destructive: Boolean,
    val fields: List<SecretField>, val work: suspend (Map<String, String>) -> Unit,
)

internal class ServiceUi(
    val gateway: ServiceGateway, private val scope: CoroutineScope, private val choose: (String) -> Unit,
    private val draft: (String) -> Unit, private val browser: (String) -> Unit,
    val instructionBook: InstructionBook,
    val checkIns: @Composable (String) -> Unit = {},
) {
    var detail by mutableStateOf<ServiceUi?>(null)
        private set
    val bot get() = gateway.profile
    val demo get() = gateway.demo
    val canDraft get() = bot == gateway.originalProfile
    val composio = ComposioAccess(gateway)
    val channels = ChannelChanges()
    private val pages = mutableStateListOf(ServiceLayer())
    val page get() = pages.last()
    val nested get() = pages.size > 1
    var version by mutableIntStateOf(0)
    var leave by mutableStateOf(false)
    var review by mutableStateOf<ServiceReview?>(null)
    var progress by mutableStateOf("")
    var notice by mutableStateOf("")
    var error by mutableStateOf(false)
    val busy get() = progress.isNotEmpty()
    private var task: Job? = null

    /** Stop only this device's review or polling job. No rollback or extra request. */
    fun stopWaiting() {
        if (!busy) return
        task?.cancel()
        review = null
        notify("Stopped waiting. The gateway may still finish work already sent. Refresh before retrying.", true)
    }

    fun close() {
        detail?.close()
        detail = null
        task?.cancel()
        review = null
        composio.close()
    }

    fun open(title: String, body: ServiceBody) {
        if (busy || review != null) return
        guarded {
            notice = ""
            pages.add(ServiceLayer(title, body))
        }
    }

    /** A warning can open another Bot’s exact connector without switching the Bot in
     * the directory or the conversation. The child has its own review and network scope. */
    fun openFor(profile: String, title: String, body: ServiceBody) {
        if (busy || review != null || detail != null) return
        guarded {
            val scoped = runCatching { gateway.forBot(profile) }.getOrNull()
            if (scoped == null) {
                notify(CHANGED, true)
                return@guarded
            }
            val child = ServiceUi(scoped, scope, choose, draft, browser, instructionBook, checkIns)
            child.open(title, body)
            child.page.onRemoved = {
                child.close()
                detail = null
                version++
            }
            detail = child
        }
    }

    fun notify(words: String, failure: Boolean = false) {
        error = failure
        notice = words
    }

    fun refresh() {
        if (busy || !page.canRefresh) return
        guarded { notice = ""; version++ }
    }

    fun pick(profile: String) {
        if (busy || profile == bot) return
        guarded { choose(profile) }
    }

    private fun guarded(proceed: () -> Unit) {
        val discard = page.discard
        if (discard == null) proceed()
        else confirm("Discard changes to @$bot?", "This clears your unsaved edits on this device.", "Discard", true) {
            discard()
            page.discard = null
            proceed()
        }
    }

    fun back() {
        if (busy) return
        if (page.query.isNotEmpty() || page.requestingSearch) {
            page.query = ""
            page.requestingSearch = false
            return
        }
        guarded {
            notice = ""
            if (nested) pages.removeAt(pages.lastIndex).onRemoved?.invoke() else leave = true
        }
    }

    /** No pop on failure. A successful save invalidates all reads on the returning page. */
    fun done(words: String, back: Boolean = false, refresh: Boolean = true) {
        if (back && nested) pages.removeAt(pages.lastIndex).onRemoved?.invoke()
        if (refresh) version++
        notify(if (demo) "Demo · $words" else words)
    }

    fun ask(message: String) {
        if (!canDraft || busy) return
        try {
            gateway.checkScope()
            draft(message)
        } catch (_: Exception) {
            notify("Return to the original Bot to start a draft.", true)
        }
    }

    fun website(url: String, title: String = "Open in browser?", valid: () -> Boolean = { true }) {
        if (demo) {
            notify("External links are off in the demo.")
            return
        }
        val site = httpsLink(url)
        if (site == null) {
            notify("The service didn’t provide a valid HTTPS link.", true)
            return
        }
        confirm(title, "Continue to ${site.rawAuthority} in your browser. Come back here when you’re done.", "Open browser") {
            insist(valid(), "This link expired. Start again.")
            try { browser(url) } catch (_: Exception) { problem("No browser could open this link.") }
        }
    }

    fun confirm(title: String, detail: String, action: String, destructive: Boolean = false, block: suspend () -> Unit) {
        if (busy || review != null) return
        notice = ""
        review = ServiceReview(title, detail, action, destructive, emptyList()) { block() }
    }

    fun secrets(title: String, detail: String, fields: List<SecretField>, action: String, block: suspend (Map<String, String>) -> Unit) {
        if (busy || review != null) return
        if (demo) {
            notify("This demo uses sample data. Credentials stay out of the demo.")
            return
        }
        notice = ""
        review = ServiceReview(title, detail, action, false, fields, block)
    }

    fun runTask(label: String, block: suspend () -> Unit) {
        if (busy || review != null) return
        val owner = page
        progress = label
        notice = ""
        task = scope.launch(Dispatchers.Main.immediate) {
            try {
                gateway.checkScope()
                if (owner === page) block()
            } catch (e: Exception) {
                notify(e.words(UNCONFIRMED), true)
            } finally {
                progress = ""
            }
        }
    }

    fun submit(request: ServiceReview, values: Map<String, String>) {
        if (review !== request || busy) return
        // Consume the review before starting I/O. A second click, a delayed dismiss
        // or the IME closing can no longer affect the receipt of this operation.
        review = null
        progress = request.action + "…"
        notice = ""
        // Publish the readback, notice and end of progress on the UI dispatcher
        // even when a gateway completes a continuation from its socket thread.
        task = scope.launch(Dispatchers.Main.immediate) {
            try {
                gateway.checkScope()
                request.work(values)
            } catch (e: Exception) {
                notify(e.words(UNCONFIRMED), true)
            } finally {
                progress = ""
            }
        }
    }
}

@Composable
internal fun ProtectEdits(ui: ServiceUi, dirty: Boolean, discard: () -> Unit) {
    val layer = ui.page
    val latest by rememberUpdatedState(discard)
    DisposableEffect(layer, dirty) {
        layer.discard = if (dirty) ({ latest() }) else null
        onDispose { layer.discard = null }
    }
}

@Composable
private fun ServiceTop(ui: ServiceUi, route: String) {
    val layer = ui.page
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp).heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
        if (ui.nested) {
            IconButton(onClick = ui::back, enabled = !ui.busy) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to previous list")
            }
            Column(Modifier.weight(1f)) {
                Text(layer.title, style = MaterialTheme.typography.titleMedium, maxLines = 2,
                    overflow = TextOverflow.Ellipsis, modifier = Modifier.semantics { heading() })
                Text("@${ui.bot}", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        } else {
            val targets = ui.gateway.profiles
            Box(Modifier.weight(1f)) {
                val selectable = targets.size > 1 && route != "composio"
                if (selectable) {
                    TextButton(onClick = { menu = true }, enabled = !ui.busy) {
                        Icon(Icons.Outlined.SmartToy, null, Modifier.size(19.dp))
                        Spacer(Modifier.width(8.dp))
                        Text("@${ui.bot}", maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                        Icon(Icons.Outlined.KeyboardArrowDown, "Choose Bot")
                    }
                    DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                        targets.forEach { bot ->
                            DropdownMenuItem(text = { Text("@$bot") }, onClick = { menu = false; ui.pick(bot) },
                                trailingIcon = { if (bot == ui.bot) Icon(Icons.Outlined.Check, "Selected") })
                        }
                    }
                } else {
                    Text(if (route == "composio") "Gateway project" else "@${ui.bot}",
                        style = MaterialTheme.typography.titleSmall, modifier = Modifier.padding(horizontal = 12.dp))
                }
            }
        }
        if (ui.demo) Text("Demo", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
        if (!layer.requestingSearch && ((!ui.nested && route == "connect-apps") || layer.title == "Connect Apps")) {
            IconButton(onClick = { layer.requestingSearch = true }, enabled = !ui.busy) {
                Icon(Icons.Outlined.Search, "Search apps and skills")
            }
        }
        if (layer.canRefresh) IconButton(onClick = ui::refresh, enabled = !ui.busy) {
            Icon(Icons.Outlined.Refresh, "Refresh page")
        }
    }
}

@Composable
private fun ServiceStatus(ui: ServiceUi) {
    if (ui.busy && ui.review == null) {
        LinearProgressIndicator(Modifier.fillMaxWidth())
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f)) { Hint(ui.progress) }
            StopWaiting(ui)
        }
    } else if (ui.notice.isNotEmpty() && ui.review == null) {
        Surface(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp),
            shape = MaterialTheme.shapes.medium,
            color = if (ui.error) MaterialTheme.colorScheme.errorContainer else MaterialTheme.colorScheme.secondaryContainer,
        ) {
            Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(ui.notice, Modifier.weight(1f).padding(vertical = 8.dp).heightIn(max = 96.dp)
                    .verticalScroll(rememberScrollState()).semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodyMedium)
                IconButton(onClick = { ui.notice = "" }) { Icon(Icons.Outlined.Close, "Dismiss message") }
            }
        }
    }
}

@Composable
private fun StopWaiting(ui: ServiceUi) {
    var slow by remember(ui.progress) { mutableStateOf(false) }
    LaunchedEffect(ui.progress) {
        delay(8000L)
        slow = true
    }
    if (slow) TextButton(onClick = ui::stopWaiting) { Text("Stop waiting") }
}

@Composable
private fun ReviewDialog(ui: ServiceUi, request: ServiceReview) {
    val fields = request.fields
    val values = remember(request) { mutableStateMapOf<String, String>() }
    val lifecycle = androidx.lifecycle.compose.LocalLifecycleOwner.current.lifecycle
    DisposableEffect(request, lifecycle) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE && fields.isNotEmpty()) {
                values.clear()
                if (!ui.busy && ui.review === request) ui.review = null
            }
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer); values.clear() }
    }
    val dismiss: () -> Unit = {
        if (!ui.busy && ui.review === request) {
            values.clear()
            ui.review = null
        }
    }
    val valid = fields.all { field ->
        val text = values[field.key].orEmpty()
        field.setting?.validValue(text) != false && (!field.required || text.isNotBlank()) && text.length <= 16384 && text.none { it == '\u0000' || it == '\r' || it == '\n' }
    }
    AlertDialog(
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
        onDismissRequest = dismiss,
        title = { Text(request.title) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(request.detail)
                if (ui.demo) Text("This only changes the sample data.", style = MaterialTheme.typography.bodySmall)
                if (fields.isNotEmpty()) {
                    fields.forEach { field ->
                        val setting = field.setting
                        SecretInput(field.label, values[field.key].orEmpty(), !ui.busy, number = setting?.number == true) { values[field.key] = it }
                        if (setting?.number == true) Text(if (setting.key.endsWith("_PORT")) "Enter a port from 1 to 65535." else "Enter a number.",
                            style = MaterialTheme.typography.bodySmall)
                    }
                    Text("Values stay hidden and aren’t saved on this device.", style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(enabled = !ui.busy && valid, onClick = {
                if (fields.isEmpty() || lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                    val selected = values.toMap().filterValues { it.isNotEmpty() }
                    values.clear()
                    ui.submit(request, selected)
                }
            }) {
                Text(request.action, color = if (request.destructive) MaterialTheme.colorScheme.error else LocalContentColor.current)
            }
        },
        dismissButton = {
            TextButton(onClick = dismiss) { Text("Cancel") }
        },
    )
}
