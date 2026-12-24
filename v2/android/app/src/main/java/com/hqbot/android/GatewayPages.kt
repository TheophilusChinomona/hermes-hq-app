package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import org.json.JSONObject

/** A change of account, Bot or selection cancels the old read and drops its rendered data. */
@Composable internal fun <T : Any> Remote(
    vararg identity: Any?, read: suspend () -> T,
    display: @Composable (value: T, refresh: () -> Unit) -> Unit
) = key(identity.toList()) {
    var revision by remember { mutableIntStateOf(0) }
    var data by remember { mutableStateOf<T?>(null) }
    var error by remember { mutableStateOf("") }
    LaunchedEffect(revision) {
        error = ""
        try {
            val value = read()
            currentCoroutineContext().ensureActive()
            data = value
        } catch (e: Exception) {
            if (e is CancellationException && e !is TimeoutCancellationException) throw e
            error = e.notice()
        }
    }
    val value = data
    val retry = { data = null; revision += 1 }
    when {
        error.isNotEmpty() -> EmptyState("Couldn’t load this view", error, "Retry", retry)
        value == null -> Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(Modifier.size(26.dp), strokeWidth = 2.dp)
        }
        else -> display(value, retry)
    }
}

@Composable internal fun Document(title: String, body: String, close: () -> Unit, draft: (() -> Unit)? = null) {
    AlertDialog(onDismissRequest = close, title = { Text(title, maxLines = 3) }, text = {
        SelectionContainer {
            Text(body, Modifier.verticalScroll(rememberScrollState()), color = ink)
        }
    }, confirmButton = { TextButton(close) { Text("Done") } }, dismissButton = {
        if (draft != null) TextButton(draft) { Text("Ask in chat") }
    })
}

