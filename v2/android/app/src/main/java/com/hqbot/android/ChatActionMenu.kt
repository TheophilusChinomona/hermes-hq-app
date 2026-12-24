package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.MoreHoriz
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Native popup, with the same three shortcuts as the phone's chat menu.
 * At large font sizes give each shortcut the full width of a normal row. */
@Composable
internal fun ChatActionMenu(
    m: HqModel, ref: ThreadRef, share: () -> Unit, find: () -> Unit, info: () -> Unit,
    items: @Composable (close: () -> Unit) -> Unit,
) {
    val owner = m.account?.key
    var open by remember(owner, ref.key) { mutableStateOf(false) }
    val width = (LocalConfiguration.current.screenWidthDp - 32).coerceIn(200, 288)
    val stacked = LocalDensity.current.fontScale > 1.3f || width < 250
    Box {
        ActionIcon("Chat Actions", Icons.Rounded.MoreHoriz) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }, shape = RoundedCornerShape(22.dp),
            modifier = Modifier.width(width.dp).testTag("chat.actions")) {
            val close: () -> Unit = { open = false }
            if (stacked) {
                ChatChoice("Share", "share", close, share)
                ChatChoice("Find", "search", close, find)
                ChatChoice("Session Info", "about", close, info)
            } else {
                Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(horizontal = 6.dp)) {
                    ChatShortcut("Share", "share", close, share)
                    ChatShortcut("Find", "search", close, find)
                    ChatShortcut("Session Info", "about", close, info)
                }
            }
            ChatMenuDivider()
            items(close)
        }
    }
}

@Composable
private fun RowScope.ChatShortcut(title: String, art: String, close: () -> Unit, action: () -> Unit) {
    Column(Modifier.weight(1f).fillMaxHeight().heightIn(min = 58.dp)
        .clickable(role = Role.Button) { close(); action() }
        .padding(horizontal = 2.dp, vertical = 6.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center) {
        HqIcon(art, 22.dp)
        Spacer(Modifier.height(4.dp))
        Text(title, fontSize = 13.sp, lineHeight = 16.sp, textAlign = TextAlign.Center,
            fontWeight = FontWeight.Medium, letterSpacing = 0.sp)
    }
}

@Composable
internal fun ChatMenuDivider() {
    HorizontalDivider(Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = .6f))
}

@Composable
internal fun ChatChoice(title: String, art: String, close: () -> Unit, action: () -> Unit) {
    DropdownMenuItem(text = { Text(title, fontSize = 16.sp, letterSpacing = 0.sp) },
        leadingIcon = { HqIcon(art, 21.dp) }, onClick = { close(); action() })
}

internal fun HqModel.canPinChat(ref: ThreadRef) =
    !ref.fresh && ref.planChat == null && (engine != Engine.OPENCLAW || !ref.archived && !isMain(ref)) &&
        (!readOnly || engine == Engine.DEMO || ref.hidden || ref.archived || ref.protected)
