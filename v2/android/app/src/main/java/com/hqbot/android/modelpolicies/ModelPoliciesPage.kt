package com.hqbot.android.modelpolicies

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

// Keep selection and scroll with the in-memory draft, including while a
// separate review is on screen. They never enter saved instance state.
internal class EditorPosition {
    val scroll = ScrollState(0)
    var selected by mutableStateOf<String?>(null)
    var index by mutableIntStateOf(0)
    var query by mutableStateOf("")
    var limit by mutableIntStateOf(20)
}

/** Background reads return values only. The editor and its Compose state
 * are created on the main thread once the result still owns the screen. */
private data class LoadedPolicy(
    val snapshot: Snapshot, val catalog: Catalog, val note: String, val tileCatalogs: Map<String, Catalog>,
)

private data class Form(
    val source: Snapshot, val draft: Policy, val catalog: Catalog, val note: String = "",
    val tileCatalogs: Map<String, Catalog> = emptyMap(),
    val position: EditorPosition = EditorPosition(),
) {
    val dirty: Boolean get() {
        val old = source.policy
        if (old == draft) return false
        if (old is WindowPolicy && draft is WindowPolicy) {
            val tokens = parseWindow(draft.input)
            if (tokens != null && tokens == parseWindow(old.input)) return false
        }
        return true
    }
}

private enum class Exit { CLOSE, RELOAD, DISCARD }

