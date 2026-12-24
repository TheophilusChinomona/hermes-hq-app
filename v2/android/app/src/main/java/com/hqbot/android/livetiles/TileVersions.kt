package com.hqbot.android.livetiles

import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** UI values carry no gateway or write capability. */
internal class TileVersionList internal constructor(state: VersionState) {
    val current = state.history.current
    val rows = state.history.rows.sortedByDescending { it.number }
    val changed = state.changed
    val path = state.live.path
    val folder = path.substringBeforeLast('.') + ".versions"
    val revision = state.revision
    val writable = state.writable
    val needsFolder = !state.hasFolder && !state.live.host
    val liveSummary = staticVersionPreview(state.live.text).summary
}

internal class TileVersionPreview internal constructor(
    val row: SavedDesign,
    val page: StaticTilePreview,
    val sha256: String,
    val identical: Boolean
)

internal class VersionReview internal constructor(
    val list: TileVersionList,
    val target: TileVersionPreview?
) {
    val verb = when {
        target == null -> "Save version"
        target.row.number < list.current || list.changed -> "Roll back"
        else -> "Restore version"
    }
    val retired: Int? = if (list.changed && list.rows.size == 60)
        list.rows.asReversed().drop(1).first { it.number != target?.row?.number }.number else null
}

internal class VersionApproval(
    val expected: VersionState,
    val number: Int?,
    val selected: CheckedFile?
)

/**
 * No writes on open, refresh, select or dismiss. Reviews are bound by identity
 * to this session, this load, and the bytes selected in this preview.
 */
internal class TileVersions(private val session: LiveTileSession) {
    private class Loaded(val state: VersionState, val list: TileVersionList)
    private class Selection(val file: CheckedFile, val preview: TileVersionPreview)
    private val pending = AtomicReference<VersionReview?>()
    @Volatile private var loaded: Loaded? = null
    @Volatile private var selection: Selection? = null

    private fun show(state: VersionState): TileVersionList {
        val list = TileVersionList(state)
        session.access()
        loaded = Loaded(state, list)
        return list
    }

    fun clearSelection() {
        pending.set(null)
        selection = null
    }

    internal fun discard() {
        clearSelection()
        loaded = null
    }

    fun cancel(review: VersionReview) { pending.compareAndSet(review, null) }
    internal fun dismissReview() { pending.set(null) }

    suspend fun load(): TileVersionList = session.exclusive {
        discard()
        withContext(Dispatchers.IO) {
            val state = session.files().load()
            session.checkActive()
            show(state)
        }
    }

    suspend fun preview(list: TileVersionList, number: Int): TileVersionPreview = session.exclusive {
        clearSelection()
        val original = loaded?.takeIf { it.list === list } ?: throw TileProblem(STALE)
        val row = list.rows.singleOrNull { it.number == number } ?: throw TileProblem(STALE)
        withContext(Dispatchers.IO) {
            val file = session.files().preview(original.state, number)
            val page = TileVersionPreview(row, staticVersionPreview(file.text), file.sha256, file.text == original.state.live.text)
            session.checkActive()
            selection = Selection(file, page)
            page
        }
    }

    fun review(list: TileVersionList, target: TileVersionPreview? = null): VersionReview {
        verify(loaded?.list === list, STALE)
        verify(list.writable && !session.access().readOnly, READ_ONLY)
        verify(!list.needsFolder, "This gateway needs an existing versions folder beside the tile.")
        if (target == null) verify(list.changed && selection == null, STALE)
        else verify(selection?.preview === target && !target.identical, STALE)
        val ticket = VersionReview(list, target)
        verify(pending.compareAndSet(null, ticket), BUSY)
        return ticket
    }

    /** Consume before any suspension. A failed, cancelled or ambiguous write requires a fresh load. */
    internal fun claim(ticket: VersionReview): VersionApproval {
        verify(pending.compareAndSet(ticket, null), STALE)
        val current = loaded ?: throw TileProblem(STALE)
        val selected = selection
        loaded = null
        selection = null
        verify(current.list === ticket.list && selected?.preview === ticket.target, STALE)
        verify(!session.access().readOnly, READ_ONLY)
        return VersionApproval(current.state, selected?.preview?.row?.number, selected?.file)
    }

    suspend fun confirm(ticket: VersionReview): TileVersionList {
        try {
            return session.exclusive {
                withContext(Dispatchers.IO) {
                    val result = session.files().commit(ticket)
                    session.checkActive()
                    show(result)
                }
            }
        } finally {
            cancel(ticket)
        }
    }
}
