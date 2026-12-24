package com.hqbot.android

import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean

private const val modelChanged = "This chat changed. Reopen the model picker and review your choice."
private const val modelUnconfirmed = "The gateway didn’t confirm the change. Reopen this chat to check its model."

/** Only a saved, idle, writable chat may use the gateway's revision-checked model operation. */
internal data class ChatModelOwner(
    val account: String, val profile: String, val stored: String, val runtime: String,
    val generation: Long, val revision: Long, val canonical: Boolean = true,
) {
    fun matches(api: HqApi, chat: ChatSnapshot?) = chat != null && api.profile == profile &&
        api.accountId == account && chat.thread.profile == profile && chat.thread.sid == stored &&
        runtime.isNotBlank() && chat.runtime == runtime && !chat.thread.fresh &&
        !chat.thread.archived && !chat.thread.protected && !chat.thread.hidden &&
        (!canonical || chat.modelSession && generation >= 0 && revision >= 0) &&
        chat.generation == generation && chat.revision == revision && !chat.running &&
        chat.questions.isEmpty() && chat.queue.isEmpty() && chat.activeAdmission.isEmpty()

    companion object {
        fun from(api: HqApi, chat: ChatSnapshot, canonical: Boolean = true) = ChatModelOwner(
            api.accountId, api.profile, chat.thread.sid, chat.runtime, chat.generation, chat.revision, canonical,
        )
    }
}

private val reviewId = Regex("[a-f0-9]{64}")
private fun identifier(value: String) =
    value.isNotBlank() && value.length <= 512 && value.trim() == value && value.none(Char::isISOControl)

internal class ModelReview(
    val owner: ChatModelOwner,
    val choice: ModelChoice?,
    private val token: String,
    val warning: String = "",
) {
    private val consumed = AtomicBoolean()
    fun consume(target: ChatModelOwner, next: ModelChoice?): String {
        if (target != owner || choice != next || (if (owner.canonical) !reviewId.matches(token) else token.isNotEmpty()) ||
            !consumed.compareAndSet(false, true))
            throw GatewayError(modelChanged)
        return token
    }
}

internal fun ChatModelOwner.modelChange(
    choice: ModelChoice?, limits: PickOptions, review: ModelReview? = null,
): JSONObject {
    if (choice != null && (!identifier(choice.model) || !identifier(choice.provider) ||
            choice.model.equals("reset", true) || !limits.accepts(choice))) throw GatewayError(modelChanged)
    val payload = choice?.json() ?: obj("model" to "reset")
    if (review != null) payload.put("confirm", review.consume(this, choice))
    val params = Revision(id(), revision, generation).applyTo(
        obj("session_id" to runtime, "operation" to "model", "payload" to payload))
    if (profile != "default") params.put("profile", profile)
    return params
}

internal fun ChatModelOwner.readModelChange(
    response: JSONObject, choice: ModelChoice?, confirming: Boolean,
): ModelReview? {
    if (response.text("session_id") != runtime || response.text("operation") != "model" ||
        !response.isNull("profile") && response.opt("profile") != profile) throw GatewayError(modelUnconfirmed)
    val status = response.text("status")
    if (response.opt("confirm_required") == true || status == "confirmation_required") {
        val token = response.text("confirm")
        if (confirming || choice == null || !reviewId.matches(token)) throw GatewayError(modelUnconfirmed)
        if (response.text("target_model").let { it.isNotBlank() && it != choice.model } ||
            response.text("target_provider").let { it.isNotBlank() && it != choice.provider })
            throw GatewayError(modelChanged)
        val warning = response.text("confirm_message").take(900).filterNot { it.isISOControl() && it != '\n' }
        return ModelReview(this, choice, token, maskFields(warning))
    }
    if (choice == null && status == "noop" && response.text("model").isNotBlank() &&
        response.opt("ok") != false && response.opt("success") != false) return null
    if (response.opt("ok") == false || response.opt("success") == false || response.opt("deferred") == true ||
        status !in setOf("", "ok", "updated", "applied", "success", "completed") ||
        response.has("revision") && response.optLong("revision", -1) <= revision ||
        response.has("execution_generation") && response.optLong("execution_generation", -1) < generation ||
        (choice != null && (response.text("model").let { it.isNotEmpty() && it != choice.model } ||
            response.text("provider").let { it.isNotEmpty() && it != choice.provider })) ||
        (status.isBlank() && response.text("model").isBlank() && !response.has("revision"))) {
        throw GatewayError(modelUnconfirmed)
    }
    return null
}

