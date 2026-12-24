package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.hqbot.android.clawpages.ClawWorkspace
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

private const val SEARCH_PAGE = "openclaw:search"

@Composable
internal fun ClawWebPage(model: HqModel, api: ClawGateway) = key(api, model.workEpoch) {
    val generation = model.workEpoch
    fun active() = model.api === api && model.workEpoch == generation && model.inForeground &&
        model.online && model.nav.page == SEARCH_PAGE && !model.switching && !model.credentialsForm && !api.readOnly
    val patch = api.can("config.get") && api.can("config.patch")
    val test = api.can("webSearch.test")
    var editing by remember { mutableStateOf(false) }
    if (!editing || !patch && !test || api.readOnly) {
        Column(Modifier.fillMaxSize()) {
            if (!api.readOnly && (patch || test)) LinkRow(when {
                patch && test -> "Search defaults and testing"
                patch -> "Edit search defaults"
                else -> "Test search"
            }, "settings", onClick = { editing = true })
            Box(Modifier.weight(1f)) {
                ClawWorkspace(SEARCH_PAGE, api, api::can) { if (model.api === api) model.append(it) }
            }
        }
    } else {
        BackHandler { editing = false }
        suspend fun read(): SearchSnapshot {
            if (!active() || !api.can("webSearch.status")) throw statusError(409)
            val state = api.rpc("webSearch.status", obj("agentId" to api.profile))
            if (!active()) throw statusError(409)
            val config = if (patch && api.can("config.get") && api.can("config.patch")) api.rpc("config.get") else null
            if (!active()) throw statusError(409)
            return SearchSnapshot.read(api.profile, state, config)
        }
        Remote(api, read = { read() }) { state, refresh ->
            WebSearchSettings(state, test, model.inForeground, { editing = false }, refresh) { review ->
                review.submit(api::can, ::active, { read() }) { api.submitSearch(it, ::active) }
            }
        }
    }
}

@Composable
internal fun WebSearchSettings(
    state: SearchSnapshot, test: Boolean, foreground: Boolean, close: () -> Unit, refresh: () -> Unit,
    submit: suspend (SearchReview) -> String
) {
    val scope = rememberCoroutineScope()
    val initial = state.defaults
    var draft by remember(state) { mutableStateOf(initial) }
    var query by remember(state) { mutableStateOf("") }
    var review by remember(state) { mutableStateOf<SearchReview?>(null) }
    var discard by remember(state) { mutableStateOf(false) }
    var busy by remember(state) { mutableStateOf(false) }
    var stale by remember(state) { mutableStateOf(false) }
    var result by remember(state) { mutableStateOf("") }
    val back = {
        when {
            review != null -> review = null
            draft != initial && !stale && !busy -> discard = true
            else -> close()
        }
    }
    BackHandler { back() }
    LaunchedEffect(foreground) { if (!foreground) review = null }
    if (discard) Confirm("Discard search changes?", "The gateway defaults will stay as they are.",
        "Discard", { discard = false }, true, close)
    val selection = draft
    val ready = foreground && !busy && !stale && review == null
    Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(bottom = 24.dp)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(onClick = back) { Text("Back") }
            Text("Search · @" + state.profile, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = refresh, enabled = !busy && (stale || initial == draft)) { Text("Reload") }
        }
        if (busy) LinearProgressIndicator(Modifier.fillMaxWidth())
        if (result.isNotEmpty()) Text(result, Modifier.padding(20.dp).testTag("search.result"))
        if (initial != null && selection != null) {
            val differences = runCatching { selection.diff(initial, state.installed) }.getOrNull()
            Section("Gateway defaults")
            Toggle("Enable web search", selection.enabled, "These defaults apply to all Bots on this gateway.") {
                if (ready) draft = selection.copy(enabled = it)
            }
            var menu by remember { mutableStateOf(false) }
            Box {
                LinkRow("Provider", detail = selection.provider ?: "Automatic", onClick = if (ready) ({ menu = true }) else null)
                DropdownMenu(menu, onDismissRequest = { menu = false }) {
                    Choice("Automatic", { menu = false }) { draft = selection.copy(provider = null) }
                    state.installed.sorted().forEach { id ->
                        Choice(id, { menu = false }) { draft = selection.copy(provider = id) }
                    }
                }
            }
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Leave a limit blank to use the gateway default.", color = muted)
                Input("Maximum results (1–100)", selection.results, enabled = ready, keyboard = KeyboardType.Number) {
                    draft = selection.copy(results = it)
                }
                Input("Timeout in seconds (1–600)", selection.timeout, enabled = ready, keyboard = KeyboardType.Number) {
                    draft = selection.copy(timeout = it)
                }
                Input("Cache in minutes", selection.cache, enabled = ready, keyboard = KeyboardType.Number) {
                    draft = selection.copy(cache = it)
                }
                if (differences == null) Text("Check the provider and enter whole numbers in range.", color = MaterialTheme.colorScheme.error)
                Button(onClick = { review = SearchReview(state, SearchChoice.Change(selection)) },
                    modifier = Modifier.testTag("search.review"), enabled = ready && !differences.isNullOrEmpty()) {
                    Text("Review changes")
                }
            }
        }
        if (test && state.testable) {
            Section("Try the active route")
            Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text("Use a public question. Testing can use paid search requests.", color = muted)
                Input("Search query", query, enabled = ready) { query = it }
                if (query.length > 500) Text("Use 500 characters or fewer.", color = MaterialTheme.colorScheme.error)
                OutlinedButton(onClick = { review = SearchReview(state, SearchChoice.Test(query)) },
                    enabled = ready && initial == draft && query.isNotBlank() && query.length <= 500 &&
                        !query.any(Char::isISOControl)) { Text("Review search") }
            }
        } else if (initial == null) EmptyState("Search settings unavailable",
            "This gateway didn’t provide editable defaults or an active test route.")
    }
    val pending = review ?: return
    if (!foreground) return
    val choice = pending.choice
    val changing = choice is SearchChoice.Change
    val details = when (choice) {
        is SearchChoice.Change -> choice.next.diff(requireNotNull(initial), state.installed)
            .joinToString("\n") { it.first + " · " + it.second } +
            "\n\nAll Bots on this gateway use these defaults. The gateway may restart."
        is SearchChoice.Test -> choice.query + "\n\nThe current search provider " +
            (state.testProvider?.let { "($it) " }.orEmpty()) + "will receive this query for @" + state.profile + ". Charges may apply."
    }
    AlertDialog(onDismissRequest = { review = null }, title = {
        Text(if (changing) "Change web search for all Bots?" else "Test web search?")
    }, text = { Text(details, Modifier.verticalScroll(rememberScrollState())) },
        dismissButton = { TextButton(onClick = { review = null }) { Text("Cancel") } },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                if (busy || review !== pending) return@TextButton
                review = null
                busy = true
                result = ""
                scope.launch {
                    try {
                        result = submit(pending)
                        if (changing) stale = true else query = ""
                    } catch (cancel: CancellationException) {
                        if (cancel !is kotlinx.coroutines.TimeoutCancellationException) throw cancel
                        result = "The request timed out. Check the gateway before trying again."
                        stale = true
                    } catch (_: Exception) {
                        result = "Couldn’t confirm the request. Reload to check the current settings."
                        stale = true
                    } finally { busy = false }
                }
            }) { Text(if (changing) "Save changes" else "Run search") }
        })
}
