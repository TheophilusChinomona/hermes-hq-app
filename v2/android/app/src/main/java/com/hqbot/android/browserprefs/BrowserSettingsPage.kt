package com.hqbot.android.browserprefs

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.runtime.withFrameNanos
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import com.hqbot.android.services.SecretInput
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun BrowserSettingsPage(api: HqApi, onClose: () -> Unit, target: String? = null, arrived: () -> Unit = {}) {
    val active by rememberUpdatedState(api)
    val scope = BrowserScope(api)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(scope, api, lifecycle) {
        val resumed = remember { AtomicBoolean(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
        val source = remember {
            if (scope.demo) BrowserDemo() else BrowserGateway(scope, {
                check(active === api)
                BrowserScope(active)
            }) { path, method, body, owner ->
                val server = active
                check(server === api && BrowserScope(server) == scope)
                if (method != "GET") check(!server.readOnly && resumed.get())
                server.request(path, method, body, owner)
            }
        }
        DisposableEffect(lifecycle) {
            val observer = LifecycleEventObserver { _, _ ->
                resumed.set(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED))
            }
            lifecycle.addObserver(observer)
            onDispose { resumed.set(false); lifecycle.removeObserver(observer) }
        }
        BrowserSettings(scope, source, onClose, target, arrived)
    }
}

@Composable
private fun BrowserSettings(scope: BrowserScope, source: BrowserPreferences, onClose: () -> Unit,
    target: String?, arrived: () -> Unit) {
    val demo = source is BrowserDemo
    val bots = if (demo) BrowserDemo.bots else scope.bots
    var bot by remember {
        mutableStateOf(if (demo) BrowserDemo.initialBot(scope.current) else scope.current.takeIf { it in bots })
    }
    var showBots by remember { mutableStateOf(false) }
    var searching by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    val searchFocus = remember { FocusRequester() }
    val actions = rememberCoroutineScope()
    var generation by remember { mutableIntStateOf(0) }
    var report by remember(bot) { mutableStateOf<BrowserReport?>(null) }
    var loading by remember(bot) { mutableStateOf(bot != null) }
    var saving by remember { mutableStateOf(false) }
    var result by remember(bot) { mutableStateOf<SaveStatus?>(null) }
    var mustRefresh by remember(bot) { mutableStateOf(false) }
    var pending by remember(bot) { mutableStateOf<BrowserEdit?>(null) }
    var receipt by remember(bot) { mutableStateOf<CloudReport?>(null) }
    var gatewayWide by remember(bot) { mutableStateOf(false) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle, bot) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_PAUSE) pending = null
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    val scroll = rememberScrollState()
    val busy = loading || saving
    val colors = MaterialTheme.colorScheme
    val dark = colors.surface.luminance() < 0.45f
    val canvas = if (dark) Color.Black else colors.surfaceContainerLow

    fun back() {
        when {
            searching && query.isNotEmpty() -> query = ""
            searching -> searching = false
            else -> onClose()
        }
    }

    fun select(id: String) {
        if (saving || id !in bots) return
        showBots = false
        bot = id
    }

    fun refresh() {
        if (busy || bot == null) return
        result = null
        receipt = null
        loading = true
        generation++
    }

    fun save(reviewed: BrowserReport, edit: BrowserEdit, credential: String = "") {
        if (loading || saving || mustRefresh || reviewed != report || reviewed.bot != bot || edit != pending ||
            !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return
        gatewayWide = edit is BrowserAction && edit.gatewayWide
        receipt = null
        pending = null
        result = null
        saving = true
        actions.launch {
            try {
                val outcome = when (edit) {
                    is BrowserAction -> withContext(Dispatchers.IO) {
                        (source as? BrowserGateway)?.applyBrowserAction(reviewed, edit, credential)
                            ?: SaveResult(SaveStatus.UNAVAILABLE)
                    }
                    is Restriction -> withContext(Dispatchers.IO) { source.save(reviewed, edit) }
                    is DemoEdit -> (source as? BrowserDemo)?.preview(reviewed, edit)
                        ?: SaveResult(SaveStatus.UNAVAILABLE)
                }
                mustRefresh = outcome.status == SaveStatus.UNVERIFIED
                report = outcome.report
                result = outcome.status
                receipt = outcome.receipt
            } finally {
                saving = false
            }
        }
    }

    LaunchedEffect(bot, generation) {
        val selected = bot ?: return@LaunchedEffect
        loading = true
        val fresh = withContext(Dispatchers.IO) { tryRead { source.read(selected) } }
        report = fresh?.takeIf { it.bot == selected && !it.unavailable }
        if (report != null && report?.wrongBot == false) mustRefresh = false
        loading = false
    }
    LaunchedEffect(bot, query) { scroll.scrollTo(0) }
    BackHandler(enabled = !showBots && pending == null) { back() }
    val label = bot?.let { if (demo) it else "@$it" }
    val current = report
    val sections = remember(current, demo, receipt) {
        val display = receipt?.let { current?.copy(cloud = it) } ?: current
        display?.sections(demo).orEmpty()
    }
    val visible = remember(sections, query) { sections.matching(query) }

    Surface(
        color = canvas,
        modifier = Modifier.fillMaxSize().semantics { paneTitle = "Browser settings" }
            .onPreviewKeyEvent { event ->
                if (event.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                when {
                    event.key == Key.Escape -> { back(); true }
                    (event.isCtrlPressed || event.isMetaPressed) && (event.key == Key.F || event.key == Key.K) -> {
                        if (searching) searchFocus.requestFocus() else searching = true
                        true
                    }
                    else -> false
                }
            },
    ) {
        BoxWithConstraints(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing),
            contentAlignment = Alignment.TopCenter,
        ) {
            val split = maxWidth >= 840.dp && LocalDensity.current.fontScale <= 1.4f && bots.size > 1
            val compact = maxWidth < 360.dp || LocalDensity.current.fontScale > 1.25f
            val pickable = !split && !saving && bots.isNotEmpty() && (bots.size > 1 || bot == null)
            Column(Modifier.widthIn(max = if (split) 1100.dp else 760.dp).fillMaxSize()) {
                BrowserToolbar(
                    label, demo, searching, query, searchFocus,
                    matches = visible.sumOf { it.rows.size }.takeIf { current != null && !current.unavailable && query.isNotBlank() },
                    canPick = pickable, canRefresh = !busy && bot != null,
                    onBack = ::back, onPick = { showBots = true },
                    onSearch = { searching = true }, onQuery = { query = it },
                    onRefresh = ::refresh,
                )
                HorizontalDivider(color = colors.outlineVariant.copy(alpha = 0.55f))
                Row(Modifier.weight(1f).fillMaxWidth()) {
                    if (split) {
                        Column(Modifier.width(268.dp).background(colors.surface)) {
                            BotList(bots, bot, demo, !saving, ::select)
                        }
                        VerticalDivider(color = colors.outlineVariant.copy(alpha = 0.55f))
                    }
                    Column(Modifier.weight(1f)) {
                        val status = result
                        when {
                            saving -> BrowserNotice(if (demo) "Updating the demo…" else "Saving and checking settings…")
                            loading && current != null -> BrowserNotice("Refreshing browser settings…")
                            status != null -> BrowserNotice(
                                text = when (status) {
                                    SaveStatus.VERIFIED -> when {
                                        demo -> "Demo updated."
                                        !gatewayWide -> "Saved and verified for $label."
                                        (receipt?.skipped?.size ?: 0) + (receipt?.otherSkipped ?: 0) > 0 ->
                                            "Default saved. Review skipped Bots under Browser Use Cloud."
                                        else -> "Saved and verified for this gateway."
                                    }
                                    SaveStatus.CHANGED -> "Settings changed before saving. Review the latest values."
                                    SaveStatus.UNVERIFIED -> "The gateway couldn’t confirm the change. Refresh before retrying."
                                    SaveStatus.UNAVAILABLE -> "Couldn’t check the settings. No change was sent."
                                },
                                warning = status != SaveStatus.VERIFIED,
                                onDismiss = if (mustRefresh) null else ({ result = null }),
                            )
                        }
                        Column(
                            Modifier.fillMaxSize().verticalScroll(scroll)
                                .padding(horizontal = if (compact) 12.dp else 20.dp, vertical = 16.dp),
                            verticalArrangement = Arrangement.spacedBy(20.dp),
                        ) {
                            when {
                                bot == null -> BrowserEmpty(
                                    "Choose a Bot", if (bots.isEmpty()) "Open a connected Bot to see browser settings."
                                    else "Choose a Bot on this gateway to review its settings.",
                                    if (pickable) "Choose Bot" else null, { showBots = true },
                                )
                                loading && current == null -> BrowserNotice("Loading browser settings for $label…")
                                current == null || current.unavailable -> BrowserEmpty(
                                    "Couldn’t load browser settings", "Check this gateway’s connection and try again.",
                                    "Try again", ::refresh,
                                )
                                visible.isEmpty() -> BrowserEmpty(
                                    "No matching settings", "Try “profile”, “private URLs” or “cloud”.",
                                    "Clear search", { query = ""; searchFocus.requestFocus() },
                                )
                                else -> visible.forEach { section ->
                                    key(section.group) {
                                        val location = remember { BringIntoViewRequester() }
                                        LaunchedEffect(target, busy) {
                                            if (!busy && section.group.name == target) {
                                                withFrameNanos { }
                                                location.bringIntoView(Rect(0f, 0f, 1f, scroll.viewportSize.coerceAtLeast(1).toFloat()))
                                                arrived()
                                            }
                                        }
                                        Column(Modifier.fillMaxWidth().bringIntoViewRequester(location)
                                            .testTag("browser." + section.group.name)) {
                                            BrowserSettingsGroup(section, dark, compact, enabled = !busy && !mustRefresh) { edit ->
                                                if (!busy && !mustRefresh && current.review(edit, demo) != null) pending = edit
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showBots) {
        AlertDialog(
            onDismissRequest = { showBots = false },
            title = { Text("Choose a Bot") },
            text = { BotList(bots, bot, demo, !saving, ::select, inDialog = true) },
            confirmButton = { TextButton(onClick = { showBots = false }) { Text("Cancel") } },
        )
    }
    val edit = pending
    if (current != null && edit != null) {
        val review = current.review(edit, demo) ?: return
        val setup = edit == BrowserAction.SET_UP
        var credential by remember(bot, edit) { mutableStateOf("") }
        AlertDialog(
            properties = DialogProperties(securePolicy = if (setup) SecureFlagPolicy.SecureOn else SecureFlagPolicy.Inherit),
            onDismissRequest = { pending = null },
            title = { Text(review.title) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(review.body)
                    if (setup) SecretInput("Browser Use API key", credential, !busy) { credential = it }
                    Text(
                        if (demo) "Demo only. Nothing leaves this page."
                        else if (edit is BrowserAction && edit.gatewayWide) "Shared gateway setting. Finish any browser work before saving."
                        else "Shared setting for $label. Finish any browser work before saving.",
                        style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
                    )
                }
            },
            dismissButton = { TextButton(onClick = { pending = null }) { Text("Cancel") } },
            confirmButton = {
                Button(onClick = { save(current, edit, credential); credential = "" },
                    enabled = !busy && (!setup || validBrowserKey(credential))) { Text(review.confirm) }
            },
        )
    }
}
