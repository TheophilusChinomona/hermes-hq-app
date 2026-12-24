package com.hqbot.android.clawcatalog

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun CatalogDirectoryView(navigation: CatalogNavigation) {
    val page = navigation.current
    val data = page.data
    val focus = LocalFocusManager.current
    val visible = remember(page, data, page.query, page.search, page.filter) {
        if (page.edited) emptyList() else data?.rows.orEmpty().filter {
            page.filter.includes(it) && (page.section.remote || it.card.matches(page.search))
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize()) {
        val columns = if (maxWidth >= 740.dp && LocalDensity.current.fontScale <= 1.25f) 2 else 1
        val groups = remember(visible, columns) { visible.chunked(columns) }
        LazyColumn(
            state = page.scroll, modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item("owner") { CatalogOwnerLine(navigation, page) }
            navigation.outcome?.let { result ->
                item("result") {
                    CatalogGroup {
                        navigation.receipt?.let { CatalogHeading(it) }
                        CatalogNotice(result.message, error = result != CatalogOutcome.Verified && result != CatalogOutcome.Restart)
                        if (result != CatalogOutcome.Unknown) {
                            TextButton(onClick = navigation::dismissOutcome) { Text("Dismiss") }
                        }
                    }
                }
            }
            if (navigation.sections.size > 1) item("sections") {
                CatalogChoices {
                    navigation.sections.forEach { section ->
                        FilterChip(selected = section == page.section, onClick = {
                            focus.clearFocus()
                            navigation.section(section)
                        }, label = { Text(section.title) })
                    }
                }
            }
            item("search") { key(page) { DirectorySearch(page) } }
            item("filters") { key(page) { DirectoryFilters(page) } }
            if (!page.edited) {
                page.problem?.let { issue -> item("problem") { CatalogProblemView(issue, page::refresh) } }
                data?.note?.let { note -> item("notice") { CatalogNote(note) } }
            }
            when {
                !page.valid -> item("invalid") { CatalogNotice(CatalogProblem.Search.message, error = true) }
                page.edited -> item("prompt") { CatalogNote("Choose Search to send these words to the gateway.") }
                else -> {
                    if (page.loading) item("loading") {
                        CatalogNotice(if (data == null) "Loading ${page.section.title.lowercase()}…" else "Refreshing…")
                    }
                    if (data != null) {
                        item("count") { CatalogHeading("${page.resultLabel()} · ${visible.size}") }
                        if (visible.isEmpty() && !page.loading && page.problem == null) item("empty") {
                            CatalogEmpty(navigation, page)
                        }
                        items(groups, key = { "row-${it.first().card.id}" }) { group ->
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                group.forEach { entry ->
                                    Box(Modifier.weight(1f)) {
                                        DirectoryCard(entry, navigation.selected?.entry == entry) {
                                            focus.clearFocus()
                                            navigation.open(entry)
                                        }
                                    }
                                }
                                if (group.size < columns) Spacer(Modifier.weight(1f))
                            }
                        }
                        if (data.nextCursor != null) item("next") {
                            OutlinedButton(onClick = page::more, enabled = !page.loading,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)) {
                                Text("Show more plugins")
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun CatalogOwnerLine(navigation: CatalogNavigation, page: CatalogListState) {
    val owner = navigation.reader.owner
    val label = when (page.section) {
        CatalogSection.Catalog, CatalogSection.Plugins -> "All agents on this gateway"
        CatalogSection.Library -> "Personal and team skills"
        else -> "Agent · ${owner.profile}"
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        navigation.lookupTitle?.let { title ->
            IconButton(onClick = navigation::returnFromLookup) {
                Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back to $title")
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = MaterialTheme.typography.titleSmall)
            CatalogNote(if (page.section.route == PLUGINS_ROUTE || page.section == CatalogSection.Library)
                "${owner.accountLabel} · Current agent ${owner.profile}" else owner.accountLabel)
            if (owner.sample) CatalogNote("Sample data · Changes last until you leave this page.")
            else if (owner.readOnly) CatalogNote("Read-only gateway")
        }
        IconButton(onClick = page::refresh, enabled = !page.loading && page.valid && !page.edited) {
            Icon(Icons.Outlined.Refresh, "Refresh ${page.section.title}")
        }
    }
}

@Composable
private fun DirectorySearch(page: CatalogListState) {
    val focus = LocalFocusManager.current
    val request = remember { FocusRequester() }
    val generation = page.focusRequest
    LaunchedEffect(generation) {
        if (generation > 0) {
            request.requestFocus()
            page.focused()
        }
    }
    fun search() {
        if (!page.valid) return
        focus.clearFocus()
        if (page.section.remote) page.runQuery()
    }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        OutlinedTextField(
            value = page.search, onValueChange = { page.search(it) }, singleLine = true,
            label = { Text(page.section.searchLabel) }, isError = !page.valid,
            modifier = Modifier.weight(1f).focusRequester(request),
            leadingIcon = if (!page.section.remote) {
                { Icon(Icons.Outlined.Search, contentDescription = null) }
            } else null,
            trailingIcon = if (page.search.isNotEmpty()) {
                { IconButton(onClick = { page.search("") }) { Icon(Icons.Outlined.Close, "Clear search") } }
            } else null,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
            keyboardActions = KeyboardActions(onSearch = { search() }),
        )
        if (page.section.remote) {
            FilledIconButton(onClick = { search() }, enabled = page.valid && (!page.loading || page.edited),
                modifier = Modifier.size(48.dp)) {
                Icon(Icons.Outlined.Search, page.section.searchLabel)
            }
        }
    }
}

@Composable
private fun CatalogChoices(content: @Composable RowScope.() -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).selectableGroup(),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        content = content)
}

@Composable
private fun DirectoryFilters(page: CatalogListState) {
    val data = page.data
    when (page.section) {
        CatalogSection.Catalog -> CatalogChoices {
            CollectionFilter.entries.forEach { choice ->
                FilterChip(
                    selected = page.query.collection == choice && page.query.category == null,
                    enabled = page.valid && !page.edited,
                    onClick = { page.runQuery(page.query.copy(collection = choice, category = null)) },
                    label = { Text(choice.label) },
                )
            }
            data?.categories.orEmpty().forEach { (id, label) ->
                FilterChip(selected = page.query.category == id, enabled = page.valid && !page.edited,
                    onClick = {
                        page.runQuery(page.query.copy(collection = CollectionFilter.All,
                            category = id.takeUnless { it == page.query.category }))
                    }, label = { Text(label) })
            }
        }
        CatalogSection.Library -> CatalogChoices {
            LibraryScope.entries.forEach { choice ->
                FilterChip(selected = page.query.scope == choice,
                    onClick = { page.runQuery(page.query.copy(scope = choice)) }, label = { Text(choice.label) })
            }
        }
        CatalogSection.Skills, CatalogSection.Plugins -> CatalogChoices {
            page.filters.forEach { choice ->
                val count = remember(data, choice) { data?.rows?.count(choice::includes) }
                FilterChip(selected = page.filter == choice, onClick = { page.filter(choice) },
                    label = { Text(if (count == null) choice.label else "${choice.label} · $count") })
            }
        }
        else -> Unit
    }
}

private fun CatalogListState.resultLabel(): String = when (section) {
    CatalogSection.ClawHub -> if (query.term.isEmpty()) "Featured skills" else "Matching skills"
    CatalogSection.Catalog -> data?.categories?.find { it.first == query.category }?.second
        ?: if (query.collection == CollectionFilter.All) "Plugins" else query.collection.label
    CatalogSection.Library -> "${query.scope.label} skills"
    CatalogSection.Tools -> "Tools"
    CatalogSection.Skills -> if (filter == DirectoryFilter.All) "Installed skills" else filter.label
    CatalogSection.Plugins -> if (filter == DirectoryFilter.All) "Gateway plugins" else filter.label
}

@Composable
private fun CatalogEmpty(navigation: CatalogNavigation, page: CatalogListState) {
    val section = page.section
    val hasFilters = page.filter != DirectoryFilter.All || page.query.category != null ||
        page.query.collection != CollectionFilter.All || page.query.scope != LibraryScope.All
    val catalog = when (section) {
        CatalogSection.Skills -> CatalogSection.ClawHub
        CatalogSection.Plugins -> CatalogSection.Catalog
        else -> null
    }
    CatalogGroup {
        CatalogHeading(when {
            page.search.isNotEmpty() || hasFilters -> "No matching results"
            section == CatalogSection.Skills -> "No installed skills"
            section == CatalogSection.Plugins -> "No plugins on this gateway"
            section == CatalogSection.Library -> "No library skills"
            section == CatalogSection.Tools -> "No tools were reported"
            else -> "No catalog results"
        })
        if (hasFilters) TextButton(onClick = {
            page.filter(DirectoryFilter.All)
            page.runQuery(CatalogQuery())
        }) { Text("Clear filters") }
        if (page.search.isNotEmpty()) TextButton(onClick = { page.search("") }) { Text("Clear search") }
        if (catalog != null && catalog in navigation.sections) {
            TextButton(onClick = { navigation.section(catalog) }) { Text("Browse ${catalog.title}") }
        } else if (section.remote && !hasFilters && page.search.isEmpty()) {
            CatalogNote("Try searching by name or publisher.")
        }
    }
}

@Composable
private fun DirectoryCard(entry: CatalogEntry, chosen: Boolean, open: () -> Unit) {
    val card = entry.card
    val colors = MaterialTheme.colorScheme
    val icon = when (entry) {
        is InstalledSkill -> Icons.Outlined.Description
        is HubSkill -> Icons.Outlined.Inventory2
        is LibrarySkill -> Icons.Outlined.MenuBook
        is CatalogTool -> Icons.Outlined.Build
        is GatewayPlugin, is ListedPlugin -> Icons.Outlined.Extension
    }
    Surface(
        shape = MaterialTheme.shapes.large,
        color = if (chosen) colors.secondaryContainer else colors.surfaceContainerLow,
        modifier = Modifier.fillMaxWidth().semantics(mergeDescendants = true) { selected = chosen }
            .clickable(onClickLabel = "Open details", role = Role.Button, onClick = open),
    ) {
        Row(Modifier.fillMaxWidth().heightIn(min = 64.dp).padding(14.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(icon, contentDescription = null, tint = colors.primary, modifier = Modifier.size(24.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(card.name, style = MaterialTheme.typography.titleMedium)
                val metadata = listOfNotNull(card.publisher, card.source, card.version).distinct().joinToString(" · ")
                CatalogNote(metadata)
                if (card.summary != null) {
                    Text(card.summary, style = MaterialTheme.typography.bodyMedium, maxLines = 2,
                        overflow = TextOverflow.Ellipsis)
                }
                Text(card.state, color = colors.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
            }
            Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = colors.onSurfaceVariant)
        }
    }
}
