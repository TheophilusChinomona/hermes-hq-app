package com.hqbot.android.support

import org.json.JSONObject

internal enum class ReportField(val label: String, val key: String) {
    Version("App version", "appVersion"),
    BuildNumber("Build number", "build"),
    AndroidApi("Android API level", "androidApi"),
    Engine("Gateway type", "engine"),
    Connection("Gateway connection", "gatewayConnected"),
}

// Keep the review boundary small. Unknown app labels and gateway names are never echoed.
private val versionPattern = Regex(
    """[0-9]{1,3}\.[0-9]{1,5}(?:\.[0-9]{1,6})?(?:-(?:alpha|beta|debug|dev|preview|rc)(?:[.-]?[0-9]{1,3})?)?""",
    RegexOption.IGNORE_CASE,
)

/** A single reading for this review. The clipboard and file both use the exact preview string. */
internal class SupportReport private constructor(
    val demo: Boolean,
    private val values: Map<ReportField, Any>,
) {
    companion object {
        fun snapshot(version: String, build: Int, engine: String, connected: Boolean, androidApi: Int) =
            SupportReport(false, buildMap {
                if (version.length <= 32 && versionPattern.matches(version)) put(ReportField.Version, version)
                if (build > 0) put(ReportField.BuildNumber, build)
                if (androidApi in 26..999) put(ReportField.AndroidApi, androidApi)
                when (engine.trim().lowercase()) {
                    "hermes" -> put(ReportField.Engine, "Hermes")
                    "openclaw", "open_claw", "claw" -> put(ReportField.Engine, "OpenClaw")
                }
                put(ReportField.Connection, connected)
            })

        fun example() = SupportReport(true, mapOf(
            ReportField.Version to "2.0-demo",
            ReportField.BuildNumber to 1,
            ReportField.AndroidApi to 35,
            ReportField.Engine to "Hermes",
            ReportField.Connection to false,
        ))
    }

    fun display(field: ReportField): String? = when (val value = values[field]) {
        true -> "Connected"
        false -> "Not connected"
        else -> value?.toString()
    }

    /** Null steps means the user left the optional field off. Invalid steps block both exports. */
    fun preview(selected: Set<ReportField>, steps: String? = null, events: List<LocalEvent> = emptyList()): String? {
        val report = JSONObject()
        for (field in ReportField.entries) {
            if (field in selected) values[field]?.let { report.put(field.key, it) }
        }
        if (events.isNotEmpty()) {
            report.put("events", org.json.JSONArray(events.takeLast(InteractionLog.LIMIT).map { it.code }))
        }
        if (steps != null) {
            val reviewed = if (demo) SAMPLE_STEPS else cleanSteps(steps) ?: return null
            report.put("steps", reviewed)
        }
        if (report.length() == 0) return null
        if (demo) report.put("demo", true)
        return report.toString(2)
    }
}

internal const val SAMPLE_STEPS = "Open chat. Tap Send. No reply."
internal const val STEP_LIMIT = 240

// Accept short phrases about the UI. An allowlist avoids guessing which unknown words
// are names, pasted message content, private hosts or credentials. Never export a partial step.
private val stepWords = """
    a about access add after again alert alerts all allow allowed aloud always an and android app
    appearance appears at attachment attachments audio back backup before blank bot bots build
    button by can cancel canceled cannot change changes chat chats check choose clear click clicked
    close closed closes closing color colors comes connect connected connecting connection
    continues conversation copy could crash crashes dark delayed delays denied device diagnostics
    dialog did disabled disappears disconnect disconnected disconnects display do does done double
    down draft drop drops duplicate edit empty enable enabled enter error every expected export
    fail failed fails favorites file files find finishes first flickers focus for freeze freezes
    from frozen gateway go goes grey guide had hangs happens has have hear help hide hit home hq i
    icon if in input install installed into is issue it jump keeps keyboard lag last later light
    link list load loading loads locked log login long loses lost loud menu message messages
    missing mode model models more move mute muted my network never new next no normal not nothing
    notification notifications of off offline old on once online only open opened opens option
    options or out page paste pause permission permissions phone photo picker play playing press
    pressed preview previous problem read received reconnect reconnecting record refresh reload
    remove reopening repeat repeatedly replies reply report reset respond responding response
    restart restore result results retry return returns review right rotate row same save saved
    screen scroll search second see select selected send sending sends sent session sessions set
    settings show shown shows sign silent size slow slowly sometimes sound speech spinner start
    started starting starts status stay stays still stop stopped stops stuck support switch
    switching sync tab tablet takes tap tapped tapping taps tasks text the theme then this time
    timeout to toggle tool tools try turn turns twice type unable unavailable up update updates use
    using version visible voice wait waiting website when while wifi will window with without work
    working works wrong
""".trim().split(Regex("""\s+""")).toSet()
private val stepPattern = Regex("""[A-Za-z]+(?:[,.!?]? [A-Za-z]+)*[.!?]?""")
private val stepSeparator = Regex("""[ \t\r\n]+""")

internal fun stepProblem(input: String): String? {
    if (input.length > STEP_LIMIT) return "Use up to $STEP_LIMIT characters."
    val text = input.replace(stepSeparator, " ").trim(' ')
    if (text.isEmpty()) return "Enter steps or turn them off."
    if (!stepPattern.matches(text)) return "Use words only. Leave a space after punctuation."
    val index = text.split(' ').indexOfFirst { it.trimEnd(',', '.', '!', '?').lowercase() !in stepWords }
    return if (index < 0) null else "Word ${index + 1} isn’t recognized. Try a screen name or an action."
}

internal fun cleanSteps(input: String): String? =
    if (stepProblem(input) == null) input.replace(stepSeparator, " ").trim(' ') else null
