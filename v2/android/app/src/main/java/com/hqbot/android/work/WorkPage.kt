@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.work

import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.text.format.DateFormat
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.HqApi
import com.hqbot.android.groupedBackground
import java.time.LocalDate
import java.time.LocalTime
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import androidx.compose.ui.platform.LocalWindowInfo
import kotlinx.coroutines.delay
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal val workRoutes = setOf("tasks", "goals", "kanban", "jobs", "inbox")

/** The window owns navigation and pins. The active list owns its search and creation controls. */
@Composable
internal fun WorkPage(route: String, api: HqApi, drafts: WorkDrafts, onDraft: (String) -> Unit,
                      taskAlert: com.hqbot.android.AlertTarget? = null,
                      onHandled: (com.hqbot.android.AlertTarget) -> Unit = {},
                      proposal: com.hqbot.android.offers.OfferDestination? = null,
                      onProposalOpened: (com.hqbot.android.offers.OfferDestination) -> Unit = {},
                      onTasksChanged: (Boolean?) -> Unit = {}) {
    key(api.accountId, api.profile, api.demo, route) {
        val scope = rememberCoroutineScope()
        val draft by rememberUpdatedState(onDraft)
        val currentApi by rememberUpdatedState(api)
        val haptics = LocalHapticFeedback.current
        val host = remember { WorkHost(WorkClient(api) { currentApi }, scope, drafts) { draft(it) } }
        SideEffect { host.haptic = { haptics.performHapticFeedback(HapticFeedbackType.LongPress) } }
        CompositionLocalProvider(LocalWork provides host) {
            GuardWorkChanges(host)
            when (route) {
                "tasks", "goals" -> PlanningPage(host, route == "goals", taskAlert, onHandled, onTasksChanged, proposal, onProposalOpened)
                "kanban" -> KanbanPage(host)
                "jobs", "inbox" -> SchedulesPage(host, route == "inbox")
                else -> EmptyGroup("This page is unavailable", "Return to your workspace and select a work page.")
            }
        }
    }
}

internal val LocalWork = staticCompositionLocalOf<WorkHost> { error("Work controls require WorkPage.") }
internal class WorkPanel(val key: Int, val render: @Composable () -> Unit, val planPlace: PlanPlace? = null) {
    var dirty = false
    var leaving: (() -> Unit)? = null
}
internal data class Notice(val text: String, val error: Boolean = false, val label: String? = null, val action: (() -> Unit)? = null)
internal data class Decision(val title: String, val text: String, val action: String, val danger: Boolean,
                             val cancel: String, val proceed: () -> Unit)

internal class Finder {
    var open by mutableStateOf(false)
    var query by mutableStateOf("")
    fun close() {
        open = false
        query = ""
    }
}

// Retain unsent text when the parent switches work routes. Never persist it to HQ or another account.
internal class WorkDrafts {
    private val positions = mutableMapOf<Boolean, PlanTrail>()
    fun position(goalsOnly: Boolean) = positions.getOrPut(goalsOnly) { PlanTrail(goalsOnly) }
    val hasPlanDraft get() = positions.values.any { it.hasDraft }
    val tasks = mutableStateMapOf<String, TaskCapture>()
    val promotedSteps = mutableStateMapOf<Pair<String, String>, String>()
    val cards = mutableStateMapOf<String, CardCapture>()
    val comments = mutableStateMapOf<Pair<String, String>, String>()
    val jobs = mutableStateMapOf<String, JobCapture>()
}

