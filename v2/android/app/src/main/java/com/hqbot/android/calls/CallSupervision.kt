@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.calls

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.PhoneInTalk
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.*
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

@Composable
internal fun CallSupervision(
    owner: CallOwner, plan: PhonePlan?, provider: CallPhoneTransport?, draft: ((String) -> Unit)?, back: () -> Unit, writable: Boolean
) {
    if (!owner.valid) {
        CallNote("Open a saved conversation to review phone calls.")
        return
    }
    key(owner, provider) {
        val view = LocalView.current
        val lifecycle = LocalLifecycleOwner.current.lifecycle
        fun present() = view.hasWindowFocus() && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)
        val life by lifecycle.currentStateAsState()
        val resumed = life.isAtLeast(Lifecycle.State.RESUMED)
        val scope = rememberCoroutineScope()
        val currentPlan by rememberUpdatedState(plan)
        val canWrite by rememberUpdatedState(writable)
        var calls by remember { mutableStateOf<List<PhoneCall>?>(null) }
        var selected by remember { mutableStateOf<String?>(null) }
        var review by remember { mutableStateOf<PhoneReview?>(null) }
        var busy by remember { mutableStateOf(false) }
        var warning by remember { mutableStateOf("") }
        var refresh by remember { mutableIntStateOf(0) }
        var version by remember { mutableIntStateOf(0) }
        var uncertain by remember { mutableStateOf(false) }
        var mustCheck by remember { mutableStateOf(false) }
        val call = calls?.firstOrNull { it.id == selected }
        val detail = call != null || review != null

        fun install(value: PhoneCall, expected: String? = null) {
            require(value.owner == owner && value.id.isNotBlank() && (expected == null || value.id == expected))
            calls = (listOf(value) + calls.orEmpty().filterNot { it.id == value.id }).take(50)
            selected = value.id
        }

        fun leave() {
            val prior = review
            review = null
            if (prior != null && provider != null) {
                scope.launch { runCatching { provider.cancel(owner, prior.token) } }
            } else if (selected != null) selected = null
            else back()
        }

        fun execute(problem: String, work: suspend CallPhoneTransport.() -> Unit) {
            if (busy || provider == null || !present()) return
            busy = true
            warning = ""
            version++
            scope.launch {
                try {
                    provider.work()
                } catch (failure: Exception) {
                    if (failure is CancellationException && !isActive) throw failure
                    warning = problem
                    mustCheck = true
                } finally {
                    busy = false
                }
            }
        }

        LaunchedEffect(refresh, resumed) {
            if (provider == null || !resumed || busy || !owner.valid) return@LaunchedEffect
            val stamp = ++version
            try {
                val rows = provider.history(owner)
                if (stamp != version) return@LaunchedEffect
                require(rows.all { it.owner == owner && it.id.isNotBlank() })
                calls = rows.distinctBy { it.id }.take(50)
                if (selected == null) selected = rows.firstOrNull { it.active }?.id
                mustCheck = false
                warning = ""
                if (rows.any { it.active }) uncertain = false
            } catch (error: Exception) {
                if (error is CancellationException) throw error
                if (stamp == version) {
                    warning = "Couldn’t confirm phone history. Check your provider before starting a call."
                    mustCheck = true
                }
            }
        }
        LaunchedEffect(review, plan, resumed, writable) {
            val item = review ?: return@LaunchedEffect
            if (resumed && writable && item.plan == plan) delay((item.expires - System.currentTimeMillis()).coerceAtLeast(0))
            if (review == item) {
                leave()
                warning = "This review expired or changed. Review the call again."
            }
        }
        LaunchedEffect(call?.id, call?.state, busy, resumed, version) {
            if (provider == null || call == null || !resumed || busy || !call.active || call.state == "uncertain" ||
                owner.demo) return@LaunchedEffect
            val stamp = version
            while (isActive && version == stamp && selected == call.id) {
                delay(if (mustCheck) 7000 else 2500)
                try {
                    val updated = provider.checkCall(owner, call.id)
                    if (stamp != version || selected != call.id || !isActive) break
                    install(updated, call.id)
                    if (!updated.active) break
                } catch (error: Exception) {
                    if (error is CancellationException) throw error
                    if (stamp == version && isActive) {
                        mustCheck = true
                        warning = "Live status is unavailable. Refresh or check the phone provider."
                    }
                }
            }
        }
        BackHandler(enabled = detail, onBack = ::leave)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Escape) {
                leave()
                true
            } else false
        }.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (owner.demo) CallNote("Demo · Fictional studio call. No phone service, recording or network.", live = true)
            if (!writable) CallNote("Review the request in Chat before starting a call or giving guidance.")
            if (busy) CallNote("Checking with the phone service…", live = true)
            if (warning.isNotBlank()) CallNote(warning, error = true, live = true)
            if (uncertain && !busy) CallNote("Dialing was not confirmed. Check your provider. HQ won’t redial.", error = true)
            if ((mustCheck || uncertain) && !busy) {
                OutlinedButton(onClick = { refresh++ }) { Text("Refresh history") }
            }
            val ticket = review
            when {
                ticket != null -> {
                    CallHeading("Review call")
                    PlanDetails(ticket.plan)
                    ticket.details.forEach { CallNote(it) }
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        OutlinedButton(onClick = ::leave) { Text("Cancel") }
                        Button(enabled = writable && !busy && resumed && !mustCheck && ticket.plan == plan && !uncertain,
                            onClick = {
                                if (ticket != review || busy || uncertain || mustCheck || !present() || !canWrite) return@Button
                                if (ticket.plan != currentPlan || System.currentTimeMillis() >= ticket.expires) {
                                    leave()
                                    warning = "The plan changed. Review it again."
                                    return@Button
                                }
                                review = null
                                uncertain = true // Consume the ticket before dispatch. Never retry on reconnect.
                                execute("Check whether the call started before taking another action.") {
                                    require(canWrite && ticket.plan == currentPlan && present() &&
                                        System.currentTimeMillis() < ticket.expires)
                                    val dialed = dial(owner, ticket.token)
                                    require(dialed.plan == ticket.plan)
                                    install(dialed)
                                    uncertain = false
                                }
                            }) { Text(if (owner.demo) "Start demo phone call" else "Place call") }
                    }
                }
                call != null -> {
                    TextButton(onClick = ::leave) { Text("All phone calls") }
                    CallHeading(call.label)
                    PlanDetails(call.plan)
                    if (call.canHangUp) Button(enabled = resumed && !busy, onClick = {
                        execute("End request unconfirmed. Check the phone service.") {
                            install(hangUp(owner, call.id), call.id)
                        }
                    }, colors = ButtonDefaults.buttonColors(containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError)) { Text("End phone call") }
                    if (call.canGuide) {
                        GuideCall(call, writable && !busy && resumed && !mustCheck) { answer, confirmed ->
                            if (selected == call.id && calls?.firstOrNull { it.id == call.id } == call) {
                                execute("Delivery unconfirmed. Check the conversation before trying again.") {
                                    val fresh = checkCall(owner, call.id)
                                    currentCoroutineContext().ensureActive()
                                    if (fresh.owner != owner || fresh.id != call.id || !fresh.canGuide ||
                                        fresh.question != call.question || selected != call.id || !canWrite ||
                                        !present()) {
                                        if (selected == call.id) install(fresh, call.id)
                                        warning = "The call changed. Review the latest question."
                                    } else {
                                        install(intervene(owner, call.id, answer, call.question?.id), call.id)
                                        confirmed()
                                    }
                                }
                            }
                        }
                    }
                    call.result?.let {
                        CallHeading("Review result")
                        PhoneReceipt(it, if (owner.demo || !writable) null else draft)
                    }
                    if (call.result == null && call.lines.isNotEmpty()) {
                        CallHeading("Transcript")
                        SelectionContainer { Text(call.lines.joinToString("\n")) }
                    }
                    if (call.active) CallNote("Leaving this page doesn’t end the phone call.")
                }
                else -> {
                    if (plan != null) {
                        CallHeading("Proposed call")
                        PlanDetails(plan)
                    }
                    if (provider == null) {
                        CallNote("This connection doesn’t provide phone dialing or live supervision. Review any proposal here. Shared results appear in Call history.")
                    } else {
                        if (calls == null && !mustCheck) CallNote("Loading phone history…", live = true)
                        if (plan != null && calls?.none { it.active } == true) {
                            Button(enabled = writable && resumed && !busy && !uncertain && !mustCheck, onClick = {
                                if (review == null && plan == currentPlan && canWrite && !uncertain && !mustCheck)
                                    execute("Couldn’t prepare a call review.") {
                                        val prepared = review(owner, plan)
                                        require(prepared.plan == plan && prepared.token.isNotBlank() && currentPlan == plan &&
                                            prepared.details.isNotEmpty() && canWrite && present())
                                        review = prepared
                                    }
                            }) { Text("Review call") }
                        } else if (plan == null) CallNote("Open a Bot’s phone proposal to review its destination and purpose.")
                        CallHeading("Phone history")
                        if (calls?.isEmpty() == true) CallNote("No phone calls for this chat.")
                        calls.orEmpty().forEach { row ->
                            CallLink(Icons.Outlined.PhoneInTalk, row.plan.name.ifBlank { row.plan.to },
                                row.label + " · " + callDate(row.created)) { selected = row.id }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun PlanDetails(plan: PhonePlan) {
    CallGroup {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (plan.name.isNotBlank()) CallHeading(plan.name)
            Text(plan.to)
            Text(plan.purpose)
            CallNote(if (plan.voicemail) "Leave a brief voicemail if needed." else "Hang up on voicemail.")
        }
    }
}

@Composable
private fun GuideCall(call: PhoneCall, enabled: Boolean, send: (String, () -> Unit) -> Unit) {
    val question = call.question
    var answer by remember(call.id, question) { mutableStateOf("") }
    CallHeading(question?.question ?: "Guide the assistant")
    if (question != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        question.choices.forEach { label ->
            FilterChip(selected = answer == label, enabled = enabled, onClick = { answer = label }, label = { Text(label) })
        }
    }
    OutlinedTextField(answer, { if (it.length <= 600) answer = it }, Modifier.fillMaxWidth(), enabled = enabled,
        singleLine = true, label = { Text(if (question == null) "Instruction" else "Your answer") })
    if (answer.isNotBlank() && !validGuidance(answer)) CallNote("Keep credentials and private information out of guidance.", error = true)
    Button(enabled = enabled && validGuidance(answer), onClick = {
        if (enabled && validGuidance(answer)) {
            val prepared = answer
            send(prepared.trim()) { if (answer == prepared) answer = "" }
        }
    }) { Text(if (question == null) "Send guidance" else "Send answer") }
}
