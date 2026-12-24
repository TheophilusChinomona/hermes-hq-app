package com.hqbot.android.library

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

private val sizeChoices = TileSize.entries.associate { it.wire to joinDetails(it.title, it.shape) }

@Composable
private fun SubmitRow(host: LibraryHost, label: String, enabled: Boolean, save: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = host::back, enabled = !host.busy) { Text("Cancel") }
        Button(onClick = save, enabled = enabled && !host.busy,
            modifier = Modifier.weight(1f).heightIn(min = 48.dp).testTag("tile.new.make")) {
            Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
    }
}

@Composable
private fun Placement(
    board: TileBoard, page: String, size: TileSize, select: (String) -> Unit, resize: (TileSize) -> Unit,
    format: String? = null, chooseFormat: (String) -> Unit = {}
) {
    LibTitle("Layout")
    LibSurface {
        if (format != null) LibChoice("Format", format, tileFormats, chooseFormat)
        LibChoice("Size", size.wire, sizeChoices) { TileSize.from(it)?.let(resize) }
        if (board.pages.size > 1) LibChoice("Page", page, board.pages.associate { it.id to it.name }, select)
    }
}

internal fun LibraryHost.openTileEditor(tiles: TileWorkspace, board: TileBoard, page: TilePage) {
    if (board.readOnly) { problem("This gateway is read-only."); return }
    // The quick field's IME action and the add button can fire in the same frame.
    // Only the board can own an editor. Its reviewed request returns to that board.
    if (panels.isNotEmpty()) return
    push("Add Tile") { AddTile(this, tiles, board, page) }
}

