package com.hqbot.android.support

import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForwardIos
import androidx.compose.material.icons.automirrored.outlined.FactCheck
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.PrivacyTip
import androidx.compose.material.icons.outlined.Troubleshoot
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

private enum class SupportScreen(val title: String) {
    Home("Help and diagnostics"),
    Troubleshooting("Troubleshooting"),
    Diagnostics("Diagnostics"),
    Events("Recent events"),
    Privacy("Privacy on Android"),
}

/**
 * Full, bounded Settings detail. The host owns the About entry, insets and route stack.
 * onRoute opens a sibling destination. onClose returns to About from the support root.
 */
@Composable
internal fun SupportPage(
    version: String,
    build: Int,
    engine: String,
    connected: Boolean,
    demo: Boolean,
    onRoute: (String) -> Unit,
    onClose: () -> Unit,
    journal: InteractionLog,
) {
    key(demo, journal) {
        // Restore the pane after rotation, but never the report, note or permission to write.
        var screen by rememberSaveable { mutableStateOf(SupportScreen.Home) }
        var returnTo by rememberSaveable { mutableStateOf(SupportScreen.Home) }
        val homeScroll = rememberScrollState()
        val back: () -> Unit = {
            if (screen == SupportScreen.Home) onClose() else screen = SupportScreen.Home
        }
        BackHandler(onBack = back)
        key(screen) {
            val home = screen == SupportScreen.Home
            val scroll = if (home) homeScroll else rememberScrollState()
            val focus = remember { FocusRequester() }
            val mode = LocalInputModeManager.current
            val focusBack = !home || returnTo == SupportScreen.Home
            LaunchedEffect(Unit) {
                if (mode.inputMode == InputMode.Keyboard) focus.requestFocus()
            }
            Box(
                Modifier.fillMaxSize().imePadding().semantics { paneTitle = screen.title }
                    .onPreviewKeyEvent {
                        if (it.key != Key.Escape) false
                        else {
                            if (it.type == KeyEventType.KeyUp) back()
                            true
                        }
                    },
                contentAlignment = Alignment.TopCenter,
            ) {
                // Scroll the heading too, so a large font or a short IME viewport cannot hide a row.
                Column(
                    Modifier.widthIn(max = 680.dp).fillMaxWidth().verticalScroll(scroll)
                        .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 28.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(
                            onClick = back,
                            modifier = if (focusBack) Modifier.focusRequester(focus) else Modifier,
                        ) {
                            Icon(Icons.AutoMirrored.Outlined.ArrowBack,
                                if (home) "Back to About" else "Back to help and diagnostics")
                        }
                        Text(screen.title, Modifier.weight(1f).semantics { heading() },
                            style = MaterialTheme.typography.titleLarge)
                    }
                    if (demo) SupportHint("Offline demo · Fictional details only")
                    when (screen) {
                        SupportScreen.Home -> SupportHome(demo, connected, returnTo, focus, onRoute) {
                            returnTo = it
                            screen = it
                        }
                        SupportScreen.Troubleshooting -> {
                            SupportHint("Choose a problem to open the related settings.")
                            SupportGroup {
                                troubleshootingTips.forEachIndexed { index, tip ->
                                    if (index > 0) SupportDivider()
                                    SupportRow(tip.title, tip.detail, Modifier.testTag("support.${tip.route}")) {
                                        onRoute(tip.route)
                                    }
                                }
                            }
                        }
                        SupportScreen.Diagnostics -> {
                            // Freeze the values until the user leaves this review. A reconnect
                            // must not change a report after its fields have been chosen.
                            val report = remember {
                                if (demo) SupportReport.example()
                                else SupportReport.snapshot(version, build, engine, connected, Build.VERSION.SDK_INT)
                            }
                            DiagnosticReview(report, remember(journal) { journal.snapshot() })
                        }
                        SupportScreen.Events -> InteractionDetails(journal) {
                            returnTo = SupportScreen.Diagnostics
                            screen = SupportScreen.Diagnostics
                        }
                        SupportScreen.Privacy -> PrivacyDetails(onRoute)
                    }
                }
            }
        }
    }
}

