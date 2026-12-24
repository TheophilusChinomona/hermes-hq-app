package com.hqbot.android

import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.SaveAlt
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.hqbot.android.gallery.ExportStatus
import com.hqbot.android.gallery.rememberDocumentExport
import com.hqbot.android.gallery.writeAttachment
import com.hqbot.android.library.exportName
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream
import java.util.Base64

@Composable internal fun ChatPageReader(
    file: ChatMedia, data: ByteArray, onClose: () -> Unit, onDraft: ((String) -> Boolean)?,
    bot: String, onSend: ((String) -> Boolean)?, feedback: String, reload: (() -> Unit)?,
) {
    // A restarted producer retains its last value. Retire the previous page and
    // its comment targets immediately when a new attachment revision arrives.
    val ready = key(data) {
        produceState<GeneratedPage?>(null) {
            value = withContext(Dispatchers.Default) { GeneratedPage.read(data) }
        }.value
    }
    if (ready == null) {
        Column { Header(file.name, back = onClose); LinearProgressIndicator(Modifier.fillMaxWidth()) }
        return
    }
    key(ready.identity) {
        val export = rememberDocumentExport(ready.identity, exportName(file.name), "text/html") { writeAttachment(it, data) }
        var mode by remember { mutableStateOf(if (ready.layout.isBlank()) "Source" else "Page") }
        var passage by remember { mutableStateOf<PagePassage?>(null) }
        var query by remember { mutableStateOf("") }
        var part by remember { mutableStateOf<PagePart?>(null) }
        var question by remember { mutableStateOf("") }
        var asking by remember { mutableStateOf(false) }
        val picking = mode == "Ask about a part"
        val filtered = remember(ready, query) { ready.passages.filter { it.words.contains(query.trim(), ignoreCase = true) } }
        fun back() {
            if (mode != "Page" && ready.layout.isNotEmpty()) mode = "Page" else onClose()
        }
        BackHandler { back() }
        Column(Modifier.fillMaxSize().testTag("chat.page")) {
            Header(file.name, "Offline preview", ::back) {
                if (reload != null) IconButton(reload) { Icon(Icons.Rounded.Refresh, "Reload page") }
                IconButton(export.launch, enabled = !export.busy) { Icon(Icons.Rounded.SaveAlt, "Save a copy") }
            }
            ExportStatus(export, Modifier.padding(horizontal = 16.dp))
            if (feedback.isNotEmpty()) Text(feedback, Modifier.padding(horizontal = 16.dp, vertical = 4.dp)
                .testTag("chat.page.status").semantics {
                    liveRegion = androidx.compose.ui.semantics.LiveRegionMode.Polite
                }, style = MaterialTheme.typography.bodySmall)
            Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (ready.layout.isNotEmpty()) FilterChip(mode == "Page", { mode = "Page" }, { Text("Page") })
                if (ready.layout.isNotEmpty() && onDraft != null)
                    FilterChip(mode == "Comment", { mode = if (mode == "Comment") "Page" else "Comment" },
                        { Text("Comment") }, Modifier.testTag("chat.page.comment"))
                if (ready.passages.isNotEmpty())
                    FilterChip(mode == "Reader" || picking, { mode = if (onDraft == null) "Reader" else "Ask about a part" },
                        { Text(if (onDraft == null) "Reader" else "Ask about a part") }, Modifier.testTag("chat.page.ask"))
                FilterChip(mode == "Source", { mode = "Source" }, { Text("Source") })
            }
            if (ready.shortened || ready.layout.isEmpty()) Text(
                if (ready.shortened) "Preview shortened. Save a copy for the complete page." else "Only the source is available for this page.",
                Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodySmall)
            when (mode) {
                "Page", "Comment" -> {
                    val selecting = mode == "Comment"
                    if (selecting) Text("Tap the part of the page you want to change.",
                        Modifier.padding(horizontal = 16.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium)
                    Box(Modifier.fillMaxWidth().weight(1f).clipToBounds()) {
                        key(selecting) {
                            if (selecting) CommentPage(ready) { if (part == null && !asking) part = it }
                            else PrintedPage(ready.layout)
                        }
                    }
                    if (!selecting && onDraft != null) {
                        OutlinedTextField(question, { question = it.take(1200) },
                            Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 8.dp).testTag("chat.page.ask.full"),
                            placeholder = { Text("Ask " + bot + " about this page…", maxLines = 1) },
                            shape = androidx.compose.foundation.shape.RoundedCornerShape(24.dp), maxLines = 4,
                            trailingIcon = {
                                IconButton({ asking = true }, enabled = question.isNotBlank()) {
                                    Icon(Icons.Rounded.ArrowUpward, "Review page question")
                                }
                            })
                    }
                }
                "Source" -> SelectionContainer { LazyColumn(Modifier.fillMaxSize().testTag("chat.page.source"),
                    contentPadding = PaddingValues(16.dp)) {
                    items(ready.source) { Text(it, fontFamily = FontFamily.Monospace, style = MaterialTheme.typography.bodySmall) }
                } }
                else -> {
                    OutlinedTextField(query, { query = it.take(240) }, Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                        label = { Text(if (picking) "Find a passage to ask about" else "Find in page") }, singleLine = true)
                    LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(12.dp)) {
                        if (filtered.isEmpty()) item { Text("No passages match.", Modifier.padding(12.dp)) }
                        items(filtered, key = { it.number }) { section ->
                            val heading = section.kind == "Heading"
                            Column(Modifier.fillMaxWidth().heightIn(min = 48.dp)
                                .testTag("chat.page.part." + section.number)
                                .clickable(enabled = picking, onClickLabel = "Ask about this part") { passage = section }
                                .padding(8.dp)) {
                                Text(section.kind + " " + section.number, color = MaterialTheme.colorScheme.primary,
                                    style = MaterialTheme.typography.labelMedium)
                                Text(section.words, if (heading) Modifier.semantics { heading() } else Modifier,
                                    style = if (heading) MaterialTheme.typography.titleLarge else MaterialTheme.typography.bodyLarge)
                            }
                            HorizontalDivider()
                        }
                    }
                }
            }
        }
        val target = part
        if ((target != null || asking) && onDraft != null) {
            var note by remember(target) { mutableStateOf(if (asking) question else "") }
            val preview = target?.request(file.name, note) ?: file.pageQuestion(note)
            var issue by remember(target) { mutableStateOf("") }
            fun dismiss() { asking = false; part = null }
            AlertDialog(onDismissRequest = ::dismiss, title = {
                Text(if (target == null) "Ask " + bot else "Comment for " + bot)
            }, text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (target != null) Text(target.kind + (" · " + target.words).takeIf { target.words.isNotBlank() }.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium)
                    OutlinedTextField(note, { note = it.take(1200); if (asking) question = note; issue = "" },
                        Modifier.fillMaxWidth().testTag("chat.page.note"),
                        label = { Text(if (target == null) "Question" else "What should change?") }, maxLines = 5)
                    if (note.isNotBlank()) {
                        Text("Message preview", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        SelectionContainer { Text(preview, style = MaterialTheme.typography.bodyMedium) }
                    }
                    if (issue.isNotEmpty()) Text(issue, color = MaterialTheme.colorScheme.error)
                }
            }, confirmButton = {
                if (onSend != null) Button({
                    if (onSend(preview)) { question = ""; dismiss(); mode = "Page" }
                    else issue = "Check the original chat and try again."
                }, enabled = note.isNotBlank(), modifier = Modifier.testTag("chat.page.send")) { Text("Send to " + bot) }
            }, dismissButton = {
                TextButton(::dismiss) { Text("Cancel") }
                TextButton({
                    if (onDraft(preview)) dismiss() else issue = "Check your draft before adding text."
                }, enabled = note.isNotBlank()) { Text("Add to draft") }
            })
        }
        val selected = passage
        if (selected != null && onDraft != null) {
            var ask by remember(selected) { mutableStateOf("") }
            val draft = selected.question(file.name, ask)
            var refused by remember(selected) { mutableStateOf(false) }
            AlertDialog(onDismissRequest = { passage = null }, title = { Text("Ask about this part") },
                text = {
                    Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        OutlinedTextField(ask, { ask = it.take(1200) }, Modifier.fillMaxWidth().testTag("chat.page.question"),
                            label = { Text("Question or change") }, placeholder = { Text("Can you explain this part?") }, maxLines = 5)
                        Text("Draft preview", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary)
                        SelectionContainer { Text(draft, style = MaterialTheme.typography.bodyMedium) }
                        if (refused) Text("Check your draft before adding text.", color = MaterialTheme.colorScheme.error)
                    }
                }, confirmButton = {
                    Button({ if (onDraft(draft)) passage = null else refused = true }, Modifier.testTag("chat.page.confirm")) { Text("Add to draft") }
                }, dismissButton = { TextButton({ passage = null }) { Text("Cancel") } })
        }
    }
}