// Page-scoped state only. Neither the Android saved-state bundle nor local app
// preferences ever receive Bot settings, confirmations or demo state.
private class PolicySession(
    val repository: PolicyRepository, val demo: DemoPolicyWire?, private val scope: CoroutineScope,
) {
    val forms = mutableStateMapOf<Area, Form>()
    var area by mutableStateOf<Area?>(null)
    val form get() = area?.let { forms[it] }
    var review by mutableStateOf<Review?>(null)
    var ticket by mutableStateOf<SaveResult.Cost?>(null)
    var exit by mutableStateOf<Exit?>(null)
    var loading by mutableStateOf(false)
    var saving by mutableStateOf(false)
    var error by mutableStateOf("")
    var status by mutableStateOf("")
    private var reader: Job? = null
    val hasDrafts get() = forms.values.any { it.dirty }

    private fun clearFeedback() { error = ""; status = "" }
    private fun endReview() {
        repository.cancelCost()
        ticket = null
        review = null
    }
    fun open(page: Area) {
        area = page
        clearFeedback()
        endReview()
        if (forms[page]?.dirty != true) load(page)
    }
    fun load(page: Area) {
        if (saving) return
        reader?.cancel()
        clearFeedback()
        loading = true
        reader = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val next = withContext(Dispatchers.Default) {
                    val snapshot = repository.load(page)
                    val catalog = if (page.needsCatalog) {
                        try { repository.catalog((snapshot.policy as? MenuPolicy)?.menus) }
                        catch (e: CancellationException) { throw e }
                        catch (_: Exception) { null }
                    } else Catalog()
                    val note = when {
                        catalog == null && page == Area.MENUS -> "The model list is unavailable. Reload to try again."
                        catalog == null -> "The model list is unavailable. Reload or enter the original IDs."
                        !catalog.menusAvailable && page != Area.MENUS ->
                            "Saved labels and hidden models couldn’t load. The original list is shown."
                        else -> ""
                    }
                    val menus = (snapshot.policy as? MenuPolicy)?.menus
                    val list = catalog ?: Catalog()
                    val tileCatalogs = if (snapshot.policy is TilePolicy) {
                        repository.tileCatalogs(snapshot.policy, list)
                    } else emptyMap()
                    LoadedPolicy(snapshot, if (menus == null) list else list.copy(menus = menus), note, tileCatalogs)
                }
                if (area == page && reader == coroutineContext[Job]) {
                    forms[page] = Form(next.snapshot, next.snapshot.policy, next.catalog, next.note, next.tileCatalogs)
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (area == page && reader == coroutineContext[Job]) {
                    error = (e as? PolicyProblem)?.reason ?: "Couldn’t load these settings. Check access and try again."
                }
            } finally {
                if (reader == coroutineContext[Job]) loading = false
            }
        }
        reader?.start()
    }
    fun edit(next: Policy) {
        if (saving || loading || review != null) return
        val open = form ?: return
        forms[open.source.area] = open.copy(draft = next)
        clearFeedback()
    }
    fun startReview() {
        val open = form ?: return
        clearFeedback()
        try {
            review = prepare(open.source, open.draft, open.catalog)
        } catch (e: PolicyProblem) { error = e.reason }
    }
    fun save() {
        val plan = review ?: return
        val open = form ?: return
        if (saving || open.draft != plan.edit) return
        val accepted = ticket
        ticket = null
        clearFeedback()
        saving = true
        scope.launch {
            try {
                when (val result = withContext(Dispatchers.Default) { repository.save(plan, accepted) }) {
                    is SaveResult.Cost -> ticket = result
                    is SaveResult.Saved -> {
                        val after = result.snapshot
                        val menu = (after.policy as? MenuPolicy)?.menus
                        val catalog = if (menu == null) open.catalog else open.catalog.copy(menus = menu)
                        forms[after.area] = Form(after, after.policy, catalog, open.note, open.tileCatalogs, open.position)
                        endReview()
                        status = result.text
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                repository.cancelCost()
                error = (e as? PolicyProblem)?.reason ?: UNVERIFIED
            } finally { saving = false }
        }
    }
    fun back(close: () -> Unit, ownerChanged: Boolean, returnToBot: Boolean = false) {
        if (saving) return
        when {
            exit != null -> exit = null
            ownerChanged -> if (hasDrafts) exit = Exit.CLOSE else close()
            review != null -> { endReview(); clearFeedback() }
            returnToBot && area != null -> if (hasDrafts) exit = Exit.CLOSE else close()
            area != null -> {
                reader?.cancel()
                loading = false
                clearFeedback()
                val page = area
                if (page != null && forms[page]?.dirty != true) forms.remove(page)
                area = null
            }
            hasDrafts -> exit = Exit.CLOSE
            else -> close()
        }
    }
    fun confirmExit(close: () -> Unit) {
        val what = exit
        exit = null
        endReview()
        when (what) {
            Exit.CLOSE -> close()
            Exit.RELOAD -> area?.let { load(it) }
            Exit.DISCARD -> form?.let {
                forms[it.source.area] = it.copy(draft = it.source.policy, position = EditorPosition())
                clearFeedback()
            }
            null -> Unit
        }
    }
}

/** Settings → Models → Model settings. The caller owns the selected account,
 * profile and surrounding navigation. This page never changes those choices. */
@Composable
fun ModelPoliciesPage(api: HqApi, onClose: () -> Unit, initialArea: String = "", botName: String = "", returnToBot: Boolean = false) {
    val currentApi by rememberUpdatedState(api)
    val currentClose by rememberUpdatedState(onClose)
    val initial = remember { api.policyOwner() }
    // Publish a complete load between UI traversals. A synchronous gateway
    // response must not install a scrollable form in a partially laid out page.
    val scope = rememberCoroutineScope { Dispatchers.Main }
    val session = remember {
        val demo = (api as? com.hqbot.android.DemoGateway)?.policies ?: if (api.demo) DemoPolicyWire(api.profile) else null
        PolicySession(PolicyRepository(demo ?: HqPolicyWire { currentApi }), demo, scope)
    }
    LaunchedEffect(session) { Area.entries.firstOrNull { it.name == initialArea }?.let(session::open) }
    val changed = initial != api.policyOwner()
    val page = session.area
    val plan = session.review
    val form = session.form
    val owner = session.repository.owner
    val profile = botName.ifBlank { if (validProfile(owner.profile)) owner.profile else "Selected Bot" }
    val title = when {
        changed -> "Model settings"
        plan != null -> "Review changes"
        else -> page?.title ?: "Model settings"
    }
    fun back() = session.back(currentClose, changed, returnToBot)
    BackHandler { back() }
    val homeScroll = rememberScrollState()
    Surface(Modifier.fillMaxSize().escape(::back), color = MaterialTheme.colorScheme.surface) {
        Box(Modifier.safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 760.dp).fillMaxSize()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    SymbolButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", !session.saving, ::back)
                    Column(Modifier.weight(1f)) {
                        Text(title, Modifier.semantics { heading(); paneTitle = title },
                            style = MaterialTheme.typography.titleLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                        if (!changed) Text((if (owner.demo) "Demo · " else "") +
                            if (page?.shared == true) "All Bots on this gateway" else "Bot · $profile",
                            style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2, overflow = TextOverflow.Ellipsis)
                    }
                    if (!changed && page != null && plan == null) {
                        SymbolButton(Icons.Default.Refresh, "Reload ${page.title}", !session.loading && !session.saving) {
                            if (form?.dirty == true) session.exit = Exit.RELOAD else session.load(page)
                        }
                    }
                }
                HorizontalDivider()
                key(changed, page, session.loading, form?.position, plan != null) {
                    val editorScroll = rememberScrollState()
                    val reviewScroll = rememberScrollState()
                    val scroll = when {
                        page == null -> homeScroll
                        plan != null -> reviewScroll
                        else -> form?.position?.scroll ?: editorScroll
                    }
                    LaunchedEffect(plan, session.ticket, session.error, session.status) {
                        if (plan != null) reviewScroll.scrollTo(0)
                        if (session.status.isNotBlank()) scroll.scrollTo(0)
                    }
                    Column(Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        when {
                            changed -> Notice(WRONG_BOT, true)
                            page == null -> Home(session, profile)
                            session.loading -> Notice("Loading ${page.title.lowercase()}…")
                            plan != null -> ReviewDetails(session, plan)
                            form == null -> {
                                Notice(session.error.ifBlank { "These settings are unavailable." }, true)
                                Action("Try again") { session.load(page) }
                            }
                            else -> {
                                Notice(session.status)
                                form.source.locked?.let { Notice(it) }
                                Hint(form.note)
                                if (!form.dirty && session.error.isNotEmpty()) Notice(session.error, true)
                                key(form.position) { Content(session, form) }
                                if (form.dirty) Action("Discard edits to ${page.title.lowercase()}", danger = true) {
                                    session.exit = Exit.DISCARD
                                }
                            }
                        }
                    }
                    if (!changed && !session.loading && form != null && form.dirty) {
                        val reviewError = plan != null && session.error.isNotBlank()
                        val text = when {
                            session.saving -> "Saving and verifying…"
                            reviewError -> "Back to editing"
                            plan == null -> "Review changes"
                            session.ticket != null -> "Accept cost and save"
                            owner.demo -> "${plan.change.action} in demo"
                            else -> plan.change.action
                        }
                        val colors = MaterialTheme.colorScheme
                        val destructive = plan?.change?.destructive == true && !reviewError
                        HorizontalDivider()
                        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (plan == null && session.error.isNotBlank()) {
                                Text(session.error, Modifier.heightIn(max = 84.dp).verticalScroll(rememberScrollState())
                                    .semantics { liveRegion = LiveRegionMode.Polite },
                                    color = colors.error, style = MaterialTheme.typography.bodySmall)
                            }
                            Button(
                                onClick = {
                                    when {
                                        reviewError -> back()
                                        plan == null -> session.startReview()
                                        else -> session.save()
                                    }
                                },
                                enabled = !session.saving && form.source.locked == null,
                                modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp),
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = if (destructive) colors.error else colors.primary,
                                    contentColor = if (destructive) colors.onError else colors.onPrimary,
                                ),
                            ) { Text(text) }
                        }
                    }
                }
            }
        }
    }
    session.exit?.let { mode ->
        val all = mode == Exit.CLOSE
        val effect = if (all) "All pending edits in model settings will be lost."
            else "Your edits to ${page?.title?.lowercase()} will be lost."
        AlertDialog(
            onDismissRequest = { session.exit = null },
            title = { Text(if (mode == Exit.RELOAD) "Discard and reload?" else "Discard changes?") },
            text = { Text(effect) },
            dismissButton = { Action("Keep editing") { session.exit = null } },
            confirmButton = { Action(if (mode == Exit.RELOAD) "Discard and reload" else "Discard changes", danger = true) {
                session.confirmExit(currentClose)
            } },
        )
    }
}

