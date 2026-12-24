package com.hqbot.android.tilecreation

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.hqbot.android.library.DashboardSection
import com.hqbot.android.library.LibChoice
import com.hqbot.android.library.LibDetail
import com.hqbot.android.library.LibIcon
import com.hqbot.android.library.LibSurface
import com.hqbot.android.library.LibTitle
import com.hqbot.android.library.byteLabel
import com.hqbot.android.library.joinDetails
import com.hqbot.android.library.tileFormats

private val changeIdeas = linkedMapOf(
    "Bar chart" to "Make it a bar chart",
    "Trend" to "Show the trend over time",
    "Compare" to "Compare with last month",
    "Larger numbers" to "Use bigger numbers and fewer words",
    "More detail" to "Show more detail"
)

@Composable
internal fun PrimaryTileButton(label: String, enabled: Boolean, tag: String, click: () -> Unit) {
    Button(onClick = click, enabled = enabled,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag(tag)) { Text(label) }
}

@Composable
internal fun TileStatus(text: String, isError: Boolean = false) {
    Text(text, Modifier.fillMaxWidth().semantics { liveRegion = LiveRegionMode.Polite }.padding(vertical = 4.dp),
        style = MaterialTheme.typography.bodyMedium,
        color = if (isError) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun PathText(path: String) {
    SelectionContainer {
        Text(path, Modifier.fillMaxWidth(), fontFamily = FontFamily.Monospace,
            style = MaterialTheme.typography.bodySmall)
    }
}

@Composable
internal fun TileCreationDialog(flow: TileFlow, step: TileStep) {
    var discard by remember(step) { mutableStateOf(false) }
    val nested = step is TileStep.Result || step is TileStep.Send || step is TileStep.SampleChat
    val title = when (step) {
        is TileStep.Edit -> step.draft.target.operation.label
        is TileStep.Send -> "Review request"
        is TileStep.Request -> step.work.target.operation.label
        TileStep.Inbox -> "Tile requests"
        is TileStep.Result -> if (step.review.files.size == 1) "Review tile" else "Review tiles"
        is TileStep.SampleChat -> "Sample chat"
    }
    fun back() {
        if (flow.busy) {
            discard = true
            return
        }
        when (step) {
            is TileStep.Edit -> if (step.draft.pin != null && step.draft.text.isNotBlank()) discard = true else flow.show(null)
            is TileStep.Send -> flow.show(if (step.draft.pin == null) null else TileStep.Edit(step.draft))
            is TileStep.Result -> flow.show(TileStep.Request(step.review.reply.work))
            is TileStep.SampleChat -> flow.show(step.request)
            is TileStep.Request, TileStep.Inbox -> flow.show(null)
        }
    }
    Dialog(
        onDismissRequest = ::back,
        properties = DialogProperties(usePlatformDefaultWidth = false, dismissOnClickOutside = false)
    ) {
        Surface(Modifier.fillMaxSize(), color = MaterialTheme.colorScheme.surface) {
            Box(Modifier.fillMaxSize().safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 680.dp).fillMaxSize().padding(horizontal = 16.dp)
                    .onPreviewKeyEvent {
                        if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) {
                            back()
                            true
                        } else false
                    }.semantics { paneTitle = title }) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        LibIcon(if (nested) Icons.AutoMirrored.Outlined.ArrowBack else Icons.Outlined.Close,
                            if (nested) "Go back" else "Close tile request") { back() }
                        Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                    }
                    HorizontalDivider()
                    key(step) {
                        val scroll = rememberScrollState()
                        LaunchedEffect(flow.error) { if (flow.error != null) scroll.scrollTo(0) }
                        Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll).padding(vertical = 14.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            if (flow.sample != null) LibDetail("Offline demo · Fictional data stays here")
                            flow.error?.let { TileStatus(it, true) }
                            if (flow.busy) TileStatus("Checking with HQ…")
                            when (step) {
                                is TileStep.Edit -> TileChangeEditor(flow, step.draft)
                                is TileStep.Send -> PromptContents(flow, step)
                                TileStep.Inbox -> TileRequestList(flow)
                                is TileStep.Request -> TileRequestProgress(flow, step)
                                is TileStep.Result -> TileResultContents(flow, step)
                                is TileStep.SampleChat -> {
                                    LibTitle("Your request")
                                    SelectionContainer { Text(step.pair.first) }
                                    LibTitle("Sample reply")
                                    Text(step.pair.second ?: "The sample Bot is working.")
                                }
                            }
                        }
                    }
                }
            }
        }
        if (discard) {
            val waiting = flow.busy
            AlertDialog(onDismissRequest = { discard = false },
                title = { Text(if (waiting) "Stop waiting?" else "Discard this draft?") },
                text = { Text(if (waiting)
                    "Closing won’t stop a Bot or undo a save. Open Tile requests to check what happened."
                    else "These changes are only on this device.") },
                confirmButton = {
                    TextButton(onClick = {
                        discard = false
                        if (waiting) flow.stopWaiting() else flow.show(null)
                    }) { Text(if (waiting) "Stop waiting" else "Discard draft") }
                },
                dismissButton = { TextButton(onClick = { discard = false }) { Text(if (waiting) "Wait" else "Keep editing") } })
        }
    }
}

