package com.hqbot.android.viewer

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

@Composable internal fun ViewerKeyboard(session: ViewerSession, stamp: InputTarget) = key(session, stamp) {
    var visible by remember { mutableStateOf(false) }
    OutlinedButton({ visible = !visible }, Modifier.heightIn(min = 48.dp).testTag("viewer.keyboard")) {
        Text(if (visible) "Close keyboard" else "Keyboard")
    }
    if (visible) {
        // Everything below is deliberately ephemeral. Giving back control, losing focus,
        // closing the keyboard or changing the display target drops text and modifiers.
        var selected by remember { mutableStateOf(setOf<HoldKey>()) }
        var text by remember { mutableStateOf("") }
        var message by remember { mutableStateOf("") }
        val focus = LocalFocusManager.current
        fun press(keys: DisplayKeys?) {
            if (keys == null) return
            val accepted = session.keyboard(keys, stamp)
            selected = emptySet()
            message = when {
                !accepted -> "Control changed. Check the computer before trying again."
                session.target.demo -> "Sample input · " + keys.description
                else -> "Sent to this display · " + keys.description
            }
        }

        Caption("Modifiers apply to the next key only. Meta is Command on a Mac.")
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (hold in HoldKey.entries) FilterChip(
                selected = hold in selected,
                onClick = {
                    selected = if (hold in selected) selected - hold else selected + hold
                    message = ""
                },
                label = { Text(hold.title) },
                modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.hold." + hold.name)
            )
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (name in screenKeys.keys) OutlinedButton(
                onClick = { press(DisplayKeys.named(name, selected)) },
                modifier = Modifier.heightIn(min = 48.dp).testTag("viewer.key." + name)
            ) { Text(name) }
        }
        val keys = remember(text, selected) { DisplayKeys.typed(text, selected) }
        OutlinedTextField(text, { text = it.take(513); message = "" },
            modifier = Modifier.fillMaxWidth().testTag("viewer.type"),
            label = { Text(if (selected.isEmpty()) "Text for this computer" else "One character") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, imeAction = ImeAction.Done),
            supportingText = {
                Text(when {
                    selected.isNotEmpty() && keys == null && text.isNotEmpty() -> "Select one character for this shortcut."
                    text.isNotEmpty() && keys == null -> "Enter one line of up to 256 characters."
                    else -> "Review the focused field on the computer. Keep passwords out of this box."
                })
            }, isError = text.isNotEmpty() && keys == null
        )
        Button({
            focus.clearFocus()
            press(keys)
            text = ""
        }, Modifier.heightIn(min = 48.dp).testTag("viewer.type.send"), enabled = keys != null) {
            Text(if (selected.isEmpty()) "Type on computer" else "Send key combination")
        }
        if (message.isNotBlank()) Caption(message,
            Modifier.testTag("viewer.key.result").semantics { liveRegion = LiveRegionMode.Polite })
    }
}
