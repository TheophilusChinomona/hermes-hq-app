package com.hqbot.android.pluginpages

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.outlined.ArrowDropDown
import androidx.compose.material.icons.outlined.BarChart
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Clear
import androidx.compose.material.icons.outlined.Dashboard
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Folder
import androidx.compose.material.icons.outlined.MenuBook
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WbSunny
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.hqbot.android.HqApi
import kotlinx.coroutines.flow.MutableStateFlow

/** Empty destination opens the directory. Pass PluginPageLink.destination unchanged for a specific Bot. */
@Composable
fun PluginPages(api: HqApi, destination: String, onDraft: (String) -> Unit, onClose: () -> Unit,
                onSelectPage: ((PluginPageLink) -> Unit)? = null, isCurrent: () -> Boolean = { false }) {
    val scope = api.pageScope()
    key(api, scope, destination) {
        val reader = remember { api.pageReader() }
        val selection = remember { MutableStateFlow(destination) }
        val selected by selection.collectAsState()
        val reading = remember(selected) { PageReadingState() }
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        val focus = LocalFocusManager.current
        var refresh by remember { mutableIntStateOf(0) }
        var view by remember(lifecycle, refresh) { mutableStateOf<PageSnapshot?>(null) }
        var query by remember { mutableStateOf("") }
        var listState by remember { mutableStateOf(LazyListState()) }

        LaunchedEffect(lifecycle, refresh) {
            lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
                try {
                    reader.observe(scope, selection) { view = it }
                } finally {
                    view = null
                }
            }
        }

        fun choose(page: PluginPageLink) {
            focus.clearFocus()
            if (scope == reader.current()) {
                if (onSelectPage == null) selection.value = page.destination else onSelectPage(page)
            }
        }
        fun back() {
            focus.clearFocus()
            if (destination.isEmpty() && selection.value.isNotEmpty()) selection.value = ""
            else onClose()
        }
        fun reload() {
            focus.clearFocus()
            refresh++
        }

        BackHandler { back() }
        Box(
            Modifier.fillMaxSize().onPreviewKeyEvent { event ->
                when {
                    event.key == Key.Escape && event.type == KeyEventType.KeyUp -> {
                        when {
                            selected.isNotEmpty() && reading.query.isNotEmpty() -> reading.query = ""
                            selected.isEmpty() && query.isNotEmpty() -> {
                                query = ""
                                listState = LazyListState()
                            }
                            else -> back()
                        }
                        true
                    }
                    else -> false
                }
            },
            contentAlignment = Alignment.TopCenter,
        ) {
            val state = view
            val directory = state?.directory
            val page = directory?.resolve(selected)
            val modifier = Modifier.widthIn(max = 760.dp).fillMaxSize()
            when {
                directory == null -> PageLoading("Finding plugin pages…")
                selected.isEmpty() -> PageDirectory(
                    directory, query, listState, modifier,
                    onQuery = { query = it; listState = LazyListState() },
                    onOpen = ::choose, onRefresh = ::reload,
                )
                page == null -> {
                    val owner = scope.profileOf(selected)
                    val issue = directory.problem ?: owner?.let { directory.issues[it] } ?: PluginPageIssue.CHANGED
                    LazyColumn(modifier, contentPadding = PaddingValues(16.dp)) {
                        item { PageNotice(issue, onRetry = ::reload) }
                        item { TextButton(onClick = ::back) { Text(if (destination.isEmpty()) "Plugin pages" else "Close") } }
                    }
                }
                else -> key(selected) {
                    val owners = directory.pages.filter { it.plugin == page.plugin }
                    Column(modifier) {
                        PageControls(page, owners, ::choose, if (onSelectPage == null) ::back else null, ::reload)
                        // Never paint an earlier selection while collectLatest cancels its request.
                        val content = state?.takeIf { it.destination == selected }?.content
                        val manifest = directory.manifests.singleOrNull { it.link == page && it.dashboard && !api.demo }
                        var interactive by remember(manifest, refresh) { mutableStateOf(false) }
                        if (manifest != null && interactive) {
                            DashboardPanel(api, manifest, current = {
                                interactive && isCurrent() && selection.value == page.destination &&
                                    directory.isCurrent(api) && view?.directory === directory
                            }, close = { interactive = false })
                            return@Column
                        }
                        if (manifest != null && content != null &&
                            (content !is PageRead.Problem || content.issue == PluginPageIssue.UNSUPPORTED)) {
                            DashboardEntry(page, api.readOnly) { if (isCurrent()) interactive = true }
                            if (page.preview == PluginPagePreview.UNSUPPORTED) return@Column
                        }
                        val question = directory.questionFor(page.destination)
                        PageBody(page, content, reading, onRetry = ::reload,
                            showTitle = selected != destination || onSelectPage == null,
                            onQuestion = question?.let { text ->
                            {
                                if (selection.value == page.destination && directory.isCurrent(api)) onDraft(text)
                            }
                        })
                    }
                }
            }
        }
    }
}

