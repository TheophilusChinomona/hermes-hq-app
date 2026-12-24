package com.hqbot.android.profilebackup

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

internal data class Notice(val text: String, val error: Boolean = false)

internal sealed interface BackupScreen {
    class Home(val status: Notice? = null, val verify: List<Change> = emptyList()) : BackupScreen
    data object Examples : BackupScreen
    data class Select(val review: Review, val fields: Set<Setting> = emptySet()) : BackupScreen
    data class Confirm(
        val review: Review,
        val fields: Set<Setting>,
        val consent: Consent = Consent(),
        val outcome: Outcome = Outcome.Normal,
    ) : BackupScreen {
        val rows get() = review.rows.filter { it.setting in fields }
        val exporting get() = review.operation == Operation.Export
        val resetting get() = review.operation == Operation.Reset
        val needsAccess get() = !exporting && rows.any { it.setting.sensitive }
        val needsApprovalWarning get() = !exporting && rows.any { it.disablesApprovals }
        val needsRemoval get() = !exporting && rows.any { it.removed.isNotEmpty() }
        val ready get() = fields.isNotEmpty() && (!needsAccess || consent.access) &&
            (!needsApprovalWarning || consent.withoutPrompts) &&
            (!needsRemoval || consent.remove) && (!resetting || consent.reset)
    }

    // A picker result must match the one pending operation. No pending action,
    // review, grant, selection or approval goes into saved instance state.
    class Picker(val export: Confirm? = null) : BackupScreen {
        var launched = false
    }
    class Working(
        val label: String,
        val canCancel: Boolean,
        val pickedDestination: Boolean = false,
        val onCancel: Home? = null,
    ) : BackupScreen
}

internal fun settingCount(count: Int) = if (count == 1) "1 setting" else "$count settings"

private fun SaveReport.notice(operation: Operation): Notice {
    val action = if (operation == Operation.Reset) "Reset" else "Imported"
    if (complete) return Notice("$action " + settingCount(confirmed.size) + ". Verified with a fresh read.")
    val text = buildString {
        if (unexpectedChanges) {
            append("The selected settings match, but other values changed during the save.")
        } else {
            append(if (confirmed.isEmpty()) "Couldn’t verify the save." else "Only part of the save was confirmed.")
            if (confirmed.isNotEmpty()) append("\nVerified changes include " + confirmed.joinToString { it.label } + ".")
            append("\nStill unconfirmed — " + unconfirmed.joinToString { it.label } + ".")
        }
        append("\nCheck current values before starting again.")
    }
    return Notice(text, error = true)
}

