package com.hqbot.android.personal

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleResumeEffect
import kotlinx.coroutines.delay

@Composable
internal fun MovementTool(visit: PersonalVisit) {
    val context = LocalContext.current
    var page by remember { mutableStateOf<StepPage>(StepPage.Intro()) }
    val flow = remember(visit) { MovementFlow(visit) { page = it } }
    val check = if (visit.demo) null else rememberStepCheck(visit, flow::checked)
    val discard = flow::discard

    // Attach before Start. Never register a listener automatically on resume.
    LifecycleResumeEffect(visit) {
        onPauseOrDispose { flow.pause() }
    }

    when (val showing = page) {
        StepPage.Checking -> {
            PersonalFrame("Step access", visit.demo, "Cancel access check", discard) {
                if (visit.demo) {
                    Hint("Choose a fictional outcome. No sensor or Android permission is used.")
                    PersonalButton("Allow demo access", true) { flow.checked(null) }
                    PersonalButton("Deny access") { flow.checked(StepIssue.DENIED) }
                    PersonalButton("Simulate unavailable sensor") { flow.checked(StepIssue.MISSING) }
                } else {
                    Notice("Waiting for Android’s permission…")
                }
                PersonalButton("Cancel", onClick = discard)
            }
        }
        is StepPage.Counting -> {
            val run = showing.run
            CountingPanel(
                visit, run,
                discard = discard,
                interrupt = flow::pause,
                stop = { flow.stop(run) },
            )
        }
        is StepPage.Preview -> {
            val reviewed = visit.preview(showing.summary.text)
            PersonalFrame("Review movement", visit.demo, "Discard session", discard) {
                ReviewCard(reviewed)
                Hint("Counting has stopped. This estimate is kept here until you leave or insert it.")
                InsertButton(visit, reviewed, primary = true)
                PersonalButton("Discard session", onClick = discard)
            }
        }
        else -> {
            PersonalFrame("Review movement session", visit.demo, onBack = visit::close) {
                Hint("Count steps for one session while this screen is open and unlocked. Leaving or locking clears the session.")
                Hint("On devices with a running step total, HQ counts only the change since the first reading. No location or history is saved.")
                Hint("You can review the count and duration before adding them to chat.")
                val issue = (showing as? StepPage.Intro)?.issue
                if (issue != null) {
                    val message = when {
                        !visit.demo -> issue.message
                        issue == StepIssue.DENIED -> "Access denied in this demo. Try again to choose another outcome."
                        issue == StepIssue.MISSING -> "No step sensor in this example. Try again to simulate access."
                        else -> issue.message
                    }
                    Notice(message, problem = issue != StepIssue.INTERRUPTED)
                }
                if (showing == StepPage.Ready) {
                    Notice("Access is ready. Counting starts only when you press Start session.")
                    PersonalButton("Start session", primary = true) {
                        flow.start { failed ->
                            if (visit.demo) DemoSteps() else startAndroidSteps(context, visit, failed)
                        }
                    }
                } else {
                    Hint(if (visit.demo) "Try this with fictional steps." else
                        "Checking for a step sensor may ask for Android’s Physical activity permission.")
                    PersonalButton(if (issue == null) "Check step access" else "Try again", true) {
                        flow.check { check?.invoke() }
                    }
                }
                PersonalButton("Cancel", onClick = visit::close)
            }
        }
    }
}

@Composable
private fun CountingPanel(
    visit: PersonalVisit,
    run: StepRun,
    discard: () -> Unit,
    interrupt: () -> Unit,
    stop: () -> Unit,
) {
    var reading by remember(run) { mutableStateOf<MovementSummary?>(null) }
    LaunchedEffect(run) {
        while (visit.ready()) {
            reading = run.reading() ?: return@LaunchedEffect
            if (run is DemoSteps) return@LaunchedEffect
            // Refresh elapsed time and check access even when no sensor events arrive.
            delay(1_000)
        }
        interrupt()
    }
    PersonalFrame("Movement session", visit.demo, "Discard session", discard) {
        val snapshot = reading
        Text(
            when {
                snapshot == null -> "Starting…"
                run.waitingForBaseline -> "Waiting for the first reading"
                snapshot.steps == 0L -> "Waiting for steps"
                else -> snapshot.count
            },
            style = MaterialTheme.typography.headlineSmall,
        )
        if (snapshot != null) Text(durationWords(snapshot.seconds), style = MaterialTheme.typography.titleMedium)
        Hint("Only steps reported during this session count. Sensors can take a few seconds to update.")
        PersonalButton("Stop and review", primary = true, onClick = stop)
        if (run is DemoSteps) {
            PersonalButton("Add 12 demo steps") {
                run.advance()
                reading = run.reading()
            }
            PersonalButton("Simulate screen lock", onClick = interrupt)
        }
        PersonalButton("Discard session", onClick = discard)
    }
}
