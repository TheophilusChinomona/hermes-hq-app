package com.hqbot.android.notebooks

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Pass the root-relative [name], optionally including "#heading". [onLink] receives only a
 * canonical, decoded root-relative note route produced by [workspaceNoteLink]. Push that
 * route on the current Library stack and pass it back as the new name. Same-note jumps
 * stay here. Use [LocalNote] for a single document without a workspace grant.
 */
@Composable
fun LinkedNote(text: String, name: String, onLink: (String) -> Unit, onDraft: (String) -> Unit) {
    NotePanel(text, name, onLink, onDraft)
}

@Composable
fun LocalNote(text: String, name: String, onDraft: (String) -> Unit) {
    NotePanel(text, name, null, onDraft)
}

@Composable
private fun NotePanel(text: String, name: String, onLink: ((String) -> Unit)?, onDraft: (String) -> Unit) {
    key(name, text) {
        var document by remember { mutableStateOf<NoteDocument?>(null) }
        var problem by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(Unit) {
            try {
                document = withContext(Dispatchers.Default) {
                    val context = currentCoroutineContext()
                    readNote(name, text) { context.ensureActive() }
                }
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: TooLarge) {
                problem = "Choose a note up to 2 MB."
            } catch (_: Exception) {
                problem = "Choose a plain text or Markdown file."
            }
        }
        NotebookFrame(onDraft) { actions ->
            val note = document
            when {
                problem != null -> PreviewMessage("Can’t read this note", problem)
                note == null -> NotebookStatus("Reading note…")
                note.blocks.isEmpty() -> PreviewMessage("No readable text in this note")
                else -> ReadNote(note, name, onLink, actions)
            }
        }
    }
}

