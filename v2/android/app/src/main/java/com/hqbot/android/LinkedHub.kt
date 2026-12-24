package com.hqbot.android

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewModelScope
import com.hqbot.android.linked.LinkedChoices
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONObject

/** At most one linked workspace may borrow a source at a time. A standby socket must
 * be retired before opening the source, including a manual roster refresh. */
internal class LinkedHub(
    private val parent: HqModel, private val store: LocalStore,
    private val create: (LinkedWorkspace) -> HqModel,
    private val updatePool: () -> Unit
) {
    private val cache = mutableStateMapOf<String, GatewaySection>()
    private var holder: ViewModelStore? = null
    private var refreshing: Job? = null
    private var lifetime = 0L
    private var rosterRevision = 0L
    private var saving = false
    var loaded by mutableStateOf(false)
        private set
    var child by mutableStateOf<HqModel?>(null)
        private set
    var source by mutableStateOf<Account?>(null)
        private set
    var document by mutableStateOf(JSONObject())
        private set
    val available get() = parent.origin == null && parent.account?.engine in setOf(Engine.HERMES, Engine.OPENCLAW) &&
        parent.accounts.any { it != parent.account && it.engine != Engine.DEMO }
    private val candidates get() = if (available) parent.accounts.filter {
        it.key != parent.account?.key && it.engine != Engine.DEMO
    }.distinctBy { it.key } else emptyList()
    val sections get() = candidates.map { account ->
        parent.pool.sections[account.key]?.takeIf { it.account == account }
            ?: cache[account.key]?.takeIf { it.account == account }
            ?: GatewaySection(account, Standby.PAUSED)
    }

    fun reset() {
        lifetime++
        loaded = false
        saving = false
        refreshing?.cancel()
        refreshing = null
        source = null
        child = null
        holder?.clear()
        holder = null
        cache.clear()
        document = JSONObject()
    }

    /** No background login is needed to show saved choices or to search the roster. */
    fun read(chooser: Boolean = false) {
        val owner = parent.account ?: return
        if (parent.origin != null || owner.engine == Engine.DEMO) return
        val generation = lifetime
        val revision = ++rosterRevision
        val sources = candidates
        val first = !loaded
        val previous = document
        if (sources.isEmpty() && first) return
        parent.viewModelScope.launch {
            try {
                val (saved, known) = withContext(storeDispatcher) {
                    val doc = if (first) store.read(owner.key + "/links") ?: JSONObject() else null
                    val links = LinkedChoices.read(doc ?: previous)
                    val requested = if (chooser) sources else links.selectedSources(owner, sources)
                    doc to requested.map { account ->
                        runCatching { store.linkedRoster(account).copy(state = Standby.PAUSED) }
                            .getOrElse { GatewaySection(account, Standby.CACHED) }
                    }
                }
                if (generation != lifetime || revision != rosterRevision || owner != parent.account) return@launch
                if (saved != null) document = if (LinkedChoices.read(saved).isFor(owner)) saved else JSONObject()
                loaded = true
                for (row in known) if (row.account in candidates && cache[row.account.key]?.state != Standby.READY)
                    cache[row.account.key] = row
                cache.keys.toList().filter { key -> candidates.none { it.key == key } }.forEach(cache::remove)
            } catch (_: Exception) {
                if (generation == lifetime && revision == rosterRevision)
                    parent.notice = "Linked Bots couldn’t be loaded. Reopen Bots to try again."
            }
        }
    }

    fun change(owner: Account, expected: JSONObject, next: JSONObject) {
        if (!loaded || parent.account != owner || document !== expected || parent.switching || saving || child != null) {
            parent.notice = "The list changed. Check your linked Bots and try again."
            return
        }
        val generation = lifetime
        saving = true
        document = next
        parent.viewModelScope.launch {
            try {
                withContext(storeDispatcher) { store.write(owner.key + "/links", next) }
            } catch (_: Exception) {
                if (generation == lifetime && document === next) {
                    document = expected
                    parent.notice = "Couldn’t save your linked Bots. Try again."
                }
            } finally {
                if (generation == lifetime) saving = false
            }
        }
    }

    fun renamed() {
        for (account in candidates) {
            val old = cache[account.key] ?: continue
            if (old.account.copy(name = account.name) == account) cache[account.key] = old.copy(account = account)
        }
        read()
    }

    private fun begin(link: LinkedWorkspace): HqModel? {
        if (holder != null || parent.origin != null || !link.matches(parent.account, parent.accounts) ||
            parent.switching || !parent.inForeground || !parent.canVisitLinked()) return null
        source = link.source
        parent.pool.drop(link.source.key)
        val models = ViewModelStore()
        holder = models
        val model = ViewModelProvider(models, object : ViewModelProvider.Factory {
            override fun <T : ViewModel> create(modelClass: Class<T>): T = modelClass.cast(create(link))!!
        })[HqModel::class.java]
        model.dismissLinked = { full -> close(model, full) }
        return model
    }

    fun open(link: LinkedWorkspace) {
        if (link.refreshOnly || !available || !loaded || !link.matches(parent.account, parent.accounts) ||
            (parent.together && link.source.engine == Engine.HERMES) ||
            !LinkedChoices.read(document).includes(link.destination, link.source, link.profile) ||
            sections.singleOrNull { it.account == link.source }?.rows?.singleOrNull {
                it.bot.key == link.profile && !it.bot.hidden
            } == null) {
            parent.notice = "This linked Bot is unavailable. Refresh the source gateway."
            return
        }
        val model = begin(link)
        if (model == null) {
            parent.notice = "Finish the current request before opening a linked chat."
            return
        }
        child = model
    }

    fun refresh(source: Account) {
        val owner = parent.account ?: return
        if (source !in candidates || refreshing?.isActive == true || child != null) return
        val link = LinkedWorkspace(owner, source, "")
        val model = begin(link) ?: return
        val lease = holder
        cache[source.key] = (cache[source.key] ?: GatewaySection(source)).copy(state = Standby.CONNECTING)
        refreshing = parent.viewModelScope.launch {
            try {
                withTimeout(20_000) {
                    snapshotFlow { model.link }.first { it == LinkState.ONLINE || it == LinkState.OFFLINE || it == LinkState.SIGN_IN }
                }
            } catch (_: CancellationException) {
                // The lease check in finally also covers timeout and account changes.
            } finally {
                if (lease === holder) {
                    if (!model.online) parent.notice = "Couldn’t refresh the Bots on this gateway. Check its connection."
                    retire(model)
                }
            }
        }
    }

    private fun retire(model: HqModel) {
        val link = model.origin ?: return
        if (link.matches(parent.account, parent.accounts)) {
            val status = if (model.online) Standby.READY else Standby.CACHED
            cache[link.source.key] = if (model.bots.isNotEmpty())
                gatewaySection(link.source, status, model.bots, model.threads, model.prefs)
            else cache[link.source.key]?.copy(state = status) ?: GatewaySection(link.source, status)
        }
        model.dismissLinked = null
        child = null
        source = null
        holder?.clear()
        holder = null
        updatePool()
    }

    private fun close(model: HqModel, full: Boolean) {
        if (model !== child) return
        val link = model.origin ?: return
        if (full && (!link.matches(parent.account, parent.accounts) ||
                !parent.canVisitLinked() || link.bot(model.bots, model.prefs) == null)) {
            model.notice = "The gateway changed. Return to Bots to try again."
            return
        }
        retire(model)
        if (full) parent.switch(link.source, GatewayFocus(link.source.key, link.profile, info = true))
        else if (parent.focused) parent.selected?.let { parent.noteViewed(it) }
    }

    fun foreground(active: Boolean) {
        if (!active) refreshing?.cancel()
        child?.foreground(active)
    }
}
