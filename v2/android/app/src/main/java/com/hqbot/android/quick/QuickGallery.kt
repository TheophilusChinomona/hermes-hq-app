@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun FavoriteGallery(session: QuickSession) {
    val board = session.board
    val nav = session.nav
    val scope = session.scope
    val query = nav.galleryQuery.trim()
    val filtered = quickTypes.values.filter { type ->
        (type.route == null || type.route in scope.routes) &&
            (type.id != "page" || scope.routes.isNotEmpty()) &&
            listOf(type.title, type.group, type.detail, type.id).any { it.contains(query, ignoreCase = true) }
    }
    val routes = quickRoutes.filter { (id, title) ->
        id in scope.routes && (id.contains(query, true) || title.contains(query, true))
    }
    val pins = session.feed.cards.filter { item ->
        "pinned" in scope.routes && item.kind == "dashboard-tile" && item.profile.isEmpty() &&
            item.available && item.target.isNotBlank() && item.name.contains(query, true) &&
            board.tiles.none { it.kind == item.kind && it["pin"] == item.target && it.belongsTo(scope) }
    }.distinctBy { it.target }
    val density = LocalDensity.current
    val position = rememberLazyGridState()
    PanelHeader("Add to Favorites", nav::back)
    OutlinedTextField(
        value = nav.galleryQuery, onValueChange = { nav.galleryQuery = it },
        label = { Text("Find an action or card") }, leadingIcon = { Icon(Icons.Rounded.Search, null) },
        trailingIcon = { if (query.isNotEmpty()) ActionIcon("Clear search", Icons.Rounded.Close) { nav.galleryQuery = "" } },
        singleLine = true, shape = RoundedCornerShape(16.dp),
        modifier = Modifier.widthIn(max = 980.dp).fillMaxWidth().padding(horizontal = 14.dp, vertical = 6.dp)
    )
    LaunchedEffect(query) { if (position.firstVisibleItemIndex > 0) position.scrollToItem(0) }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(148.dp * density.fontScale.coerceAtLeast(1f)),
        modifier = Modifier.widthIn(max = 980.dp).fillMaxSize(), state = position,
        horizontalArrangement = Arrangement.spacedBy(10.dp), verticalArrangement = Arrangement.spacedBy(10.dp),
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 28.dp)
    ) {
        if (query.isBlank()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Surface(Modifier.fillMaxWidth(), color = MaterialTheme.colorScheme.primaryContainer,
                    shape = RoundedCornerShape(22.dp)) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("Start with a layout", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                        Text("Choose a set for ${board.current.name} or build your own below.", style = MaterialTheme.typography.bodyMedium)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { nav.push(QuickScreen.Layouts) }) { Text("Starter layouts") }
                            TextButton({ nav.push(QuickScreen.Library) }) { Text("Prompt library") }
                        }
                    }
                }
            }
            if ("pinned" in scope.routes) item(span = { GridItemSpan(maxLineSpan) }) {
                Surface(onClick = { session.open("pinned") }, shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        QuickGlyph("rectangle.3.group.fill", "orange")
                        Column(Modifier.weight(1f)) {
                            SectionTitle("Build a custom tile")
                            Hint("Open Tiles to create it, then add its shortcut here.")
                        }
                        Icon(Icons.Rounded.ChevronRight, null)
                    }
                }
            }
        }
        for ((group, types) in filtered.groupBy { it.group }) {
            item(span = { GridItemSpan(maxLineSpan) }) { SectionTitle(group, Modifier.padding(top = 10.dp)) }
            items(types, key = { it.id }) { type ->
                val tile = remember(type, scope, board.selected) { makeTile(type.id, scope, board.selected) }
                val preview = session.feed.summary(tile, scope)
                Surface(
                    onClick = { session.add(tile) },
                    modifier = Modifier.testTag("quick.add.${type.id}"),
                    shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainerLow
                ) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        QuickGlyph(type.symbol, type.color, 36.dp)
                        Text(type.title, style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                        Hint(type.detail)
                        if (type.card && preview != null && preview.summary.isNotBlank()) {
                            HorizontalDivider()
                            Text(preview.summary, style = MaterialTheme.typography.labelMedium,
                                color = quickTint(type.color), maxLines = 2, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        if (pins.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { SectionTitle("From Tiles", Modifier.padding(top = 10.dp)) }
            items(pins) { pin ->
                GalleryShortcut(pin.name, "chart.xyaxis.line") {
                    session.add(makeTile("dashboard-tile", scope, board.selected).change(
                        "pin" to pin.target, "pinName" to pin.name, "name" to pin.name
                    ))
                }
            }
        }
        if (routes.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) { SectionTitle("HQ pages", Modifier.padding(top = 10.dp)) }
            items(routes.keys.toList()) { id ->
                GalleryShortcut(routes.getValue(id), quickTypes.values.firstOrNull { it.route == id }?.symbol ?: "square.grid.2x2.fill") {
                    session.add(pageShortcut(id, scope, board.selected))
                }
            }
        }
        if (filtered.isEmpty() && routes.isEmpty() && pins.isEmpty()) item(span = { GridItemSpan(maxLineSpan) }) {
            Hint("No matches. Try a Bot, task, prompt or page.", Modifier.padding(16.dp))
        }
    }
}

@Composable
private fun GalleryShortcut(name: String, symbol: String, click: () -> Unit) {
    Surface(onClick = click, shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Row(Modifier.fillMaxWidth().padding(12.dp), verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(symbolFor(symbol), null, tint = MaterialTheme.colorScheme.primary, modifier = Modifier.size(20.dp))
            Text(name, style = MaterialTheme.typography.labelLarge)
        }
    }
}

@Composable
internal fun LayoutPicker(session: QuickSession) {
    val nav = session.nav
    val board = session.board
    val replaceable = remember(board, session.scope, session.feed) {
        board.onPage().filter { issue(it, session.scope, board.prompts, session.feed) == null }.toSet()
    }
    PanelHeader("Starter layouts", nav::back)
    LazyColumn(Modifier.widthIn(max = 780.dp).fillMaxWidth(),
        contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { Hint("Add a layout to ${board.current.name}. Replacing keeps unavailable and other gateway records.") }
        items(StarterLayout.entries.size) { index ->
            val layout = StarterLayout.entries[index]
            val tiles = remember(layout, session.scope, board.selected, session.feed) {
                layout.tiles(session.scope, board.selected, session.feed)
            }
            fun applyLayout(replace: Boolean) {
                if (tiles.isEmpty()) return
                val kept = if (replace) board.tiles.filterNot { it in replaceable } else board.tiles
                if (session.commit(board.copy(tiles = kept + tiles), "Added ${layout.title}")) {
                    if (replace) replaceable.forEach { nav.removeTransient(it.id) }
                    nav.home(tiles.first().id)
                    nav.editing = false
                }
            }
            Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(20.dp)) {
                Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                        LayoutPreview(tiles)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(layout.title, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                            Hint(layout.detail)
                        }
                    }
                    if (tiles.isEmpty()) {
                        Hint("This layout needs destinations that aren’t available here.")
                        return@Column
                    }
                    Hint(tiles.joinToString(" · ") { it.title })
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        FilledTonalButton(onClick = { applyLayout(false) }) { Text("Add ${tiles.size} actions") }
                        if (replaceable.isNotEmpty()) TextButton({
                            nav.confirm = Confirmation("Replace this layout?",
                                "Remove ${replaceable.size} actions from ${board.current.name} and add ${layout.title}.",
                                "Replace") { applyLayout(true) }
                        }) { Text("Replace") }
                    }
                }
            }
        }
    }
}

