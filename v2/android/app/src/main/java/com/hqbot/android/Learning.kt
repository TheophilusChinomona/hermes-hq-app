package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.List
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.*

internal data class Star(val id: String, val title: String, val category: String, val memory: Boolean,
    val uses: Int, val pinned: Boolean, val creator: String = "", val state: String = "active",
    val source: String = "") {
    val learned get() = !memory && (creator == "agent" || creator == "learn")
    val kind get() = if (!memory) "Skill" else if (source == "profile") "Profile memory" else "Memory"
    val usage get() = when (uses) { 0 -> "Not yet used"; 1 -> "Used once"; else -> "Used $uses times" }
}
internal data class LearningGraph(val stars: List<Star>, val edges: List<Pair<String, String>>,
    val notes: List<Pair<String, String>>)

internal fun learningGraph(data: JSONObject): LearningGraph {
    if (data.optJSONArray("nodes") == null) throw GatewayError("This gateway didn’t return a learning graph.")
    val stars = data.rows("nodes").filter { it.text("id").isNotBlank() }.distinctBy { it.text("id") }.map {
        val memory = it.text("kind") == "memory"
        Star(it.text("id"), it.text("label", "id"), it.text("category").ifEmpty { if (memory) "Memory" else "General" },
            memory, it.optInt("useCount").coerceAtLeast(0),
            (it.opt("pinned") as? Number)?.toDouble()?.let { value -> value != 0.0 } ?: (it.text("pinned").lowercase() in setOf("yes", "1", "true")),
            it.text("createdBy"), it.text("state").ifEmpty { "active" }, it.text("memorySource"))
    }
    val ids = stars.map { it.id }.toSet()
    val edges = data.rows("edges").mapNotNull {
        val a = it.text("source")
        val b = it.text("target")
        if (a == b || a !in ids || b !in ids) null else if (a < b) a to b else b to a
    }.distinct()
    val notes = data.rows("memory").filter { it.text("title", "body").isNotBlank() }
        .map { it.text("title", "source").ifBlank { "Memory" } to it.text("body") }
    return LearningGraph(stars, edges, notes)
}

internal enum class LearningFilter(val label: String) {
    All("All"), Used("Used"), Learned("Learned"), Skills("Skills"), Memory("Memories");
    fun matches(node: Star) = when (this) {
        All -> true
        Used -> node.uses > 0
        Learned -> node.learned
        Skills -> !node.memory
        Memory -> node.memory
    }
}

internal fun LearningGraph.related(star: Star): List<Star> {
    val ids = edges.mapNotNull { (one, two) -> when (star.id) { one -> two; two -> one; else -> null } }.toSet()
    return stars.filter { it.id in ids }.sortedByDescending { it.memory }
}

internal fun learningHistory(data: JSONObject): LearningGraph {
    if (data.optJSONArray("buckets") == null) throw GatewayError("Learning history isn’t available on this gateway.")
    val stars = data.rows("buckets").asReversed().flatMap { bucket ->
        bucket.rows("nodes").filter { it.text("id").isNotBlank() }.map { node ->
            val category = listOf(bucket.text("date"), bucket.text("label")).filter { it.isNotBlank() }.joinToString(" · ")
            Star(node.text("id"), node.text("fullLabel", "label", "id"), category,
                node.text("id").startsWith("memory:") || node.text("style").contains("memor", true), 0, false)
        }
    }
    return LearningGraph(stars.distinctBy { it.id }, emptyList(), emptyList())
}

