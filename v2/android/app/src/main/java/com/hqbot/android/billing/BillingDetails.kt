package com.hqbot.android.billing

import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.math.BigDecimal

@Composable
internal fun AccountDetails(info: BillingAccount, now: Long, folds: BillingFolds) {
    when (info.state) {
        NousState.FreeTier -> {
            BillingStatus("Free tier", "This gateway uses the Nous free tier" +
                (info.freeModel?.let { " with $it" } ?: "") + ". There’s no billing account or balance to show.")
            return
        }
        NousState.SignedOut -> {
            BillingStatus("Signed out of Nous",
                "Check the Nous connection on this gateway. You can still review limits from other providers.")
            return
        }
        else -> Unit
    }

    val credits = info.currentCredits(now)
    val sub = info.subscription
    val expired = credits?.renewal?.let { it <= now } == true || sub?.cycleEnds?.let { it <= now } == true
    val renewal = if (expired || sub?.cancelling == true || sub?.nextTier != null) null
        else credits?.renewal?.let { localTime(it) } ?: credits?.renewalLabel
    val subscriptionType = info.paid?.let { if (it) "Paid" else "Free" }
    val title = joined(info.organization, info.planName)
        ?: if (info.state == NousState.CreditsOnly) "Nous credits" else "Signed in to Nous"
    Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Text(title, style = MaterialTheme.typography.titleMedium)
        val summary = joined(subscriptionType, credits?.status, renewal?.let { "Renews $it" })
        if (summary != null) Text(summary, style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant)
        Balances(credits?.available, info.balance)
    }
    if (expired) BillingNote("The last reported period has ended. Refresh for the current allowance.")
    if (!expired && sub?.cancelling == true) {
        val last = sub.cancellationAt?.let { localTime(it) } ?: sub.cancellationLabel ?: sub.cycleEnds?.let { localTime(it) }
        BillingNote(if (last == null) "Cancellation scheduled for the end of the billing period."
            else "Cancellation scheduled for $last.")
    } else if (!expired && sub?.nextTier != null) {
        val change = sub.changesAt?.let { localTime(it) } ?: sub.changesLabel
        BillingNote("Plan change scheduled to ${sub.nextTier}" + (change?.let { " on $it" } ?: "") + ".")
    }
    if (credits != null && (credits.allowance != null || credits.topUp != null)) {
        BillingRule()
        credits.allowance?.let { bar ->
            val detail = joined(bar.left?.let { percentLeft(it) + " left" }, bar.spent?.let { it.money() + " spent" })
            BillingMeter("Plan allowance", remainingText(bar), bar.left, detail, low = (bar.left ?: 1.0) <= 0.1)
        }
        credits.topUp?.let { BillingFact("Top-up", remainingText(it)) }
    }
    if (info.state == NousState.CreditsOnly) {
        BillingNote("Hermes reported credits without account or subscription details.")
        return
    }
    BillingRule()
    BillingDisclosure(folds, "subscription", "Account and subscription",
        joined(info.context, info.role, sub?.monthlyPrice?.let { it.money() + " per month" }), Icons.Outlined.ManageAccounts) {
        BillingNote("Hermes reports the gateway’s Nous account. Other Bots on this gateway may share it.")
        BillingFact("Account", info.organization ?: "Signed in to Nous")
        BillingFact("Account type", info.context)
        BillingFact("Role", info.role)
        BillingFact("Plan", info.planName)
        BillingFact("Plan type", subscriptionType)
        BillingFact("Status", credits?.status)
        BillingFact("Monthly price", sub?.monthlyPrice?.money())
        BillingFact("Monthly credits", sub?.monthlyCredits?.countText())
        if (!expired) {
            BillingFact("Credits remaining", sub?.remaining?.countText())
            BillingFact(if (sub?.cancelling == true) "Period ends" else "Billing cycle ends",
                sub?.cycleEnds?.let { localTime(it) })
        }
        if (info.missingSubscription != null) BillingNote(info.missingSubscription.explanation("subscription details"))
        if (info.missingBilling != null) BillingNote(info.missingBilling.explanation("account balance"))
        if (info.balance == null && info.missingBilling == null) BillingNote("Nous didn’t report an account balance.")
        if (info.planName == null && info.paid == null && info.missingSubscription == null) {
            BillingNote("No plan information was reported.")
        }
    }
    if (info.cap != null || info.reload != null || info.keepGoing != null) {
        val cap = info.cap
        val reload = info.reload
        BillingRule()
        BillingDisclosure(folds, "spending", "Spending settings",
            joined(cap?.spent?.let { it.money() + " spent this month" },
                reload?.let { if (it.enabled) "Auto reload on" else "Auto reload off" }), Icons.Outlined.Tune) {
            BillingFact("Spent this month", cap?.spent?.money())
            BillingFact(if (cap?.defaultCap == true) "Default monthly limit" else "Monthly limit", cap?.limit?.money())
            BillingFact("Auto reload", reload?.let { if (it.enabled) "On" else "Off" })
            BillingFact("Reload below", reload?.threshold?.money())
            BillingFact("Reload to", reload?.target?.money())
            BillingFact("Keep going on credits", info.keepGoing?.let { if (it) "On" else "Off" })
            BillingNote("These are the settings reported by Nous. Billing is read-only here.")
        }
    }
    if (info.invoices.isNotEmpty()) {
        BillingRule()
        BillingDisclosure(folds, "invoices", "Invoices", icon = Icons.Outlined.ReceiptLong) {
            info.invoices.forEachIndexed { index, row ->
                BillingFact(joined(row.date ?: "Invoice ${index + 1}", row.status) ?: "Invoice", row.total.money())
            }
        }
    }
}

