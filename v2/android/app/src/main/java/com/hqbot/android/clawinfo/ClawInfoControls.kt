package com.hqbot.android.clawinfo

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun InfoControls(
    frame: InfoFrame,
    navigation: InfoNavigation,
    activate: () -> Unit,
) {
    val focus = LocalFocusManager.current
    val options = frame.options
    val page = frame.page
    val tab = frame.tab
    val root = navigation.root === frame
    val apply: (InfoOptions) -> Unit = {
        focus.clearFocus()
        activate()
        frame.update(it)
    }
    val wikiTabs = navigation.tabs.filter { it.wiki }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (root && tab?.wiki == true && wikiTabs.size > 1) {
            InfoPicker("Wiki view", tab, wikiTabs, { it.label }) {
                focus.clearFocus()
                navigation.select(it)
            }
        }
        if (tab?.remoteSearch == true) {
            RemoteSearch(frame, navigation, activate)
        }
        if (root && tab == InfoTab.Sessions) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoPicker("Period", options.period, ActivityPeriod.entries, { it.label }) {
                    apply(options.copy(period = it))
                }
                FilterChip(options.involvingMe, { apply(options.copy(involvingMe = !options.involvingMe)) },
                    label = { Text("Involving me") }, modifier = Modifier.heightIn(min = 48.dp))
                FilterChip(options.background, { apply(options.copy(background = !options.background)) },
                    label = { Text("Include background runs") }, modifier = Modifier.heightIn(min = 48.dp))
            }
        }
        if (root && tab == InfoTab.Usage) {
            UsageControls(navigation.access, options, apply)
        }
        if (root && tab == InfoTab.Audit) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                InfoPicker("Kind", options.auditKind, AuditKind.entries, { it.label }) {
                    apply(options.copy(auditKind = it))
                }
                InfoPicker("Outcome", options.auditStatus, AuditStatus.entries, { it.label }) {
                    apply(options.copy(auditStatus = it))
                }
            }
        }
        if (root && tab == InfoTab.Logs && !options.summarizeLogs) {
            FilledTonalButton(
                onClick = { apply(options.copy(summarizeLogs = true)) },
                modifier = Modifier.heightIn(min = 48.dp).testTag("clawinfo.logCounts"),
            ) { Text("Count recent entries") }
        }
        if (frame.filtering && page?.filterLabel != null) {
            val requester = remember(frame) { FocusRequester() }
            OutlinedTextField(
                value = frame.filter,
                onValueChange = { if (it.length <= 160) frame.filter = it },
                label = { Text(page.filterLabel) }, singleLine = true,
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null) },
                trailingIcon = if (frame.filter.isNotEmpty()) ({
                    IconButton(onClick = { frame.filter = "" }) {
                        Icon(Icons.Default.Close, contentDescription = "Clear filter")
                    }
                }) else null,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { focus.clearFocus() }),
                modifier = Modifier.fillMaxWidth().focusRequester(requester).testTag("clawinfo.filter"),
            )
            RequestSearchFocus(frame, requester)
        }
        if (page != null && (page.categories.size > 1 || page.sorts.size > 1)) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (page.categories.size > 1) {
                    InfoPicker("Filter", frame.category, listOf(null) + page.categories, { it ?: "All" }) {
                        activate()
                        frame.category = it
                    }
                }
                if (page.sorts.size > 1) {
                    InfoPicker("Sort by", frame.sort ?: page.sorts.first(), page.sorts, { it.label }) {
                        activate()
                        frame.sort = it
                    }
                }
            }
        }
    }
}