@Composable internal fun LearningPage(m: HqModel, api: HqApi, map: Boolean) = key(api, api.profile, map) {
    var list by remember { mutableStateOf(!map || m.prefs.optBoolean("starList")) }
    var filter by remember { mutableStateOf(LearningFilter.All) }
    val trail = remember { mutableStateListOf<Star>() }
    var search by remember { mutableStateOf("") }
    val scroll = rememberLazyListState()
    LaunchedEffect(filter, search) { scroll.requestScrollToItem(0) }
    Remote(api, map, read = {
        if (map) learningGraph(api.request("/api/learning/graph"))
        else learningHistory(api.rpc("learning.frames", obj("cols" to 80, "rows" to 18, "frames" to 1)))
    }) { graph, refresh ->
        val active = trail.lastOrNull()
        fun open(node: Star) {
            val existing = trail.indexOf(node)
            if (existing < 0) trail.add(node) else while (trail.size > existing + 1) trail.removeAt(trail.lastIndex)
        }
        fun close() { if (trail.isNotEmpty()) trail.removeAt(trail.lastIndex) }
        BackHandler(active != null, ::close)
        if (active != null) {
            key(active) {
                LearningDetail(m, api, active, !map, graph.related(active), ::open, ::close) {
                    trail.clear()
                    refresh()
                }
            }
            return@Remote
        }
        val stars = graph.stars.filter { node ->
            filter.matches(node) && (node.title + " " + node.category).contains(search.trim(), true)
        }
        val notes = graph.notes.filter { (filter == LearningFilter.All || filter == LearningFilter.Memory) &&
            (it.first + " " + it.second).contains(search.trim(), true) }
        Column {
            LazyColumn(Modifier.weight(1f).testTag("learning.list"), state = scroll) {
                item {
                    Section(if (map) "Skills & memory · @" + api.profile else "Learning history · @" + api.profile) {
                        if (map) ActionIcon(if (list) "Show map" else "Show list",
                            if (list) Icons.Rounded.Hub else Icons.AutoMirrored.Rounded.List) {
                            list = !list
                            m.set("starList", list)
                        }
                        ActionIcon("Refresh learning history", Icons.Rounded.Refresh, refresh)
                    }
                    if (api.readOnly) Text("Read-only connection", Modifier.padding(horizontal = 20.dp), color = muted)
                    if (map) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        for (option in LearningFilter.entries)
                            FilterChip(option == filter, { filter = option }, { Text(option.label) })
                    }
                }
                if (stars.isEmpty() && notes.isEmpty()) item { EmptyState("No entries", "Try a different search or check another Bot.") }
                if (!list && stars.isNotEmpty()) item { StarChart(stars, graph.edges, ::open) }
                stars.groupBy { it.category }.forEach { (section, nodes) ->
                    item { Section(section.ifEmpty { "Entries" }) }
                    items(nodes, key = { it.id }) { star ->
                        LinkRow(star.title, if (star.memory) "memory" else "skills",
                            if (!map) star.kind else listOf(if (star.pinned) "Pinned" else "",
                                if (star.memory) star.kind else star.usage, if (star.learned) "Learned" else "")
                                .filter { it.isNotEmpty() }.joinToString(" · "),
                            { open(star) })
                    }
                }
                if (notes.isNotEmpty()) item { Section("Memory") }
                items(notes) { (title, body) -> MemoryCard(title, body) }
            }
            SearchField(search, "Search learning history", { search = it })
        }
    }
}

@Composable private fun MemoryCard(title: String, body: String) {
    var expanded by remember(body) { mutableStateOf(false) }
    var long by remember(body) { mutableStateOf(false) }
    Column(Modifier.padding(horizontal = 20.dp, vertical = 8.dp)) {
        Text(title, fontWeight = FontWeight.Medium)
        SelectionContainer {
            Text(body, color = muted, maxLines = if (expanded) Int.MAX_VALUE else 4,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                onTextLayout = { if (!expanded) long = it.hasVisualOverflow })
        }
        if (long) TextButton({ expanded = !expanded }) { Text(if (expanded) "Show less" else "Show more") }
    }
}

@Composable private fun StarChart(all: List<Star>, edges: List<Pair<String, String>>, select: (Star) -> Unit) {
    val stars = remember(all) { all.sortedByDescending { it.uses }.take(200) }
    val positions = remember(stars) {
        stars.mapIndexed { index, star ->
            val radius = sqrt((index + .5) / (stars.size + .5)) * .39
            val angle = index * 2.39996
            star.id to Offset((radius * cos(angle)).toFloat(), (radius * sin(angle)).toFloat())
        }.toMap()
    }
    val palette = listOf(Color(0xffa3d4f0), Color(0xffebb6ff), Color(0xffa3e3ce), Color(0xffffcb85), Color(0xffffa3b2))
    var zoom by remember(stars) { mutableFloatStateOf(1f) }
    var pan by remember(stars) { mutableStateOf(Offset.Zero) }
    val font = with(LocalDensity.current) { 12.sp.toPx() }
    val paint = remember(font) { android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG).apply {
        color = Color.White.toArgb()
        textAlign = android.graphics.Paint.Align.CENTER
        textSize = font
    } }
    Canvas(Modifier.fillMaxWidth().padding(16.dp).height(320.dp).clip(RoundedCornerShape(22.dp))
        .background(Color(0xff151927)).semantics {
            contentDescription = "Star Map with " + stars.size + " entries. Choose an entry from the list below."
        }.pointerInput(stars) {
            detectTransformGestures { center, shift, factor, _ ->
                val next = (zoom * factor).coerceIn(1f, 6f)
                val origin = center - Offset(size.width / 2f, size.height / 2f)
                val moved = origin + (pan - origin) * (next / zoom) + shift
                val limit = min(size.width, size.height) * (next - 1f) * .52f
                pan = Offset(moved.x.coerceIn(-limit, limit), moved.y.coerceIn(-limit, limit))
                zoom = next
            }
        }.pointerInput(stars) {
            detectTapGestures(onDoubleTap = { zoom = 1f; pan = Offset.Zero }, onTap = { tap ->
                val center = Offset(size.width / 2f, size.height / 2f) + pan
                val scale = min(size.width, size.height) * zoom
                fun distance(s: Star) = (center + positions.getValue(s.id) * scale - tap).getDistance()
                stars.minByOrNull(::distance)?.takeIf { distance(it) < 28.dp.toPx() }?.let(select)
            })
        }) {
        val coords = positions.mapValues { center + pan + it.value * (size.minDimension * zoom) }
        edges.forEach { (a, b) ->
            val one = coords[a]
            val two = coords[b]
            if (one != null && two != null) drawLine(Color(0xff4a5369), one, two, 1.dp.toPx())
        }
        stars.forEachIndexed { i, star ->
            val point = coords.getValue(star.id)
            val color = palette[Math.floorMod(star.category.hashCode(), palette.size)]
            val radius = (4 + min(star.uses, 24) * .17f).dp.toPx()
            drawCircle(color.copy(.15f), radius * 2.3f, point)
            drawCircle(color, radius, point)
            if (star.pinned) drawCircle(Color.White, radius * .42f, point)
            if (i < 12 * zoom) drawIntoCanvas { canvas ->
                canvas.nativeCanvas.drawText(star.title.take(22), point.x, point.y + radius + font * 1.25f, paint)
            }
        }
    }
}

