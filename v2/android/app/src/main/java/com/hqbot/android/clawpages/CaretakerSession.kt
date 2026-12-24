package com.hqbot.android.clawpages

import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

internal sealed interface CaretakerAction {
    data object Join : CaretakerAction
    data object Reset : CaretakerAction
    data object Skip : CaretakerAction
    data object Next : CaretakerAction
    data object Cancel : CaretakerAction
    data class Choose(val option: CaretakerOption) : CaretakerAction
    data class Write(val text: String) : CaretakerAction
}

/** The UI shows both the friendly label and the exact value when they differ. */
internal class CaretakerReview(
    val ref: CaretakerRef,
    val prompt: CaretakerPrompt?,
    private val action: CaretakerAction,
) {
    private val available = AtomicBoolean(true)
    val reset get() = action == CaretakerAction.Reset
    val joining get() = action == CaretakerAction.Join
    val label: String = when (action) {
        CaretakerAction.Join -> "Resume session"
        CaretakerAction.Reset -> "Reset session"
        CaretakerAction.Cancel -> "Cancel setup"
        CaretakerAction.Skip -> "Skip for now"
        CaretakerAction.Next -> "Continue setup"
        is CaretakerAction.Choose -> action.option.label
        is CaretakerAction.Write -> action.text
    }
    private val answer: Any? = when (action) {
        is CaretakerAction.Choose -> {
            require(prompt != null && action.option in prompt.options)
            action.option.value
        }
        is CaretakerAction.Write -> {
            require(prompt?.freeText == true && publicCaretakerText(action.text))
            action.text
        }
        CaretakerAction.Skip -> requireNotNull(prompt?.skip)
        CaretakerAction.Next -> { require(prompt?.proceed == true); null }
        CaretakerAction.Cancel -> { require(prompt?.kind == CaretakerKind.Setup); null }
        CaretakerAction.Join, CaretakerAction.Reset -> null
    }
    val wireText = answer?.toString()?.takeUnless { it == label }
    val writesDraft get() = action is CaretakerAction.Write

    fun begin() { check(available.compareAndSet(true, false)) }
    fun fields(): JSONObject {
        val params = JSONObject().put("sessionId", ref.id)
        when {
            joining -> Unit
            reset -> params.put("reset", true)
            action == CaretakerAction.Cancel -> params.put("wizardCancel", JSONObject().put("stepId", requireNotNull(prompt).id))
            prompt?.kind == CaretakerKind.Setup -> {
                val field = JSONObject().put("stepId", prompt.id)
                if (answer != null) field.put("value", answer)
                params.put("wizardAnswer", field)
            }
            else -> params.put("message", requireNotNull(answer as? String))
        }
        return params
    }
}

/** join() returns the current public prompt without an answer. No writes are retried. */
internal class ReviewedCaretaker private constructor(
    private val review: CaretakerReview,
    val current: () -> Boolean,
) {
    private val available = AtomicBoolean(true)
    fun consume(): JSONObject {
        check(available.compareAndSet(true, false) && current())
        return review.fields()
    }

    companion object {
        suspend fun run(
            review: CaretakerReview,
            current: () -> Boolean,
            send: suspend (ReviewedCaretaker) -> JSONObject,
        ): CaretakerResult {
            check(current())
            review.begin()
            suspend fun exchange(request: CaretakerReview): CaretakerReply {
                check(current())
                val call = ReviewedCaretaker(request, current)
                val reply = send(call)
                check(current() && !call.available.get())
                return caretakerReply(reply, review.ref)
            }
            // openclaw.chat has no revision parameter. Rejoin the same caretaker first.
            // If any part of the question differs, show it and require a brand-new review.
            if (!review.joining) {
                val fresh = exchange(CaretakerReview(review.ref, null, CaretakerAction.Join))
                if (fresh.prompt != review.prompt) return CaretakerResult(fresh, changed = true)
            }
            return CaretakerResult(exchange(review), changed = false)
        }
    }
}

internal data class CaretakerResult(val reply: CaretakerReply, val changed: Boolean)
