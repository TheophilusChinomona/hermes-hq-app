package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import org.json.JSONObject

internal const val REPLY_VARIANT = "replySoundVariant"
internal val cueNames = listOf(
    "Two-Note Comfort",
    "Glass Ping",
    "Soft Marimba",
    "Tri-Tone Message",
    "Airy Whoosh",
    "Discovery Cluster",
    "Systems Online",
    "Retro Terminal",
    "Modem Chirp",
    "Wind Chimes",
    "Singing Bowl",
    "Harp Lift",
    "Sonar Ping",
    "Music Box",
)
internal fun validSound(value: Any?): Int? = (value as? Number)?.toInt()?.takeIf {
    it in 1..cueNames.size && it.toDouble() == value.toDouble()
}
internal fun JSONObject.completionSound() = validSound(opt(REPLY_VARIANT)) ?: 1

internal data class ChatCue(val owner: String, val route: String, val variant: Int, val reply: Boolean, val preview: Boolean,
                            val conversation: String?)

@Composable internal fun SoundOptions(m: HqModel) {
    val selected = m.prefs.completionSound()
    var picker by remember { mutableStateOf(false) }
    LinkRow("Completion sound", "audio", cueNames[selected - 1], { picker = true })
    if (picker) AlertDialog(onDismissRequest = { picker = false }, title = { Text("Completion sound") },
        text = {
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = 450.dp).selectableGroup().testTag("sound.choices")) {
                itemsIndexed(cueNames, key = { _, name -> name }) { index, name ->
                    val number = index + 1
                    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).testTag("sound.choice.$number")
                        .selectable(selected = number == selected, role = Role.RadioButton) {
                            if (number != selected) m.set(REPLY_VARIANT, number)
                            m.playChatSound(reply = true, preview = true)
                        }, verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = number == selected, onClick = null)
                        Text(name, Modifier.padding(start = 12.dp))
                    }
                }
            }
        },
        confirmButton = { TextButton({ picker = false }) { Text("Done") } })
}
