package com.hqbot.android.clawinfo

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext

/** Kept in composition only. Saved instance state must never contain gateway information or queries. */
internal class InfoFrame(val title: String, initial: InfoRequest) {
    val tab = (initial as? InfoRequest.Root)?.tab
    var request by mutableStateOf(initial)
        private set
    var options by mutableStateOf((initial as? InfoRequest.Root)?.options ?: InfoOptions())
        private set
    var page by mutableStateOf((initial as? InfoRequest.Local)?.page)
        private set
    var generation by mutableIntStateOf(0)
        private set
    var failure by mutableStateOf<InfoProblem?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var inputIssue by mutableStateOf<InfoProblem?>(null)
        private set
    var category by mutableStateOf<String?>(null)
    var sort by mutableStateOf<InfoSort?>(null)
    var filtering by mutableStateOf(false)
    var filter by mutableStateOf("")
    var focusRequest by mutableIntStateOf(0)
    var chartIndex by mutableIntStateOf(-1)
    private var scrollState: LazyListState? = null
    val scroll: LazyListState get() = scrollState ?: LazyListState().also { scrollState = it }
    val searchable: Boolean get() = tab?.remoteSearch == true || page?.filterLabel != null
    val refreshable: Boolean get() = request !is InfoRequest.Local &&
        (tab?.remoteSearch != true || (request as? InfoRequest.Root)?.options?.search?.isNotBlank() == true) &&
        (tab != InfoTab.Logs || options.summarizeLogs)

    fun closeFilter() {
        filtering = false
        filter = ""
    }

    fun focusSearch() {
        if (!searchable) return
        if (tab?.remoteSearch != true) filtering = true
        focusRequest++
    }

    private fun replace(next: InfoRequest, reset: Boolean) {
        generation++
        request = next
        page = (next as? InfoRequest.Local)?.page
        failure = null
        inputIssue = null
        loading = false
        chartIndex = -1
        if (reset) {
            category = null
            sort = null
            scrollState = null
        }
    }

    fun refresh() {
        if (!loading && refreshable) replace(request, false)
    }

    /** A new query invalidates old results immediately. Typing never triggers a network request. */
    fun editSearch(value: InfoOptions) {
        val destination = tab?.takeIf { it.remoteSearch } ?: return
        if (value.search.length > 500 || '\n' in value.search || '\r' in value.search) {
            inputIssue = InfoProblem.Search
            return
        }
        options = value
        if (loading || failure != null || (request as? InfoRequest.Root)?.options?.search?.isNotEmpty() == true) {
            replace(InfoRequest.Root(destination, options.copy(search = "")), true)
        }
        inputIssue = null
    }

    fun submitSearch(v2: Boolean): Boolean {
        val destination = tab?.takeIf { it.remoteSearch } ?: return false
        if (loading) return false
        try {
            val query = validatedQuery(options.search)
            if (destination == InfoTab.Memories) minimumScore(options.minimum)
            options = options.copy(search = query, versionTwo = v2 || options.versionTwo)
            replace(InfoRequest.Root(destination, options), true)
        } catch (error: InfoFailure) {
            inputIssue = error.problem
            return false
        }
        return true
    }

    fun update(value: InfoOptions) {
        val destination = tab ?: return
        if (destination.remoteSearch) {
            editSearch(value)
            return
        }
        if (value == options) return
        options = value.copy(cursor = null)
        replace(InfoRequest.Root(destination, options), true)
    }

    suspend fun load(reader: InfoReader) {
        if (page != null || failure != null) return
        val revision = generation
        val target = request
        loading = true
        try {
            val result = withContext(Dispatchers.IO) { reader.load(target) }
            currentCoroutineContext().ensureActive()
            if (revision != generation) return
            reader.verify()
            category = category?.takeIf { it in result.categories }
            sort = sort?.takeIf { it in result.sorts }
            page = result
            if (result.versionTwo && tab == InfoTab.Memories) options = options.copy(versionTwo = true)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            if (revision == generation) failure = infoProblem(error)
        } finally {
            if (revision == generation) loading = false
        }
    }
}

internal class InfoNavigation(val access: InfoAccess) {
    val tabs = access.tabs
    val tabScroll: LazyListState by lazy { LazyListState() }
    private val roots = tabs.associateWith { InfoFrame(it.label, InfoRequest.Root(it)) }
    val trail = mutableStateListOf<InfoFrame>()
    var selected by mutableStateOf(tabs.first())
        private set
    var lastWiki by mutableStateOf(tabs.firstOrNull { it.wiki })
        private set
    var review by mutableStateOf<ExcerptReview?>(null)
        private set

    val root: InfoFrame get() = roots.getValue(selected)
    val visible: InfoFrame get() = trail.lastOrNull() ?: root
    val hasDetails: Boolean get() = trail.isNotEmpty()
    val providerRuntime: Boolean get() = roots[InfoTab.Overview]?.page?.versionTwo == true
    val handlesBack: Boolean get() = review != null || visible.filtering || hasDetails ||
        (visible.tab?.remoteSearch == true && visible.options.search.isNotEmpty())

    fun select(tab: InfoTab) {
        if (tab !in tabs || review != null) return
        trail.clear()
        selected = tab
        if (tab.wiki) lastWiki = tab
    }

    fun open(from: InfoFrame, row: InfoRow) {
        val next = row.target ?: return
        if (review != null || (from !== root && from !== visible)) return
        if (from.page?.groups?.any { group -> group.rows.any { it === row } } != true) return
        if (from === root) trail.clear()
        if (trail.size >= 24) {
            // Bound long cursor chains while keeping the list and the most recent pages.
            trail.removeAt(1)
        }
        trail.add(InfoFrame(row.title, next))
    }

    fun review(from: InfoFrame) {
        val candidate = from.page?.excerpt ?: return
        if (from === visible && review == null && candidate.owner == access) review = ExcerptReview(candidate)
    }

    fun cancelReview() {
        review?.cancel()
        review = null
    }

    fun insert(current: InfoAccess, stillAllowed: () -> Boolean, onDraft: (String) -> Unit): Boolean {
        val shown = review ?: return false
        review = null
        if (shown.excerpt !== visible.page?.excerpt) {
            shown.cancel()
            return false
        }
        return shown.confirm(current, stillAllowed, onDraft)
    }

    fun back(): Boolean {
        when {
            review != null -> cancelReview()
            visible.filtering -> visible.closeFilter()
            hasDetails -> trail.removeAt(trail.lastIndex)
            visible.tab?.remoteSearch == true && visible.options.search.isNotEmpty() ->
                visible.editSearch(visible.options.copy(search = ""))
            else -> return false
        }
        return true
    }
}
