package com.hqbot.android

import androidx.compose.ui.test.*
import com.hqbot.android.services.CHANGED
import com.hqbot.android.services.UNCONFIRMED
import org.junit.Assert.assertEquals

private fun MarketQaUi.printmaking() {
    row("Marketplace · 3")
    tap("Filters and sort")
    tap("Category")
    menuOption("Printmaking")
    row("Filters and sort", "Printmaking · Featured")
    tap("Filters and sort")
    row("Marketplace · 2")
    row("paper-loom", "Plugin · Certified · Printmaking")
    row("Paper folds", "Skill · Official · " + if (wire.bot == "default") "Installed" else "Printmaking")
    absent("Star chart")
}

private fun MarketQaUi.inspectLoom(sha: String) {
    row("Source", "https://catalog.example.test/paper-loom", "Sample studio")
    row("Tools", "list_prints")
    row("Requirements", "LOOM_FOLDER")
    tap("Inspect plugin", "inspect")
    row("Reviewed commit", sha)
    row("Requested permissions", "list_prints · Read print titles.")
    tap("Install and enable")
    review("Install this plugin?",
        "Run code from paper-loom for @${wire.bot}.\n\nCommit $sha\n\nlist_prints · Read print titles.")
}

private fun MarketQaUi.readFolds() {
    val bot = wire.bot
    val detail = if (bot == "default") "Maple’s sample uses linen." else "Ivy’s sample uses cotton."
    row("Paper folds", "Sample folding guide for @$bot.", "Printmaking · hub · Used 4 times")
    tap("Read skill instructions", "instructions:$bot")
    row("Fold along the grain. $detail")
    wire.settled()
}

// The lists load independently on every visit. Count both fresh reads before changing
// the Bot so that a response from a previous visit cannot satisfy this check.
private fun MarketQaUi.catalogRoot(owner: String, open: () -> Unit) {
    val plugins = wire.count("plugins:$owner")
    val skills = wire.count("skills:$owner")
    open()
    until { wire.count("plugins:$owner") > plugins && wire.count("skills:$owner") > skills }
    find(hasContentDescription("Choose Bot") and hasText("@$owner"))
}

private fun MarketQaUi.installedFolds(owner: String) {
    tap("Installed")
    row("Paper folds", "Sample folding guide for @$owner.", "Enabled · Printmaking")
}

internal fun MarketQaUi.catalogSkill() {
    catalogRoot("default") { openWork("marketplace") }
    installedFolds("default")
    tap("All")
    printmaking()
    tap("paper-loom")
    inspectLoom("a".repeat(40))
    confirm("Cancel")
    assertEquals(0, wire.count("install plugin"))
    catalogRoot("default") { back() }

    // Android exposes instructions only through an installed copy. Review Maple's existing
    // copy first and later open Ivy's real readback. Listing metadata is not a preview.
    tap("Paper folds")
    row("Source", "optional", "Sample studio")
    row("Tags", "paper, folding")
    row("Install identifier", "atelier/paper-folds")
    tap("Manage Paper folds")
    readFolds()
    back()
    row("Installed for @default")
    catalogRoot("default") { back() }
    installedFolds("default")
    catalogRoot("ivy") { selectBot("ivy") }
    tap("Installed")
    row("Browse All to install a skill or plugin.")
    tap("All")
    printmaking()
    tap("Paper folds")
    row("Install for @ivy")
    row("Install identifier", "atelier/paper-folds")
    fun reviewSkill() {
        tap("Install skill")
        review("Install Paper folds?", "Add atelier/paper-folds from optional to @ivy. Hermes will check the installation.")
    }
    reviewSkill()
    confirm("Install", "skills:ivy", "install skill", "running", "blocked")
    notice("Hermes blocked the installation. Review the scan on the gateway.")
    refresh("skills:ivy")
    row("Install for @ivy")
    reviewSkill()
    confirm("Install", "skills:ivy", "install skill", "running", "finished", "skills:ivy")
    notice("Skill installed for @ivy.")
    tap("Manage Paper folds")
    readFolds()
    back()
    row("Installed for @ivy")
    catalogRoot("ivy") { back() }
    installedFolds("ivy")
    catalogRoot("default") { selectBot("default") }
    installedFolds("default")
    assertOriginalState()
}

