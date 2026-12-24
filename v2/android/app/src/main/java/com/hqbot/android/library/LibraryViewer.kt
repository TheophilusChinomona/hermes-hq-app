package com.hqbot.android.library

import android.graphics.BitmapFactory
import android.graphics.Typeface
import android.text.Html
import android.text.style.StyleSpan
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal fun LibraryHost.showFile(file: LibraryFile, pin: Boolean = true, mentions: List<LibraryFile> = emptyList(),
    route: NotebookRoute? = null) {
    push(file.name) {
        if (file.kind == "link") LinkDetail(this, file, pin, mentions)
        else FileViewer(this, file, null, pin, mentions, route)
    }
}

internal fun LibraryHost.showLocal(file: LocalSelection) {
    push(file.name) { FileViewer(this, null, file, false, emptyList()) }
}

@Composable
private fun SourceChats(host: LibraryHost, file: LibraryFile, mentions: List<LibraryFile>, pin: Boolean) {
    val chats = com.hqbot.android.LocalWorkspaceChats.current
    val sources = mentions.ifEmpty { listOf(file) }.filter { it.id == file.id && validSession(it.session) }.distinctBy { it.session }
    fun open(item: LibraryFile) {
        val back = com.hqbot.android.WorkspaceDetail.File(file, sources, pin)
        if (chats?.show?.invoke(item.profile, item.session, item.chat, back) != true) {
            host.problem("This source chat is unavailable. Check the original Bot in Sessions.")
        }
    }
    if (sources.isEmpty()) return
    var expanded by remember { mutableStateOf(false) }
    LibSurface(Modifier.padding(top = 8.dp)) {
        LibLine(if (sources.size > 1) "${sources.size} source chats" else sources.first().chat.ifBlank { "Source chat" },
            joinDetails(host.botName(file.profile), dateLabel(file.time)), Icons.Outlined.ChatBubbleOutline,
            trailing = { Icon(if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null, Modifier.padding(end = 6.dp)) }
        ) { expanded = !expanded }
        if (chats != null && sources.size == 1 && !host.client.demo)
            LibLine("Show in chat", icon = Icons.AutoMirrored.Outlined.OpenInNew) { open(sources.single()) }
        if (expanded) sources.forEach { source ->
            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            val canOpen = chats != null && sources.size > 1 && !host.client.demo
            val details = joinDetails(if (canOpen) "Show in chat" else "", dateLabel(source.time), source.session)
            LibLine(source.chat.ifBlank { "Untitled chat" }, details,
                icon = if (canOpen) Icons.AutoMirrored.Outlined.OpenInNew else null,
                trailing = { LibIcon(Icons.Outlined.ContentCopy, "Copy source chat ID") { host.transfers.copy(source.session) } },
                click = if (canOpen) ({ open(source) }) else null)
        }
    }
}

@Composable
private fun LinkDetail(host: LibraryHost, file: LibraryFile, pin: Boolean, mentions: List<LibraryFile>) {
    val uri = webLink(file.path)
    if (uri == null) {
        LibEmpty("Link unavailable", "Choose an http or https link without credentials.")
        return
    }
    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(bottom = 20.dp)) {
        item {
            LibSurface {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(uri.host, style = MaterialTheme.typography.titleMedium)
                    SelectionContainer { Text(uri.toASCIIString(), style = MaterialTheme.typography.bodyMedium) }
                    Button(onClick = { host.transfers.link(file.path) }) { Text("Open in browser") }
                }
            }
            SourceChats(host, file, mentions, pin)
            Spacer(Modifier.height(12.dp))
            LibSurface {
                LibLine("Copy link", icon = Icons.Outlined.ContentCopy) { host.transfers.copy(file.path) }
                LibLine("Share link", icon = Icons.Outlined.Share) { host.transfers.shareText(file.path) }
                if (pin) LibLine("Add to Tiles", icon = Icons.Outlined.Dashboard) { host.offerPin(listOf(file)) }
                if (host.client.readOnly) LibLine("Read-only gateway", "Chat review is unavailable.")
                else LibLine("Review in chat", icon = Icons.Outlined.ChatBubbleOutline) {
                    host.draft("About this link\n${file.path}\n", file.profile, file.session)
                }
            }
        }
    }
}

