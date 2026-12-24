package com.hqbot.android

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

@Composable internal fun ReactionChoices(m: HqModel, ref: ThreadRef, row: Bubble, close: () -> Unit) {
    if (!m.reactionDelivery.canOffer(row)) return
    val mine = m.reactionDelivery.visible(ref, row).firstOrNull(Reaction::mine)?.emoji
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp)) {
        quickReactions.entries.forEachIndexed { index, (emoji, name) ->
            IconToggleButton(checked = emoji == mine, onCheckedChange = {
                m.reactionDelivery.tap(row, emoji)
                close()
            }, modifier = Modifier.size(50.dp).testTag("reaction.send.$index").semantics {
                contentDescription = if (emoji == mine) "Remove $name" else name
            }, colors = IconButtonDefaults.filledTonalIconToggleButtonColors(
                containerColor = androidx.compose.ui.graphics.Color.Transparent,
                checkedContainerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                Text(emoji, fontSize = 23.sp)
            }
        }
    }
    if (mine != null && mine !in quickReactions)
        LinkRow("Remove my reaction", onClick = { m.reactionDelivery.tap(row, null); close() })
}

@Composable internal fun ReactionBadges(m: HqModel, ref: ThreadRef, row: Bubble) {
    val badges = m.reactionDelivery.visible(ref, row).badges()
    if (badges.isEmpty()) return
    Row(Modifier.horizontalScroll(rememberScrollState()).padding(vertical = 3.dp)
        .testTag("reaction.badges." + row.key), horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        for (badge in badges) {
            Surface(shape = CircleShape, color = if (badge.mine) MaterialTheme.colorScheme.secondaryContainer else well,
                modifier = Modifier.clearAndSetSemantics { contentDescription = badge.description }) {
                Text(badge.emoji + if (badge.count > 1) " " + badge.count else "",
                    Modifier.padding(horizontal = 9.dp, vertical = 4.dp), style = MaterialTheme.typography.labelLarge)
            }
        }
    }
}
