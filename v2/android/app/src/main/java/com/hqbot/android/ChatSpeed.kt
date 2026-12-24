package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

internal fun HqModel.mayChangeModel(api: HqApi, owner: ChatModelOwner): Boolean {
    val key = selected?.key ?: return false
    return currentGateway(api) && this.api === api && nav.page == "conversation" && inForeground &&
        !credentialsForm && !switching && !readOnly && loading[key] != true && sending[key] != true &&
        key !in transfers && owner.matches(api, chat)
}

internal data class SpeedOffer(
    val owner: ChatModelOwner, val model: ModelChoice, val before: SpeedReading, val fast: Boolean,
) {
    fun current(m: HqModel, api: HqApi) =
        m.mayChangeModel(api, owner) && m.chat?.model == model &&
            m.prefs.child("modelPresets").child(model.presetKey(owner.profile)).opt("fast") == fast
}

internal suspend fun HqModel.speedOffer(
    api: HermesGateway, key: String, owner: ChatModelOwner, choice: ModelChoice, preferred: Boolean,
): SpeedOffer? {
    val fresh = rereadModel(key) ?: return null
    val updated = owner.copy(revision = fresh.revision)
    if (fresh.revision < owner.revision || owner.canonical && fresh.revision == owner.revision ||
        !mayChangeModel(api, updated) || fresh.model != choice) return null
    val actual = api.chatSpeed(updated) ?: return null
    return SpeedOffer(updated, choice, actual, preferred).takeIf { actual.fast != preferred && it.current(this, api) }
}

@Composable
internal fun RestoreModelSpeed(offer: SpeedOffer, keep: () -> Unit, restore: () -> Unit) {
    val mode = if (offer.fast) "Fast Mode" else "normal speed"
    AlertDialog(onDismissRequest = keep, title = { Text("Restore $mode?") }, text = {
        Text("This chat now uses " + offer.model.model + ". You last used $mode with this model." +
            if (offer.fast) " Faster replies may cost more." else " This chat is still using Fast Mode.")
    }, confirmButton = { TextButton(restore) { Text("Use $mode") } },
        dismissButton = { TextButton(keep) { Text("Keep current speed") } })
}

@Composable
internal fun ChatSpeed(
    m: HqModel, api: HermesGateway, owner: ChatModelOwner, model: ModelChoice,
    saving: Boolean, busy: (Boolean) -> Unit, problem: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    fun current() = m.mayChangeModel(api, owner) && m.chat?.model?.let {
        it.model == model.model && it.provider == model.provider
    } == true
    var now by remember(api, owner, model) { mutableStateOf<SpeedReading?>(null) }
    var review by remember(api, owner, model) { mutableStateOf<SpeedReading?>(null) }
    LaunchedEffect(api, owner, model) {
        if (current()) {
            try { api.chatSpeed(owner)?.let { if (current()) now = it } }
            catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* The optional speed control requires advertised session support. */ }
        }
    }
    val value = now ?: return
    val preference = model.presetKey(owner.profile)
    val last = m.prefs.child("modelPresets").child(preference).opt("fast") as? Boolean
    Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Fast Mode", style = MaterialTheme.typography.labelLarge)
            Text(when {
                last == true && !value.fast -> "Previously enabled for this model. May cost more."
                else -> "This chat only. May cost more."
            }, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Switch(value.fast, onCheckedChange = { review = value }, enabled = !saving && current(),
            modifier = Modifier.semantics { contentDescription = "Fast Mode" })
    }
    review?.let { before ->
        val enable = !before.fast
        Confirm(if (enable) "Turn on Fast Mode?" else "Return to normal speed?",
            if (enable) "Faster responses from " + model.model + " may cost more. This changes only this chat."
            else "Use normal speed for " + model.model + " in this chat.",
            if (enable) "Turn on" else "Use normal speed", { review = null }) {
            if (!current() || saving) return@Confirm
            busy(true)
            scope.launch {
                try {
                    val confirmed = api.changeSpeed(owner, before, enable, ::current)
                    if (current()) {
                        now = confirmed
                        val saved = m.prefs.child("modelPresets").child(preference).copyObject()
                        m.setScoped("modelPresets", preference, saved.put("fast", enable))
                        problem("")
                    }
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) {
                    now = null
                    problem(e.notice())
                } finally { busy(false) }
            }
        }
    }
}
