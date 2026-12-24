package com.hqbot.android.compare

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Flight
import androidx.compose.material.icons.outlined.Hotel
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.ShoppingBag
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp

@Composable
internal fun ComparisonIntro(card: ComparisonCard, demo: Boolean, heading: Boolean = true) {
    val content = card.content
    if (heading) Heading(comparisonTitle(card.route))
    if (demo) Secondary("Fictional comparison · No live prices")
    if (content.context.isNotEmpty()) Text(content.context, style = MaterialTheme.typography.titleSmall)
    Secondary(content.note)
    if (content.relaxed.isNotEmpty()) {
        Surface(
            shape = MaterialTheme.shapes.medium,
            color = MaterialTheme.colorScheme.tertiaryContainer,
            contentColor = MaterialTheme.colorScheme.onTertiaryContainer,
        ) {
            Text(
                "No exact match. The search relaxed these filters — ${content.relaxed.joinToString(", ")}.",
                Modifier.padding(12.dp).testTag("flights.relaxed"),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

@Composable
internal fun CompactChoices(
    card: ComparisonCard,
    session: ComparisonSession,
    localPhotos: Map<String, ImageBitmap>,
    open: (Choice) -> Unit,
) {
    val items = card.content.items
    val limit = when (card.route) {
        ComparisonRoutes.FLIGHTS -> 4
        ComparisonRoutes.SHOPPING -> if (items.size > 8) 5 else items.size
        else -> items.size
    }
    var expanded by remember { mutableStateOf(false) }
    val carousel = when (card.route) {
        ComparisonRoutes.SHOPPING -> items.size in 2..8
        ComparisonRoutes.HOTELS -> items.size > 1
        else -> false
    }
    if (carousel) {
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val width = if (items.size == 2 && maxWidth >= 460.dp) (maxWidth - 10.dp) / 2
                else (maxWidth * 0.85f).coerceIn(140.dp, 280.dp)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                items.forEachIndexed { index, item ->
                    ChoiceTile(card, item, index, session, localPhotos, Modifier.width(width)) { open(item) }
                }
            }
        }
    } else {
        items.take(if (expanded) items.size else limit).forEachIndexed { index, item ->
            ChoiceTile(card, item, index, session, localPhotos, Modifier.fillMaxWidth()) { open(item) }
        }
    }
    if (items.size > limit) {
        TextButton(
            onClick = { expanded = !expanded },
            modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("${card.route}.expand"),
        ) { Text(if (expanded) "Show less" else "Show ${items.size - limit} more") }
    }
}

@Composable
internal fun ComparisonResults(
    card: ComparisonCard,
    session: ComparisonSession,
    onDraft: (String) -> Boolean,
    localPhotos: Map<String, ImageBitmap>,
) {
    val content = card.content
    val filters = remember(content) { content.filters() }
    val sorts = remember(content) { content.sorts() }
    var query by remember(card.key) { mutableStateOf("") }
    var selected by remember(card.key) { mutableStateOf(emptySet<Filter>()) }
    var sort by remember(card.key) { mutableStateOf(Sort.ORIGINAL) }
    var table by remember(card.key) { mutableStateOf(false) }
    var detailId by remember(card.key) { mutableStateOf<String?>(null) }
    val results = remember(content, query, selected, sort) { content.results(query, selected, sort) }
    val focus = LocalFocusManager.current
    val canReset = query.isNotEmpty() || selected.isNotEmpty() || sort != Sort.ORIGINAL
    fun reset() {
        query = ""
        selected = emptySet()
        sort = Sort.ORIGINAL
        focus.clearFocus()
    }
    fun back() {
        when {
            detailId != null -> detailId = null
            table -> table = false
            else -> reset()
        }
    }
    BackHandler(enabled = detailId != null || canReset || table, onBack = ::back)
    PageColumn(card.route, Modifier.onPreviewKeyEvent {
        if (it.type == KeyEventType.KeyUp && it.key == Key.Escape && (canReset || table)) {
            back()
            true
        } else false
    }) {
        ComparisonIntro(card, session.demo, heading = false)
        if (content.items.size > 1) {
            OutlinedTextField(
                value = query, singleLine = true,
                onValueChange = { if (it.length <= 96) query = it },
                label = { Text("Search ${comparisonTitle(card.route).lowercase()}") },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) { Icon(Icons.Outlined.Close, "Clear search") }
                    }
                },
                modifier = Modifier.fillMaxWidth().testTag("${card.route}.search"),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            )
            if (filters.isNotEmpty()) {
                ChipGroup {
                    for (filter in filters) {
                        FilterChip(
                            selected = filter in selected, onClick = { selected = selected.toggle(filter) },
                            label = { Text(filter.label) },
                            modifier = Modifier.testTag("${card.route}.filter.${filter.name.lowercase()}"),
                        )
                    }
                }
            }
            ChipGroup {
                if (sorts.size > 1) SortMenu(sorts, sort) { sort = it }
                FilterChip(
                    selected = table, enabled = table || results.size > 1,
                    onClick = { table = !table }, label = { Text("Side by side") },
                    modifier = Modifier.testTag("${card.route}.table"),
                )
                if (canReset) TextButton(onClick = ::reset) { Text("Reset") }
            }
            Secondary("${results.size} of ${content.items.size} options", announce = true)
        }
        when {
            results.isEmpty() -> Group("No matching options") {
                Text("Try a different name or remove a filter.")
                OutlinedButton(onClick = ::reset) { Text("Show all") }
            }
            table && results.size > 1 -> ComparisonTable(results) { detailId = it.id }
            else -> ChoiceGrid(card, results, session, localPhotos) {
                focus.clearFocus()
                detailId = it.id
            }
        }
        if (results.isNotEmpty()) Suggestions(session, card, onDraft)
    }
    content.items.firstOrNull { it.id == detailId }?.let { item ->
        ComparisonOverlay(comparisonTitle(card.route), close = { detailId = null }) {
            PageColumn(card.route) {
                ChoiceDetails(card, item, session, onDraft, localPhotos)
            }
        }
    }
}

