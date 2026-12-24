package com.hqbot.android.library

import com.hqbot.android.ActionPage
import com.hqbot.android.FieldDictation
import com.hqbot.android.LocalActionModel
import com.hqbot.android.pullToSearch

import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Undo
import androidx.compose.material.icons.automirrored.outlined.ViewList
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlin.math.max
import kotlin.math.roundToInt

internal class PreviewState(val pin: TilePin, allowed: Boolean) {
    var approved by mutableStateOf(allowed)
    var reading by mutableStateOf<TileReading?>(null)
    var error by mutableStateOf<String?>(null)
    var loading by mutableStateOf(false)
    var attempts = 0
    var refresh by mutableIntStateOf(0)
    var handledRefresh = 0
    fun retry() { refresh++ }
}

internal class TileWorkspace(val host: LibraryHost) {
    val load = LibraryLoad<TileBoard>()
    val search = LibraryFinder()
    val scroll = LazyListState()
    val permits = Semaphore(3)
    private val readings = mutableMapOf<String, PreviewState>()
    private var recheckPreviews = false
    var selected by mutableStateOf(host.prefs.page)
    var layout by mutableStateOf(host.prefs.layout)
    var showNames by mutableStateOf(host.prefs.names)
    var owner by mutableStateOf("all")
    var editing by mutableStateOf(false)
    var prompt by mutableStateOf("")
    var undo by mutableStateOf<TileBoard?>(null)
    var scrollHome by mutableIntStateOf(0)

    fun select(page: String) {
        selected = page
        host.prefs.page = page
        scrollHome++
    }
    fun view(layout: String) {
        this.layout = layout
        host.prefs.layout = layout
    }
    fun preview(pin: TilePin): PreviewState = readings.getOrPut(pin.source) { PreviewState(pin, host.prefs.approved(pin)) }

    fun allow(pin: TilePin, value: Boolean) {
        if (load.result?.pins?.none { it.source == pin.source } != false) return
        val state = preview(pin)
        state.approved = value
        host.prefs.approve(pin, value)
        if (!value) {
            state.reading = null
            state.error = null
            state.attempts = 0
        }
    }

    fun prune(board: TileBoard) {
        val keep = board.pins.filter(board::available).mapTo(mutableSetOf()) { it.source }
        readings.keys.retainAll(keep)
        if (recheckPreviews) {
            recheckPreviews = false
            readings.values.forEach { if (it.approved) it.retry() }
        }
        if (board.pages.none { it.id == selected }) select(board.pages.first().id)
        if (owner !in board.owners) owner = "all"
    }

    fun refresh() {
        undo = null
        recheckPreviews = true
        load.refresh()
    }

    fun save(board: TileBoard, edit: BoardEdit, close: Boolean = false, success: String = "Tiles updated") {
        if (host.busy || load.loading) return
        host.submit(request = { host.client.commit(board, edit) }, failed = { failure ->
            val message = failure.reason()
            host.problem(message, "Refresh") {
                host.notice = null
                if (close && host.panels.isNotEmpty()) host.back()
                refresh()
            }
        }) { next ->
            load.result = next
            undo = if (edit is BoardEdit.Move || edit is BoardEdit.Edit) board else null
            if (close) host.pop()
            when (edit) {
                is BoardEdit.Live -> {
                    owner = "all"
                    search.close()
                    select(edit.page)
                    next.pins.firstOrNull { it.value == edit.value && it.profile == edit.bot }?.let { allow(it, true) }
                }
                is BoardEdit.Add -> {
                    owner = "all"
                    search.close()
                    select(edit.page)
                }
                is BoardEdit.Edit -> if (board.find(edit.id).page != edit.page) select(edit.page)
                is BoardEdit.Page -> select(edit.id ?: edit.newId)
                is BoardEdit.DeletePage -> select("main")
                is BoardEdit.Remove -> if (next.pins.isEmpty()) editing = false
                else -> Unit
            }
            if (undo == null) host.message(success)
            else host.message(success, "Undo") { undo?.let { save(next, BoardEdit.Undo(it), success = "Change undone") } }
        }
    }

    fun remove(board: TileBoard, pin: TilePin) {
        host.confirm("Remove “${pin.name}” from Tiles?", "This removes the tile on all devices. The source file and any scheduled job stay in place.",
            "Remove tile", true) { save(board, BoardEdit.Remove(pin.id), success = "Tile removed") }
    }