@Composable
private fun AddTile(host: LibraryHost, tiles: TileWorkspace, board: TileBoard, page: TilePage) {
    val tabs = listOf("Ask a Bot", "Live data", "Files")
    var tab by rememberSaveable { mutableIntStateOf(0) }
    val portraits = com.hqbot.android.LocalBotPortraits.current
    val bots = remember(board) { board.owners.sortedBy { if (it == host.client.primary) 0 else 1 } }
    var bot by rememberSaveable { mutableStateOf(tiles.owner.takeIf { it in bots } ?: bots.firstOrNull().orEmpty()) }
    var live by rememberSaveable { mutableStateOf("usage") }
    var format by rememberSaveable { mutableStateOf("auto") }
    var size by rememberSaveable { mutableStateOf(TileSize.Small) }
    var destination by rememberSaveable { mutableStateOf(page.id) }
    var allIdeas by rememberSaveable { mutableStateOf(false) }
    var addLink by rememberSaveable { mutableStateOf(false) }
    var address by rememberSaveable { mutableStateOf("") }
    val shelf = remember { ShelfState(host, picker = true) }
    val promptFocus = remember { FocusRequester() }
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val prompt = tiles.prompt
    val editor = host.panels.lastOrNull()
    val request = com.hqbot.android.tilecreation.tileRequestAction(tiles, board, bot, destination, size, format, prompt) {
        // The review dialog may outlive this composition. Retire only its own panel
        // as soon as the request enters the journal, before displaying progress.
        if (editor != null && host.panels.lastOrNull() === editor) host.pop()
    }
    val current = bot == host.client.profile
    val fromChat = tab == 2 && !addLink
    if (!fromChat) LibraryKeys(host)
    GuardEdits(host, { address.isNotEmpty() })
    fun pin(file: LibraryFile) {
        tiles.save(board, BoardEdit.Add(listOf(file), destination, size), true, "Added to ${board.page(destination).name}")
    }
    Column(Modifier.fillMaxSize().testTag("tile.new.source")) {
        Row(Modifier.fillMaxWidth().padding(vertical = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            tabs.forEachIndexed { i, name ->
                val colors = MaterialTheme.colorScheme
                val selected = i == tab
                Surface(Modifier.weight(1f), shape = RoundedCornerShape(13.dp),
                    color = if (selected) colors.secondaryContainer else colors.surfaceContainerLow) {
                    Box(Modifier.selectable(selected = selected, enabled = !host.busy, role = Role.Tab, onClick = {
                        host.clearFocus()
                        tab = i
                    }).heightIn(min = 48.dp).padding(horizontal = 3.dp), contentAlignment = Alignment.Center) {
                        Text(name, maxLines = 2, overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.labelLarge, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
            }
        }
        if (fromChat) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                LibMenu("Destination page", Modifier.weight(1f), text = board.page(destination).name) { close ->
                    board.pages.forEach { item -> LibItem(item.name, close, selected = item.id == destination) { destination = item.id } }
                }
                LibMenu("Tile size", Modifier.weight(1f), text = size.title) { close ->
                    TileSize.entries.forEach { item -> LibItem(item.title, close, selected = item == size) { size = item } }
                }
                TextButton(onClick = { addLink = true }) { Text("Web link") }
            }
            Box(Modifier.weight(1f)) {
                ArtifactsPage(host, shelf, board) { pin(it) }
            }
        } else {
            LazyColumn(Modifier.weight(1f).testTag("tile.new.form"), state = list, contentPadding = PaddingValues(bottom = 16.dp)) {
                when (tab) {
                    0 -> item {
                        OutlinedTextField(prompt, { tiles.prompt = it.take(2000) },
                            Modifier.fillMaxWidth().focusRequester(promptFocus).testTag("tile.new.what"),
                            label = { Text("What should it show?") }, minLines = 2, maxLines = 6,
                            shape = RoundedCornerShape(14.dp))
                        LibDetail(if (request != null) "Check the message before starting a separate chat."
                            else if (current) "Review the draft in chat before sending. Add the result from Artifacts."
                            else "Review the draft in ${host.botName(bot)}’s chat before sending.",
                            Modifier.padding(horizontal = 8.dp, vertical = 7.dp))
                    }
                    1 -> item {
                        LibTitle("Live data source")
                        LibSurface {
                            liveSources.forEach { (id, name) ->
                                LibLine(name, icon = if (id == "usage") Icons.Outlined.BarChart else Icons.Outlined.Schedule,
                                    selected = live == id) { live = id }
                            }
                        }
                        LibDetail("Refreshes every 30 seconds while visible, without sending a prompt.",
                            Modifier.padding(vertical = 8.dp, horizontal = 6.dp))
                    }
                    else -> item {
                        TextButton(onClick = { addLink = false }) { Text("Files from chat") }
                        OutlinedTextField(address, { address = it.take(4096) }, Modifier.fillMaxWidth(),
                            label = { Text("Web link") }, placeholder = { Text("https://example.org") }, singleLine = true,
                            isError = address.isNotBlank() && webLink(address.trim()) == null,
                            supportingText = { Text("This address will sync to your other devices. Leave out private links and credentials.") })
                    }
                }
                item {
                    LibTitle(if (tab == 0) "Made by" else "Bot")
                    if (bots.isEmpty()) LibDetail("Connect a Bot to add tiles.", error = true)
                    TileMakers(host, bots, bot) { bot = it }
                    if (tab == 0) LibDetail("Choose a Bot with access to the data, such as your calendar or inbox.",
                        Modifier.padding(horizontal = 8.dp, vertical = 7.dp))
                }
                if (tab == 0 && prompt.isBlank()) {
                    val role = portraits[bot]
                    val ranked = rankTileIdeas(bot, role?.name ?: host.botName(bot), role?.description.orEmpty())
                    item { LibTitle("Tile ideas") }
                    libRows(if (allIdeas) ranked else ranked.take(6), { it.idea.words }) { (idea, fit) ->
                        LibLine(idea.words, icon = idea.icon.image(), iconColor = tileInk(idea.tone), trailing = {
                            if (fit) Text("Fit", Modifier.padding(end = 10.dp), color = MaterialTheme.colorScheme.primary,
                                style = MaterialTheme.typography.labelMedium)
                        }) {
                            tiles.prompt = idea.words
                            idea.format?.let { format = it }
                            scope.launch {
                                list.scrollToItem(0)
                                promptFocus.requestFocus()
                            }
                        }
                    }
                    if (!allIdeas) item { TextButton(onClick = { allIdeas = true }) { Text("More ideas") } }
                }
                item {
                    Placement(board, destination, size, { destination = it }, { size = it }, if (tab == 0) format else null) { format = it }
                }
            }
            val label = when (tab) {
                0 -> if (request != null) "Review request" else "Review in chat"
                1 -> "Add live tile"
                else -> "Add link"
            }
            val ready = bot in bots && when (tab) {
                0 -> prompt.isNotBlank()
                1 -> true
                else -> webLink(address.trim()) != null
            }
            SubmitRow(host, label, ready) {
                when (tab) {
                    0 -> {
                        if (request != null) {
                            request()
                            return@SubmitRow
                        }
                        val text = tileRequest(prompt, format, size)
                        if (current) {
                            tiles.prompt = ""
                            host.pop()
                            host.draft(text, bot)
                        } else host.draft(text, bot)
                    }
                    1 -> tiles.save(board, BoardEdit.Live(bot, live, destination, size), true, "Added ${liveSources[live]}")
                    else -> pin(LibraryFile(bot, address.trim(), kind = "link"))
                }
            }
        }
    }
}

internal fun LibraryHost.offerPin(files: List<LibraryFile>, onSaved: () -> Unit = {}) {
    if (files.isEmpty()) return
    push("Add to Tiles") {
        val board = remember { LibraryLoad<TileBoard>() }
        board.read { client.board() }
        LibraryKeys(this) { board.refresh() }
        val current = board.result
        when {
            board.failure != null -> LibEmpty("Couldn’t open Tiles", board.failure.orEmpty(), "Retry") { board.refresh() }
            current == null -> LoadingLine("Opening Tiles…")
            current.readOnly -> LibEmpty("Read-only gateway", "You can browse the board on this gateway.")
            files.any { current.contains(it) } -> LibEmpty("Already in Tiles", "This Bot has a tile for a selected item. Choose another item.")
            files.any { it.profile !in current.owners } -> LibEmpty("Bot unavailable", "Choose an item from a connected Bot.")
            else -> key(current.at) {
                var page by rememberSaveable { mutableStateOf(current.page(prefs.page).id) }
                var size by rememberSaveable { mutableStateOf(TileSize.Small) }
                var name by rememberSaveable { mutableStateOf("") }
                GuardEdits(this, { name.isNotBlank() })
                Column(Modifier.fillMaxSize()) {
                    LazyColumn(Modifier.weight(1f)) {
                        item { LibTitle("${files.size} " + if (files.size == 1) "item" else "items") }
                        libRows(files, { it.id }) { file ->
                            LibLine(file.name, joinDetails(botName(file.profile), file.chat, file.path), fileIcon(file.path, file.kind))
                        }
                        if (files.size == 1) item {
                            OutlinedTextField(name, { name = it.take(120) }, Modifier.fillMaxWidth().padding(top = 10.dp),
                                label = { Text("Tile name (optional)") }, singleLine = true)
                        }
                        item {
                            Placement(current, page, size, { page = it }, { size = it })
                            LibDetail("Names and source paths sync across devices. Each device chooses which previews to show.",
                                Modifier.padding(10.dp))
                        }
                    }
                    SubmitRow(this@offerPin, "Add to ${current.page(page).name}", true) {
                        submit(request = { client.commit(current, BoardEdit.Add(files, page, size, name)) },
                            failed = { error ->
                                problem(error.reason(), "Refresh") { notice = null; board.refresh() }
                            }) {
                            prefs.page = page
                            artifactPins.refresh()
                            pop()
                            onSaved()
                            message("Added to ${current.page(page).name}")
                        }
                    }
                }
            }
        }
    }
}

internal fun LibraryHost.editPin(tiles: TileWorkspace, board: TileBoard, pin: TilePin) {
    push("Edit tile") {
        var name by rememberSaveable { mutableStateOf(pin.title) }
        var page by rememberSaveable { mutableStateOf(pin.page) }
        var size by rememberSaveable { mutableStateOf(pin.size) }
        val dirty = name != pin.title || page != pin.page || size != pin.size
        GuardEdits(this, { dirty })
        Column(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    LibTitle(botName(pin.profile))
                    OutlinedTextField(name, { name = it.take(120) }, Modifier.fillMaxWidth(),
                        label = { Text("Tile name") }, singleLine = true, placeholder = { Text(pin.name) })
                    Placement(board, page, size, { page = it }, { size = it })
                    LibDetail("Layout changes sync to your other devices.", Modifier.padding(10.dp))
                }
            }
            SubmitRow(this@editPin, "Save changes", dirty) {
                tiles.save(board, BoardEdit.Edit(pin.id, name, page, size), true, "Tile updated")
            }
        }
    }
}

