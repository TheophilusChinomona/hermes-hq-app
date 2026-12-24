package com.hqbot.android.about

import android.content.res.AssetManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowForwardIos
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.InputMode
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalInputModeManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.dp
import java.io.InputStreamReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private fun AssetManager.readBundled(path: String): String = open(path).use { stream ->
    // Reject malformed UTF-8 rather than silently substituting characters in a notice.
    InputStreamReader(stream, Charsets.UTF_8.newDecoder()).buffered().readText()
}

@Composable
private fun NoticeLoading(message: String, onBack: () -> Unit, retry: (() -> Unit)? = null) {
    BackHandler(onBack = onBack)
    Column(Modifier.widthIn(max = 680.dp).fillMaxWidth().aboutKeys(onBack)
        .verticalScroll(rememberScrollState()).padding(16.dp)) {
        AboutStatus(message, error = retry != null)
        if (retry != null) TextButton(onClick = retry) { Text("Try again") }
    }
}

@Composable
internal fun LicensesPage(title: String, demo: Boolean, onClose: () -> Unit) {
    val assets = LocalContext.current.assets
    val list = rememberAboutListState()
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    var returnTo by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    var catalog by remember(assets, attempt) { mutableStateOf<NoticeIndex?>(null) }
    var failed by remember(assets, attempt) { mutableStateOf(false) }
    LaunchedEffect(assets, attempt) {
        val loaded = withContext(Dispatchers.IO) { readNoticeIndex(com.hqbot.android.BuildConfig.HQ_FIREBASE, assets::readBundled) }
        catalog = loaded
        failed = loaded == null
    }

    val index = catalog
    if (index == null) {
        // Don't mount the list with placeholder rows and lose its restored scroll position.
        val back: () -> Unit = { if (selected == null) onClose() else selected = null }
        if (failed) NoticeLoading("Couldn’t load the bundled licenses.", back) { attempt++ }
        else NoticeLoading("Loading licenses…", back)
        return
    }
    val library = index.libraries.firstOrNull { it.id == selected }
    if (library != null) {
        key(library.id) {
            NoticePage(library, demo, assets) {
                returnTo = library.id
                selected = null
            }
        }
        return
    }

    val focus = LocalFocusManager.current
    AboutList(title, "Search licenses", onClose, list, focusOnEntry = returnTo == null) { filter ->
        val results = index.libraries.filter { it.matches(filter) }
        item {
            when {
                index.libraries.isEmpty() -> AboutStatus("No readable license entries are bundled with this build.")
                results.isEmpty() -> AboutStatus("No matches. Try a library name, version or license.")
                filter.active -> AboutStatus(if (results.size == 1) "1 library" else "${results.size} libraries")
                else -> AboutStatus("Choose a library to read its Android notices offline.")
            }
            if (index.skippedRows) AboutStatus("Some library entries couldn’t be read.", error = true)
        }
        items(results, key = { it.id }) { row ->
            LibraryRow(row, restoreFocus = returnTo == row.id, onRestored = { returnTo = null }) {
                focus.clearFocus()
                selected = row.id
            }
        }
    }
}

@Composable
private fun LibraryRow(notice: LibraryNotice, restoreFocus: Boolean, onRestored: () -> Unit, open: () -> Unit) {
    val requester = remember { FocusRequester() }
    val input = LocalInputModeManager.current
    LaunchedEffect(restoreFocus) {
        if (restoreFocus) {
            if (input.inputMode == InputMode.Keyboard) requester.requestFocus()
            onRestored()
        }
    }
    Row(
        Modifier.fillMaxWidth().heightIn(min = 56.dp).focusRequester(requester)
            .testTag("license-row-${notice.id}")
            .clickable(role = Role.Button, onClickLabel = "Read notices", onClick = open)
            .padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(notice.title, style = MaterialTheme.typography.titleMedium)
            if (notice.meta.isNotEmpty()) Text(notice.meta, style = MaterialTheme.typography.bodyMedium)
            if (notice.artifact != notice.title) Text(
                notice.artifact, style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Icon(Icons.AutoMirrored.Outlined.ArrowForwardIos, null, Modifier.size(16.dp),
            tint = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    HorizontalDivider()
}

@Composable
private fun NoticePage(library: LibraryNotice, demo: Boolean, assets: AssetManager, onBack: () -> Unit) {
    val state = rememberAboutListState()
    var attempt by remember { mutableIntStateOf(0) }
    val parts by produceState<List<NoticePart>?>(null, assets, library, attempt) {
        value = null
        value = withContext(Dispatchers.IO) { readNoticeText(library, assets::readBundled) }
    }
    val text = parts
    if (text == null) {
        NoticeLoading("Loading notices…", onBack)
        return
    }
    AboutList(library.title, "Find in notice", onBack, state) { filter ->
        item {
            Column(Modifier.fillMaxWidth().padding(bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(library.title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                if (library.meta.isNotEmpty()) Text(library.meta, style = MaterialTheme.typography.titleSmall)
                if (library.artifact != library.title) Text(library.artifact,
                    style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
        if (library.incomplete) item {
            val message = if (library.files.isEmpty()) "This build has no readable notice file for this library."
                else "Some notice text is missing from this build."
            AboutStatus(message, error = true)
        }
        noticeBody(text, filter)
        if (text.any { it.unavailable }) item {
            TextButton(onClick = { attempt++ }) { Text("Try again") }
        }
        library.source?.let { page -> item { OfficialPageRow(page, demo) } }
        item { TextButton(onClick = onBack) { Text("Back to licenses") } }
    }
}

private fun LazyListScope.noticeBody(parts: List<NoticePart>, filter: AboutQuery) {
    val shown = parts.map { it.matching(filter) }
    if (filter.active) {
        val count = shown.sumOf { it.paragraphs.size }
        item {
            AboutStatus(when (count) {
                0 -> "No matching paragraphs. Try another search."
                1 -> "1 matching paragraph. Clear search to see all text."
                else -> "$count matching paragraphs. Clear search to see all text."
            })
        }
    }
    shown.forEach { part ->
        if (parts.size > 1 && (part.unavailable || part.paragraphs.isNotEmpty())) item {
            AboutHeading("Notice ${part.number} of ${parts.size}")
        }
        if (part.unavailable) item { AboutStatus("Couldn’t read this bundled notice.", error = true) }
        items(part.paragraphs) { paragraph ->
            NoticeParagraph(paragraph, filter)
        }
    }
}

@Composable
private fun NoticeParagraph(paragraph: String, filter: AboutQuery) {
    val colors = MaterialTheme.colorScheme
    val match = SpanStyle(color = colors.onTertiaryContainer, background = colors.tertiaryContainer)
    val text = remember(paragraph, filter, match) {
        buildAnnotatedString {
            append(paragraph)
            for (word in filter.words) {
                var start = paragraph.indexOf(word, ignoreCase = true)
                while (start >= 0) {
                    val end = start + word.length
                    addStyle(match, start, end)
                    start = paragraph.indexOf(word, end, ignoreCase = true)
                }
            }
        }
    }
    SelectionContainer {
        Text(text, Modifier.fillMaxWidth().padding(bottom = 12.dp).testTag("license.text"),
            style = MaterialTheme.typography.bodyMedium)
    }
}