    fun open(board: TileBoard, pin: TilePin) {
        if (host.busy || editing) return
        if (!board.available(pin)) {
            host.problem("This source isn’t available from its original Bot.")
            return
        }
        if (!pin.needsApproval) {
            pin.file?.let { host.showFile(it, false) }
            return
        }
        val state = preview(pin)
        if (!state.approved) { allow(pin, true); return }
        if (pin.kind == "image") {
            pin.file?.let { host.showFile(it, false) }
            return
        }
        host.push(pin.name) { TileReport(host, this, pin, state) }
    }
}

/** Poll only composed previews in the foreground. Keep the last successful reading on transient failures. */
@Composable
internal fun WatchPreview(tiles: TileWorkspace, pin: TilePin, state: PreviewState, enabled: Boolean) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    var foreground by remember(lifecycle) { mutableStateOf(lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, _ -> foreground = lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    DisposableEffect(state) {
        onDispose {
            // A screenful of decoded images is sufficient, even on very long boards.
            if (state.reading?.image != null) state.reading = null
        }
    }
    val tileHost = LocalTileHost.current
    val active = foreground && enabled && state.approved && pin.needsApproval && !tiles.load.loading
    val revision = state.refresh
    LaunchedEffect(state, active, revision) {
        if (!active) return@LaunchedEffect
        withContext(Dispatchers.Main.immediate) {
            var forced = revision != state.handledRefresh
            while (isActive && state.approved && state.refresh == revision) {
                val last = state.reading
                if (!forced && last != null) {
                    if (last.seconds == 0) return@withContext
                    val wait = last.checked + last.seconds * 1000L - System.currentTimeMillis()
                    if (wait > 0) delay(wait.coerceAtMost(last.seconds * 1000L))
                }
                forced = false
                state.loading = true
                try {
                    val next = tiles.permits.withPermit {
                        val binding = tiles.access(tileHost, pin, state, forPreview = true)
                        withContext(Dispatchers.IO) { tiles.host.client.readTile(pin, binding) }
                    }
                    if (!isActive || !state.approved || state.refresh != revision) return@withContext
                    check(last?.document == null || next.document != null) { "This source no longer contains a dashboard." }
                    state.handledRefresh = revision
                    state.reading = next
                    state.error = null
                    state.attempts = 0
                } catch (cancel: CancellationException) {
                    throw cancel
                } catch (error: Exception) {
                    if (state.approved && revision == state.refresh) {
                        state.handledRefresh = revision
                        state.error = error.reason()
                        state.attempts = (state.attempts + 1).coerceAtMost(7)
                    }
                } finally {
                    state.loading = false
                }
                val seconds = state.reading?.seconds ?: 30
                if (seconds == 0 || pin.kind == "image") return@withContext
                if (state.error != null) delay(max(seconds, minOf(3600, seconds * (1 shl state.attempts))) * 1000L)
            }
        }
    }
}

@Composable
internal fun TileToolbar(tiles: TileWorkspace) {
    val board = tiles.load.result ?: return
    if (tiles.editing) return
    val host = tiles.host
    LibIcon(Icons.Outlined.Search, "Search Tiles") { tiles.search.focus() }
    if (!board.readOnly) LibIcon(Icons.Outlined.Add, "Add Tile", !host.busy && !tiles.load.loading,
        Modifier.testTag("tile.new")) { host.openTileEditor(tiles, board, board.page(tiles.selected)) }
}

@Composable
internal fun TilesPage(host: LibraryHost, tiles: TileWorkspace, onBoard: () -> Unit) {
    val load = tiles.load
    val board = load.result
    val search = tiles.search
    LibraryKeys(host, if (tiles.editing) null else search, tiles::refresh)
    DisposableEffect(tiles.editing) {
        host.rootBack = if (tiles.editing) { { tiles.editing = false } } else null
        onDispose { host.rootBack = null }
    }
    load.read { host.client.board() }
    LaunchedEffect(board) {
        if (board != null) {
            tiles.prune(board)
            onBoard()
        }
    }
    val chats = com.hqbot.android.LocalWorkspaceChats.current
    val returningTile = chats?.back as? com.hqbot.android.WorkspaceDetail.Tile
    LaunchedEffect(returningTile, board) {
        if (returningTile != null && chats != null && board != null) {
            chats.consumed()
            val pin = board.pins.singleOrNull { it.source == returningTile.source }
            if (pin != null && board.available(pin) && host.prefs.visible(pin)) {
                tiles.select(pin.page)
                host.tileDetails(pin, true)
            } else host.problem("The source tile changed. Choose it again in Tiles.")
        }
    }
    val widget = com.hqbot.android.LocalWidgetVisit.current
    val favorite = com.hqbot.android.LocalFavoriteTileVisit.current
    LaunchedEffect(favorite, board) {
        if (favorite == null || board == null || !favorite.consume() || widget != null) return@LaunchedEffect
        val destination = favorite.target.resolve(board)
        if (destination == null) {
            host.problem("This favorite changed. Choose the tile or page again in Favorites.")
            return@LaunchedEffect
        }
        if (host.busy || host.panels.isNotEmpty() || tiles.editing || host.decision != null) {
            host.message("Finish the open tile and try again from Favorites.")
            return@LaunchedEffect
        }
        val (page, pin) = destination
        if (pin != null && !host.prefs.visible(pin)) {
            host.problem("This item is hidden. Choose Show again in Artifacts to see it in Tiles.")
            return@LaunchedEffect
        }
        tiles.select(page)
        if (pin == null) return@LaunchedEffect
        if (pin.needsApproval && !host.prefs.approved(pin)) {
            host.confirm("Show this preview?", "Show " + pin.name + " from " + host.botName(pin.profile) +
                " on this device. You can turn the preview off in Tile options.", "Show preview") {
                if (favorite.current() && load.result === board && board.available(pin)) {
                    tiles.allow(pin, true)
                    tiles.open(board, pin)
                } else host.problem("The tile changed. Check it again in Tiles.")
            }
        } else tiles.open(board, pin)
    }
    LaunchedEffect(widget?.jump, board) {
        if (widget == null || board == null) return@LaunchedEffect
        widget.consume()
        val pin = board.pins.singleOrNull { it.source == widget.jump.choice.selection }
        when {
            pin == null || !board.available(pin) || !host.prefs.visible(pin) || !host.prefs.approved(pin) ->
                host.problem("This tile changed or its preview is off. Check Home screen widgets.")
            host.busy || tiles.editing || host.panels.isNotEmpty() ->
                host.message("Finish the open tile before trying that widget again.")
            else -> {
                tiles.select(pin.page)
                tiles.open(board, pin)
            }
        }
    }
    if (board == null) {
        Column {
            com.hqbot.android.tilecreation.TileCreationRequests(tiles)
            if (load.failure == null) LoadingLine("Opening Tiles…")
            load.failure?.let { LibEmpty("Couldn’t open Tiles", it, "Retry", tiles::refresh) }
        }
        return
    }
    val page = board.page(tiles.selected)
    val query = search.query.trim()
    val pins = remember(board, page.id, tiles.owner, query, host.prefs.hidden()) {
        board.pins.filter { pin ->
            host.prefs.visible(pin) && (tiles.owner == "all" || pin.profile == tiles.owner) &&
                (if (query.isBlank()) pin.page == page.id else listOf(pin.name, pin.label, pin.chat, pin.profile,
                    board.page(pin.page).name).any { it.contains(query, true) })
        }
    }
    val candidates = pins.filter { it.needsApproval && board.available(it) }
    val unapproved = candidates.filterNot { tiles.preview(it).approved }
    val approved = candidates.filter { tiles.preview(it).approved }
    val report = approved.filter { it.isDocument && tiles.preview(it).reading?.page == null }
    val edited = tiles.editing
    val add = { host.openTileEditor(tiles, board, page) }
    search.track(tiles.scroll, tiles.scrollHome, query, tiles.owner, tiles.layout)
    Column(Modifier.fillMaxSize().testTag("tiles.board")) {
        if (edited) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text("Edit Tiles", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
                tiles.undo?.let { before ->
                    LibIcon(Icons.AutoMirrored.Outlined.Undo, "Undo tile change", !host.busy) {
                        tiles.save(board, BoardEdit.Undo(before), success = "Change undone")
                    }
                }
                TextButton(onClick = { tiles.editing = false }, enabled = !host.busy, modifier = Modifier.testTag("pins.done")) { Text("Done") }
            }
            PageStrip(tiles, board, page)
        } else {
            if (com.hqbot.android.LocalPageHeader.current == null || tiles.owner != "all") {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    if (tiles.owner != "all") {
                        InputChip(selected = true, onClick = { tiles.owner = "all" },
                            label = { Text(host.botName(tiles.owner), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                            trailingIcon = { Icon(Icons.Outlined.Close, "Show all Bots", Modifier.size(18.dp)) },
                            modifier = Modifier.weight(1f, fill = false))
                    } else LibDetail("Shared across Bots", Modifier.weight(1f))
                    if (com.hqbot.android.LocalPageHeader.current == null) TileToolbar(tiles)
                }
            }
            PageStrip(tiles, board, page, filtering = query.isNotEmpty()) {
                LibMenu("Tile layout and options, ${tiles.layout}", Modifier.testTag("pins.view"), text = tiles.layout) { dismiss ->
                    if (!board.readOnly && pins.isNotEmpty() && query.isBlank()) {
                        LibItem("Edit Tiles", dismiss, Icons.Outlined.Edit) {
                            search.close()
                            tiles.view("Grid")
                            tiles.editing = true
                        }
                    }
                    LibItem("Refresh", dismiss, Icons.Outlined.Refresh, enabled = !load.loading) { tiles.refresh() }
                    if (report.isNotEmpty() && query.isEmpty()) LibItem("Page report", dismiss, Icons.Outlined.Assessment) {
                        host.push(page.name) { PageReport(tiles, report) }
                    }
                    if (unapproved.isNotEmpty()) LibItem("Show previews", dismiss, Icons.Outlined.Visibility) {
                        unapproved.forEach { tiles.allow(it, true) }
                    }
                    if (approved.isNotEmpty()) LibItem("Hide previews", dismiss, Icons.Outlined.VisibilityOff) {
                        approved.forEach { tiles.allow(it, false) }
                    }
                    if (!board.readOnly) tiles.undo?.let { before ->
                        LibItem("Undo tile change", dismiss, Icons.AutoMirrored.Outlined.Undo) {
                            tiles.save(board, BoardEdit.Undo(before), success = "Change undone")
                        }
                    }
                    HorizontalDivider()
                    listOf("Grid" to Icons.Outlined.GridView, "Cards" to Icons.Outlined.ViewAgenda,
                        "List" to Icons.AutoMirrored.Outlined.ViewList).forEach { (name, icon) ->
                        LibItem(name, dismiss, icon, tiles.layout == name) { tiles.view(name) }
                    }
                    if (tiles.layout == "Grid") LibItem("Show names", dismiss, Icons.AutoMirrored.Outlined.Label, tiles.showNames) {
                        tiles.showNames = !tiles.showNames
                        host.prefs.names = tiles.showNames
                    }
                    HorizontalDivider()
                    LibTitle("Bots")
                    host.botChoices(board.owners.toList(), true).forEach { (id, name) ->
                        LibItem(name, dismiss, selected = id == tiles.owner) { tiles.owner = id }
                    }
                }
            }
            com.hqbot.android.tilecreation.TileCreationRequests(tiles)
        }
        if (load.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
        load.failure?.let { LibNotice(LibraryNotice(it, true, "Retry", tiles::refresh)) }
        BoxWithConstraints(Modifier.fillMaxWidth().weight(1f)) {
            val density = LocalDensity.current
            val gap = 10.dp
            val cellMin = if (density.fontScale > 1.35f) 232.dp else 152.dp
            val columns = ((maxWidth + gap) / (cellMin + gap)).toInt().coerceIn(1, 6)
            val width = (maxWidth - gap * (columns - 1)) / columns
            val height = maxOf(210.dp, minOf(275.dp, width * 1.12f)) * density.fontScale.coerceIn(1f, 1.85f)
            val rowHeight = height + if (tiles.showNames) 32.dp else 0.dp
            val cells = remember(pins, columns) { packTiles(pins.map { it.size }, columns) }
            val bands = remember(cells) { tileBands(cells) }
            val stepX = with(density) { (width + gap).toPx() }
            val stepY = with(density) { (rowHeight + gap).toPx() }
            LazyColumn(Modifier.fillMaxSize().pullToSearch(!edited && !search.visible) { search.focus() }, state = tiles.scroll, verticalArrangement = Arrangement.spacedBy(gap),
                contentPadding = PaddingValues(vertical = 6.dp)) {
                if (pins.isEmpty()) item {
                    when {
                        query.isNotEmpty() -> LibEmpty("No matching tiles", "Search by tile, page or Bot.", "Clear search") { search.close() }
                        tiles.owner != "all" -> LibEmpty("No tiles for this Bot", "Choose another Bot or page.", "Show all Bots") { tiles.owner = "all" }
                        board.readOnly -> LibEmpty("No tiles on this page", "This gateway is read-only.")
                        else -> LibEmpty("No tiles yet", "Describe a tile, choose live data or add a file from chat.", "Add Tile", add)
                    }
                } else if (tiles.layout == "Grid") {
                    items(bands.size) { index ->
                        val band = bands[index]
                        val first = band.minOf { it.row }
                        val rows = band.maxOf { it.row + it.height } - first
                        Box(Modifier.fillMaxWidth().height(rowHeight * rows + gap * (rows - 1))) {
                            for (cell in band) {
                                val pin = pins[cell.index]
                                key(pin.source) {
                                    var drag by remember { mutableStateOf(Offset.Zero) }
                                    val modifier = Modifier.offset(x = (width + gap) * cell.column, y = (rowHeight + gap) * (cell.row - first))
                                        .width(width * cell.width + gap * (cell.width - 1))
                                        .height(rowHeight * cell.height + gap * (cell.height - 1))
                                        .zIndex(if (drag == Offset.Zero) 0f else 2f)
                                        .graphicsLayer { translationX = drag.x; translationY = drag.y }
                                    val handle = if (!edited || host.busy) Modifier else Modifier.pointerInput(board, cells, stepX, stepY) {
                                        detectDragGesturesAfterLongPress(
                                            onDragCancel = { drag = Offset.Zero },
                                            onDragEnd = {
                                                val col = cell.column + (drag.x / stepX).roundToInt()
                                                val row = cell.row + (drag.y / stepY).roundToInt()
                                                val target = cells.firstOrNull { col in it.column until it.column + it.width &&
                                                    row in it.row until it.row + it.height }
                                                drag = Offset.Zero
                                                if (target != null && target.index != cell.index)
                                                    tiles.save(board, BoardEdit.Move(pin.id, pins[target.index].id), success = "Tile moved")
                                            }
                                        ) { change, delta -> change.consume(); drag += delta }
                                    }
                                    Column(modifier.then(handle)) {
                                        TileFace(tiles, board, pins, pin, Modifier.weight(1f), cell.height > 1, query.isNotEmpty() && cell.index == 0)
                                        if (tiles.showNames) Text(pin.name, style = MaterialTheme.typography.labelMedium,
                                            modifier = Modifier.align(Alignment.CenterHorizontally).padding(vertical = 4.dp),
                                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    }
                                }
                            }
                        }
                    }
                } else items(pins.size, key = { pins[it].id }) { index ->
                    val pin = pins[index]
                    if (tiles.layout == "Cards") TileFace(tiles, board, pins, pin, Modifier.fillMaxWidth(),
                        tall = true, selected = query.isNotBlank() && index == 0)
                    else {
                        val preview = tiles.preview(pin)
                        val available = board.available(pin)
                        val show = pin.needsApproval && !preview.approved && available
                        LibSurface(selected = query.isNotBlank() && index == 0) {
                            LibLine(pin.name, joinDetails(host.botName(pin.profile), if (show) "Show preview" else
                                if (!available) "Source unavailable" else pin.chat),
                                if (pin.live != null) Icons.Outlined.Dashboard else fileIcon(pin.value, pin.kind),
                                trailing = { TileMenu(tiles, board, pins, pin) }) { tiles.open(board, pin) }
                        }
                    }
                }
            }
        }
        if (!edited) LibraryField(ActionPage.TILES, search, "Find a tile",
            open = { pins.firstOrNull()?.let { tiles.open(board, it) } },
            canCreate = !board.readOnly) {
            OutlinedTextField(
                tiles.prompt, { tiles.prompt = it.take(2000) }, Modifier.fillMaxWidth().padding(vertical = 6.dp).testTag("tiles.capture.field"),
                shape = RoundedCornerShape(20.dp), singleLine = true,
                label = { Text("Describe a new tile", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                leadingIcon = { Icon(Icons.Outlined.Dashboard, null, Modifier.size(21.dp)) },
                trailingIcon = {
                    Row {
                        LocalActionModel.current?.let { model ->
                            FieldDictation("Dictate tile description", model, tiles.prompt) { tiles.prompt = it.take(2000) }
                        }
                        LibIcon(Icons.Outlined.Add, "Review new tile", !host.busy, Modifier.testTag("tiles.capture.action"), action = add)
                    }
                },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done), keyboardActions = KeyboardActions(onDone = { add() })
            )
        }
    }
}

@Composable
private fun PageStrip(tiles: TileWorkspace, board: TileBoard, page: TilePage, filtering: Boolean = false,
                      layout: @Composable () -> Unit = {}) {
    val host = tiles.host
    val current = board.pages.indexOf(page)
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        if (filtering) LibDetail("Results from all pages", Modifier.weight(1f))
        else Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            board.pages.forEach { item ->
                val icon = pageIcon(item.symbol)
                FilterChip(selected = page == item, onClick = { tiles.select(item.id) },
                    modifier = Modifier.testTag("dashboard.page." + item.id), shape = RoundedCornerShape(50),
                    colors = FilterChipDefaults.filterChipColors(selectedContainerColor = MaterialTheme.colorScheme.primary,
                        selectedLabelColor = MaterialTheme.colorScheme.onPrimary,
                        selectedLeadingIconColor = MaterialTheme.colorScheme.onPrimary),
                    label = { Text(item.name, maxLines = 1) },
                    leadingIcon = if (icon != null) { { Icon(icon, null, Modifier.size(17.dp)) } } else null)
            }
        }
        layout()
        if (!filtering && !board.readOnly) LibMenu("Page options", enabled = !host.busy && !tiles.load.loading) { dismiss ->
            LibItem("New page", dismiss, Icons.Outlined.Add) { host.editPage(tiles, board, null) }
            LibItem("Edit page", dismiss, Icons.Outlined.Edit) { host.editPage(tiles, board, page) }
            com.hqbot.android.tileschedule.TileSchedulingEntry(tiles, board, null, page.id, dismiss)
            if (page.id != "main") {
                if (current > 1) LibItem("Move page earlier", dismiss, Icons.Outlined.ArrowUpward) {
                    tiles.save(board, BoardEdit.MovePage(page.id, board.pages[current - 1].id), success = "Page moved")
                }
                if (current < board.pages.lastIndex) LibItem("Move page later", dismiss, Icons.Outlined.ArrowDownward) {
                    tiles.save(board, BoardEdit.MovePage(page.id, board.pages[current + 1].id), success = "Page moved")
                }
                LibItem("Remove page", dismiss, Icons.Outlined.DeleteOutline, danger = true) {
                    host.confirm("Remove “${page.name}”?", "Its tiles move to ${board.pages.first().name} on all devices.",
                        "Remove page", true) { tiles.save(board, BoardEdit.DeletePage(page.id), success = "Page removed") }
                }
            }
        }
    }
}

internal fun pageIcon(symbol: String) = when (symbol) {
    "rectangle.3.group" -> Icons.Outlined.Dashboard
    "chart.bar.fill" -> Icons.Outlined.BarChart
    "briefcase.fill" -> Icons.Outlined.WorkOutline
    "house.fill" -> Icons.Outlined.Home
    "calendar" -> Icons.Outlined.CalendarToday
    "dollarsign.circle.fill" -> Icons.Outlined.AttachMoney
    "chevron.left.forwardslash.chevron.right" -> Icons.Outlined.Code
    "heart.fill" -> Icons.Outlined.FavoriteBorder
    "bolt.fill" -> Icons.Outlined.Bolt
    "star.fill" -> Icons.Outlined.StarOutline
    "globe" -> Icons.Outlined.Public
    "tray.full.fill" -> Icons.Outlined.Inbox
    else -> null
}
