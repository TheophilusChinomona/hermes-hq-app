package com.hqbot.android

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.slideInHorizontally
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.ExpandLess
import androidx.compose.material.icons.rounded.ExpandMore
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowLeft
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.systemGestureExclusion
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import org.json.JSONObject

internal enum class ChatEdge(val key: String, val label: String, val description: String) {
    CHATS("chats", "Chats", "This Bot’s chats and projects"),
    SIDE("sideQuestion", "Side Question", "Ask without interrupting the current reply"),
    THREADS("threads", "Threads", "Threads in this chat"),
    BROWSER("browser", "Browser", "Watch this chat’s browser"),
    OFF("off", "Off", "Hide the tab and turn off the gesture");

    companion object {
        fun current(prefs: JSONObject) = entries.find { it.key == prefs.text("swipeLeft") } ?: CHATS
    }
}

@Composable internal fun ChatEdgeChoice(m: HqModel) {
    val current = ChatEdge.current(m.prefs)
    var open by remember { mutableStateOf(false) }
    SettingAnchor(m, "chat", "swipeLeft") {
        LinkRow("Swipe Left in a Bot’s Chat", "sessions", current.label, { open = true })
    }
    if (open) AlertDialog(onDismissRequest = { open = false }, title = { Text("Chat edge tab") }, text = {
        Column(Modifier.verticalScroll(rememberScrollState())) {
            Text("Tap the tab or swipe inward to open your choice.", color = muted)
            ChatEdge.entries.filterNot { m.engine == Engine.OPENCLAW && it == ChatEdge.THREADS }.forEach { option ->
                Row(Modifier.fillMaxWidth().clickable {
                    m.set("swipeLeft", option.key)
                    open = false
                }.semantics { selected = current == option; role = Role.RadioButton }
                    .padding(vertical = 9.dp), verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(current == option, onClick = null)
                    Column(Modifier.padding(start = 12.dp)) {
                        Text(option.label)
                        Text(option.description, style = MaterialTheme.typography.bodySmall, color = muted)
                    }
                }
            }
        }
    }, confirmButton = { TextButton({ open = false }) { Text("Done") } })
}

internal fun drawerItems(ref: ThreadRef, threads: List<ThreadRef>, main: String, filter: String, query: String,
                         pins: Set<String>, chats: Map<String, ChatSnapshot>, drafts: Map<String, Draft>): List<ThreadRef> {
    val term = query.trim()
    return threads.asSequence().filter { it.profile == ref.profile && !it.fresh && !it.archived &&
        it.sid != main && !it.hidden }.distinctBy { it.sid }.filter { row ->
        drawerMatch(row, filter, term, pins, chats[row.key], drafts[row.key])
    }.sortedWith(compareByDescending<ThreadRef> { it.key in pins }.thenByDescending { it.updated }).toList()
}

@Composable internal fun BoxScope.ChatEdgeHandle(m: HqModel, ref: ThreadRef, action: (ChatEdge) -> Unit) {
    val option = ChatEdge.current(m.prefs).let {
        if (it == ChatEdge.THREADS && m.engine == Engine.OPENCLAW) ChatEdge.CHATS else it
    }
    if (option == ChatEdge.OFF) return
    val towardsStart = if (LocalLayoutDirection.current == LayoutDirection.Ltr) -1 else 1
    val open by rememberUpdatedState { action(option) }
    val others = (m.ordinaryThreads + m.taskLinks.rows).filter { it.profile == ref.profile && !it.archived && it.key != ref.key }
    val attention = others.count { it.unread || m.chats[it.key]?.questions?.isNotEmpty() == true }
    val working = others.any { m.chats[it.key]?.running == true }
    val showStatus = option == ChatEdge.CHATS
    val tint = when {
        showStatus && attention > 0 -> MaterialTheme.colorScheme.error
        showStatus && working -> accent
        else -> muted
    }
    Box(Modifier.align(Alignment.CenterEnd).width(38.dp).height(86.dp)
        // Reserve only the visible handle. Back remains available everywhere else on the edge.
        .systemGestureExclusion().testTag("chat-edge").semantics {
            role = Role.Button
            contentDescription = "Open " + option.label
            if (showStatus) stateDescription = when {
                attention > 0 -> "$attention unread"
                working -> "Bot working"
                else -> "Up to date"
            }
        }.pointerInput(towardsStart, ref.key) {
            var delta = 0f
            detectHorizontalDragGestures(onDragStart = { delta = 0f }, onDragEnd = {
                if (delta >= 28.dp.toPx()) open()
            }) { change, dx -> change.consume(); delta += dx * towardsStart }
        }.clickable { open() }, contentAlignment = Alignment.CenterEnd) {
        Box(Modifier.width(18.dp).height(56.dp).controlPlate(m.prefs.optBoolean("contrast"),
            RoundedCornerShape(topStart = 18.dp, bottomStart = 18.dp)),
            contentAlignment = Alignment.Center) {
            Icon(Icons.AutoMirrored.Rounded.KeyboardArrowLeft, null, Modifier.size(18.dp), tint = tint)
        }
    }
}

