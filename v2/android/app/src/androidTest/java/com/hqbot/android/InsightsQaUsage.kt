package com.hqbot.android

import androidx.compose.ui.test.*
import org.json.JSONArray
import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Currency

private data class InsightsDailyReading(val age: Long, val input: Int, val output: Int, val sessions: Int, val cents: Int)

private val mapleUsage = listOf(
    InsightsDailyReading(1, 90, 10, 5, 125), InsightsDailyReading(4, 200, 40, 1, 200), InsightsDailyReading(14, 100, 50, 1, 100),
    InsightsDailyReading(53, 395, 100, 3, 300), InsightsDailyReading(142, 220, 80, 1, 210)
)
private val ivyUsage = listOf(
    InsightsDailyReading(1, 25, 15, 6, 50), InsightsDailyReading(4, 95, 25, 2, 80), InsightsDailyReading(14, 320, 35, 3, 250),
    InsightsDailyReading(53, 145, 60, 2, 145), InsightsDailyReading(142, 600, 40, 3, 355)
)
private fun date(age: Long) = LocalDate.of(2026, 5, 24).minusDays(age)
private fun count(number: Int) = NumberFormat.getIntegerInstance().format(number)
private fun cost(cents: Int) = NumberFormat.getCurrencyInstance().apply {
    currency = Currency.getInstance("USD")
    maximumFractionDigits = 2
}.format(cents / 100.0)

private fun InsightsQaGateway.report(profile: String, days: Int, returnedOwner: String = profile, period: Int = days) {
    get("/api/analytics/usage", profile, "days" to days.toString()) {
        val rows = (if (profile == "ivy") ivyUsage else mapleUsage).filter { it.age < days }
        val input = rows.sumOf { it.input }
        val output = rows.sumOf { it.output }
        val sessions = rows.sumOf { it.sessions }
        val price = rows.sumOf { it.cents } / 100.0
        val skill = if (profile == "ivy") obj("total_count" to 5) else obj("view_count" to 2, "manage_count" to 1)
        obj("period_days" to period, "profile" to returnedOwner,
            "totals" to obj("total_input" to input, "total_output" to output, "total_sessions" to sessions,
                "cache_read_tokens" to 31, "cache_write_tokens" to 13, "total_estimated_cost" to price),
            "daily" to JSONArray(rows.map { row ->
                obj("day" to date(row.age).toString(), "input_tokens" to row.input, "output_tokens" to row.output,
                    "sessions" to row.sessions, "estimated_cost" to row.cents / 100.0)
            }),
            "by_model" to JSONArray().put(obj("model" to "Paper crane", "input_tokens" to input,
                "output_tokens" to output, "estimated_cost" to price, "sessions" to sessions)),
            "skills" to obj("top_skills" to JSONArray().put(skill.put("skill", "Binding guide"))))
    }
}

private fun InsightsQaGateway.both(days: Int) {
    report("default", days)
    report("ivy", days)
}

// Independent sums for the fictional ledger above, following native HQ's Hermes
// input + output convention. Neither cache counter contributes to the headline.
private data class InsightsDailyPeak(
    val age: Long, val tokens: Int, val sessions: Int, val cents: Int, val input: Int,
    val mapleTokens: Int, val mapleSessions: Int, val mapleCents: Int,
)
private data class InsightsUsagePeriod(val days: Int, val tokens: Int, val sessions: Int, val cents: Int, val peak: InsightsDailyPeak)
private val periods = listOf(
    InsightsUsagePeriod(7, 500, 14, 455, InsightsDailyPeak(4, 360, 3, 280, 295, 240, 1, 200)),
    InsightsUsagePeriod(30, 1005, 18, 805, InsightsDailyPeak(14, 505, 4, 350, 420, 150, 1, 100)),
    InsightsUsagePeriod(90, 1705, 23, 1250, InsightsDailyPeak(53, 700, 5, 445, 540, 495, 3, 300)),
    InsightsUsagePeriod(365, 2645, 27, 1815, InsightsDailyPeak(142, 940, 4, 565, 820, 300, 1, 210))
)
private val sessionPeak = InsightsDailyPeak(1, 140, 11, 175, 115, 100, 5, 125)

private fun bar(day: InsightsDailyPeak, sessions: Boolean = false) = hasContentDescription(date(day.age).toString() +
    ", " + if (sessions) count(day.sessions) + " sessions" else count(day.tokens) + " tokens")

