package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.rounded.Call
import androidx.compose.material.icons.rounded.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable
internal fun ChatHeading(
    m: HqModel, ref: ThreadRef, bot: Bot, title: String, model: String, active: Boolean,
    tablet: Boolean, canCall: Boolean, onCall: () -> Unit, actions: @Composable () -> Unit,
) {
    val strong = m.prefs.optBoolean("contrast")
    val primary = ref.hidden && ref.planChat == null || ref.sid.isNotBlank() && ref.sid == bot.primaryChat
    val name = if (primary) bot.name else title
    val labels = (m.api as? HermesGateway)?.menuLabels
    val provider = m.chat?.takeIf { it.thread.key == ref.key }?.model
        ?.takeIf { it.model == model && it.provider.isNotBlank() }?.provider ?: bot.provider
    val caption = remember(model, provider, labels) {
        model.takeIf { it.isNotBlank() }?.let { modelTitle(it, provider, labels) }
    }
    val detail = listOfNotNull(ref.planChat?.display, bot.name.takeUnless { primary },
        ref.project.takeIf { !primary && it.isNotEmpty() && ref.planChat == null }, caption)
        .joinToString(" · ").ifBlank { m.account?.name.orEmpty() }
    val hidden = hiddenBots(m.bots, m.prefs)
    val unread = (m.ordinaryThreads + m.taskLinks.rows).count {
        it.key != ref.key && it.unread && !it.archived && it.profile !in hidden && it.key !in m.deletingKeys
    }
    BoxWithConstraints(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 7.dp)) {
        val scale = LocalDensity.current.fontScale
        val trailing = (48 + (if (canCall) 48 else 0) + (if (tablet) 48 else 0)).dp
        val room = maxWidth - trailing * 2 - 16.dp
        val count = unread > 0 && maxWidth > 330.dp && scale < 1.5f
        val leading = if (count) 74.dp else 48.dp
        val titleWidth = maxOf(room, maxWidth - trailing - leading - 16.dp).coerceAtLeast(48.dp)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.width(leading)) {
                Row(Modifier.controlPlate(strong).clickable(role = Role.Button) { m.back() }
                    .semantics {
                        contentDescription = "Back"
                        if (unread > 0) stateDescription = if (unread == 1) "1 unread chat" else "$unread unread chats"
                    }.heightIn(min = 48.dp).widthIn(min = 48.dp)
                    .padding(start = if (count) 5.dp else 0.dp, end = if (count) 11.dp else 0.dp),
                    horizontalArrangement = Arrangement.Center, verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, null, Modifier.size(30.dp))
                    if (count) Text(if (unread > 99) "99+" else unread.toString(), fontSize = 16.sp, maxLines = 1)
                }
            }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                // Offset only when the narrower leading group leaves room to keep the title centered.
                val center = room >= (142 * scale).dp && trailing >= leading
                val cap = if (center) room else titleWidth
                Row(Modifier.offset(x = if (center) (trailing - leading) / 2 else 0.dp)
                    .widthIn(max = minOf(cap, 440.dp)).controlPlate(strong).testTag("chat.title")
                    .clickable(role = Role.Button, onClickLabel = "Open Bot Info") { m.navigate("bot-info") }
                    .semantics { contentDescription = "Bot Info" }
                    .heightIn(min = 48.dp).padding(horizontal = if (cap >= 138.dp) 12.dp else 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    if (cap >= 120.dp && scale < 1.75f) {
                        ActivityFace(bot, active, 32.dp)
                        Spacer(Modifier.width(7.dp))
                    }
                    Column(Modifier.weight(1f, fill = false).widthIn(min = if (cap >= 164.dp) 96.dp else 0.dp)) {
                        Text(name, fontWeight = FontWeight.SemiBold, fontSize = 15.sp, lineHeight = 18.sp,
                            letterSpacing = (-.12).sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        if (detail.isNotEmpty()) Text(detail, color = muted, fontSize = 12.sp, lineHeight = 16.sp,
                            letterSpacing = 0.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
            Row(Modifier.controlPlate(strong), verticalAlignment = Alignment.CenterVertically) {
                if (canCall) ActionIcon("Voice call", Icons.Rounded.Call, onCall)
                if (tablet) ActionIcon("Inspector", Icons.Rounded.Info) { m.navigate("inspector") }
                actions()
            }
        }
    }
}
