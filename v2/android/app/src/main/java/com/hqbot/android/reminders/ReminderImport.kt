package com.hqbot.android.reminders

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import com.hqbot.android.work.LocalWork
import com.hqbot.android.work.PlanRepository
import com.hqbot.android.work.PlanSnapshot
import java.time.ZoneId
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Provide a remembered, account-bound journal. Real imports fail closed without durable storage. */
internal val LocalReminderJournal = staticCompositionLocalOf<ReminderJournal?> { null }

/** Provide Planner.defaultForm().section. Empty is Inbox for views without a specific list. */
internal val LocalReminderSectionId = staticCompositionLocalOf { "" }

internal val LocalReminderVisit = staticCompositionLocalOf<() -> Boolean> { { false } }

private val calendarTypes = arrayOf("text/calendar", "application/ics", "application/icalendar", "text/ics", "text/x-vcalendar")

private fun readDocument(resolver: ContentResolver, uri: Uri): ReminderCalendar {
    if (uri.scheme != ContentResolver.SCHEME_CONTENT || uri.authority.isNullOrBlank()) {
        throw ReminderFileException("Choose an .ics file from the Android document picker.")
    }
    val name = OpenableColumns.DISPLAY_NAME
    val calendar = resolver.query(uri, arrayOf(name), null, null, null)?.use { cursor ->
        val column = cursor.getColumnIndex(name)
        column >= 0 && cursor.moveToFirst() && cursor.getString(column)?.endsWith(".ics", ignoreCase = true) == true
    }
    if (calendar != true) throw ReminderFileException("Choose a file with the .ics extension.")
    return resolver.openInputStream(uri)?.use { parseReminderCalendar(it, ZoneId.systemDefault()) }
        ?: throw ReminderFileException("The selected file couldn’t be opened. Choose another .ics file.")
}

// Same lifetime and scope as WorkDemo's fictional studio. Never touches the encrypted host record.
private val demoRecords = ConcurrentHashMap<String, String>()

private sealed interface Step {
    data object Start : Step
    data object Picker : Step
    data object Reading : Step
    class Select(val preview: ReminderPreview) : Step {
        var selected by mutableStateOf(emptySet<Int>())
    }
    class Review(val from: Select, val review: ReminderReview) : Step
    class Sending(val review: ReminderReview) : Step {
        var finished by mutableIntStateOf(0)
        var stop by mutableStateOf(false)
    }
    class Result(val calendar: ReminderCalendar, val report: ImportReport) : Step
}

/**
 * Render as a Tasks detail. current must cover the originating account/profile and selected list,
 * including on IO. onImported refreshes Tasks in place, onClose pops the detail. Selection and review
 * deliberately live only in this composition. A restored picker result cannot authorize an import.
 */
@Composable
internal fun ReminderImport(
    repository: PlanRepository,
    plan: PlanSnapshot,
    demo: Boolean,
    current: () -> Boolean,
    onImported: () -> Unit,
    onClose: () -> Unit
) {
    val section = LocalReminderSectionId.current
    val journal: ReminderJournal?
    val target: PlanRepository
    if (demo) {
        // Bind explicitly to the work page's isolated WorkDemo client, even if a wrong repository is passed.
        val client = LocalWork.current.client
        if (!client.demo) {
            ReminderUnavailable("Open the demo workspace to try the sample list.", onClose)
            return
        }
        target = remember(client) { PlanRepository(client) }
        journal = remember(client) {
            ReminderJournal({ demoRecords[client.account] }, { demoRecords[client.account] = it })
        }
    } else {
        journal = LocalReminderJournal.current
        target = repository
    }
    val destination = plan.reminderList(section)
    if (journal == null || destination == null || !current()) {
        val reason = when {
            !plan.canWrite -> "Tasks is off or read-only. Import needs permission to add your tasks."
            destination == null || !current() -> "The account or list changed. Reopen Tasks."
            else -> "Local import history is unavailable. Import is paused to prevent duplicates."
        }
        ReminderUnavailable(reason, onClose)
        return
    }
    key(target, demo, journal, destination) {
        ImportDetail(target, plan, destination, journal, demo, current, onImported, onClose)
    }
}