private fun InsightsQaFlows.inspectDay(day: InsightsDailyPeak, sessions: Boolean = false) {
    row("Busiest day")
    row(date(day.age).format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM)))
    if (!sessions) row("Input " + count(day.input) + "  ·  Output " + count(day.tokens - day.input))
    item(hasTestTag("usage.chart"))
    item(bar(day, sessions) and isSelected(), hasTestTag("usage.chart"))
    item(hasTestTag("usage.day")).performClick()
    fun detail(tokens: Int, n: Int, cents: Int) = count(tokens) + " tokens · " + count(n) + " sessions · " + cost(cents)
    await(dialog and hasText(detail(day.tokens, day.sessions, day.cents))).performScrollTo().assertIsDisplayed()
    val maple = listOf("Maple", detail(day.mapleTokens, day.mapleSessions, day.mapleCents))
    val ivy = listOf("Ivy", detail(day.tokens - day.mapleTokens, day.sessions - day.mapleSessions, day.cents - day.mapleCents))
    val mapleFirst = if (sessions) day.mapleSessions * 2 > day.sessions else day.mapleTokens * 2 > day.tokens
    val order = if (mapleFirst) maple + ivy else ivy + maple
    // The dialog is one column of alternating Bot and value labels. Matching the
    // values as a set would miss swapped owners or sorting by the wrong metric.
    val labels = order.map { hasText(it) }.reduce { left, right -> left or right }
    val rows = ui.onAllNodes(dialog and labels)
    rows.assertCountEquals(order.size)
    order.forEachIndexed { index, text ->
        rows[index].performScrollTo().assertTextContains(text).assertIsDisplayed()
    }
    click(dialog and action("Done"))
}

private fun InsightsQaFlows.inspectPeriod(window: InsightsUsagePeriod) {
    row("Usage · 2 of 2 Bots")
    row(count(window.tokens))
    row(cost(window.cents))
    row(count(window.sessions))
    row("Cache reads")
    row(count(62))
    row("Cache writes")
    row(count(26))
    item(hasTestTag("usage.chart"))
    val chart = hasTestTag("usage.chart")
    for (day in periods.filter { it.days <= window.days }.map { it.peak } + sessionPeak) {
        item(bar(day), chart)
    }
    inspectDay(window.peak)
    item(hasText("Sessions") and hasAnyAncestor(hasTestTag("usage.metric"))).performClick()
    inspectDay(sessionPeak, sessions = true)
    item(hasTestTag("usage.chart"))
    item(bar(window.peak, sessions = true), chart).performClick()
    row("Selected day")
    item(bar(window.peak, sessions = true) and isSelected(), chart)
    choose("Show busiest day")
    row("Busiest day")
    item(bar(sessionPeak, sessions = true) and isSelected(), chart)
    row("Paper crane")
    row(count(window.tokens) + " tokens")
    row("Binding guide")
    row(count(8) + " uses")
    wire.settled()
}

internal fun InsightsQaFlows.usage() {
    val page = InsightsQaPage.TOTALS
    if (wire.scenario == InsightsQaCase.PARTIAL) {
        wire.report("default", 30, returnedOwner = "ivy")
        wire.report("ivy", 30, period = 7)
        search(page)
        shown("This gateway didn’t return a usage report for the selected period.")
        absent(hasTestTag("usage.chart"))
        wire.report("default", 30, returnedOwner = "ivy")
        wire.report("ivy", 30)
        tap("Retry")
        row("Usage · 1 of 2 Bots")
        val warning = "Some Bots didn’t report usage. Totals include available reports."
        row(warning)
        row(count(515))
        row(count(355) + " tokens")
        wire.both(30)
        icon("Refresh usage")
        row("Usage · 2 of 2 Bots")
        row(count(1005))
        absent(hasText(warning))
        wire.report("ivy", 30)
        tap("Ivy")
        row("Usage · 1 of 1 Bots")
        row(count(515))
        absent(hasText(warning))
        item(hasTestTag("usage.day")).performClick()
        await(dialog and hasText("Ivy")).assertExists()
        absent(dialog and hasText("Maple"))
        click(dialog and action("Done"))
        return
    }
    wire.both(30)
    more(page)
    row("Usage · 2 of 2 Bots")
    row(count(1005))
    pin(page)
    wire.both(30)
    openPin()
    inspectPeriod(periods.single { it.days == 30 })
    for (window in periods.filter { it.days != 30 }) {
        wire.both(window.days)
        tap(if (window.days == 365) "Year" else window.days.toString() + " days")
        inspectPeriod(window)
    }
}
