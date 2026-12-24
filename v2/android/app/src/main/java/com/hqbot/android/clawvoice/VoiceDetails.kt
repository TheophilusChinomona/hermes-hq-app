package com.hqbot.android.clawvoice

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp

@Composable
private fun SpeechFacts(speech: SpeechStatus) {
    VoicePanel("Gateway speech") {
        VoiceFact("Gateway speech", speech.enabled.voiceStatus())
        VoiceFact("Automatic reading", speech.auto?.let { displayVoiceValue(VoiceField.Auto, it) })
        VoiceFact("Effective provider", speech.provider)
        VoiceFact("Fallback providers", speech.fallbacks.listed())
        VoiceFact("Persona", speech.persona)
        if (speech.enabled == null && speech.auto == null && speech.provider == null &&
            speech.fallbacks.isEmpty() && speech.persona == null) VoiceNote("No current speech settings were reported.")
    }
    if (speech.providers.isNotEmpty()) {
        VoicePanel("Providers") {
            for (provider in speech.providers) {
                val label = voiceLine(provider.label, provider.id.takeUnless { it == provider.label })
                VoiceFact(label, voiceLine(
                    "Active".takeIf { provider.id == speech.provider },
                    provider.configured.voiceStatus("Configured", "Setup needed"),
                ).ifBlank { "Setup unknown" })
            }
        }
    }
    if (speech.personas.isNotEmpty()) {
        VoicePanel("Personas") {
            for (persona in speech.personas) {
                val label = voiceLine(persona.label, persona.id.takeUnless { it == persona.label })
                val note = voiceLine("Active".takeIf { persona.id == speech.persona }, persona.provider, persona.description)
                if (note.isBlank()) Text(label) else VoiceFact(label, note)
            }
        }
    }
}

@Composable
private fun TalkFacts(base: VoiceSnapshot, open: (TalkProvider) -> Unit) {
    val settings = base.talk.orEmpty()
    val catalog = base.catalog
    if (settings.isNotEmpty() || !catalog?.modes.isNullOrEmpty()) {
        VoicePanel("Gateway Talk") {
            VoiceFact("Supported modes", catalog?.modes?.listed())
            for ((field, value) in settings) VoiceFact(field.label, value)
        }
    }
    if (catalog != null && catalog.groups.isEmpty()) VoiceNote("No Talk providers were reported.")
    if (base.talk != null && settings.isEmpty() && catalog == null && base.config == null) {
        VoiceNote("The gateway didn’t report any Talk settings.")
    }
    for (group in catalog?.groups.orEmpty()) {
        VoicePanel(group.labelForGroup()) {
            val active = group.providers.singleOrNull { it.id == group.active }
            val ready = group.ready ?: active?.configured
            VoiceFact("Status", ready.voiceStatus("Ready", "Setup needed"))
            VoiceFact("Active provider", group.active)
            if (group.providers.isEmpty()) VoiceNote("No providers were reported.")
            for ((index, provider) in group.providers.withIndex()) {
                if (index > 0) HorizontalDivider()
                VoiceLinkRow(
                    provider.label, voiceLine(
                        provider.id.takeUnless { it == provider.label },
                        "Active".takeIf { group.active == provider.id },
                        provider.configured.voiceStatus("Configured", "Setup needed"), provider.defaultModel,
                    ),
                    Modifier.testTag("voice.provider.${group.kind.key}.$index"),
                ) { open(provider) }
            }
        }
    }
}

private fun TalkGroup.labelForGroup() = when (kind) {
    TalkKind.Realtime -> "Real-time providers"
    TalkKind.Speech -> "Speech providers"
    TalkKind.Transcription -> "Transcription providers"
}