@Composable
private fun SupportHome(
    demo: Boolean,
    connected: Boolean,
    returnTo: SupportScreen,
    focus: FocusRequester,
    onRoute: (String) -> Unit,
    open: (SupportScreen) -> Unit,
) {
    fun row(target: SupportScreen): Modifier = Modifier.testTag("support.${target.name.lowercase()}")
        .then(if (returnTo == target) Modifier.focusRequester(focus) else Modifier)

    SupportGroup {
        SupportRow(
            "Troubleshooting",
            if (!demo && !connected) "Gateway disconnected. Check your connection or find another problem."
            else "Find help with connections, messages, alerts and more.",
            row(SupportScreen.Troubleshooting), Icons.Outlined.Troubleshoot,
        ) { open(SupportScreen.Troubleshooting) }
        SupportDivider()
        SupportRow("Review diagnostics",
            if (demo) "Try a sample report." else "Choose what to copy or save in a report.",
            row(SupportScreen.Diagnostics), Icons.AutoMirrored.Outlined.FactCheck,
        ) { open(SupportScreen.Diagnostics) }
        SupportDivider()
        SupportRow("Recent events", "Review errors, mark a slow interaction or measure screen updates.",
            row(SupportScreen.Events), Icons.Outlined.Troubleshoot,
        ) { open(SupportScreen.Events) }
        SupportDivider()
        SupportRow("Privacy on Android", "See what leaves your device and where to review access.",
            row(SupportScreen.Privacy), Icons.Outlined.PrivacyTip,
        ) { open(SupportScreen.Privacy) }
        SupportDivider()
        SupportRow("HQ 2 guide", modifier = Modifier.testTag("support.guide"),
            icon = Icons.AutoMirrored.Outlined.MenuBook) { onRoute("guide") }
    }
    SupportHeading("Support and feedback")
    if (demo) {
        SupportHint("External links are off in demo. Outside demo you can open HQ support or the HQ community on Discord.")
        return
    }
    SupportHint("Describe what you tried, what you expected and what happened. Keep private details out of posts. Links open in another app without your report.")
    val context = LocalContext.current
    var failed by remember { mutableStateOf<SupportLink?>(null) }
    SupportGroup {
        SupportLink.entries.forEachIndexed { index, link ->
            if (index > 0) SupportDivider()
            SupportRow(link.title, link.url.removePrefix("https://"), external = true) {
                failed = try {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(link.url))
                        .addCategory(Intent.CATEGORY_BROWSABLE))
                    null
                } catch (_: RuntimeException) {
                    link
                }
            }
            if (failed == link) {
                SupportNotice("Couldn’t open the link. Try the address above in your browser.",
                    error = true, modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp))
            }
        }
    }
}

@Composable
private fun PrivacyDetails(onRoute: (String) -> Unit) {
    SupportHeading("Support reports")
    SupportHint("Only the details you select go in your report. Recent events can include anonymous error categories, timing ranges and markers. Chats, files and account names stay out. Leaving the review clears your selections and steps.")
    SupportHint("Copy uses the Android clipboard. Save writes a file where you choose. Other apps may see copies. Neither action sends the report to HQ support.")
    SupportHeading("When you use a gateway")
    SupportHint("Messages and attachments you send go to your chosen gateway. Its tools and model providers may also process them.")
    SupportGroup {
        SupportRow("Device Access", "Review access in HQ. Android also controls app permissions in system settings.") {
            onRoute("device-access")
        }
        SupportDivider()
        SupportRow("Notifications", "Check what someone can see on your lock screen. Review Android notification settings too.") {
            onRoute("notifications")
        }
        SupportDivider()
        SupportRow("Voice", "Check how speech is processed before recording. This help page never turns on your microphone.") {
            onRoute("voice")
        }
        SupportDivider()
        SupportRow("Sync", "Check which settings you share with other devices.") { onRoute("sync") }
    }
}

@Composable
internal fun SupportGroup(content: @Composable ColumnScope.() -> Unit) {
    Surface(Modifier.fillMaxWidth(), shape = MaterialTheme.shapes.large,
        color = MaterialTheme.colorScheme.surfaceContainerLow, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(content = content)
    }
}

@Composable
internal fun SupportDivider() {
    HorizontalDivider(Modifier.padding(horizontal = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun SupportHeading(title: String) {
    Text(title, Modifier.padding(top = 6.dp).semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun SupportHint(text: String) {
    Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun SupportNotice(text: String, error: Boolean, modifier: Modifier = Modifier) {
    Text(text, modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun SupportRow(
    title: String,
    detail: String? = null,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    external: Boolean = false,
    action: () -> Unit,
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 52.dp)
            .clickable(role = Role.Button, onClickLabel = if (external) "Open in another app" else null, onClick = action)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = MaterialTheme.typography.bodyLarge)
            if (detail != null) SupportHint(detail)
        }
        Icon(if (external) Icons.AutoMirrored.Outlined.OpenInNew else Icons.AutoMirrored.Outlined.ArrowForwardIos,
            null, Modifier.size(if (external) 20.dp else 16.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
