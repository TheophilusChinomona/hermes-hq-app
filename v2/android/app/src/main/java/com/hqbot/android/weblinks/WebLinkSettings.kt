package com.hqbot.android.weblinks

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

/**
 * Put in the device's Chat settings, next to link handling. The caller owns the preference.
 * Persist only a confirmed value locally and feed it back into [rememberWebLinkPreviews].
 */
@Composable
fun WebLinkPreviewSettings(
    previews: WebLinkPreviews,
    onChange: (WebLinkPreferences) -> Unit,
    modifier: Modifier = Modifier,
) {
    val current = previews.preferences
    var reviewing by remember(previews) { mutableStateOf(false) }
    val cards = current != WebLinkPreferences.InlineOnly
    val approved = current == WebLinkPreferences.ReviewedTitles
    Column(modifier) {
        LinkPreferenceRow(
            title = "Show link cards",
            detail = if (previews.isDemo) "This demo uses sample titles stored on the device."
                else "Show a card when a Bot puts a web address on its own.",
            checked = cards,
            enabled = !previews.isDemo,
        ) { enabled ->
            if (approved) previews.close()
            onChange(if (enabled) WebLinkPreferences.LocalCards else WebLinkPreferences.InlineOnly)
        }
        if (cards && !previews.isDemo) {
            HorizontalDivider(Modifier.padding(start = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
            LinkPreferenceRow(
                title = "Load page titles",
                detail = if (approved) "This device requests titles for visible public links in completed replies."
                    else "Cards show the address without contacting the website.",
                checked = approved,
                enabled = true,
            ) { enabled ->
                if (enabled) reviewing = true
                else {
                    previews.close()
                    onChange(WebLinkPreferences.LocalCards)
                }
            }
        }
    }
    if (reviewing && !previews.isDemo && current == WebLinkPreferences.LocalCards) {
        AlertDialog(
            onDismissRequest = { reviewing = false },
            icon = { Icon(Icons.Outlined.Language, contentDescription = null) },
            title = { Text("Load page titles?") },
            text = {
                Column(
                    Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        "When a public HTTPS address is visible in a completed Bot reply, this device can contact " +
                            "the website to read its title. The site sees your IP address and the page path " +
                            "even if you never open the link.",
                    )
                    Text(
                        "HQ leaves out cookies, sign-ins and chat text. It skips links with a query or a " +
                            "recognized private address. Titles stay in memory on this device.",
                    )
                    Text("Turn this off at any time to stop requests and clear the titles.")
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (reviewing) {
                        reviewing = false
                        onChange(WebLinkPreferences.ReviewedTitles)
                    }
                }) { Text("Allow requests") }
            },
            dismissButton = { TextButton(onClick = { reviewing = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun LinkPreferenceRow(
    title: String,
    detail: String,
    checked: Boolean,
    enabled: Boolean,
    change: (Boolean) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp)
            .toggleable(value = checked, enabled = enabled, role = Role.Switch, onValueChange = change)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(checked = checked, onCheckedChange = null, enabled = enabled)
    }
}

/** A fictional transcript fragment for both appearances and narrow layouts. No link leaves this demo. */
@Composable
fun WebLinkOfflineDemo(modifier: Modifier = Modifier) {
    val previews = rememberWebLinkPreviews(scopeKey = "offline-garden", demo = true)
    var selected by remember { mutableStateOf<String?>(null) }
    val show: (String) -> Unit = { selected = it }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(12.dp)) {
        WebLinkMessage(
            text = WebLinkDemoData.message,
            source = WebLinkSource.CompletedReply,
            previews = previews,
            onOpen = show,
            visible = true,
        )
        Text("The seedlings can move outside in May.", style = MaterialTheme.typography.bodyMedium)
        WebLinkMessage(
            text = WebLinkDemoData.label,
            source = WebLinkSource.CompletedReply,
            previews = previews,
            onOpen = show,
            visible = true,
            labels = WebLinkLabels.CardWhenAlone,
        )
    }
    selected?.let { address ->
        AlertDialog(
            onDismissRequest = { selected = null },
            title = { Text("Offline example") },
            text = { Text("You selected $address. This example stays on your device.") },
            confirmButton = { TextButton(onClick = { selected = null }) { Text("Close") } },
        )
    }
}
