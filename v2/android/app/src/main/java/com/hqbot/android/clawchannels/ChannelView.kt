package com.hqbot.android.clawchannels

internal enum class ChannelWork(val text: String) {
    Status("Refreshing channel status…"),
    Settings("Loading channel configuration…"),
    Verify("Verifying the selected channels…"),
    Check("Checking connections…"),
}

internal enum class ChannelNotice(val text: String, val error: Boolean = true) {
    Access("Channel access changed. Check the current gateway, agent and permissions."),
    Offline("Couldn’t refresh channels. Check the gateway connection and try again."),
    Incomplete("Channel status is unavailable. Refresh to request the latest information."),
    TimedOut("OpenClaw took too long to respond. Refresh status to try again."),
    Settings("Configuration is unavailable. Check your access or try again."),
    MissingChannel("This channel is no longer available."),
    MissingAccount("This account is no longer available. Choose an account to see its details."),
    Expired("The review expired. Review the check again to continue."),
    Changed("The selected channels or accounts changed. Review the latest status before checking again."),
    NotSent("Couldn’t verify the selected channels. Refresh status before reviewing another check."),
    Unconfirmed("The gateway didn’t confirm the check. Refresh status to see the latest information."),
    PartialCheck("The gateway returned only part of the check. Refresh status to see the latest information."),
    NoResult("Status refreshed. The gateway didn’t report a check result.", false),
    Attention("Check finished. Review the reported connection issues."),
    Passed("Check finished. The reported checks passed.", false),
}

internal class ChannelReview(
    val snapshot: ChannelSnapshot,
    val target: ChannelRow?,
    val openedAt: Long,
) {
    val rows get() = if (target == null) snapshot.connected else listOf(target)
}

internal data class ChannelSelection(val channelId: String, val accountId: String? = null)

internal data class ChannelView(
    val snapshot: ChannelSnapshot? = null,
    val selection: ChannelSelection? = null,
    val inspecting: Boolean = false,
    val settings: ChannelSettings? = null,
    val review: ChannelReview? = null,
    val work: ChannelWork? = null,
    val notice: ChannelNotice? = null,
    val stale: Boolean = false,
) {
    val busy get() = work != null
    val channel get() = snapshot?.get(selection?.channelId)
    val account get() = channel?.accounts?.firstOrNull { it.id == selection?.accountId }
    val atRoot get() = selection == null && review == null
    val interactive get() = !busy && review == null
    val mayInspect get() = !stale && interactive && channel != null

    fun mayReview(owner: ChannelOwner, row: ChannelRow?): Boolean {
        if (!owner.mayCheck || !interactive || inspecting || stale || selection?.accountId != null) return false
        if (row == null) return selection == null && snapshot?.canCheckAll == true
        return channel === row && !row.incomplete &&
            (row.inUse || row.facts.configured != null || row.accounts.isNotEmpty())
    }

    fun refreshed(result: ChannelSnapshot, message: ChannelNotice? = null): ChannelView {
        val selected = result[selection?.channelId]
        val sameAccount = selected?.accounts?.any { it.id == selection?.accountId } == true
        val next = when {
            selected == null -> null
            sameAccount || selection?.accountId == null -> selection
            else -> ChannelSelection(selected.id)
        }
        val notice = message ?: when {
            selection != null && selected == null -> ChannelNotice.MissingChannel
            selection?.accountId != null && !sameAccount -> ChannelNotice.MissingAccount
            else -> null
        }
        return ChannelView(snapshot = result, selection = next, notice = notice)
    }
}

internal fun ChannelSnapshot.outcome(review: ChannelReview): ChannelNotice {
    if (partial || warnings > 0) return ChannelNotice.PartialCheck
    val checked = review.rows.map { before ->
        val after = get(before.id) ?: return ChannelNotice.PartialCheck
        val ids = after.accounts.mapTo(mutableSetOf()) { it.id }
        if (after.incomplete || before.accounts.any { it.id !in ids }) return ChannelNotice.PartialCheck
        after
    }
    if (checked.any { it.needsAttention } || (review.target == null && issues.isNotEmpty())) return ChannelNotice.Attention
    if (checked.none { row -> row.facts.probePassed == true || row.accounts.any { it.facts.probePassed == true } })
        return ChannelNotice.NoResult
    val allPassed = checked.all { row ->
        row.facts.probePassed == true ||
            (row.accounts.isNotEmpty() && row.accounts.all { it.facts.probePassed == true })
    }
    return if (allPassed) ChannelNotice.Passed else ChannelNotice.PartialCheck
}
