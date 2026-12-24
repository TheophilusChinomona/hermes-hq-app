@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.quick

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

@Composable
internal fun PromptLibrary(session: QuickSession) {
    val board = session.board
    val nav = session.nav
    val all = board.prompts
    val query = nav.libraryQuery.trim()
    val saved = session.saved.entries.filter { it.value.isNotBlank() && it.value.contains(query, true) }
    val prompts = all.filter { it.title.contains(query, true) || it.text.contains(query, true) }
    PanelHeader("Prompt library", nav::back, "New", enabled = board.libraryReadable) {
        nav.push(QuickScreen.PromptForm())
    }
    LazyColumn(Modifier.widthIn(max = 740.dp).fillMaxWidth(), contentPadding = PaddingValues(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            OptionChips(linkedMapOf("library" to "Prompts", "saved" to "Saved messages"),
                if (nav.bookmarks) "saved" else "library") { nav.bookmarks = it == "saved" }
            QuickField(if (nav.bookmarks) "Find a saved message" else "Find a prompt", nav.libraryQuery) { nav.libraryQuery = it }
        }
        if (nav.bookmarks) {
            item { Hint("Saved messages stay in your encrypted message store. Creating a prompt makes a separate copy.") }
            if (saved.isEmpty()) item {
                Hint(if (query.isNotEmpty()) "No matching messages." else "Save a message in chat to use it here.")
            }
            items(saved, key = { "message:${it.key}" }) { entry ->
                Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.surfaceContainerLow) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(entry.value, maxLines = 5, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilledTonalButton({ nav.push(QuickScreen.Reuse(null, entry.key, entry.value)) }) { Text("Use in chat") }
                            TextButton({ nav.push(QuickScreen.PromptForm(initialText = entry.value, messageId = entry.key)) },
                                enabled = board.libraryReadable) { Text("Make prompt") }
                            ActionIcon("Remove saved message", Icons.Rounded.BookmarkRemove) {
                                nav.confirm = Confirmation("Remove saved message?", "The original message stays in chat.", "Remove") {
                                    session.toggleSaved(entry.key, null)
                                }
                            }
                        }
                    }
                }
            }
        } else if (!board.libraryReadable) {
            item { Hint("This prompt library has unreadable or duplicate entries. The original data is unchanged.", error = true) }
        } else {
            item { Hint("Use a prompt in chat or add it to ${board.current.name}. You’ll review the text before opening a draft.") }
            if (prompts.isEmpty()) item {
                if (query.isNotBlank()) Hint("No matching prompts.") else {
                    OutlinedButton({ nav.push(QuickScreen.PromptForm()) }) { Text("Create your first prompt") }
                }
            }
            items(prompts, key = { "prompt:${it.id}" }) { prompt ->
                val index = all.indexOfFirst { it.id == prompt.id }
                Surface(color = MaterialTheme.colorScheme.surfaceContainerLow, shape = RoundedCornerShape(18.dp)) {
                    Column(Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(prompt.displayTitle, fontWeight = FontWeight.SemiBold)
                        if (prompt.displayTitle != prompt.text) Text(prompt.text, style = MaterialTheme.typography.bodyMedium,
                            maxLines = 4, overflow = TextOverflow.Ellipsis)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilledTonalButton({ nav.push(QuickScreen.Reuse(prompt, null, prompt.text)) }) { Text("Use in chat") }
                            TextButton({
                                val tile = makeTile("prompt", session.scope, board.selected).change(
                                    "promptId" to prompt.id, "message" to prompt.text, "name" to prompt.displayTitle
                                )
                                session.add(tile)
                            }) { Text("Add to Favorites") }
                        }
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            ActionIcon("Edit ${prompt.displayTitle}", Icons.Rounded.Edit) {
                                nav.push(QuickScreen.PromptForm(prompt))
                            }
                            if (query.isEmpty() && all.size > 1) {
                                ActionIcon("Move prompt earlier", Icons.Rounded.ArrowUpward, enabled = index > 0) {
                                    session.commit(board.movePrompt(prompt.id, -1))
                                }
                                ActionIcon("Move prompt later", Icons.Rounded.ArrowDownward, enabled = index < all.lastIndex) {
                                    session.commit(board.movePrompt(prompt.id, 1))
                                }
                            }
                            Spacer(Modifier.weight(1f))
                            ActionIcon("Remove ${prompt.displayTitle}", Icons.Rounded.DeleteOutline) {
                                nav.confirm = Confirmation("Remove prompt?",
                                    "Linked actions will ask you to choose another prompt or review their stored copy.",
                                    "Remove") { session.commit(board.removePrompt(prompt), "Removed prompt") }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun PromptEditor(session: QuickSession, screen: QuickScreen.PromptForm) {
    val nav = session.nav
    val board = session.board
    val source = screen.source
    val originalTitle = source?.title.orEmpty()
    val originalText = source?.text ?: screen.initialText
    var title by remember { mutableStateOf(originalTitle) }
    var text by remember { mutableStateOf(originalText) }
    val stale = (source != null && board.prompts.singleOrNull { it.id == source.id }?.data?.toString() != source.data.toString()) ||
        (screen.messageId != null && session.saved[screen.messageId] != screen.initialText)
    val fields = promptFields(text)
    val ok = board.libraryReadable && !stale && text.isNotBlank() && fields != null
    PanelHeader(if (source == null) "New prompt" else "Edit prompt", nav::back, "Save", enabled = ok) {
        val updated = board.savePrompt(source, title, text)
        if (ok && updated !== board && session.commit(updated, "Saved prompt")) {
            nav.libraryQuery = ""
            nav.bookmarks = false
            nav.pop()
        }
    }
    FormBody {
        if (stale || !board.libraryReadable) {
            Hint("The saved text changed. Close and review the latest version.", error = true)
            return@FormBody
        }
        QuickField("Title (optional)", title, limit = 80) {
            title = it
            nav.dirty = text != originalText || title != originalTitle
        }
        QuickField("Prompt", text, lines = 5, limit = TEXT_LIMIT, placeholder = "Summarize {{topic}} in three lines.") {
            text = it
            nav.dirty = text != originalText || title != originalTitle
        }
        when {
            fields == null -> Hint("Use up to 16 named, non-private fields. Leave out passwords and other sensitive details.", error = true)
            fields.isNotEmpty() -> Hint("You’ll fill in ${fields.joinToString()} at review.")
            else -> Hint("Use {{topic}} for a field. A blank title uses the first line of the prompt.")
        }
        Hint("Prompts may sync with your other devices. Only save text you want in your prompt library.")
    }
}

@Composable
internal fun ReusePanel(session: QuickSession, screen: QuickScreen.Reuse) {
    val nav = session.nav
    val scope = session.scope
    var bot by remember { mutableStateOf(scope.preferred) }
    var text by remember { mutableStateOf(screen.original) }
    val values = remember(text) { mutableStateMapOf<String, String>() }
    val fields = promptFields(text)
    val source = screen.prompt
    val matches = if (source != null) {
        session.board.prompts.singleOrNull { it.id == source.id }?.data?.toString() == source.data.toString()
    } else screen.messageId != null && session.saved[screen.messageId] == screen.original
    val filled = fillPrompt(text, values)
    var pressed by remember { mutableStateOf(false) }
    PanelHeader("Review draft", nav::back)
    FormBody {
        if (!matches) {
            Hint("The saved text changed. Return to the library and choose it again.", error = true)
            return@FormBody
        }
        Choice("Bot", bot, scope.choices.associateWith(scope::recipient), empty = "Choose an available Bot") { bot = it }
        QuickField("Draft", text, lines = 4, limit = TEXT_LIMIT) {
            text = it
            nav.dirty = text != screen.original
        }
        if (fields == null) Hint("Use only named, non-private fields.", error = true)
        else FillFields(fields, values)
        if (!fields.isNullOrEmpty() && filled != null) {
            SectionTitle("Preview")
            Text(filled)
        }
        if (!fields.isNullOrEmpty() && filled == null && fields.none { values[it].isNullOrBlank() }) {
            Hint("Shorten your answers to keep the draft under the message limit.", error = true)
        }
        Hint("This opens a draft in the selected Bot’s chat. Review it there before sending.")
        Button(
            enabled = !pressed && scope.knows(bot) && !filled.isNullOrBlank(),
            onClick = {
                if (!pressed && session.current() && !filled.isNullOrBlank()) {
                    pressed = true
                    nav.pop()
                    session.openDraft(bot, filled)
                }
            }
        ) { Text("Open draft") }
    }
}
