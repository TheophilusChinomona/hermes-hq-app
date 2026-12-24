package com.hqbot.android.work

import org.json.JSONObject
import java.text.Collator
import java.util.Locale

private val slug = Regex("[a-z0-9]+(?:[-_][a-z0-9]+)+")
private val word = Regex("[A-Za-z][A-Za-z0-9]*")
private val digits = Regex("[0-9]+")
private val abbreviations = setOf("ai", "api", "ap", "ci", "cpu", "crm", "csv", "dm", "dns", "gpu", "http",
    "id", "ios", "json", "kpi", "llm", "mcp", "os", "pdf", "pr", "qa", "rss", "seo", "sms", "sql", "ssh",
    "tts", "ui", "url", "ux")
private val platformNames = mapOf("ios" to "iOS", "macos" to "macOS", "iphone" to "iPhone", "ipad" to "iPad")

/** Match the iPhone directory without changing names in edits, receipts or schedule comparisons. */
internal class JobNames(jobs: List<JSONObject>) {
    private val casing = buildMap {
        for (job in jobs) {
            val title = masked(job.jobName)
            if (!slug.matches(title)) for (part in word.findAll(title)) {
                if (part.value.drop(1).any(Char::isUpperCase)) put(part.value.lowercase(Locale.ROOT), part.value)
            }
        }
    }
    private val labels = jobs.associateWith { job -> words(masked(job.jobName)) }
    fun label(job: JSONObject) = labels[job] ?: words(masked(job.jobName))

    private fun words(title: String): String {
        if (!slug.matches(title.trim())) return title
        return title.trim().split('-', '_').mapIndexed { index, token ->
            platformNames[token] ?: casing[token] ?: when {
                token in abbreviations -> token.uppercase(Locale.ROOT)
                index == 0 -> token.replaceFirstChar(Char::uppercaseChar)
                else -> token
            }
        }.joinToString(" ")
    }

    val sorted = run {
        val collator = Collator.getInstance().apply { strength = Collator.SECONDARY }
        // Keep “Batch 2” before “Batch 10” while preserving gateway order for equal titles.
        val keys = labels.mapValues { (_, value) -> digits.replace(value) { it.value.padStart(19, '0') } }
        jobs.sortedWith { a, b -> collator.compare(keys.getValue(a), keys.getValue(b)) }
    }
}
