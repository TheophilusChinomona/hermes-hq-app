package com.hqbot.android.botsections

import org.json.JSONObject

internal sealed interface SectionEdit {
    /** An empty key is valid only for creating an empty section. */
    data class FileBot(val key: String, val to: UserSection?, val create: Boolean = false) : SectionEdit
    data class Rename(val item: UserSection, val name: String) : SectionEdit
    data class Delete(
        val item: UserSection,
        val index: Int,
        val moved: Map<String, Long> = emptyMap(),
    ) : SectionEdit
    data class Restore(val deletion: Delete) : SectionEdit
}

internal data class SectionWrite(
    val profile: SectionProfile,
    val from: UserSection?,
    val to: UserSection?,
    val payload: JSONObject?,
)

internal data class SectionReview(
    val book: SectionBook,
    val edit: SectionEdit,
    val writes: List<SectionWrite>,
    val skipped: Int = 0,
)

internal data class SectionOutcome(
    val book: SectionBook,
    val saved: Int,
    val retry: SectionEdit? = null,
    val undo: SectionEdit.Restore? = null,
    val failure: String? = null,
    val stopped: Boolean = false,
    val skipped: Int = 0,
)

private fun SectionBook.requireSection(id: String) =
    records.singleOrNull { it.id == id } ?: unavailable()

private fun SectionBook.checkName(name: String, except: String = "") {
    nameProblem(name, records, except)?.let { throw SectionProblem(it) }
}

/**
 * Capture the exact affected profiles and their metadata revisions before
 * showing confirmation. A second review always reads the gateway again.
 */
internal suspend fun SectionGateway.review(
    book: SectionBook,
    bots: List<SectionBot>,
    edit: SectionEdit,
): SectionReview {
    checkCurrent()
    if (book.demo != demo) unavailable()
    if (edit is SectionEdit.Restore && edit.deletion.moved.isEmpty()) {
        val restored = book.restore(edit.deletion.item, edit.deletion.index)
        return SectionReview(restored, edit, emptyList())
    }
    val supplied = bots.map { it.key }.toSet()
    if (edit is SectionEdit.FileBot) {
        if (edit.key.isEmpty()) {
            val item = edit.to ?: unavailable()
            if (!edit.create || item.id.isBlank() || item.id in book.tombstones ||
                book.records.any { it.id == item.id }) unavailable()
            book.checkName(item.name)
            return SectionReview(book, edit, emptyList())
        }
        if (edit.key !in supplied || edit.key.isBlank()) unavailable()
    }

    val profiles = profiles(bots)
    val roster = profiles.associateBy { it.bot.key }
    val base = if (edit is SectionEdit.Restore) {
        book.restore(edit.deletion.item, edit.deletion.index)
    } else book
    val layout = base.layout(profiles.map { it.bot })
    val live = layout.book
    val writes = mutableListOf<SectionWrite>()
    var skipped = 0

    fun add(key: String, to: UserSection?) {
        val profile = roster[key] ?: unavailable()
        if (key !in supplied) unavailable()
        val from = layout.home(key)
        if (demo && from == to) return
        if (!demo && (to == null && profile.isUnassigned() ||
                to != null && profile.bot.sectionId == to.id && profile.bot.sectionName == to.name)) return
        val payload = if (demo) null else profile.change(to)
        writes.add(SectionWrite(profile, from, to, payload))
    }

    fun members(id: String): List<String> {
        // Never turn a partial roster into an apparently empty section.
        val previous = book.layout(bots).rows.find { it.id == id }?.members.orEmpty()
        if (previous.any { it !in roster }) unavailable()
        return layout.rows.singleOrNull { it.id == id }?.members ?: unavailable()
    }

    val reviewed = when (edit) {
        is SectionEdit.FileBot -> {
            val destination = when {
                edit.create -> {
                    val item = edit.to ?: unavailable()
                    if (item.id.isBlank() || item.id in live.tombstones ||
                        live.records.any { it.id == item.id }) unavailable()
                    live.checkName(item.name)
                    item
                }
                edit.to != null -> live.requireSection(edit.to.id)
                else -> null
            }
            add(edit.key, destination)
            edit.copy(to = destination)
        }
        is SectionEdit.Rename -> {
            val item = live.requireSection(edit.item.id)
            live.checkName(edit.name, item.id)
            val target = item.copy(name = edit.name.trim())
            members(item.id).forEach { add(it, target) }
            edit.copy(item = item, name = target.name)
        }
        is SectionEdit.Delete -> {
            val item = live.requireSection(edit.item.id)
            members(item.id).forEach { add(it, null) }
            edit.copy(item = item, index = live.records.indexOf(item))
        }
        is SectionEdit.Restore -> {
            val deletion = edit.deletion
            val item = live.requireSection(deletion.item.id)
            for ((key, revision) in deletion.moved) {
                val profile = roster[key]
                when {
                    profile == null || key !in supplied -> skipped++
                    layout.home(key)?.id == item.id -> Unit
                    demo && layout.home(key) != null -> skipped++
                    !demo && (!profile.isUnassigned() || profile.revision != revision) -> skipped++
                    else -> add(key, item)
                }
            }
            edit
        }
    }
    return SectionReview(live, reviewed, writes, skipped)
}

