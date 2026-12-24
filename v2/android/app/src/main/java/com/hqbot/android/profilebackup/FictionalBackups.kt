package com.hqbot.android.profilebackup

import org.json.JSONObject

internal val fictionalBots = linkedMapOf(
    "default" to "Otto", "ivy" to "Ivy", "wren" to "Wren", "herald" to "Herald", "juno" to "Juno",
)

internal enum class Example(val title: String, val detail: String) {
    Saved("Last demo export", "Use the selections from your most recent in-memory copy."),
    Update("Chat behavior", "Try a different personality and step limit."),
    Fewer("Fewer tool groups", "Replace the enabled groups with web only."),
    Clear("Empty tool list", "Review removing every enabled tool group."),
    Invalid("Invalid file", "See how an incompatible setting is rejected."),
}

internal enum class Outcome(val label: String) {
    Normal("Save normally"),
    Conflict("Another edit before saving"),
    Rejected("Hermes refuses the request"),
    Partial("Hermes saves only part"),
    Unconfirmed("Lose the confirmation"),
}

/** Created once per demo page. Nothing here has an HqApi, resolver or persistence
 * reference. Even the simulated successes pass through the real review and readback. */
internal class FictionalBackups : ConfigRequest {
    private val defaults = mapOf(
        Setting.Personality to PortableValue.Choice(""),
        Setting.Reasoning to PortableValue.Flag(false),
        Setting.Steps to PortableValue.Whole(90),
        Setting.Images to PortableValue.Choice("auto"),
        Setting.Compress to PortableValue.Flag(true),
        Setting.Recent to PortableValue.Whole(20),
        Setting.Tools to PortableValue.Groups(listOf("hermes-cli")),
    )

    private val records = fictionalBots.keys.mapIndexed { index, id ->
        val styles = listOf("concise", "creative", "teacher", "technical", "helpful")
        val extra = listOf("terminal", "memory", "files", "vision", "browser")
        id to (defaults + mapOf(
            Setting.Personality to PortableValue.Choice(styles[index]),
            Setting.Reasoning to PortableValue.Flag(index % 2 == 0),
            Setting.Steps to PortableValue.Whole(50 + index * 5),
            Setting.Recent to PortableValue.Whole(8 + index),
            Setting.Tools to PortableValue.Groups(listOf("hermes-cli", "web", extra[index])),
        ))
    }.toMap().toMutableMap()

    private var saved: ByteArray? = null
    val hasCopy get() = saved != null
    var next = Outcome.Normal

    suspend fun saveCopy(bytes: ByteArray, checkCurrent: suspend () -> Unit) {
        val safe = encodeSettings(decodeSettings(bytes).values)
        checkCurrent()
        saved = safe
    }

    fun open(example: Example): ByteArray = when (example) {
        Example.Saved -> saved?.copyOf() ?: fail(Problem.DocumentRead)
        Example.Update -> """{"display":{"personality":"noir"},"agent":{"max_turns":75}}""".encodeToByteArray()
        Example.Fewer -> """{"toolsets":["web"]}""".encodeToByteArray()
        Example.Clear -> """{"toolsets":[],"display":{"personality":"pirate"}}""".encodeToByteArray()
        Example.Invalid -> """{"toolsets":false}""".encodeToByteArray()
    }

    override suspend fun send(path: String, method: String, body: JSONObject?, profile: String): JSONObject {
        val current = records[profile] ?: fail(Problem.WrongBot)
        if (method == "GET" && body == null) {
            if (path == DEFAULTS) return settingsObject(defaults)
            check(path == CONFIG)
            if (next == Outcome.Conflict) {
                next = Outcome.Normal
                val before = current.getValue(Setting.Reasoning) as PortableValue.Flag
                records[profile] = current + (Setting.Reasoning to PortableValue.Flag(!before.on))
            }
            return settingsObject(records.getValue(profile))
        }

        check(path == CONFIG && method == "PUT" && body != null && body.length() == 1)
        val patch = projectSettings(body.getJSONObject("config"), fromFile = true)
        check(patch.skipped == 0 && patch.values.keys.all { it in current })
        val result = next
        next = Outcome.Normal
        if (result == Outcome.Rejected) return JSONObject().put("ok", false)
        val changes = if (result == Outcome.Partial) {
            patch.values.minus(patch.values.keys.last())
        } else patch.values
        records[profile] = current + changes
        return if (result == Outcome.Unconfirmed) JSONObject() else JSONObject().put("ok", true)
    }
}
