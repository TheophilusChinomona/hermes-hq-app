package com.hqbot.android

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable internal fun SendingSettings(m: HqModel) {
    val claw = m.engine == Engine.OPENCLAW
    val modes = ReplyMode.choices(claw)
    val mode = m.prefs.replyMode(claw)
    SettingAnchor(m, "chat", BUSY_SETTING) {
        Column(Modifier.fillMaxWidth()) {
            Section("Send While Replying")
            Segments(modes.map { it.title }, modes.indexOf(mode)) {
                m.set(BUSY_SETTING, modes[it].wire)
            }
            Text(mode.help + if (!claw) " Older gateways may only support queuing." else "",
                Modifier.padding(start = 20.dp, end = 20.dp, bottom = 12.dp),
                style = MaterialTheme.typography.bodyMedium, color = muted)
        }
    }
    SettingAnchor(m, "chat", COMPOSER_LAYOUT) {
        Column {
            Section("Composer layout")
            val styles = listOf("compact", "classic")
            Segments(listOf("Compact", "Classic"), styles.indexOf(m.prefs.text(COMPOSER_LAYOUT)).coerceAtLeast(0)) {
                m.set(COMPOSER_LAYOUT, styles[it])
            }
            Text("Classic keeps Commands, model and link controls above the message field.",
                Modifier.padding(start = 20.dp, end = 20.dp, bottom = 12.dp),
                style = MaterialTheme.typography.bodyMedium, color = muted)
        }
    }
}

@Composable internal fun ComposerTools(
    m: HqModel, draft: Draft, locked: Boolean, running: Boolean, canModels: Boolean,
    modelName: String, choose: (String) -> Unit
) {
    val classic = m.prefs.text(COMPOSER_LAYOUT) == "classic"
    val claw = m.engine == Engine.OPENCLAW
    val typed = draft.isConversationText()
    val active = m.chat
    val offer = !locked && typed && (running || draft.mode != null)
    if (!classic && !offer) return
    var menu by remember(draft.input) { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).testTag("composer.tools"),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (offer) {
            val available = m.engine == Engine.DEMO || claw || active?.modelSession == true && (m.api as? HermesGateway)?.authority == true
            val allowed = !running || active?.canCorrect(draft) == true
            if (!allowed || !available) {
                Text("Queue after reply", style = MaterialTheme.typography.labelMedium, color = muted,
                    modifier = Modifier.padding(8.dp))
            } else {
                TextButton({ menu = true }, Modifier.testTag("composer.mode")) {
                    Text(m.prefs.replyMode(claw, draft).title)
                    Icon(Icons.Rounded.ArrowDropDown, null)
                }
            }
        }
        if (classic) {
            IconButton({ choose("commands") }, enabled = !locked) { Icon(Icons.Rounded.Terminal, "Commands") }
            if (canModels) OutlinedButton({ choose("model") }, enabled = !locked,
                modifier = Modifier.widthIn(max = 210.dp), contentPadding = PaddingValues(horizontal = 14.dp)) {
                Text(modelName.ifBlank { "Model & thinking" }, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton({ choose("attach-link") }, enabled = !locked) { Icon(Icons.Rounded.Link, "Add link") }
        }
    }
    if (menu && !locked && typed) SendModeReview(m, draft) { menu = false }
}

@Composable internal fun SendModeReview(m: HqModel, draft: Draft, close: () -> Unit) {
    val claw = m.engine == Engine.OPENCLAW
    val owner = m.selected?.key
    fun choose(value: ReplyMode?) {
        if (owner != null && !m.switching && m.nav.page == "conversation" && owner == m.selected?.key &&
            !draft.uncertain && draft == m.draft() && m.sending[owner] != true) m.edit(draft.copy(mode = value))
        close()
    }
    AlertDialog(onDismissRequest = close, title = { Text("Send this message") }, text = {
        Column {
            Text("Only for this draft. Choose a default under Chat settings.", color = muted)
            for (mode in ReplyMode.choices(claw)) {
                val selected = mode == m.prefs.replyMode(claw, draft)
                Row(Modifier.fillMaxWidth().testTag("send-mode." + mode.wire)
                    .selectable(selected, role = Role.RadioButton) { choose(mode) }.padding(vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected, onClick = null)
                    Column(Modifier.padding(start = 10.dp)) {
                        Text(mode.title, style = MaterialTheme.typography.titleMedium)
                        Text(mode.help, style = MaterialTheme.typography.bodySmall, color = muted)
                    }
                }
            }
            if (draft.mode != null) TextButton({ choose(null) }) {
                Text("Use default · " + m.prefs.replyMode(claw).title)
            }
        }
    }, confirmButton = { TextButton(close) { Text("Cancel") } })
}
