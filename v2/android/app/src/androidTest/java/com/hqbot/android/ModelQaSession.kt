package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*

/** One independent canonical chat. Edits must use an exact generation and advance the revision. */
internal class ModelQaSession(private val mobile: Boolean = false, private val normalOnReset: Boolean = false) {
    private var model = "cedar"
    private var effort = ""
    private var revision = 51L
    private var speed = "normal"
    private val seen = mutableSetOf<String>()
    private val review = "c4".repeat(32)
    private var pending = false
    var speedChanges = 0
        private set

    fun resume() = obj("session_id" to "rt", "stored_session_id" to "room", "profile" to "default",
        "execution_generation" to 2, "revision" to revision, "subscription_id" to "sub",
        "info" to obj("desktop_protocol" to "hermes-gateway-v1".takeUnless { mobile }, "profile_name" to "default",
            "model" to model, "provider" to "cove", (if (mobile) "reasoning_effort" else "reasoning") to effort),
        "messages" to JSONArray().put(obj("id" to "1", "row_id" to 1, "role" to "user",
            "content" to "Saved studio note")))

    fun mobile(input: JSONObject, change: String): JSONObject {
        check(mobile)
        val reset = change == "mobile reset"
        val reviewed = change == "mobile accept"
        val value = if (reset) "reset" else "grove --provider cove --session --reasoning high"
        val request = obj("session_id" to "rt", "key" to "model", "value" to value)
        if (reviewed) {
            check(pending)
            request.put("confirm_expensive_model", true)
        }
        modelQaExact(input, request)
        val receipt = obj("key" to "model", "value" to if (reset) "cedar" else "grove", "scope" to "session")
        if (change == "mobile review") {
            pending = true
            return receipt.put("confirm_required", true).put("confirm_message", "Grove may cost more on this plan.")
        }
        pending = false
        revision++
        model = if (reset) "cedar" else "grove"
        effort = if (reset) "" else "high"
        return receipt.put("confirm_required", false)
    }

    fun mutate(input: JSONObject, change: String): JSONObject {
        check(!mobile)
        val id = input.getString("request_id")
        check(id.isNotBlank() && seen.add(id))
        val reset = change == "reset model"
        val payload = if (reset) obj("model" to "reset") else
            modelQaPick("cove", "grove").put("reasoning", "high")
        if (change == "use model") {
            check(pending)
            payload.put("confirm", review)
        }
        modelQaExact(input, obj("request_id" to id, "session_id" to "rt", "operation" to "model",
            "expected_revision" to revision, "expected_generation" to 2, "payload" to payload))
        val receipt = obj("session_id" to "rt", "operation" to "model")
        if (change == "check model") {
            pending = true
            return receipt.put("status", "confirmation_required").put("confirm", review)
                .put("target_provider", "cove").put("target_model", "grove")
                .put("confirm_message", "Grove has a larger context window. It may cost more.")
        }
        pending = false
        revision++
        model = if (reset) "cedar" else "grove"
        effort = if (reset) "" else "high"
        if (reset && normalOnReset) speed = "normal"
        return receipt.put("revision", revision).put("model", model).put("provider", "cove")
    }

    fun readSpeed(input: JSONObject): JSONObject {
        check(model == "grove")
        modelQaExact(input, obj("session_id" to "rt", "key" to if (mobile) "fast" else "service_tier"))
        if (mobile) return obj("value" to speed)
        return obj("options" to JSONArray(listOf("normal", "fast")), "value" to speed)
    }

    fun saveSpeed(input: JSONObject, operation: String): JSONObject {
        check(model == "grove")
        val next = if (operation == "speed on") "fast" else "normal"
        check(next != speed)
        val expected = obj("session_id" to "rt", "key" to if (mobile) "fast" else "service_tier", "value" to next)
        if (mobile) expected.put("scope", "session")
        modelQaExact(input, expected)
        speed = next
        speedChanges++
        if (mobile) return obj("key" to "fast", "value" to speed)
        return obj("key" to "service_tier", "scope" to "session", "value" to if (speed == "fast") "priority" else speed)
    }
}

