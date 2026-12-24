package com.hqbot.android.personal

internal enum class StepIssue(val message: String) {
    DENIED("Physical activity access wasn’t granted. Try again or check HQ’s permissions in Android settings."),
    MISSING("There’s no step sensor available on this device."),
    UNAVAILABLE("Android couldn’t start the step sensor. Check access and try again."),
    EMPTY("No step count was available. Give the sensor time to report a few steps before stopping."),
    RESET("The step counter reset. This count was discarded. Start a new session to try again."),
    INTERRUPTED("The session was cleared when this screen became inactive. Start a new session to try again."),
}

internal sealed interface StepPage {
    data class Intro(val issue: StepIssue? = null) : StepPage
    data object Checking : StepPage
    data object Ready : StepPage
    class Counting(val run: StepRun) : StepPage
    class Preview(val summary: MovementSummary) : StepPage
}

/** All transitions are synchronous. Only the renderer observes a page, never a saved session. */
internal class MovementFlow(private val visit: PersonalVisit, private val render: (StepPage) -> Unit) {
    var page: StepPage = StepPage.Intro()
        private set(value) {
            field = value
            render(value)
        }

    private var registration: Any? = null

    fun check(request: () -> Unit) {
        if (page !is StepPage.Intro || !visit.ready()) return
        page = StepPage.Checking
        request()
    }

    fun checked(issue: StepIssue?) {
        if (page != StepPage.Checking || !visit.valid()) return
        if (issue == null) page = StepPage.Ready else fail(issue)
    }

    fun start(open: ((StepIssue) -> Unit) -> StepRun?) {
        if (page != StepPage.Ready || registration != null || !visit.ready()) return
        val token = Any()
        registration = token
        val run = open { issue -> if (registration === token) fail(issue) }
        when {
            registration !== token -> run?.discard()
            !visit.ready() -> {
                run?.discard()
                fail(StepIssue.INTERRUPTED)
            }
            run == null -> fail(StepIssue.UNAVAILABLE)
            else -> page = StepPage.Counting(run)
        }
    }

    fun stop(run: StepRun) {
        val counting = page as? StepPage.Counting ?: return
        if (counting.run !== run) return
        if (!visit.ready()) {
            pause()
            return
        }
        val summary = run.finish()
        if (page !== counting) return // The platform reported a revocation during finish.
        registration = null
        if (summary == null) {
            fail(StepIssue.EMPTY)
        } else {
            page = StepPage.Preview(summary)
            visit.event(PersonalOutcome.STOPPED)
        }
    }

    fun pause() {
        // A permission prompt can pause HQ. It has no live registration or session data.
        if (registration != null || page is StepPage.Preview) fail(StepIssue.INTERRUPTED)
    }

    fun discard() {
        if (page is StepPage.Intro) return
        reset(null)
        visit.event(PersonalOutcome.CANCELED)
    }

    private fun reset(issue: StepIssue?) {
        registration = null
        (page as? StepPage.Counting)?.run?.discard()
        page = StepPage.Intro(issue)
    }

    private fun fail(issue: StepIssue) {
        reset(issue)
        when (issue) {
            StepIssue.INTERRUPTED -> Unit
            StepIssue.DENIED -> visit.event(PersonalOutcome.DENIED)
            else -> visit.event(PersonalOutcome.UNAVAILABLE)
        }
    }
}
