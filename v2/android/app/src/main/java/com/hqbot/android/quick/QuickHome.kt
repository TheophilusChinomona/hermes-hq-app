package com.hqbot.android.quick

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import com.hqbot.android.LocalFavoriteRows

@Composable
internal fun FavoritesHome(session: QuickSession) {
    val nav = session.nav
    val board = session.board
    val scope = session.scope
    val query = if (nav.searching) nav.query else ""
    val visible = remember(board, scope, query, nav.editing, session.feed) {
        board.visible(scope, query, nav.editing, session.feed)
    }
    val page = when {
        nav.editing -> "edit:${board.selected}"
        nav.searching -> "search"
        else -> "page:${board.selected}"
    }
    val position = nav.positions.getOrPut(page) { LazyListState() }
    val scale = LocalDensity.current.fontScale
    Column(Modifier.widthIn(max = 1260.dp).fillMaxSize()) {
        PageBar(session)
        if (nav.searching) {
            val focus = remember { FocusRequester() }
            LaunchedEffect(Unit) { focus.requestFocus() }
            LaunchedEffect(query) { if (query.isNotEmpty()) position.scrollToItem(0) }
            OutlinedTextField(
                value = nav.query, onValueChange = { nav.query = it }, singleLine = true,
                label = { Text("Search all Favorites") }, leadingIcon = { Icon(Icons.Rounded.Search, null) },
                trailingIcon = {
                    ActionIcon("Close search", Icons.Rounded.Close) { nav.closeSearch() }
                },
                modifier = Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 8.dp)
                    .focusRequester(focus), shape = RoundedCornerShape(18.dp)
            )
        }
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val columns = gridColumns((maxWidth - 28.dp).value, scale)
            val bands = remember(visible, columns) { gridBands(visible, columns) }
            val demoNote = !nav.editing && !nav.searching && scope.demo
            val explore = !nav.editing && !nav.searching && !board.root.flag("dismissedExplore") &&
                board.tiles.map { it.id } == starterIds
            val reveal = nav.reveal
            LaunchedEffect(reveal, board, position, columns, visible) {
                val tile = reveal?.let(board::find) ?: return@LaunchedEffect
                if (board.pageOf(tile) != board.selected) return@LaunchedEffect
                val index = if (nav.editing) visible.indexOfFirst { it.id == tile.id }
                else bands.indexOfFirst { band -> band.slots.any { it.tile.id == tile.id } }
                if (index >= 0) {
                    val row = index + listOf(nav.editing, demoNote, explore).count { it }
                    if (position.layoutInfo.visibleItemsInfo.none { it.index == row }) position.scrollToItem(row)
                } else {
                    val section = board.onPage().takeWhile { it.id != tile.id }
                        .lastOrNull { it.section && it.belongsTo(scope) }
                    if (section != null && section.data.flag("collapsed")) {
                        nav.status = "Expand ${section.title} to see ${tile.title}."
                    }
                }
                nav.reveal = null
            }
            LazyColumn(state = position, modifier = Modifier.fillMaxSize().testTag("quick-actions.grid"),
                contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (demoNote) item("demo") {
                    Hint("Fictional demo · Sample replies stay on this device.")
                }
                if (explore) item("explore") {
                    ExplorePanel(session)
                }
                if (nav.editing) {
                    item("arrange") {
                        Hint("Reorder actions on ${board.current.name}. All sections are expanded while editing.")
                    }
                    itemsIndexed(visible, key = { _, item -> "edit:${item.id}" }) { index, tile ->
                        ArrangeRow(session, tile, index, visible.size)
                    }
                    item("add") {
                        OutlinedButton({ nav.push(QuickScreen.Gallery) }, Modifier.fillMaxWidth()) {
                            Icon(Icons.Rounded.Add, null)
                            Spacer(Modifier.width(8.dp))
                            Text("Add action")
                        }
                    }
                } else if (visible.isEmpty()) {
                    item("empty") {
                        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 44.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp)) {
                            QuickGlyph(if (query.isBlank()) "star.fill" else "magnifyingglass", "accent", 52.dp)
                            Text(if (query.isBlank()) "Nothing on ${board.current.name}" else "No matching Favorites",
                                style = MaterialTheme.typography.titleMedium)
                            if (board.onlyHere) {
                                TextButton({ session.commit(board.copy(onlyHere = false)) }) { Text("Show all gateways") }
                            }
                            if (query.isNotBlank()) {
                                TextButton({ nav.query = "" }) { Text("Clear search") }
                            } else {
                                Hint("Add a shortcut, a personal card or a starter layout.")
                                Button({ nav.push(QuickScreen.Gallery) }) { Text("Add to Favorites") }
                            }
                        }
                    }
                } else {
                    items(bands, key = { "band:${it.slots.first().tile.id}" }) { band ->
                        FavoriteBand(band) { tile ->
                            FavoriteCard(session, tile, showPage = query.isNotBlank())
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PageBar(session: QuickSession) {
    val board = session.board
    val nav = session.nav
    val position = rememberLazyListState()
    var menu by remember { mutableStateOf(false) }
    LaunchedEffect(board.selected, board.pages.size) {
        val index = board.pages.indexOfFirst { it.id == board.selected }
        if (index >= 0 && position.layoutInfo.visibleItemsInfo.none { it.index == index }) position.scrollToItem(index)
    }
    Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically) {
        LazyRow(state = position, modifier = Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(board.pages, key = { it.id }) { page ->
                val icon: (@Composable () -> Unit)? = if (page.data.string("symbol").isBlank()) null else {
                    { Icon(symbolFor(page.symbol), null, Modifier.size(18.dp)) }
                }
                FilterChip(
                    selected = board.selected == page.id, onClick = {
                        if (board.selected == page.id) nav.push(QuickScreen.Pages)
                        else if (session.commit(board.choose(page.id))) nav.closeSearch()
                    },
                    label = { Text(page.name, Modifier.widthIn(max = 178.dp), maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    leadingIcon = icon,
                    shape = RoundedCornerShape(18.dp)
                )
            }
        }
        ActionIcon("Add to Favorites", Icons.Rounded.Add, Modifier.testTag("quick-actions.add")) {
            nav.push(QuickScreen.Gallery)
        }
        if (nav.editing) {
            TextButton({ nav.editing = false }) { Text("Done") }
        } else {
            Box {
                ActionIcon("Favorites Options", Icons.Rounded.MoreHoriz, Modifier.testTag("quick-actions.more")) { menu = true }
                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                    DropdownMenuItem(text = { Text(if (nav.searching) "Hide search" else "Search Favorites") },
                        leadingIcon = { Icon(Icons.Rounded.Search, null) }, onClick = {
                            menu = false
                            if (nav.searching) nav.closeSearch() else nav.searching = true
                        })
                    val host = LocalFavoriteRows.current
                    if (host != null && !session.scope.demo && board.tiles.isNotEmpty()) {
                        DropdownMenuItem(text = { Text("Refresh cards") }, leadingIcon = { Icon(Icons.Rounded.Refresh, null) },
                            modifier = Modifier.testTag("quick-actions.refresh"),
                            enabled = host.active() && host.review == null && !host.applying, onClick = {
                                menu = false
                                if (session.current() && host.active() && !host.applying && host.review == null) host.version++
                            })
                    }
                    if (board.tiles.isNotEmpty()) {
                        DropdownMenuItem(text = { Text("Edit Favorites") }, leadingIcon = { Icon(Icons.Rounded.Edit, null) },
                            modifier = Modifier.testTag("quick-actions.edit"), onClick = {
                                menu = false
                                nav.closeSearch()
                                nav.editing = true
                            })
                    }
                    HorizontalDivider()
                    DropdownMenuItem(text = { Text("New page") }, leadingIcon = { Icon(Icons.Rounded.AddToPhotos, null) },
                        onClick = { menu = false; nav.push(QuickScreen.PageForm(null)) })
                    DropdownMenuItem(text = { Text("Manage pages") }, leadingIcon = { Icon(Icons.Rounded.Layers, null) },
                        onClick = { menu = false; nav.push(QuickScreen.Pages) })
                    DropdownMenuItem(text = { Text("Add section header") }, leadingIcon = { Icon(Icons.Rounded.ViewAgenda, null) },
                        onClick = { menu = false; session.add(makeTile("section", session.scope, board.selected)) })
                    DropdownMenuItem(text = { Text("Starter layouts") }, leadingIcon = { Icon(Icons.Rounded.Dashboard, null) },
                        onClick = { menu = false; nav.push(QuickScreen.Layouts) })
                    DropdownMenuItem(text = { Text("Prompt library") }, leadingIcon = { Icon(Icons.Rounded.FormatQuote, null) },
                        onClick = { menu = false; nav.push(QuickScreen.Library) })
                    HorizontalDivider()
                    DropdownMenuItem(text = { Text("This gateway only") },
                        leadingIcon = { Icon(Icons.Rounded.FilterList, null) },
                        trailingIcon = { if (board.onlyHere) Icon(Icons.Rounded.Check, "Selected") },
                        onClick = { menu = false; session.commit(board.copy(onlyHere = !board.onlyHere)) })
                }
            }
        }
    }
}

@Composable
private fun ExplorePanel(session: QuickSession) {
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.secondaryContainer) {
        Row(Modifier.fillMaxWidth().padding(start = 16.dp, top = 6.dp, bottom = 6.dp, end = 2.dp),
            verticalAlignment = Alignment.Top) {
            Column(Modifier.weight(1f).padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Make this page yours", style = MaterialTheme.typography.titleMedium)
                Text("Keep tasks, Bot chats and prompts close at hand.", style = MaterialTheme.typography.bodyMedium)
                TextButton({ session.nav.push(QuickScreen.Gallery) }, modifier = Modifier.testTag("favorites.banner.explore")) {
                    Text("Explore cards")
                }
            }
            ActionIcon("Dismiss suggestion", Icons.Rounded.Close) {
                session.commit(session.board.copy(root = session.board.root.patch("dismissedExplore" to true)))
            }
        }
    }
}

// One lazy item per band. Measure text at its actual scale before computing row heights.
// This avoids clipping large labels or expanding replies under a neighboring card.
@Composable
private fun FavoriteBand(band: GridBand, content: @Composable (QuickTile) -> Unit) {
    Layout(content = {
        for (slot in band.slots) key(slot.tile.id) {
            Box(Modifier.fillMaxWidth()) { content(slot.tile) }
        }
    }, modifier = Modifier.fillMaxWidth()) { children, constraints ->
        val gap = 10.dp.roundToPx()
        val width = constraints.maxWidth
        val unit = ((width + gap).toFloat() / band.columns)
        fun x(column: Int) = (unit * column).toInt()
        val sizes = IntArray(band.rows)
        val measured = children.mapIndexed { i, measurable ->
            val cell = band.slots[i]
            val w = (x(cell.column + cell.width) - x(cell.column) - gap).coerceAtLeast(1)
            val placeable = measurable.measure(Constraints.fixedWidth(w))
            val h = (placeable.height - (cell.height - 1) * gap + cell.height - 1) / cell.height
            for (row in cell.row until cell.row + cell.height) sizes[row] = maxOf(sizes[row], h)
            placeable
        }
        layout(width, sizes.sum() + (band.rows - 1) * gap) {
            measured.forEachIndexed { i, item ->
                val slot = band.slots[i]
                item.placeRelative(x(slot.column), if (slot.row == 0) 0 else sizes[0] + gap)
            }
        }
    }
}

@Composable
private fun ArrangeRow(session: QuickSession, tile: QuickTile, index: Int, total: Int) {
    val board = session.board
    val editable = tile.supported && tile.belongsTo(session.scope)
    val name = if (tile.belongsTo(session.scope)) tile.title else "Another gateway"
    val detail = tile.subtitle(session.scope)
    Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                QuickGlyph(tile["symbol"], tile["color"], 34.dp)
                Spacer(Modifier.width(10.dp))
                Column(Modifier.weight(1f)) {
                    Text(name, fontWeight = FontWeight.Medium)
                    Hint(if (editable) listOfNotNull(detail, sizeNames[tile.size]).joinToString(" · ") else detail)
                }
                ActionIcon("Edit $name", Icons.Rounded.Edit, enabled = editable) { session.edit(tile) }
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween) {
                ActionIcon("Move $name up", Icons.Rounded.ArrowUpward, enabled = index > 0) {
                    session.commit(board.move(tile.id, index - 1), "Moved to position $index")
                }
                ActionIcon("Move $name down", Icons.Rounded.ArrowDownward, enabled = index < total - 1) {
                    session.commit(board.move(tile.id, index + 1), "Moved to position ${index + 2}")
                }
                ActionIcon("Duplicate $name", Icons.Rounded.ContentCopy,
                    enabled = editable && tile.kind != "dashboard-tile") {
                    session.commit(board.insertAfter(tile.id, tile.duplicate()), "Duplicated $name")
                }
                ActionIcon("Remove $name", Icons.Rounded.DeleteOutline) { session.remove(tile) }
            }
        }
    }
}