@Composable
private fun ImportDetail(
    repository: PlanRepository,
    plan: PlanSnapshot,
    destination: ReminderList,
    journal: ReminderJournal,
    demo: Boolean,
    current: () -> Boolean,
    onImported: () -> Unit,
    onClose: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val active by rememberUpdatedState(current)
    val refresh by rememberUpdatedState(onImported)
    val latest by rememberUpdatedState(plan)
    var step by remember { mutableStateOf<Step>(Step.Start) }
    var error by remember { mutableStateOf<String?>(null) }

    fun valid() = active() && latest.reminderList(destination.section) == destination
    fun start(message: String? = null) {
        step = Step.Start
        error = message
    }
    fun preview(read: () -> ReminderCalendar) {
        if (!valid()) return start("The account or list changed. Reopen Tasks.")
        step = Step.Reading
        error = null
        scope.launch {
            val calendar = try {
                withContext(Dispatchers.IO) {
                    ensureActive()
                    check(valid())
                    read()
                }
            } catch (e: ReminderFileException) {
                return@launch start(e.hint)
            } catch (_: Exception) {
                ensureActive()
                return@launch start("Couldn’t read this file. Choose an accessible .ics file saved as UTF-8.")
            }
            if (!valid()) return@launch start("The account or list changed. Reopen Tasks.")
            val preview = try {
                withContext(Dispatchers.IO) {
                    val history = ReminderHistory.load(journal)
                    ReminderPreview(calendar, latest.reminderIndex(destination.section), history)
                }
            } catch (_: Exception) {
                ensureActive()
                return@launch start("Couldn’t verify Tasks or the local import history. No tasks were sent.")
            }
            if (valid()) step = Step.Select(preview) else start("The account or list changed. Reopen Tasks.")
        }
    }
    val picker = if (demo) null else {
        val resolver = LocalContext.current.applicationContext.contentResolver
        rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
            if (step == Step.Picker) {
                if (uri == null) start() else preview { readDocument(resolver, uri) }
            }
        }
    }
    fun choose() {
        if (step != Step.Start || !valid()) return
        if (demo) {
            preview(::fictionalReminderCalendar)
        } else {
            step = Step.Picker
            try {
                checkNotNull(picker).launch(calendarTypes)
            } catch (_: Exception) {
                start("The Android document picker couldn’t open. Check that a files app is available.")
            }
        }
    }
    fun submit(review: Step.Review) {
        if (step !== review || !valid()) return
        val sending = Step.Sending(review.review)
        step = sending
        scope.launch {
            val tasks = PlanReminderTasks(repository, destination, ::valid)
            val result = importReviewed(sending.review, journal, tasks, ::valid,
                stopped = { sending.stop }, progress = { sending.finished = it })
            if (valid()) {
                step = Step.Result(review.from.preview.calendar, result)
                if (result.refresh) refresh()
            } else start("The account or list changed. Check Tasks before continuing.")
        }
    }
    fun back() {
        when (val screen = step) {
            is Step.Review -> step = screen.from
            is Step.Sending -> screen.stop = true
            else -> onClose()
        }
    }
    BackHandler { back() }
    key(step) {
        when (val screen = step) {
            Step.Start -> ReminderStart(destination, demo, error, ::choose, ::back)
            Step.Picker, Step.Reading -> ReminderLoading(step == Step.Picker, ::back)
            is Step.Select -> ReminderSelection(screen.preview, screen.selected, demo,
                select = { screen.selected = it },
                review = {
                    if (step === screen && screen.selected.isNotEmpty()) {
                        step = Step.Review(screen, screen.preview.review(screen.selected))
                    }
                }, restart = { start() }, back = ::back)
            is Step.Review -> ReminderConfirmation(screen.review, demo, { submit(screen) }, ::back)
            is Step.Sending -> ReminderProgress(screen.finished, screen.review.items.size, screen.stop, ::back)
            is Step.Result -> ReminderResult(screen.report,
                more = { if (step === screen) preview { screen.calendar } }, close = onClose)
        }
    }
}
