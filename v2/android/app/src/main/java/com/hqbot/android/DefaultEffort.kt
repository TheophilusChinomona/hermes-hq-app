package com.hqbot.android

/** The words in Brain describe the Bot default. The chat picker separately checks
 * a model's advertised capabilities before offering per-conversation overrides. */
internal enum class DefaultEffort(val wire: String, val title: String, val detail: String) {
    OFF("none", "Off", "Answers straight away"),
    MINIMAL("minimal", "Minimal", "A moment’s thought"),
    LOW("low", "Low", "Thinks briefly"),
    MEDIUM("medium", "Medium", "Thinks it through"),
    HIGH("high", "High", "Thinks hard"),
    EXTRA_HIGH("xhigh", "Extra High", "Thinks very hard"),
    MAX("max", "Max", "As hard as it can"),
    ULTRA("ultra", "Ultra", "Goes all out");

    companion object {
        fun read(value: String): DefaultEffort? = when (val key = value.trim().lowercase()) {
            "false", "disabled", "off" -> OFF
            "" -> MEDIUM
            "extra_high", "extra-high" -> EXTRA_HIGH
            else -> entries.firstOrNull { it.wire == key }
        }
    }
}