internal fun LibraryHost.editPage(tiles: TileWorkspace, board: TileBoard, item: TilePage?) {
    push(if (item == null) "New page" else "Edit page") {
        var name by rememberSaveable { mutableStateOf(item?.name.orEmpty()) }
        var symbol by rememberSaveable { mutableStateOf(item?.symbol.orEmpty()) }
        val dirty = name != item?.name.orEmpty() || symbol != item?.symbol.orEmpty()
        GuardEdits(this, { dirty })
        Column(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    OutlinedTextField(name, { name = it.take(60) }, Modifier.fillMaxWidth(),
                        label = { Text("Page name") }, singleLine = true)
                    LibTitle("Page icon")
                }
                libRows(pageSymbols.keys.toList(), { "page-symbol:$it" }) { key ->
                    LibLine(pageSymbols.getValue(key), icon = pageIcon(key) ?: Icons.Outlined.DoNotDisturb,
                        selected = symbol == key) { symbol = key }
                }
            }
            SubmitRow(this@editPage, if (item == null) "Create page" else "Save changes", name.isNotBlank() && dirty) {
                tiles.save(board, BoardEdit.Page(item?.id, name, symbol), true, if (item == null) "Page added" else "Page updated")
            }
        }
    }
}

internal fun LibraryHost.tileFeedback(pin: TilePin) {
    push("Ask for a change") {
        var feedback by rememberSaveable { mutableStateOf("") }
        GuardEdits(this, { feedback.isNotBlank() })
        Column(Modifier.fillMaxSize()) {
            LazyColumn(Modifier.weight(1f)) {
                item {
                    LibTitle(joinDetails(pin.name, botName(pin.profile)))
                    OutlinedTextField(feedback, { feedback = it.take(3000) }, Modifier.fillMaxWidth(),
                        label = { Text("What should change?") }, minLines = 4)
                    LibDetail("This opens a draft for review. The tile stays as it is.", Modifier.padding(10.dp))
                }
            }
            SubmitRow(this@tileFeedback, "Review in chat", feedback.isNotBlank()) {
                val text = "About my tile ${pin.name} at ${pin.value}\n${feedback.trim()}\nShow me the proposed changes before replacing any files."
                draft(text, pin.profile, pin.session)
            }
        }
    }
}

