package com.hqbot.android.clawvoice

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

internal fun voiceLine(vararg parts: String?) = parts.filterNotNull().filter { it.isNotBlank() }.joinToString(" · ")
internal fun List<String>.listed(): String? = takeIf { it.isNotEmpty() }?.joinToString(", ")
internal fun Boolean?.voiceStatus(on: String = "On", off: String = "Off") = this?.let { if (it) on else off }

internal fun VoiceOwner.scopeLabel(): String {
    val gateway = when {
        demo -> "Demo gateway"
        voiceId(account) != null && account.length <= 28 && '.' !in account -> "Gateway $account"
        else -> "Current gateway"
    }
    return voiceLine(gateway, voiceId(profile)?.let { "Profile $it" })
}

@Composable
internal fun VoiceHeading(title: String, modifier: Modifier = Modifier) {
    Text(title, modifier.semantics { heading() }, style = MaterialTheme.typography.titleMedium)
}

@Composable
internal fun VoiceNote(text: String, modifier: Modifier = Modifier, error: Boolean = false) {
    Text(
        text, modifier, style = MaterialTheme.typography.bodyMedium,
        color = if (error) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
internal fun VoicePanel(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        VoiceHeading(title, Modifier.padding(horizontal = 12.dp))
        Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
            Column(Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp), content = content)
        }
    }
}

@Composable
internal fun VoiceFact(label: String, text: String?) {
    if (text.isNullOrBlank()) return
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {}) {
        Text(label, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(text, style = MaterialTheme.typography.bodyLarge)
    }
}

@Composable
internal fun VoiceHeader(
    title: String,
    subtitle: String?,
    back: (() -> Unit)? = null,
    refresh: (() -> Unit)? = null,
    enabled: Boolean = true,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (back != null) {
            IconButton(onClick = back, modifier = Modifier.size(48.dp)) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
            }
        }
        Column(Modifier.weight(1f)) {
            VoiceHeading(title)
            if (subtitle != null) VoiceNote(subtitle)
        }
        if (refresh != null) {
            IconButton(onClick = refresh, enabled = enabled, modifier = Modifier.size(48.dp).testTag("voice.refresh")) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh voice settings")
            }
        }
    }
}

@Composable
internal fun VoiceFeedback(view: VoiceView, owner: VoiceOwner, area: VoiceArea? = null) {
    val message = view.work?.message ?: view.notice?.message
    if (message != null) {
        VoiceNote(
            message, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite },
            error = view.work == null && view.notice?.problem == true,
        )
    }
    if (view.busy) return
    val missing = view.snapshot?.failures.orEmpty().filter { area == null || it in area.reads(owner) }
    if (missing.isNotEmpty()) {
        VoiceNote("Couldn’t load ${missing.joinToString { it.label.lowercase() }}. Refresh to check again.", error = true)
    }
    if (view.stale && view.snapshot != null) VoiceNote("Showing the last reading. Refresh to check the current settings.")
}

@Composable
internal fun VoiceLinkRow(
    title: String,
    note: String?,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    isSelected: Boolean = false,
    enabled: Boolean = true,
    open: () -> Unit,
) {
    Surface(
        color = if (isSelected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceContainer,
        shape = RoundedCornerShape(14.dp),
    ) {
        Row(
            modifier.fillMaxWidth().heightIn(min = 56.dp)
                .semantics { if (isSelected) selected = true }
                .clickable(enabled = enabled, role = Role.Button, onClick = open)
                .padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            if (icon != null) Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(title, style = MaterialTheme.typography.titleSmall)
                if (!note.isNullOrBlank()) VoiceNote(note)
            }
            Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

private fun VoiceSnapshot.summary(area: VoiceArea): String {
    val fields = config?.fields.orEmpty()
    val text = when (area) {
        VoiceArea.Speech -> voiceLine(
            speech?.enabled.voiceStatus(), speech?.auto ?: fields[VoiceField.Auto],
            speech?.provider ?: fields[VoiceField.SpeechProvider], speech?.persona ?: fields[VoiceField.Persona],
        )
        VoiceArea.Talk -> voiceLine(
            catalog?.realtime?.ready.voiceStatus("Ready", "Setup needed"),
            catalog?.activeProvider ?: talk?.get(VoiceField.RealtimeProvider) ?: fields[VoiceField.RealtimeProvider],
            talk?.get(VoiceField.Model) ?: fields[VoiceField.Model],
            talk?.get(VoiceField.Speaker) ?: fields[VoiceField.Speaker],
        )
        VoiceArea.Live -> voiceLine(live?.voice, live?.provider)
        VoiceArea.Wake -> voiceLine(when (val count = triggers?.size) {
            null -> null
            0 -> "Gateway defaults"
            1 -> "1 phrase"
            else -> "$count phrases"
        }, routing?.mode, routing?.agent?.let { "Bot $it" })
    }
    return text.ifBlank {
        when (area) {
            VoiceArea.Speech -> if (config != null) "Reading mode, provider and persona" else "No speech status reported"
            VoiceArea.Talk -> "Providers, models and speaker voices"
            VoiceArea.Live -> "No active voice reported"
            VoiceArea.Wake -> "Wake phrases and routing"
        }
    }
}

@Composable
internal fun VoiceDirectory(
    view: VoiceView,
    owner: VoiceOwner,
    scroll: ScrollState,
    returning: VoiceArea?,
    returned: () -> Unit,
    refresh: () -> Unit,
    select: (VoiceArea) -> Unit,
) {
    val base = view.snapshot
    val restore = remember { FocusRequester() }
    val keyboard = LocalInputModeManager.current.inputMode == InputMode.Keyboard
    LaunchedEffect(returning) {
        if (returning != null) {
            if (keyboard && base != null && returning.visible(owner) && !view.busy) restore.requestFocus()
            returned()
        }
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).semantics { paneTitle = "Voice settings" }
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        VoiceHeader("Gateway preferences", owner.scopeLabel(),
            refresh = if (view.draft == null) refresh else null, enabled = !view.busy)
        if (view.draft == null) VoiceFeedback(view, owner)
        if (base != null) {
            for (area in VoiceArea.entries.filter { it.visible(owner) }) {
                val image = when (area) {
                    VoiceArea.Speech -> Icons.Default.Speaker
                    VoiceArea.Talk -> Icons.Default.Forum
                    VoiceArea.Live -> Icons.Default.GraphicEq
                    VoiceArea.Wake -> Icons.Default.Hearing
                }
                VoiceLinkRow(
                    area.label, base.summary(area),
                    Modifier.testTag("voice.${area.name.lowercase()}").then(
                        if (returning == area) Modifier.focusRequester(restore) else Modifier,
                    ),
                    icon = image, isSelected = view.draft?.area == area, enabled = !view.busy,
                ) { select(area) }
            }
            if (!owner.verified || VoiceArea.entries.none { owner.allows(it) }) {
                VoiceNote(when {
                    owner.demo -> "Voice settings are read-only in the demo."
                    owner.readOnly -> "This gateway is read-only."
                    else -> "This connection allows browsing only."
                })
            }
        } else if (!view.busy) {
            OutlinedButton(onClick = refresh) { Text("Refresh voice settings") }
        }
        VoiceNote("Shared by devices using this gateway. This page doesn’t use your microphone or send audio.")
    }
}