@Composable
private fun Home(session: PolicySession, profile: String) {
    if (session.demo != null) Notice("Offline demo · Changes last until you leave the sample workspace. No jobs or models run.")
    if (session.hasDrafts) Hint("Unsaved edits stay here until you save or discard them.")
    val groups = listOf(
        "Models for $profile" to listOf(Area.WINDOW, Area.FALLBACKS, Area.TASKS, Area.MIXTURES),
        "Delegated work" to listOf(Area.BACKENDS, Area.LIMITS, Area.MODELS, Area.TEAMS, Area.SAVED),
        "All Bots on this gateway" to listOf(Area.TILES, Area.MENUS),
    )
    groups.forEach { (title, pages) ->
        Group(title) {
            pages.forEachIndexed { index, page ->
                if (index > 0) HorizontalDivider()
                val dirty = session.forms[page]?.dirty == true
                SettingRow(page.title, if (dirty) "Unsaved changes · ${page.hint}" else page.hint) { session.open(page) }
            }
        }
    }
}

@Composable
private fun ReviewDetails(session: PolicySession, review: Review) {
    val page = review.base.area
    if (session.demo != null) Hint("Offline demo · No live changes")
    Heading(page.title)
    if (session.error.isNotBlank()) Notice(session.error, true)
    session.ticket?.let { Notice(it.message, true) }
    Group {
        review.change.lines.forEachIndexed { index, line ->
            if (index > 0) HorizontalDivider()
            Text(line, Modifier.padding(vertical = 5.dp), style = MaterialTheme.typography.bodyLarge)
        }
    }
    if (session.saving) Notice("Checking the saved values…")
    else if (session.error.isEmpty()) Action("Back to editing") { session.back({}, false) }
}

