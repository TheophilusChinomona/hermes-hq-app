package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch
import org.json.JSONObject

private const val BRAIN = "/api/plugins/hermes-hq-gbrain/"
private val segment = Regex("[\\p{L}\\p{N}\\p{M}_][\\p{L}\\p{N}\\p{M}_.-]*")
private val sourceId = Regex("[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?")

internal data class KnowledgePage(val slug: String, val title: String, val source: String, val snippet: String) {
    val path get() = "pages/" + slug.split('/').joinToString("/", transform = ::encode) +
        if (source.isEmpty()) "" else "?source_id=" + encode(source)
    companion object {
        fun parse(item: JSONObject, sharedOnly: Boolean = false): KnowledgePage? {
            if (sharedOnly && (item.text("visibility") == "private" || item.has("readable_by") ||
                        item.text("result_type") == "fact" || item.has("fact_id"))) return null
            val slug = item.text("slug", "from_slug", "to_slug", "page_slug")
            val source = item.text("source_id", "from_source_id", "to_source_id")
            if (slug.length !in 1..255 || slug.split(':', '/').any { !segment.matches(it) } ||
                (source.isNotBlank() && !sourceId.matches(source))) return null
            return KnowledgePage(slug, item.text("title", "to_title", "from_title").ifEmpty { slug },
                source, item.text("snippet", "summary"))
        }
    }
}

internal fun factEditable(row: JSONObject): Boolean {
    val id = row.text("id")
    return id.toLongOrNull()?.let { it > 0 && it.toString() == id } == true &&
        sourceId.matches(row.text("source_id")) && row.text("visibility") in setOf("private", "world")
}

internal fun gbrainFacts(json: JSONObject, sharedOnly: Boolean) =
    json.rows("facts").filter { it.text("fact").isNotBlank() && (!sharedOnly || it.text("visibility") == "world") }

private suspend fun HqApi.brain(route: String, method: String = "GET", body: JSONObject? = null): JSONObject {
    val result = request(BRAIN + route, method, body)
    if (result.opt("ok") != true && !(route in setOf("settings", "status") && !result.has("ok")))
        throw GatewayError("GBrain couldn’t complete the request. Check the plugin on the gateway.")
    return result
}

internal suspend fun saveKnowledge(
    api: HqApi, input: String, shared: Boolean, old: JSONObject? = null, authorized: () -> Boolean = { !api.readOnly },
) {
    if (api.readOnly || !authorized()) throw statusError(403)
    val text = input.trim()
    if (text.isEmpty() || text.length > 2000 || text.startsWith('-'))
        throw GatewayError("Enter up to 2,000 characters without a leading dash.")
    val current = api.brain("status")
    if (!current.optBoolean("installed") || !current.optBoolean("ready") || !current.optBoolean("supports_private_facts"))
        throw GatewayError("Install or update GBrain with private fact support on this gateway first.")
    if (api.readOnly || !authorized()) throw statusError(403)
    val visibility = if (shared) "world" else "private"
    val body = obj("fact" to text, "visibility" to visibility)
    if (old == null) api.brain("facts", "POST", body.put("provenance", "Hermes HQ"))
    else {
        if (!factEditable(old) || !current.optBoolean("supports_fact_corrections") || old.text("visibility") != visibility)
            throw GatewayError("Reopen this fact to review its visibility and source.")
        api.brain("facts/" + old.text("id"), "PATCH", body.put("source_id", old.text("source_id"))
            .put("entity", old.text("entity")).put("kind", old.text("kind").ifBlank { "fact" }))
    }
}

