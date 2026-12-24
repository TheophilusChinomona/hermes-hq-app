package com.hqbot.android.pluginpages

import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

@Composable private fun dashboardPalette(): String {
    val colors = MaterialTheme.colorScheme
    fun Color.css() = "#" + (toArgb() and 0xffffff).toString(16).padStart(6, '0')
    val scheme = if (colors.surface.luminance() < .42f) "dark" else "light"
    val size = (15 * LocalDensity.current.fontScale).toInt().coerceAtLeast(12)
    return """
        :root {
          --hq-scheme: $scheme; --hq-bg: ${colors.background.css()}; --hq-card: ${colors.surface.css()};
          --hq-label: ${colors.onSurface.css()}; --hq-label2: ${colors.onSurfaceVariant.css()};
          --hq-label3: ${colors.outline.css()}; --hq-separator: ${colors.outlineVariant.css()};
          --hq-tint: ${colors.primary.css()}; --hq-tint-text: ${colors.primary.css()};
          --hq-on-tint: ${colors.onPrimary.css()}; --hq-fill: ${colors.surfaceContainerHigh.css()};
          --hq-segment: ${colors.surfaceContainer.css()}; --hq-red: ${colors.error.css()};
          --hq-orange: #d87900; --hq-green: #22854d; --hq-glass: ${colors.surface.css()};
          --hq-glass-edge: ${colors.outlineVariant.css()}; --hq-radius: 16px;
          --hq-card-border: 0 solid transparent; --hq-page-pad: 16px; --hq-body-size: ${size}px;
          --hq-text-min: 0px;
        }
    """.trimIndent()
}

@Composable internal fun DashboardEntry(page: PluginPageLink, readOnly: Boolean, open: () -> Unit) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        val installed = remember { dashboardAvailable() }
        if (page.preview == PluginPagePreview.UNSUPPORTED) {
            Text("Interactive dashboard", style = MaterialTheme.typography.titleMedium)
            Text("Opens ${page.plugin} for ${page.bot}. Only open plugins you trust. " +
                if (readOnly) "This connection is read-only." else "HQ asks before submitting changes.",
                style = MaterialTheme.typography.bodyMedium)
        }
        if (installed) {
            OutlinedButton(onClick = open, modifier = Modifier.testTag("plugin.open")) { Text("Open dashboard") }
        } else {
            Text("Update Android System WebView to open interactive dashboards.",
                style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable internal fun DashboardPanel(
    api: HqApi, page: PageManifest, current: () -> Boolean, close: () -> Unit,
) {
    val palette = dashboardPalette()
    val focus = LocalLifecycleOwner.current.lifecycle
    val latest by rememberUpdatedState(current)
    val assets = LocalContext.current.applicationContext.assets
    key(api, page, palette, focus) {
        val jobs = rememberCoroutineScope()
        val valid = remember { { focus.currentState.isAtLeast(Lifecycle.State.RESUMED) && latest() } }
        val session = remember { DashboardSession(api, page, valid) }
        val bridge = remember { DashboardBridge(session, jobs, valid) }
        var document by remember { mutableStateOf<DashboardDocument?>(null) }
        var issue by remember { mutableStateOf<String?>(null) }
        DisposableEffect(bridge) { onDispose { bridge.close() } }
        BackHandler { close() }
        LaunchedEffect(session) {
            try {
                document = withTimeoutOrNull(25_000) {
                    val bundle = session.load()
                    withContext(Dispatchers.IO) {
                        DashboardDocument(bundle, session.readOnly, palette) { name ->
                            assets.open("plugin-host/$name").use { it.readBytes() }
                        }
                    }
                }
                if (document == null) issue = "This dashboard took too long to load."
            } catch (e: CancellationException) {
                throw e
            } catch (e: PageProblem) {
                issue = "The installed page has changed. Reload it before continuing."
            } catch (_: Exception) {
                issue = "HQ couldn’t load this dashboard from the selected Bot. Check the connection and reload."
            }
        }
        LaunchedEffect(document, bridge.ready) {
            if (document != null && !bridge.ready) {
                delay(15_000)
                if (!bridge.ready) bridge.fail()
            }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(page.link.plugin, Modifier.weight(1f), style = MaterialTheme.typography.labelLarge)
            TextButton(onClick = close) { Text("Close dashboard") }
        }
        val failure = issue ?: bridge.error
        val loaded = document
        when {
            failure != null -> Text(failure, Modifier.padding(16.dp).testTag("plugin.failure"),
                color = MaterialTheme.colorScheme.error)
            loaded == null -> PageLoading("Checking this dashboard…")
            else -> {
                bridge.problem?.let { reason ->
                    Text(reason, Modifier.padding(12.dp).semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.error)
                }
                Box(Modifier.fillMaxSize()) {
                    AndroidView(
                        modifier = Modifier.fillMaxSize().testTag("plugin.web"),
                        factory = { context ->
                            FrameLayout(context).apply {
                                try {
                                    addView(dashboardView(context, loaded, bridge::active, bridge::fail, bridge::receive))
                                } catch (_: Exception) {
                                    post { bridge.fail() }
                                }
                            }
                        },
                        onRelease = { container ->
                            bridge.close()
                            (container.getChildAt(0) as? WebView)?.let { web ->
                                container.removeView(web)
                                releaseDashboard(web)
                            }
                        },
                    )
                    if (bridge.ready) Spacer(Modifier.size(1.dp).testTag("plugin.ready"))
                    else Surface(Modifier.fillMaxSize()) { PageLoading("Opening ${page.link.title}…") }
                }
            }
        }
        bridge.review?.let { action ->
            key(action) { DashboardConfirmation(action) { approved -> bridge.resolve(action, approved) } }
        }
    }
}

@Composable private fun DashboardConfirmation(action: DashboardReview, resolve: (Boolean) -> Unit) {
    val request = action.request
    val page = request.manifest.link
    val scroll = rememberScrollState()
    AlertDialog(
        onDismissRequest = { resolve(false) },
        title = { Text("Review dashboard change") },
        text = {
            Column(Modifier.verticalScroll(scroll), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("${page.plugin} wants to submit this change for ${page.bot}. Only continue if you expected it.")
                Text("${request.method} ${request.path}", style = MaterialTheme.typography.labelLarge)
                request.body?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
            }
        },
        dismissButton = { TextButton({ resolve(false) }) { Text("Cancel") } },
        confirmButton = {
            Button({ resolve(true) }, enabled = !scroll.canScrollForward) { Text("Submit once") }
        },
    )
}