internal class BackupFlow(
    private val store: ProfileBackupStore,
    private val demo: FictionalBackups?,
    private val scope: CoroutineScope,
) {
    private val state = MutableStateFlow<BackupScreen>(BackupScreen.Home())
    val screen: StateFlow<BackupScreen> get() = state
    private var task: Job? = null
    private var closed = false

    private fun home(notice: Notice? = null, verify: List<Change> = emptyList()) {
        store.cancel()
        state.value = BackupScreen.Home(notice, verify)
    }

    private fun failed(problem: Problem, pickedDestination: Boolean = false, rows: List<Change> = emptyList()) {
        val extra = if (pickedDestination && problem != Problem.DocumentWrite) {
            " The document picker may have created an empty file."
        } else ""
        val verify = if (problem == Problem.Unconfirmed || problem == Problem.Rejected) rows else emptyList()
        home(Notice(problem.message + extra, error = true), verify)
    }

    private fun run(
        label: String,
        failure: Problem,
        pickedDestination: Boolean = false,
        rows: List<Change> = emptyList(),
        onCancel: BackupScreen.Home? = null,
        block: suspend (beginWrite: (String) -> Unit) -> BackupScreen,
    ) {
        var working = BackupScreen.Working(label, canCancel = true, pickedDestination = pickedDestination, onCancel = onCancel)
        state.value = working
        task = scope.launch {
            try {
                val next = block { message ->
                    if (state.value !== working || !isActive) fail(Problem.Stale)
                    working = BackupScreen.Working(message, canCancel = false)
                    state.value = working
                }
                if (state.value === working) state.value = next
            } catch (e: CancellationException) {
                if (!isActive) throw e
                if (state.value === working) failed(failure, pickedDestination, rows)
            } catch (e: BackupFailure) {
                if (state.value === working) failed(e.problem, pickedDestination, rows)
            } catch (_: Exception) {
                if (state.value === working) failed(failure, pickedDestination, rows)
            }
        }
    }

    fun start(operation: Operation) {
        if (closed || state.value !is BackupScreen.Home) return
        try {
            store.checkOwner(operation != Operation.Export)
            when {
                operation != Operation.Import -> prepare(operation)
                demo != null -> state.value = BackupScreen.Examples
                else -> state.value = BackupScreen.Picker()
            }
        } catch (e: BackupFailure) {
            failed(e.problem)
        } catch (_: Exception) {
            failed(Problem.WrongBot)
        }
    }

    fun launchPicker(request: BackupScreen.Picker, launch: () -> Unit) {
        if (state.value !== request || demo != null || request.launched) return
        try {
            store.checkOwner(writing = request.export == null)
            request.launched = true
            launch()
        } catch (e: BackupFailure) {
            failed(e.problem)
        } catch (_: Exception) {
            failed(if (request.export == null) Problem.DocumentRead else Problem.DocumentCreate)
        }
    }

    fun chooseExample(example: Example) {
        if (state.value != BackupScreen.Examples || demo == null) return
        prepare(Operation.Import) { demo.open(example) }
    }

    fun pickedFile(request: BackupScreen.Picker, reader: (suspend () -> ByteArray)?) {
        if (state.value !== request || !request.launched || request.export != null || demo != null) return
        if (reader == null) home(Notice("Import canceled.")) else prepare(Operation.Import, reader)
    }

    private fun prepare(operation: Operation, reader: (suspend () -> ByteArray)? = null) {
        val label = when (operation) {
            Operation.Export -> "Checking current settings…"
            Operation.Import -> "Checking the file and current settings…"
            Operation.Reset -> "Comparing current settings with Hermes defaults…"
        }
        run(label, if (reader == null) Problem.GatewayRead else Problem.DocumentRead) {
            store.checkOwner(operation != Operation.Export)
            val bytes = reader?.invoke()
            val review = store.prepare(operation, bytes)
            if (review.rows.isEmpty()) {
                val text = when {
                    operation == Operation.Export -> "This Bot has no supported settings to export."
                    review.skipped > 0 -> "Nothing to change. Protected or unsupported settings were kept."
                    operation == Operation.Reset -> "The supported settings already match Hermes defaults."
                    else -> "This file already matches the Bot’s settings."
                }
                BackupScreen.Home(Notice(text))
            } else if (operation == Operation.Export) BackupScreen.Select(review)
            else BackupScreen.Confirm(review, review.fields)
        }
    }

    fun select(fields: Set<Setting>) {
        when (val current = state.value) {
            is BackupScreen.Select -> state.value = current.copy(fields = fields.intersect(current.review.fields))
            is BackupScreen.Confirm -> if (!current.exporting) {
                state.value = current.copy(fields = fields.intersect(current.review.fields), consent = Consent())
            }
            else -> Unit
        }
    }

    fun reviewExport() {
        val selection = state.value as? BackupScreen.Select ?: return
        if (selection.fields.isNotEmpty()) state.value = BackupScreen.Confirm(selection.review, selection.fields)
    }

    fun editSelection() {
        val review = state.value as? BackupScreen.Confirm ?: return
        if (review.exporting) state.value = BackupScreen.Select(review.review, review.fields)
    }

    fun approve(consent: Consent, expected: BackupScreen.Confirm? = null) {
        val current = state.value as? BackupScreen.Confirm ?: return
        if (expected != null && current !== expected) return
        state.value = current.copy(consent = consent)
    }

    fun simulate(outcome: Outcome) {
        val current = state.value as? BackupScreen.Confirm ?: return
        if (demo != null && !current.exporting) state.value = current.copy(outcome = outcome, consent = Consent())
    }

    fun commit(expected: BackupScreen.Confirm? = null) {
        val current = state.value as? BackupScreen.Confirm ?: return
        if (!current.ready || expected != null && current !== expected) return
        try {
            store.checkOwner(!current.exporting)
            when {
                !current.exporting -> apply(current)
                demo != null -> write(current, demo::saveCopy)
                else -> run("Checking the export before choosing a file…", Problem.GatewayRead) {
                    store.checkDestination(current.review, current.fields)
                    BackupScreen.Picker(current)
                }
            }
        } catch (e: BackupFailure) {
            failed(e.problem)
        } catch (_: Exception) {
            failed(Problem.DocumentCreate)
        }
    }

    fun pickedDestination(request: BackupScreen.Picker, writer: DocumentWriter?) {
        if (state.value !== request || !request.launched || demo != null) return
        val pending = request.export ?: return
        if (writer == null) home(Notice("Export canceled.")) else write(pending, writer)
    }

    private fun write(current: BackupScreen.Confirm, writer: DocumentWriter) {
        run("Checking the selected values…", Problem.DocumentWrite, pickedDestination = demo == null) { beginWrite ->
            store.export(current.review, current.fields) { bytes, check ->
                beginWrite("Saving and verifying the copy…")
                check()
                writer(bytes, check)
            }
            val where = if (demo == null) "to a JSON file" else "in demo memory"
            BackupScreen.Home(Notice("Exported " + settingCount(current.fields.size) + " $where."))
        }
    }

    private fun apply(current: BackupScreen.Confirm) {
        run("Checking for newer settings…", Problem.Unconfirmed, rows = current.rows) { beginWrite ->
            demo?.next = current.outcome
            try {
                val report = store.apply(current.review, current.fields, current.consent) {
                    beginWrite("Saving and verifying changes…")
                }
                val verify = if (report.unconfirmed.isEmpty()) emptyList() else current.rows
                BackupScreen.Home(report.notice(current.review.operation), verify)
            } finally {
                demo?.next = Outcome.Normal
            }
        }
    }

    fun verify() {
        val previous = state.value as? BackupScreen.Home ?: return
        if (previous.verify.isEmpty()) return
        run("Checking the result without saving…", Problem.GatewayRead, onCancel = previous) {
            val latest = try {
                store.currentValues()
            } catch (failure: BackupFailure) {
                if (failure.problem != Problem.GatewayRead) throw failure
                return@run BackupScreen.Home(Notice("Couldn’t check the current values. No changes were resent.", true), previous.verify)
            }
            val matches = previous.verify.count { latest[it.setting] == it.after }
            val lines = previous.verify.joinToString("\n") { change ->
                val actual = latest[change.setting]
                val setting = change.setting
                val now = actual?.let { setting.describe(it) } ?: "Unavailable"
                val expected = setting.describe(change.after)
                if (actual == change.after) setting.label + " · " + now + " (matches)"
                else setting.label + " · Now " + now + " · Requested " + expected
            }
            val summary = "$matches of " + previous.verify.size + " requested values match. Nothing was resent."
            BackupScreen.Home(Notice(summary + "\n" + lines, matches != previous.verify.size))
        }
    }

    fun cancel() {
        val current = state.value
        if (current is BackupScreen.Working && !current.canCancel) return
        val note = if (current is BackupScreen.Working && current.pickedDestination)
            "Export canceled. The document picker may have created an empty file."
        else "Canceled. No changes were sent."
        val previous = (current as? BackupScreen.Working)?.onCancel
        if (previous != null) home(previous.status, previous.verify) else home(Notice(note))
        task?.cancel()
    }

    fun back() {
        if ((state.value as? BackupScreen.Confirm)?.exporting == true) editSelection() else cancel()
    }

    fun pause() {
        when (val current = state.value) {
            is BackupScreen.Confirm -> approve(Consent())
            is BackupScreen.Working -> if (current.canCancel) cancel()
            else -> Unit // Android pauses the activity to present the requested picker.
        }
    }

    fun dispose() {
        closed = true
        store.cancel()
        state.value = BackupScreen.Home()
        task?.cancel()
    }
}
