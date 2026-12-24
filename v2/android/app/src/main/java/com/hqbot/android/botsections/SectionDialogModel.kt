package com.hqbot.android.botsections

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import org.json.JSONObject

internal sealed class SectionPage(val back: SectionPage? = null) {
    data object PickBot : SectionPage()
    data object Sections : SectionPage()
    class Move(val bot: SectionBot, val home: UserSection?, val canRemove: Boolean, back: SectionPage?) : SectionPage(back)
    class Manage(val item: UserSection, back: SectionPage?) : SectionPage(back)
    class Name(val item: UserSection?, val bot: SectionBot?, back: SectionPage?) : SectionPage(back) {
        var draft by mutableStateOf(item?.name.orEmpty())
        val changed get() = draft.trim() != item?.name.orEmpty()
    }
    class Discard(val form: Name) : SectionPage(form)
    class Confirm(val review: SectionReview, back: SectionPage?) : SectionPage(back)
    class Reading(back: SectionPage?) : SectionPage(back)
    class Saving(val review: SectionReview) : SectionPage() {
        var completed by mutableStateOf(0)
        var stop by mutableStateOf(false)
    }
    class Problem(
        val message: String,
        val retry: SectionEdit? = null,
        val undo: SectionEdit.Restore? = null,
        back: SectionPage? = null,
    ) : SectionPage(back)
    class Deleted(val undo: SectionEdit.Restore) : SectionPage()
    class Restored(val skipped: Int) : SectionPage()
}