@Composable
private fun SortMenu(options: List<Sort>, current: Sort, choose: (Sort) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        TextButton(onClick = { open = true }, modifier = Modifier.testTag("comparison.sort")) {
            Text("Sort · ${current.label}")
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            for (option in options) {
                DropdownMenuItem(
                    text = { Text(option.label) },
                    trailingIcon = { if (current == option) Text("✓") },
                    onClick = { choose(option); open = false },
                )
            }
        }
    }
}

@Composable
private fun ChoiceGrid(
    card: ComparisonCard,
    results: List<Choice>,
    session: ComparisonSession,
    localPhotos: Map<String, ImageBitmap>,
    open: (Choice) -> Unit,
) {
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val fontScale = LocalDensity.current.fontScale
        val columns = if (maxWidth >= 600.dp * fontScale.coerceAtLeast(1f) && results.size > 1) 2 else 1
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (row in results.chunked(columns)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (item in row) {
                        key(item.id) {
                            ChoiceTile(card, item, card.content.items.indexOf(item), session, localPhotos, Modifier.weight(1f)) {
                                open(item)
                            }
                        }
                    }
                    if (columns == 2 && row.size == 1) Spacer(Modifier.weight(1f))
                }
            }
        }
    }
}

@Composable
private fun ChoiceTile(
    card: ComparisonCard,
    item: Choice,
    index: Int,
    session: ComparisonSession,
    localPhotos: Map<String, ImageBitmap>,
    modifier: Modifier,
    open: () -> Unit,
) {
    OutlinedCard(
        onClick = open,
        modifier = modifier.testTag("${card.route}.item.$index"),
    ) {
        val art = artworkFor(item, session.demo, localPhotos).firstOrNull()
        if (art != null) {
            ComparisonArt(art, item.title, Modifier.fillMaxWidth().height(128.dp))
        }
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (art == null) {
                    val icon = when (item.kind) {
                        is Kind.Flight -> Icons.Outlined.Flight
                        is Kind.Hotel -> Icons.Outlined.Hotel
                        else -> Icons.Outlined.ShoppingBag
                    }
                    Icon(icon, null, tint = MaterialTheme.colorScheme.primary)
                }
                Text(item.title, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                Icon(Icons.AutoMirrored.Outlined.ArrowForward, "View details", Modifier.size(18.dp))
            }
            if (item.badge.isNotEmpty()) Text(item.badge, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelLarge)
            Secondary(item.description)
            val flight = item.kind as? Kind.Flight
            if (flight != null) Secondary(joined(flight.cabin, flight.fareTier))
            if (item.rating != null) Secondary("Rating · ${item.ratingLabel}")
            Price(item)
            Secondary(session.read().receipt(card, item, sample = session.demo))
        }
    }
}

@Composable
internal fun Price(item: Choice) {
    if (item.priceLabel.isNotBlank()) Text(item.priceLabel, style = MaterialTheme.typography.titleMedium)
    else Secondary("Price not provided")
    item.quote.was?.let {
        val unit = if (item.kind is Kind.Hotel) " nightly" else ""
        Text(
            "Previously ${item.quote.price(it)}$unit", textDecoration = TextDecoration.LineThrough,
            color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
        )
    }
}

@Composable
private fun ComparisonTable(items: List<Choice>, open: (Choice) -> Unit) {
    val rows = remember(items) { items.map { it.facts() } }
    val fields = rows.flatten().map { it.label }.distinct()
    Secondary("Scroll sideways to compare. Choose a heading for details.")
    Column(Modifier.horizontalScroll(rememberScrollState())) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items.forEach { item ->
                OutlinedButton(onClick = { open(item) }, modifier = Modifier.width(188.dp).heightIn(min = 48.dp)) {
                    Text(if (item.kind is Kind.Flight) item.kind.carrier else item.title)
                }
            }
        }
        fun values(label: String): List<String> = when (label) {
            "Quoted price" -> items.map { it.priceLabel }
            "Rating" -> items.map { it.ratingLabel }
            "Things to note" -> items.map { it.caution.joinToString(" · ") }
            else -> rows.map { facts -> facts.filter { it.label == label }.joinToString(" · ") { it.text } }
        }
        for (label in (listOf("Quoted price", "Rating") + fields + "Things to note").distinct()) {
            val cells = values(label)
            if (cells.all { it.isBlank() }) continue
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                cells.forEachIndexed { index, value ->
                    val item = items[index]
                    val name = (item.kind as? Kind.Flight)?.carrier ?: item.title
                    val text = value.ifBlank { "Not provided" }
                    Column(
                        Modifier.width(188.dp).padding(vertical = 10.dp)
                            .semantics(mergeDescendants = true) { contentDescription = "$name, $label, $text" },
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Secondary(label)
                        Text(text)
                    }
                }
            }
        }
    }
}