@Composable
internal fun VoiceProviderPage(provider: TalkProvider, back: () -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).semantics { paneTitle = "Provider details" }
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        VoiceHeader(provider.label, provider.id.takeUnless { it == provider.label }, back)
        VoicePanel("Provider") {
            VoiceFact("Setup", provider.configured.voiceStatus("Configured", "Setup needed") ?: "Not reported")
            VoiceFact("Default model", provider.defaultModel)
            VoiceFact("Active voices", provider.activeVoices.listed())
            VoiceFact("Voices", provider.voices.listed())
            VoiceFact("Modes", provider.modes.listed())
            VoiceFact("Transports", provider.transports.listed())
            VoiceFact("Interruptions", provider.interruptions.voiceStatus("Supported", "Unavailable"))
        }
        if (provider.modelIds.isNotEmpty()) {
            VoicePanel("Models") {
                for (model in provider.modelIds) {
                    val label = voiceLine(model, "Default".takeIf { model == provider.defaultModel })
                    val voices = provider.voicesByModel[model]?.listed()
                    if (voices != null) VoiceFact(label, voices) else Text(label)
                }
            }
        }
    }
}

private fun VoiceDraft.restriction(owner: VoiceOwner): String? = when {
    owner.demo -> "Demo settings are read-only."
    owner.readOnly -> "This gateway is read-only."
    !owner.verified -> "The selected profile couldn’t be verified. You can browse these settings."
    area.required !in owner.reads -> "This gateway doesn’t provide the details needed to make changes."
    area.action.method !in owner.grants -> when (area) {
        VoiceArea.Speech, VoiceArea.Talk -> "Changing saved defaults requires gateway admin access."
        VoiceArea.Live -> "Changing the active voice requires Talk access."
        VoiceArea.Wake -> "Changing wake phrases requires write access."
    }
    area.required == VoiceRead.Config && base.config != null && base.config.hash == null ->
        "The gateway didn’t provide a configuration revision. Refresh before editing."
    else -> null
}

@Composable
internal fun VoiceDetail(
    view: VoiceView,
    draft: VoiceDraft,
    session: ReviewedVoice.Session,
    scroll: ScrollState,
    back: () -> Unit,
    refresh: () -> Unit,
    showProvider: (TalkProvider) -> Unit,
    review: () -> Unit,
) {
    val owner = session.owner
    val area = draft.area
    val editable = view.editable(owner)
    val displayed = if (view.stale) VoiceDraft.open(draft.base, area) else draft
    val change: (String) -> Unit = { session.setText(draft, it) }
    Column(
        Modifier.fillMaxSize().verticalScroll(scroll).semantics { paneTitle = area.label }
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        VoiceHeader(area.label, owner.scopeLabel(), back, refresh, enabled = !view.busy)
        VoiceFeedback(view, owner, area)
        if (view.busy) {
            VoiceNote(when (view.work) {
                VoiceWork.Sending, VoiceWork.Verifying -> "Leaving now can interrupt verification. The gateway may already have applied this change."
                else -> "You can go back to stop waiting."
            })
            return@Column
        }
        draft.restriction(owner)?.let { VoiceNote(it) }
        if (view.stale && draft.changed && draft.problem == null) {
            VoiceHeading("Local changes awaiting verification")
            VoiceChangeSummary(draft)
            VoiceHeading("Last gateway reading")
        }
        when (area) {
            VoiceArea.Speech, VoiceArea.Talk -> VoiceDefaults(displayed, editable) { field, next ->
                session.setField(draft, field, next)
            }
            VoiceArea.Live -> LiveVoiceEditor(displayed, editable, change)
            VoiceArea.Wake -> WakeEditor(displayed, editable, change)
        }
        if (editable) {
            val issue = draft.problem
            if (issue != null) VoiceNote(issue, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, error = true)
            Button(
                onClick = review, enabled = draft.changed && issue == null,
                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("voice.review"),
            ) { Text("Review changes") }
        }
        if (view.stale) OutlinedButton(onClick = refresh) { Text("Refresh voice settings") }
        when (area) {
            VoiceArea.Speech -> draft.base.speech?.let { SpeechFacts(it) }
            VoiceArea.Talk -> TalkFacts(draft.base, showProvider)
            else -> Unit
        }
    }
}