internal class WorkHost(
    val client: WorkClient, private val scope: CoroutineScope, val drafts: WorkDrafts,
    private val onDraft: (String) -> Unit
) {
    val stack = mutableStateListOf<WorkPanel>()
    var planChats: PlanChatHost? = null
    private var serial = 0
    var busy by mutableStateOf(false)
    var notice by mutableStateOf<Notice?>(null)
    var confirm by mutableStateOf<Decision?>(null)
    var haptic: () -> Unit = {}
    var search: Finder? = null
    var removeState: (Int) -> Unit = {}

    fun push(place: PlanPlace? = null, content: @Composable () -> Unit) {
        if (busy) return
        notice = null
        stack.add(WorkPanel(++serial, content, place))
    }

    fun pop(count: Int = 1) {
        notice = null
        repeat(count.coerceAtMost(stack.size)) {
            val panel = stack.removeAt(stack.lastIndex)
            removeState(panel.key)
            panel.leaving?.invoke()
        }
    }

    fun back() {
        if (busy) return
        if (search?.open == true) {
            search?.close()
        } else if (stack.lastOrNull()?.dirty == true) {
            ask("Discard changes?", "Your edits are only on this device. Discarding them leaves the saved version unchanged.",
                "Discard changes", danger = true, cancel = "Keep editing") { pop() }
        } else if (stack.isNotEmpty()) pop()
    }

    fun ask(title: String, text: String, action: String, danger: Boolean = false, cancel: String = "Cancel", proceed: () -> Unit) {
        if (!busy) confirm = Decision(title, text, action, danger, cancel, proceed)
    }

    fun info(text: String, label: String? = null, action: (() -> Unit)? = null) {
        notice = Notice(text, label = label, action = action)
    }

    fun problem(reason: String, label: String? = null, action: (() -> Unit)? = null) {
        notice = Notice(reason, true, label, action)
    }

    fun draft(text: String) = push { DraftPanel(this, text) }
    fun insert(text: String) {
        if (busy || text.isBlank()) return
        pop()
        onDraft(text.trim())
    }

    // Claim the mutation slot synchronously, before a second tap can launch another request.
    fun <T> submit(
        request: suspend () -> T, failed: (Exception) -> Unit = { problem(it.workReason()) }, success: (T) -> Unit
    ) {
        if (busy) return
        busy = true
        notice = null
        scope.launch {
            val result = try {
                withContext(Dispatchers.IO) { request() }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (e: Exception) {
                busy = false
                failed(e)
                return@launch
            } finally {
                busy = false
            }
            success(result)
        }
    }
}

internal class WorkLoad<T : Any> {
    var data by mutableStateOf<T?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    // A refresh is a read request, even if a detail hides the list or the UI
    // hasn't recomposed yet. Replace the stream when switching owners.
    private var reads by mutableStateOf(MutableStateFlow(0L))

    fun update(transform: (T) -> T) {
        data = data?.let(transform)
    }

    fun refresh(clear: Boolean = false) {
        error = null
        if (clear) {
            data = null
            reads = MutableStateFlow(0L)
        } else reads.update { it + 1 }
    }

    @Composable
    fun Load(key: Any? = Unit, request: suspend () -> T) {
        val source = reads
        val latest by rememberUpdatedState(request)
        LaunchedEffect(this, source, key) { observe(source) { latest } }
    }

    /** The reader can be owned by either a composable or an explicit selection.
     * Replacing the selection must start a read even if its old panel is closing. */
    internal suspend fun observe(
        source: MutableStateFlow<Long> = reads,
        dispatcher: kotlinx.coroutines.CoroutineDispatcher = Dispatchers.IO,
        currentRequest: () -> (suspend () -> T),
    ) {
        source.collectLatest { generation ->
            fun current() = reads === source && generation == source.value
            if (!current()) return@collectLatest
            loading = true
            error = null
            try {
                val request = currentRequest()
                val result = withContext(dispatcher) { request() }
                if (current()) data = result
            } catch (cancelled: CancellationException) {
                currentCoroutineContext().ensureActive()
                if (current()) error = "The read was interrupted. Try again."
            } catch (e: Exception) {
                if (current()) error = e.workReason()
            } finally {
                if (current()) loading = false
            }
        }
    }
}

/** Only the focused detail watches already-running work. Edits, dialogs and failed reads stop it. */
@Composable
internal fun RefreshRunning(active: Boolean, refresh: () -> Unit) {
    val host = LocalWork.current
    val watch = active && !host.client.demo && !host.busy && host.confirm == null && LocalWindowInfo.current.isWindowFocused
    val current by rememberUpdatedState(refresh)
    LaunchedEffect(watch) {
        if (watch) while (isActive) {
            delay(15_000)
            current()
        }
    }
}

@Composable
internal fun WorkFrame(host: WorkHost, wide: Boolean = false, grouped: Boolean = true, actions: @Composable RowScope.() -> Unit = {},
                       root: @Composable () -> Unit) {
    val holder = rememberSaveableStateHolder()
    SideEffect { host.removeState = { holder.removeState(it) } }
    val panel = host.stack.lastOrNull()
    BackHandler(enabled = panel != null || host.busy) { host.back() }
    val background = if (grouped && panel == null && !com.hqbot.android.darkMode) Modifier.groupedBackground()
        else Modifier.background(MaterialTheme.colorScheme.surface)
    Column(
        Modifier.fillMaxSize().then(background).imePadding().onPreviewKeyEvent { event ->
            if (event.type != KeyEventType.KeyDown) false
            else when {
                event.key == Key.Escape && (host.stack.isNotEmpty() || host.search?.open == true) -> {
                    host.back()
                    true
                }
                event.key == Key.F && (event.isCtrlPressed || event.isMetaPressed) && host.search != null -> {
                    host.search?.open = true
                    true
                }
                else -> false
            }
        }, horizontalAlignment = Alignment.CenterHorizontally
    ) {
        val header = com.hqbot.android.LocalPageHeader.current
        if (panel == null) {
            if (header != null) header(actions)
            else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End, content = actions)
        }
        val width = if (wide && panel == null) Modifier else Modifier.widthIn(max = 820.dp)
        Column(width.fillMaxWidth().weight(1f).padding(horizontal = 12.dp)) {
            if (host.client.demo && header == null) {
                Text("Demo · Changes stay on this device", color = MaterialTheme.colorScheme.primary,
                    style = MaterialTheme.typography.labelMedium, modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp))
            }
            if (host.busy) LinearProgressIndicator(Modifier.fillMaxWidth().semantics { contentDescription = "Working" })
            host.notice?.let { n ->
                NoticeBox(n, { host.notice = null })
            }
            Box(Modifier.weight(1f).fillMaxWidth()) {
                holder.SaveableStateProvider(panel?.key ?: 0) {
                    if (panel == null) root() else panel.render()
                }
                if (host.busy) {
                    Box(Modifier.matchParentSize().clickable(onClickLabel = "Please wait") { })
                }
            }
        }
    }
    host.confirm?.let { decision ->
        AlertDialog(
            onDismissRequest = { host.confirm = null },
            title = { Text(decision.title) },
            text = { SelectionContainer { Text(decision.text, Modifier.verticalScroll(rememberScrollState())) } },
            dismissButton = { TextButton(onClick = { host.confirm = null }) { Text(decision.cancel) } },
            confirmButton = {
                TextButton(onClick = {
                    if (host.confirm === decision) {
                        host.confirm = null
                        decision.proceed()
                    }
                }) {
                    Text(decision.action, color = if (decision.danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)
                }
            }
        )
    }
}

