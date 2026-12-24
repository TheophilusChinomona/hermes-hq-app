package com.hqbot.android.shoppingsetup

import android.os.SystemClock
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Link
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.ShoppingBag
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key as compositionKey
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.hqbot.android.HqApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

private class HostGateway(private val api: HqApi) : ShoppingGateway {
    override suspend fun request(path: String, method: String, body: JSONObject?, profile: String) =
        api.request(path, method, body, profile)

    override suspend fun rpc(method: String, params: JSONObject) = api.rpc(method, params)
}

@Composable
fun ShoppingSetup(
    api: HqApi,
    current: () -> Boolean,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    guidance: @Composable () -> Unit = {},
) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val lifecycleState by lifecycle.currentStateAsState()
    val resumed = lifecycleState.isAtLeast(Lifecycle.State.RESUMED)
    compositionKey(api, api.accountId, api.profile, api.demo, api.readOnly, lifecycle) {
        ShoppingContent(api, current, onOpen, onClose, lifecycle, resumed, guidance)
    }
}

@Composable
private fun ShoppingContent(
    api: HqApi,
    current: () -> Boolean,
    onOpen: (String) -> Unit,
    onClose: () -> Unit,
    lifecycle: Lifecycle,
    resumed: Boolean,
    guidance: @Composable () -> Unit,
) {
    val owner = remember { ShoppingOwner(api.accountId, api.readOnly, api.demo) }
    val isCurrent by rememberUpdatedState(current)
    val browser by rememberUpdatedState(onOpen)
    val authorized = {
        owner.matches(api.accountId, api.profile, api.profiles, api.readOnly, api.demo, isCurrent())
    }
    if (!authorized()) {
        Unavailable(onClose)
        return
    }
    val session = remember {
        ShoppingSession(
            gateway = if (owner.demo) FictionalShopping() else HostGateway(api),
            owner = owner,
            current = authorized,
            foreground = { lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) },
            now = { SystemClock.elapsedRealtime() },
            onOpen = { browser(it) },
        )
    }
    DisposableEffect(session) { onDispose { session.close() } }
    val screen by session.view.collectAsState()
    if (screen.unavailable) {
        Unavailable(onClose)
        return
    }
    val scope = rememberCoroutineScope()
    var started by remember(session) { mutableStateOf(false) }
    LaunchedEffect(session, resumed) {
        if (resumed && !started) {
            started = true
            Provider.entries.forEach { provider -> launch { session.refresh(provider) } }
        }
    }
    val pending = screen.waiting
    // A one-shot local expiry only. Returning from a browser never issues a request.
    LaunchedEffect(session, pending, resumed) {
        if (pending != null && resumed) {
            delay((pending.expiresAt - SystemClock.elapsedRealtime()).coerceAtLeast(0L))
            session.expireIfNeeded()
        }
    }
    val dismiss = {
        val review = screen.review
        when {
            review != null -> session.dismissReview(review)
            pending != null && screen.showProgress -> session.displayProgress(pending, false)
            else -> onClose()
        }
    }
    BackHandler(onBack = dismiss)
    Box(Modifier.fillMaxSize().onEscape(dismiss), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 680.dp).fillMaxWidth().testTag("shopping.setup")
                .verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            AccountScope(owner)
            Provider.entries.forEach { provider ->
                val section = screen[provider]
                ProviderCard(
                    provider = provider,
                    view = section,
                    started = started,
                    readOnly = owner.readOnly,
                    available = resumed && !screen.changing && !section.busy && screen.review == null && pending == null,
                    resume = if (pending?.provider == provider) {
                        { session.displayProgress(pending, true) }
                    } else null,
                    onRefresh = { scope.launch { session.refresh(provider) } },
                    onChange = session::review,
                )
            }
            guidance()
        }
    }
    screen.review?.let { review ->
        ChangeDialog(
            review, owner.demo, screen.changing, dismiss,
            confirm = { scope.launch { session.confirm(review) } },
        )
    }
    if (pending != null && screen.showProgress) {
        ProgressDialog(
            waiting = pending,
            section = screen[pending.provider],
            demo = owner.demo,
            dismiss = dismiss,
            open = { simulateError -> scope.launch { session.open(pending, simulateError) } },
            check = { scope.launch { session.check(pending) } },
            cancel = { scope.launch { session.cancel(pending) } },
            stopHere = { session.stopHere(pending) },
        )
    }
}

internal fun Modifier.onEscape(dismiss: () -> Unit): Modifier = onPreviewKeyEvent { event ->
    if (event.key != Key.Escape) false else {
        if (event.type == KeyEventType.KeyUp) dismiss()
        true
    }
}

@Composable
private fun Unavailable(onClose: () -> Unit) {
    BackHandler(onBack = onClose)
    Column(
        Modifier.fillMaxWidth().onEscape(onClose).verticalScroll(rememberScrollState())
            .padding(20.dp).testTag("shopping.unavailable"),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Connect the default Bot on this gateway and reopen Shopping & Payments.")
        OutlinedButton(onClick = onClose) { Text("Back to settings") }
    }
}