@Composable
private fun PlacementLine(target: TileTarget, page: String) {
    LibSurface {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Text(botName(target.bot), style = MaterialTheme.typography.titleMedium)
            LibDetail(joinDetails(page, target.size.title, target.size.shape, tileFormats[target.format]))
        }
    }
}

@Composable
private fun TileChangeEditor(flow: TileFlow, draft: TileDraft) {
    // The existing Add Tile form owns new descriptions. Keep it mounted with all three tabs intact.
    if (draft.pin == null) {
        PlacementLine(draft.target, draft.pageName)
        SelectionContainer { Text(draft.text, style = MaterialTheme.typography.bodyLarge) }
        if (!flow.busy) PrimaryTileButton("Back to Add Tile", true, "tile.request.edit") { flow.show(null) }
        return
    }
    val focus = remember { FocusRequester() }
    val keyboard = LocalFocusManager.current
    val mode = draft.target.operation
    val ready = draft.text.isNotBlank() && !flow.busy
    fun review() {
        if (!ready) return
        keyboard.clearFocus()
        flow.prepare(draft)
    }
    PlacementLine(draft.target, draft.pageName)
    draft.pin.let { pin ->
        Text(pin.name, style = MaterialTheme.typography.titleMedium)
        PathText(pin.value)
        if (pin.jobId.isNotBlank()) LibDetail("A scheduled update could replace changes to this file.")
    }
    OutlinedTextField(
        value = draft.text, onValueChange = { if (it.length <= 2_000) draft.text = it },
        modifier = Modifier.fillMaxWidth().focusRequester(focus).testTag("tile.request.words").onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Enter && (it.isCtrlPressed || it.isMetaPressed)) {
                review()
                true
            } else false
        }, enabled = !flow.busy, minLines = 3, maxLines = 7,
        label = { Text(when (mode) {
            TileOperation.New -> "What should it show?"
            TileOperation.Change -> "What should change?"
            TileOperation.Duplicate -> "How should the copy differ?"
        }) },
        supportingText = { Text("${draft.text.length} of 2,000 characters") }
    )
    LaunchedEffect(draft) { if (!flow.busy) focus.requestFocus() }
    if (mode != TileOperation.New) {
        Text("Quick changes", Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
        changeIdeas.entries.chunked(2).forEach { row ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                row.forEach { (name, words) ->
                    val next = toggleTileIdea(draft.text, words)
                    FilterChip(selected = words in draft.text.lines(), enabled = !flow.busy && next != draft.text,
                        onClick = { draft.text = next }, label = { Text(name) },
                        modifier = Modifier.weight(1f).heightIn(min = 48.dp))
                }
                if (row.size == 1) Spacer(Modifier.weight(1f))
            }
        }
        LibDetail("HQ reads the source for review and checks it again before sending. Preview settings stay unchanged.")
    }
    PrimaryTileButton("Read source and review", ready, "tile.request.prepare", ::review)
}

