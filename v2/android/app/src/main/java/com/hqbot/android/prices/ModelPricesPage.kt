package com.hqbot.android.prices

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive

/**
 * A chat model-picker detail. Mount for the visible Hermes chat only, keyed by the chat ID.
 * Keep api stable for the life of its connection. onChoose(modelId, providerSlug) hands a
 * deliberate choice back for review. The host owns dismissal, validation and Apply.
 */
@Composable
fun ModelPricesPage(
    api: HqApi,
    model: String,
    provider: String,
    onChoose: (String, String) -> Unit,
    onClose: () -> Unit,
) {
    val connection = PriceConnection(api)
    val active = rememberUpdatedState(connection)
    key(connection) {
        val origin = if (connection.demo) PriceBot.forProfile(connection.profile) else null
        var sample by remember { mutableStateOf(origin) }
        key(sample) {
            PricesBody(connection, active, api, sample, { sample = it },
                if (sample == origin) model else "", if (sample == origin) provider else "",
                sample == origin, onChoose, onClose)
        }
    }
}

@Composable
private fun PricesBody(
    connection: PriceConnection,
    active: State<PriceConnection>,
    api: HqApi,
    sample: PriceBot?,
    changeSample: (PriceBot) -> Unit,
    model: String,
    provider: String,
    sameBot: Boolean,
    onChoose: (String, String) -> Unit,
    onClose: () -> Unit,
) {
    val life = LocalLifecycleOwner.current.lifecycle
    val lifecycleState by life.currentStateAsState()
    val visible = lifecycleState.isAtLeast(Lifecycle.State.STARTED)
    val focus = LocalFocusManager.current
    val search = remember { FocusRequester() }
    val back = remember { FocusRequester() }
    val list = rememberLazyListState()
    var attached by remember { mutableStateOf(true) }
    var read by remember { mutableStateOf<PriceRead?>(null) }
    var busy by remember { mutableStateOf(true) }
    var revision by remember { mutableIntStateOf(0) }
    var checkUsage by remember { mutableStateOf(false) }
    val browser = remember { PriceBrowser() }
    var picks by remember { mutableStateOf(ComparedModels()) }
    var showingDetails by remember { mutableStateOf(false) }
    var handedOff by remember { mutableStateOf(false) }
    val catalog = (read as? PriceRead.Ready)?.catalog
    val current = remember(catalog, model, provider) { catalog?.current(model, provider) }
    val selected = remember(catalog, picks) { catalog?.let(picks::rows).orEmpty() }
    val results = remember(catalog, browser.query, browser.filter, current, provider) {
        catalog?.search(browser.query, browser.filter, current, provider).orEmpty()
    }
    val now = priceClock(catalog, visible)

    fun inScope() = attached && active.value == connection && connection.matches(api)
    fun request(usage: Boolean) {
        if (!busy && visible && inScope()) {
            checkUsage = usage
            busy = true
            revision++
        }
    }
    fun toggle(key: PriceKey) {
        picks = picks.toggle(key)
        if (picks.keys.isEmpty()) showingDetails = false
    }
    fun choose(key: PriceKey) {
        val latest = (read as? PriceRead.Ready)?.catalog ?: return
        if (busy || handedOff || !sameBot || !inScope() || !life.currentState.isAtLeast(Lifecycle.State.STARTED)) return
        val choice = picks.choice(latest, key, current, System.currentTimeMillis()) ?: return
        handedOff = true
        onChoose(choice.model, choice.provider)
    }

    DisposableEffect(Unit) { onDispose { attached = false } }
    // Stop an in-flight read when backgrounded. Returning to the page never starts a hidden retry.
    LaunchedEffect(revision, visible) {
        if (!busy || !visible) return@LaunchedEffect
        val ticket = revision
        try {
            val next = connection.read(
                current = { active.value.source },
                usageFor = catalog.takeIf { checkUsage },
                sample = sample,
                revision = ticket,
            )
            currentCoroutineContext().ensureActive()
            if (!attached || ticket != revision) return@LaunchedEffect
            read = if (connection.valid && !inScope()) PriceRead.Failed(PriceIssue.Changed) else next
            val fresh = (read as? PriceRead.Ready)?.catalog
            if (fresh != null) {
                picks = picks.reconcile(fresh)
                browser.reconcile(fresh)
            }
            if (fresh == null || picks.keys.isEmpty()) showingDetails = false
            busy = false
        } catch (cancelled: CancellationException) {
            if (attached && ticket == revision) {
                read = PriceRead.Failed(PriceIssue.Interrupted)
                busy = false
                showingDetails = false
            }
            throw cancelled
        }
    }
    LaunchedEffect(browser.query, browser.filter) { list.requestScrollToItem(0) }

    Surface(Modifier.fillMaxSize().testTag("prices.page"), color = MaterialTheme.colorScheme.surface) {
        BoxWithConstraints(
            Modifier.fillMaxSize().safeDrawingPadding().imePadding(),
            contentAlignment = Alignment.TopCenter,
        ) {
            val scale = LocalDensity.current.fontScale
            val wide = maxWidth >= 840.dp * maxOf(1f, scale)
            val short = maxHeight < 280.dp * scale.coerceIn(1f, 1.5f)
            val detail = showingDetails && !wide && selected.isNotEmpty()
            val title = when {
                !detail -> "Model prices"
                selected.size == 2 -> "Compare models"
                else -> "Model details"
            }
            fun up() {
                focus.clearFocus()
                if (detail) showingDetails = false else onClose()
            }
            fun goBack() {
                when {
                    detail -> up()
                    browser.query.isNotEmpty() -> { browser.query = ""; focus.clearFocus() }
                    browser.filter != null -> browser.filter = null
                    else -> up()
                }
            }
            BackHandler { goBack() }
            LaunchedEffect(detail) { back.requestFocus() }
            Column(
                Modifier.widthIn(max = 1160.dp).fillMaxSize()
                    .semantics { paneTitle = title }
                    .onPreviewKeyEvent { event ->
                        val release = event.type == KeyEventType.KeyUp
                        when {
                            event.key == Key.Escape -> { if (release) goBack(); true }
                            event.isCtrlPressed && event.key == Key.F && catalog != null && !detail -> {
                                if (release) search.requestFocus()
                                true
                            }
                            event.isCtrlPressed && event.key == Key.R -> { if (release) request(false); true }
                            else -> false
                        }
                    },
            ) {
                PriceHeader(
                    title, connection.profile, sample, changeSample, back, detail, short,
                    busy, catalog?.checkedAt, visible && inScope() && !busy,
                    onBack = { up() }, onRefresh = { request(false) },
                )
                if (catalog == null) {
                    PriceFeedback(if (busy) null else (read as? PriceRead.Failed)?.issue, sample != null) {
                        request(false)
                    }
                } else {
                    Row(Modifier.fillMaxWidth().weight(1f)) {
                        if (!detail) {
                            PriceList(
                                modifier = Modifier.weight(if (wide) 0.44f else 1f).fillMaxHeight(),
                                catalog = catalog, results = results, current = current, now = now,
                                missingCurrent = current == null && model.isNotBlank() && provider.isNotBlank(),
                                list = list, search = search, browser = browser, picks = picks,
                                busy = busy, compact = !wide, short = short, sample = sample,
                                onUsage = { request(true) }, toggle = ::toggle, clear = { picks = ComparedModels() },
                                review = { focus.clearFocus(); showingDetails = true },
                            )
                        }
                        if (wide) VerticalDivider()
                        if (wide || detail) {
                            PriceComparison(
                                modifier = Modifier.weight(if (wide) 0.56f else 1f).fillMaxHeight(),
                                entries = selected, providers = results, current = current, now = now,
                                canChoose = visible && inScope() && !busy && !handedOff,
                                sameBot = sameBot, remove = ::toggle, choose = ::choose,
                                busy = busy, onUsage = { request(true) }, showUsageAction = detail,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun priceClock(catalog: PriceCatalog?, visible: Boolean): Long {
    var now by remember(catalog) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(catalog, visible) {
        if (!visible || catalog == null) return@LaunchedEffect
        val deadlines = catalog.providers.flatMap { row ->
            row.plan.deadlines() + row.models.mapNotNull { it.limit?.resetsAt }
        }.sorted()
        while (true) {
            val at = System.currentTimeMillis()
            now = at
            val next = deadlines.firstOrNull { it > at } ?: break
            delay(minOf(60_000L, next - at))
        }
    }
    return now
}

@Composable
private fun PriceHeader(
    title: String, profile: String, sample: PriceBot?, changeSample: (PriceBot) -> Unit,
    back: FocusRequester, detail: Boolean, short: Boolean, busy: Boolean, checkedAt: Long?,
    refreshEnabled: Boolean, onBack: () -> Unit, onRefresh: () -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconButton(onClick = onBack, modifier = Modifier.focusRequester(back).testTag("prices.back")) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, if (detail) "Back to models" else "Close model prices")
        }
        Box(Modifier.weight(1f)) {
            val change = if (sample == null) Modifier else Modifier.clickable(
                role = Role.Button, onClickLabel = "Switch demo Bot", onClick = { open = true },
            ).testTag("prices.demo")
            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp).then(change)
                .padding(horizontal = 4.dp, vertical = 5.dp), verticalArrangement = Arrangement.Center) {
                Text(if (short && sample != null) "${sample.name} demo · $title" else title,
                    Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium,
                    maxLines = if (short) 1 else 2, overflow = TextOverflow.Ellipsis)
                if (!short) {
                    val target = if (sample != null) "${sample.name} · Fictional figures" else
                        priceLabel(profile)?.let { "@$it" } ?: "Current Bot"
                    val status = when {
                        busy -> if (sample != null) "Loading…" else "Checking…"
                        sample != null || checkedAt == null -> null
                        else -> "Checked ${priceTime(checkedAt, date = false)}"
                    }
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(listOfNotNull(target, status).joinToString(" · "),
                            Modifier.weight(1f, fill = false).semantics { liveRegion = LiveRegionMode.Polite },
                            style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (sample != null) Icon(Icons.Outlined.ExpandMore, null, Modifier.size(18.dp))
                    }
                }
            }
            DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                PriceBot.entries.forEach { bot ->
                    DropdownMenuItem(
                        text = { Text(bot.name) }, modifier = Modifier.semantics { selected = sample == bot },
                        trailingIcon = { if (sample == bot) Icon(Icons.Outlined.Check, null) },
                        onClick = { open = false; changeSample(bot) },
                    )
                }
            }
        }
        IconButton(onClick = onRefresh, enabled = refreshEnabled, modifier = Modifier.testTag("prices.refresh")) {
            Icon(Icons.Outlined.Refresh, if (sample != null) "Refresh fictional prices" else "Refresh model prices")
        }
    }
}

@Composable
private fun PriceFeedback(issue: PriceIssue?, demo: Boolean, retry: () -> Unit) {
    androidx.compose.foundation.lazy.LazyColumn(Modifier.fillMaxWidth(), contentPadding = PaddingValues(20.dp)) {
        item {
            Column(Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val loading = if (demo) "Loading fictional figures…" else "Checking model prices…"
                Text(issue?.title ?: loading, style = MaterialTheme.typography.titleMedium)
                PriceNote(issue?.help ?: if (demo) "This demo works offline."
                    else "Reading prices and plan limits from your gateway.")
                if (issue != null && issue != PriceIssue.NoProfile && issue != PriceIssue.Changed) {
                    OutlinedButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Try again") }
                }
            }
        }
    }
}
