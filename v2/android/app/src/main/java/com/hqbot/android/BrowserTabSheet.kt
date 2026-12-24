package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

@Composable internal fun BrowserTabSheet(m: HqModel, owner: String, group: BrowserTabs, profile: String?,
                                         demo: Boolean, dismiss: () -> Unit) {
    val account = m.account?.key
    val context = LocalContext.current
    val supported = remember(demo) { !demo && BrowserProfiles.supported() }
    var change by remember(account, owner) { mutableStateOf<Boolean?>(null) }
    fun apply(value: BrowserTabs) {
        if (m.account?.key == account && (m.selected?.key ?: "workspace") == owner) {
            m.updateWebTabs(owner, value)
        }
    }
    AlertDialog(onDismissRequest = dismiss, title = { Text("Tabs") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            group.tabs.forEachIndexed { index, tab ->
                LinkRow(tab.displayName, detail = if (index == group.index) "Current tab" else tab.safeAddress.orEmpty(),
                    onClick = { apply(group.copy(index = index)); dismiss() }) {
                    ActionIcon("Close tab " + (index + 1), Icons.Rounded.Close) { apply(group.close(tab.id)) }
                }
            }
            if (group.pins.isNotEmpty()) {
                HorizontalDivider()
                Section("Pinned pages")
                group.pins.forEach { pin ->
                    LinkRow(pin.displayName, detail = pin.address, onClick = {
                        try { apply(group.visit(pin)); dismiss() }
                        catch (e: GatewayError) { m.warn(e) }
                    }) {
                        ActionIcon("Unpin " + pin.displayName, Icons.Rounded.Bookmark) { apply(group.unpin(pin.address)) }
                    }
                }
            }
            HorizontalDivider()
            BrowserOption("Remember tabs", "browser.remember", group.rememberTabs,
                if (demo) "Practice restoring tabs in this sample workspace."
                else "Save addresses in this chat’s encrypted storage. Reopen each page yourself.") {
                apply(group.copy(rememberTabs = !group.rememberTabs))
            }
            Text("Pins and saved tabs leave out query strings and fragments.",
                Modifier.padding(horizontal = 8.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall, color = muted)
            if (supported || profile != null) BrowserOption("Keep website sign-ins", "browser.signins", profile != null,
                "Applies to all chats on this gateway, on this device.") { change = profile == null }
            else if (!demo) Text("Update Android System WebView to use separate website sign-ins.",
                Modifier.padding(8.dp), style = MaterialTheme.typography.bodySmall, color = muted)
        }
    }, confirmButton = {
        TextButton({ apply(group.open()); dismiss() }, enabled = group.tabs.size < 12) {
            Text(if (group.tabs.size < 12) "New tab" else "12 tabs open")
        }
    }, dismissButton = { TextButton(dismiss) { Text("Done") } })
    change?.let { enable ->
        Confirm(if (enable) "Keep website sign-ins?" else "Clear website data?",
            if (enable) "Allow website scripts, cookies and local storage in a separate browser profile for this gateway. Third-party cookies stay off. Open tabs will pause."
            else "Remove this gateway’s website cookies and storage from this device. Open tabs will pause. Pins stay saved.",
            if (enable) "Allow sign-ins" else "Clear data", { change = null }, dangerous = !enable) {
            if (m.account?.key == account && profile == BrowserProfiles.name(m.prefs.text("webProfile")) &&
                (m.selected?.key ?: "workspace") == owner) {
                m.browserTabs.toMap().forEach { (key, value) -> m.updateWebTabs(key, value.paused()) }
                m.set("webProfile", if (enable) BrowserProfiles.freshName() else null)
                if (profile != null) runCatching { BrowserProfiles.retire(context, profile) }
                dismiss()
            }
        }
    }
}

@Composable private fun BrowserOption(title: String, tag: String, checked: Boolean, detail: String, toggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().testTag(tag).toggleable(checked, role = Role.Switch) { toggle() }.padding(8.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(end = 8.dp)) {
            Text(title, style = MaterialTheme.typography.titleSmall)
            Text(detail, style = MaterialTheme.typography.bodySmall, color = muted)
        }
        Switch(checked, onCheckedChange = null)
    }
}

internal const val STUDIO = "https://studio.example.test/"
internal fun sampleSiteTitle(url: String) = when (draftLink(url)) {
    com.hqbot.android.weblinks.WebLinkDemoData.guide -> com.hqbot.android.weblinks.WebLinkDemoData.title
    "https://archive.example/spring-notes" -> "Spring notes"
    "https://garden.example/calendar" -> "Planting calendar"
    STUDIO + "gallery" -> "Gallery guide"
    STUDIO + "materials" -> "Material library"
    STUDIO + "finishes" -> "Finishes"
    else -> "Studio notes"
}

internal fun sampleSiteText(page: String) = when (page) {
    com.hqbot.android.weblinks.WebLinkDemoData.title -> "The rooftop beds get six hours of sun. Start peas near the railing and shelter tender seedlings from wind."
    "Spring notes" -> "The first peas came up after nine days. We’ll try the same spot again."
    "Planting calendar" -> "Move seedlings outdoors in May, after the last frost."
    "Gallery guide" -> "Start by the tall windows. The first five pieces pair reclaimed oak with tiles from the studio kiln."
    "Material library" -> "Find timber, fabric and glaze samples on the ground floor. Borrow up to three samples at a time."
    "Finishes" -> "The reading room uses a satin finish on the shelves and a matte glaze on the lamp bases."
    else -> "Explore the gallery and material collection. This sample stays on your device and never opens a live website."
}

@Composable internal fun SampleWebsite(url: String, visit: (String) -> Unit, mark: String = "") {
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 14.dp)) {
        Section("Sample website")
        val page = sampleSiteTitle(url)
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 12.dp)) {
            Text(page, style = MaterialTheme.typography.headlineMedium)
            Spacer(Modifier.height(10.dp))
            Text(sampleSiteText(page), style = MaterialTheme.typography.bodyLarge)
        }
        listOf("gallery", "materials", "finishes").forEach { path ->
            val target = STUDIO + path
            if (sampleSiteTitle(target) != page) {
                val highlighted = mark == sampleSiteTitle(target)
                Surface(color = if (highlighted) MaterialTheme.colorScheme.tertiaryContainer else androidx.compose.ui.graphics.Color.Transparent) {
                    LinkRow(sampleSiteTitle(target), "browser", if (highlighted) "Highlighted" else "", { visit(target) })
                }
            }
        }
    }
}