@Composable
private fun RequestSearchFocus(frame: InfoFrame, requester: FocusRequester) {
    LaunchedEffect(frame.focusRequest) {
        if (frame.focusRequest > 0) {
            requester.requestFocus()
            frame.focusRequest = 0
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun RemoteSearch(frame: InfoFrame, navigation: InfoNavigation, activate: () -> Unit) {
    val memory = frame.tab == InfoTab.Memories
    val label = if (memory) "Search memory" else "Search wiki"
    val requester = remember(frame) { FocusRequester() }
    val focus = LocalFocusManager.current
    val options = frame.options
    val edit: (InfoOptions) -> Unit = {
        activate()
        frame.editSearch(it)
    }
    val submit: () -> Unit = {
        activate()
        if (frame.submitSearch(navigation.providerRuntime)) focus.clearFocus()
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(
            value = options.search, onValueChange = { edit(options.copy(search = it)) },
            label = { Text(label) }, singleLine = true, isError = frame.inputIssue == InfoProblem.Search,
            trailingIcon = {
                Row {
                    if (options.search.isNotEmpty()) {
                        IconButton(onClick = { edit(options.copy(search = "")) }) {
                            Icon(Icons.Default.Close, contentDescription = "Clear search")
                        }
                    }
                    IconButton(onClick = submit, enabled = !frame.loading && options.search.isNotBlank(),
                        modifier = Modifier.testTag("clawinfo.submit")) {
                        Icon(Icons.Default.Search, contentDescription = label)
                    }
                }
            },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { submit() }),
            modifier = Modifier.fillMaxWidth().focusRequester(requester).testTag("clawinfo.query"),
        )
        RequestSearchFocus(frame, requester)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (memory) {
                InfoPicker("Source", options.source, MemorySource.entries, { it.label }) {
                    edit(options.copy(source = it))
                }
                OutlinedTextField(
                    value = options.minimum,
                    onValueChange = { input ->
                        if (input.length <= 18) edit(options.copy(minimum = input))
                    },
                    singleLine = true, label = { Text("Minimum score") },
                    isError = frame.inputIssue == InfoProblem.Score,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { submit() }),
                    modifier = Modifier.widthIn(min = 140.dp, max = 200.dp).testTag("clawinfo.score"),
                )
            } else {
                InfoPicker("Search in", options.corpus, WikiCorpus.entries, { it.label }) {
                    edit(options.copy(corpus = it))
                }
                InfoPicker("Index", options.localIndex, listOf(false, true), { if (it) "Local" else "Shared" }) {
                    edit(options.copy(localIndex = it))
                }
            }
        }
        frame.inputIssue?.let {
            Text(it.description, color = MaterialTheme.colorScheme.error,
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun UsageControls(access: InfoAccess, options: InfoOptions, apply: (InfoOptions) -> Unit) {
    val hasSessions = access.permits(InfoRead.Usage)
    if (!hasSessions && !access.permits(InfoRead.Cost)) return
    var calendar by remember { mutableStateOf(false) }
    val periods = ReportPeriod.entries.filter { hasSessions || it.days != null }
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        InfoPicker("Report period", options.report, periods, { it.label }) {
            if (it == ReportPeriod.Custom) calendar = true else apply(options.copy(report = it))
        }
        if (hasSessions) {
            InfoPicker("Day boundaries", options.utc, listOf(false, true), { if (it) "UTC" else "Local time" }) {
                apply(options.copy(utc = it))
            }
        }
        if (options.report == ReportPeriod.Custom && options.start != null && options.end != null) {
            TextButton(onClick = { calendar = true }, modifier = Modifier.heightIn(min = 48.dp)) {
                Text(dateLabel(options.start) + " – " + dateLabel(options.end))
            }
        }
    }
    if (calendar) ReportDates(options, dismiss = { calendar = false }) { start, end ->
        calendar = false
        apply(options.copy(report = ReportPeriod.Custom, start = start, end = end))
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
private fun ReportDates(options: InfoOptions, dismiss: () -> Unit, apply: (LocalDate, LocalDate) -> Unit) {
    fun dayInUtc(day: LocalDate?): Long? = day?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli()
    fun localDate(ms: Long): LocalDate = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate()
    val window = LocalConfiguration.current
    val scale = LocalDensity.current.fontScale.coerceAtLeast(1f)
    val compact = window.screenWidthDp / scale < 350f || window.screenHeightDp / scale < 425f
    val state = rememberDateRangePickerState(
        initialDisplayMode = if (compact) DisplayMode.Input else DisplayMode.Picker,
        initialSelectedStartDateMillis = dayInUtc(options.start),
        initialSelectedEndDateMillis = dayInUtc(options.end),
    )
    Dialog(onDismissRequest = dismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(Modifier.widthIn(max = 580.dp).fillMaxSize().safeDrawingPadding().imePadding(),
            shape = MaterialTheme.shapes.large) {
            Column {
                val input = state.displayMode == DisplayMode.Input
                val scroll = rememberScrollState()
                // Calendar mode scrolls its own months. Keep both input fields reachable with the IME open.
                Box(Modifier.weight(1f).then(if (input) Modifier.verticalScroll(scroll) else Modifier)) {
                    DateRangePicker(state = state, title = null, headline = null,
                        modifier = if (input) Modifier.heightIn(max = 520.dp * scale) else Modifier)
                }
                FlowRow(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.End) {
                    TextButton(onClick = dismiss) { Text("Cancel") }
                    TextButton(
                        enabled = state.selectedStartDateMillis != null && state.selectedEndDateMillis != null,
                        onClick = {
                            val start = state.selectedStartDateMillis
                            val end = state.selectedEndDateMillis
                            if (start != null && end != null) apply(localDate(start), localDate(end))
                        },
                    ) { Text("Apply dates") }
                }
            }
        }
    }
}

@Composable
private fun <T> InfoPicker(
    label: String,
    selected: T,
    choices: List<T>,
    name: (T) -> String,
    choose: (T) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        OutlinedButton(onClick = { expanded = true }, modifier = Modifier.heightIn(min = 48.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)) {
            Column(Modifier.weight(1f, fill = false), horizontalAlignment = Alignment.Start) {
                Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(name(selected), style = MaterialTheme.typography.labelLarge)
            }
            Spacer(Modifier.width(4.dp))
            Icon(Icons.Default.ArrowDropDown, contentDescription = null)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            choices.forEach { choice ->
                val active = choice == selected
                DropdownMenuItem(
                    text = { Text(name(choice)) },
                    onClick = { expanded = false; choose(choice) },
                    trailingIcon = if (active) ({ Icon(Icons.Default.Check, contentDescription = null) }) else null,
                    modifier = Modifier.semantics { this.selected = active }.heightIn(min = 48.dp),
                )
            }
        }
    }
}
