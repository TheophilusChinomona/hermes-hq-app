package com.hqbot.android.clawcatalog

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

internal suspend fun <T> loadCatalog(
    onProblem: (CatalogProblem) -> Unit,
    block: suspend () -> T,
): T? = try {
    block().also { currentCoroutineContext().ensureActive() }
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (failure: CatalogFailure) {
    onProblem(failure.problem)
    null
} catch (_: Exception) {
    currentCoroutineContext().ensureActive()
    onProblem(CatalogProblem.Failed)
    null
}

internal enum class DirectoryFilter(val label: String) {
    All("All"), Ready("Ready"), Setup("Needs setup"), Disabled("Disabled"),
    Installed("Installed"), Enabled("Enabled"), Available("Available");

    fun includes(entry: CatalogEntry): Boolean = when (this) {
        All -> true
        Ready, Setup -> entry.card.state == label
        Disabled -> when (entry) {
            is GatewayPlugin -> entry.installed == true && entry.enabled == false
            is InstalledSkill -> entry.enabled == false
            else -> false
        }
        Installed -> entry is GatewayPlugin && entry.installed == true
        Enabled -> entry is GatewayPlugin && entry.installed == true && entry.enabled == true
        Available -> entry is GatewayPlugin && entry.installed == false
    }
}

/** Search drafts, scroll anchors, loaded pages and approvals live only in this composition. */
internal class CatalogListState(val section: CatalogSection) {
    var scroll by mutableStateOf(LazyListState())
    var search by mutableStateOf("")
        private set
    var filter by mutableStateOf(DirectoryFilter.All)
        private set
    var query by mutableStateOf(CatalogQuery())
        private set
    var data by mutableStateOf<CatalogDirectory?>(null)
        private set
    var problem by mutableStateOf<CatalogProblem?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var revision by mutableIntStateOf(0)
        private set
    var focusRequest by mutableIntStateOf(0)
        private set
    private var visited = emptySet<String>()

    val edited: Boolean get() = section.remote && search.trim() != query.term
    val valid: Boolean get() = !section.remote || validCatalogSearch(search.trim())
    val filters: List<DirectoryFilter> get() = when (section) {
        CatalogSection.Skills -> listOf(DirectoryFilter.All, DirectoryFilter.Ready,
            DirectoryFilter.Setup, DirectoryFilter.Disabled)
        CatalogSection.Plugins -> listOf(DirectoryFilter.All, DirectoryFilter.Installed,
            DirectoryFilter.Enabled, DirectoryFilter.Disabled, DirectoryFilter.Available)
        else -> emptyList()
    }

    fun search(value: String) {
        if (value.length > 120 || '\n' in value || '\r' in value) return
        search = value
        if (!section.remote) scroll = LazyListState()
        if (section.remote && value.isEmpty() && query.term.isNotEmpty()) runQuery()
    }

    fun filter(choice: DirectoryFilter) {
        filter = choice
        scroll = LazyListState()
    }

    fun focusSearch() {
        scroll = LazyListState()
        focusRequest++
    }

    fun focused() {
        focusRequest = 0
    }

    fun runQuery(options: CatalogQuery = query) {
        if (section.remote && !valid) return
        val next = options.copy(cursor = null, term = if (section.remote) search.trim() else "")
        if (next != query || visited.isNotEmpty()) data = null
        visited = emptySet()
        query = next
        problem = null
        revision++
        scroll = LazyListState()
    }

    fun refresh() {
        if (!loading && !edited) runQuery()
    }

    fun more() {
        val cursor = data?.nextCursor ?: return
        if (loading || edited || query.term.isNotEmpty() || cursor in visited) return
        query = query.copy(cursor = cursor)
        revision++
    }

    fun invalidate() {
        data = null
        visited = emptySet()
        query = query.copy(cursor = null)
        revision++
    }

    suspend fun load(reader: CatalogReader) {
        val request = revision
        val selected = query
        loading = true
        problem = null
        try {
            val page = loadCatalog({ issue ->
                if (request == revision) {
                    problem = issue
                    if (issue == CatalogProblem.Access || issue == CatalogProblem.Private) data = null
                }
            }) {
                reader.directory(section, selected)
            } ?: return
            if (request != revision || selected != query) return
            val previous = data
            val cursor = selected.cursor
            if (cursor == null || previous == null) {
                data = page
            } else {
                visited = visited + cursor
                val rows = (previous.rows + page.rows).distinctBy { it.card.id }
                data = previous.copy(
                    rows = rows,
                    nextCursor = page.nextCursor?.takeUnless { it in visited || visited.size >= 25 },
                    note = page.note ?: previous.note,
                    complete = previous.complete && page.complete,
                    mutationsAllowed = previous.mutationsAllowed && page.mutationsAllowed,
                )
            }
        } finally {
            if (request == revision) loading = false
        }
    }
}

internal class CatalogSelection(val entry: CatalogEntry) {
    val scroll = LazyListState()
    var detail by mutableStateOf<CatalogDetail?>(null)
        private set
    var problem by mutableStateOf<CatalogProblem?>(null)
        private set
    var panel by mutableStateOf<CatalogPanel?>(null)
    var chosenVersion by mutableStateOf<String?>(null)
        private set
    var revision by mutableIntStateOf(0)
        private set

    fun choose(version: String) {
        val current = detail ?: return
        if (version !in current.versions) return
        chosenVersion = version
        if (current.activeVersion != version) refresh()
    }

    fun refresh() {
        panel = null
        problem = null
        detail = null
        revision++
    }

    suspend fun load(reader: CatalogReader) {
        val request = revision
        val chosen = chosenVersion
        val openPanel = panel
        // An old document must not remain visible after a failed refresh or a revoked read.
        detail = null
        problem = null
        val loaded = loadCatalog({ issue ->
            if (revision == request) {
                panel = null
                problem = issue
            }
        }) {
            reader.detail(entry, chosen)
        } ?: return
        if (request != revision) return
        if (chosen != null && (chosen !in loaded.versions || chosen != loaded.activeVersion)) chosenVersion = null
        if (panel === openPanel) panel = loaded.panels.singleOrNull { it == openPanel }
        detail = loaded
    }
}

private data class CatalogLookup(
    val page: CatalogListState,
    val source: CatalogSelection,
    val previous: CatalogSelection?,
)

internal class CatalogNavigation(
    val reader: CatalogReader,
    val sections: List<CatalogSection>,
    val reviewer: ReviewedCatalogAction.Reviewer,
) {
    private val lists = sections.associateWith { CatalogListState(it) }
    var current by mutableStateOf(lists.getValue(sections.first()))
        private set
    var selected by mutableStateOf<CatalogSelection?>(null)
        private set
    var previous by mutableStateOf<CatalogSelection?>(null)
        private set
    private var lookup by mutableStateOf<CatalogLookup?>(null)
    val lookupTitle: String? get() = lookup?.source?.entry?.card?.name
    var review by mutableStateOf<CatalogReview?>(null)
        private set
    var sending by mutableStateOf(false)
        private set
    var foreground by mutableStateOf(false)
        private set
    var outcome by mutableStateOf<CatalogOutcome?>(null)
        private set
    var receipt by mutableStateOf<String?>(null)
        private set

    fun resume() {
        reviewer.foreground(true)
        foreground = true
    }

    fun pause() {
        reviewer.foreground(false)
        foreground = false
        review = null
    }

    fun section(next: CatalogSection) {
        if (sending || review != null) return
        lookup = null
        current = lists.getValue(next)
        selected = null
        previous = null
    }

    fun open(entry: CatalogEntry) {
        if (sending || review != null || current.edited) return
        val matched = current.data?.rows?.singleOrNull { it == entry } ?: return
        previous = null
        selected = CatalogSelection(matched)
    }

    fun showInstalled(section: CatalogSection, entry: CatalogEntry) {
        if (sending || review != null || section !in sections || selected?.detail?.installed !== entry) return
        previous = selected
        selected = CatalogSelection(entry)
    }

    fun findPlugin(plugin: GatewayPlugin) {
        val source = selected ?: return
        if (sending || review != null || lookup != null || source.detail?.entry !== plugin ||
            CatalogSection.Catalog !in sections) return
        // A drilldown has its own search. Back restores the gateway detail and its list position.
        lookup = CatalogLookup(current, source, previous)
        selected = null
        previous = null
        current = CatalogListState(CatalogSection.Catalog)
        current.search(plugin.card.id.takeIf(::validCatalogSearch).orEmpty())
        current.runQuery(CatalogQuery())
    }

    fun returnFromLookup() {
        val source = lookup ?: return
        if (sending || review != null) return
        lookup = null
        current = source.page
        selected = source.source
        previous = source.previous
    }

    fun dismiss() {
        review?.let(reviewer::cancel)
        review = null
    }

    fun back() {
        when {
            sending -> return
            review != null -> dismiss()
            selected?.panel != null -> selected?.panel = null
            selected == null && lookup != null -> returnFromLookup()
            else -> {
                selected = previous
                previous = null
            }
        }
    }

    fun stage(detail: CatalogDetail) {
        if (sending || !foreground || review != null || selected?.detail !== detail) return
        review = reviewer.stage(detail, selected?.chosenVersion)
        if (review == null) {
            selected = null
            previous = null
            outcome = CatalogOutcome.Expired
            receipt = null
            current.scroll = LazyListState()
        }
    }

    suspend fun confirm(request: CatalogReview) {
        if (!foreground || sending || review !== request || selected?.detail !== request.detail) return
        review = null
        sending = true
        outcome = null
        receipt = null
        try {
            val result = reviewer.confirm(request)
            outcome = result
            val card = request.detail.card
            if (result == CatalogOutcome.Verified || result == CatalogOutcome.Restart) {
                val word = when (request.change.enabled) {
                    true -> "Enabled"
                    false -> "Disabled"
                    null -> if (request.change is CatalogChange.InstallPlugin) "Installed and enabled" else "Installed"
                }
                receipt = "$word ${card.name} · ${card.version}"
                lookup?.let { current = it.page }
                lookup = null
                lists.values.forEach { it.invalidate() }
            }
            selected = null
            previous = null
            current.scroll = LazyListState()
        } finally {
            sending = false
        }
    }

    fun dismissOutcome() {
        if (outcome != CatalogOutcome.Unknown) {
            outcome = null
            receipt = null
        }
    }
}