@Composable
private fun DraftPanel(host: WorkHost, original: String) {
    var value by remember { mutableStateOf(original) }
    WorkEditor("Chat draft", "Insert draft", value != original, value.isNotBlank(), { host.insert(value) }) {
        Hint("This goes into the current conversation with ${host.client.primary}. You can edit it there before sending.")
        Field("Message", value, { value = it }, lines = 5, tag = "work.draft")
    }
}

@Composable
internal fun NoticeBox(notice: Notice, dismiss: (() -> Unit)? = null) {
    val colors = MaterialTheme.colorScheme
    Surface(shape = RoundedCornerShape(14.dp), modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        color = if (notice.error) colors.errorContainer else colors.secondaryContainer) {
        Row(Modifier.padding(start = 12.dp, end = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(notice.text, Modifier.weight(1f).padding(vertical = 10.dp).heightIn(max = 112.dp)
                .verticalScroll(rememberScrollState()).semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodyMedium)
            if (notice.action != null && notice.label != null) TextButton(onClick = {
                dismiss?.invoke()
                notice.action.invoke()
            }) { Text(notice.label, color = LocalContentColor.current) }
            if (dismiss != null) WorkIcon(Icons.Outlined.Close, "Dismiss notice", onClick = dismiss)
        }
    }
}

@Composable
internal fun LoadStatus(load: WorkLoad<*>, label: String) {
    if (load.loading || (load.error == null && load.data == null)) {
        LinearProgressIndicator(Modifier.fillMaxWidth().semantics { contentDescription = "Loading $label" })
    }
    load.error?.let { error ->
        NoticeBox(Notice("Couldn’t load $label. $error", true, "Retry") { load.refresh() })
    }
}

@Composable
internal fun WorkIcon(
    icon: ImageVector, description: String, enabled: Boolean = true, tag: String = "", onClick: () -> Unit
) {
    IconButton(onClick = onClick, enabled = enabled && !LocalWork.current.busy,
        modifier = Modifier.size(48.dp).then(if (tag.isBlank()) Modifier else Modifier.testTag(tag))) {
        Icon(icon, contentDescription = description, modifier = Modifier.size(22.dp))
    }
}

@Composable
internal fun DetailTop(title: String, actions: @Composable RowScope.() -> Unit = {}) {
    val host = LocalWork.current
    Row(Modifier.fillMaxWidth().heightIn(min = 52.dp), verticalAlignment = Alignment.CenterVertically) {
        WorkIcon(Icons.AutoMirrored.Outlined.ArrowBack, "Back from $title") { host.back() }
        Text(title, Modifier.weight(1f).semantics { heading() }, style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis)
        actions()
    }
}

@Composable
internal fun WorkEditor(
    title: String, action: String, dirty: Boolean, enabled: Boolean, save: () -> Unit,
    saveTag: String = "work.save", content: @Composable ColumnScope.() -> Unit
) {
    val host = LocalWork.current
    val panel = host.stack.lastOrNull()
    SideEffect { if (panel != null) panel.dirty = dirty }
    Column(Modifier.fillMaxSize()) {
        DetailTop(title) {
            Button(onClick = save, enabled = enabled && !host.busy, modifier = Modifier.testTag(saveTag),
                contentPadding = PaddingValues(horizontal = 14.dp, vertical = 10.dp)) { Text(action) }
        }
        FormContent(Modifier.weight(1f), content)
    }
}

@Composable
internal fun FormContent(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(start = 4.dp, end = 4.dp, top = 4.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp), content = content)
}