@Composable internal fun GatewayPage(m: HqModel, api: MobileGateway, route: String) {
    val widget = m.widgetJump?.takeIf { it.kind.route == route }?.let { jump ->
        WidgetVisit(jump) { if (m.widgetJump === jump) m.widgetJump = null }
    }
    when (route) {
        in com.hqbot.android.work.workRoutes -> key(api, route) {
            val journal = remember(api) {
                if (route == "tasks" && !api.readOnly && !api.demo) m.reminderJournal(api) else null
            }
            val active = {
                route == "tasks" && m.nav.page == "tasks" && !m.switching && !api.readOnly && m.inForeground &&
                    m.account?.key == api.accountId && m.api === api && (api.demo || m.currentGateway(api))
            }
            CompositionLocalProvider(
                LocalWidgetVisit provides widget,
                LocalWorkspaceChats provides m.workspaceChats(api, route),
                LocalWorkShortcuts provides remember(m, api) { WorkShortcutHost(m, api) },
                com.hqbot.android.work.LocalPlanChats provides m.planChatHost(api, route),
                com.hqbot.android.reminders.LocalReminderJournal provides journal,
                com.hqbot.android.reminders.LocalReminderVisit provides active
            ) {
                com.hqbot.android.work.WorkPage(route, api, m.planningDrafts(api.profile), m::append,
                taskAlert = m.taskAlert?.takeIf { route == "tasks" && it.accountKey == api.accountId },
                onHandled = { target -> if (target == m.taskAlert) m.taskAlert = null },
                proposal = m.workTarget?.takeIf { target ->
                    route in setOf("tasks", "goals") && target.scope.profile == api.profile &&
                        target.scope.accountId == api.accountId && target.scope.sessionId == m.selected?.sid
                },
                onProposalOpened = { if (m.workTarget == it) m.workTarget = null },
                onTasksChanged = { enabled ->
                    m.taskSwitch.observed(api, enabled)
                    if (m.api === api && (m.prefs.taskRemindersEnabled() || m.prefs.has(WidgetKind.Tasks.pref))) m.requestDeadlineRefresh()
                })
            }
        }
        in com.hqbot.android.library.libraryRoutes -> {
            val thread = m.selected?.takeIf { it.profile == api.profile }
            val folder = remember(route, api) { if (route == "files") m.folderEntry else null }
            LaunchedEffect(folder) { if (folder != null && folder == m.folderEntry) m.folderEntry = null }
            CompositionLocalProvider(LocalWidgetVisit provides widget,
                LocalWorkspaceChats provides m.workspaceChats(api, route),
                LocalFavoriteTileVisit provides m.favoriteTile?.takeIf { route == "pinned" }) {
                WithTileHost(m, api) {
                    com.hqbot.android.library.LibraryPage(route, api, thread?.sid.orEmpty(), thread?.cwd.orEmpty(), m.prefs.child("library"), m.bots.associate { it.key to m.styled(it).name },
                        { key, value -> if (m.api === api) m.setScoped("library", key, value) }, { owner, sid, words ->
                            if (m.api === api && m.nav.page == route && m.inForeground && (api.demo || m.currentGateway(api))) {
                                m.libraryDraft(owner, sid, words)
                            }
                        }, folder?.second,
                        { if (m.api === api) m.widgetRevision++ }, folderOwner = folder?.first)
                }
            }
        }
        "connect-apps", "marketplace", "capabilities", "connectors", "composio", "messaging",
        "webhooks", "providers", "config", "instructions", "vault" -> MultiBotPage(m, api, route)
        SESSION_SETTINGS -> SessionDefaultsPage(m, api)
        "billing" -> com.hqbot.android.billing.BillingPage(api) { if (m.api === api) m.navigate(it) }
        "proactivity-beta" -> CheckInPage(m, api)
        "import-sessions" -> SessionImport(m, api)
        "terminal" -> TerminalPage(m, api)
        "usage" -> UsagePage(m, api)
        "payments" -> if (m.engine != Engine.OPENCLAW) {
            val context = androidx.compose.ui.platform.LocalContext.current
            val epoch = m.workEpoch
            Remote(api, epoch, read = { m.profileGateway(api, "default") }) { owner, _ ->
                val current = {
                    m.api === api && !m.switching && m.nav.page == route && m.workEpoch == epoch &&
                        m.currentGateway(api) && m.currentGateway(owner) && owner.readOnly == api.readOnly
                }
                com.hqbot.android.shoppingsetup.ShoppingSetup(owner, current, onOpen = { address ->
                    check(current() && m.inForeground && !owner.demo && !owner.readOnly)
                    context.startActivity(android.content.Intent(android.content.Intent.ACTION_VIEW,
                        android.net.Uri.parse(address)).addCategory(android.content.Intent.CATEGORY_BROWSABLE))
                }, onClose = m::back) {
                    com.hqbot.android.compare.PaymentGuidance(api) { text, inserted ->
                        if (!current()) false else {
                            m.appendReviewed("", text, inserted)
                            true
                        }
                    }
                }
            }
        }
        "command-center" -> StatusPage(m, api)
        "spawn-tree" -> SpawnTree(m, api)
        "memory", "star-map" -> LearningPage(m, api, route == "star-map")
        "plugin-page.hermes-hq-gbrain" -> GBrain(m, api)
        "openclaw:search" -> if (api is ClawGateway) ClawWebPage(m, api)
        "openclaw:mcp", "openclaw:jobs", "openclaw:voice", "openclaw:channels", "openclaw:live", "openclaw:files", "openclaw:devices", "openclaw:memory-import", "openclaw:skills", "openclaw:plugins", "openclaw:custodian" ->
            if (api is ClawGateway) ClawManagement(m, api, route)
        in com.hqbot.android.clawinfo.infoMethods -> if (api is ClawGateway)
            com.hqbot.android.clawinfo.ClawInfoPage(route, api, api::can) { if (m.api === api) m.append(it) }
        in com.hqbot.android.clawpages.workspaceMethods -> if (api is ClawGateway) {
            val generation = m.workEpoch
            val socket = api.connectionEpoch
            fun resolve(link: com.hqbot.android.clawpages.ClawConversation): ThreadRef? {
                if (m.api !== api || m.workEpoch != generation || m.nav.page != route || socket == null ||
                    api.connectionEpoch != socket || !m.currentGateway(api) || !api.can("chat.history") ||
                    link.agent !in api.profiles || !link.session.startsWith("agent:" + link.agent + ":")) return null
                return m.threads.singleOrNull { it.profile == link.agent && it.sid == link.session && !it.archived }
            }
            val jump: (com.hqbot.android.clawpages.ClawConversation) -> (() -> Unit)? = { link ->
                val target = resolve(link)
                if (target == null) null else ({
                    val latest = resolve(link)
                    if (m.inForeground && !m.switching && latest != null && latest.key == target.key) m.open(latest)
                    else m.notice = "The linked chat changed. Refresh Workboard."
                })
            }
            CompositionLocalProvider(com.hqbot.android.clawpages.LocalClawConversation provides jump) {
                androidx.compose.runtime.key(api, generation, socket, route) {
                    val current = {
                        socket != null && api.connectionEpoch == socket && m.workEpoch == generation &&
                            m.api === api && m.currentGateway(api) && !m.credentialsForm && !m.switching &&
                            m.inForeground && m.nav.page == route
                    }
                    com.hqbot.android.clawpages.ClawWorkspace(route, api, api::can, current) { if (current()) m.append(it) }
                }
            }
        }
        in clawSections.keys -> if (api is ClawGateway) ClawPage(m, api, route)
        else -> EmptyState("Unavailable on this gateway", "Check the selected Bot and its gateway permissions.",
            "Gateways") { m.navigate("gateway") }
    }
}