private data class DisplayFile(
    val preview: FilePreview, val blocks: List<String>, val rendered: List<AnnotatedString>? = null,
    val table: TablePreview? = null, val report: TileDocument? = null, val error: String? = null,
    val notebook: NotebookCopy? = null
)

private fun localPreview(file: LocalSelection): FilePreview {
    val info = FileInfo(file.bytes.size.toLong(), "", 0L)
    if (textCandidate(file.name) && file.bytes.size <= DOCUMENT_LIMIT) {
        val value = runCatching { file.bytes.readUtf8() }.getOrNull()
        if (value != null && '\u0000' !in value) return FilePreview(text = masked(value), info = info)
    }
    return FilePreview(binary = file.bytes.takeIf { file.name.extension() in rasterTypes }, info = info)
}

private fun displayFile(name: String, file: FilePreview): DisplayFile {
    val text = file.text ?: return DisplayFile(file, emptyList())
    val base = DisplayFile(file, textBlocks(text))
    val ext = name.extension()
    val html = ext == "html" || ext == "htm"
    if (html || name.endsWith(".tile.json", true)) {
        if (file.truncated) return base.copy(error = "Save the complete file to view this report.")
        try {
            val report = if (html) Dashboards.fromHtml(text, name) else Dashboards.parse(text)
            if (report != null) return base.copy(report = report)
            if (html) return base.copy(rendered = renderBlocks(formatHtml(text)))
        } catch (failure: Exception) { return base.copy(error = failure.reason()) }
    }
    if (ext == "csv" || ext == "tsv") return base.copy(table = delimited(text, if (ext == "csv") ',' else '\t'))
    if (ext in setOf("md", "mdx", "markdown") && text.length <= 120_000) return base.copy(rendered = renderBlocks(formatMarkdown(text)))
    return base
}

/** Preserve inline styling while keeping individual text layouts small on phones with large fonts. */
internal fun renderBlocks(text: AnnotatedString): List<AnnotatedString> {
    if (text.isBlank()) return listOf(AnnotatedString("No readable text on this page."))
    var start = 0
    return textBlocks(text.text, 1800).map { part ->
        val end = start + part.length
        val block = text.subSequence(start, end - if (part.endsWith('\n')) 1 else 0)
        start = end
        block
    }
}

internal fun formatHtml(html: String): AnnotatedString {
    val content = Html.fromHtml(OfflinePage.readable(html), Html.FROM_HTML_MODE_COMPACT)
    return buildAnnotatedString {
        append(content.toString())
        for (span in content.getSpans(0, content.length, StyleSpan::class.java)) {
            val start = content.getSpanStart(span)
            val end = content.getSpanEnd(span)
            if (start < 0 || end <= start || end > length) continue
            addStyle(SpanStyle(fontWeight = if (span.style and Typeface.BOLD != 0) FontWeight.SemiBold else null,
                fontStyle = if (span.style and Typeface.ITALIC != 0) FontStyle.Italic else null), start, end)
        }
    }
}

private val markdownInline = Regex("""\*\*([^*\n]{1,600})\*\*|`([^`\n]{1,600})`|!?\[([^\]\n]{1,300})]\([^)\n]{1,2048}\)""")
private fun formatMarkdown(raw: String) = buildAnnotatedString {
    var code = false
    raw.lineSequence().forEach { original ->
        val line = original.trimEnd()
        if (line.startsWith("```")) code = !code
        else if (code) withStyle(SpanStyle(fontFamily = FontFamily.Monospace, fontSize = 13.sp)) { appendLine(line) }
        else {
            val level = line.takeWhile { it == '#' }.length.takeIf { it in 1..6 && line.getOrNull(it) == ' ' } ?: 0
            val value = when {
                level > 0 -> line.drop(level + 1)
                line.startsWith("- ") || line.startsWith("* ") -> "•  " + line.drop(2)
                else -> line
            }
            val heading = if (level > 0) SpanStyle(fontSize = if (level == 1) 22.sp else 18.sp, fontWeight = FontWeight.SemiBold)
                else SpanStyle()
            withStyle(heading) {
                var last = 0
                for (match in markdownInline.findAll(value)) {
                    append(value.substring(last, match.range.first))
                    val (_, bold, mono, name) = match.groupValues
                    when {
                        bold.isNotEmpty() -> withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(bold) }
                        mono.isNotEmpty() -> withStyle(SpanStyle(fontFamily = FontFamily.Monospace)) { append(mono) }
                        else -> append(name)
                    }
                    last = match.range.last + 1
                }
                appendLine(value.substring(last))
            }
        }
    }
}

