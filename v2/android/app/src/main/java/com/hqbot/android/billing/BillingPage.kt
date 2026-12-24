package com.hqbot.android.billing

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.unit.dp
import com.hqbot.android.HqApi
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive

/** The parent owns More → Settings → Billing, navigation, Back and the selected Bot. */
@Composable
internal fun BillingPage(api: HqApi, onRoute: (String) -> Unit) {
    val active by rememberUpdatedState(api)
    key(api.accountId, api.profile, api.demo, validBillingScope(api)) {
        var bot by remember { mutableStateOf(BillingBot.forProfile(api.profile)) }
        key(bot) {
            BillingBody(current = { active }, demoBot = if (api.demo) bot else null,
                select = { bot = it }, onRoute = onRoute)
        }
    }
}

internal data class BillingPanel<T : Any>(
    val generation: Int = -1,
    val data: T? = null,
    val issue: BillingIssue? = null,
    val readAt: Long? = null,
) {
    fun receive(read: BillingRead<T>, version: Int, now: Long): BillingPanel<T> {
        // Only the same gateway and Bot may keep a prior reading, and only for a temporary outage.
        if (read.issue?.transient == true && data != null) return copy(generation = version, issue = read.issue)
        return BillingPanel(version, read.value, read.issue, if (read.value != null) now else null)
    }
}

@Composable
private fun <T : Any> readPanel(
    gateway: BillingGateway, version: Int, load: suspend BillingGateway.() -> BillingRead<T>,
): BillingPanel<T> {
    var panel by remember { mutableStateOf(BillingPanel<T>()) }
    LaunchedEffect(gateway, version) {
        val result = gateway.load()
        currentCoroutineContext().ensureActive()
        val safe = if (gateway.inScope() || result.issue == BillingIssue.NoGateway) result
            else BillingRead<T>(issue = BillingIssue.Changed)
        panel = panel.receive(safe, version, System.currentTimeMillis())
    }
    return panel
}

private const val DEMAND_LIFETIME = 15 * 60_000L

/** Wake for labels and exact expiry only. The clock never makes a network request. */
@Composable
private fun billingTime(account: BillingAccount?, providers: BillingPanel<ProviderCatalog>): Long {
    val deadlines = remember(account, providers) {
        buildList<Long> {
            account?.credits?.renewal?.let { add(it) }
            account?.subscription?.cycleEnds?.let { add(it) }
            account?.plan?.gauges?.mapNotNullTo(this) { it.resetsAt }
            providers.data?.entries?.forEach { row ->
                row.windows.mapNotNullTo(this) { it.resetsAt }
                row.notices.mapNotNullTo(this) { it.resetsAt }
            }
            if (providers.data?.entries?.any { it.onDemand } == true) {
                providers.readAt?.let { add(it + DEMAND_LIFETIME) }
            }
        }.distinct().sorted()
    }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(deadlines) {
        while (true) {
            val current = System.currentTimeMillis()
            now = current
            val expiry = deadlines.firstOrNull { it > current } ?: break
            delay(minOf(60_000L, expiry - current))
        }
    }
    return now
}

