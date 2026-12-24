package com.hqbot.android.livetiles

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private fun versionDate(seconds: Double): String = if (seconds <= 0 || seconds > 253402300799.0) "Date unavailable"
else DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM, FormatStyle.SHORT)
    .withZone(ZoneId.systemDefault()).format(Instant.ofEpochMilli((seconds * 1000).toLong()))

/**
 * Body for the existing Versions panel in the card menu, report and details.
 * Refresh the matching preview in onChanged. The optional version hint on the
 * pin is advisory. Its owner can update it through the board editor separately.
 * For an outer toolbar that intercepts Back and shortcuts, pass the panelKeys
 * callbacks to the panel's cancel and reload hooks. Null allows normal navigation.
 */
@Composable
internal fun LiveTileVersions(
    session: LiveTileSession?,
    onChanged: (pin: LiveTilePin, current: Int, restored: Boolean) -> Unit,
    modifier: Modifier = Modifier,
    onUncertain: (LiveTilePin) -> Unit = {},
    onChecked: (LiveTilePin, Int) -> Unit = { _, _ -> },
    panelKeys: @Composable (back: (() -> Unit)?, reload: (() -> Unit)?) -> Unit = { _, _ -> }
) {
    val access = session.approvedOrNull()
    if (session == null || access == null || !access.pin.html) {
        panelKeys(null, null)
        TileNotice("Show the preview of a pinned HTML tile on this device to open versions.")
        return
    }
    key(session) {
        VersionsPanel(session, access, onChanged, modifier, onUncertain, onChecked, panelKeys)
    }
}