@Composable
private fun PageDirectory(
    directory: PluginPageDirectory,
    query: String,
    listState: LazyListState,
    modifier: Modifier,
    onQuery: (String) -> Unit,
    onOpen: (PluginPageLink) -> Unit,
    onRefresh: () -> Unit,
) {
    val matches = remember(directory, query) { directory.filteredMore(query) }
    Column(modifier) {
        Row(Modifier.padding(start = 16.dp, end = 4.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            PageSearch(query, onQuery, "Search plugin pages", Modifier.weight(1f)) {
                matches.firstOrNull()?.let { onOpen(it.primary) }
            }
            ReloadPage("Refresh plugin pages", onRefresh)
        }
        LazyColumn(state = listState, contentPadding = PaddingValues(bottom = 24.dp)) {
            directory.problem?.let { item { PageNotice(it, onRetry = onRefresh) } }
            items(matches, key = { it.primary.destination }) { group ->
                val page = group.primary
                val firstMatch = query.isNotBlank() && group == matches.first()
                val botNames = when (group.owners.size) {
                    1 -> page.bot
                    2 -> "${page.bot} · Also on ${group.owners.first { it != page }.bot}"
                    else -> "${page.bot} · ${group.owners.size} Bots"
                }
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 64.dp)
                        .clickable(role = Role.Button, onClickLabel = "Open for ${page.bot}") { onOpen(page) }
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(pageSymbol(page.icon), null, Modifier.size(22.dp), tint = MaterialTheme.colorScheme.primary)
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        Text(page.title, style = MaterialTheme.typography.titleMedium,
                            color = if (firstMatch) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurface)
                        Text("$botNames · ${page.plugin}", style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant)
                        if (page.preview == PluginPagePreview.UNSUPPORTED) {
                            Text(if (directory.scope.demo) "Preview unavailable" else "Interactive dashboard", style = MaterialTheme.typography.labelMedium)
                        }
                        if (page.description.isNotEmpty()) {
                            Text(page.description, style = MaterialTheme.typography.bodyMedium,
                                color = MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    Icon(Icons.AutoMirrored.Outlined.KeyboardArrowRight, null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                HorizontalDivider(Modifier.padding(start = 50.dp))
            }
            if (matches.isEmpty() && directory.problem == null) {
                when {
                    directory.pages.isNotEmpty() -> item {
                        Column(Modifier.padding(16.dp)) {
                            Text("No matching pages.", style = MaterialTheme.typography.titleMedium)
                            TextButton(onClick = { onQuery("") }) { Text("Clear search") }
                        }
                    }
                    directory.issues.isEmpty() -> item {
                        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text("No plugin pages", style = MaterialTheme.typography.titleMedium)
                            Text("None of your Bots has a visible plugin page. Refresh after a page becomes available.")
                        }
                    }
                }
            }
            if (directory.issues.isNotEmpty()) {
                directory.issues.entries.groupBy({ it.value }, { directory.scope.bot(it.key) }).forEach { (issue, bots) ->
                    item { PageNotice(issue, bots.joinToString(", "), onRefresh) }
                }
            }
        }
    }
}

private fun pageSymbol(name: String) = when (name.lowercase().replace("-", "").replace("_", "")) {
    "book", "bookopen", "library", "notebook", "notebookpen", "database" -> Icons.Outlined.MenuBook
    "file", "filetext" -> Icons.Outlined.Description
    "barchart", "barchart3", "chartcolumn", "activity" -> Icons.Outlined.BarChart
    "folder" -> Icons.Outlined.Folder
    "sun", "sunrise" -> Icons.Outlined.WbSunny
    else -> Icons.Outlined.Dashboard
}

@Composable
private fun PageControls(
    page: PluginPageLink,
    owners: List<PluginPageLink>,
    onSelect: (PluginPageLink) -> Unit,
    onBack: (() -> Unit)?,
    onRefresh: () -> Unit,
) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (onBack != null) IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, "Back") }
        Box(Modifier.weight(1f)) {
            if (owners.size > 1) {
                var expanded by remember { mutableStateOf(false) }
                TextButton(onClick = { expanded = true }) {
                    Text(page.bot, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
                    Icon(Icons.Outlined.ArrowDropDown, "Choose Bot")
                }
                DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                    owners.forEach { owner ->
                        val active = owner.destination == page.destination
                        DropdownMenuItem(
                            text = { Text(owner.bot) },
                            modifier = Modifier.semantics { selected = active },
                            trailingIcon = { if (active) Icon(Icons.Outlined.Check, null) },
                            onClick = { expanded = false; if (!active) onSelect(owner) },
                        )
                    }
                }
            } else Text(page.bot, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.MiddleEllipsis)
        }
        ReloadPage("Reload ${page.title} for ${page.bot}", onRefresh)
    }
}

