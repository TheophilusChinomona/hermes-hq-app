package com.hqbot.android

import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

/** The gateway uses the picked list first. With no picks only the main Bot can
 * read the whole team. Explain that transition explicitly when the last pick is removed. */
internal fun checkInTeamNote(profile: String, all: Boolean, picked: List<String>): String = when {
    picked.isNotEmpty() -> "Check-ins include only " + picked.joinToString { "@$it" } + "."
    profile == "default" && all -> "No teammates selected. All other Bots are included."
    else -> "No teammates selected. Only this Bot’s own activity is included."
}

@Composable internal fun CheckInTeammates(
    m: HqModel, api: HqApi, report: CheckReport, edits: Map<String, Any>, locked: Boolean,
    change: (List<String>) -> Unit,
) {
    val picked = ((edits["watch_bots"] ?: report.settings["watch_bots"]) as? List<*>)?.filterIsInstance<String>().orEmpty()
    val all = (edits["watch_all_bots"] ?: report.settings["watch_all_bots"]) == true
    val hidden = hiddenBots(m.bots, m.prefs)
    val bots = m.bots.filter { it.key in api.profiles && it.key != api.profile && it.key !in hidden }
    val handles = (bots.map { it.key } + picked).distinct()
    if (handles.isEmpty()) return
    Section("Teammate Bots")
    Text(checkInTeamNote(api.profile, all, picked), Modifier.padding(horizontal = 20.dp, vertical = 6.dp),
        style = MaterialTheme.typography.bodyMedium)
    if (picked.size >= 12) {
        Text("Choose up to 12 teammates.", Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            color = MaterialTheme.colorScheme.error)
    }
    for (handle in handles) {
        val bot = bots.firstOrNull { it.key == handle }
        val name = bot?.let { m.styled(it).name } ?: "@$handle"
        val detail = if (bot == null) "Previously selected" else "@$handle"
        val included = handle in picked
        if (locked || !included && (picked.size >= 12 || handle.length > 60)) {
            LinkRow(name, detail = detail + if (included) " · Included" else " · Not included")
        } else Toggle(name, included, detail) { add ->
            change(if (add) (picked + handle).distinct() else picked - handle)
        }
    }
}
