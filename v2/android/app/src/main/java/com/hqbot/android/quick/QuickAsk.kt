@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Bookmark
import androidx.compose.material.icons.rounded.BookmarkBorder
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.LocalFavoriteRows
import com.hqbot.android.openAnswer
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
internal fun AskPanel(session: QuickSession, tile: QuickTile) {
    val nav = session.nav
    PanelHeader("Ask ${session.scope.label(tile.bot)}", nav::back)
    FormBody {
        if (session.board.find(tile.id)?.signature != tile.signature ||
            issue(tile, session.scope, session.board.prompts, session.feed) != null) {
            Hint("This card changed. Return to Favorites and review it again.", error = true)
            return@FormBody
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            QuickGlyph(tile["symbol"], tile["color"], avatar = tile.bot)
            Text(session.scope.recipient(tile.bot), style = MaterialTheme.typography.titleMedium)
        }
        val prompts = session.board.prompts
        if (prompts.isNotEmpty() && session.board.libraryReadable) {
            Choice("Saved prompts", "", prompts.associate { it.id to it.displayTitle }, empty = "Insert a prompt") { id ->
                val prompt = prompts.singleOrNull { it.id == id } ?: return@Choice
                val existing = nav.inputs[tile.askKey].orEmpty()
                val text = listOf(existing, prompt.text).filter { it.isNotBlank() }.joinToString("\n")
                if (text.length <= TEXT_LIMIT) nav.inputs[tile.askKey] = text
                else nav.error = "This prompt won’t fit. Your question is unchanged."
            }
        }
        AskContent(session, tile, compact = false)
        if (session.saved.isNotEmpty()) {
            OutlinedButton({ nav.push(QuickScreen.SavedReplies(tile)) }) { Text("Show a saved answer") }
        }
        Hint(if (session.scope.demo) "Try a sample answer or review a draft in chat."
            else "Review your question before sending it to Bot Chat or adding it to a draft.")
    }
}

@Composable
internal fun AskContent(session: QuickSession, tile: QuickTile, compact: Boolean) {
    val nav = session.nav
    val key = tile.askKey
    val text = nav.inputs[key].orEmpty()
    val bot = session.scope.label(tile.bot)
    val scope = rememberCoroutineScope()
    var preview by remember(key) { mutableStateOf<Job?>(null) }
    val incoming = session.feed.reply(tile, session.scope)?.takeIf { it.canDisplay(session.saved) }
    val local = nav.replies[key]?.takeIf { it.canDisplay(session.saved) }
    val answer = local ?: incoming?.takeUnless { nav.dismissed[key] == it }
    val valid = text.isNotBlank() && promptFields(text) != null
    val showDemo = session.scope.demo
    val host = LocalFavoriteRows.current
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (answer != null) {
            Surface(shape = RoundedCornerShape(14.dp), color = MaterialTheme.colorScheme.surface) {
                Column(Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Hint(answer.question)
                    val heading = when (answer.state) {
                        QuickReplyState.Saved -> "Saved answer"
                        QuickReplyState.Waiting -> "Waiting for $bot"
                        QuickReplyState.Error -> "Couldn’t show the answer"
                        QuickReplyState.Answer -> if (showDemo) "$bot · Sample answer" else bot
                    }
                    Text(heading, style = MaterialTheme.typography.labelLarge,
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
                    if (answer.text.isNotEmpty()) {
                        Text(answer.text, style = MaterialTheme.typography.bodyMedium,
                            color = if (answer.state == QuickReplyState.Error) MaterialTheme.colorScheme.error else LocalContentColor.current,
                            maxLines = if (compact) 7 else Int.MAX_VALUE, overflow = TextOverflow.Ellipsis)
                    }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        if (answer.messageId.isNotBlank() && answer.state == QuickReplyState.Answer && answer.text.isNotBlank()) {
                            val saved = session.saved[answer.messageId]
                            if (saved == null || saved == answer.text) {
                                ActionIcon(if (saved == null) "Save answer" else "Remove saved answer",
                                    if (saved == null) Icons.Rounded.BookmarkBorder else Icons.Rounded.Bookmark) {
                                    session.toggleSaved(answer.messageId, if (saved == null) answer.text else null)
                                }
                            }
                        }
                        if (compact) TextButton({ nav.push(QuickScreen.Ask(tile)) }) { Text("Details") }
                        TextButton({
                            if (session.current()) {
                                if (host != null && answer == incoming && !showDemo) host.openAnswer(tile, answer)
                                else session.openDraft(tile.bot, "")
                            }
                        }) { Text("Open chat") }
                        TextButton({
                            nav.replies.remove(key)
                            if (incoming != null) nav.dismissed[key] = incoming
                            if (text.trim() == answer.question) nav.inputs.remove(key)
                        }) { Text("Clear") }
                    }
                }
            }
        }
        QuickField("Question", text, Modifier.testTag("quick.ask.${tile.id}"),
            lines = if (compact) 2 else 3, limit = TEXT_LIMIT,
            placeholder = if (showDemo) "What should I work on?" else "Ask $bot…") {
            preview?.cancel()
            preview = null
            nav.inputs[key] = it
        }
        if (text.isNotBlank() && !valid) Hint("Use named, non-private prompt fields such as {{topic}}.", error = true)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (showDemo) {
                if (preview == null) {
                    FilledTonalButton(
                        enabled = valid,
                        onClick = {
                            if (preview != null) return@FilledTonalButton
                            val question = text.trim()
                            preview = scope.launch {
                                try {
                                    delay(420)
                                    if (session.current() && nav.inputs[key]?.trim() == question) {
                                        nav.replies[key] = sampleReply(tile, question)
                                    }
                                } finally {
                                    preview = null
                                }
                            }
                        }
                    ) { Text("Try demo") }
                } else {
                    OutlinedButton(onClick = { preview?.cancel() }) { Text("Cancel preview") }
                }
            }
            Button(onClick = { session.review(tile, text) }, enabled = valid && preview == null,
                modifier = Modifier.testTag("quick.ask.review")) { Text("Review draft") }
            if (compact && !showDemo) TextButton({ nav.push(QuickScreen.Ask(tile)) }) { Text("More") }
        }
        if (showDemo && compact && text.isEmpty()) {
            TextButton({ nav.inputs[key] = "What should I work on today?" }) { Text("Try a sample question") }
        }
    }
}

@Composable
internal fun SavedReplyPicker(session: QuickSession, tile: QuickTile) {
    val nav = session.nav
    var query by remember { mutableStateOf("") }
    val results = session.saved.entries.filter { it.value.isNotBlank() && it.value.contains(query.trim(), true) }
    PanelHeader("Show a saved answer", nav::back)
    LazyColumn(Modifier.widthIn(max = 720.dp).fillMaxWidth(), contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            Hint("Choose a message to display on this card while Favorites is open. It won’t be copied into the layout.")
            QuickField("Search saved messages", query) { query = it }
        }
        if (results.isEmpty()) item { Hint("No matching saved messages.") }
        items(results, key = { it.key }) { entry ->
            Surface(onClick = {
                if (session.current() && session.board.find(tile.id)?.signature == tile.signature) {
                    val question = nav.inputs[tile.askKey]?.trim().orEmpty().ifEmpty { "Saved message" }
                    nav.replies[tile.askKey] = QuickReply(tile.id, tile.bot, question, entry.value, entry.key, QuickReplyState.Saved)
                    nav.pop()
                }
            }, color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(16.dp)) {
                Text(entry.value, Modifier.fillMaxWidth().padding(16.dp), maxLines = 5, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}
