package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.KeyboardArrowDown
import androidx.compose.material.icons.rounded.KeyboardArrowUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

internal data class ChatHit(val row: String, val offset: Int, val label: Boolean = false)
internal data class ChatIndex(val term: String, val hits: List<ChatHit>, val limited: Boolean) {
    val byRow = hits.groupBy(ChatHit::row)
    fun move(current: ChatHit?, change: Int): ChatHit? {
        if (hits.isEmpty()) return null
        val index = hits.indexOf(current).coerceAtLeast(0)
        return hits[Math.floorMod(index + change, hits.size)]
    }
    companion object {
        val empty = ChatIndex("", emptyList(), false)
        fun find(rows: List<Bubble>, search: String, limit: Int = 10000): ChatIndex {
            val term = search.trim()
            if (term.isEmpty()) return empty
            val results = ArrayList<ChatHit>()
            for (row in rows.asReversed()) {
                for ((text, label) in listOf((row.memoPresentation()?.searchText ?: row.text) to false, row.label to true)) {
                    var cursor = 0
                    while (cursor <= text.length - term.length) {
                        val offset = text.indexOf(term, cursor, ignoreCase = true)
                        if (offset < 0) break
                        if (results.size >= limit) return ChatIndex(term, results, true)
                        results += ChatHit(row.key, offset, label)
                        cursor = offset + term.length
                    }
                }
            }
            return ChatIndex(term, results, false)
        }
    }
}

@Composable internal fun FindInChat(input: String, onInput: (String) -> Unit, index: ChatIndex,
                                    active: ChatHit?, select: (ChatHit?) -> Unit, more: Boolean, busy: Boolean,
                                    earlier: () -> Unit, done: () -> Unit) {
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    fun advance(direction: Int) = select(index.move(active, direction))
    Column(Modifier.fillMaxWidth().onPreviewKeyEvent {
        if (it.type != KeyEventType.KeyDown) false
        else when {
            it.key == Key.Escape -> { done(); true }
            it.key == Key.F3 || it.key == Key.Enter || (it.isCtrlPressed || it.isMetaPressed) && it.key == Key.G -> {
                advance(if (it.isShiftPressed) -1 else 1); true
            }
            else -> false
        }
    }) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).focusRequester(focus)) { SearchField(input, "Find in chat", onInput) }
            TextButton(done) { Text("Done") }
        }
        if (index.term.isNotEmpty()) Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            val current = index.hits.indexOf(active) + 1
            val count = if (current == 0) "No matches" else "$current of " + index.hits.size + if (index.limited) "+" else ""
            Text(count, Modifier.weight(1f).testTag("match-count").semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.labelLarge, color = muted)
            if (more) TextButton(earlier, enabled = !busy) { Text("Load older") }
            IconButton({ advance(-1) }, enabled = index.hits.size > 1) {
                Icon(Icons.Rounded.KeyboardArrowUp, "Previous match")
            }
            IconButton({ advance(1) }, enabled = index.hits.size > 1) {
                Icon(Icons.Rounded.KeyboardArrowDown, "Next match")
            }
        }
    }
}

@Composable internal fun HighlightedMessage(row: Bubble, index: ChatIndex, active: ChatHit?, color: Color) {
    val hits = index.byRow[row.key].orEmpty()
    val selected = active?.takeIf { it.row == row.key && it in hits }
    val requester = remember { BringIntoViewRequester() }
    var layout by remember(row) { mutableStateOf<TextLayoutResult?>(null) }
    val prefix = if (row.label.isEmpty()) "" else row.label + "\n"
    fun position(hit: ChatHit) = hit.offset + if (hit.label) 0 else prefix.length
    val result = remember(row, hits, selected, index.term) {
        buildAnnotatedString {
            append(prefix)
            append(row.memoPresentation()?.copyText ?: row.text)
            for (hit in hits) {
                val start = position(hit)
                val end = start + index.term.length
                if (start >= 0 && end <= length) addStyle(SpanStyle(
                    background = if (hit == selected) Color(0xFFFFB541) else Color(0xFFFFED9C),
                    color = Color(0xFF211B0B)), start, end)
            }
        }
    }
    LaunchedEffect(selected, layout, prefix) {
        val current = layout ?: return@LaunchedEffect
        val start = selected?.let(::position) ?: return@LaunchedEffect
        if (start in current.layoutInput.text.indices) {
            withFrameNanos { }
            requester.bringIntoView(current.getBoundingBox(start).inflate(12f))
        }
    }
    Text(result, Modifier.bringIntoViewRequester(requester)
        .then(if (selected != null) Modifier.testTag("current-match") else Modifier), color = color, fontSize = 17.sp,
        lineHeight = 23.sp, letterSpacing = 0.sp, onTextLayout = { layout = it })
}