@Composable
internal fun WorkList(
    modifier: Modifier = Modifier, state: LazyListState = rememberLazyListState(), content: LazyListScope.() -> Unit
) {
    LazyColumn(modifier.fillMaxSize(), state = state, contentPadding = PaddingValues(top = 2.dp, bottom = 24.dp), content = content)
}

@Composable
internal fun WorkGroup(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Surface(modifier.fillMaxWidth().padding(vertical = 3.dp), color = colors.surfaceContainerLow,
        shape = RoundedCornerShape(16.dp), border = BorderStroke(0.7.dp, colors.outlineVariant.copy(alpha = 0.55f))) {
        Column(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(5.dp), content = content)
    }
}

@Composable
internal fun WorkRow(
    title: String, detail: String = "", modifier: Modifier = Modifier, onClick: (() -> Unit)? = null,
    leading: (@Composable () -> Unit)? = null, trailing: (@Composable () -> Unit)? = null,
    content: (@Composable ColumnScope.() -> Unit)? = null
) {
    val colors = MaterialTheme.colorScheme
    Surface(modifier.fillMaxWidth().padding(vertical = 3.dp), color = colors.surfaceContainerLow, shape = RoundedCornerShape(15.dp),
        border = BorderStroke(0.6.dp, colors.outlineVariant.copy(alpha = 0.48f))) {
        Row(Modifier.fillMaxWidth().heightIn(min = 58.dp).then(
            if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier
        ).padding(start = if (leading == null) 14.dp else 4.dp, end = if (trailing == null) 12.dp else 4.dp, top = 4.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically) {
            leading?.invoke()
            Column(Modifier.weight(1f).padding(vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(title, style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium,
                    maxLines = 3, overflow = TextOverflow.Ellipsis)
                if (detail.isNotBlank()) Hint(detail, maxLines = 3)
                content?.invoke(this)
            }
            if (trailing != null) trailing() else if (onClick != null) {
                Icon(Icons.Outlined.ChevronRight, null, tint = colors.onSurfaceVariant, modifier = Modifier.size(18.dp))
            }
        }
    }
}

@Composable
internal fun Heading(text: String) {
    Text(text, Modifier.padding(start = 12.dp, top = 14.dp, bottom = 6.dp).semantics { heading() },
        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.labelLarge)
}

@Composable
internal fun Hint(text: String, maxLines: Int = Int.MAX_VALUE) {
    if (text.isNotBlank()) Text(text, color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodyMedium,
        maxLines = maxLines, overflow = TextOverflow.Ellipsis)
}

@Composable
internal fun EmptyGroup(title: String, detail: String, action: String? = null, onClick: (() -> Unit)? = null) {
    WorkGroup(Modifier.padding(top = 12.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        Hint(detail)
        if (action != null && onClick != null) TextButton(onClick = onClick) { Text(action) }
    }
}

@Composable
internal fun Actions(content: @Composable FlowRowScope.() -> Unit) {
    FlowRow(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp), content = content)
}

@Composable
internal fun Action(label: String, enabled: Boolean = true, danger: Boolean = false, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = enabled && !LocalWork.current.busy, modifier = Modifier.heightIn(min = 48.dp),
        colors = ButtonDefaults.textButtonColors(contentColor = if (danger) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary)) {
        Text(label)
    }
}

@Composable
internal fun Field(
    label: String, value: String, update: (String) -> Unit, modifier: Modifier = Modifier,
    lines: Int = 1, keyboard: KeyboardType = KeyboardType.Text, tag: String = "",
    error: String? = null, enabled: Boolean = true
) {
    OutlinedTextField(value = value, onValueChange = update, label = { Text(label) },
        modifier = modifier.fillMaxWidth().then(if (tag.isBlank()) Modifier else Modifier.testTag(tag)),
        minLines = lines, maxLines = if (lines == 1) 1 else 12, singleLine = lines == 1,
        enabled = enabled && !LocalWork.current.busy, shape = RoundedCornerShape(12.dp),
        keyboardOptions = KeyboardOptions(keyboardType = keyboard),
        isError = error != null, supportingText = if (error != null) { { Text(error) } } else null)
}

@Composable
internal fun ToggleRow(label: String, checked: Boolean, enabled: Boolean = true, update: (Boolean) -> Unit) {
    val active = enabled && !LocalWork.current.busy
    Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).toggleable(checked, enabled = active, role = Role.Switch,
        onValueChange = update), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f).padding(end = 10.dp), style = MaterialTheme.typography.bodyMedium)
        Switch(checked, onCheckedChange = null, enabled = active)
    }
}