@Composable
private fun ReloadPage(label: String, reload: () -> Unit) {
    IconButton(onClick = reload) { Icon(Icons.Outlined.Refresh, label) }
}

@Composable
internal fun PageSearch(
    query: String,
    change: (String) -> Unit,
    label: String,
    modifier: Modifier,
    search: () -> Unit,
) {
    OutlinedTextField(
        value = query,
        onValueChange = { change(it.take(200)) },
        label = { Text(label) },
        modifier = modifier,
        singleLine = true,
        leadingIcon = { Icon(Icons.Outlined.Search, null) },
        trailingIcon = {
            if (query.isNotEmpty()) IconButton(onClick = { change("") }) { Icon(Icons.Outlined.Clear, "Clear search") }
        },
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(onSearch = { search() }),
    )
}

@Composable
internal fun PageLoading(label: String) {
    Column(Modifier.padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(label)
        LinearProgressIndicator(Modifier.fillMaxWidth())
    }
}

@Composable
internal fun PageNotice(issue: PluginPageIssue, bots: String? = null, onRetry: () -> Unit) {
    val message = when (issue) {
        PluginPageIssue.UNAVAILABLE -> "This gateway doesn’t offer the requested page. Check the connection and available plugins."
        PluginPageIssue.FAILED -> "Couldn’t read the page. Check your connection and access to this Bot."
        PluginPageIssue.TIMEOUT -> "The gateway took too long to respond."
        PluginPageIssue.INVALID -> "The gateway returned unreadable or mismatched page data."
        PluginPageIssue.CONFLICT -> "Several pages use the same plugin name. Check the installed plugins."
        PluginPageIssue.CHANGED -> "This page changed or is no longer available for the selected Bot and gateway."
        PluginPageIssue.UNSUPPORTED -> "There’s no readable preview for this page."
        PluginPageIssue.TOO_LARGE -> "This page is too large to preview on this device."
    }
    Column(Modifier.padding(16.dp).semantics { liveRegion = LiveRegionMode.Polite },
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(bots ?: if (issue == PluginPageIssue.UNSUPPORTED) "Preview unavailable" else "Page unavailable",
            style = MaterialTheme.typography.titleMedium)
        Text(message, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (issue != PluginPageIssue.UNSUPPORTED && issue != PluginPageIssue.TOO_LARGE) {
            TextButton(onClick = onRetry) { Text("Try again") }
        }
    }
}
