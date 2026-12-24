package com.hqbot.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.diffLines
import com.hqbot.android.rich.DefinitionText
import com.hqbot.android.rich.Notice
import com.hqbot.android.rich.RichDialog
import com.hqbot.android.rich.RichIcon
import com.hqbot.android.rich.RichTopBar
import kotlinx.coroutines.*

@Composable internal fun ToolDetail(m: HqModel, original: Bubble, close: () -> Unit) {
    val chat = m.chat
    val row = chat?.rows?.singleOrNull { it.role == original.role && it.key == original.key }
    if (row == null || chat.thread.key != m.selected?.key) {
        LaunchedEffect(Unit) { close() }
        return
    }
    val api = m.api
    val title = row.label.ifBlank { if (row.role == "reasoning") "Thinking" else "Tool call" }
    val status = if (row.failed) "Failed" else if (row.partial) "Working" else "Completed"
    val steps = remember(chat.rows, row) { chat.stepsFor(row) }
    val source = row.toolOutput
    val allowed = api is HermesGateway && m.currentGateway(api) && api.profile == chat.thread.profile &&
        source?.matches(chat.thread) == true && !row.partial
    RichDialog(title, close, 820.dp) {
        val context = LocalContext.current
        val scope = rememberCoroutineScope()
        var offset by remember(row.key, source) { mutableIntStateOf(0) }
        var offsets by remember(row.key, source) { mutableStateOf(emptyList<Int>()) }
        var reload by remember { mutableIntStateOf(0) }
        var page by remember(row.key, source, offset, api, allowed) { mutableStateOf<ToolSlice?>(null) }
        var trouble by remember(row.key, source, offset, api, allowed) { mutableStateOf("") }
        var notice by remember(row.key, source, offset) { mutableStateOf("") }
        var showDiff by remember { mutableStateOf(false) }
        var working by remember { mutableStateOf(false) }
        fun current() = m.selected?.key == chat.thread.key && m.account?.key == api?.accountId &&
            m.chat?.rows?.any { it == row } == true && (source == null || (api != null && m.currentGateway(api) && api === m.api))
        val features = (api as? HermesGateway)?.historyFeatures ?: HistoryFeatures.standard
        LaunchedEffect(api, source, row.text, allowed, offset, reload) {
            trouble = ""
            page = null
            if (source == null) {
                page = ToolSlice.local(row.text, offset)
                return@LaunchedEffect
            }
            if (!allowed || api == null) {
                trouble = if (!source.matches(chat.thread)) "This result belongs to a different chat."
                    else "Reconnect to this Bot to load the full output."
                return@LaunchedEffect
            }
            try {
                val loaded = withContext(Dispatchers.IO) {
                    val data = api.request(source.path(chat.thread, features, offset))
                    source.verify(data)
                    ToolSlice.parse(data, offset)
                }
                if (current()) page = loaded else trouble = "This step changed. Reopen the result."
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { trouble = e.outputFailure() }
        }

        fun transfer(destination: android.net.Uri? = null) {
            if (working || !current() || source != null && !allowed || row.partial) return
            working = true
            notice = ""
            scope.launch {
                try {
                    val data = withContext(Dispatchers.IO) {
                        if (source == null) row.text else {
                            if (source.bytes > TOOL_COPY_MAX) throw statusError(413)
                            val response = checkNotNull(api).request(source.path(chat.thread, features, null))
                            source.verify(response)
                            toolContents(response)
                        }
                    }
                    if (!current()) throw statusError(409)
                    notice = if (destination == null) ToolClipboard.copy(context, data, "Tool output") else {
                        withContext(Dispatchers.IO) {
                            checkNotNull(context.contentResolver.openOutputStream(destination, "wt")).use { it.write(data.toByteArray()) }
                        }
                        "Saved a copy."
                    }
                } catch (e: CancellationException) { throw e }
                catch (e: Exception) { notice = e.outputFailure() }
                finally { working = false }
            }
        }
        val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/plain")) { uri ->
            if (uri != null && uri.scheme == "content") transfer(uri)
        }
        RichTopBar(title, close, status + if (row.time > 0) " · " + timeLabel(row.time) else "") {
            if (allowed) RichIcon(Icons.Rounded.Refresh, "Reload result", !working) { reload++ }
        }
        HorizontalDivider()
        if (api != null && row.screenshot != null) StepGallery(m, api, chat, row.screenshot)
        if (row.inlineDiff != null) {
            TabRow(if (showDiff) 1 else 0) {
                Tab(!showDiff, { showDiff = false }, text = { Text("Output") })
                Tab(showDiff, { showDiff = true }, text = { Text("Changes") })
            }
        }
        val text = page?.text
        if (working) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (showDiff && row.inlineDiff != null) {
            ToolChanges(row.inlineDiff, Modifier.weight(1f))
        } else if (trouble.isNotEmpty()) {
            Notice(trouble)
            if (allowed) TextButton({ reload++ }) { Text("Try again") }
            DefinitionText(row.text, Modifier.weight(1f))
        } else if (page == null) {
            Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) { CircularProgressIndicator() }
        } else {
            if (source == null && row.outputClipped) Notice("Only the preview was included. Reopen the saved chat for the full result.")
            val current = checkNotNull(page)
            if (current.next != null || offsets.isNotEmpty()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                    RichIcon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, "Previous output page", offsets.isNotEmpty() && !working) {
                        offset = offsets.last()
                        offsets = offsets.dropLast(1)
                    }
                    val end = current.offset + current.text.codePointCount(0, current.text.length)
                    Text("Characters " + (current.offset + 1) + "–" + end + (current.total?.let { " of $it" } ?: ""),
                        Modifier.weight(1f).testTag("step.range"), style = MaterialTheme.typography.bodySmall)
                    RichIcon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, "Next output page", current.next != null && !working) {
                        offsets = offsets + offset
                        offset = checkNotNull(current.next)
                    }
                }
            }
            if (current.text.isEmpty()) Box(Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) { Text("No output") }
            else key(offset, reload) { DefinitionText(current.text, Modifier.weight(1f).testTag("step.output")) }
        }
        Notice(notice)
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 12.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            val complete = !row.partial && !working && (allowed || source == null && !row.outputClipped) && !text.isNullOrEmpty()
            if (showDiff && row.inlineDiff != null) {
                Button({ notice = ToolClipboard.copy(context, row.inlineDiff, "Changes") }) { Text("Copy changes") }
            } else {
                Button({ transfer() }, enabled = complete, modifier = Modifier.testTag("step.copy")) { Text("Copy full output") }
                if (page?.next != null || offset > 0 || row.outputClipped || source != null)
                    OutlinedButton({ notice = ToolClipboard.copy(context, text.orEmpty(), "Tool preview") },
                        enabled = !working && !text.isNullOrEmpty()) { Text("Copy page") }
                if (!apiIsSample(api)) OutlinedButton({ save.launch("tool-output.txt") }, enabled = complete) { Text("Save a copy") }
            }
            if (steps.isNotEmpty()) TextButton({ notice = ToolClipboard.copy(context, stepSummary(steps), "Step summaries") }) {
                Text("Copy step summaries")
            }
        }
    }
}

private fun apiIsSample(api: HqApi?) = api == null || api.demo

@Composable internal fun ToolChanges(diff: String, modifier: Modifier) {
    val lines = remember(diff) { diffLines(diff) }
    SelectionContainer(modifier.fillMaxWidth()) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 12.dp)) {
            items(lines) { line ->
                val color = when (line.marker) {
                    '-' -> MaterialTheme.colorScheme.error
                    '+' -> MaterialTheme.colorScheme.primary
                    '@' -> MaterialTheme.colorScheme.tertiary
                    else -> MaterialTheme.colorScheme.onSurface
                }
                Text(line.text, Modifier.fillMaxWidth().padding(horizontal = 14.dp), fontFamily = FontFamily.Monospace,
                    style = MaterialTheme.typography.bodySmall, color = color)
            }
        }
    }
}
