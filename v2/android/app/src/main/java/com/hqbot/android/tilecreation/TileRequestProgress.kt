package com.hqbot.android.tilecreation

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ChatBubbleOutline
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.LibDetail
import com.hqbot.android.library.LibLine
import com.hqbot.android.library.LibSurface
import com.hqbot.android.library.LibTitle
import com.hqbot.android.library.dateLabel
import com.hqbot.android.library.joinDetails
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
internal fun TileRequestList(flow: TileFlow) {
    val inbox = flow.inbox
    LibDetail("Reminders on this device. Check a request to find its original chat or review a reply.")
    when {
        inbox == null -> TileStatus("Opening requests…")
        inbox.unavailable -> TileStatus(STORE_ERROR, true)
        inbox.requests.isEmpty() -> TileStatus("No open tile requests on this device.")
    }
    inbox?.requests?.forEach { work ->
        LibSurface {
            LibLine(work.target.operation.label + " · " + botName(work.target.bot),
                joinDetails(dateLabel(work.at), work.id.take(8), when {
                    work.saving.isNotEmpty() -> "Check the save"
                    work.admission == null -> "Check delivery"
                    else -> work.target.size.title
                }), enabled = !flow.busy) { flow.show(TileStep.Request(work)) }
        }
    }
    OutlinedButton(onClick = { flow.error = null; flow.refresh++ }, enabled = !flow.busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Refresh requests") }
}

@Composable
internal fun TileRequestProgress(flow: TileFlow, request: TileStep.Request) {
    val work = request.work
    val target = work.target
    var dismiss by remember(request) { mutableStateOf(false) }
    val bot = botName(target.bot)
    val canCheck = !request.checking && !flow.busy
    fun refresh() {
        flow.error = null
        request.reply = null
        request.selected = emptySet()
        request.query++
    }

    // This effect has no submit, file read, board write, cancellation or approval path. It runs only
    // inside this request while the host is visible. A lost receipt always needs an explicit recheck.
    LaunchedEffect(request, request.query) {
        do {
            request.checking = true
            val result = try {
                withContext(Dispatchers.IO) { flow.engine.check(work) }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (failure: Exception) {
                TileReply.Status((failure as? TileProblem)?.message ?: READ_ERROR)
            } finally {
                request.checking = false
            }
            request.reply = result
            request.selected = if (result is TileReply.Files && result.paths.size == 1)
                setOf(result.paths.single()) else emptySet()
            if (result !is TileReply.Status || !result.waiting || work.admission == null ||
                System.currentTimeMillis() - work.at !in 0L..1_800_000L) break
            delay(12_000L)
        } while (true)
    }
    Text(bot, style = MaterialTheme.typography.titleMedium)
    LibDetail(joinDetails(dateLabel(work.at), target.size.title, "Request " + work.id.take(8)))
    if (work.saving.isNotEmpty()) {
        LibDetail("Checking the board for the reviewed files. This check won’t repeat the save.")
    } else if (work.admission == null) {
        LibDetail("The send confirmation was lost. HQ will only look for the original request.")
    }
    val reply = request.reply
    when (reply) {
        null -> TileStatus("Checking the request…")
        is TileReply.Status -> TileStatus(reply.message)
        TileReply.Saved -> {
            TileStatus("The reviewed files are on the requested page.")
            PrimaryTileButton("Show in Tiles", !flow.busy, "tile.request.saved") { flow.forget(work, true) }
        }
        is TileReply.Files -> {
            LibTitle(if (reply.paths.size == 1) "Ready to review" else "Choose files to review")
            LibSurface {
                reply.paths.forEach { path ->
                    val selected = path in request.selected
                    val single = reply.paths.size == 1
                    val action = if (single) Modifier else Modifier.toggleable(value = selected, role = Role.Checkbox,
                        enabled = !flow.busy, onValueChange = { checked ->
                            request.selected = if (checked) request.selected + path else request.selected - path
                        })
                    Row(Modifier.fillMaxWidth().then(action).heightIn(min = 52.dp).padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        if (!single) Checkbox(checked = selected, onCheckedChange = null, enabled = !flow.busy,
                            modifier = Modifier.padding(end = 12.dp))
                        Text(path, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace)
                    }
                }
            }
            if (reply.paths.size > 1) {
                val all = request.selected.size == reply.paths.size
                TextButton(enabled = !flow.busy, onClick = {
                    request.selected = if (all) emptySet() else reply.paths.toSet()
                }) { Text(if (all) "Clear selection" else "Select all ${reply.paths.size} files") }
            }
            val origin = if (target.operation == TileOperation.New) "" else " HQ will also check the original file."
            LibDetail("Read the selected files through $bot for this review.$origin Preview settings stay unchanged.")
            PrimaryTileButton(if (request.selected.size > 1) "Read and review ${request.selected.size} files" else "Read and review",
                request.selected.isNotEmpty() && canCheck, "tile.request.read") { flow.read(request, reply) }
        }
    }
    val sample = flow.sample
    if (sample != null) {
        val pending = sample.chat(work.session.stored)?.second == null
        if (pending) {
            OutlinedButton(onClick = {
                sample.complete(work.session.stored)
                refresh()
            }, enabled = canCheck, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.sample.finish")) {
                Text("Finish sample reply")
            }
        }
        flow.reopen?.let {
            TextButton(onClick = it, enabled = !flow.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                Text("Simulate reopening HQ")
            }
        }
    }
    LibSurface {
        LibLine(if (request.checking) "Checking…" else if (work.saving.isNotEmpty()) "Check board" else "Check for reply",
            icon = Icons.Outlined.Refresh, enabled = canCheck) { refresh() }
        HorizontalDivider()
        LibLine(if (sample == null) "View chat" else "View sample chat", icon = Icons.Outlined.ChatBubbleOutline,
            enabled = !flow.busy) { flow.openChat(request) }
        if ((flow.inbox?.requests?.size ?: 0) > 1 || flow.inbox?.unavailable == true) {
            HorizontalDivider()
            LibLine("All tile requests", enabled = !flow.busy) {
                flow.refresh++
                flow.show(TileStep.Inbox)
            }
        }
    }
    TextButton(onClick = { dismiss = true }, enabled = !flow.busy, modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
        Text("Dismiss reminder", color = MaterialTheme.colorScheme.error)
    }
    if (dismiss) {
        AlertDialog(onDismissRequest = { dismiss = false },
            title = { Text("Dismiss this reminder?") },
            text = { Text("This removes recovery details from this device. The Bot may still finish. The chat, files and board will stay in place.") },
            confirmButton = {
                TextButton(onClick = { dismiss = false; flow.forget(work, false) }) { Text("Dismiss reminder") }
            },
            dismissButton = { TextButton(onClick = { dismiss = false }) { Text("Keep reminder") } })
    }
}

@Composable
internal fun TileResultContents(flow: TileFlow, step: TileStep.Result) {
    val review = step.review
    val target = review.reply.work.target
    val count = review.files.size
    val change = target.operation == TileOperation.Change
    Text(joinDetails(botName(target.bot), review.pageName, target.size.title), style = MaterialTheme.typography.titleMedium)
    LibDetail(when (target.operation) {
        TileOperation.New -> "Adding shares the file paths, source chat references and placement with your other devices."
        TileOperation.Change -> "The original file has changed. Refresh keeps the existing pin, placement and source chat."
        TileOperation.Duplicate -> "The original is unchanged. Adding the separate copy shares its path, source chat reference and placement with your other devices."
    })
    review.files.forEach { file -> ReviewedTileFile(file) }
    if (!change) {
        LibDetail("Each device chooses whether to show previews. You can remove these pins later without deleting the files.")
        if (count < review.reply.paths.size) LibDetail("Unselected files stay in the chat. Adding this selection closes the request.")
    }
    val action = when {
        flow.busy -> "Checking files…"
        change -> "Refresh original tile"
        count == 1 -> "Add to ${review.pageName}"
        else -> "Add $count tiles to ${review.pageName}"
    }
    PrimaryTileButton(action, !flow.busy, "tile.request.apply") { flow.finish(step) }
    TextButton(onClick = { flow.show(TileStep.Request(review.reply.work)) }, enabled = !flow.busy,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Back to request") }
}