private fun remainingText(bar: CreditBar): String =
    bar.remaining.money() + (bar.total?.let { " of " + it.money() } ?: "") + " left"

@Composable
private fun Balances(available: BigDecimal?, balance: BigDecimal?) {
    if (available == null && balance == null) return
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val together = maxWidth >= 288.dp * LocalDensity.current.fontScale &&
            listOfNotNull(available, balance).all { it.money().length <= 10 }
        if (available != null && balance != null && together) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Amount("Available credits", available, "billing.available", Modifier.weight(1f))
                Amount("Account balance", balance, "billing.balance", Modifier.weight(1f))
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (available != null) Amount("Available credits", available, "billing.available")
                if (balance != null) Amount("Account balance", balance, "billing.balance")
            }
        }
    }
}

@Composable
private fun Amount(label: String, amount: BigDecimal, tag: String, modifier: Modifier = Modifier) {
    Column(modifier.testTag(tag).semantics(mergeDescendants = true) {}) {
        Text(label, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(amount.money(), style = MaterialTheme.typography.headlineSmall,
            color = if (amount.signum() < 0) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
internal fun LimitDetails(group: ProviderLimits, now: Long, folds: BillingFolds, id: String) {
    val primary = group.primary
    val title = joined(group.name, group.account, group.plan) ?: group.name
    val label = if (group.current) "$title · Current provider" else title
    val hasDetails = group.windows.size > 1 || group.shares.isNotEmpty() ||
        (primary != null && primary.left > 0 && primary.pace(now) != null)
    if (hasDetails) {
        val detail = joined(
            if (group.windows.size > 1) "${group.windows.size} allowances" else null,
            if (group.shares.isNotEmpty()) "Model shares" else null,
        )
        BillingAction(label, detail ?: "Usage pace", expanded = folds.expanded(id)) { folds.toggle(id) }
    } else {
        Text(label, Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 12.dp, bottom = 4.dp),
            style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Medium)
    }
    val expanded = hasDetails && folds.expanded(id)
    val visible = if (expanded) group.windows else listOfNotNull(primary)
    visible.forEach { window ->
        val low = window.left <= group.lowAt
        val state = when {
            window.left == 0.0 -> "Used up"
            low -> "Very low"
            window.left <= group.warnAt -> "Low"
            else -> null
        }
        val reset = window.resetsAt?.let { "Resets in ${timeLeft(it - now)} · ${localTime(it)}" }
        val pace = if (expanded && window.left > 0) window.pace(now) else null
        BillingMeter(
            title = window.title + if (window.modelOnly) " · Model limit" else "",
            reading = percentLeft(window.left, group.precision) + " left",
            fraction = window.left, detail = joined(state, reset, pace),
            low = low, warning = window.left <= group.warnAt,
        )
    }
    if (group.windows.isEmpty() && group.notices.isEmpty()) BillingNote("No current allowance reported.")
    group.notices.forEach { notice ->
        BillingNote(notice.message + (notice.resetsAt?.let { " · Resets in ${timeLeft(it - now)} · ${localTime(it)}" } ?: ""))
    }
    if (group.creditsPay == true && group.windows.any { it.left == 0.0 }) {
        val exhausted = group.windows.first { it.left == 0.0 }
        BillingNote("${exhausted.title} has no allowance left. Extra usage for this limit draws on credits.")
    }
    if (expanded && group.shares.isNotEmpty()) {
        BillingRule()
        BillingNote("Share of usage so far")
        group.shares.forEach { share -> BillingFact(share.model, percentLeft(share.percent / 100, 1)) }
    }
}

@Composable
internal fun CloudDetails(cloud: CloudSnapshot, folds: BillingFolds) {
    if (cloud.signedIn == false) {
        BillingStatus("Cloud signed out", "This gateway has no signed-in Cloud account.", Icons.Outlined.CloudOff)
        return
    }
    if (cloud.stale) BillingNote("The gateway returned a saved Cloud list. Machine status may have changed.")
    BillingFact("Cloud account", cloud.organization)
    BillingFact("Cloud plan", cloud.plan)
    BillingFact("Cloud status", cloud.status)
    BillingFact("Cloud balance", cloud.balance?.money())
    if (cloud.partial) BillingNote("The gateway returned an incomplete machine list.")
    if (cloud.machines.isEmpty()) {
        if (cloud.signedIn == true) BillingFact("Cloud connection", "Signed in")
        if (!cloud.partial) BillingNote("No Cloud machines reported by this gateway.")
        return
    }
    cloud.machines.forEachIndexed { index, machine ->
        if (index > 0 || cloud.plan != null || cloud.balance != null) BillingRule()
        val summary = joined(machine.status, machine.plan?.let { "$it compute" })
        val hasDetails = machine.cpu != null || machine.memoryMb != null || machine.storageGb != null ||
            machine.health != null || machine.region != null || machine.deletion != null
        if (hasDetails) {
            BillingDisclosure(folds, "cloud-$index", machine.name, summary, Icons.Outlined.Cloud) {
                BillingFact("Gateway health", machine.health)
                BillingFact("Region", machine.region)
                BillingFact("CPUs", machine.cpu?.toString())
                BillingFact("Memory", machine.memoryMb?.let { "$it MB" })
                BillingFact("Storage", machine.storageGb?.let { "$it GB" })
                BillingFact("Scheduled deletion", machine.deletion?.let { localTime(it) })
            }
        } else BillingFact(machine.name, summary)
    }
    if (cloud.plan == null && cloud.machines.none { it.plan != null }) {
        BillingNote("This gateway reports machine status without a Cloud plan.")
    }
}