@Composable private fun CommentPage(page: GeneratedPage, pick: (PagePart) -> Unit) {
    var building by remember(page) { mutableStateOf(true) }
    val comments by produceState<PageComments?>(null, page) {
        value = withContext(Dispatchers.Default) { PageComments.prepare(page) }
        building = false
    }
    val targets = comments
    when {
        building -> CircularProgressIndicator()
        targets == null -> Text("There’s no selectable text here. Ask about the whole page instead.", Modifier.padding(16.dp))
        else -> PrintedPage(targets.html, targets, pick)
    }
}

@Composable private fun PrintedPage(page: String, comments: PageComments? = null, pick: (PagePart) -> Unit = {}) {
    val currentPick by rememberUpdatedState(pick)
    val encoded by produceState<String?>(null, page) {
        value = withContext(Dispatchers.Default) { Base64.getEncoder().encodeToString(page.toByteArray()) }
    }
    val document = encoded
    var drawn by remember(page) { mutableStateOf(false) }
    var failed by remember(page) { mutableStateOf(false) }
    LaunchedEffect(page) { kotlinx.coroutines.delay(12000); if (!drawn) failed = true }
    if (failed) {
        Box(Modifier.fillMaxSize().padding(20.dp), contentAlignment = Alignment.Center) {
            Text("The page didn’t finish drawing. Open the reader or source to see the contents.")
        }
        return
    }
    if (!drawn) Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
    if (document != null) AndroidView(
        modifier = Modifier.fillMaxSize().alpha(if (drawn) 1f else 0.01f)
            .testTag(when {
                !drawn -> "chat.page.loading"
                comments != null -> "chat.page.targets"
                else -> "chat.page.layout"
            }),
        factory = { context ->
            WebView(context).apply {
                settings.apply {
                    javaScriptEnabled = false
                    blockNetworkLoads = true
                    allowFileAccess = false
                    allowContentAccess = false
                    domStorageEnabled = false
                    cacheMode = WebSettings.LOAD_NO_CACHE
                    builtInZoomControls = true
                    displayZoomControls = false
                    useWideViewPort = true
                }
                importantForAutofill = android.view.View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
                webViewClient = object : WebViewClient() {
                    override fun onPageFinished(view: WebView, url: String) {
                        view.postVisualStateCallback(1L, object : WebView.VisualStateCallback() {
                            override fun onComplete(requestId: Long) { drawn = true }
                        })
                    }
                    override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                        failed = true
                        return true
                    }
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        if (view.isAttachedToWindow && view.hasWindowFocus() && drawn)
                            comments?.choose(request.url.toString(), request.hasGesture(), request.isForMainFrame)
                                ?.let(currentPick)
                        return true
                    }
                    // Android also intercepts loadData's own data: document. Only the rebuilt
                    // document and the embedded images approved by the parser may load.
                    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                        if (request.url.scheme == "data") null
                        else WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                }
                post { if (isAttachedToWindow) loadData(document, "text/html", "base64") }
            }
        },
        onRelease = { view -> view.stopLoading(); view.destroy() },
    )
}