@Composable
private fun BillingBody(
    current: () -> HqApi, demoBot: BillingBot?, select: (BillingBot) -> Unit, onRoute: (String) -> Unit,
) {
    var version by remember { mutableIntStateOf(0) }
    val openedAt = remember { System.currentTimeMillis() }
    val gateway = remember(version) {
        BillingGateway(current, demoBot?.let { BillingExample(it, openedAt, version) })
    }
    val account = readPanel(gateway, version) { account() }
    val providers = readPanel(gateway, version) { providers(explicitUsage = version > 0) }
    val cloud = readPanel(gateway, version) { cloud() }
    val panels = listOf(account, providers, cloud)
    val loading = panels.count { it.generation != version }
    val problems = panels.mapNotNull { it.issue }.distinct()
    val combined = problems.singleOrNull()?.takeIf { loading == 0 && panels.all { it.data == null } }
    val latest = panels.mapNotNull { it.readAt }.maxOrNull()
    val prior = panels.any { it.data != null && it.issue != null }
    val folds = remember { BillingFolds() }
    val now = billingTime(account.data, providers)
    val limits = remember(account.data, providers, now) {
        val expired = providers.readAt?.let { now >= it + DEMAND_LIFETIME } == true
        visibleLimits(providers.data, account.data?.plan, now, expired)
    }
    val active = limits.filterNot { it.quiet }
    val quiet = unreportedBalances(limits, account.data, now)
    // A filtered or reordered list must never transfer an open detail to another login.
    val providerFolds = remember(active.map { Triple(it.name, it.account, it.plan) }) { BillingFolds() }
    val cloudFolds = remember(cloud.data?.machines?.map { it.name }) { BillingFolds() }
    val bot = safeLabel(current().profile)?.let { "@$it" } ?: "Current Bot"
    val status = when {
        loading > 0 -> if (version == 0) "Checking billing…" else "Refreshing…"
        combined == BillingIssue.Offline -> "Offline"
        combined != null -> "Billing unavailable"
        prior -> "Some readings are out of date"
        latest != null -> "Checked ${localTime(latest)}"
        else -> "Couldn’t refresh billing"
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
        LazyColumn(
            modifier = Modifier.widthIn(max = 740.dp).fillMaxSize().testTag("billing.list"),
            contentPadding = PaddingValues(start = 14.dp, top = 6.dp, end = 14.dp, bottom = 28.dp),
        ) {
            item("scope") {
                BoxWithConstraints(Modifier.fillMaxWidth()) {
                    val scale = LocalDensity.current.fontScale
                    val compact = maxWidth < 312.dp * scale || scale > 1.4f
                    Column {
                        BillingHeader(demoBot, bot, status, select, loading, compact, retry = combined != null) {
                            version++
                        }
                    }
                }
            }
            if (combined != null) {
                item("unavailable") {
                    BillingGroup {
                        BillingStatus(
                            when (combined) {
                                BillingIssue.Offline -> "Can’t reach Hermes"
                                BillingIssue.NoGateway -> "Choose a gateway"
                                BillingIssue.Unsupported -> "Billing isn’t available here"
                                BillingIssue.Unauthorized -> "Check your connection"
                                else -> "Couldn’t load billing"
                            },
                            if (demoBot == BillingBot.Juno) "This fictional gateway is offline. Try again to preview recovery."
                            else combined.explanation("billing, provider limits or Cloud status"),
                            if (combined == BillingIssue.Offline) Icons.Outlined.CloudOff else Icons.Outlined.Info,
                        )
                    }
                }
            } else {
                item("nous") {
                    BillingSection("Nous account")
                    BillingGroup {
                        PanelFeedback(account, "billing information")
                        account.data?.let { AccountDetails(it, now, folds) }
                    }
                }
                item("usage") {
                    BillingSection("Usage limits")
                    if (providers.issue != null || providers.generation < 0) {
                        BillingGroup { PanelFeedback(providers, "provider limits") }
                    } else if (active.isEmpty()) {
                        BillingGroup { BillingNote("Providers didn’t report any current usage windows for this Bot.") }
                    }
                }
                itemsIndexed(active, key = { index, _ -> "provider-$index" }) { index, group ->
                    BillingGroup { LimitDetails(group, now, providerFolds, "provider-$index") }
                }
                if (quiet.isNotEmpty()) item("unreported") {
                    BillingGroup {
                        val preview = quiet.take(3).joinToString(", ") { it.name } + if (quiet.size > 3) "…" else ""
                        BillingDisclosure(folds, "quiet", "Balance not reported", preview) {
                            quiet.forEach { row -> BillingFact(row.name, if (row.current) "Current provider" else "No balance reported") }
                            BillingNote("Some providers only report usage for a running chat. Billing never starts a chat.")
                        }
                    }
                }
                if (providers.data?.truncated == true) item("more-providers") {
                    BillingNote("Only part of the provider list is shown.")
                }
                item("cloud") {
                    BillingSection("Hermes Cloud")
                    BillingGroup {
                        PanelFeedback(cloud, "Cloud status")
                        cloud.data?.let { CloudDetails(it, cloudFolds) }
                    }
                }
            }
            item("support") {
                BillingSection("Billing help")
                BillingGroup {
                    BillingDisclosure(folds, "help", "How to read these figures", icon = Icons.Outlined.Info) {
                        BillingNote("If information is missing, check the selected gateway and Bot. Ask the gateway owner which features and HQ add-ons are available.")
                        BillingNote("Available credits are the total Nous says you can spend. The account balance can differ. Don’t add the two figures together.")
                        BillingNote("Plan allowances cover a billing period. Top-ups are shown separately. Each login and model can have its own limit and reset time.")
                        BillingNote("Cloud describes the machines this gateway can see. A machine’s compute plan is separate from model usage.")
                        BillingNote("Missing amounts are unknown. For an invoice or a plan change, check with the account owner. This page can’t make purchases or change a subscription.")
                    }
                    BillingRule()
                    BillingAction("Gateway", "Check the current connection", Icons.Outlined.Hub) { onRoute("gateway") }
                    BillingRule()
                    BillingAction("Providers and keys", "Review provider accounts", Icons.Outlined.ManageAccounts) { onRoute("providers") }
                    BillingRule()
                    BillingAction("Usage", "Review activity for this Bot", Icons.Outlined.BarChart) { onRoute("usage") }
                    BillingRule()
                    BillingAction("Models", "Check the current model and provider", Icons.Outlined.Memory) { onRoute("models") }
                }
                if (demoBot != null) BillingNote("Fictional data. Previewing a Bot here leaves the Bot in Settings unchanged.")
            }
        }
    }
}

