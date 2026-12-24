package com.hqbot.android

import androidx.activity.compose.BackHandler
import android.animation.ValueAnimator
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import org.json.JSONArray

@Composable internal fun Home(model: HqModel) {
    val linked = model.linked.child
    val state = rememberSaveableStateHolder()
    if (linked != null) {
        LaunchedEffect(model.entry, model.share, model.account, linked) {
            if (model.entry.isNotEmpty() || model.share != null || model.account != linked.origin?.destination)
                linked.leaveLinked()
        }
        key(linked) { Workspace(linked) }
    } else state.SaveableStateProvider("primary") { Workspace(model) }
}

@Composable private fun Workspace(model: HqModel) {
    val speeds = com.hqbot.android.memorecorder.rememberMemoSpeeds(model.engine == Engine.DEMO, model.account?.key)
    CompositionLocalProvider(com.hqbot.android.memorecorder.LocalMemoSpeeds provides speeds) {
        WorkspaceContent(model)
    }
}

@Composable private fun WorkspaceContent(model: HqModel) {
    ChatFeedback(model)
    WorkspaceExitDialog(model)
    if (model.origin == null) {
        SystemEntry(model)
        PhoneBinding(model)
        CloudFocusDialog(model)
    }
    TranscriptHost(model)
    LaunchedEffect(model.together, model.account?.key, model.nav.page, model.online, model.inForeground) {
        if (model.origin == null && model.nav.page in setOf("bots", "more", "conversation")) model.readActiveRooms()
        if (model.nav.page != "groups") { model.pendingRoom = ""; model.startGroup = false }
        if (model.nav.page != "pinned") model.favoriteTile = null
        if (model.nav.page != "files") model.folderEntry = null
    }
    val snackbar = remember { SnackbarHostState() }
    // A second action sheet can cover Undo. Resume the full interval when it closes.
    LaunchedEffect(model.sessionUndo, model.chatMenuVisible) {
        if (model.chatMenuVisible) return@LaunchedEffect
        val pending = model.sessionUndo ?: return@LaunchedEffect
        val result = snackbar.showSnackbar(pending.label, actionLabel = "Undo", duration = SnackbarDuration.Long)
        model.finishUndo(pending, result == SnackbarResult.ActionPerformed)
    }
    LaunchedEffect(model.notice, model.sessionUndo) {
        if (model.notice.isNotEmpty() && model.sessionUndo == null) {
            val message = model.notice
            snackbar.showSnackbar(message, withDismissAction = true, duration = SnackbarDuration.Short)
            if (model.notice == message) model.notice = ""
        }
    }
    // The two closeable directories share a raised top edge on phones. Keep the
    // real navigation stack and the Settings dock accessible under the directory.
    val window = LocalWindowInfo.current.containerSize
    val room = with(LocalDensity.current) { window.width.toDp() < 700.dp && window.height.toDp() >= 600.dp }
    val sheet = room && model.account != null && !model.credentialsForm &&
        (model.nav.page == "settings" || model.nav.page == "bot-info" || model.brainDetail != null) &&
        !model.prefs.optBoolean("contrast") && !Backdrop.read(model.prefs, BackgroundPlace.APP).active
    val surface = MaterialTheme.colorScheme.surface
    val outside = if (sheet) Color.Black.copy(alpha = if (darkMode) .44f else .20f).compositeOver(surface) else surface
    val shape = if (sheet) Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top))
        .padding(top = 18.dp).clip(RoundedCornerShape(topStart = 34.dp, topEnd = 34.dp)).background(surface) else Modifier
    // The dimmed margin isn't a scheme color. Inherit the sheet's ink explicitly
    // so default Text and Icon content remains legible in dark mode.
    Surface(Modifier.fillMaxSize(), color = outside, contentColor = MaterialTheme.colorScheme.onSurface) {
        Column(Modifier.fillMaxSize().then(shape).windowInsetsPadding(WindowInsets.safeDrawing).imePadding()) {
            model.recoveryWarning?.let { warning ->
                Row(Modifier.fillMaxWidth().background(MaterialTheme.colorScheme.errorContainer).padding(start = 16.dp, end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    Text(warning, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onErrorContainer)
                    TextButton(model::dismissRecoveryWarning) { Text("Dismiss") }
                }
            }
            Box(Modifier.fillMaxWidth().weight(1f)) {
                when {
                    model.link == LinkState.STARTING -> CircularProgressIndicator(Modifier.align(Alignment.Center))
                    model.origin != null && model.account == null -> {
                        BackHandler { model.leaveLinked() }
                        LinkedWaiting(model)
                    }
                    model.account == null || model.credentialsForm -> Welcome(model)
                    else -> key(model.account!!.key) {
                        val portraits = remember(model.bots, model.prefs) { model.bots.map(model::styled).associateBy(Bot::key) }
                        val account = model.account!!.key
                        val tools = remember(account) {
                            val allowed = model.prefs.namesOf("personalTools")
                            val initial = com.hqbot.android.device.DeviceFeature.entries.filterTo(mutableSetOf()) { it.key in allowed }
                            com.hqbot.android.device.DevicePreferences(initial) { next ->
                                check(model.account?.key == account)
                                model.set("personalTools", JSONArray(next.map { it.key }))
                            }
                        }
                        val log = remember(account) { com.hqbot.android.device.DeviceJournal(model, account) }
                        CompositionLocalProvider(LocalBotPortraits provides portraits, LocalActionModel provides model,
                            com.hqbot.android.work.LocalJobBadge provides com.hqbot.android.work.rememberJobBadge(model),
                            com.hqbot.android.device.LocalDeviceJournal provides log,
                            com.hqbot.android.device.LocalDevicePreferences provides tools) {
                            WithAppearance(model) { WithDevicePerson(model) { WithChatTeam(model) { WithUsage(model) { WithListClock(model.inForeground) { SignedIn(model) } } } } }
                        }
                    }
                }
                ReplyPeekCard(model)
                ScreenNotice(model)
                SnackbarHost(snackbar, Modifier.align(Alignment.BottomCenter).padding(bottom = 62.dp))
            }
        }
    }
}

