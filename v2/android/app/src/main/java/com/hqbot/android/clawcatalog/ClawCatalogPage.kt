package com.hqbot.android.clawcatalog

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.launch
import org.json.JSONObject

private class ConnectionKey(private val api: HqApi) {
    override fun equals(other: Any?): Boolean = other is ConnectionKey && api === other.api
    override fun hashCode(): Int = System.identityHashCode(api)
}

private fun HqApi.catalogOwner() = CatalogOwner(accountId, profile, profiles.toList(), readOnly, demo)

/** The host supplies the app bar, account and root Back action. Only reads reach HqApi.rpc. */
@Composable
internal fun ClawCatalogPage(
    route: String,
    api: HqApi,
    can: (String) -> Boolean,
    current: () -> Boolean,
    submit: suspend (ReviewedCatalogAction) -> JSONObject,
    onClose: () -> Unit,
) {
    if (!current()) {
        CatalogUnavailable(onClose)
        return
    }
    if (api.demo) {
        key(ConnectionKey(api), api.profile, api.accountId) { ClawCatalogSamplePage(route, onClose) }
        return
    }
    val owner = api.catalogOwner()
    val grants = (catalogReadScopes.keys + catalogWriteScopes.keys).filterTo(mutableSetOf(), can)
    val connection = ConnectionKey(api)
    val latestConnection by rememberUpdatedState(connection)
    val latestCan by rememberUpdatedState(can)
    val latestCurrent by rememberUpdatedState(current)
    val latestSubmit by rememberUpdatedState(submit)
    val latestGrants by rememberUpdatedState(grants)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    key(route, connection, owner, grants, lifecycle) {
        val attached = remember { mutableStateOf(true) }
        val reader = remember {
            CatalogReader(owner, {
                attached.value && latestConnection == connection && latestCurrent() && owner == api.catalogOwner() &&
                    latestGrants == grants && !api.demo
            }, { method ->
                method in grants && latestCan(method) && (method !in catalogWriteScopes ||
                    !api.readOnly && lifecycle.currentState == Lifecycle.State.RESUMED)
            }) { method, params ->
                verifyCatalog(method in catalogReadScopes && latestConnection == connection && latestCurrent() &&
                    latestCan(method) && owner == api.catalogOwner(), CatalogProblem.Access)
                api.rpc(method, params)
            }
        }
        DisposableEffect(reader) { onDispose { attached.value = false } }
        CatalogContent(route, reader, { action -> latestSubmit(action) }, onClose)
    }
}

/** Entry point for interactive previews. No API, account, file, device or service is needed. */
@Composable
internal fun ClawCatalogSamplePage(route: String, onClose: () -> Unit = {}) {
    key(route) {
        val sample = remember { CatalogSamples() }
        val reader = remember { CatalogReader(sample.owner, { true }, { true }) { method, params ->
            sample.read(method, params)
        } }
        CatalogContent(route, reader, { action -> sample.submit(action) }, onClose)
    }
}

@Composable
private fun CatalogContent(
    route: String,
    reader: CatalogReader,
    submit: suspend (ReviewedCatalogAction) -> JSONObject,
    onClose: () -> Unit,
) {
    val sections = reader.sections(route)
    if (sections.isEmpty()) {
        CatalogUnavailable(onClose)
        return
    }
    val latestSubmit by rememberUpdatedState(submit)
    val navigation = remember(reader, route, sections) {
        CatalogNavigation(reader, sections, ReviewedCatalogAction.Reviewer(reader, { latestSubmit(it) }))
    }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val list = navigation.current
    val selection = navigation.selected
    val active = navigation.foreground
    DisposableEffect(navigation) { onDispose { navigation.reviewer.close() } }
    LifecycleResumeEffect(navigation) {
        navigation.resume()
        onPauseOrDispose { navigation.pause() }
    }
    LaunchedEffect(active, list, list.revision) {
        if (active) list.load(reader)
    }
    LaunchedEffect(active, selection, selection?.revision) {
        if (active && selection != null) selection.load(reader)
    }
    val back: () -> Unit = {
        focus.clearFocus()
        navigation.back()
    }
    BackHandler(enabled = (selection != null || navigation.lookupTitle != null) &&
        navigation.review == null && !navigation.sending, onBack = back)
    BoxWithConstraints(
        Modifier.fillMaxSize().imePadding().testTag(route).onPreviewKeyEvent { event ->
            when {
                event.type != KeyEventType.KeyDown || navigation.review != null || navigation.sending -> false
                event.key == Key.Escape -> {
                    when {
                        selection != null || navigation.lookupTitle != null -> back()
                        list.search.isNotEmpty() -> list.search("")
                        else -> onClose()
                    }
                    true
                }
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.F && selection == null -> {
                    list.focusSearch()
                    true
                }
                (event.isCtrlPressed || event.isMetaPressed) && event.key == Key.R && selection?.panel == null -> {
                    focus.clearFocus()
                    if (selection == null) list.refresh() else selection.refresh()
                    true
                }
                else -> false
            }
        },
        contentAlignment = Alignment.TopCenter,
    ) {
        val wide = maxWidth >= 840.dp && LocalDensity.current.fontScale <= 1.4f
        when {
            !active -> Unit
            navigation.sending -> CatalogNotice("Checking the release, applying the change and verifying the result…",
                modifier = Modifier.padding(24.dp))
            wide && selection != null -> Row(Modifier.widthIn(max = 1280.dp).fillMaxSize()) {
                Box(Modifier.weight(0.45f).fillMaxHeight()) { CatalogDirectoryView(navigation) }
                VerticalDivider()
                Box(Modifier.weight(0.55f).fillMaxHeight()) { CatalogDetailView(navigation, selection, back) }
            }
            selection != null -> Box(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
                CatalogDetailView(navigation, selection, back)
            }
            else -> Box(Modifier.widthIn(max = 1000.dp).fillMaxSize()) { CatalogDirectoryView(navigation) }
        }
    }
    navigation.review?.let { review ->
        CatalogConfirmation(reader.owner, review, onDismiss = navigation::dismiss,
            onConfirm = { scope.launch { navigation.confirm(review) } })
    }
}

@Composable
private fun CatalogUnavailable(close: () -> Unit) {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        CatalogHeading("Catalog unavailable")
        CatalogNote("Check the current OpenClaw gateway and its available methods.")
        TextButton(onClick = close) { Text("Close") }
    }
}

@Composable
internal fun CatalogHeading(title: String, modifier: Modifier = Modifier) {
    Text(title, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun CatalogNote(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun CatalogNotice(text: String, error: Boolean = false, modifier: Modifier = Modifier) {
    Text(text, modifier.semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
internal fun CatalogGroup(content: @Composable ColumnScope.() -> Unit) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp),
            content = content)
    }
}

@Composable
internal fun CatalogProblemView(problem: CatalogProblem, retry: () -> Unit) {
    CatalogGroup {
        CatalogNotice(problem.message, error = true)
        if (problem != CatalogProblem.Access && problem != CatalogProblem.Private)
            TextButton(onClick = retry, modifier = Modifier.heightIn(min = 48.dp)) { Text("Refresh") }
    }
}