@Composable
internal fun MenuButton(
    title: String, modifier: Modifier = Modifier, enabled: Boolean = true, tag: String = "",
    sectionPicker: Boolean = false, content: @Composable ColumnScope.(close: () -> Unit) -> Unit
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        TextButton(onClick = { expanded = true }, enabled = enabled && !LocalWork.current.busy,
            // A weighted label needs a finite width in the horizontally scrolling quick-entry row.
            modifier = Modifier.widthIn(max = 320.dp).heightIn(min = 48.dp)
                .then(if (tag.isEmpty()) Modifier else Modifier.testTag(tag)),
            colors = ButtonDefaults.textButtonColors(contentColor = if (sectionPicker) MaterialTheme.colorScheme.onSurface
                else MaterialTheme.colorScheme.primary),
            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 5.dp)) {
            Text(title, Modifier.weight(1f, fill = false), maxLines = 1, overflow = TextOverflow.Ellipsis,
                style = if (sectionPicker) MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold,
                    fontSize = 17.sp, letterSpacing = (-.25).sp) else MaterialTheme.typography.titleSmall)
            Icon(Icons.Outlined.ExpandMore, null, Modifier.size(20.dp))
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            content { expanded = false }
        }
    }
}

@Composable
internal fun WorkTabChoice(close: () -> Unit) {
    val m = com.hqbot.android.LocalActionModel.current ?: return
    val page = m.pages.firstOrNull { it.id == m.nav.page && it.pinnable } ?: return
    val current = m.pins.dropLast(1)
    if (m.origin != null || page.id in current || page.id !in workRoutes) return
    val owner = m.account
    DropdownMenuItem(text = { Text("Pin to tab bar") },
        modifier = Modifier.semantics { contentDescription = "Pin " + page.label },
        onClick = {
            close()
            if (m.nav.page == page.id && m.account == owner && !m.switching &&
                current == m.pins.dropLast(1) && m.pages.any { it.id == page.id && it.pinnable }) {
                if (current.size < 4) m.setVisiblePins(current + page.id) else m.navigate("edit-tabs")
            }
        })
}