internal fun MarketQaUi.catalogPlugin() {
    catalogRoot("default") { search("marketplace", "Skills & Plugins", "extension catalog") }
    installedFolds("default")
    pin("marketplace", "Skills & Plugins")
    returnToChat()
    catalogRoot("default") { openPin() }
    installedFolds("default")
    catalogRoot("ivy") { selectBot("ivy") }
    tap("Installed")
    row("Browse All to install a skill or plugin.")
    tap("Plugins")
    row("Marketplace · 1")
    tap("paper-loom")
    inspectLoom("a".repeat(40))
    confirm("Install and enable", "inspect")
    notice(CHANGED)
    assertEquals(0, wire.count("install plugin"))
    refresh("plugins:ivy")
    inspectLoom("b".repeat(40))
    confirm("Install and enable", "inspect", "install plugin")
    notice("Hermes confirmed the change.")
    tap("Manage paper-loom")
    row("Installed for @ivy")
    row("Installed revision", "b".repeat(40))
    switch("Enable paper-loom", true)
    back()
    row("Installed for @ivy")
    catalogRoot("ivy") { back() }
    tap("Installed")
    row("paper-loom", "2.0 · Enabled", "Sample print titles for @ivy.")
    catalogRoot("default") { selectBot("default") }
    installedFolds("default")
    absent("paper-loom")
    assertOriginalState()
}

internal fun MarketQaUi.skillProtection() {
    openSetting("capabilities", "Capabilities")
    row("Paper tools for @default")
    selectBot("ivy")
    row("Paper tools for @ivy")
    tap("Skills")
    tap("Paper folds")
    readFolds()
    fun reviewLock() {
        tap("Protect from Bot edits")
        review("Lock Paper folds?", "Change whether @ivy can edit this skill.")
    }
    reviewLock()
    confirm("Cancel")
    assertEquals(0, wire.count("lock"))
    reviewLock()
    confirm("Lock", "skills:ivy", "lock", "skills:ivy")
    notice(UNCONFIRMED)
    refresh("skills:ivy")
    reviewLock()
    confirm("Lock", "skills:ivy", "lock", "skills:ivy")
    notice("Skill protection updated.")
    row("Unlock skill", "The Bot can’t edit this skill.")
    refresh("skills:ivy")
    item(hasText("Unlock skill") and isEnabled())
    absent("Uninstall skill")

    activate(switch("Enable Paper folds for @ivy", true))
    review("Disable Paper folds?", "Disable this skill for @ivy in new chats.")
    confirm("Disable", "skills:ivy", "disable", "skills:ivy")
    notice("Skill disabled for @ivy.")
    switch("Enable Paper folds for @ivy", false)
    tap("Unlock skill")
    review("Unlock Paper folds?")
    confirm("Unlock", "skills:ivy", "unlock", "skills:ivy")
    notice("Skill protection updated.")
    tap("Uninstall skill")
    review("Uninstall Paper folds?", "This removes the skill from @ivy. Existing chats keep their history.")
    confirm("Cancel")
    assertEquals(0, wire.count("uninstall"))
    tap("Uninstall skill")
    review("Uninstall Paper folds?")
    confirm("Uninstall", "skills:ivy", "uninstall", "running", "finished", "skills:ivy")
    notice("Skill uninstalled.")
    row("No matching skills. Browse the Marketplace to add one.")
    refresh("skills:ivy")
    row("No matching skills. Browse the Marketplace to add one.")
    selectBot("default")
    row("Paper tools for @default")
    returnToChat()
    search("capabilities", "Capabilities", "toolsets")
    row("Paper tools for @default")
    tap("Skills")
    row("Paper folds", "Enabled · Printmaking", "Sample folding guide for @default.")
    assertOriginalState()
}
