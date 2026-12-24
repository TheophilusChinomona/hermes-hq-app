@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package com.hqbot.android.calls

import android.view.ViewTreeObserver
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

internal fun CallQuestion.readable(now: Long): Boolean = id.isNotBlank() && text.isNotBlank() &&
    text.length <= 4000 && choices.size <= 16 && choices.all { it.length <= 300 && !containsPrivateText(it) } &&
    !containsPrivateText(text) && (expiresAt == null || expiresAt > now)

/** This is a separate, explicitly started capture. It only edits an answer, never a chat turn. */
@Composable
internal fun CallQuestionCard(question: CallQuestion, mic: Boolean, local: Boolean, goBack: () -> Unit) {
    val view = LocalView.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val current by rememberUpdatedState(question)
    key(question.id, question.text, question.choices, question.expiresAt) {
        val app = LocalContext.current.applicationContext
        val scope = rememberCoroutineScope()
        var answer by remember { mutableStateOf("") }
        var status by remember { mutableStateOf("") }
        var submitted by remember { mutableStateOf(false) }
        var expired by remember { mutableStateOf(!question.readable(System.currentTimeMillis())) }
        var listening by remember { mutableStateOf(false) }
        var job by remember { mutableStateOf<Job?>(null) }
        var attempt by remember { mutableIntStateOf(0) }
        val busy = job != null
        fun valid() = !expired && !submitted && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
            view.hasWindowFocus() && current.id == question.id && current.text == question.text &&
            current.choices == question.choices && current.readable(System.currentTimeMillis())
        fun stop() {
            attempt++
            job?.cancel()
            job = null
            status = ""
        }
        fun begin(dictate: Boolean) {
            if (!valid() || job != null) return
            val ticket = ++attempt
            listening = dictate
            job = scope.launch(start = kotlinx.coroutines.CoroutineStart.LAZY) {
                var route: CallRoute? = null
                try {
                    status = if (dictate) "Starting microphone…" else "Reading question…"
                    val audio = CallRoute(app, null) { if (ticket == attempt) stop() }
                    route = audio
                    audio.open()
                    fun active() = valid() && ticket == attempt && audio.current() && (!dictate || app.micUsable())
                    if (dictate) app.verifyMic()
                    if (!active()) throw CallProblem("Audio changed.")
                    if (dictate) {
                        val words = CallInput(app).listen(null, ready = { status = "Listening for your answer…" },
                            transcribing = { status = "Finishing dictation…" }, stillActive = ::active)
                        if (!active()) throw CallProblem("Audio changed.")
                        val text = phraseWords(words)
                        val combined = listOf(answer.trimEnd(), text).filter { it.isNotBlank() }.joinToString(" ")
                        when {
                            text.isBlank() -> status = "No words heard. Type your answer or try again."
                            stopCall(text) -> goBack()
                            containsPrivateText(combined) || combined.length > 4000 ->
                                status = "Review long or private answers in Chat."
                            else -> {
                                answer = combined
                                status = "Review your answer before submitting."
                            }
                        }
                    } else {
                        val text = spokenWords((listOf(question.text) + question.choices).joinToString(". "))
                        if (text.isNotBlank()) CallOutput(app, audio.attributes).say(text, null, ::active) {}
                        status = ""
                    }
                } catch (_: Exception) {
                    if (isActive && ticket == attempt) {
                        status = "Audio is unavailable. You can still answer in writing."
                    }
                } finally {
                    route?.close()
                    if (ticket == attempt) job = null
                }
            }
            job?.start()
        }
        DisposableEffect(lifecycle, view) {
            val observer = LifecycleEventObserver { _, event ->
                if (event == Lifecycle.Event.ON_PAUSE || event == Lifecycle.Event.ON_STOP) stop()
            }
            val focus = ViewTreeObserver.OnWindowFocusChangeListener { if (!it) stop() }
            lifecycle.addObserver(observer)
            view.viewTreeObserver.addOnWindowFocusChangeListener(focus)
            onDispose {
                stop()
                lifecycle.removeObserver(observer)
                if (view.viewTreeObserver.isAlive) view.viewTreeObserver.removeOnWindowFocusChangeListener(focus)
            }
        }
        LaunchedEffect(question.expiresAt) {
            question.expiresAt?.let {
                delay((it - System.currentTimeMillis()).coerceAtLeast(0))
                stop()
                expired = true
            }
        }
        if (expired) {
            CallNote("This request needs review in Chat.")
        } else {
            CallHeading("Review your answer")
            Text(question.text)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                question.choices.forEach { choice ->
                    FilterChip(selected = answer == choice, onClick = { answer = choice },
                        enabled = !submitted && !busy, label = { Text(choice) })
                }
            }
            OutlinedTextField(answer, { if (it.length <= 4000) answer = it }, Modifier.fillMaxWidth(),
                label = { Text("Your answer") }, enabled = !busy && !submitted, maxLines = 5)
            if (status.isNotBlank()) CallNote(status, live = true)
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (busy) OutlinedButton(onClick = ::stop) { Text(if (listening) "Cancel dictation" else "Stop reading") }
                else if (!submitted) {
                    OutlinedButton(onClick = { begin(false) }) { Text("Hear question") }
                    if (mic && local) OutlinedButton(onClick = { begin(true) }) { Text("Dictate answer") }
                    Button(enabled = answer.isNotBlank() && !containsPrivateText(answer), onClick = {
                        if (valid() && job == null) {
                            submitted = true
                            status = "Check Chat for confirmation."
                            runCatching { current.submit(question.id, answer.trim()) }
                        }
                    }) { Text("Submit answer") }
                }
            }
        }
        TextButton(onClick = goBack) { Text("Return to Chat") }
    }
}
