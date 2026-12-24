package com.hqbot.android.cloud

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

internal enum class Activity(val text: String) {
    Restoring("Checking secure storage…"),
    Login("Finish signing in to Nous Portal in your browser."),
    Logout("Removing this device’s Cloud sign-in…"),
    Directory("Checking Hermes Cloud…"),
    Review("Checking the agent and available options…"),
    Submit("Waiting for Nous Portal. Closing this page only stops waiting."),
    Dashboard("Checking the dashboard and signing in with Nous…"),
    Desktop("Checking Hermes Desktop…"),
    Machines("Checking this gateway’s machines…"),
}

/**
 * All mutable navigation and approval state belongs to this one page. The parent can
 * remove it without changing a chat, pin, profile or draft. No restored action queue.
 */
internal class CloudFlow(
    val owner: CloudOwner,
    private val scope: CoroutineScope,
    private val desk: CloudDesk?,
    private val machines: CloudMachineSource?,
    private val launch: (CloudLink) -> Boolean,
    private val open: suspend (CloudGateway) -> Boolean,
    private val close: () -> Unit,
    private val validOwner: () -> Boolean = { true },
) {
    var login by mutableStateOf<Login?>(null)
        private set
    var view by mutableStateOf<CloudView?>(null)
        private set
    var editor by mutableStateOf<Form?>(null)
        private set
    var inputs by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var review by mutableStateOf<Review?>(null)
        private set
    var sample by mutableStateOf<CloudResult.Sample?>(null)
        private set
    var bridge by mutableStateOf<Directory?>(null)
        private set
    var signingOut by mutableStateOf(false)
        private set
    var busy by mutableStateOf<Activity?>(null)
        private set
    var issue by mutableStateOf<Issue?>(null)
        private set
    var message by mutableStateOf<String?>(null)
        private set
    var refreshRequired by mutableStateOf(false)
        private set
    var restored by mutableStateOf(false)
        private set

    private var operation: Job? = null
    private var generation = 0
    val integrated get() = desk != null
    val supportsMachines get() = machines != null && !owner.demo

    private fun clearFeedback() { issue = null; message = null }
    private fun clearEdit() {
        desk?.discard()
        review = null
        editor = null
        inputs = emptyMap()
    }

    private fun clearAccount() {
        clearEdit()
        login = null
        view = null
        sample = null
        bridge = null
        refreshRequired = false
        signingOut = false
    }

    private fun failed(problem: Issue) {
        if (problem == Issue.Access || problem == Issue.Changed) {
            clearEdit()
            view = null
            refreshRequired = true
        }
        if (problem == Issue.Uncertain) refreshRequired = true
        issue = problem
    }

    private fun run(activity: Activity, block: suspend () -> Unit) {
        if (busy != null) return
        clearFeedback()
        val attempt = ++generation
        busy = activity
        val task = scope.launch(start = CoroutineStart.LAZY) {
            try {
                block()
            } catch (e: CancellationException) {
                currentCoroutineContext().ensureActive()
                if (attempt == generation) failed(Issue.Cancelled)
            } catch (e: CloudFailure) {
                if (attempt == generation) failed(e.issue)
            } catch (_: Exception) {
                if (attempt == generation) failed(when (activity) {
                    Activity.Submit -> Issue.Uncertain
                    Activity.Machines -> Issue.Machine
                    Activity.Dashboard -> Issue.Gateway
                    Activity.Login -> Issue.Browser
                    else -> Issue.Offline
                })
            } finally {
                if (attempt == generation) {
                    busy = null
                    operation = null
                }
            }
        }
        operation = task
        task.start()
    }

    fun restore() = restoreAfter(null)

    private fun restoreAfter(previous: Job?) {
        restored = false
        run(Activity.Restoring) {
            // Allow cancellation to release the prior operation's account lock first.
            previous?.join()
            if (desk == null) {
                restored = true
                return@run
            }
            val saved = desk.restore()
            if (login?.id != saved?.id) clearAccount()
            login = saved
            restored = true
            // No remote read on entry or after a configuration change.
            if (owner.demo && saved != null) show(desk.load(saved.id, initial = true))
        }
    }

    private fun show(fresh: CloudView) {
        checkCloud(fresh.login == login?.id, Issue.Changed)
        view = fresh
        login = Login(fresh.login, fresh.provision)
        refreshRequired = false
    }

    fun signIn(other: Boolean) {
        val source = desk ?: return
        run(Activity.Login) {
            val next = source.signIn(login?.id, other)
            clearAccount()
            login = next
            busy = Activity.Directory
            show(source.load(next.id, initial = !other))
        }
    }

    fun askSignOut() {
        if (busy != null || login == null) return
        clearEdit()
        clearFeedback()
        signingOut = true
    }

    fun signOut() {
        val id = login?.id ?: return
        val source = desk ?: return
        if (!signingOut) return
        run(Activity.Logout) {
            source.signOut(id)
            clearAccount()
            message = if (owner.demo) "Signed out of the sample workspace." else
                "Signed out of Hermes Cloud on this device. Browser and dashboard sign-ins are unchanged."
        }
    }

    fun load(id: String? = view?.selectedId) {
        val source = desk ?: return
        val account = login ?: return
        if (busy != null) return
        clearEdit()
        run(Activity.Directory) {
            val fresh = source.load(account.id, id, initial = view == null)
            show(fresh)
            if (id != null && fresh.selected == null) message = "This agent is no longer in the list."
            if (account.provision != null && fresh.provision == null && id == null) {
                val found = fresh.directory.agents.singleOrNull(account.provision::matches)
                if (found != null) show(source.load(account.id, found.id))
            }
        }
    }

    fun showMachines(refresh: Boolean = false) {
        if (!supportsMachines) return
        val source = machines ?: return
        val previous = bridge
        run(Activity.Machines) {
            fun checkOwner() {
                if (!validOwner()) {
                    bridge = null
                    fail(Issue.Machine)
                }
            }
            checkOwner()
            val result = if (refresh) {
                val account = previous?.scope?.account ?: fail(Issue.Machine)
                source.refreshMachines(owner.key, account)
            } else source.machines(owner.key)
            currentCoroutineContext().ensureActive()
            checkOwner()
            bridge = try {
                gatewayDirectory(result, if (refresh) previous else null)
            } catch (_: CloudFailure) {
                bridge = null
                fail(Issue.Machine)
            }
        }
    }

    fun edit(form: Form) {
        if (busy != null || refreshRequired || owner.readOnly) return
        clearFeedback()
        clearEdit()
        editor = form
        inputs = form.fields.associate { field ->
            val suggested = if (form.change == Change.Create && field.key == "region") {
                nearbyRegion(field.options)
            } else null
            field.key to (suggested ?: field.initial)
        }
        if (form.fields.isEmpty()) reviewChange()
    }

    fun input(key: String, value: String) {
        if (busy != null || review != null || editor?.fields?.none { it.key == key } != false) return
        clearFeedback()
        inputs = inputs + (key to value)
    }

    fun reviewChange() {
        val form = editor ?: return
        val current = view ?: return
        val source = desk ?: return
        if (refreshRequired || owner.readOnly) return
        run(Activity.Review) { review = source.review(current, form.change, inputs) }
    }

    fun remaining(ticket: Review) = desk?.remaining(ticket) ?: 0L

    fun confirm(ticket: Review, checked: Boolean, name: String, variable: String) {
        val source = desk ?: return
        if (busy != null || ticket !== review || !owner.mayChange) return
        val kind = when (ticket.preview.change) {
            Change.Wake -> Activity.Dashboard
            Change.WakeDesktop -> Activity.Desktop
            else -> Activity.Submit
        }
        val prior = editor
        val fields = inputs
        review = null
        editor = null
        inputs = emptyMap()
        run(kind) {
            try {
                finish(source.confirm(ticket, checked, name, variable))
            } catch (e: CloudFailure) {
                currentCoroutineContext().ensureActive()
                // A declined or expired request can be edited again. Consent, deletion text
                // and environment values are never part of the recoverable form.
                if (prior != null && prior.fields.isNotEmpty() &&
                    e.issue in setOf(Issue.Denied, Issue.Expired, Issue.InvalidField, Issue.Busy)) {
                    editor = prior
                    inputs = fields
                }
                throw e
            }
        }
    }

    fun connect(desktop: Boolean) {
        val current = view ?: return
        val agent = current.selected ?: return
        val source = desk ?: return
        if (refreshRequired || owner.readOnly) return
        if (agent.sleeping) {
            val change = if (desktop) Change.WakeDesktop else Change.Wake
            current.forms().firstOrNull { it.change == change }?.let(::edit)
            return
        }
        run(if (desktop) Activity.Desktop else Activity.Dashboard) {
            finish(source.open(current, desktop))
        }
    }

    private suspend fun finish(result: CloudResult) {
        currentCoroutineContext().ensureActive()
        when (result) {
            is CloudResult.Sent -> {
                val fresh = result.view
                if (fresh != null) show(fresh) else refreshRequired = true
                message = when {
                    fresh == null -> "Request submitted. Refresh to check its progress."
                    fresh.selected?.pending == true || fresh.provision != null -> "Request submitted. Check progress when you’re ready."
                    owner.demo -> "Sample change applied."
                    else -> "Request submitted. Review the latest status below."
                }
            }
            is CloudResult.Sample -> {
                val current = view ?: fail(Issue.Changed)
                show(current.copy(directory = current.directory.updating(result.agent)))
                sample = result
            }
            is CloudResult.Desktop -> {
                checkCloud(!owner.demo && launch(result.link), Issue.Browser)
                message = "Hermes Desktop opened in your browser. Sign in there with Nous."
            }
            is CloudResult.Connect -> {
                checkCloud(!owner.demo && result.gateway.stillCurrent(), Issue.Changed)
                val opened = open(result.gateway)
                currentCoroutineContext().ensureActive()
                if (opened) close() else message = "Connection cancelled."
            }
        }
    }

    fun external(kind: CloudLink.Kind) {
        if (owner.demo || busy != null) return
        try {
            if (!launch(portalLink(kind))) issue = Issue.Browser
        } catch (_: Exception) { issue = Issue.Browser }
    }

    fun dispose() {
        generation++
        operation?.cancel()
        operation = null
        desk?.discard()
    }

    fun back() {
        clearFeedback()
        val request = busy
        when {
            request != null -> {
                val previous = operation
                dispose()
                busy = null
                if (request == Activity.Submit) {
                    clearEdit()
                    failed(Issue.Uncertain)
                } else if (request == Activity.Login || request == Activity.Logout) {
                    clearAccount()
                    restoreAfter(previous)
                } else if (request == Activity.Restoring) close()
                else if (request == Activity.Review && editor?.fields?.isEmpty() == true) clearEdit()
            }
            signingOut -> signingOut = false
            sample != null -> sample = null
            bridge != null -> bridge = null
            review != null -> {
                desk?.discard()
                review = null
                if (editor?.fields?.isEmpty() == true) clearEdit()
            }
            editor != null -> clearEdit()
            view?.selectedId != null -> view = view?.copy(selectedId = null)
            else -> close()
        }
    }
}