@Composable
private fun PromptContents(flow: TileFlow, step: TileStep.Send) {
    val review = step.review
    val target = review.target
    PlacementLine(target, review.pageName)
    val effect = when (target.operation) {
        TileOperation.New -> "The Bot will make a new file. You’ll decide whether to add it to Tiles."
        TileOperation.Change -> "Sending asks the Bot to change the original file in place. The change may appear on other devices immediately."
        TileOperation.Duplicate -> "The Bot will be asked to make a separate copy. HQ will check that the original is unchanged before adding it."
    }
    Text(effect, style = MaterialTheme.typography.bodyLarge)
    if (flow.sample == null) LibDetail("This starts a separate chat and may use model tokens. Your current chat and draft stay in place.")
    review.preview?.let {
        LibTitle("Original on this Bot")
        ReviewedTileFile(it)
    }
    LibTitle("Your request")
    LibSurface {
        SelectionContainer {
            Text(step.draft.text.trim(), Modifier.padding(14.dp).testTag("tile.request.prompt"),
                style = MaterialTheme.typography.bodyLarge)
        }
    }
    var expanded by remember(review) { mutableStateOf(false) }
    LibDetail("HQ adds instructions for the tile format, safe content and how to return the finished file.")
    TextButton(onClick = { expanded = !expanded }, modifier = Modifier.heightIn(min = 48.dp)
        .testTag("tile.request.details")) {
        Text(if (expanded) "Hide complete message" else "Show complete message")
    }
    if (expanded) LibSurface {
        SelectionContainer {
            Text(review.prompt, Modifier.padding(14.dp).testTag("tile.request.full"),
                style = MaterialTheme.typography.bodyMedium)
        }
    }
    LibDetail("HQ keeps a local reminder for recovery. It can check a reply for 24 hours. Dismissing a reminder leaves the chat intact.")
    val label = when {
        flow.busy -> "Starting request…"
        flow.sample != null -> "Start sample request"
        else -> "Send to ${botName(target.bot)}"
    }
    PrimaryTileButton(label, !flow.busy, "tile.request.send") { flow.send(step) }
    TextButton(enabled = !flow.busy, onClick = { flow.show(if (step.draft.pin == null) null else TileStep.Edit(step.draft)) },
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) { Text("Edit request") }
}

@Composable
internal fun ReviewedTileFile(file: CheckedTile) {
    val data = file.document
    val kind = when (file.proof.type) {
        TileFileType.NativeJson -> "Native tile"
        TileFileType.NativeHtml -> "Native tile in HTML"
        TileFileType.StaticHtml -> "Offline HTML · Text only"
    }
    LibSurface {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PathText(file.file.path)
            LibDetail(joinDetails(kind, byteLabel(file.bytes.toLong()), data?.source, data?.asOf))
            if (data != null) {
                var card by remember(file) { mutableIntStateOf(0) }
                if (data.cards.size > 1) {
                    LibChoice("Section", card.toString(), data.cards.indices.associate { i ->
                        i.toString() to "${i + 1} of ${data.cards.size} · ${data.cards[i].title}"
                    }) { card = it.toInt() }
                }
                DashboardSection(data.cards[card], full = true)
            }
            if (file.fallback.isNotBlank()) {
                if (data != null) LibDetail("Static fallback for other readers")
                val pages = remember(file) {
                    // Keep supplementary characters whole at page boundaries.
                    buildList {
                        var start = 0
                        while (start < file.fallback.length) {
                            var end = minOf(start + 1_800, file.fallback.length)
                            if (end < file.fallback.length && file.fallback[end - 1].isHighSurrogate()) end--
                            add(file.fallback.substring(start, end))
                            start = end
                        }
                    }
                }
                var index by remember(file) { mutableIntStateOf(0) }
                SelectionContainer { Text(pages.getOrNull(index).orEmpty(), style = MaterialTheme.typography.bodyLarge) }
                if (pages.size > 1) {
                    LibDetail("Part ${index + 1} of ${pages.size}")
                    Row(Modifier.fillMaxWidth()) {
                        TextButton(enabled = index > 0, onClick = { index-- }) { Text("Previous") }
                        TextButton(enabled = index < pages.lastIndex, onClick = { index++ }) { Text("Next") }
                    }
                }
            }
        }
    }
}