@Composable
private fun LayoutPreview(tiles: List<QuickTile>) {
    val bands = remember(tiles) { gridBands(tiles, 2) }
    val ink = MaterialTheme.colorScheme.primary
    val neutral = MaterialTheme.colorScheme.secondary
    Canvas(Modifier.size(width = 74.dp, height = 82.dp)) {
        val height = size.height / bands.sumOf { it.rows }.coerceAtLeast(1)
        var top = 0f
        for (band in bands) {
            val w = size.width / band.columns
            for (cell in band.slots) {
                drawRoundRect(if (cell.tile.card) ink.copy(alpha = .75f) else neutral.copy(alpha = .35f),
                    Offset(w * cell.column, top + height * cell.row),
                    Size((cell.width * w - 3.dp.toPx()).coerceAtLeast(1f), (height * cell.height - 3.dp.toPx()).coerceAtLeast(1f)),
                    CornerRadius(4.dp.toPx()))
            }
            top += height * band.rows
        }
    }
}

@Composable
internal fun ManagePages(session: QuickSession) {
    val board = session.board
    val nav = session.nav
    PanelHeader("Manage pages", nav::back, "New") { nav.push(QuickScreen.PageForm(null)) }
    LazyColumn(Modifier.widthIn(max = 720.dp).fillMaxWidth(), contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        itemsIndexed(board.pages, key = { _, page -> page.id }) { index, page ->
            val count = board.onPage(page.id).size
            Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                Column(Modifier.padding(10.dp)) {
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        QuickGlyph(page.symbol, "accent", 34.dp)
                        Column(Modifier.weight(1f)) {
                            Text(page.name, style = MaterialTheme.typography.titleMedium)
                            Hint(if (count == 1) "1 action" else "$count actions")
                        }
                        ActionIcon("Edit ${page.name}", Icons.Rounded.Edit) { nav.push(QuickScreen.PageForm(page)) }
                    }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        TextButton({
                            if (session.commit(board.choose(page.id))) nav.home()
                        }) { Text("Open") }
                        Spacer(Modifier.weight(1f))
                        if (page.id != HOME) {
                            ActionIcon("Move ${page.name} earlier", Icons.Rounded.ArrowUpward, enabled = index > 1) {
                                session.commit(board.stepPage(page.id, -1))
                            }
                            ActionIcon("Move ${page.name} later", Icons.Rounded.ArrowDownward, enabled = index < board.pages.lastIndex) {
                                session.commit(board.stepPage(page.id, 1))
                            }
                            ActionIcon("Delete ${page.name}", Icons.Rounded.DeleteOutline) {
                                nav.confirm = Confirmation("Delete ${page.name}?",
                                    "Move its actions to ${board.pages.first().name}. Only this page will be deleted.",
                                    "Delete page") { session.commit(board.removePage(page.id)) }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun PageEditor(session: QuickSession, before: FavoritePage?) {
    val nav = session.nav
    val board = session.board
    var title by remember { mutableStateOf(before?.name.orEmpty()) }
    var symbol by remember { mutableStateOf(before?.data?.string("symbol") ?: "star.fill") }
    val stale = before != null && board.pages.find { it.id == before.id }?.data?.toString() != before.data.toString()
    PanelHeader(if (before == null) "New page" else "Edit page", nav::back, "Save",
        enabled = !stale && title.isNotBlank()) {
        val chosen = symbol.ifBlank { null }
        val updated = if (before == null) page(newId(), title.trim(), chosen)
        else FavoritePage(before.data.patch("name" to title.trim(), "symbol" to chosen))
        if (session.commit(board.putPage(updated))) nav.home()
    }
    FormBody {
        if (stale) Hint("This page was changed or removed. Reopen its latest version.", error = true)
        QuickField("Page name", title, limit = 60, placeholder = "Daily, Studio, Team") {
            title = it
            nav.dirty = true
        }
        SectionTitle("Page icon")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            FilterChip(selected = symbol.isEmpty(), onClick = { symbol = ""; nav.dirty = true },
                label = { Text("No icon") })
            for ((id, name) in pageSymbols) {
                FilterChip(selected = symbol == id, onClick = { symbol = id; nav.dirty = true },
                    label = { Text(name) }, leadingIcon = { Icon(symbolFor(id), null, Modifier.size(18.dp)) })
            }
        }
    }
}
