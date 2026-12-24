package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

// Local to this device and saved account. Neither choice changes the Bot at its gateway.
internal const val VOICE_ENGINE = "voiceEngine"
internal const val BOT_VOICE_ENGINES = "botVoiceEngines"

internal enum class VoiceEngine(val id: String, val title: String, val detail: String) {
    Standard("chained", "Standard", "Take turns with your Bot using speech input and playback."),
    Gpt("gpt-live", "GPT-Live", "Talk in real time with OpenAI. Review a phrase before adding it to chat."),
    Grok("grok-live", "Grok Live", "Talk in real time with xAI. Review requests before they reach your Bot.");

    companion object {
        fun stored(raw: Any?) = entries.singleOrNull { it.id == raw }

        // The gateway has two modes. Grok Live is an explicit device choice.
        fun gateway(raw: Any?) = when ((raw as? String)?.trim()?.lowercase()?.replace('_', '-')) {
            "gpt-live", "gptlive", "live" -> Gpt
            else -> Standard
        }
    }
}

internal fun JSONObject.voiceChoice(profile: String? = null): VoiceEngine? =
    VoiceEngine.stored(if (profile == null) opt(VOICE_ENGINE) else optJSONObject(BOT_VOICE_ENGINES)?.opt(profile))

internal fun JSONObject.preferredVoice(profile: String) = voiceChoice(profile) ?: voiceChoice()

internal suspend fun HqApi.gatewayVoiceEngine(): VoiceEngine {
    if (demo) return VoiceEngine.Standard
    val owner = profile
    return withTimeoutOrNull(2_500) {
        try {
            val reply = rpc("config.get", obj("profile" to owner, "key" to "voice.voice_chat_mode"))
            if (owner != profile || reply.opt("ok") == false || reply.has("error") && !reply.isNull("error") ||
                listOf("profile", "profile_id").any { !reply.isNull(it) && reply.opt(it) != owner }) null
            else VoiceEngine.gateway(reply.opt("value"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) { null }
    } ?: VoiceEngine.Standard
}

@Composable internal fun VoiceModelPicker(
    m: HqModel, bot: Bot?, onClose: () -> Unit,
) {
    val profile = bot?.key
    val owner = remember { m.account?.key }
    val selected = m.prefs.voiceChoice(profile)
    val valid = owner != null && m.account?.key == owner && !m.switching && m.engine != Engine.OPENCLAW &&
        (profile == null || m.bot?.key == profile)
    if (!valid) {
        LaunchedEffect(Unit) { onClose() }
        return
    }
    val device = m.prefs.voiceChoice()?.title ?: "Use Bot Setting"
    AlertDialog(onDismissRequest = onClose, modifier = Modifier.testTag("voice.engine.picker"),
        title = { Text(if (bot == null) "Voice Model" else "Voice for " + m.styled(bot).name) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text(if (bot == null) "Use this voice model for calls on this device. Each Bot can have its own choice in Bot Info."
                    else "Use this voice model for this Bot’s calls on this device.")
                Spacer(Modifier.height(8.dp))
                Column(Modifier.selectableGroup()) {
                    for (engine in listOf(null) + VoiceEngine.entries) {
                        val title = engine?.title ?: if (bot == null) "Use Bot Setting" else "Device Default"
                        val detail = engine?.detail ?: if (bot == null)
                            "Follow each Bot’s gateway setting. Use Standard if it’s unavailable."
                        else "Currently set to " + device + "."
                        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("voice.engine." + (engine?.id ?: "default"))
                            .selectable(selected == engine, role = Role.RadioButton) {
                                if (m.account?.key == owner && !m.switching && m.engine != Engine.OPENCLAW) {
                                    if (profile == null) m.set(VOICE_ENGINE, engine?.id)
                                    else if (m.bot?.key == profile) m.setScoped(BOT_VOICE_ENGINES, profile, engine?.id)
                                }
                                onClose()
                            }.padding(vertical = 10.dp), verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            RadioButton(selected == engine, onClick = null)
                            Column(Modifier.weight(1f)) {
                                Text(title, style = MaterialTheme.typography.titleMedium)
                                Text(detail, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
                Spacer(Modifier.height(8.dp))
                Text("Live calls need provider access and may incur charges. Choosing a voice model never starts a call.",
                    style = MaterialTheme.typography.bodySmall)
            }
        }, confirmButton = { TextButton(onClick = onClose) { Text("Cancel") } })
}

@Composable internal fun VoiceModelSetting(m: HqModel) {
    var choosing by remember(m.account?.key) { mutableStateOf(false) }
    SettingAnchor(m, "voice", VOICE_ENGINE) {
        LinkRow("Voice Model", "audio", m.prefs.voiceChoice()?.title ?: "Use Bot Setting", { choosing = true })
    }
    if (choosing) VoiceModelPicker(m, null) { choosing = false }
}