@Composable
private fun AccountScope(owner: ShoppingOwner) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.padding(horizontal = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Lock, null, Modifier.size(18.dp), tint = colors.onSurfaceVariant)
            Text("Default Bot · @default", style = MaterialTheme.typography.titleSmall)
        }
        Text(
            "Connecting an account doesn’t place an order or approve a payment. Purchases require a separate decision.",
            style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant,
        )
        if (owner.demo) {
            Text(
                "Demo · Fictional accounts reset when you leave. No browser or gateway will open.",
                Modifier.testTag("shopping.demo"), style = MaterialTheme.typography.bodyMedium,
                color = colors.primary,
            )
        }
        if (owner.readOnly) {
            Text(
                "This gateway is read-only. You can refresh both accounts.",
                Modifier.testTag("shopping.read-only"), style = MaterialTheme.typography.bodyMedium,
                color = colors.primary,
            )
        }
    }
}

private data class Summary(val title: String, val detail: String, val connected: Boolean = false)

private fun summarize(connection: Connection): Summary = when (connection) {
    is LinkStatus -> when {
        !connection.supported -> Summary("Unavailable", "Update the HQ Push add-on on your gateway to use Link.")
        connection.needsRepair -> Summary("Signed in · Setup incomplete",
            if (connection.canStart) "Repair the gateway’s Link connector to restore access."
            else "Install Node.js on the gateway computer, then refresh Link.")
        connection.signedIn -> Summary("Signed in", "Link is connected on this gateway.", true)
        !connection.canStart -> Summary("Setup unavailable", "Install Node.js on the gateway computer, then refresh Link.")
        else -> Summary("Not connected", "Sign in on Link’s website to connect this gateway.")
    }
    ShopMissing -> Summary("Not set up", "Install the Shop connector for @default, then sign in with Shop.")
    ShopConflict -> Summary("Check the connector",
        "HQ can’t identify one official Shop connector. Review MCP servers on your gateway before continuing.")
    is ShopServer -> when {
        !connection.configurable -> Summary(
            when {
                !connection.enabled -> "Off"
                connection.verified -> "Signed in"
                connection.health == Health.Failed -> "Connection issue"
                else -> "Managed on the gateway"
            },
            "This connector is managed elsewhere. Make changes in Connectors on the gateway.",
            connection.verified,
        )
        !connection.enabled -> Summary("Off", "Turn on the connector to use Shop Pay with @default.")
        connection.health == Health.Failed -> Summary("Connection issue",
            if (connection.signedIn) "Shop couldn’t reconnect. Sign in again or check Connectors on your gateway."
            else "Sign in to finish connecting Shop Pay.")
        connection.verified -> Summary("Signed in", "Shop Pay is connected for @default.", true)
        connection.signedIn -> Summary("Sign-in saved", "The gateway couldn’t verify the connection. Refresh to check again.")
        else -> Summary("Not signed in", "The Shop connector is on. Sign in for access to your Shop account.")
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProviderCard(
    provider: Provider,
    view: ProviderView,
    started: Boolean,
    readOnly: Boolean,
    available: Boolean,
    resume: (() -> Unit)?,
    onRefresh: () -> Unit,
    onChange: (Change) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val tag = provider.tag
    val actions = view.connection?.actions.orEmpty()
    val summary = when {
        resume != null -> Summary("Setup in progress", "Return to setup to check the result or cancel.")
        view.connection != null -> summarize(view.connection)
        !started || view.busy -> Summary("Checking…", "")
        else -> Summary("Status unavailable", "")
    }
    Surface(
        Modifier.fillMaxWidth().testTag(tag), shape = RoundedCornerShape(16.dp),
        color = colors.surfaceContainerLow, border = BorderStroke(1.dp, colors.outlineVariant),
    ) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(
                    if (provider == Provider.Link) Icons.Outlined.Link else Icons.Outlined.ShoppingBag,
                    null, Modifier.size(22.dp), tint = colors.primary,
                )
                Text(provider.title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
                IconButton(onClick = onRefresh, enabled = available, modifier = Modifier.testTag("$tag.refresh")) {
                    Icon(Icons.Outlined.Refresh, "Refresh ${provider.title} status")
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (summary.connected) Icon(Icons.Outlined.CheckCircle, null, Modifier.size(18.dp), tint = colors.primary)
                Text(
                    if (view.busy) "Checking…" else summary.title,
                    Modifier.testTag("$tag.status").semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.titleSmall,
                    color = if (summary.connected) colors.primary else colors.onSurface,
                )
            }
            if (summary.detail.isNotEmpty()) {
                Text(summary.detail, style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            view.notice?.let { Feedback(it, "$tag.notice") }
            if (resume != null) {
                Button(onClick = resume, enabled = !view.busy, modifier = Modifier.testTag("$tag.resume")) {
                    Text("Return to setup")
                }
            } else if (started && view.connection == null && !view.busy) {
                OutlinedButton(onClick = onRefresh, enabled = available, modifier = Modifier.testTag("$tag.retry")) {
                    Text("Refresh status")
                }
            } else if (!readOnly && actions.isNotEmpty()) {
                FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    actions.forEachIndexed { index, change ->
                        val modifier = Modifier.heightIn(min = 48.dp).testTag("$tag.${change.tag}")
                        val choose = { onChange(change) }
                        when {
                            index == 0 && !summary.connected -> Button(choose, modifier, enabled = available) {
                                Text(change.label)
                            }
                            index == 0 -> OutlinedButton(choose, modifier, enabled = available) { Text(change.label) }
                            else -> TextButton(choose, modifier, enabled = available) {
                                Text(change.label, color = if (change.destructive && available) colors.error
                                    else LocalContentColor.current)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun Feedback(notice: Notice, tag: String) {
    Text(
        notice.text, Modifier.testTag(tag).semantics { liveRegion = LiveRegionMode.Polite },
        style = MaterialTheme.typography.bodyMedium,
        color = if (notice.error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}
