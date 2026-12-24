package com.hqbot.android.personal

internal enum class Handoff {
    READY, DEMO_CHOICE, WAITING, RETURNED, DENIED, UNAVAILABLE, CANCELED,
}

internal enum class Dispatch { REQUESTED, DENIED, UNAVAILABLE }

/** One dispatch at most per reviewed request. Returning from another app proves no outcome. */
internal class HandoffFlow(private val visit: PersonalVisit, private val render: (Handoff) -> Unit) {
    private var state = Handoff.READY
        set(value) {
            field = value
            render(value)
        }

    fun request(launch: (() -> Dispatch)?) {
        if (!visit.ready()) return
        when (state) {
            Handoff.DEMO_CHOICE, Handoff.WAITING, Handoff.RETURNED -> return
            else -> Unit
        }
        if (visit.demo) {
            state = Handoff.DEMO_CHOICE
            return
        }
        state = Handoff.WAITING
        report(launch?.invoke() ?: Dispatch.UNAVAILABLE)
    }

    fun returned() {
        if (state == Handoff.WAITING && visit.valid()) state = Handoff.RETURNED
    }

    fun simulate(result: Dispatch?) {
        if (!visit.demo || state != Handoff.DEMO_CHOICE || !visit.ready()) return
        if (result == null) {
            state = Handoff.CANCELED
            visit.event(PersonalOutcome.CANCELED)
        } else {
            if (result == Dispatch.REQUESTED) state = Handoff.RETURNED
            report(result)
        }
    }

    private fun report(result: Dispatch) {
        when (result) {
            Dispatch.REQUESTED -> visit.event(PersonalOutcome.HANDOFF)
            Dispatch.DENIED -> {
                state = Handoff.DENIED
                visit.event(PersonalOutcome.DENIED)
            }
            Dispatch.UNAVAILABLE -> {
                state = Handoff.UNAVAILABLE
                visit.event(PersonalOutcome.UNAVAILABLE)
            }
        }
    }
}