@Composable
private fun BillingHeader(
    demo: BillingBot?, bot: String, status: String, select: (BillingBot) -> Unit, loading: Int,
    compact: Boolean, retry: Boolean, refresh: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f).padding(start = 4.dp)) {
            if (demo != null) {
                Box {
                    TextButton(onClick = { menu = true }, modifier = Modifier.heightIn(min = 48.dp).testTag("billing.demo")) {
                        Text("Demo · ${demo.title}", Modifier.weight(1f, fill = false))
                        Icon(Icons.Outlined.ExpandMore, null)
                    }
                    DropdownMenu(menu, onDismissRequest = { menu = false }) {
                        BillingBot.entries.forEach { option ->
                            DropdownMenuItem(
                                modifier = Modifier.semantics { selected = demo == option },
                                text = { Text("${option.title} · @${option.handle}") },
                                trailingIcon = { if (option == demo) Icon(Icons.Outlined.Check, null) },
                                onClick = {
                                    menu = false
                                    select(option)
                                },
                            )
                        }
                    }
                }
            } else {
                Text("$bot · Read-only", style = MaterialTheme.typography.titleSmall)
            }
            Text(status, Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        val action = if (retry) "Try again" else "Refresh billing"
        if (compact) {
            IconButton(onClick = refresh, enabled = loading == 0, modifier = Modifier.size(48.dp).testTag("billing.refresh")) {
                Icon(Icons.Outlined.Refresh, action)
            }
        } else {
            TextButton(onClick = refresh, enabled = loading == 0,
                modifier = Modifier.heightIn(min = 48.dp).testTag("billing.refresh")
                    .semantics { contentDescription = action }) {
                Icon(Icons.Outlined.Refresh, null, Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(if (retry) "Try again" else "Refresh")
            }
        }
    }
    if (loading > 0) LinearProgressIndicator(
        progress = { (3 - loading) / 3f }, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)
            .semantics { contentDescription = "Loading billing information" },
    )
}

@Composable
private fun PanelFeedback(panel: BillingPanel<*>, subject: String) {
    when {
        panel.generation < 0 -> BillingNote("Checking $subject…")
        panel.issue != null -> {
            val stale = panel.readAt?.let { " Showing the reading from ${localTime(it)}." }.orEmpty()
            BillingNote(panel.issue.explanation(subject) + stale, alert = panel.issue.transient)
        }
    }
}

internal fun BillingIssue.explanation(subject: String): String = when (this) {
    BillingIssue.NoGateway -> "Select a gateway and Bot to check $subject. Billing help is available offline."
    BillingIssue.Changed -> "The account or Bot changed during this check. Refresh to confirm the current account."
    BillingIssue.Unauthorized -> "The gateway needs a new sign-in. Check the connection in Gateway."
    BillingIssue.Denied -> "This account can’t view $subject. Check access with the gateway owner."
    BillingIssue.Unsupported -> "This gateway doesn’t provide $subject. The gateway owner can check the installed HQ add-ons."
    BillingIssue.Offline -> "Check your connection, then try again. Billing help is available offline."
    BillingIssue.TimedOut -> "The gateway took too long to return $subject. Try again."
    BillingIssue.Busy -> "The gateway is busy. Wait a moment before refreshing."
    BillingIssue.Incomplete -> "The gateway didn’t return enough information to show $subject."
    BillingIssue.Failed -> "Couldn’t check $subject. Refresh or check the gateway connection."
}