internal fun LibraryHost.tileDetails(pin: TilePin, available: Boolean) {
    push("Tile details") {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 18.dp)) {
            item {
                LibSurface {
                    LibLine(pin.name, joinDetails(botName(pin.profile), pin.size.title), Icons.Outlined.Dashboard)
                    LibLine("Added", dateLabel(millis(pin.pinnedAt)))
                    val live = pin.live
                    if (live != null) LibLine("Live data", liveSources[live].orEmpty())
                    else if (available) {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp)) {
                            Text(if (pin.kind == "link") "Address" else "Source", style = MaterialTheme.typography.titleSmall)
                            SelectionContainer { LibDetail(pin.value) }
                        }
                    } else LibDetail("Source unavailable", Modifier.padding(12.dp), error = true)
                    if (pin.session.isNotEmpty() && validSession(pin.session)) LibLine("Source chat",
                        joinDetails(pin.chat, safeLabel(pin.session)), trailing = {
                            LibIcon(Icons.Outlined.ContentCopy, "Copy source chat ID") { transfers.copy(pin.session) }
                        })
                    val chats = com.hqbot.android.LocalWorkspaceChats.current
                    if (available && chats != null && !client.demo && validSession(pin.session))
                        LibLine("Show in chat", icon = Icons.AutoMirrored.Outlined.OpenInNew) {
                            if (!chats.show(pin.profile, pin.session, pin.chat, com.hqbot.android.WorkspaceDetail.Tile(pin.source))) {
                                problem("This source chat is unavailable. Check the original Bot in Sessions.")
                            }
                        }
                    if (pin.jobId.isNotEmpty()) LibLine("Linked job", safeLabel(pin.jobId))
                    val checked = verifiedVersions[pin.source]
                    when {
                        checked != null && checked > 0 -> LibLine("Last checked version", checked.toString())
                        checked == -1 -> LibLine("Version unconfirmed", "Refresh versions to check this tile.")
                        checked == null && pin.version > 0 -> LibLine("Version at pin", pin.version.toString())
                    }
                    if (available && pin.isHtml && pin.file != null)
                        LibLine("Check version history", icon = Icons.Outlined.History) { versionHistory(pin) }
                }
            }
            if (available && pin.file != null) item {
                Spacer(Modifier.height(12.dp))
                LibSurface {
                    LibLine(if (pin.kind == "link") "View link" else "View file", icon = Icons.AutoMirrored.Outlined.OpenInNew) {
                        pin.file?.let { showFile(it, false) }
                    }
                }
            }
        }
    }
}
