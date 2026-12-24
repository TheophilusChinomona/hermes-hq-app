package com.hqbot.android.clawtheme

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val FOLLOW_INTERVAL_MS = 15_000L

private class ThemeConnection(private val api: HqApi) {
    override fun equals(other: Any?) = other is ThemeConnection && api === other.api
    override fun hashCode() = System.identityHashCode(api)
}

internal fun HqApi.themeOwner(can: (String) -> Boolean) = ThemeOwner(
    accountId, profile, profiles.toList(), readOnly, demo,
    canList = !demo && can(THEME_LIST),
    canSet = !demo && !readOnly && can(THEME_SET),
)

/**
 * In the existing OpenClaw Appearance → Theme column, below the host's native picker.
 * The host supplies method grants and a live check for the original signed-in connection.
 * It consumes the review exactly at dispatch and keeps the Follow choice local.
 */
@Composable
internal fun ClawThemeSettings(
    api: HqApi,
    skin: String,
    mode: String,
    available: Set<String>,
    follow: Boolean,
    can: (String) -> Boolean,
    current: () -> Boolean,
    onApply: (skin: String, mode: String, follow: Boolean) -> Unit,
    submit: suspend (ReviewedTheme) -> JSONObject,
    changes: kotlinx.coroutines.flow.SharedFlow<Unit>? = null,
) {
    val connection = ThemeConnection(api)
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val local = ThemeLocal(skin, mode, available.toSet(), follow)
    val latestConnection by rememberUpdatedState(connection)
    val latestLocal by rememberUpdatedState(local)
    val latestCurrent by rememberUpdatedState(current)
    val latestCan by rememberUpdatedState(can)
    val latestApply by rememberUpdatedState(onApply)
    val latestSubmit by rememberUpdatedState(submit)
    val owner = if (current()) api.themeOwner(can) else null

    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Gateway theme sync", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
        if (owner == null || !owner.readable) {
            ThemeDetail("Theme sync is unavailable on this connection. You can still choose a theme in HQ.")
            return@Column
        }
        key(connection, owner, lifecycle, local.available) {
            val sample = remember { if (owner.demo) ThemeSample(local) else null }
            val session = remember {
                // A new signed-in client can have the same account and profile names.
                val valid = {
                    latestConnection == connection && lifecycle.currentState == Lifecycle.State.RESUMED &&
                        current() && latestCurrent() && api.themeOwner(latestCan) == owner
                }
                val link = ThemeLink(
                    owner = owner,
                    current = valid,
                    local = { latestLocal },
                    apply = { id, appearance, enabled ->
                        if (valid()) latestApply(id, appearance, enabled)
                    },
                    list = {
                        check(valid())
                        if (sample != null) sample.list() else api.rpc(THEME_LIST, JSONObject())
                    },
                    submit = { request ->
                        check(valid() && owner.writable && request.method == THEME_SET)
                        if (sample != null) sample.submit(request) else latestSubmit(request)
                    },
                )
                ReviewedTheme.Session(link)
            }
            ThemeControls(session, owner, local, sample, changes)
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ThemeControls(
    session: ReviewedTheme.Session,
    owner: ThemeOwner,
    local: ThemeLocal,
    sample: ThemeSample?,
    changes: kotlinx.coroutines.flow.SharedFlow<Unit>?,
) {
    val view by session.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val catalog = view.catalog
    val review = view.review
    LifecycleResumeEffect(session, local.follow) {
        session.resume()
        scope.launch {
            session.refresh(ThemeRead.Open)
            // Events only invalidate a reading. Always obtain the selection from themes.list.
            if (local.follow && changes != null) changes.collect { session.refresh(ThemeRead.Change) }
            else while (isActive && local.follow) {
                delay(FOLLOW_INTERVAL_MS)
                session.refresh(ThemeRead.Change)
            }
        }
        onPauseOrDispose {
            session.pause()
            scope.coroutineContext.cancelChildren()
        }
    }
    LaunchedEffect(review, local) {
        if (review != null) {
            if (review.local != local) session.dismiss(review, ThemeNotice.Changed)
            else {
                delay(ReviewedTheme.Session.REVIEW_MS)
                session.dismiss(review, ThemeNotice.Expired)
            }
        }
    }

    if (sample != null) ThemeDetail("Demo gateway · Changes stay in this demo.")
    if (catalog != null) {
        val title = catalog.current?.label ?: catalog.skin?.title
        if (title != null) {
            val label = if (view.stale) "Last checked" else "Gateway theme"
            Text("$label · $title", Modifier.testTag("theme.gateway.current"), style = MaterialTheme.typography.bodyLarge)
        } else {
            ThemeDetail("This gateway theme isn’t available in HQ. Your local theme stays the same.")
        }
    }
    if (catalog != null || local.follow) {
        val enabled = (!view.busy && (!view.stale || local.follow)) || (local.follow && view.reading)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("theme.gateway.follow")
                .toggleable(local.follow, enabled = enabled, role = Role.Switch) { session.follow(local, it) },
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Text("Follow gateway theme", style = MaterialTheme.typography.bodyLarge)
                ThemeDetail("Apply built-in themes and appearance changes while HQ is open on this account.")
            }
            Switch(checked = local.follow, onCheckedChange = null, enabled = enabled)
        }
    }

    if (catalog != null && !view.stale) {
        val canSave = owner.writable && catalog.scope.personal
        val ready = catalog.pull(local) != null
        val target = catalog.target(local)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (ready) {
                OutlinedButton(
                    onClick = { scope.launch { session.refresh(ThemeRead.Pull) } },
                    enabled = !view.busy,
                    modifier = Modifier.testTag("theme.gateway.pull"),
                ) { Text("Use here") }
            }
            if (canSave && target != null) {
                OutlinedButton(
                    onClick = { session.review(catalog, local) },
                    enabled = !view.busy,
                    modifier = Modifier.testTag("theme.gateway.push"),
                ) { Text("Save to gateway…") }
            }
            if (!ready || catalog.mode == null) {
                TextButton(onClick = { scope.launch { session.refresh(ThemeRead.Check) } }, enabled = !view.busy) {
                    Text("Check again")
                }
            }
        }
        when {
            catalog.scope == ThemeScope.Gateway -> ThemeDetail("The gateway manages this appearance.")
            !canSave -> ThemeDetail("This connection has read-only access to themes.")
            catalog.skin != null && catalog.mode == null -> ThemeDetail("The gateway didn’t report an appearance mode.")
            catalog.current != null && local.selected() == catalog.current -> {
                if (view.notice == null) ThemeDetail("HQ and your gateway match.")
            }
            catalog.current != null && target == null ->
                ThemeDetail("To save, choose a built-in OpenClaw theme available here and on the gateway.")
        }
    }

    val progress = view.work?.label?.takeIf { it.isNotEmpty() }
    val status = progress ?: view.notice?.text
    if (status != null) {
        Text(
            status,
            Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            color = if (progress == null && view.notice?.problem == true) MaterialTheme.colorScheme.error
                else MaterialTheme.colorScheme.onSurfaceVariant,
            style = MaterialTheme.typography.bodyMedium,
        )
    }
    if ((catalog == null || view.stale) && !view.busy && view.notice != null) {
        TextButton(
            onClick = { scope.launch { session.refresh(ThemeRead.Check) } },
            modifier = Modifier.testTag("theme.gateway.retry"),
        ) { Text(if (view.notice == ThemeNotice.Unconfirmed) "Check gateway" else "Try again") }
    }
    if (sample != null && catalog != null) {
        TextButton(
            enabled = !view.busy && !view.stale,
            onClick = {
                sample.change()
                scope.launch { session.refresh(if (local.follow) ThemeRead.Change else ThemeRead.Check) }
            },
            modifier = Modifier.testTag("theme.gateway.sample"),
        ) { Text("Change sample gateway theme") }
    }
    if (review != null) {
        ThemeConfirmation(
            review, owner.demo,
            dismiss = { session.dismiss(review) },
            save = { scope.launch { session.confirm(review) } },
        )
    }
}

@Composable
private fun ThemeDetail(text: String) {
    Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun ThemeConfirmation(review: ThemeReview, demo: Boolean, dismiss: () -> Unit, save: () -> Unit) {
    val destination = if (demo) "the sample gateway" else "your OpenClaw account"
    AlertDialog(
        onDismissRequest = dismiss,
        modifier = Modifier.testTag("theme.gateway.review").onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) {
                dismiss()
                true
            } else false
        },
        title = { Text(if (demo) "Save in demo?" else "Save to gateway?") },
        text = {
            val from = checkNotNull(review.base.current).label
            val effect = if (demo) "" else " This updates the Control UI across your devices."
            Text("Change the theme for $destination from $from to ${review.target.label}?$effect")
        },
        confirmButton = {
            Button(onClick = save, modifier = Modifier.testTag("theme.gateway.confirm")) {
                Text(if (demo) "Save in demo" else "Save to gateway")
            }
        },
        dismissButton = { TextButton(onClick = dismiss) { Text("Cancel") } },
    )
}