@Composable
private fun Content(session: PolicySession, form: Form) {
    val catalog = form.catalog
    val demo = session.demo
    when (val edit = form.draft) {
        is WindowPolicy -> {
            WindowEditor(edit, session::edit)
            if (demo != null) Action("Try another sample model", enabled = !form.dirty) {
                demo.switchDefault()
                session.load(Area.WINDOW)
            }
        }
        is FallbackPolicy -> FallbackEditor(edit, catalog, session::edit)
        is HelperPolicy -> HelperEditor(form.source.policy as HelperPolicy, edit, catalog, session::edit)
        is MixturePolicy -> MixtureEditor(edit, catalog, form.position, session::edit)
        is SubagentPolicy -> SubagentEditor(edit, catalog, session::edit)
        is BackendPolicy -> {
            BackendEditor(form.source.policy as BackendPolicy, edit, session::edit)
            if (demo != null) Action("Toggle sample route availability", enabled = !form.dirty) {
                demo.toggleMap()
                session.load(Area.BACKENDS)
            }
        }
        is ModelRoutes -> ModelRoutesEditor(edit, catalog, form.position, session::edit)
        is ProfileRoutes -> TeamEditor(edit, session::edit)
        is SavedRoutes -> PresetEditor(edit, session::edit)
        is MenuPolicy -> MenuEditor(edit, catalog, form.source.locked == null, form.position, session::edit)
        is TilePolicy -> TileEditor(form.source.policy as TilePolicy, edit, catalog, form.tileCatalogs,
            form.source.locked == null, session::edit)
    }
}