@Composable internal fun SaveFact(
    m: HqModel, input: String, old: JSONObject? = null, target: MobileGateway? = null,
    available: () -> Boolean = { true }, close: () -> Unit,
) {
    val origin = remember { m.api }
    val owner = remember { target ?: origin }
    val scope = rememberCoroutineScope()
    var text by remember { mutableStateOf(input) }
    var shared by remember { mutableStateOf(old?.text("visibility") == "world") }
    var error by remember { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    val bot = m.bots.singleOrNull { it.key == owner?.profile }
    fun authorized() = owner != null && origin === m.api && m.currentGateway(owner) && !owner.demo &&
        !owner.readOnly && !m.readOnly && m.inForeground && !m.switching && available()
    val valid = authorized()
    AlertDialog(onDismissRequest = { if (!saving) close() }, title = { Text(if (old == null) "Save to GBrain" else "Correct fact") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                Text("For " + bot?.let { workspaceBotLabel(it, m.bots) }.orEmpty() + " · " + m.account?.name.orEmpty(), color = muted)
                OutlinedTextField(text, { text = it }, Modifier.fillMaxWidth().padding(vertical = 10.dp),
                    minLines = 3, maxLines = 8, label = { Text("Fact") }, enabled = !saving,
                    supportingText = { Text(text.length.toString() + " / 2,000") })
                if (old == null && !saving) Segments(listOf("Private", "Shared"), if (shared) 1 else 0) { shared = it == 1 }
                Text(if (shared) "Connected agents can recall this fact." else "Private facts stay out of Bot recall.",
                    Modifier.padding(vertical = 8.dp))
                if (!valid || error.isNotBlank()) Text(if (!valid) "Connect to this Bot’s gateway first." else error,
                    color = MaterialTheme.colorScheme.error)
            }
        }, confirmButton = {
            TextButton(enabled = !saving && valid && text.isNotBlank() && text.trim().length <= 2000, onClick = {
                saving = true
                scope.launch {
                    try {
                        saveKnowledge(owner!!, text, shared, old, ::authorized)
                        if (!authorized()) return@launch
                        m.notice = "Fact saved"
                        close()
                    } catch (e: Exception) { error = e.notice() }
                    finally { saving = false }
                }
            }) { Text(if (saving) "Saving…" else if (shared) "Save shared" else "Save privately") }
        }, dismissButton = { TextButton(close, enabled = !saving) { Text("Cancel") } })
}

@Composable internal fun GBrain(m: HqModel, origin: MobileGateway) {
    WorkspaceBot(m, origin, "plugin-page.hermes-hq-gbrain", "Knowledge for") { api, _, current, chooser ->
        GBrainContent(m, api, current, chooser)
    }
}

