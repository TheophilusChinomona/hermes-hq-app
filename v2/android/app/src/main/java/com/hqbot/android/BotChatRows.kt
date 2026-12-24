@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)
package com.hqbot.android

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.platform.LocalDensity

@Composable internal fun ChatBranch(style: ChatConnector, last: Boolean, modifier: Modifier) {
    val color = muted.copy(alpha = .52f)
    val dot = accent
    Canvas(modifier) {
        val x = size.width * .62f
        val y = size.height / 2
        val end = size.width - 4.dp.toPx()
        val w = 1.5.dp.toPx()
        val curve = minOf(y, end - x, 10.dp.toPx())
        fun line(a: Offset, b: Offset, width: Float = w) = drawLine(color, a, b, width, StrokeCap.Round)
        scale(if (layoutDirection == LayoutDirection.Rtl) -1f else 1f, 1f) {
            if (style in setOf(ChatConnector.NONE, ChatConnector.DIVIDERS)) return@scale
            if (style == ChatConnector.RAIL) line(Offset(x - 5.dp.toPx(), 0f), Offset(x - 5.dp.toPx(), size.height), 3 * w)
            else line(Offset(x, 0f), Offset(x, if (last) y - curve else size.height))
            when (style) {
                ChatConnector.LINE, ChatConnector.DOTS -> {
                    line(Offset(x, y - curve), Offset(x, y))
                    if (style == ChatConnector.DOTS) drawCircle(dot, 3.dp.toPx(), Offset(x, y))
                    else line(Offset(x, y), Offset(end, y))
                }
                else -> {
                    val path = Path().apply {
                        if (style == ChatConnector.SPLINES || style == ChatConnector.QUILL) {
                            moveTo(x, 0f)
                            cubicTo(x, y * .55f, end - curve, y, end, y)
                            if (style == ChatConnector.QUILL) {
                                cubicTo(end - curve, y, x, y, x, 0f)
                                close()
                            }
                        } else {
                            moveTo(x, y - curve)
                            quadraticTo(x, y, x + curve, y)
                            lineTo(end, y)
                        }
                    }
                    if (style == ChatConnector.QUILL) drawPath(path, color)
                    else drawPath(path, color, style = Stroke(w, cap = StrokeCap.Round))
                    if (style == ChatConnector.ARROWS || style == ChatConnector.RAIL) {
                        line(Offset(end - curve / 2, y - curve / 2), Offset(end, y))
                        line(Offset(end - curve / 2, y + curve / 2), Offset(end, y))
                    }
                }
            }
        }
    }
}

internal fun LazyListScope.underBot(
    m: HqModel, bot: Bot, sessions: List<ThreadRef>, shortcuts: Set<String>,
    menu: (ThreadRef) -> Unit, more: (Bot) -> Unit,
    linked: List<ThreadRef> = emptyList(), explicitOnly: Boolean = false,
) {
    val mode = if (explicitOnly) ChatsUnder.OFF else ChatsUnder.forBot(m.prefs, bot.key)
    if (mode == ChatsUnder.OFF && shortcuts.isEmpty() && linked.isEmpty()) return
    val rows = botChatRows(bot.key, sessions, mode, shortcuts, m::isPinned, { m.chats[it.key] },
        { m.projectFor(it)?.keepChats == true }).withTasks(bot.key, linked)
    val style = ChatConnector.selected(m.prefs)
    itemsIndexed(rows.shown, key = { _, row -> "under." + row.key }) { index, row ->
        val state = m.chats[row.key]
        val status = when {
            row.needsAnswer(state) -> "Needs you"
            row.working(state) -> "Working"
            row.unread -> "Unread"
            else -> ""
        }
        ChatLine(style, index == rows.shown.lastIndex && rows.more == 0, Modifier
            .testTag("under." + row.key)
            .combinedClickable(role = Role.Button, onClick = {
                if (row.planChat != null) m.taskLinks.open(row) else m.open(row)
            }, onLongClickLabel = if (row.planChat == null) "Chat options" else null,
                onLongClick = if (row.planChat == null) ({ menu(row) }) else null)
            .semantics { if (status.isNotEmpty()) stateDescription = status }) {
            if (row.planChat == null && m.isPinned(row) && rows.shown.size > 1) HqIcon("pin", 15.dp, modifier = Modifier.padding(end = 6.dp))
            Text(row.title, modifier = Modifier.weight(1f), fontSize = if (LocalRowSpacing.current == RowSpacing.Compact) 15.sp else 16.sp,
                fontWeight = if (row.unread) FontWeight.SemiBold else FontWeight.Normal, letterSpacing = 0.sp,
                maxLines = if (LocalDensity.current.fontScale >= 1.4f) 3 else 1, overflow = TextOverflow.Ellipsis)
            if (status.isBlank() && row.updated > 0) Text(timeLabel(row.updated), Modifier.padding(start = 6.dp),
                color = muted, fontSize = 13.sp, lineHeight = 17.sp)
            if (status.isNotBlank()) Text(status, modifier = Modifier.padding(start = 8.dp), color = accent,
                fontSize = 13.sp, lineHeight = 17.sp)
        }
    }
    if (rows.more > 0) item(key = "more." + bot.key) {
        ChatLine(style, true, Modifier.testTag("more." + bot.key)
            .combinedClickable(role = Role.Button, onClick = { more(bot) }, onClickLabel = "See all chats with " + bot.name)) {
            Text(rows.more.toString() + " more", color = accent, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable private fun ChatLine(style: ChatConnector, last: Boolean, modifier: Modifier, line: @Composable RowScope.() -> Unit) {
    Column(modifier.fillMaxWidth()) {
        if (style == ChatConnector.DIVIDERS) HorizontalDivider(Modifier.padding(start = 62.dp, end = 20.dp))
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).heightIn(min = 48.dp).padding(end = 20.dp),
            verticalAlignment = Alignment.CenterVertically) {
            ChatBranch(style, last, Modifier.width(68.dp).fillMaxHeight())
            line()
        }
    }
}