@Composable
internal fun RasterPreview(
    bytes: ByteArray, label: String, modifier: Modifier = Modifier, tile: Boolean = false
) {
    var loaded by remember(bytes) { mutableStateOf(false) }
    var image by remember(bytes) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(bytes) {
        image = withContext(Dispatchers.Default) {
            try {
                val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                if (bounds.outWidth !in 1..100_000 || bounds.outHeight !in 1..100_000) return@withContext null
                val limit = if (tile) 720 else 2048
                val sampled = BitmapFactory.Options()
                while (maxOf(bounds.outWidth, bounds.outHeight) / sampled.inSampleSize.coerceAtLeast(1) > limit)
                    sampled.inSampleSize = sampled.inSampleSize.coerceAtLeast(1) * 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, sampled)?.asImageBitmap()
            } catch (_: Exception) { null }
        }
        loaded = true
    }
    val bitmap = image
    Box(modifier.clip(RoundedCornerShape(12.dp)), contentAlignment = Alignment.Center) {
        when {
            bitmap != null -> Image(bitmap, label, Modifier.fillMaxSize(), contentScale = if (tile) ContentScale.Crop else ContentScale.Fit)
            loaded -> LibDetail("Preview unavailable")
            else -> CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp)
        }
    }
}

@Composable
private fun FileViewer(
    host: LibraryHost, file: LibraryFile?, local: LocalSelection?, allowPin: Boolean, mentions: List<LibraryFile>,
    route: NotebookRoute? = null
) {
    val name = local?.name ?: GatewayPath.label(requireNotNull(file).path)
    val load = remember { LibraryLoad<DisplayFile>() }
    val finder = remember { LibraryFinder() }
    var source by remember { mutableStateOf(false) }
    val scroll = rememberLazyListState()
    val scope = rememberCoroutineScope()
    val result = load.result
    val text = result?.preview?.text
    val info = result?.preview?.info
    val notebook = result?.notebook
    val canRender = result?.let { (notebook != null && text != null) || it.report != null || it.table != null || it.rendered != null } == true
    val raw = source || finder.visible || !canRender
    val showNotebook = notebook != null && !source && !finder.visible
    LibraryKeys(host, if (text != null && !showNotebook) finder else null) { load.refresh(clear = true) }
    load.read {
        val opened = host.client.notebook(file, local, name, route)
        if (opened != null) return@read DisplayFile(opened.preview, textBlocks(opened.preview.text.orEmpty()), notebook = opened)
        val preview = if (local != null) localPreview(local) else host.client.preview(requireNotNull(file))
        displayFile(name, preview)
    }
    fun sendCopy(share: Boolean, view: Boolean = false) {
        val deliver: (ByteArray) -> Unit = { bytes ->
            if (share) host.transfers.share(name, bytes, view) else host.transfers.save(name, bytes)
        }
        if (local != null) deliver(local.bytes)
        else if (file != null) host.submit(request = {
            val current = host.client.stat(file)
            if (info != null && ((info.stamp.isNotEmpty() && info.stamp != current.stamp) || current.size != info.size))
                error("This file changed. Refresh the preview before saving.")
            host.client.bytes(file, FILE_LIMIT, current)
        }, success = deliver)
    }
    val blocks = result?.blocks.orEmpty()
    val matches = remember(blocks, finder.query) {
        if (finder.query.isBlank()) emptyList() else blocks.indices.filter { blocks[it].contains(finder.query, true) }
    }
    var match by remember(finder.query) { mutableIntStateOf(0) }
    fun go(step: Int) {
        if (matches.isEmpty()) return
        match = (match + step).mod(matches.size)
        val target = matches[match]
        scope.launch { scroll.scrollToItem(target + 1) }
    }
    LaunchedEffect(matches) { if (matches.isNotEmpty()) { match = 0; scroll.scrollToItem(matches[0] + 1) } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            LibDetail(joinDetails(local?.source ?: host.botName(requireNotNull(file).profile),
                info?.let { byteLabel(it.size) }), Modifier.weight(1f).padding(start = 8.dp), lines = 2)
            if (text != null && !showNotebook) LibIcon(Icons.Outlined.Search, "Find in file") { finder.focus() }
            LibIcon(Icons.Outlined.Download, "Save a copy", !host.busy) { sendCopy(false) }
            LibMenu("File actions") { dismiss ->
                if (canRender) LibItem(if (raw) "Show preview" else "View source", dismiss, Icons.Outlined.Code) {
                    source = !raw
                    finder.close()
                    scope.launch { scroll.scrollToItem(0) }
                }
                if (file != null) LibItem("Refresh", dismiss, Icons.Outlined.Refresh) { load.refresh(clear = true) }
                LibItem("Share file", dismiss, Icons.Outlined.Share) { sendCopy(true) }
                if (canViewExternally(name)) LibItem("Open with", dismiss, Icons.AutoMirrored.Outlined.OpenInNew) { sendCopy(true, true) }
                if (text != null && text.length <= 100_000) LibItem("Copy text", dismiss, Icons.Outlined.ContentCopy) { host.transfers.copy(text) }
                if (file != null) {
                    LibItem("Copy path", dismiss, Icons.Outlined.ContentCopy) { host.transfers.copy(file.path) }
                    if (allowPin) LibItem("Add to Tiles", dismiss, Icons.Outlined.Dashboard) { host.offerPin(listOf(file)) }
                    if (host.client.readOnly) LibItem("Read-only gateway", dismiss, Icons.Outlined.Lock, enabled = false) {}
                    else if (notebook == null) LibItem("Review in chat", dismiss, Icons.Outlined.ChatBubbleOutline) {
                        host.draft("Please review this file with me.\n${file.path}\n", file.profile, file.session)
                    }
                }
            }
        }
        if (finder.visible) {
            LibSearch(finder, "Find in file") { go(1) }
            if (finder.query.isNotBlank()) Row(verticalAlignment = Alignment.CenterVertically) {
                LibDetail(if (matches.isEmpty()) "No matches" else "Block ${match + 1} of ${matches.size}", Modifier.weight(1f))
                LibIcon(Icons.Outlined.KeyboardArrowUp, "Previous matching block", matches.isNotEmpty()) { go(-1) }
                LibIcon(Icons.Outlined.KeyboardArrowDown, "Next matching block", matches.isNotEmpty()) { go(1) }
            }
        }
        if (load.loading) LoadingLine("Opening file…")
        load.failure?.let { LibNotice(LibraryNotice(it, true, "Retry") { load.refresh() }) }
        if (showNotebook && notebook != null) {
            if (host.client.readOnly) LibDetail("Read-only gateway · Chat review is unavailable.", Modifier.padding(8.dp))
            LibraryNotebook(host, file, name, route, notebook)
        } else if (result != null) LazyColumn(
            Modifier.fillMaxSize(), state = scroll, contentPadding = PaddingValues(bottom = 28.dp)
        ) {
            item {
                if (file != null && !finder.visible) {
                    SelectionContainer { LibDetail(file.path, Modifier.padding(horizontal = 8.dp, vertical = 3.dp)) }
                    if (info != null && info.modified > 0) LibDetail("Modified " + dateLabel(info.modified), Modifier.padding(start = 8.dp))
                    SourceChats(host, file, mentions, allowPin)
                }
                if (result.preview.truncated) LibNotice(LibraryNotice("Showing the beginning of this file. Save a copy to read it all."))
                result.error?.let { LibNotice(LibraryNotice(it, true)) }
                Spacer(Modifier.height(8.dp))
            }
            when {
                result.preview.binary != null -> item {
                    RasterPreview(result.preview.binary, name, Modifier.fillMaxWidth().heightIn(min = 220.dp, max = 520.dp))
                }
                text == null -> item {
                    LibEmpty("No preview available", "Save a copy to view this file on your device.", "Save a copy") { sendCopy(false) }
                }
                text.isEmpty() -> item { LibEmpty("Empty file", "There’s no text in this file.") }
                raw -> items(blocks.size) { index ->
                    val block = blocks[index]
                    SelectionContainer(Modifier.fillMaxWidth().padding(horizontal = 6.dp)) {
                        Text(highlight(block.removeSuffix("\n"), finder.query), style = MaterialTheme.typography.bodySmall,
                            fontFamily = FontFamily.Monospace)
                    }
                }
                result.report != null -> {
                    items(result.report.cards.size) { i ->
                        LibSurface(Modifier.padding(bottom = 10.dp)) {
                            DashboardSection(result.report.cards[i], true, Modifier.padding(14.dp))
                        }
                    }
                    item { LibDetail(joinDetails(result.report.source, result.report.asOf), Modifier.padding(8.dp)) }
                }
                result.table != null -> item { TableBody(result.table) }
                result.rendered != null -> items(result.rendered.size) { i ->
                    val top = if (i == 0) 14.dp else 0.dp
                    val bottom = if (i == result.rendered.lastIndex) 14.dp else 0.dp
                    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(top, top, bottom, bottom),
                        color = MaterialTheme.colorScheme.surfaceContainerLow) {
                        SelectionContainer(Modifier.padding(start = 14.dp, end = 14.dp, top = top, bottom = bottom)) {
                            Text(result.rendered[i], style = MaterialTheme.typography.bodyLarge)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun highlight(value: String, query: String): AnnotatedString {
    val colors = MaterialTheme.colorScheme
    return remember(value, query, colors) {
        buildAnnotatedString {
            append(value)
            if (query.isNotBlank()) {
                var index = value.indexOf(query, ignoreCase = true)
                while (index >= 0) {
                    addStyle(SpanStyle(color = colors.onTertiaryContainer, background = colors.tertiaryContainer,
                        fontWeight = FontWeight.Bold), index, index + query.length)
                    index = value.indexOf(query, index + query.length, ignoreCase = true)
                }
            }
        }
    }
}

@Composable
private fun TableBody(table: TablePreview) {
    var page by remember { mutableIntStateOf(0) }
    val width = table.rows.maxOfOrNull { it.size } ?: 0
    val pages = maxOf(1, (table.rows.size - 1 + 19) / 20)
    val scroll = rememberScrollState()
    LibSurface {
        Column(Modifier.horizontalScroll(scroll)) {
            val rows = table.rows.take(1) + table.rows.drop(1 + page * 20).take(20)
            rows.forEachIndexed { index, cells ->
                Row(Modifier.background(if (index == 0) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent)) {
                    repeat(width) { i ->
                        SelectionContainer {
                            Text(cells.getOrNull(i).orEmpty(), Modifier.width(148.dp).padding(9.dp),
                                style = MaterialTheme.typography.bodySmall, fontWeight = if (index == 0) FontWeight.SemiBold else FontWeight.Normal,
                                maxLines = 6, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
                HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
        }
        Row(Modifier.fillMaxWidth().padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            LibDetail("Page ${page + 1} of $pages", Modifier.weight(1f))
            LibIcon(Icons.Outlined.ChevronLeft, "Previous table page", page > 0) { page-- }
            LibIcon(Icons.Outlined.ChevronRight, "Next table page", page + 1 < pages) { page++ }
        }
        if (table.clipped) LibDetail("Some cells or rows were shortened. View source for more.", Modifier.padding(12.dp))
    }
}
