package com.hqbot.android

import org.json.JSONObject

// The mobile contract accepts a single structured model value. No user-entered option,
// alternate scope or provider argument may be interpreted as another flag.
private val legacyPart = Regex("[A-Za-z0-9_][A-Za-z0-9@:/+._-]{0,511}")
private val legacyEffort = setOf("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")

internal fun ChatModelOwner.mobileModelChange(
    choice: ModelChoice?, options: PickOptions, review: ModelReview?,
): JSONObject {
    if (canonical || runtime.isBlank()) throw statusError(409)
    val value = if (choice == null) "reset" else {
        if (!legacyPart.matches(choice.model) || !legacyPart.matches(choice.provider) ||
            choice.model.equals("reset", true) || !options.accepts(choice) ||
            choice.reasoning.isNotEmpty() && choice.reasoning !in legacyEffort) {
            throw GatewayError("This gateway can’t apply that model to a single chat.")
        }
        buildString {
            append(choice.model)
            append(" --provider ").append(choice.provider)
            append(" --session")
            if (choice.reasoning.isNotBlank()) append(" --reasoning ").append(choice.reasoning)
        }
    }
    return obj("session_id" to runtime, "key" to "model", "value" to value).apply {
        if (review != null) {
            review.consume(this@mobileModelChange, choice)
            put("confirm_expensive_model", true)
        }
    }
}

internal fun ChatModelOwner.readMobileChoice(
    result: JSONObject, choice: ModelChoice?, confirming: Boolean,
): ModelReview? {
    fun uncertain(): Nothing = throw GatewayError("Check this chat’s current model. The gateway didn’t confirm the change.")
    if (canonical || result.opt("key") != "model" || result.opt("scope") != "session" ||
        result.opt("ok") == false || result.opt("success") == false ||
        !result.isNull("session_id") && result.opt("session_id") != runtime ||
        !result.isNull("profile") && result.opt("profile") != profile ||
        result.text("value").isBlank() || choice != null && result.opt("value") != choice.model) uncertain()
    return when (result.opt("confirm_required")) {
        true -> {
            if (confirming || choice == null) uncertain()
            ModelReview(this, choice, "", maskFields(result.text("confirm_message").take(900)))
        }
        false -> null
        else -> uncertain()
    }
}