@Composable private fun GBrainContent(
    m: HqModel, api: MobileGateway, current: () -> Boolean, chooser: @Composable () -> Unit,
) {
    fun writable() = current() && !api.readOnly && !m.readOnly
    if (api.demo) {
        EmptyState("GBrain needs a gateway", "Connect to a Hermes Bot with the GBrain plugin to read or save knowledge.",
            "Gateways") { m.navigate("gateway") }
        return
    }
    var stack by remember { mutableStateOf(emptyList<KnowledgePage>()) }
    var edit by remember { mutableStateOf<JSONObject?>(null) }
    var tab by remember { mutableIntStateOf(0) }
    var search by remember { mutableStateOf("") }
    var query by remember { mutableStateOf("") }
    val scope = rememberCoroutineScope()
    BackHandler(stack.isNotEmpty()) { stack = stack.dropLast(1) }
    Column(Modifier.fillMaxSize()) {
        if (stack.isEmpty()) chooser()
        Remote(api, read = {
            val state = try { api.brain("status") } catch (e: GatewayError) {
                if (e.code != 404) throw e
                null
            }
            val need = when {
                state == null -> KnowledgeNeed.PLUGIN
                state.opt("installed") == false -> KnowledgeNeed.PROGRAM
                state.opt("installed") != true -> throw GatewayError("Couldn’t verify the GBrain installation.")
                state.opt("ready") != true -> KnowledgeNeed.DATABASE
                else -> null
            }
            (state ?: JSONObject()) to need
        }) { (state, need), refresh ->
            val active = stack.lastOrNull()
            when {
                need != null -> KnowledgeSetup(api, need, api.readOnly || m.readOnly, current, refresh)
                active != null -> Remote(active, read = {
                    api.brain(active.path).also {
                        if ((it.has("slug") && it.text("slug") != active.slug) || (active.source.isNotEmpty() &&
                            it.has("source_id") && it.text("source_id") != active.source)) throw GatewayError("The page changed.")
                    }
                }) { page, _ ->
                    LazyColumn {
                        item { Section(active.title) { ActionIcon("Back to results", Icons.AutoMirrored.Rounded.ArrowBack) { stack = stack.dropLast(1) } } }
                        for (field in listOf("compiled_truth", "content")) if (page.text(field).isNotBlank()) item {
                            SelectionContainer { Text(page.text(field), Modifier.padding(18.dp)) }
                        }
                        listOf("neighbors" to "Links", "backlinks" to "Linked from").forEach { (field, label) ->
                            val links = page.rows(field).mapNotNull { KnowledgePage.parse(it) }
                            if (links.isNotEmpty()) item { Section(label) }
                            items(links) { link -> LinkRow(link.title, "knowledge", link.source, { stack = stack + link }) }
                        }
                        if (page.rows("timeline").isNotEmpty()) item { Section("Timeline") }
                        items(page.rows("timeline")) { LinkRow(it.text("entry", "description", "text", "content", "event"),
                            detail = it.text("date", "timestamp")) }
                    }
                }
                else -> Column {
                    val settings = state.child("settings")
                    Section("Knowledge · " + api.profile) {
                        if (writable() && state.optBoolean("supports_private_facts")) ActionIcon("New fact", Icons.Rounded.Add) { edit = JSONObject() }
                        ActionIcon("Refresh", Icons.Rounded.Refresh, refresh)
                    }
                    if (!writable()) Text("Read-only · Changes are unavailable for this Bot.",
                        Modifier.padding(horizontal = 20.dp, vertical = 6.dp), color = muted)
                    if (writable() && settings.optBoolean("enabled") && settings.has("auto_recall")) {
                        var saving by remember { mutableStateOf(false) }
                        Toggle("Automatic recall", settings.optBoolean("auto_recall"), "Use shared knowledge in Bot replies") { enabled ->
                            if (!saving) {
                                saving = true
                                scope.launch {
                                    try {
                                        if (!writable()) return@launch
                                        val before = api.brain("status").child("settings")
                                        if (!writable() || !before.optBoolean("enabled") ||
                                            before.opt("auto_recall") != settings.opt("auto_recall")) throw statusError(409)
                                        if (api.brain("settings", "PATCH", obj("auto_recall" to enabled))
                                                .child("settings").opt("auto_recall") != enabled) throw GatewayError()
                                        refresh()
                                    } catch (e: Exception) { m.warn(e) }
                                    finally { saving = false }
                                }
                            }
                        }
                    }
                    Segments(listOf("Pages", "Facts", "Ask"), tab) { tab = it; search = ""; query = "" }
                    Box(Modifier.weight(1f)) {
                        if (tab == 2 && query.isBlank()) EmptyState("Ask about shared sources", "Private facts stay out of results.")
                        else Remote(tab, query, read = {
                            val q = encode(query)
                            api.brain(when (tab) {
                                1 -> "facts?q=$q"
                                2 -> "ask?q=$q"
                                else -> if (query.isEmpty()) "pages?limit=24" else "search?q=$q&mode=keyword&limit=12"
                            })
                        }) { data, _ ->
                            val pages = (data.rows("results").ifEmpty { data.rows("pages") }).mapNotNull { KnowledgePage.parse(it, tab == 2) }
                            val facts = gbrainFacts(data, tab == 2)
                            if (pages.isEmpty() && facts.isEmpty()) EmptyState("No matches", "Try another search or save a fact.")
                            else LazyColumn {
                                items(pages) { page -> LinkRow(page.title, "knowledge", page.snippet, { stack = stack + page }) }
                                items(facts) { fact ->
                                    Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 12.dp)) {
                                        Text(fact.text("fact"))
                                        Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                                            Text(when (fact.text("visibility")) {
                                                "world" -> "Shared"; "private" -> "Private"; else -> "Visibility unknown"
                                            }, Modifier.weight(1f), color = muted)
                                            if (writable() && state.optBoolean("supports_private_facts") && state.optBoolean("supports_fact_corrections") &&
                                                factEditable(fact)) TextButton({ edit = fact }) { Text("Correct") }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    SearchField(search, if (tab == 2) "Ask a question" else "Search knowledge", { search = it }) {
                        ActionIcon("Search knowledge", Icons.Rounded.Search) { query = search.trim() }
                    }
                }
            }
            edit?.let { item ->
                SaveFact(m, item.text("fact"), item.takeIf { it.length() > 0 }, api, current) { edit = null; refresh() }
            }
        }
    }
}
