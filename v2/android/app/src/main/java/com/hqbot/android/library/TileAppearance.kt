package com.hqbot.android.library

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.TrendingUp
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.*

@Composable
internal fun tileInk(tone: String): Color {
    val original = faces[tone] ?: accent
    val candidate = if (darkMode) original.lift(.42f) else original
    return candidate.skinRgb.readableOn(MaterialTheme.colorScheme.surfaceContainerLow.skinRgb, 3.2).paintColor
}

@Composable
internal fun cardInk(card: TileCard) = tileInk(tileColors[card.kind] ?: defaultTileColor)

@Composable
internal fun Modifier.tileWash(card: TileCard?): Modifier {
    if (card == null) return this
    val color = cardInk(card)
    return background(Brush.linearGradient(listOf(color.copy(alpha = .08f), color.copy(alpha = 0f))))
}

internal fun IdeaIcon.image() = when (this) {
    IdeaIcon.ChartColumn -> Icons.Outlined.BarChart
    IdeaIcon.Calendar -> Icons.Outlined.CalendarMonth
    IdeaIcon.Mail -> Icons.Outlined.MarkEmailUnread
    IdeaIcon.CloudSun -> Icons.Outlined.WbCloudy
    IdeaIcon.ListChecks -> Icons.Outlined.Checklist
    IdeaIcon.CalendarCheck -> Icons.Outlined.MoreTime
    IdeaIcon.Target -> Icons.Outlined.TrackChanges
    IdeaIcon.CircleDollarSign -> Icons.Outlined.Paid
    IdeaIcon.TrendingUp -> Icons.AutoMirrored.Outlined.TrendingUp
    IdeaIcon.MessageSquare -> Icons.Outlined.Forum
    IdeaIcon.GitPullRequest -> Icons.Outlined.Merge
    IdeaIcon.Server -> Icons.Outlined.Dns
    IdeaIcon.Plane -> Icons.Outlined.Flight
    IdeaIcon.Users -> Icons.Outlined.People
    IdeaIcon.Activity -> Icons.Outlined.MonitorHeart
    IdeaIcon.Newspaper -> Icons.Outlined.Newspaper
    IdeaIcon.Hourglass -> Icons.Outlined.HourglassEmpty
    IdeaIcon.Quote -> Icons.Outlined.FormatQuote
}

@Composable
internal fun TileMakers(host: LibraryHost, owners: List<String>, selected: String, choose: (String) -> Unit) {
    val portraits = LocalBotPortraits.current
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (owner in owners) {
            val name = host.botName(owner)
            val picked = owner == selected
            val background = if (picked) MaterialTheme.colorScheme.primaryContainer else Color.Transparent
            Surface(Modifier.widthIn(78.dp, 112.dp).testTag("tile.new.bot.$owner"),
                color = background, shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.selectable(picked, role = Role.RadioButton) { choose(owner) }
                    .padding(horizontal = 10.dp, vertical = 8.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Face(portraits[owner] ?: Bot(owner, name), 42.dp)
                    Spacer(Modifier.height(4.dp))
                    Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        fontWeight = if (picked) FontWeight.SemiBold else FontWeight.Normal,
                        textAlign = TextAlign.Center, style = MaterialTheme.typography.labelLarge,
                        color = if (picked) MaterialTheme.colorScheme.onPrimaryContainer else muted)
                }
            }
        }
    }
}