@Composable
private fun ReadNote(note: NoteDocument, name: String, onLink: ((String) -> Unit)?, actions: ViewerActions) {
    val list = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val field = remember { FocusRequester() }
    val focus = LocalFocusManager.current
    var entered by rememberSaveable { mutableStateOf(false) }
    var selected by rememberSaveable { mutableIntStateOf(-1) }
    var pendingFocus by remember { mutableIntStateOf(-1) }
    var headings by remember { mutableStateOf(false) }
    var source by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var match by remember { mutableIntStateOf(0) }
    val filter = query.trim()
    var matches by remember { mutableStateOf(emptyList<Int>()) }
    val path = remember(name) { notePath(name) }
    val closeSearch = {
        focus.clearFocus()
        search = false
        query = ""
    }
    val openSearch = {
        if (search) field.requestFocus()
        search = true
    }
    val closeLayer = { if (search) closeSearch() else source = false }
    BackHandler(enabled = search || source, onBack = closeLayer)

    fun jump(index: Int?) {
        if (index == null) {
            actions.announce("This heading is missing from the note.")
            return
        }
        closeSearch()
        source = false
        scope.launch {
            list.scrollToItem(index)
            selected = index
            pendingFocus = index
        }
    }
    fun follow(link: NoteLink) {
        val target = link.route.substringBefore('#')
        when {
            target != path -> onLink?.invoke(link.route)
            '#' !in link.route -> jump(0)
            else -> jump(note.findHeading(link.route.substringAfter('#')))
        }
    }
    fun navigateMatch(delta: Int) {
        if (matches.isEmpty()) return
        match = (match + delta).mod(matches.size)
        val index = matches[match]
        selected = index
        scope.launch { list.scrollToItem(index) }
    }
    LaunchedEffect(Unit) {
        if (!entered) {
            entered = true
            if ('#' in name) jump(note.findHeading(name.substringAfter('#')))
        }
    }
    LaunchedEffect(search) { if (search) field.requestFocus() }
    LaunchedEffect(filter, source) {
        matches = emptyList()
        if (filter.isNotEmpty()) {
            val raw = source
            matches = withContext(Dispatchers.Default) {
                val context = currentCoroutineContext()
                note.blocks.indices.filter { i ->
                    if (i % 128 == 0) context.ensureActive()
                    val block = note.blocks[i]
                    (if (raw) block.source else block.text).contains(filter, ignoreCase = true)
                }
            }
            match = 0
            if (matches.isNotEmpty()) {
                selected = matches.first()
                list.scrollToItem(selected)
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize().testTag("notebooks.note").findKeys(search || source, openSearch, closeLayer),
        contentAlignment = Alignment.TopCenter) {
        val compact = maxWidth < 420.dp || LocalDensity.current.fontScale > 1.3f
        val iconOnly = maxWidth < 300.dp || LocalDensity.current.fontScale > 1.3f
        Column(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                if (note.headings.isNotEmpty()) {
                    if (compact) NotebookButton(Icons.Outlined.List, "Jump to heading") { headings = true }
                    else TextButton(onClick = { headings = true }) {
                        Icon(Icons.Outlined.List, null)
                        Spacer(Modifier.width(6.dp))
                        Text("Headings")
                    }
                }
                NotebookButton(Icons.Outlined.Search, "Find in note", action = openSearch)
                if (extension(name.substringBefore('#')) != "txt") {
                    NotebookButton(if (source) Icons.Outlined.Article else Icons.Outlined.Code,
                        if (source) "Show preview" else "Show Markdown text") { source = !source }
                }
                Spacer(Modifier.weight(1f))
                val propose = {
                    val start = if (list.layoutInfo.visibleItemsInfo.any { it.index == selected }) selected
                        else list.firstVisibleItemIndex
                    actions.propose(note.excerpt(name, start))
                }
                if (iconOnly) {
                    NotebookButton(Icons.Outlined.AddComment, "Review excerpt", !source, propose)
                } else TextButton(onClick = propose, enabled = !source) { Text("Review excerpt") }
            }
            if (search) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    FindField("Find in note", query, field, { query = it }, closeSearch,
                        Modifier.weight(1f), submit = { navigateMatch(1) })
                    NotebookButton(Icons.Outlined.KeyboardArrowUp, "Previous match", matches.isNotEmpty()) { navigateMatch(-1) }
                    NotebookButton(Icons.Outlined.KeyboardArrowDown, "Next match", matches.isNotEmpty()) { navigateMatch(1) }
                }
                if (filter.isNotEmpty()) NotebookStatus(
                    if (matches.isEmpty()) "No matching paragraphs" else "Paragraph ${match + 1} of ${matches.size}"
                )
            }
            if (note.limited) NotebookStatus("This preview includes only the first part of the note or its links.")
            if (source) NotebookStatus("Markdown text · Links are inactive. Hidden content is omitted.")
            Surface(Modifier.fillMaxWidth().weight(1f), color = MaterialTheme.colorScheme.surfaceContainerLow,
                shape = RoundedCornerShape(16.dp)) {
                LazyColumn(Modifier.fillMaxSize(), state = list, contentPadding = PaddingValues(vertical = 12.dp)) {
                    items(note.blocks.size) { index ->
                        val block = note.blocks[index]
                        val requester = remember { FocusRequester() }
                        val current = index == selected
                        if (index == pendingFocus) LaunchedEffect(index) {
                            requester.requestFocus()
                            pendingFocus = -1
                        }
                        val paint = if (current) Modifier.background(MaterialTheme.colorScheme.secondaryContainer)
                            else Modifier
                        val target = if (block.level > 0 || index == 0) Modifier.focusRequester(requester).focusable()
                            else Modifier
                        Column(Modifier.fillMaxWidth().then(paint).then(target)
                            .padding(horizontal = 16.dp, vertical = 2.dp)) {
                            if (block.separated || (block.level > 0 && index > 0)) Spacer(Modifier.height(10.dp))
                            val singleLink = block.level == 0 && block.links.singleOrNull()?.label == block.text
                            if (source || !singleLink) {
                                val mono = source || block.code
                                val style = when {
                                    mono -> MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace)
                                    block.level == 1 -> MaterialTheme.typography.headlineSmall
                                    block.level > 0 -> MaterialTheme.typography.titleMedium
                                    else -> MaterialTheme.typography.bodyLarge
                                }
                                Text(highlighted(if (source) block.source else block.text, filter),
                                    modifier = if (block.level > 0 && !source) Modifier.semantics { heading() } else Modifier,
                                    style = style, fontWeight = if (block.level > 0 && !source) FontWeight.SemiBold else null,
                                    color = if (current) MaterialTheme.colorScheme.onSecondaryContainer
                                        else MaterialTheme.colorScheme.onSurface)
                            }
                            if (!source) block.links.forEach { link ->
                                val local = link.route.substringBefore('#') == path
                                val allowed = local || onLink != null
                                val targetLabel = if (local) "#" + link.route.substringAfter('#', "top") else link.route
                                Row(Modifier.fillMaxWidth().heightIn(min = 52.dp)
                                    .clickable(enabled = allowed, role = Role.Button,
                                        onClickLabel = if (local) "Jump to heading" else "Open linked note") { follow(link) }
                                    .padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                    val tint = if (allowed) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant
                                    Icon(if (local) Icons.Outlined.Tag else Icons.Outlined.Link, null, tint = tint,
                                        modifier = Modifier.size(20.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(highlighted(link.label, filter), style = MaterialTheme.typography.bodyMedium,
                                            color = tint, fontWeight = FontWeight.SemiBold)
                                        Text(if (allowed) targetLabel else "Open from Files to follow links",
                                            style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 2, overflow = TextOverflow.Ellipsis)
                                    }
                                    if (!local && allowed) Icon(Icons.Outlined.ChevronRight, null, tint = tint)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (headings) {
        val dismiss = { headings = false }
        AlertDialog(
            onDismissRequest = dismiss, modifier = Modifier.escapeTo(dismiss),
            title = { Text("Jump to heading") },
            text = {
                LazyColumn(Modifier.heightIn(max = 360.dp)) {
                    items(note.headings.size) { i ->
                        val index = note.headings[i]
                        val block = note.blocks[index]
                        Row(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                            .clickable(role = Role.Button) { dismiss(); jump(index) }
                            .padding(start = 10.dp * (block.level - 1).coerceIn(0, 3), top = 8.dp, bottom = 8.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Text(block.text, Modifier.weight(1f), maxLines = 3, overflow = TextOverflow.Ellipsis)
                            if (index == selected) Icon(Icons.Outlined.Check, "Selected")
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = dismiss) { Text("Close") } }
        )
    }
}