@Composable
private fun VersionsPanel(
    session: LiveTileSession,
    access: LiveTileAccess.Approved,
    onChanged: (LiveTilePin, Int, Boolean) -> Unit,
    modifier: Modifier,
    onUncertain: (LiveTilePin) -> Unit,
    onChecked: (LiveTilePin, Int) -> Unit,
    panelKeys: @Composable (back: (() -> Unit)?, reload: (() -> Unit)?) -> Unit
) {
    val versions = session.versions
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val scope = rememberCoroutineScope()
    val changed by rememberUpdatedState(onChanged)
    val checked by rememberUpdatedState(onChecked)
    val uncertain by rememberUpdatedState(onUncertain)
    val rows = rememberLazyListState()
    var list by remember { mutableStateOf<TileVersionList?>(null) }
    var preview by remember { mutableStateOf<TileVersionPreview?>(null) }
    var ticket by remember { mutableStateOf<VersionReview?>(null) }
    var progress by remember { mutableStateOf<String?>(null) }
    var writing by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }

    fun run(label: String, mutation: Boolean = false, work: suspend () -> Unit) {
        if (progress != null || ticket != null) return
        writing = mutation
        progress = label
        error = null
        notice = null
        scope.launch(kotlinx.coroutines.Dispatchers.Main.immediate) {
            try {
                work()
            } catch (failure: Exception) {
                error = failure.tileMessage()
                if (error == UNCERTAIN && session.approvedOrNull() != null) uncertain(session.pin)
            } finally {
                writing = false
                progress = null
            }
        }
    }

    fun refresh() = run("Reading versions…") {
        val reading = versions.load()
        session.checkActive()
        list = reading
        checked(session.pin, reading.current)
        preview = null
    }
    fun closePreview() {
        if (progress == null && ticket == null) {
            versions.clearSelection()
            preview = null
        }
    }
    fun ask(book: TileVersionList, target: TileVersionPreview? = null) {
        if (progress != null || ticket != null || error != null) return
        try { ticket = versions.review(book, target) }
        catch (failure: TileProblem) { error = failure.words }
    }

    LaunchedEffect(session, lifecycle) {
        lifecycle.currentStateFlow.first { it.isAtLeast(Lifecycle.State.RESUMED) }
        refresh()
    }
    DisposableEffect(session) {
        onDispose { versions.clearSelection() }
    }
    val intercept: (() -> Unit)? = if (writing || preview != null) ({ closePreview() }) else null
    BackHandler(enabled = intercept != null && ticket == null) { intercept?.invoke() }
    val book = list
    val selected = preview
    val enabled = progress == null && ticket == null
    val ready = enabled && error == null
    val writable = book?.writable == true && !access.readOnly
    val readOnly = !writable && book != null
    LaunchedEffect(readOnly) {
        if (readOnly) {
            ticket?.let(versions::cancel)
            ticket = null
        }
    }
    panelKeys(intercept, if (enabled) ({ refresh() }) else null)
    Column(modifier.fillMaxSize().testTag("tile.versions.sheet").onPreviewKeyEvent { event ->
        when {
            event.type != KeyEventType.KeyDown || !enabled -> false
            event.key == Key.Escape && intercept != null -> { intercept(); true }
            event.key == Key.R && (event.isCtrlPressed || event.isMetaPressed) -> { refresh(); true }
            else -> false
        }
    }) {
        Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) { TileOwnerLabel(access, compact = true) }
            IconButton(onClick = { refresh() }, enabled = enabled) { Icon(Icons.Outlined.Refresh, "Refresh versions") }
        }
        progress?.let { TileNotice(it) }
        error?.let { issue ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp)) {
                TileNotice(issue, error = true)
                TextButton(onClick = { refresh() }, enabled = enabled) { Text("Refresh versions") }
            }
        }
        notice?.let { TileNotice(it) }
        // The history and a version preview have distinct list owners. Reusing the
        // layout across a restore can remeasure a disposed selectable preview.
        if (book != null) key(selected?.row?.number) {
            val pageState = if (selected == null) rows else rememberLazyListState()
            LazyColumn(
                state = pageState,
                modifier = Modifier.weight(1f).fillMaxWidth(),
                contentPadding = PaddingValues(12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                if (selected == null) {
                    item {
                        Text(book.path, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (book.rows.isEmpty()) Text("No saved versions", style = MaterialTheme.typography.titleMedium,
                            modifier = Modifier.padding(top = 16.dp))
                        when {
                            readOnly -> TileNotice("This gateway is read-only. You can preview saved versions.")
                            book.needsFolder -> TileNotice("The versions folder must already exist on this remote workspace.")
                            book.changed -> {
                                TileNotice(if (book.rows.isEmpty()) "Keep a copy of this design before changing it."
                                    else "The current design has unsaved changes.")
                                OutlinedButton(onClick = { ask(book) }, enabled = ready,
                                    modifier = Modifier.heightIn(min = 48.dp).testTag("tile.version.save")) { Text("Save version…") }
                            }
                            else -> Unit
                        }
                    }
                    items(book.rows, key = { it.number }) { row ->
                        VersionLine(row, !book.changed && row.number == book.current, ready) {
                            run("Checking version ${row.number}…") { preview = versions.preview(book, row.number) }
                        }
                    }
                    if (book.rows.isNotEmpty()) item {
                        TileNotice("Open a version to review its saved data. Refreshing the data alone doesn’t create a new design.")
                    }
                } else {
                    item {
                        TextButton(onClick = { closePreview() }, enabled = enabled) { Text("All versions") }
                        Text("Version ${selected.row.number}", style = MaterialTheme.typography.titleLarge,
                            modifier = Modifier.semantics { heading() })
                        Text(versionDate(selected.row.at), style = MaterialTheme.typography.bodySmall)
                        Text(selected.row.description, style = MaterialTheme.typography.bodyMedium)
                        TileNotice("Static preview · Scripts and external resources are off")
                    }
                    items(selected.page.blocks) { block ->
                        SelectionContainer { Text(block, style = MaterialTheme.typography.bodyLarge) }
                    }
                    item {
                        if (selected.page.blocks.isEmpty()) TileNotice("This page has no readable static content.")
                        if (selected.page.truncated) TileNotice("This preview shows only the beginning of the page.")
                        HorizontalDivider(Modifier.padding(vertical = 10.dp))
                        when {
                            selected.identical -> TileNotice("This matches the current file.")
                            readOnly -> TileNotice("This gateway is read-only.")
                            else -> {
                                TileNotice("Restoring replaces both the design and the live data with this saved file.")
                                Button(onClick = { ask(book, selected) }, enabled = ready,
                                    modifier = Modifier.heightIn(min = 48.dp).testTag("tile.version.restore")) {
                                    Text(if (selected.row.number < book.current || book.changed) "Roll back…" else "Restore version…")
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    ticket?.let { choice ->
        val target = choice.target
        fun cancel() {
            versions.cancel(choice)
            if (ticket === choice) ticket = null
        }
        TileReviewDialog(
            title = if (target == null) "Save this design?" else "Replace the tile with version ${target.row.number}?",
            confirmText = choice.verb, danger = target != null,
            dismiss = { cancel() },
            confirm = {
                if (ticket === choice && progress == null) {
                    ticket = null
                    run(if (target == null) "Saving version…" else "Restoring version…", mutation = true) {
                        val next = versions.confirm(choice)
                        session.checkActive()
                        list = next
                        preview = null
                        notice = if (target == null) "Saved version ${next.current}." else "Restored version ${next.current}."
                        changed(session.pin, next.current, target != null)
                    }
                }
            }
        ) {
            TileOwnerLabel(access)
            Text(choice.list.path, style = MaterialTheme.typography.bodySmall)
            if (target != null) {
                Text("The tile’s current data will be replaced by the data saved on ${versionDate(target.row.at)}.")
                if (target.page.summary.isNotEmpty()) Text(target.page.summary, maxLines = 4, overflow = TextOverflow.Ellipsis)
                Text("A scheduled job can still update this file.")
            } else if (choice.list.liveSummary.isNotEmpty()) {
                Text(choice.list.liveSummary, maxLines = 4, overflow = TextOverflow.Ellipsis)
            }
            if (choice.list.changed) Text("HQ will keep a copy of the current design in ${choice.list.folder}.")
            else Text("Other versions stay in ${choice.list.folder}.")
            choice.retired?.let { Text("Version $it will leave the 60-version list. Its file will stay in the folder.") }
        }
    }
}

@Composable
private fun VersionLine(version: SavedDesign, current: Boolean, enabled: Boolean, open: () -> Unit) {
    Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = MaterialTheme.shapes.medium) {
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).testTag("tile.version.${version.number}")
            .clickable(enabled = enabled, role = Role.Button, onClickLabel = "Preview version ${version.number}", onClick = open)
            .padding(12.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Icon(Icons.Outlined.History, null, Modifier.size(22.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("Version ${version.number}" + if (current) " · Current" else "", style = MaterialTheme.typography.titleMedium)
                Text(version.description, style = MaterialTheme.typography.bodyMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
                Text(versionDate(version.at), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}