/**
 * Writes are sequential. Stop after the first refusal, with no blind retry or
 * compensating write. Undo knows only the exact acknowledgements of this delete.
 */
internal suspend fun SectionGateway.commit(
    review: SectionReview,
    stopDeleting: () -> Boolean = { false },
    progress: (Int) -> Unit = {},
): SectionOutcome {
    checkCurrent()
    val edit = review.edit
    var book = review.book
    if (book.demo != demo) unavailable()
    if (edit is SectionEdit.FileBot && edit.create) {
        book = book.copy(records = book.records + (edit.to ?: unavailable()))
    }
    val saved = linkedMapOf<String, Long>()
    var failure: String? = null
    for (change in review.writes) {
        if (edit is SectionEdit.Delete && stopDeleting()) break
        val key = change.profile.bot.key
        try {
            val revision = write(change)
            saved[key] = revision
            progress(saved.size)
        } catch (error: SectionProblem) {
            checkCurrent()
            failure = "Couldn’t update @$key. " + error.explanation
            break
        }
    }
    checkCurrent()
    val stopped = edit is SectionEdit.Delete && stopDeleting()
    val complete = failure == null && !stopped
    if (demo) {
        val assignments = book.assignments.toMutableMap()
        for (change in review.writes) {
            val key = change.profile.bot.key
            if (key in saved) assignments[key] = change.to?.id.orEmpty()
        }
        book = book.copy(assignments = assignments)
    }
    var retry: SectionEdit? = null
    var undo: SectionEdit.Restore? = null
    when (edit) {
        is SectionEdit.FileBot -> {
            // Keep the new record on a failed filing. A retry is just a move.
            if (!complete) retry = edit.copy(create = false)
        }
        is SectionEdit.Rename -> {
            if (complete || saved.isNotEmpty()) {
                val aliases = book.legacyAliases.filterValues { it != edit.item.id }.toMutableMap()
                if (!complete) {
                    for (write in review.writes) {
                        val bot = write.profile.bot
                        if (bot.key !in saved && bot.sectionId.isBlank() && bot.sectionName.isNotBlank()) {
                            aliases[legacyId(bot.sectionName)] = edit.item.id
                        }
                    }
                }
                book = book.copy(
                    records = book.records.map {
                        if (it.id == edit.item.id) it.copy(name = edit.name) else it
                    },
                    legacyAliases = aliases,
                )
            }
            if (!complete) retry = edit
        }
        is SectionEdit.Delete -> {
            val deletion = edit.copy(moved = edit.moved + saved)
            // The local record stays at its index until all writes settle. A
            // failed or interrupted batch cannot strand the remaining members.
            if (complete) book = book.remove(edit.item) else retry = deletion
            if (complete || deletion.moved.isNotEmpty()) undo = SectionEdit.Restore(deletion)
        }
        is SectionEdit.Restore -> if (!complete) {
            retry = SectionEdit.Restore(edit.deletion.copy(moved = edit.deletion.moved - saved.keys))
        }
    }
    return SectionOutcome(book, saved.size, retry, undo, failure, stopped, review.skipped)
}
