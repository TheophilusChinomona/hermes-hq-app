package com.hqbot.android.about

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

@Composable
internal fun OfficialPageRow(page: OfficialPage, demo: Boolean) {
    if (demo) {
        if (page == OfficialPage.Privacy) {
            AboutHeading(page.title)
            AboutStatus(DEMO_POLICY_MESSAGE)
        }
        return
    }
    val context = LocalContext.current
    // Keep consent transient. Recomposition, restoration and switching modes must never launch a link.
    var reviewing by remember(page) { mutableStateOf<OfficialPage?>(null) }
    var failed by remember(page) { mutableStateOf(false) }
    Surface(
        Modifier.fillMaxWidth().padding(top = 16.dp),
        color = MaterialTheme.colorScheme.surfaceContainerLow,
        shape = MaterialTheme.shapes.large,
    ) {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 52.dp)
                .clickable(role = Role.Button, onClickLabel = "Review external link") { reviewing = page }
                .padding(16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(page.title, style = MaterialTheme.typography.titleMedium)
                Text(page.url.removePrefix("https://"), style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Icon(Icons.AutoMirrored.Outlined.OpenInNew, null, tint = MaterialTheme.colorScheme.primary)
        }
    }
    if (failed) AboutStatus("Couldn’t open the link. Check that a browser is available and try again.", error = true)
    reviewing?.let { destination ->
        AlertDialog(
            onDismissRequest = { reviewing = null },
            title = { Text("Open in another app?") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(destination.title)
                    Text(destination.url)
                    Text("This page needs an internet connection.")
                }
            },
            dismissButton = { TextButton(onClick = { reviewing = null }) { Text("Cancel") } },
            confirmButton = {
                TextButton(onClick = {
                    val url = page.confirmedUrl(reviewing, demo)
                    reviewing = null
                    if (url != null) failed = try {
                        context.startActivity(
                            Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE),
                        )
                        false
                    } catch (_: RuntimeException) {
                        true
                    }
                }) { Text("Open") }
            },
        )
    }
}