@Composable private fun LearningDetail(
    m: HqModel, api: HqApi, node: Star, history: Boolean, related: List<Star>,
    open: (Star) -> Unit, close: () -> Unit, changed: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var editing by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf(false) }
    var reviewing by remember { mutableStateOf(false) }
    val generation = remember { m.workEpoch }
    fun current() = m.api === api && m.workEpoch == generation && m.inForeground && !m.switching &&
        m.nav.page == "memory" && m.currentGateway(api)
    Remote(node, read = { api.learningEntry(node, history) }) { entry, _ ->
        val body = entry.content
        fun leave() {
            when {
                busy -> Unit
                editing && text != body -> discard = true
                editing -> editing = false
                else -> close()
            }
        }
        BackHandler(editing || busy, ::leave)
        fun save(remove: Boolean) {
            if (busy || !entry.writable || !current()) return
            busy = true
            scope.launch {
                try {
                    api.changeLearningNote(node, entry, if (remove) null else text, ::current)
                    if (current()) {
                        m.notice = if (remove) "Note removed." else "Note saved."
                        changed()
                    }
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (e: Exception) {
                    if (current()) m.warn(e)
                } finally { busy = false }
            }
        }
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Section(node.title) { ActionIcon("Back to list", Icons.AutoMirrored.Rounded.ArrowBack, ::leave) }
            val by = when (node.creator) {
                "agent" -> "Learned by Hermes"
                "learn" -> "Taught by you"
                "user" -> "Created by you"
                else -> ""
            }
            val metadata = listOf("@" + api.profile, node.kind, node.category, by,
                if (!history && !node.memory) node.usage else "", if (node.pinned) "Pinned" else "",
                node.state.takeUnless { it == "active" }.orEmpty().replace('_', ' '))
            Text(metadata.filter { it.isNotEmpty() }.joinToString(" · "), Modifier.padding(horizontal = 20.dp), color = muted)
            if (editing) {
                OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(16.dp).testTag("memory.editor"),
                    label = { Text("Note") }, minLines = 4, maxLines = 12, enabled = !busy,
                    isError = !validNoteBody(text))
                if (!validNoteBody(text)) Text("Enter a single note with no § separator lines.",
                    Modifier.padding(horizontal = 20.dp), color = MaterialTheme.colorScheme.error)
                Row(Modifier.padding(horizontal = 16.dp)) {
                    TextButton(::leave, enabled = !busy) { Text("Cancel") }
                    Button({ reviewing = true }, enabled = !busy && validNoteBody(text) && text.trim() != body.trim()) { Text("Save") }
                }
            } else {
                SelectionContainer { Text(body.ifBlank { "No text in this entry." }, Modifier.padding(20.dp)) }
                if (entry.writable) {
                    LinkRow("Edit note", "edit", onClick = { text = body; editing = true })
                    LinkRow("Remove note", "delete", onClick = { deleting = true })
                } else if (entry.memory && history) {
                    Text(if (api.readOnly) "This connection is read-only." else
                        "Read only. The gateway didn’t confirm an editable version of this note.",
                        Modifier.padding(horizontal = 20.dp), color = muted)
                }
                if (related.isNotEmpty()) {
                    Section("Related")
                    related.forEach { next ->
                        LinkRow(next.title, if (next.memory) "memory" else "skills", next.kind, { open(next) })
                    }
                }
            }
        }
        if (deleting) Confirm("Remove this note?", "This removes the note from @" + api.profile + " on this gateway.",
            "Remove", { deleting = false }, true) { save(true) }
        if (reviewing) Confirm("Save note for @" + api.profile + "?", "This changes the Bot’s memory across devices.",
            "Save note", { reviewing = false }) { save(false) }
        if (discard) Confirm("Discard changes?", "Your latest edits haven’t been saved.",
            "Discard", { discard = false }, true) { editing = false }
    }
}
