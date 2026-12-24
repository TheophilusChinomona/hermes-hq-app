package com.hqbot.android.nearby

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.view.ViewTreeObserver
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.SecureFlagPolicy
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay

private class NearbyDialogState(private val demo: Boolean, opened: Boolean) {
    var result by mutableStateOf(
        when {
            demo -> nearbyDemo()
            opened -> NearbyState(NearbyStatus.Stopped)
            else -> NearbyState(NearbyStatus.Searching)
        }
    )
    var attempt by mutableStateOf<NearbySearch<NsdServiceInfo>?>(null)
    var rejected by mutableStateOf(false)

    fun start(context: Context, current: () -> Boolean) {
        if (demo || attempt != null || !current()) return
        rejected = false
        // NSD with target SDK 35 uses INTERNET. Do not request location or Wi-Fi permissions.
        val manager = try {
            context.applicationContext.getSystemService(NsdManager::class.java)
        } catch (_: SecurityException) {
            result = NearbyState(NearbyStatus.Denied)
            return
        } catch (_: RuntimeException) {
            null
        }
        if (manager == null) {
            result = NearbyState(NearbyStatus.Unavailable)
            return
        }
        result = NearbyState(NearbyStatus.Searching)
        val search = NearbySearch(AndroidNearbyNsd(manager), current) { next ->
            result = next
            if (next.status != NearbyStatus.Searching) attempt = null
        }
        attempt = search
        search.start()
    }

    fun stop() {
        attempt?.close()
        attempt = null
        rejected = false
        if (!demo) result = NearbyState(NearbyStatus.Stopped)
    }
}

/**
 * Mount only from the Nearby gateways action. Tie current to that sign-in screen and account.
 * A true selection stages an address for review. Closing returns to the manual sign-in form.
 */
@Composable
internal fun NearbyGateways(
    demo: Boolean,
    current: () -> Boolean,
    onSelect: (String) -> Boolean,
    onClose: () -> Unit,
) {
    val originalGuard = remember { current }
    val latestGuard by rememberUpdatedState(current)
    val originalDemo = remember { demo }
    var dismissed by remember { mutableStateOf(false) }
    val valid = { !dismissed && originalDemo == demo && originalGuard() && latestGuard() }
    if (!valid()) {
        // A later account or return to this route needs its own opening gesture.
        SideEffect { dismissed = true }
        return
    }

    // Save only whether the gesture was consumed. Never save names, addresses or a running search.
    var opened by rememberSaveable { mutableStateOf(demo) }
    val model = remember { NearbyDialogState(demo, opened) }
    val close: () -> Unit = {
        val notifyHost = valid()
        dismissed = true
        model.stop()
        if (notifyHost) onClose()
    }
    Dialog(
        onDismissRequest = close,
        properties = DialogProperties(securePolicy = SecureFlagPolicy.SecureOn),
    ) {
        val view = LocalView.current
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        val foreground = {
            valid() && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
                view.isShown && view.hasWindowFocus()
        }
        DisposableEffect(view, lifecycle) {
            fun openOnce() {
                if (!opened && foreground()) {
                    opened = true
                    model.start(view.context, foreground)
                }
            }
            fun suspendSearch() {
                opened = true
                model.stop()
            }
            val oldFilter = view.filterTouchesWhenObscured
            view.filterTouchesWhenObscured = true
            val focus = ViewTreeObserver.OnWindowFocusChangeListener { focused ->
                if (focused) openOnce() else suspendSearch()
            }
            val observer = LifecycleEventObserver { _, event ->
                when (event) {
                    Lifecycle.Event.ON_RESUME -> openOnce()
                    Lifecycle.Event.ON_PAUSE, Lifecycle.Event.ON_STOP -> suspendSearch()
                    else -> Unit
                }
            }
            view.viewTreeObserver.addOnWindowFocusChangeListener(focus)
            lifecycle.addObserver(observer)
            openOnce()
            onDispose {
                lifecycle.removeObserver(observer)
                val tree = view.viewTreeObserver
                if (tree.isAlive) tree.removeOnWindowFocusChangeListener(focus)
                view.filterTouchesWhenObscured = oldFilter
                model.stop()
            }
        }
        val attempt = model.attempt
        LaunchedEffect(attempt) {
            if (attempt != null) {
                delay(NEARBY_TIMEOUT_MS)
                attempt.finish()
            }
        }
        val result = model.result
        NearbyContent(
            result = result,
            rejected = model.rejected,
            close = close,
            toggle = {
                if (foreground() && result.status == model.result.status) {
                    opened = true
                    if (result.status == NearbyStatus.Searching) model.stop() else model.start(view.context, foreground)
                }
            },
            review = { row ->
                val accepted = model.result.review(row, foreground) { address ->
                    model.attempt?.finish()
                    foreground() && onSelect(address)
                }
                if (accepted) close() else if (foreground()) model.rejected = true
            },
        )
    }
}