@Composable
internal fun MenuChoice(text: String, selected: Boolean = false, enabled: Boolean = true, choose: () -> Unit) {
    DropdownMenuItem(text = { Text(text) }, onClick = choose, enabled = enabled,
        modifier = Modifier.semantics { this.selected = selected },
        trailingIcon = if (selected) { { Icon(Icons.Outlined.Check, null) } } else null)
}

@Composable
internal fun Choice(
    label: String, value: String, options: List<Pair<String, String>>, enabled: Boolean = true, choose: (String) -> Unit
) {
    val selection = options.firstOrNull { it.first == value }?.second ?: value
    var expanded by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxWidth()) {
        Row(Modifier.fillMaxWidth().heightIn(min = 52.dp).clickable(enabled = enabled && !LocalWork.current.busy,
            role = Role.Button, onClick = { expanded = true }).padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(selection, style = MaterialTheme.typography.bodyLarge)
            }
            Icon(Icons.Outlined.ExpandMore, null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (key, title) ->
                MenuChoice(title, key == value) {
                    expanded = false
                    choose(key)
                }
            }
        }
    }
}

@Composable
internal fun Chips(values: List<Pair<String, String>>, selected: String, choose: (String) -> Unit) {
    Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        values.forEach { (key, text) ->
            FilterChip(selected = key == selected, onClick = { choose(key) }, label = { Text(text) },
                leadingIcon = if (key == selected) { { Icon(Icons.Outlined.Check, null, Modifier.size(16.dp)) } } else null)
        }
    }
}

@Composable
internal fun SearchBox(finder: Finder, label: String, first: (() -> Unit)? = null) {
    val host = LocalWork.current
    DisposableEffect(finder) {
        host.search = finder
        onDispose { if (host.search === finder) host.search = null }
    }
    BackHandler(enabled = finder.open) { finder.close() }
    if (finder.open) {
        val focus = remember { FocusRequester() }
        OutlinedTextField(finder.query, { finder.query = it }, modifier = Modifier.fillMaxWidth().focusRequester(focus)
            .padding(bottom = 6.dp).testTag("work.search"), singleLine = true, label = { Text(label) },
            shape = RoundedCornerShape(16.dp), keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { first?.invoke() }),
            trailingIcon = { WorkIcon(Icons.Outlined.Close, "Close search") { finder.close() } })
        LaunchedEffect(Unit) { focus.requestFocus() }
    }
}

@Composable
internal fun DayField(label: String, day: LocalDate?, clear: Boolean = true, choose: (LocalDate?) -> Unit) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = {
            val d = day ?: LocalDate.now()
            DatePickerDialog(context, { _, year, month, date -> choose(LocalDate.of(year, month + 1, date)) },
                d.year, d.monthValue - 1, d.dayOfMonth).show()
        }) { Text(day?.let { localDay(it) } ?: "Choose date") }
        if (clear && day != null) WorkIcon(Icons.Outlined.Close, "Clear $label") { choose(null) }
    }
}

@Composable
internal fun ClockField(label: String, time: LocalTime?, clear: Boolean = false, choose: (LocalTime?) -> Unit) {
    val context = LocalContext.current
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
        TextButton(onClick = {
            val t = time ?: LocalTime.of(9, 0)
            TimePickerDialog(context, { _, h, m -> choose(LocalTime.of(h, m)) }, t.hour, t.minute,
                DateFormat.is24HourFormat(context)).show()
        }) { Text(time?.let(::clockLabel) ?: "Add time") }
        if (clear && time != null) WorkIcon(Icons.Outlined.Close, "Clear $label") { choose(null) }
    }
}
