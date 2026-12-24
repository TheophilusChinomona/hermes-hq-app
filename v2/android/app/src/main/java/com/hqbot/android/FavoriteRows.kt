package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.quick.FavoriteEntry
import com.hqbot.android.quick.QuickSession
import com.hqbot.android.quick.QuickTile
import kotlinx.coroutines.launch

internal val LocalFavoriteRows = staticCompositionLocalOf<FavoriteRowHost?> { null }

internal class FavoriteRowHost(val model: HqModel, val api: MobileGateway) {
    var version by mutableIntStateOf(0)
    var review by mutableStateOf<Review?>(null)
    var pinning by mutableStateOf<com.hqbot.android.quick.QuickTile?>(null)
    var applying by mutableStateOf(false)
    class Review(val row: FavoriteEntry, val validate: () -> Boolean, val step: RoutineStep? = null)
    fun active() = model.api === api && model.inForeground && model.online && !model.switching &&
        model.nav.page == "quick-actions" && model.currentGateway(api)
    fun enabled(row: FavoriteEntry) = row.mayChange && !applying && !api.readOnly && active() &&
        row.changeKey !in model.favoriteWrites

    fun open(row: FavoriteEntry) {
        if (!active()) return
        when (row) {
            is FavoriteEntry.Job -> model.visitFavorite(WorkPreset("jobs", row.owner, row.id))
            is FavoriteEntry.Task -> model.visitFavorite(WorkPreset("tasks", id = row.id))
            is FavoriteEntry.Conversation -> {
                val snapshot = model.chats.values.singleOrNull {
                    it.thread.profile == row.owner && it.thread.sid == row.id && !it.thread.archived &&
                        if (row.question) it.questions.isNotEmpty() else it.running
                }
                val visible = shortcutRoster(model.bots, model.prefs).any { it.key == row.owner }
                if (snapshot == null || !visible) model.notice = "This chat changed. Check Sessions."
                else model.open(snapshot.thread)
            }
        }
    }

    suspend fun confirm(pending: Review) {
        if (review !== pending || !enabled(pending.row) || !pending.validate()) return
        val row = pending.row
        review = null
        applying = true
        model.favoriteWrites.add(row.changeKey)
        try {
            val result = applyFavoriteEntry(api, row) { active() && pending.validate() }
            if (!active()) return
            when (result) {
                FavoriteResult.Changed -> {
                    model.favoriteWrites.remove(row.changeKey)
                    model.notice = "The item or its access changed. Review the latest card."
                }
                FavoriteResult.Uncertain -> model.notice = "Couldn’t confirm the change. Check the item before trying again."
                is FavoriteResult.Confirmed -> {
                    pending.step?.report(model, com.hqbot.android.quick.RoutineResult.Requested)
                    model.notice = result.message
                    if (row is FavoriteEntry.Task) model.requestDeadlineRefresh()
                }
            }
            version++
        } finally {
            applying = false
        }
    }
}

@Composable
internal fun FavoriteControls(session: QuickSession, tile: QuickTile, rows: List<FavoriteEntry>, limit: Int) {
    val host = LocalFavoriteRows.current ?: return
    rows.take(limit).forEachIndexed { index, row ->
        val ready = host.enabled(row)
        fun request() {
            if (host.review == null && host.enabled(row) && session.currentCard(tile))
                host.review = FavoriteRowHost.Review(row, validate = { session.currentCard(tile) })
        }
        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            val crossed = row is FavoriteEntry.Task && row.status == "done"
            if (row is FavoriteEntry.Task) {
                Checkbox(crossed, { request() }, enabled = ready, modifier = Modifier.testTag("quick.task.$index")
                    .semantics { contentDescription = (if (crossed) "Reopen " else "Complete ") + row.label })
            }
            Row(Modifier.weight(1f).heightIn(min = 48.dp).testTag("quick.detail.$index")
                .clickable(enabled = !host.applying, onClickLabel = "Open " + row.label) {
                    if (session.current()) host.open(row)
                }, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(row.label, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis,
                        textDecoration = if (crossed) TextDecoration.LineThrough else null)
                    val subtitle = when (row) {
                        is FavoriteEntry.Conversation -> "@" + row.owner
                        is FavoriteEntry.Job -> "@" + row.owner + " · " + row.schedule
                        else -> ""
                    }
                    if (subtitle.isNotBlank()) Text(subtitle, style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
                Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(18.dp))
            }
            if (row is FavoriteEntry.Job && row.runnable) IconButton({ request() }, enabled = ready,
                modifier = Modifier.testTag("quick.job.$index")) {
                Icon(Icons.Rounded.PlayArrow, "Run " + row.label)
            }
        }
    }
}

@Composable
internal fun FavoriteReview(host: FavoriteRowHost) {
    val scope = rememberCoroutineScope()
    val pending = host.review ?: return
    val row = pending.row
    val prompt = when (row) {
        is FavoriteEntry.Job -> "Run job now?"
        is FavoriteEntry.Task -> if (row.status == "done") "Reopen task?" else "Mark task done?"
        else -> return
    }
    val action = when (row) {
        is FavoriteEntry.Job -> "Run now"
        is FavoriteEntry.Task -> if (row.status == "done") "Reopen" else "Mark done"
        else -> return
    }
    val cancel = { host.review = null }
    val valid = host.enabled(row) && pending.validate()
    AlertDialog(onDismissRequest = cancel, title = { Text(prompt) }, text = {
        Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(row.label, style = MaterialTheme.typography.titleMedium)
            if (!valid) Text("This card changed. Close and review it again.", color = MaterialTheme.colorScheme.error)
            else when (row) {
                is FavoriteEntry.Task -> {
                    Text("This updates the shared task list.")
                    if (row.status == "working") Text("Work already underway may continue.")
                    if (row.repeating && row.status != "done") Text("Completing this task can create the next occurrence.")
                }
                is FavoriteEntry.Job -> {
                    Text("Bot · @" + row.owner)
                    Text("Delivery · " + row.delivery)
                    Text("This requests one run using the saved instructions and delivery settings. Charges may apply.")
                }
                else -> Unit
            }
        }
    }, confirmButton = {
        Button({ scope.launch { host.confirm(pending) } }, Modifier.testTag("quick.confirm"), enabled = valid) {
            Text(action)
        }
    }, dismissButton = { TextButton(cancel) { Text("Cancel") } })
}