internal fun ModelQaWorkflows.restoreSpeed() {
    val live = ModelQaSession(normalOnReset = true)
    wire.session = live
    state { refreshChat() }
    until("ready to change models") { state { chat?.revision == 51L } }
    fun pick(first: Boolean) {
        openPicker("cedar")
        if (first) {
            searchModels("grove")
            icon("Favorite grove")
        } else {
            tap("Favorites")
            see("Last used · high effort · Fast Mode")
        }
        choose("grove", "cove")
        if (first) tap("High") else await(hasText("High") and isSelected())
        wire.expect("check model", "use model")
        tap("Apply")
        inDialog("Change model")
        until("updated model and reasoning") { state { chat?.model == ModelChoice("grove", "cove", "high") } }
    }
    fun reset() {
        wire.expect("reset model")
        tap("Use Bot default")
        until("reset to normal") {
            state { chat?.model?.model == "cedar" && loading[threadKey("default", "room")] != true }
        }
        chat()
    }
    pick(true)
    chat()
    openPicker("grove")
    val fast = hasContentDescription("Fast Mode") and isToggleable()
    wire.expect("speed on")
    tap(fast and isOff())
    inDialog("Turn on")
    await(fast and isOn())
    reset()
    relaunch()
    pick(false)
    contains("Restore Fast Mode?")
    inDialog("Keep current speed")
    chat()
    assertEquals(1, live.speedChanges)
    openPicker("grove")
    await(fast and isOff())
    reset()
    pick(false)
    contains("Restore Fast Mode?")
    assertEquals(1, live.speedChanges)
    wire.expect("speed on")
    inDialog("Use Fast Mode")
    until("restored speed") { live.speedChanges == 2 }
    chat()
    openPicker("grove")
    await(fast and isOn())
    tap("Favorites")
    tap("Clear favorites")
    inDialog("Cancel")
    see("Last used · high effort · Fast Mode")
    tap("Clear favorites")
    inDialog("Remove all")
    see("No models found")
    await(fast and isOn())
    dismissPicker()
    chat()
    checkOverride(null)
    assertEquals(emptyList<String>(), state { prefs.namesOf("modelStars") })
    assertEquals(2, live.speedChanges)
}

internal fun ModelQaWorkflows.mobileModel() {
    wire.session = ModelQaSession(mobile = true)
    state { refreshChat() }
    until("saved mobile chat") { state { chat?.revision == 51L && chat?.modelSession == false } }
    chat()
    openPicker("cedar")
    choose("grove", "cove")
    tap("High")
    wire.expect("mobile review")
    tap("Apply")
    contains("Grove may cost more")
    inDialog("Cancel")
    wire.verify()
    checkOverride(null)
    assertEquals("cedar", state { chat?.model?.model })
    wire.expect("mobile review", "mobile accept")
    tap("Apply")
    inDialog("Change model")
    until("saved mobile selection") { state { chat?.revision == 52L } }
    chat()
    assertEquals(ModelChoice("grove", "cove", "high"), state { chat?.model })
    checkOverride(null)
    openPicker("grove")
    val fast = hasContentDescription("Fast Mode") and isToggleable()
    await(fast).assertIsOff()
    wire.expect("speed on")
    tap(fast)
    inDialog("Turn on")
    await(fast and isOn())
    wire.expect("speed off")
    tap(fast)
    inDialog("Use normal speed")
    await(fast and isOff())
    wire.expect("mobile reset")
    tap("Use Bot default")
    until("restored saved Bot default") { state { chat?.revision == 53L } }
    chat()
    assertEquals("cedar", state { chat?.model?.model })
    checkOverride(null)
}

internal fun ModelQaWorkflows.sharedModel() {
    val live = ModelQaSession()
    wire.session = live
    state { refreshChat() }
    until("server-side model controls") { state { chat?.revision == 51L } }
    chat()
    openPicker("cedar")
    searchModels("shale")
    await(modelRow("shale", "cove")).assertIsNotEnabled()
    choose("fern", "cove")
    absent(hasText("Default effort"))
    choose("grove", "cove")
    absent(hasText("Medium"))
    tap("High")
    wire.expect("check model")
    tap("Apply")
    contains("Grove has a larger context window")
    inDialog("Cancel")
    wire.verify()
    checkOverride(null)
    assertEquals("cedar", state { chat?.model?.model })
    wire.expect("check model", "use model")
    tap("Apply")
    inDialog("Change model")
    until("updated model in saved snapshot") { state { chat?.revision == 52L } }
    chat()
    assertEquals(ModelChoice("grove", "cove", "high"), state { chat?.model })
    checkOverride(null)

    openPicker("grove")
    val fast = hasContentDescription("Fast Mode") and isToggleable()
    await(fast).assertIsOff()
    tap(fast)
    inDialog("Cancel")
    assertEquals(0, live.speedChanges)
    wire.expect("speed on")
    tap(fast)
    inDialog("Turn on")
    await(fast and isOn())
    assertEquals(1, live.speedChanges)
    dismissPicker()
    chat()
    state { refreshChat() }
    chat()
    openPicker("grove")
    await(fast and isOn())
    wire.expect("speed off")
    tap(fast)
    inDialog("Use normal speed")
    await(fast and isOff())
    wire.expect("reset model")
    tap("Use Bot default")
    until("restored saved Bot default") { state { chat?.revision == 53L } }
    chat()
    assertEquals("cedar", state { chat?.model?.model })
    assertEquals(2, live.speedChanges)
    checkOverride(null)
}
