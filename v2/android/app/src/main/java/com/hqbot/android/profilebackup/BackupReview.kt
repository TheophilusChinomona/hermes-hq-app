package com.hqbot.android.profilebackup

// Never surface transport, provider, parser or document-picker exception text.
internal enum class Problem(val message: String) {
    WrongBot("The account or Bot changed. Reopen Backup & Reset for the current Bot."),
    ReadOnly("This Bot is read-only. You can still export settings."),
    Busy("A backup operation is already in progress."),
    InvalidFile("Choose a valid Hermes settings JSON file. Nothing was imported."),
    WrongFormat("This isn’t a supported Hermes settings file. Use the separate device backup for app preferences."),
    TooLarge("Choose a JSON file up to 2 MB."),
    NoPortableFields("This file has no supported, shareable Hermes settings."),
    DocumentRead("Couldn’t open that document. Choose an accessible JSON file."),
    DocumentCreate("Couldn’t open the system file picker. No copy was saved."),
    DocumentWrite("The file could not be verified. It may be empty or incomplete. Check it before using it."),
    GatewayRead("Couldn’t verify this Bot’s current settings. Check your connection and start a new review."),
    DefaultsRead("Hermes defaults are unavailable for this Bot. No changes were sent."),
    Stale("The settings changed or the review expired. No changes were sent. Review again."),
    EmptySelection("Choose at least one setting."),
    AccessConsent("Review and approve the access changes first."),
    ApprovalConsent("Confirm turning off approval prompts for this Bot."),
    RemovalConsent("Confirm the tool groups to remove separately."),
    ResetConsent("Confirm the reset for this Bot first."),
    Rejected("Hermes refused the request. Check the current settings before making another change."),
    Unconfirmed("The save couldn’t be confirmed. Some changes may have been applied. Check the current settings before starting again."),
}

internal class BackupFailure(val problem: Problem) : Exception(problem.message)
internal fun fail(problem: Problem): Nothing = throw BackupFailure(problem)

internal enum class Operation { Export, Import, Reset }

internal data class Change(
    val setting: Setting,
    val before: PortableValue?,
    val after: PortableValue,
) {
    private val from get() = (before as? PortableValue.Groups)?.names.orEmpty()
    private val to get() = (after as? PortableValue.Groups)?.names.orEmpty()
    val removed: List<String> get() = from - to.toSet()
    val added: List<String> get() = to - from.toSet()
    val clearsList: Boolean get() = setting.isList && from.isNotEmpty() && to.isEmpty()
    val disablesApprovals: Boolean get() = setting == Setting.ApprovalMode && after == PortableValue.Choice("off")
}

internal data class Consent(
    val access: Boolean = false,
    val remove: Boolean = false,
    val reset: Boolean = false,
    val withoutPrompts: Boolean = false,
)

/** A view of portable values, never the gateway response or a write capability. */
internal class Review(
    val operation: Operation,
    val rows: List<Change>,
    val skipped: Int,
    val unchanged: Int,
    val unavailable: Set<Setting>,
) {
    val fields get() = rows.mapTo(linkedSetOf()) { it.setting }

    fun requireConsent(selected: Set<Setting>, consent: Consent): List<Change> {
        val changes = rows.filter { it.setting in selected }
        if (changes.isEmpty() || changes.size != selected.size) fail(Problem.EmptySelection)
        if (operation != Operation.Export) {
            if (changes.any { it.setting.sensitive } && !consent.access) fail(Problem.AccessConsent)
            if (changes.any { it.disablesApprovals } && !consent.withoutPrompts) fail(Problem.ApprovalConsent)
            if (changes.any { it.removed.isNotEmpty() } && !consent.remove) fail(Problem.RemovalConsent)
            if (operation == Operation.Reset && !consent.reset) fail(Problem.ResetConsent)
        }
        return changes
    }
}

internal fun buildReview(
    operation: Operation,
    current: PortableSettings,
    source: PortableSettings = current,
): Review {
    val export = operation == Operation.Export
    val changes = mutableListOf<Change>()
    val unavailable = source.unavailable.toMutableSet()
    var skipped = source.skipped
    var unchanged = 0
    for (field in Setting.entries) {
        val after = source.values[field] ?: continue
        val before = current.values[field]
        when {
            export -> changes += Change(field, null, after)
            // GET /api/config includes effective defaults. Without a readable existing
            // leaf we can't reliably explain a replacement, especially for an array.
            before == null -> {
                skipped++
                unavailable += field
            }
            before == after -> unchanged++
            else -> changes += Change(field, before, after)
        }
    }
    return Review(operation, changes.toList(), skipped, unchanged, unavailable.toSet())
}

internal data class SaveReport(
    val confirmed: List<Setting>,
    val unconfirmed: List<Setting>,
    val unexpectedChanges: Boolean = false,
) {
    val complete get() = unconfirmed.isEmpty() && !unexpectedChanges
}
