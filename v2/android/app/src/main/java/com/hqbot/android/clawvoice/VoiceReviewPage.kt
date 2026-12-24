package com.hqbot.android.clawvoice

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

private val VoiceDraft.actionLabel: String get() = when (area) {
    VoiceArea.Speech -> "Save speech settings"
    VoiceArea.Talk -> "Save Talk defaults"
    VoiceArea.Live -> "Change active voice"
    VoiceArea.Wake -> if (wake.restoreDefaults) "Restore default wake words" else "Replace wake words"
}

private val VoiceDraft.impact: String get() = when (area) {
    VoiceArea.Speech -> "These defaults control spoken replies on this gateway. The selected speech provider may process future replies and charge for usage."
    VoiceArea.Talk -> "These defaults affect Talk on this gateway. They don’t apply a new voice to the current call."
    VoiceArea.Live -> "The active Talk session on this gateway will use the new voice. Saved Talk defaults stay the same."
    VoiceArea.Wake -> if (wake.restoreDefaults)
        "An empty list restores the gateway’s default phrases on all connected devices. Those phrases may still wake listening devices."
    else "This replaces the full list on all connected devices. Devices already listening may respond to the new phrases."
}

@Composable
internal fun VoiceChangeSummary(draft: VoiceDraft) {
    when (draft.area) {
        VoiceArea.Speech, VoiceArea.Talk -> {
            val fields = draft.base.config?.fields.orEmpty()
            for ((field, next) in draft.changes) {
                VoicePanel(field.label) {
                    VoiceFact("Before", displayVoiceValue(field, fields[field]))
                    VoiceFact("After", if (next.isEmpty()) "Remove override · ${field.defaultLabel}" else displayVoiceValue(field, next))
                    if (field == VoiceField.Brain && next == "direct-tools") {
                        VoiceNote("Direct tools allows local tool calls during Talk.", error = true)
                    }
                }
            }
        }
        VoiceArea.Live -> VoicePanel("Active session") {
            VoiceFact("Provider", draft.providerId)
            VoiceFact("Model", draft.model)
            VoiceFact("Before", draft.base.live?.voice)
            VoiceFact("After", draft.text.trim())
        }
        VoiceArea.Wake -> {
            VoicePanel("Current wake words") {
                Text(draft.base.triggers.orEmpty().joinToString("\n").ifEmpty { "Gateway defaults" })
            }
            VoicePanel(if (draft.wake.restoreDefaults) "After reset" else "New wake words") {
                Text(draft.wake.words.joinToString("\n").ifEmpty { "The gateway chooses its default phrases." })
            }
            draft.base.routing?.let { route ->
                if (route.mode != null || route.agent != null) {
                    VoicePanel("Routing stays the same") {
                        VoiceFact("Mode", route.mode)
                        VoiceFact("Default Bot", route.agent)
                    }
                }
            }
        }
    }
}

@Composable
internal fun VoiceReviewPage(
    owner: VoiceOwner,
    review: VoiceReview,
    acknowledged: Boolean,
    acknowledge: (Boolean) -> Unit,
    cancel: () -> Unit,
    confirm: () -> Unit,
) {
    val draft = review.draft
    val defaults = draft.area.action == VoiceWrite.Defaults
    val statement = when (draft.area) {
        VoiceArea.Speech, VoiceArea.Talk -> "Apply these changes to the shared gateway defaults"
        VoiceArea.Live -> "Change the voice of the active Talk session"
        VoiceArea.Wake -> if (draft.wake.restoreDefaults) "Restore defaults on all connected devices"
            else "Replace the wake words on all connected devices"
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).semantics { paneTitle = "Review voice changes" }
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        VoiceHeader("Review changes", owner.scopeLabel(), back = cancel)
        Text(draft.impact, style = MaterialTheme.typography.bodyLarge)
        if (defaults) VoiceNote("The gateway may restart and interrupt active sessions.")
        VoiceChangeSummary(draft)
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("voice.acknowledge")
                .toggleable(value = acknowledged, role = Role.Checkbox, onValueChange = acknowledge)
                .padding(vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(checked = acknowledged, onCheckedChange = null)
            Text(statement, Modifier.weight(1f))
        }
        Button(
            onClick = confirm, enabled = acknowledged,
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("voice.confirm"),
        ) { Text(draft.actionLabel) }
        TextButton(onClick = cancel, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Keep editing") }
    }
}