/** One editor instance, including its draft, review and Undo, lives only in the dialog. */
internal class SectionDialogModel(
    private val scope: CoroutineScope,
    initial: SectionBook,
    private val bots: () -> List<SectionBot>,
    private val gateway: SectionGateway,
    private val save: (JSONObject) -> Unit,
    private val refresh: () -> Unit,
    private val close: () -> Unit,
) {
    var book by mutableStateOf(initial.layout(bots()).book)
        private set
    var page by mutableStateOf<SectionPage>(SectionPage.Reading(null))
        private set
    private var task: Job? = null

    fun open(mode: String, profile: String, section: String) {
        when (mode) {
            "create" -> {
                val bot = if (profile.isEmpty()) null else bots().singleOrNull { it.key == profile }
                page = if (profile.isNotEmpty() && bot == null) missingBot() else SectionPage.Name(null, bot, null)
            }
            "move" -> if (profile.isEmpty()) page = SectionPage.PickBot else move(profile, null)
            "manage" -> {
                val item = book.records.singleOrNull { it.id == section }
                page = when {
                    section.isEmpty() -> SectionPage.Sections
                    item != null -> SectionPage.Manage(item, null)
                    else -> SectionPage.Problem("This section is no longer available. Reopen it from Bots.")
                }
            }
            else -> page = SectionPage.Problem("Reopen this editor from Bots.")
        }
    }

    private fun missingBot() = SectionPage.Problem("This Bot is no longer available. Reopen it from Bots.")

    fun move(key: String, back: SectionPage?) {
        val selected = bots().singleOrNull { it.key == key && it.key.isNotBlank() }
        if (selected == null) {
            page = missingBot()
            return
        }
        if (gateway.demo || !selected.pinned && selected.sectionId != PINNED_SECTION) {
            val home = book.layout(bots()).home(key)
            val raw = !gateway.demo && selected.hasSection()
            page = SectionPage.Move(selected, home, home != null || raw, back)
            return
        }
        // The public roster can carry the literal Pinned section, with no home.
        // Resolve it before deciding which row is checked and whether to offer Remove.
        runTask(SectionPage.Reading(back), back) {
            val fresh = gateway.profiles(bots()).map { it.bot }
            val bot = fresh.singleOrNull { it.key == key } ?: unavailable()
            val layout = book.layout(fresh)
            book = layout.book
            page = SectionPage.Move(bot, layout.home(key), bot.hasSection(), back)
        }
    }

    fun manage(item: UserSection) { page = SectionPage.Manage(item, page) }

    fun name(item: UserSection? = null, bot: SectionBot? = null) {
        page = SectionPage.Name(item, bot, page)
    }

    fun submit(form: SectionPage.Name) {
        val name = form.draft.trim()
        if (page !== form || !form.changed ||
            nameProblem(name, book.records, form.item?.id.orEmpty()) != null) return
        val edit = if (form.item == null) {
            SectionEdit.FileBot(form.bot?.key.orEmpty(), book.newRecord(name), create = true)
        } else SectionEdit.Rename(form.item, name)
        prepare(edit, form)
    }

    fun reorder(item: UserSection, delta: Int) {
        val next = book.reorder(item.id, delta)
        if (next == book) return
        runTask(SectionPage.Reading(page), page) {
            persist(next)
            close()
        }
    }

    fun back() {
        val here = page
        when {
            here is SectionPage.Saving -> return
            here is SectionPage.Name && here.changed -> page = SectionPage.Discard(here)
            here is SectionPage.Reading -> {
                task?.cancel()
                returnTo(here.back)
            }
            else -> returnTo(here.back)
        }
    }

    fun returnTo(previous: SectionPage?) {
        if (previous == null) close() else page = previous
    }

    fun prepare(edit: SectionEdit, back: SectionPage? = page) {
        if (task?.isActive == true) return
        runTask(SectionPage.Reading(back), back, edit) {
            if (edit is SectionEdit.Restore) {
                // Recover the local section even when Hermes cannot be reached.
                persist(book.restore(edit.deletion.item, edit.deletion.index))
            }
            val review = gateway.review(book, bots(), edit)
            if ((review.writes.isEmpty() && edit !is SectionEdit.Rename) || edit is SectionEdit.Restore) {
                applyReview(review, back)
            } else {
                page = SectionPage.Confirm(review, back)
            }
        }
    }

    fun confirm(screen: SectionPage.Confirm) {
        if (page !== screen || task?.isActive == true) return
        runTask(SectionPage.Saving(screen.review), screen.back, screen.review.edit) {
            applyReview(screen.review, screen.back)
        }
    }

    private suspend fun persist(value: SectionBook) {
        gateway.checkCurrent()
        save(value.json())
        book = value
    }

    private suspend fun applyReview(review: SectionReview, previous: SectionPage? = null) {
        val working = SectionPage.Saving(review)
        page = working
        val outcome = gateway.commit(review, { working.stop }, { working.completed = it })
        val filing = review.edit as? SectionEdit.FileBot
        try {
            persist(outcome.book)
        } finally {
            if (!gateway.demo && (review.writes.isNotEmpty() || !filing?.key.isNullOrEmpty())) {
                gateway.checkCurrent()
                refresh()
            }
        }
        gateway.checkCurrent()
        when {
            outcome.stopped && outcome.undo != null && outcome.failure == null -> {
                val undo = outcome.undo
                try {
                    val reverse = gateway.review(book, bots(), undo)
                    applyReview(reverse)
                } catch (problem: SectionProblem) {
                    page = SectionPage.Problem(problem.explanation, retry = undo)
                }
            }
            outcome.failure != null -> {
                val details = buildList {
                    if (review.edit is SectionEdit.FileBot && review.edit.create) {
                        add("The new section was created. Retry the move to finish filing the Bot.")
                    }
                    if (review.writes.size > 1) {
                        add("Hermes confirmed " + outcome.saved + " of " + review.writes.size + " changes.")
                    }
                    add(outcome.failure)
                }
                val back = previous.takeIf {
                    outcome.saved == 0 && filing?.create != true && review.edit !is SectionEdit.Restore
                }
                page = SectionPage.Problem(details.joinToString("\n\n"), outcome.retry, outcome.undo, back)
            }
            outcome.stopped -> close()
            outcome.undo != null -> page = SectionPage.Deleted(outcome.undo)
            outcome.skipped > 0 -> page = SectionPage.Restored(outcome.skipped)
            else -> close()
        }
    }

    private fun runTask(
        busy: SectionPage,
        back: SectionPage?,
        retry: SectionEdit? = null,
        work: suspend () -> Unit,
    ) {
        if (task?.isActive == true) return
        page = busy
        task = scope.launch {
            try {
                gateway.checkCurrent()
                work()
            } catch (_: CancellationException) {
                currentCoroutineContext().ensureActive()
                page = SectionPage.Problem("The change was interrupted. Refresh the Bots list and try again.")
            } catch (failure: SectionProblem) {
                page = SectionPage.Problem(failure.explanation, retry, back = back)
            } catch (_: Exception) {
                page = SectionPage.Problem("Couldn’t update sections. Refresh the Bots list and try again.", back = back)
            }
        }
    }
}