internal suspend fun HqApi.applyChatModel(
    owner: ChatModelOwner, choice: ModelChoice?, options: PickOptions, review: ModelReview?,
    current: () -> Boolean,
): ModelReview? {
    if (accountId != owner.account || profile != owner.profile || !current()) throw GatewayError(modelChanged)
    if (!owner.canonical) {
        val response = rpc("config.set", owner.mobileModelChange(choice, options, review))
        if (!current()) throw GatewayError(modelChanged)
        return owner.readMobileChoice(response, choice, review != null)
    }
    val response = rpc("session.mutate", owner.modelChange(choice, options, review))
    val result = owner.readModelChange(response, choice, review != null)
    if (!current()) throw GatewayError(modelChanged)
    return result
}

/** Session-level controls are distinct from the profile's default service tier. */
internal data class SpeedReading(val fast: Boolean, val wireValue: String)

private val ChatModelOwner.speedKey get() = if (canonical) "service_tier" else "fast"

internal fun speedReading(owner: ChatModelOwner, response: JSONObject, options: Boolean): SpeedReading? {
    // The mobile gateway looks up the session by runtime ID and echoes only key/value.
    // A canonical write must also echo the scope. Neither can return another session.
    if (response.opt("ok") == false || response.opt("success") == false ||
        (!options || response.has("key")) && response.opt("key") != owner.speedKey ||
        ((!options && owner.canonical) || response.has("scope")) && response.opt("scope") != "session" ||
        !response.isNull("session_id") && response.opt("session_id") != owner.runtime ||
        !response.isNull("profile") && response.opt("profile") != owner.profile) return null
    if (options && (owner.canonical || response.has("options"))) {
        val tiers = response.optJSONArray("options")?.strings().orEmpty()
        if ("fast" !in tiers || "normal" !in tiers) return null
    }
    return when (val value = response.opt("value")) {
        "priority", "fast", "ultrafast" -> SpeedReading(true, value.toString())
        "normal", "" -> SpeedReading(false, value.toString())
        else -> null
    }
}

internal suspend fun HqApi.chatSpeed(owner: ChatModelOwner): SpeedReading? {
    if (profile != owner.profile || accountId != owner.account || owner.runtime.isBlank()) return null
    return speedReading(owner, rpc("config.get", obj("session_id" to owner.runtime, "key" to owner.speedKey)), true)
}

internal suspend fun HqApi.changeSpeed(owner: ChatModelOwner, before: SpeedReading, on: Boolean, current: () -> Boolean): SpeedReading {
    if (on == before.fast || !current() || chatSpeed(owner) != before || !current()) throw GatewayError(modelChanged)
    val params = obj("session_id" to owner.runtime, "key" to owner.speedKey, "value" to if (on) "fast" else "normal")
    if (!owner.canonical) params.put("scope", "session")
    val result = rpc("config.set", params)
    val expected = if (on) setOf("fast", "priority") else setOf("normal", "")
    fun uncertain(): Nothing = throw GatewayError("The gateway didn’t confirm Fast Mode. Reopen this chat to check its speed.")
    if (speedReading(owner, result, false)?.wireValue !in expected || !current()) uncertain()
    val actual = chatSpeed(owner) ?: uncertain()
    if (actual.wireValue !in expected || !current()) uncertain()
    return actual
}