@Composable private fun SignedIn(m: HqModel) {
    if (m.origin == null) {
        FollowGatewayTheme(m)
        ObserveTaskChats(m)
        DiscoverPlugins(m)
    }
    MuteOptions(m)
    KeyboardDialogs(m)
    val dispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    ScreenActivityEffects(m)
    val nav = m.nav
    var memo by remember(m.account?.key, m.selected?.key, nav.page) {
        mutableStateOf<com.hqbot.android.memorecorder.MemoHold?>(null)
    }
    val state = rememberSaveableStateHolder()
    val typing = WindowInsets.ime.getBottom(LocalDensity.current) > 0
    BackHandler(m.origin != null || nav.stack.isNotEmpty() || nav.previous != null) { m.back() }
    BoxWithConstraints(Modifier.fillMaxSize().onPreviewKeyEvent { key ->
        m.globalKeyboard(key.nativeKeyEvent) { if (dispatcher != null) dispatcher.onBackPressed() else m.back() }
    }) {
        val hideDock = m.origin != null || nav.page in setOf("call", "phone-calls", "attachment", "watch-browser", "watch-computer", "watch-activity", "profile-manager")
        // Match the iPad split at 768 × 501. Keep the tabs underneath until
        // there is also room for the rail beside a 320 dp list and 448 dp chat.
        val tablet = maxWidth >= 700.dp && maxHeight > 500.dp
        val wide = m.origin == null && tablet && maxWidth >= 768.dp
        val rail = tablet && maxWidth >= 768.dp + DockRailWidth
        val paneWidth = (maxWidth - (if (rail) DockRailWidth else 0.dp) - 448.dp)
            .coerceIn(320.dp, 375.dp)
        val sessionPanes = wide && nav.tab == "sessions" && nav.page in setOf("sessions", "conversation")
        val split = sessionPanes || (wide && nav.page == "conversation")
        // Back to Sessions must leave the list focused until the user picks another row.
        var visited by rememberSaveable(m.account?.key, nav.tab) { mutableStateOf(false) }
        LaunchedEffect(nav.page) { if (nav.page == "conversation") visited = true }
        val detail = maxWidth >= 840.dp && nav.page in setOf("inspector", "tool-calls") &&
            nav.stack.dropLast(1).lastOrNull() == "conversation"
        val background = if (memo == null) Modifier else Modifier.clearAndSetSemantics { }
            .focusProperties { canFocus = false }.onPreviewKeyEvent { true }
        Row(Modifier.fillMaxSize().then(background)) {
            if (rail && !hideDock) {
                Dock(m, rail = true, tablet = true)
                VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            if (split) {
                Column(Modifier.width(paneWidth)
                    .fillMaxHeight().testTag("split.directory")) {
                    if (sessionPanes) state.SaveableStateProvider("sessions") {
                        SessionsPage(m, offerDraft = !visited && nav.page == "sessions") { visited = true }
                    } else state.SaveableStateProvider("bots") { BotsPage(m) }
                }
                VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
            }
            Column(Modifier.weight(1f).fillMaxHeight()) {
                if (m.origin != null && m.selected != null && nav.page != "bot-info") LinkedSourceLine(m)
                if (m.readOnly && nav.page != "gateway") {
                    Row(Modifier.fillMaxWidth().background(well).testTag("gateway.readOnlyBanner")
                        .clickable(onClickLabel = "Open Gateways") { m.navigate("gateway") }
                        .padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Icons.Rounded.Lock, null, Modifier.size(16.dp), tint = muted)
                        Text("Read-only · " + m.account?.name.orEmpty(), style = MaterialTheme.typography.labelMedium, color = muted)
                    }
                }
                if (m.link == LinkState.CONNECTING) LinearProgressIndicator(Modifier.fillMaxWidth())
                if (m.link == LinkState.OFFLINE) {
                    Row(Modifier.fillMaxWidth().background(well).padding(start = 16.dp, end = 6.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text(m.connectionMessage.ifEmpty { "Offline" }, Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                        TextButton(m::refresh) { Text("Retry") }
                        if (m.origin == null) TextButton({ m.openLogin(m.account) }) { Text("Sign in") }
                    }
                }
                Box(Modifier.fillMaxWidth().weight(1f)) {
                    val page = when {
                        m.origin != null && (!linkedRoute(nav.page) || m.selected?.let(m.origin::includes) != true ||
                            m.origin.bot(m.bots, m.prefs) == null) -> "linked-waiting"
                        detail -> "conversation"
                        sessionPanes && nav.page == "sessions" -> "session-placeholder"
                        else -> nav.page
                    }
                    val stateKey = when (page) {
                        "conversation" -> "chat-" + m.selected?.key
                        "inspector", "tool-calls" -> page + "-" + m.selected?.key
                        else -> page
                    }
                    state.SaveableStateProvider(stateKey) {
                        when (page) {
                            "linked-waiting" -> LinkedWaiting(m)
                            "bots" -> BotsPage(m)
                            "sessions" -> SessionsPage(m)
                            "session-placeholder" -> Box(Modifier.fillMaxSize().testTag("split.empty"), contentAlignment = Alignment.Center) {
                                if (m.canStartChat()) EmptyState("Choose a chat", "Select a conversation or start a new one.",
                                    "Start a chat") { if (!m.startSession()) m.composing = true }
                                else EmptyState("Choose a chat", "Select a conversation from Sessions.")
                            }
                            "more" -> DirectoryPage(m, false, tablet)
                            "settings" -> DirectoryPage(m, true, tablet)
                            "conversation" -> Conversation(m, tablet) { memo = it }
                            "call" -> VoiceCall(m)
                            "phone-calls" -> PhoneHost(m)
                            "browser-settings" -> {
                                val api = m.api
                                if (api == null || m.engine == Engine.OPENCLAW || !m.currentGateway(api)) {
                                    EmptyState("Browser settings unavailable", "Reconnect to the gateway and try again.", "Back", m::back)
                                } else key(api) {
                                    val target = m.settingTarget?.takeIf { it.page == page }
                                    com.hqbot.android.browserprefs.BrowserSettingsPage(api, m::back, target?.key) {
                                        if (m.settingTarget == target) m.settingTarget = null
                                    }
                                }
                            }
                            "attachment" -> AttachmentPage(m)
                            "profile-manager" -> ProfileHost(m)
                            "model-policies" -> ModelPolicyHost(m)
                            "cloud" -> CloudHost(m, onClose = m::back)
                            "support" -> com.hqbot.android.support.SupportPage(
                                BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE, m.engine.name, m.online, m.engine == Engine.DEMO,
                                { route ->
                                    if (m.pages.any { it.id == route }) m.navigate(route)
                                    else m.notice = "This setting isn’t available on the current gateway."
                                }, m::back, m.diagnosticLog)
                            "watch-browser" -> WatchPage(m, "browser")
                            "watch-computer" -> WatchPage(m, "computer")
                            "watch-activity" -> WatchPage(m, "activity")
                            "bot-info" -> BotInfo(m)
                            "inspector", "tool-calls" -> Inspector(m, page == "tool-calls")
                            else -> Destination(m, page)
                        }
                    }
                }
                if (!rail && !typing && !hideDock && nav.page != "bot-info" && m.brainDetail == null)
                    Dock(m, rail = false, tablet = tablet)
            }
            if (detail) {
                VerticalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                Box(Modifier.width(354.dp)) {
                    state.SaveableStateProvider(nav.page + "-" + m.selected?.key) { Inspector(m, nav.page == "tool-calls") }
                }
            }
        }
        memo?.let { hold ->
            key(hold) { VoiceSheet(m, hold) { if (memo === hold) memo = null } }
        }
    }
    m.shortcutChoice?.let { request -> ShortcutPicker(m, request) { m.shortcutChoice = null } }
    if (m.composing) NewChatSheet(m) { m.composing = false }
    m.share?.let { ShareHost(m, it) }
}

private val DockRailWidth = 78.dp

@Composable private fun Dock(m: HqModel, rail: Boolean, tablet: Boolean) {
    val labeled = tablet && LocalDensity.current.fontScale <= 1.3f
    val pins = m.pins
    val activity = rememberDockActivity(m)
    val jobs = com.hqbot.android.work.LocalJobBadge.current
    val reduce = m.prefs.optBoolean("reduceMotion") || !ValueAnimator.areAnimatorsEnabled()
    val feedback = LocalHapticFeedback.current
    var playing by remember(m.account?.key, pins, reduce) { mutableStateOf<DockTap?>(null) }
    fun activate(page: String) {
        m.selectTab(page)
        if (m.nav.tab == page) {
            feedback.performHapticFeedback(HapticFeedbackType.TextHandleMove)
            if (!reduce) playing = DockTap(page)
        }
    }
    LaunchedEffect(m.nav.tab) {
        if (playing?.page != m.nav.tab) playing = null
    }
    var editing by remember(pins) { mutableStateOf<String?>(null) }
    var preview by remember(pins) { mutableStateOf<String?>(null) }
    val content: @Composable () -> Unit = {
        pins.forEachIndexed { index, page ->
            key(page) {
                val current = m.nav.tab == page
                val lit = (preview ?: m.nav.tab) == page
                val canEdit = page != "more" && pins.size > 2
                val place = m.placeFor(page)
                val label = place?.label ?: "More"
                val badge = when (page) {
                    "bots" -> activity.bots
                    "sessions" -> activity.sessions
                    "jobs" -> DockBadge(jobs?.count ?: 0)
                    else -> DockBadge(0)
                }
                val working = if (page == "jobs") jobs?.running ?: 0 else 0
                val status = buildList {
                    if (working > 0) add("$working running")
                    if (badge.count > 0) add(badge.description(page == "jobs"))
                }.joinToString(", ")
                val slot = if (rail) 66.dp else LocalDockWidth.current
                Box(Modifier.width(slot).height(if (tablet) 56.dp else 48.dp)
                    .dockTouch(pins, index, rail, current, m.nav.stack.isEmpty(), { preview = it }) { release ->
                        if (m.pins == pins) when (release) {
                            DockRelease.Cancel -> Unit
                            DockRelease.Options -> editing = page
                            is DockRelease.Move -> {
                                val next = pins.dropLast(1).toMutableList()
                                next.add(release.index, next.removeAt(index))
                                m.setVisiblePins(next)
                            }
                            is DockRelease.Open -> activate(pins[release.index])
                        }
                    }.clip(CircleShape).testTag("tab-$page").semantics {
                        contentDescription = label
                        selected = current
                        if (status.isNotBlank()) stateDescription = status
                        if (canEdit) onLongClick("Options for $label") { editing = page; true }
                    }.clickable(role = Role.Tab) { activate(page) }, contentAlignment = Alignment.Center) {
                    if (lit) Box(Modifier.width(if (labeled) slot else minOf(64.dp, (slot - 8.dp).coerceAtLeast(0.dp)))
                        .height(if (labeled) 52.dp else if (rail) 44.dp else 40.dp).background(well, CircleShape))
                    val layer = if (badge.count > 0) Modifier.graphicsLayer {
                        compositingStrategy = CompositingStrategy.Offscreen
                    } else Modifier
                    Box(Modifier.fillMaxSize().offset(y = if (labeled) (-7).dp else 0.dp).then(layer),
                        contentAlignment = Alignment.Center) {
                        DockGlyph(place?.icon ?: "more", lit, playing?.takeIf { it.page == page && current }, labeled) {
                            if (playing === it) playing = null
                        }
                        if (working > 0) {
                            if (reduce)
                                Icon(Icons.Rounded.PlayArrow, null, Modifier.offset(x = (-12).dp, y = 9.dp).size(12.dp), tint = accent)
                            else CircularProgressIndicator(Modifier.size(32.dp), strokeWidth = 1.5.dp)
                        }
                        if (badge.count > 0) TabBadge(page, badge, m.alwaysShowCounts)
                    }
                    if (labeled) Text(label, Modifier.align(Alignment.BottomCenter)
                        .padding(horizontal = 5.dp, vertical = 6.dp).clearAndSetSemantics { },
                        color = if (lit) accent else ink, fontSize = 10.sp, lineHeight = 12.sp,
                        fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    DropdownMenu(expanded = editing == page, onDismissRequest = { editing = null }) {
                        Choice("Unpin from tab bar", { editing = null }) { m.setVisiblePins(pins.dropLast(1) - page) }
                        Choice("Edit Tabs", { editing = null }) { m.navigate("edit-tabs") }
                    }
                }
            }
        }
    }
    if (rail) Column(Modifier.width(DockRailWidth).fillMaxHeight().verticalScroll(rememberScrollState()).padding(top = 14.dp),
        horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) { content() }
    else BoxWithConstraints(Modifier.fillMaxWidth().height(if (tablet) 72.dp else 56.dp), contentAlignment = Alignment.Center) {
        val width = minOf(maxWidth * .84f, (85 * pins.size).dp)
        val plate = if (tablet) Modifier.controlPlate(m.prefs.optBoolean("contrast")).padding(horizontal = 4.dp)
            else Modifier
        CompositionLocalProvider(LocalDockWidth provides (width / pins.size)) {
            Row(plate.width(width), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceEvenly) { content() }
        }
    }
}
private val LocalDockWidth = staticCompositionLocalOf { 84.dp }

@Composable private fun DirectoryPage(m: HqModel, settings: Boolean, tablet: Boolean) {
    var query by rememberSaveable { mutableStateOf("") }
    val action = if (settings) PageAction.SEARCH else m.resting(ActionPage.MORE)
    var searching by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(m.keyboard.focus) {
        if (!settings && m.nav.page == "more" && m.keyboard.focus?.target == KeyIntent.QUICK) searching = true
    }
    val field = searching || query.isNotEmpty() || action == PageAction.SEARCH
    val all = m.pages.filter { it.id != "settings" }
    val grouped = m.pluginIndex?.more.orEmpty().map { it.primary.destination }.toSet()
    val sections = if (settings) all.filter { it.setting } else all.filterNot {
        it.setting || it.id in setOf("bots", "sessions") && it.id in m.pins ||
            com.hqbot.android.pluginpages.isPluginPageDestination(it.id) && it.id !in grouped
    }
    val groups = if (settings) settingsSections(sections, m.engine) else moreSections(sections, !tablet)
    val taskCount = m.taskLinks.count
    val found = Directory.search(query, if (settings) all else m.pages, settings)
    val community = communityMatches(query)
    val matches = searchControls(query, all, m.engine)
        .filter { !settings || Directory[it.page]?.setting == true }
        .filter { (it.key != "allGateways" || eligibleGateways(m.accounts).size >= 2) && !(community && it.key == "support") }
    val canFindWork = !settings && query.trim().length >= 2
    val bots = if (canFindWork) m.bots.filter { it.key !in hiddenBots(m.bots, m.prefs) }.map(m::styled) else emptyList()
    val projects = findProjects(m, if (canFindWork) query.trim() else "")
    val secondary = if (canFindWork) m.secondaryMatches(query.trim()) else emptyList()
    val links = if (canFindWork) linkedDirectory(m, query.trim()) else null
    val linkedHits = links?.rows.orEmpty()
    val rooms = if (canFindWork && m.engine != Engine.OPENCLAW) m.activeRooms.filter { it.title.contains(query.trim(), true) } else emptyList()
    val matchingBots = bots.filter { it.name.contains(query.trim(), true) || it.key.contains(query.trim(), true) }
    val chats = if (canFindWork) m.ordinaryThreads.filter { thread ->
        !thread.hidden && !thread.archived && thread.key !in m.deletingKeys && bots.any { it.key == thread.profile } &&
            listOf(thread.title, thread.project, thread.preview).any { it.contains(query.trim(), true) }
    }.take(30) else emptyList()
    val groupedList = tablet && LocalScreenCard.current == Color.Unspecified
    val backdrop = if ((settings || groupedList) && !darkMode && LocalScreenCard.current == Color.Unspecified)
        Modifier.groupedBackground() else Modifier
    Column(Modifier.fillMaxSize().then(backdrop)) {
        if (settings) SettingsHeader(m, searching, query, { searching = it }, { query = it })
        else Header("More", m.account!!.name, if (m.nav.stack.isNotEmpty()) m::back else null,
            onTitle = { m.navigate("gateway") }) {
            val contrast = m.prefs.optBoolean("contrast")
            if (!field) {
                PlateButton(contrast) { ActionIcon("Search pages and settings", "search") { searching = true } }
                Spacer(Modifier.width(10.dp))
            }
            HeaderUsage(m, "more", if (field) 1 else 2)
            PlateButton(contrast) {
                IconButton({ m.navigate("settings") }, Modifier.semantics {
                    contentDescription = "Settings"
                    customActions = listOf(CustomAccessibilityAction("Search More") { searching = true; true })
                }) { HqIcon("settings") }
            }
        }
        // Results can share a destination ID with a row far down the directory.
        // Keep the directory's scroll anchor independent when the search closes.
        val directoryState = rememberLazyListState()
        val listState = if (query.isBlank()) directoryState else key(query) { rememberLazyListState() }
        val tabs = remember(m, m.account?.key) { MorePins(m.account?.key) }
        LaunchedEffect(tabs.latest) { tabs.showUndo(m) }
        LaunchedEffect(query, listState.isScrollInProgress) { tabs.open = "" }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            LazyColumn(Modifier.fillMaxSize().pullToSearch(!settings && !searching) { searching = true }
                .testTag(if (settings) "settings.directory" else "more.directory"),
                state = listState, contentPadding = PaddingValues(bottom = 12.dp)) {
                if (query.isNotBlank()) {
                    if (community) item { CommunityLink(m) }
                    if (!community && found.isEmpty() && matches.isEmpty() && matchingBots.isEmpty() && linkedHits.isEmpty() && rooms.isEmpty() && secondary.isEmpty() && chats.isEmpty() && projects.isEmpty())
                        item { EmptyState("No matches", "Try another name or keyword.") }
                    items(found, key = Place::id) { page -> PageLink(m, page, true) }
                    items(matches, key = { "control-" + it.key }) { match ->
                        val parent = Directory[match.page]!!
                        LinkRow(match.title, parent.icon, (if (parent.setting) "Settings" else parent.section) + " · " + parent.label,
                            { m.searchSetting(match) })
                    }
                    if (matchingBots.isNotEmpty() || linkedHits.isNotEmpty()) item { Section("Bots") }
                    items(matchingBots, key = { "bot-" + it.key }) { bot ->
                        LinkRow(bot.name, "bots", bot.description, { m.openBot(bot) })
                    }
                    linkedRows(links, linkedHits)
                    items(rooms, key = { "primary.room." + it.key }) { room ->
                        LinkRow(room.title, "group", m.account!!.name, { m.openRoom(room.key) })
                    }
                    secondaryGateways(m, secondary, searching = true)
                    if (projects.isNotEmpty()) item { Section("Projects") }
                    items(projects, key = { it.destination }) { folder ->
                        val name = m.bots.firstOrNull { it.key == folder.profile }?.let { m.styled(it).name }
                        val summary = listOfNotNull(name, folder.folder.ifBlank { folder.description }.ifBlank { null })
                        LinkRow(folder.name, "projects", summary.joinToString(" · "), { m.navigate(folder.destination) })
                    }
                    if (chats.isNotEmpty()) item { Section("Conversations") }
                    items(chats, key = { "chat-" + it.key }) { chat ->
                        LinkRow(chat.title, "sessions", listOfNotNull(bots.find { it.key == chat.profile }?.name,
                            chat.project.takeIf(String::isNotBlank)).joinToString(" · "), { m.open(chat) })
                    }
                } else if (settings) {
                    settingsRows(m, groups)
                } else {
                    groups.forEach { (section, rows) ->
                        item(key = "heading-" + section) {
                            Box(Modifier.padding(start = if (groupedList) 8.dp else 0.dp)) { Section(section) }
                        }
                        items(rows, key = Place::id) { page ->
                            val last = page == rows.last()
                            val style = if (groupedList) Modifier.directoryRow(page == rows.first(), last) else Modifier
                            Box(style) {
                                MoreLink(m, page, tabs, if (page.id == "tasks") taskCount else "", !last)
                            }
                        }
                    }
                    if (m.prefs.optBoolean(IN_APP_TIPS, true) && !m.prefs.optBoolean("dismissedPinTip"))
                        item(key = "tips.tabs") { PinTip(m) }
                    item(key = "community.links") { CommunityFooter(m) }
                }
            }
            SnackbarHost(tabs.bar, Modifier.align(Alignment.BottomCenter))
        }
        when {
            settings -> Unit
            field -> PageSearchBar(m, "Search pages and settings", query, { query = it }, searching, placeholder = "Search anything",
                onCancel = { searching = false; query = "" }, shortcut = KeyIntent.QUICK, onSubmit = {
                    when {
                        community -> Unit
                        found.isNotEmpty() -> m.navigate(found.first().id)
                        matches.isNotEmpty() -> m.searchSetting(matches.first())
                        matchingBots.isNotEmpty() -> m.openBot(matchingBots.first())
                        linkedHits.isNotEmpty() -> links?.open(linkedHits.first())
                        rooms.isNotEmpty() -> m.openRoom(rooms.first().key)
                        secondary.isNotEmpty() -> m.reviewFocus(GatewayFocus(secondary.first().account.key))
                        projects.isNotEmpty() -> m.navigate(projects.first().destination)
                        chats.isNotEmpty() -> m.open(chats.first())
                    }
                })
            action == PageAction.CHAT -> PageChatButton(ActionPage.MORE, m)
        }
    }
}

@Composable private fun PageLink(m: HqModel, page: Place, searching: Boolean) {
    val detail = m.pluginDetail(page.id, grouped = !searching)
        ?: if (searching) if (page.setting) "Settings · " + page.section else page.section else ""
    LinkRow(page.label, page.icon, detail,
        onClick = { m.navigate(page.id) }, trailing = {
            if (page.pinnable && page.id in m.pins) HqIcon("pin", 16.dp, tint = muted)
            else Icon(Icons.Rounded.ChevronRight, null, tint = muted.copy(alpha = .65f))
        })
}

@Composable private fun Destination(m: HqModel, route: String) {
    val place = m.placeFor(route)
    val backDispatcher = androidx.activity.compose.LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    val transport = m.api
    Column(Modifier.fillMaxSize()) {
        val byBot = route.startsWith("projects-for/") && m.engine != Engine.OPENCLAW
        val project = (byBot || route.startsWith("project/")) && m.engine != Engine.OPENCLAW
        val picture = BackgroundPlace.forRoute(route)
        val about = com.hqbot.android.about.AboutSection.fromRoute(route)
        val connected = transport != null && m.online && transport.profile == m.bot?.key
        val withActions: PageHeader = { actions ->
            Header(when {
                project -> "Projects"
                route == LAUNCHER_PAGE -> "App Icon"
                route == THEME_PAGE -> "Themes"
                picture != null -> picture.title
                about != null -> about.title
                route == com.hqbot.android.device.DEVICE_HISTORY_ROUTE -> "Recent access"
                route == BOT_BACKUP -> "Bot settings backup"
                route == WIDGET_SETTINGS -> "Home screen widgets"
                route == ACCOUNT_DETAIL -> "Account"
                route == "compare-bots" -> "Compare Bots"
                else -> place?.label ?: "Workspace"
            }, m.account!!.name, if (m.nav.stack.isNotEmpty()) ({
                if (backDispatcher == null) m.back() else backDispatcher.onBackPressed()
            }) else null,
                onTitle = if (route == "gateway" || m.origin != null) null else ({ m.navigate("gateway") }),
                buttonSurface = route in com.hqbot.android.work.workRoutes,
                strong = m.prefs.optBoolean("contrast")) {
                actions()
                // Work pages keep Search and Add together. Pinning lives with the view menu
                // and on the More row. Inbox has no view toolbar of its own.
                if (place?.pinnable == true && m.origin == null &&
                    !(connected && route in com.hqbot.android.work.workRoutes && route != "inbox")) {
                    val visible = m.pins.dropLast(1)
                    if (route !in visible) ActionIcon("Pin " + place.label, "pin") {
                        if (visible.size < 4) m.setVisiblePins(visible + route) else m.navigate("edit-tabs")
                    }
                }
            }
        }
        val pageHeader: @Composable () -> Unit = { withActions {} }
        val ownsHeader = connected && (route in com.hqbot.android.work.workRoutes ||
            route in com.hqbot.android.library.libraryRoutes)
        val brain = m.brainDetail
        if (brain != null) BrainDetailBar(brain) {
            if (backDispatcher == null) m.back() else backDispatcher.onBackPressed()
        } else if (!ownsHeader && (route != "groups" || !connected)) pageHeader()
        Box(Modifier.fillMaxWidth().weight(1f)) {
            when (route) {
                com.hqbot.android.device.DEVICE_HISTORY_ROUTE -> com.hqbot.android.device.DeviceHistoryPage(m)
                "whats-new", "privacy", "licenses" -> com.hqbot.android.about.AboutDetails(
                    route, BuildConfig.VERSION_NAME, BuildConfig.VERSION_CODE.toString(), m.engine == Engine.DEMO, m::back)
                "gateway" -> GatewayList(m)
                BOT_BACKUP -> BotBackup(m)
                WIDGET_SETTINGS -> HomeWidgetSettings(m)
                ACCOUNT_DETAIL -> AccountPage(m)
                LAUNCHER_PAGE -> AppIconPage(m)
                THEME_PAGE -> ThemeChooser(m)
                BackgroundPlace.APP.route, BackgroundPlace.CHATS.route, BackgroundPlace.THREAD.route ->
                    BackgroundPage(m, requireNotNull(picture))
                "unconfirmed" -> DeliveryReview(m)
                "edit-tabs" -> TabEditor(m)
                "sync" -> SyncSettings(m)
                "guide" -> Guide(m)
                "profiles" -> ProfileList(m)
                "models" -> ModelPicker(m, inline = true, close = m::back)
                "quick-actions" -> if (transport != null && transport.profile == m.bot?.key) QuickActions(m, transport) else Favorites(m)
                "browser" -> BrowserPage(m)
                "appearance", "chat", "notifications", "workspace", "device-access", "about", "backup-reset", "voice", "sounds" -> Preferences(m, route)
                else -> if (!connected || transport == null)
                    EmptyState("Waiting for a connection", "Reconnect to load " + (place?.label ?: "this page") + ".", "Retry", m::refresh)
                else if (route == "plugin-pages" || com.hqbot.android.pluginpages.isPluginPageDestination(route))
                    PluginHost(m, transport, route)
                else if (route == "compare-bots") CompareBotsPage(m, transport)
                else if (byBot) {
                    val target = route.removePrefix("projects-for/")
                    val owner = target.substringBefore('/')
                    if (owner.isNotEmpty() && m.bots.any { it.key == owner })
                        ProjectHost(m, transport, project = target.substringAfter('/', ""), profile = owner)
                    else EmptyState("Bot unavailable", "Return to the chat list and choose a current Bot.")
                }
                else if (project) ProjectHost(m, transport, route.removePrefix("project/"))
                else if (route == "groups") key(transport) { MultiBotPage(m, transport, route, pageHeader) }
                else key(transport) {
                    if (ownsHeader) CompositionLocalProvider(LocalPageHeader provides withActions) {
                        GatewayPage(m, transport, route)
                    } else GatewayPage(m, transport, route)
                }
            }
        }
    }
}

@Composable private fun TabEditor(m: HqModel) {
    val all = m.pages.filter { it.pinnable }
    val pins = m.pins.dropLast(1)
    val original = remember { m.savedPins }
    Column(Modifier.verticalScroll(rememberScrollState())) {
        Section("On your tab bar")
        pins.forEachIndexed { i, key ->
            val page = m.placeFor(key) ?: return@forEachIndexed
            LinkRow(page.label, page.icon, m.pluginDetail(key).orEmpty(), trailing = {
                Row {
                    IconButton({ m.setVisiblePins(pins.toMutableList().apply { add(i - 1, removeAt(i)) }) }, enabled = i > 0) {
                        Icon(Icons.Rounded.ArrowUpward, "Move " + page.label + " up")
                    }
                    IconButton({ m.setVisiblePins(pins.toMutableList().apply { add(i + 1, removeAt(i)) }) }, enabled = i < pins.lastIndex) {
                        Icon(Icons.Rounded.ArrowDownward, "Move " + page.label + " down")
                    }
                    IconButton({ m.setVisiblePins(pins - key) }, enabled = pins.size > 1) {
                        Icon(Icons.Rounded.RemoveCircleOutline, "Unpin " + page.label)
                    }
                }
            })
        }
        LinkRow("More", "more", "Always last")
        Row(Modifier.padding(horizontal = 12.dp)) {
            TextButton({ m.set("pins", JSONArray(Directory.defaults(m.engine))) }) { Text("Use Default Tabs") }
            TextButton({ m.set("pins", JSONArray(original)) }, enabled = m.savedPins != original) { Text("Undo") }
        }
        if (m.engine != Engine.OPENCLAW) {
            Section("Jobs badge")
            val seen = m.prefs.optBoolean(com.hqbot.android.work.JOBS_WHEN_SEEN)
            Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Segments(listOf("When Fixed", "When Seen"), if (seen) 1 else 0) {
                    m.set(com.hqbot.android.work.JOBS_WHEN_SEEN, it == 1)
                }
                Text(if (seen) "The dot clears when Jobs shows the issue. A new failure or overdue run brings it back."
                    else "The dot stays until the issue clears or you dismiss that failure. Paused jobs never count.",
                    style = MaterialTheme.typography.bodySmall, color = muted)
            }
        }
        SettingAnchor(m, "edit-tabs", DOCK_COUNTS) {
            Toggle("Always Show Counts", m.alwaysShowCounts,
                "Show numbers instead of blue dots on tabs. Orange requests always show a count.", m::setDockCounts)
        }
        Section(if (pins.size == 4) "Unpin a tab to make room" else "Add a tab")
        all.filter { it.id !in pins }.forEach { page ->
            LinkRow(page.label, page.icon, m.pluginDetail(page.id).orEmpty(), onClick = if (pins.size == 4) null else ({ m.setVisiblePins(pins + page.id) }),
                trailing = { Icon(Icons.Rounded.AddCircleOutline, "Pin " + page.label, tint = if (pins.size == 4) muted else accent) })
        }
    }
}
