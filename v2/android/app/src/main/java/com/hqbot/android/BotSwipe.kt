package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.*
import kotlin.math.roundToInt

/** Full swipes only open the private conversation list. Mute and More require a separate tap. */
internal fun rosterSwipeEnd(distance: Float, width: Float, tray: Float, open: Boolean = false): Int = when {
    // Once the buttons are open, count only a new drag towards Chats. On a narrow
    // screen the tray itself may be wider than the full-swipe threshold.
    open && distance >= tray * .28f -> 2
    open && distance <= -tray * .28f -> 0
    open -> 1
    distance >= maxOf(width * .58f, minOf(tray * .94f, width * .70f)) -> 2
    distance >= tray * .24f -> 1
    else -> 0
}

@Composable
internal fun BotSwipe(
    bot: Bot, open: Boolean, muted: Boolean, reveal: (Boolean) -> Unit,
    chats: () -> Unit, mute: () -> Unit, more: () -> Unit, content: @Composable () -> Unit,
) {
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val density = LocalDensity.current
    val largeText = density.fontScale > 1.25f
    val tray = if (largeText) 234.dp else 210.dp
    val width = with(density) { tray.toPx() }
    val label = if (muted) "Unmute" else "Mute"
    var drag by remember(bot.key) { mutableFloatStateOf(0f) }
    val end by rememberUpdatedState(chats)
    val toggle by rememberUpdatedState(reveal)
    val distance = (if (open) width else 0f) + drag
    val offset = distance.coerceIn(0f, width).roundToInt()
    BackHandler(open) { reveal(false) }
    Box(Modifier.fillMaxWidth().testTag("bot-row-" + bot.key).clipToBounds().semantics {
        customActions = listOf(
            CustomAccessibilityAction("Chats") { chats(); true },
            CustomAccessibilityAction(label) { mute(); true },
            CustomAccessibilityAction("More") { more(); true })
    }.pointerInput(bot.key, open, rtl, width) {
        detectHorizontalDragGestures(onDragStart = { drag = 0f }, onDragCancel = { drag = 0f }, onDragEnd = {
            val result = rosterSwipeEnd(drag, size.width.toFloat(), width, open)
            drag = 0f
            when (result) {
                2 -> { toggle(false); end() }
                1 -> toggle(true)
                else -> toggle(false)
            }
        }) { change, dx ->
            change.consume()
            drag += if (rtl) dx else -dx
        }
    }) {
        Box(Modifier.offset { IntOffset(-offset, 0) }) {
            content()
            if (open) Box(Modifier.matchParentSize().clickable(onClickLabel = "Close actions") { reveal(false) })
        }
        if (offset > 0) Box(Modifier.matchParentSize()) {
            Row(Modifier.align(Alignment.CenterEnd).width(tray).fillMaxHeight()
                .offset { IntOffset(width.roundToInt() - offset, 0) }) {
                @Composable fun action(title: String, icon: ImageVector, fill: Color, act: () -> Unit) {
                    Column(Modifier.weight(1f).fillMaxHeight()
                        .testTag("swipe." + bot.key + "." + title).clickable(role = Role.Button) {
                            reveal(false); act()
                        }, horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Center) {
                        Box(Modifier.size(if (largeText) 32.dp else 44.dp)
                            .background(fill, androidx.compose.foundation.shape.CircleShape), contentAlignment = Alignment.Center) {
                            Icon(icon, null, Modifier.size(if (largeText) 18.dp else 21.dp), tint = Color.White)
                        }
                        Text(title, color = MaterialTheme.colorScheme.onSurface, fontSize = 11.sp, lineHeight = 14.sp, maxLines = 1)
                    }
                }
                action("More", Icons.Rounded.MoreHoriz, Color(0xFF77777D), more)
                action(label, if (muted) Icons.Rounded.Notifications else Icons.Rounded.NotificationsOff,
                    Color(0xFF6059D7), mute)
                action("Chats", Icons.Rounded.Forum, Color(0xFF0577DF), chats)
            }
        }
    }
}
