package com.hqbot.android.prices

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.text.NumberFormat

@Composable
internal fun PriceNote(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun CheckPlanUsage(busy: Boolean, onUsage: () -> Unit) {
    OutlinedButton(onClick = onUsage, enabled = !busy, modifier = Modifier.heightIn(min = 48.dp)
        .testTag("prices.check-usage"), shape = RoundedCornerShape(12.dp)) {
        Text("Check plan usage")
    }
}

@Composable
internal fun PriceComparison(
    modifier: Modifier,
    entries: List<PriceEntry>, providers: List<PriceProvider>, current: PriceKey?, now: Long,
    canChoose: Boolean, sameBot: Boolean, remove: (PriceKey) -> Unit, choose: (PriceKey) -> Unit,
    busy: Boolean, onUsage: () -> Unit, showUsageAction: Boolean,
) {
    BoxWithConstraints(modifier.testTag("prices.comparison")) {
        val pair = maxWidth >= 318.dp * maxOf(1f, LocalDensity.current.fontScale)
        val plans = if (entries.isEmpty()) providers else entries.map { it.provider }.distinctBy { it.slug }
        key(entries.map { it.key }) {
            LazyColumn(
                Modifier.fillMaxSize(), contentPadding = PaddingValues(14.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (entries.isEmpty()) {
                    item {
                        Text("Plan headroom", Modifier.semantics { heading() },
                            style = MaterialTheme.typography.titleMedium)
                        PriceNote("Select models to compare their prices and allowances.",
                            Modifier.padding(top = 4.dp))
                    }
                } else {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(if (entries.size == 2) "Price comparison" else "Model price",
                                Modifier.semantics { heading(); liveRegion = LiveRegionMode.Polite },
                                style = MaterialTheme.typography.titleMedium)
                            PriceNote("USD per million tokens. A missing price doesn’t mean a model is free.")
                            if (!sameBot) PriceNote("Preview only. Switch back to this chat’s demo Bot to choose a model.")
                        }
                    }
                    val tables = if (pair) listOf(entries) else entries.map { listOf(it) }
                    items(tables) { rows ->
                        PriceTable(rows, current, now, canChoose, sameBot, remove, choose)
                    }
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            if (sameBot) PriceNote("Choose a model to review it in the picker. This page sends no messages.")
                            Text("Plan headroom", Modifier.semantics { heading() },
                                style = MaterialTheme.typography.titleMedium)
                            if (entries.size == 2 && plans.size == 1) {
                                PriceNote("Both models use the same provider. Its limits are shown once.")
                            }
                            if (showUsageAction && plans.any { it.plan.demand != Demand.None }) {
                                CheckPlanUsage(busy, onUsage)
                            }
                        }
                    }
                }
                items(plans, key = { "plan|${it.slug}" }) { provider ->
                    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.surfaceContainerLow) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(listOfNotNull(provider.identity, provider.plan.name).joinToString(" · "),
                                Modifier.semantics { heading() }, style = MaterialTheme.typography.titleSmall)
                            PlanDetails(provider.plan, now, Modifier.fillMaxWidth())
                        }
                    }
                }
            }
        }
    }
}

/** Each field is a separate row so wrapped identifiers cannot misalign prices on the two sides. */
@Composable
private fun PriceTable(
    rows: List<PriceEntry>, current: PriceKey?, now: Long, canChoose: Boolean, sameBot: Boolean,
    remove: (PriceKey) -> Unit, choose: (PriceKey) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val type = MaterialTheme.typography
    Surface(Modifier.fillMaxWidth(), shape = RoundedCornerShape(16.dp), color = colors.surfaceContainer) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            PriceColumns(rows) { item ->
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(item.model.title, Modifier.semantics { heading() },
                            style = type.titleMedium, fontWeight = FontWeight.SemiBold)
                        Text(item.provider.identity, color = colors.primary, style = type.labelLarge)
                    }
                    IconButton(onClick = { remove(item.key) }) {
                        Icon(Icons.Outlined.Close, "Remove ${item.model.title} from ${item.provider.identity}",
                            Modifier.size(18.dp))
                    }
                }
                PriceNote(item.key.model)
                if (item.key == current) Text("This chat", style = type.labelMedium, color = colors.primary)
            }
            HorizontalDivider()
            PriceField(rows, "Pricing") { it.model.price.label }
            val quotes = rows.map { it.model.price }
            if (quotes.any { it.kind == PriceKind.Metered || it.kind == PriceKind.Included &&
                    (it.input != null || it.output != null || it.cache != null) }) {
                PriceField(rows, "Input") { it.model.price.listed(it.model.price.input) }
                PriceField(rows, "Output") { it.model.price.listed(it.model.price.output) }
                PriceField(rows, "Cached input") { it.model.price.listed(it.model.price.cache) }
            }
            if (quotes.any { it.multiplier != null }) {
                PriceField(rows, "Plan usage") { it.model.price.multiplier ?: "Not reported" }
            }
            if (rows.any { it.model.context != null }) {
                PriceField(rows, "Context window") { entry ->
                    entry.model.context?.let { "${NumberFormat.getIntegerInstance().format(it)} tokens" }
                        ?: "Not reported"
                }
            }
            HorizontalDivider()
            PriceField(rows, "Plan") { it.provider.plan.name ?: "Not reported" }
            PriceField(rows, "Allowance") { item ->
                val plan = item.provider.plan
                val reset = plan.primary(now)?.resetsAt
                listOfNotNull(plan.shortSummary(now) ?: "Not reported", reset?.let { resetIn(it, now) })
                    .joinToString("\n")
            }
            if (rows.any { it.blockReason(now) != null }) {
                PriceField(rows, "Availability") { item ->
                    val reset = item.model.limit?.resetsAt?.takeIf { it > now }
                    listOfNotNull(item.blockReason(now) ?: "Listed",
                        reset?.let { "Resets ${priceTime(it)}" }).joinToString("\n")
                }
            }
            if (sameBot) PriceColumns(rows) { item ->
                val isCurrent = item.key == current
                val blocked = item.blockReason(now) != null
                val action = when {
                    isCurrent -> "Current model"
                    blocked -> "Unavailable"
                    else -> "Choose"
                }
                OutlinedButton(
                    onClick = { choose(item.key) }, enabled = canChoose && !isCurrent && !blocked,
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("prices.choose"),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
                    shape = RoundedCornerShape(12.dp),
                ) {
                    Text(action, Modifier.clearAndSetSemantics {
                        contentDescription = "$action, ${item.key.model} from ${item.provider.identity}"
                    })
                }
            }
        }
    }
}