@Composable internal fun ChatDrawer(m: HqModel, ref: ThreadRef, onlyThreads: Boolean, fromBots: Boolean = false,
                                    allBots: Boolean = false, close: () -> Unit) {
    val anchor = remember { m.account?.key }
    var profile by remember(ref.key, onlyThreads, allBots) { mutableStateOf(if (allBots && !onlyThreads) "" else ref.profile) }
    val roster = mainBotChoices(m.bots, m.prefs).filter { m.origin == null || it.key == m.origin.profile }.map(m::styled)
    val all = profile.isEmpty()
    val bot = m.bots.singleOrNull { it.key == profile }?.let(m::styled)
    val active = if (all) roster else listOfNotNull(bot)
    val label = if (all) "All Bots" else bot?.name.orEmpty()
    var searching by remember(ref.key, onlyThreads) { mutableStateOf(false) }
    var expanded by remember(profile) { mutableStateOf(emptyList<String>()) }
    if (anchor == null || m.account?.key != anchor || active.isEmpty()) {
        LaunchedEffect(Unit) { close() }
        return
    }
    // The drawer itself closes when leaving this conversation. A restored search
    // must not silently filter the next drawer opened from the same chat tab.
    var query by remember(ref.key, onlyThreads) { mutableStateOf("") }
    var filter by remember(ref.key, onlyThreads) { mutableStateOf("All") }
    var menu by remember { mutableStateOf<ThreadRef?>(null) }
    val ordinary = m.ordinaryThreads
    val pins = ordinary.filter { m.isPinned(it) }.mapTo(hashSetOf()) { it.key }
    val owners = active.associateBy(Bot::key)
    val tasks = if (onlyThreads) emptyList() else m.taskLinks.rows.filter { row ->
        row.profile in owners && !row.archived && row.key !in m.deletingKeys
    }
    val linked = if (!drawerListsTasks(filter, query)) emptyList() else tasks.filter { row ->
        val owner = owners.getValue(row.profile)
        val term = query.trim().takeUnless { owner.name.contains(it, true) || row.profile.contains(it, true) }.orEmpty()
        drawerMatch(row, filter, term, emptySet(), m.chats[row.key], m.drafts[row.key])
    }
    val shortcuts = m.prefs.namesOf("botChatShortcuts")
    val candidates = if (onlyThreads || !fromBots || profile != ref.profile) ordinary else ordinary.filter {
        it.key in shortcuts || it.sid == bot?.primaryChat || m.projectFor(it)?.keepChats != true
    }
    fun directory(selection: String, text: String, links: List<ThreadRef>): DrawerDirectory {
        val saved = drawerDirectory(active, candidates, selection, text, pins, m.chats, m.drafts, m.deletingKeys)
        return saved.copy(conversations = saved.conversations + links)
    }
    val data = if (onlyThreads) {
        val threads = m.childrenOf(ref).sortedByDescending { it.startedAt }.map(m::threadRef).filter {
            query.isBlank() || it.title.contains(query.trim(), true) || it.preview.contains(query.trim(), true)
        }
        DrawerDirectory(emptyList(), threads)
    } else {
        directory(filter, query, linked)
    }
    // The chips count task chats even while the plain list leaves them out.
    val complete = if (onlyThreads) data else directory("All", "", tasks)
    val projectsEnabled = !onlyThreads && m.engine != Engine.OPENCLAW
    val projectCatalogs = rememberDrawerIndex(m, profile, projectsEnabled && !all && ordinary.any {
        it.profile == profile && !it.hidden && !it.archived && it.drawerProject() != null
    })
    val projects = remember(ordinary, profile, roster, projectsEnabled, m.deletingKeys, projectCatalogs) {
        if (!projectsEnabled) emptyList() else drawerProjects(profile, roster, ordinary, m.deletingKeys, projectCatalogs)
    }
    val counts = complete.counts(m.chats).copy(projects = projects.size)
    val clock = LocalListClock.current
    val threads = data.conversations
    val grouped = if (query.isBlank() && filter == "All") projects else emptyList()
    val insideFolders = grouped.asSequence().filter { all || it.key in expanded }
        .flatMap { it.members.asSequence() }.mapTo(hashSetOf()) { it.key }
    var archive by remember(profile) { mutableStateOf(false) }
    val chronological = if (onlyThreads) emptyMap() else threads.filter {
        it.planChat == null && it.key !in insideFolders
    }.groupBy { row ->
        when {
            row.needsAnswer(m.chats[row.key]) || row.working(m.chats[row.key]) || row.unread -> "Active"
            row.key in pins -> "Pinned"
            else -> clock.group(row.updated)
        }
    }
    val position = rememberLazyListState()
    LaunchedEffect(profile, filter, query) { position.requestScrollToItem(0) }
    val rtl = LocalLayoutDirection.current == LayoutDirection.Rtl
    val sign = if (rtl) -1 else 1
    val animate = !m.prefs.optBoolean("reduceMotion")
    var visible by remember { mutableStateOf(!animate) }
    LaunchedEffect(Unit) { visible = true }
    val dismiss = { if (archive) archive = false else close() }
    Dialog(onDismissRequest = dismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val width = if (maxWidth < 600.dp) maxWidth else minOf(490.dp, maxWidth * .7f)
            Box(Modifier.fillMaxSize().clickable(onClickLabel = "Close chat list", onClick = close))
            AnimatedVisibility(visible, Modifier.align(Alignment.CenterEnd),
                enter = slideInHorizontally(tween(180)) { it * sign }) {
                Surface(Modifier.width(width).fillMaxHeight().testTag("chat-drawer").semantics {
                    paneTitle = if (onlyThreads) "Threads" else label + " chats"
                }.pointerInput(sign) {
                    var total = 0f
                    detectHorizontalDragGestures(onDragStart = { total = 0f }, onDragEnd = {
                        if (total > 64.dp.toPx()) dismiss()
                    }) { change, dx -> total += dx * sign; change.consume() }
                }, shape = if (width == maxWidth) androidx.compose.ui.graphics.RectangleShape
                    else RoundedCornerShape(topStart = 24.dp, bottomStart = 24.dp)) {
                    if (archive) DrawerArchive(m, active, dismiss) else Column(Modifier.fillMaxSize().imePadding()) {
                        if (onlyThreads) {
                            Header("Threads", label, close)
                            SearchField(query, "Search threads", { query = it })
                        } else {
                            DrawerToolbar(m, bot, roster, counts, filter, onFilter = { filter = it },
                                onScope = { profile = it; filter = "All"; query = ""; searching = false },
                                close = close, searching = searching, query = query, search = {
                                    query = it.orEmpty()
                                    searching = it != null
                                })
                            if (filter !in listOf("All", "Working"))
                                SessionFilterStrip("", filter) { filter = "All" }
                        }
                        LazyColumn(Modifier.fillMaxWidth().weight(1f).testTag("drawer.list"), state = position,
                            contentPadding = PaddingValues(bottom = 20.dp)) {
                            items(data.primary, key = { "primary." + it.bot.key }) { entry ->
                                val owner = entry.bot
                                val target = entry.conversation
                                val draft = m.drafts[target.key]
                                val detail = when {
                                    target.needsAnswer(m.chats[target.key]) -> "Needs you"
                                    target.working(m.chats[target.key]) -> "Working"
                                    draft?.canSend == true -> "Draft · " + draft.text.ifEmpty { "Attachment" }
                                    else -> if (all) target.preview else "Main chat with " + owner.name
                                }
                                Box(Modifier.testTag("drawer.primary." + owner.key)) {
                                    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp)
                                        .background(if (!fromBots && target.key == ref.key) accent.copy(alpha = .14f)
                                            else Color.Transparent, RoundedCornerShape(20.dp))
                                        .clickable(role = Role.Button) {
                                        val live = m.bots.singleOrNull { it.key == owner.key }
                                        if (live != null && m.account?.key == anchor &&
                                            primaryThread(live, m.threads).key == target.key && target.key !in m.deletingKeys) {
                                            close()
                                            if (fromBots || target.key != ref.key) m.openBot(live)
                                        }
                                    }.heightIn(min = 60.dp).padding(horizontal = 12.dp, vertical = 7.dp),
                                        verticalAlignment = Alignment.CenterVertically) {
                                        Face(owner, 34.dp)
                                        Spacer(Modifier.width(12.dp))
                                        Column(Modifier.weight(1f)) {
                                            Text(if (all) owner.name else "Bot Chat", style = MaterialTheme.typography.titleMedium)
                                            if (detail.isNotBlank()) Text(detail, color = muted, maxLines = 2,
                                                overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.bodyMedium)
                                        }
                                    }
                                }
                            }
                            if (!onlyThreads && filter == "All" && query.isBlank() && m.engine != Engine.OPENCLAW && m.origin == null) {
                                item("section.projects") {
                                    Section("Projects") {
                                        TextButton({
                                            close()
                                            m.navigate(if (all) "projects" else "projects-for/" + profile)
                                        }) { Text(if (all) "Browse" else "All projects") }
                                    }
                                }
                            }
                            if (data.count == 0 && grouped.isEmpty()) item {
                                EmptyState(if (query.isNotEmpty()) "No matches" else if (onlyThreads) "No threads yet" else "No other chats",
                                    if (onlyThreads) "Choose Reply in thread on a message to start a thread."
                                    else "Start a new chat or change the filter.")
                            }
                            fun LazyListScope.rows(list: List<ThreadRef>, shared: Boolean = false, prefix: String = "") {
                                items(list, key = { "chat." + prefix + it.key }) { row ->
                                    val tag = if (all || shared && row.profile != profile) row.key else row.sid
                                    Box(Modifier.fillMaxWidth().testTag("drawer-chat-" + tag).background(
                                        if (!fromBots && row.key == ref.key) accent.copy(alpha = .1f) else Color.Transparent)
                                        .semantics { selected = !fromBots && row.key == ref.key }) {
                                        ChatRow(m, row, {
                                            if (m.account?.key == anchor && row.key !in m.deletingKeys) {
                                                close()
                                                if (fromBots || row.key != ref.key) {
                                                    when {
                                                        onlyThreads -> m.openNested(row)
                                                        row.planChat != null -> m.taskLinks.open(row)
                                                        else -> m.open(row)
                                                    }
                                                }
                                            }
                                        }, { menu = row }, inDrawer = !onlyThreads && !shared)
                                    }
                                }
                            }
                            for (group in grouped) {
                                val key = group.key
                                val owner = owners[group.owner] ?: continue
                                val canBrowse = group.id.isNotBlank() && m.origin == null
                                val direct = !all && !group.shared && canBrowse
                                val open = !direct && key in expanded
                                val browse: () -> Unit = {
                                    if (m.account?.key == anchor && m.bots.any { it.key == owner.key }) {
                                        close()
                                        m.navigate("projects-for/" + owner.key + "/" + group.id)
                                    }
                                }
                                item("project." + key) {
                                    DrawerProjectLine(group, if (all) owner.name + " · " else "", direct, open) {
                                        if (direct) browse()
                                        else expanded = if (open) expanded - key else expanded + key
                                    }
                                }
                                if (open) {
                                    if (canBrowse) item("details." + key) {
                                        LinkRow("Open project", "projects", owner.name, browse)
                                    }
                                    rows(group.members, group.shared, key + "/")
                                }
                            }
                            if (onlyThreads) rows(threads)
                            if (linked.isNotEmpty()) {
                                item("heading.tasks") { Section("Task chats") }
                                rows(linked)
                            }
                            for (heading in listOf("Active", "Pinned", "Today", "Yesterday", "This Week", "Older")) {
                                val members = chronological[heading] ?: continue
                                item("heading." + heading) { Section(heading) }
                                rows(members)
                            }
                            if (!onlyThreads && filter == "All" && query.isBlank() && m.origin == null) {
                                item("archive") {
                                    Section("History")
                                    Box(Modifier.testTag("drawer.archive")) {
                                        LinkRow("Archived", "archive", onClick = { archive = true })
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        menu?.let { ChatOptions(m, it) { menu = null } }
    }
}
