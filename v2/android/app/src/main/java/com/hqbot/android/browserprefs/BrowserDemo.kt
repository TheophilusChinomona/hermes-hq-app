package com.hqbot.android.browserprefs

import java.time.Instant

// Simulation edits have no representation in BrowserGateway. This model lives for one page visit.
internal enum class DemoEdit : BrowserEdit {
    OWN, COPY, REFRESH_COPY, WINDOW, CLOUD, ALL_ON, ALL_OFF, RESOLVE_OVERRIDE, TRANSFER,
    OLDER_ADD_ON, CURRENT_ADD_ON, RESET,
}

internal class BrowserDemo(private val now: () -> Long = { Instant.now().epochSecond }) : BrowserPreferences {
    companion object {
        val bots = listOf("Otto", "Ivy", "Herald", "Wren", "Juno")

        fun initialBot(current: String) = bots.firstOrNull { it.equals(current, ignoreCase = true) } ?: bots.first()
    }

    private data class Entry(val choice: BrowserChoice, val policy: BrowserPolicy)

    private val current = BrowserAddOn(AddOnState.READY, choice = true, cloud = true, allBots = true)
    private var addOn = current
    private var useForAll = false
    private var skipped = emptyList<String>()
    private val entries = mutableMapOf<String, Entry>()

    init { reset() }

    private fun reset() {
        addOn = current
        useForAll = false
        skipped = emptyList()
        val local = BrowserPolicy(
            realProfile = false, privateUrls = false, localRouting = true, otherToolsPrivateUrls = false,
            hasAddress = true, provider = Provider.LOCAL, lightpanda = false,
            supported = Restriction.entries.toSet(),
        )
        entries["Otto"] = Entry(
            BrowserChoice(BrowserKind.OWN, changeable = true, normalWindow = false),
            local.copy(realProfile = true, privateUrls = true),
        )
        entries["Ivy"] = Entry(
            BrowserChoice(BrowserKind.COPY, changeable = true, normalWindow = true, copiedAt = now() - 172800),
            local.copy(otherToolsPrivateUrls = true),
        )
        entries["Herald"] = Entry(
            BrowserChoice(BrowserKind.NO_BROWSER),
            local.copy(hasAddress = false, readOnly = true, supported = emptySet()),
        )
        entries["Wren"] = Entry(
            BrowserChoice(BrowserKind.CLOUD),
            local.copy(hasAddress = false, provider = Provider.BROWSER_USE, localRouting = false),
        )
        entries["Juno"] = Entry(
            BrowserChoice(BrowserKind.REAL, canTakeOver = true),
            local.copy(realProfile = true, hasAddress = false, lightpanda = true, blocker = ProfileBlock.NO_PROFILE),
        )
    }

    override suspend fun read(bot: String): BrowserReport {
        val entry = entries.getValue(bot)
        return BrowserReport(
            bot, addOn, entry.choice.takeIf { addOn.canReadChoice },
            if (addOn.canReadCloud) CloudReport(true, useForAll, skipped) else null,
            entry.policy,
        )
    }

    override suspend fun restrict(bot: String, change: Restriction): Boolean {
        if (!read(bot).permits(change)) return false
        val entry = entries.getValue(bot)
        entries[bot] = when (change) {
            Restriction.STOP_REAL_PROFILE -> entry.copy(
                policy = entry.policy.copy(realProfile = false, blocker = null),
                choice = if (entry.choice.kind == BrowserKind.REAL) {
                    BrowserChoice(BrowserKind.RELEASED, canTakeOver = true)
                } else entry.choice,
            )
            Restriction.RESTRICT_PRIVATE_URLS -> entry.copy(policy = entry.policy.copy(privateUrls = false))
        }
        return true
    }

    private fun Entry.switchTo(kind: BrowserKind): Entry {
        val cloud = kind == BrowserKind.CLOUD
        return Entry(
            choice = BrowserChoice(
                kind, changeable = !cloud, normalWindow = if (cloud) null else choice.normalWindow ?: false,
                copiedAt = if (kind == BrowserKind.COPY) now() else null,
            ),
            policy = policy.copy(hasAddress = !cloud, provider = if (cloud) Provider.BROWSER_USE else Provider.LOCAL),
        )
    }

    suspend fun preview(reviewed: BrowserReport, edit: DemoEdit): SaveResult {
        val bot = reviewed.bot
        val before = read(bot)
        if (before != reviewed || edit !in before.demoOptions()) return SaveResult(SaveStatus.CHANGED, before)
        val entry = entries.getValue(bot)
        when (edit) {
            DemoEdit.OWN -> entries[bot] = entry.switchTo(BrowserKind.OWN)
            DemoEdit.COPY, DemoEdit.REFRESH_COPY -> entries[bot] = entry.switchTo(BrowserKind.COPY)
            DemoEdit.CLOUD -> entries[bot] = entry.switchTo(BrowserKind.CLOUD)
            DemoEdit.WINDOW -> entries[bot] = entry.copy(
                choice = entry.choice.copy(normalWindow = entry.choice.normalWindow != true),
            )
            DemoEdit.RESOLVE_OVERRIDE -> entries[bot] = entry.copy(
                choice = BrowserChoice(BrowserKind.REAL, canTakeOver = true),
                policy = entry.policy.copy(hasAddress = false),
            )
            DemoEdit.TRANSFER -> entries[bot] = entry.switchTo(BrowserKind.OWN).let {
                it.copy(policy = it.policy.copy(realProfile = false, blocker = null))
            }
            DemoEdit.ALL_ON, DemoEdit.ALL_OFF -> {
                useForAll = edit == DemoEdit.ALL_ON
                skipped = if (useForAll) bots.filter { !entries.getValue(it).choice.demoEligible } else emptyList()
                for (id in bots) {
                    val existing = entries.getValue(id)
                    if (useForAll && id !in skipped) entries[id] = existing.switchTo(BrowserKind.CLOUD)
                    if (!useForAll && existing.choice.kind == BrowserKind.CLOUD) {
                        entries[id] = existing.switchTo(BrowserKind.OWN)
                    }
                }
            }
            DemoEdit.OLDER_ADD_ON -> addOn = BrowserAddOn(AddOnState.UPDATE)
            DemoEdit.CURRENT_ADD_ON -> addOn = current
            DemoEdit.RESET -> reset()
        }
        return SaveResult(SaveStatus.VERIFIED, read(bot))
    }
}

private val BrowserChoice.demoEligible get() = localChrome || kind == BrowserKind.CLOUD

internal fun BrowserReport.demoOptions(): Set<DemoEdit> = buildSet {
    add(DemoEdit.RESET)
    if (addOn.state != AddOnState.READY) {
        add(DemoEdit.CURRENT_ADD_ON)
        return@buildSet
    }
    add(DemoEdit.OLDER_ADD_ON)
    if (cloud?.configured == true && addOn.allBots) {
        add(if (cloud.all == true) DemoEdit.ALL_OFF else DemoEdit.ALL_ON)
    }
    val c = choice ?: return@buildSet
    if (c.canTakeOver) add(DemoEdit.TRANSFER)
    if (!c.demoEligible) return@buildSet
    if (c.kind != BrowserKind.OWN) add(DemoEdit.OWN)
    if (c.localChrome && c.changeable) {
        add(DemoEdit.WINDOW)
        add(if (c.kind == BrowserKind.COPY) DemoEdit.REFRESH_COPY else DemoEdit.COPY)
        if (cloud?.configured == true) add(DemoEdit.CLOUD)
        if (policy?.realProfile == true && fixedBrowser) add(DemoEdit.RESOLVE_OVERRIDE)
    }
}
