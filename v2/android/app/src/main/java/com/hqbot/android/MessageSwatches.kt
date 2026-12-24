@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** The preview and the transcript use the same contrast-adjusted colors. */
@Composable internal fun MessageSwatches(m: HqModel, bot: Bot? = null) {
    val app = bot == null
    val prefs = m.prefs
    val active = bot ?: m.bot
    val tone = active?.let(m::styled)?.portrait()?.tone ?: "lilac"
    val account = m.account?.key ?: return
    val palette = LocalSkin.current
    val high = prefs.optBoolean("contrast")
    val face = if (app) "botFace" else "face"
    val global = prefs.text("bubble").let { if (it == "violet") "#6751D9" else it }
    val selected = if (app) messageChoice(global, true).orEmpty()
        else messageChoice(prefs.child(BOT_MESSAGE_COLORS).opt(bot!!.key), false).orEmpty()
    fun title(value: String) = when {
        value.isBlank() -> if (app) "Theme default" else "Chat Bubbles"
        value == face -> if (app) "Bot’s Face" else "Face"
        value.startsWith('#') -> value.uppercase()
        else -> value.replaceFirstChar(Char::uppercase)
    }
    fun choose(value: String) {
        if (m.account?.key != account || m.switching || bot != null && m.bot?.key != bot.key) return
        val color = messageChoice(value, app)
        if (bot == null) m.set("bubble", color) else m.setScoped(BOT_MESSAGE_COLORS, bot.key, color)
    }
    var custom by remember(account, bot?.key) { mutableStateOf(false) }
    val swatches = listOf("", face) + messageColors.keys + listOfNotNull(selected.takeIf { it.startsWith('#') })
    Column(Modifier.fillMaxWidth().testTag(if (app) "appearance.bubble" else "bot.colors").padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Color", Modifier.weight(1f), fontSize = 17.sp)
            Text(title(selected), color = muted, fontSize = 16.sp)
        }
        FlowRow(Modifier.fillMaxWidth().selectableGroup(), horizontalArrangement = Arrangement.SpaceEvenly) {
            for (option in swatches) {
                val shown = if (option.isEmpty() && !app) global else option
                val paint = bubblePaint(shown, tone, palette, high)
                val ground = (paint?.fill ?: palette.outgoing).paintColor
                val content = (paint?.text ?: palette.outgoingText).paintColor
                val picked = selected == option
                Box(Modifier.size(48.dp).clip(CircleShape)
                    .selectable(picked, role = Role.RadioButton) { choose(option) }
                    .semantics { contentDescription = title(option) }.padding(3.dp)
                    .then(if (picked) Modifier.border(2.dp, ink, CircleShape) else Modifier)
                    .padding(4.dp).background(ground, CircleShape), contentAlignment = Alignment.Center) {
                    val mark = when {
                        picked -> Icons.Rounded.Check
                        option.isEmpty() -> Icons.Rounded.Forum
                        option == face -> Icons.Rounded.Face
                        else -> null
                    }
                    if (mark != null) Icon(mark, null, tint = content, modifier = Modifier.size(18.dp))
                }
            }
            IconButton({ custom = true }) { Icon(Icons.Rounded.ColorLens, "Custom message color", tint = accent) }
        }
        if (app) Text("Choose the color of your messages. Each Bot can have its own color in Bot Info.",
            color = muted, style = MaterialTheme.typography.bodyMedium)
    }
    if (custom) CustomBackdropColor(selected.takeIf { it.startsWith('#') }?.removePrefix("#").orEmpty(),
        { custom = false }) { choose("#" + it) }
}