private fun TokenPrice.listed(value: String?): String = when (kind) {
    PriceKind.Conflict -> "Unconfirmed"
    else -> value ?: "Not listed"
}

@Composable
private fun PriceColumns(rows: List<PriceEntry>, content: @Composable ColumnScope.(PriceEntry) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        rows.forEach { row ->
            Column(Modifier.weight(1f)) { content(row) }
        }
    }
}

@Composable
private fun PriceField(rows: List<PriceEntry>, name: String, value: (PriceEntry) -> String) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        PriceNote(name, Modifier.clearAndSetSemantics {})
        PriceColumns(rows) { item ->
            val text = value(item)
            Text(text, Modifier.clearAndSetSemantics {
                contentDescription = "${item.model.title} from ${item.provider.identity}, $name, $text"
            }, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        }
    }
}

@Composable
internal fun PlanDetails(plan: Headroom, now: Long, modifier: Modifier) {
    val windows = plan.visible(now)
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        plan.limit?.takeIf { it.active(now) }?.let { LimitNote("Provider rate limited", it) }
        when {
            plan.paused -> PriceNote("Included usage is paused. Coverage is unconfirmed.")
            plan.logins.isNotEmpty() -> plan.logins.forEachIndexed { index, login ->
                if (index > 0) HorizontalDivider()
                Text(login.name, Modifier.semantics { heading() }, style = MaterialTheme.typography.labelLarge)
                val active = login.windows.filter { it.live(now) }
                val limit = login.limit?.takeIf { it.active(now) }
                when {
                    login.signedOut -> PriceNote("Signed out")
                    limit != null -> LimitNote("Login rate limited", limit)
                    active.isEmpty() -> PriceNote(if (login.windows.isEmpty()) "Usage not reported"
                        else "Reset passed. Refresh to check this login.")
                }
                active.forEach { WindowBar(it, now) }
            }
            plan.demand == Demand.Ask -> PriceNote("Use Check plan usage to request the latest allowance.")
            plan.demandExpires != null && plan.demandExpires <= now -> PriceNote("Check plan usage again for a current reading.")
            plan.unavailable || plan.demand == Demand.Missing -> PriceNote("Usage unavailable for this provider.")
            windows.isNotEmpty() -> {
                windows.forEach { WindowBar(it, now) }
                if (plan.creditsPay && windows.any { it.left == 0.0 }) {
                    PriceNote("Extra usage can draw on credits after a limit is reached.")
                }
            }
            plan.windows.isNotEmpty() -> PriceNote("Reset passed. Refresh to check this plan.")
            else -> PriceNote("No plan allowance reported.")
        }
        if (plan.partial) PriceNote("Some limits couldn’t be shown.")
    }
}

@Composable
private fun LimitNote(title: String, limit: PriceLimit) {
    Text("$title · " + (limit.resetsAt?.let { "Resets ${priceTime(it)}" } ?: "Reset not reported"),
        style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
}

@Composable
private fun WindowBar(window: PriceWindow, now: Long) {
    val colors = MaterialTheme.colorScheme
    val ink = if (window.left <= 10.0) colors.error else colors.primary
    val title = window.title + if (window.modelOnly) " · Model limit" else ""
    val reset = window.resetsAt?.let { "${resetIn(it, now)} · ${priceTime(it)}" } ?: "Reset not reported"
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) {},
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        if (LocalDensity.current.fontScale > 1.3f) {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            Text(window.remaining, style = MaterialTheme.typography.labelLarge, color = ink)
        } else {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(title, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Text(window.remaining, style = MaterialTheme.typography.labelLarge, color = ink)
            }
        }
        // Exact zero draws an empty track. The adjacent text carries the value without animation.
        Box(Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)).background(colors.surfaceVariant)) {
            Box(Modifier.fillMaxWidth((window.left / 100).toFloat()).fillMaxHeight()
                .clip(RoundedCornerShape(3.dp)).background(ink))
        }
        PriceNote(reset)
    }
}