@Composable
private fun NearbyContent(
    result: NearbyState,
    rejected: Boolean,
    close: () -> Unit,
    toggle: () -> Unit,
    review: (NearbyGateway) -> Unit,
) {
    val title = "Nearby gateways"
    val searching = result.status == NearbyStatus.Searching
    val scroll = rememberScrollState()
    val shortWindow = LocalConfiguration.current.screenHeightDp < 280 * LocalDensity.current.fontScale
    LaunchedEffect(rejected) {
        if (rejected) scroll.scrollTo(0)
    }
    Surface(
        modifier = Modifier.widthIn(max = 520.dp).fillMaxWidth().testTag("nearby-dialog")
            .semantics { paneTitle = title }
            .onPreviewKeyEvent {
                if (it.key != Key.Escape) return@onPreviewKeyEvent false
                if (it.type == KeyEventType.KeyUp) close()
                true
            },
        shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerHigh,
    ) {
        // Let the header and footer scroll too if large text would crowd out the list.
        val panel = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)
        Column(if (shortWindow) panel.verticalScroll(scroll) else panel) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    title, modifier = Modifier.weight(1f).semantics { heading() },
                    style = MaterialTheme.typography.titleLarge,
                )
                IconButton(onClick = close, modifier = Modifier.testTag("nearby-close")) {
                    Icon(Icons.Default.Close, contentDescription = "Close nearby gateways")
                }
            }
            val body = if (shortWindow) Modifier else Modifier.weight(1f, fill = false).verticalScroll(scroll)
            Column(
                modifier = body.padding(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    if (rejected) "This address couldn’t be added. Enter the secure address manually."
                    else result.message(),
                    modifier = Modifier.testTag("nearby-status").semantics { liveRegion = LiveRegionMode.Polite },
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (rejected) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (result.status != NearbyStatus.Demo) key(searching) {
                    TextButton(
                        onClick = toggle,
                        modifier = Modifier.heightIn(min = 48.dp)
                            .testTag(if (searching) "nearby-stop" else "nearby-retry"),
                    ) {
                        Text(if (searching) "Stop looking" else "Search again")
                    }
                }
                if (result.gateways.any { it.reviewAddress != null }) {
                    Text(
                        "Check the address with the gateway owner before signing in.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
                result.gateways.forEachIndexed { index, row ->
                    key(row.reviewAddress ?: row.endpoint) {
                        GatewayRow(index, row) { review(row) }
                    }
                }
            }
            TextButton(
                onClick = close,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("nearby-manual"),
            ) {
                Text("Enter address manually")
            }
        }
    }
}

private fun NearbyState.message(): String = when (status) {
    NearbyStatus.Demo -> "Offline demo. These are fictional OpenClaw gateways."
    NearbyStatus.Searching -> when (gateways.size) {
        0 -> "Looking for OpenClaw gateways on this network…"
        1 -> "Found 1 gateway. Still looking…"
        else -> "Found " + gateways.size + " gateways. Still looking…"
    }
    NearbyStatus.Finished -> when {
        gateways.isEmpty() ->
            "No OpenClaw gateways found. Check that both devices are on the same network and discovery is enabled."
        gateways.none { it.reviewAddress != null } -> "Only unencrypted gateways were found. Android requires TLS."
        else -> "Search complete. Choose a secure address to review."
    }
    NearbyStatus.Stopped -> "Search stopped. Search again or enter a secure address manually."
    NearbyStatus.Unavailable -> "Nearby discovery is unavailable. Check your network or enter a secure address manually."
    NearbyStatus.Denied -> "Android blocked local network access. Check app permissions or enter a secure address manually."
}

@Composable
private fun GatewayRow(index: Int, row: NearbyGateway, review: () -> Unit) {
    val address = row.reviewAddress
    Surface(
        modifier = Modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.medium,
        color = MaterialTheme.colorScheme.surface,
    ) {
        val action = if (address != null) {
            Modifier.testTag("nearby-review-$index")
                .clickable(role = Role.Button, onClickLabel = "Review address", onClick = review)
        } else {
            Modifier.testTag("nearby-unencrypted-$index").semantics(mergeDescendants = true) {}
        }
        Column(
            modifier = action.fillMaxWidth().heightIn(min = 48.dp).padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            Text(row.name, style = MaterialTheme.typography.titleMedium)
            Text(
                address ?: row.endpoint,
                style = MaterialTheme.typography.bodyMedium.copy(
                    fontFamily = FontFamily.Monospace, textDirection = TextDirection.Ltr,
                ),
            )
            Text(
                if (address != null) "Review address"
                else "Unencrypted. Android requires TLS. Enter a secure address manually.",
                style = MaterialTheme.typography.labelLarge,
                color = if (address != null) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
            )
        }
    }
}
