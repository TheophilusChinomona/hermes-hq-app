package com.hqbot.android.prices

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.CompareArrows
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.FilterList
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp

/** Keep the search and open plans at the same scroll position when returning from a comparison. */
@Stable
internal class PriceBrowser {
    var query by mutableStateOf("")
    var filter by mutableStateOf<String?>(null)
    var expanded by mutableStateOf(setOf<String>())

    fun reconcile(catalog: PriceCatalog) {
        val slugs = catalog.providers.mapTo(mutableSetOf()) { it.slug }
        filter = filter?.takeIf { it in slugs }
        expanded = expanded.intersect(slugs)
    }
}

@Composable
internal fun PriceList(
    modifier: Modifier,
    catalog: PriceCatalog, results: List<PriceProvider>, current: PriceKey?, now: Long, missingCurrent: Boolean,
    list: LazyListState, search: FocusRequester, browser: PriceBrowser, picks: ComparedModels,
    busy: Boolean, compact: Boolean, short: Boolean, sample: PriceBot?,
    onUsage: () -> Unit,
    toggle: (PriceKey) -> Unit, clear: () -> Unit, review: () -> Unit,
) {
    val focus = LocalFocusManager.current
    val scale = LocalDensity.current.fontScale
    val count = picks.keys.size
    val reviewLabel = if (count == 1) "View details" else "Compare models"
    var open by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    val filter = browser.filter
    val chosenProvider = catalog.providers.firstOrNull { it.slug == filter }
    Column(modifier) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = browser.query, onValueChange = { browser.query = it.take(160) },
                singleLine = true, shape = RoundedCornerShape(12.dp),
                modifier = Modifier.weight(1f).focusRequester(search).onFocusChanged { editing = it.isFocused }
                    .testTag("prices.search"),
                label = { Text(if (scale > 1.2f || short) "Search" else "Models or providers") },
                leadingIcon = if (short || scale > 1.2f) null else {
                    { Icon(Icons.Outlined.Search, null, Modifier.size(20.dp)) }
                },
                trailingIcon = if (browser.query.isEmpty()) null else {
                    { IconButton(onClick = { browser.query = "" }) { Icon(Icons.Outlined.Close, "Clear search") } }
                },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search, autoCorrectEnabled = false),
                keyboardActions = KeyboardActions(onSearch = { focus.clearFocus() }),
            )
            if (catalog.providers.size > 1) Box {
                IconButton(onClick = { if (editing) focus.clearFocus(); open = true }, modifier = Modifier.testTag("prices.filter")) {
                    Icon(Icons.Outlined.FilterList, chosenProvider?.let { "Filter by provider, ${it.name}" }
                        ?: "Filter by provider", tint = if (filter == null) MaterialTheme.colorScheme.onSurfaceVariant
                        else MaterialTheme.colorScheme.primary)
                }
                DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
                    DropdownMenuItem(text = { Text("All providers") },
                        modifier = Modifier.semantics { selected = filter == null },
                        trailingIcon = { if (filter == null) Icon(Icons.Outlined.Check, null) },
                        onClick = { browser.filter = null; open = false })
                    catalog.providers.forEach { row ->
                        DropdownMenuItem(text = { Text(row.identity) },
                            modifier = Modifier.semantics { selected = filter == row.slug },
                            trailingIcon = { if (filter == row.slug) Icon(Icons.Outlined.Check, null) },
                            onClick = { browser.filter = row.slug; open = false })
                    }
                }
            }
            if (short && compact && count > 0) {
                IconButton(onClick = review, modifier = Modifier.testTag("prices.compare")) {
                    Icon(Icons.AutoMirrored.Outlined.CompareArrows, reviewLabel)
                }
            }
        }

        LazyColumn(
            modifier = Modifier.fillMaxWidth().weight(1f).testTag("prices.list"), state = list,
            contentPadding = PaddingValues(start = 14.dp, end = 14.dp, bottom = 24.dp),
        ) {
            item("intro") {
                Column(Modifier.padding(horizontal = 2.dp, vertical = 6.dp),
                    verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    if (chosenProvider != null) {
                        InputChip(selected = true, onClick = { browser.filter = null },
                            label = { Text(chosenProvider.identity) },
                            trailingIcon = { Icon(Icons.Outlined.Close, "Clear provider filter", Modifier.size(16.dp)) })
                    }
                    val hint = when (count) {
                        0 -> "Select up to two models"
                        1 -> "Select one more to compare"
                        else -> "Two selected"
                    }
                    Text("USD per 1M tokens · $hint",
                        Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                        color = MaterialTheme.colorScheme.onSurfaceVariant, style = MaterialTheme.typography.bodySmall)
                    if (catalog.partial) PriceNote("Some catalog entries were incomplete or couldn’t be shown safely.")
                    if (missingCurrent && sample == null) PriceNote("This chat’s current model isn’t in the catalog.")
                    if (catalog.providers.any { it.plan.demand != Demand.None }) {
                        CheckPlanUsage(busy, onUsage)
                    }
                }
            }
            if (results.isEmpty()) {
                item("empty") {
                    Column(Modifier.fillMaxWidth().padding(vertical = 24.dp, horizontal = 8.dp)
                        .semantics { liveRegion = LiveRegionMode.Polite },
                        verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (catalog.providers.isEmpty()) {
                            Text("No models to compare", style = MaterialTheme.typography.titleMedium)
                            PriceNote("No connected provider listed models for this Bot. Check the provider setup and refresh.")
                        } else {
                            Text("No matching models", style = MaterialTheme.typography.titleMedium)
                            PriceNote("Try another model name, ID, plan or provider.")
                            OutlinedButton(onClick = { browser.query = ""; browser.filter = null },
                                modifier = Modifier.heightIn(min = 48.dp)) { Text("Show all models") }
                        }
                    }
                }
            }
            results.forEach { row ->
                item("provider|${row.slug}", contentType = "provider") {
                    val show = row.slug in browser.expanded
                    PriceGroupHeading(row, now, show) {
                        browser.expanded = if (show) browser.expanded - row.slug else browser.expanded + row.slug
                    }
                    if (show) {
                        Surface(color = MaterialTheme.colorScheme.surfaceContainerLow) {
                            PlanDetails(row.plan, now, Modifier.fillMaxWidth().padding(14.dp))
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                    }
                }
                itemsIndexed(row.models, key = { _, model -> "model|${row.slug}|${model.key.model}" },
                    contentType = { _, _ -> "model" }) { index, model ->
                    val picked = model.key in picks.keys
                    PriceLine(PriceEntry(row, model), now, current == model.key, picked, picked || count < 2,
                        index == row.models.lastIndex) {
                        if (editing) focus.clearFocus()
                        toggle(model.key)
                    }
                }
            }
            if (results.isNotEmpty()) item("explanation") {
                PriceNote(
                    if (sample != null) "Fictional prices and limits. Demo changes stay on this device."
                    else "Rates come from this gateway. Unavailable prices are unknown. Refresh to check pending rates.",
                    Modifier.padding(horizontal = 4.dp, vertical = 14.dp),
                )
            }
        }

        if (compact && !short && count > 0) {
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(onClick = clear) { Icon(Icons.Outlined.Close, "Clear comparison") }
                Button(onClick = review, modifier = Modifier.weight(1f).heightIn(min = 48.dp)
                    .testTag("prices.compare"), shape = RoundedCornerShape(12.dp)) {
                    Text(if (count == 2) "Compare 2 models" else reviewLabel)
                }
            }
        }
    }
}

@Composable
private fun PriceGroupHeading(row: PriceProvider, now: Long, expanded: Boolean, toggle: () -> Unit) {
    val plan = row.plan
    val window = plan.primary(now)
    val summary = plan.shortSummary(now) ?: "No allowance reported"
    val reset = window?.resetsAt?.let { resetIn(it, now) }
    val colors = MaterialTheme.colorScheme
    Surface(
        Modifier.fillMaxWidth().padding(top = 10.dp),
        color = colors.surfaceContainerHigh,
        shape = RoundedCornerShape(topStart = 16.dp, topEnd = 16.dp),
    ) {
        Row(Modifier.fillMaxWidth().clickable(onClick = toggle, role = Role.Button,
            onClickLabel = if (expanded) "Hide plan limits" else "Show plan limits")
            .semantics { heading(); stateDescription = if (expanded) "Expanded" else "Collapsed" }
            .heightIn(min = 56.dp).padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (LocalDensity.current.fontScale < 1.5f) {
                Box(Modifier.size(36.dp).clearAndSetSemantics {}, contentAlignment = Alignment.Center) {
                    Canvas(Modifier.matchParentSize()) {
                        val stroke = Stroke(width = 3.dp.toPx())
                        if (window == null) drawCircle(colors.surfaceContainer)
                        else drawCircle(colors.outlineVariant, radius = size.minDimension / 2, style = stroke)
                        if (window != null && window.left > 0.0) {
                            drawArc(if (window.left <= 10) colors.error else colors.primary, -90f,
                                (window.left * 3.6).toFloat(), useCenter = false, style = stroke)
                        }
                    }
                    Text(row.name.take(1).uppercase(), style = MaterialTheme.typography.labelLarge)
                }
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(listOfNotNull(row.identity, plan.name).joinToString(" · "),
                    style = MaterialTheme.typography.titleSmall)
                PriceNote(listOfNotNull(summary, reset).joinToString(" · "))
            }
            Icon(if (expanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore, null,
                Modifier.size(20.dp), tint = colors.onSurfaceVariant)
        }
    }
}

@Composable
private fun PriceLine(
    entry: PriceEntry, now: Long, current: Boolean, picked: Boolean,
    allowed: Boolean, last: Boolean, onToggle: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val model = entry.model
    Surface(
        color = if (picked) colors.secondaryContainer else colors.surfaceContainerLow,
        contentColor = if (picked) colors.onSecondaryContainer else colors.onSurface,
        shape = if (last) RoundedCornerShape(bottomStart = 16.dp, bottomEnd = 16.dp) else RoundedCornerShape(0.dp),
    ) {
        Column {
            Row(Modifier.fillMaxWidth().testTag("prices.row." + model.key.provider + "." + model.key.model)
                .toggleable(value = picked, enabled = allowed, role = Role.Checkbox,
                onValueChange = { onToggle() }).semantics {
                    stateDescription = when {
                        picked -> "${entry.provider.identity}, in comparison"
                        !allowed -> "${entry.provider.identity}, remove a model to compare another"
                        else -> "${entry.provider.identity}, available to compare"
                    }
                }.heightIn(min = 60.dp).padding(horizontal = 14.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(if (current) "${model.title} · This chat" else model.title,
                        style = MaterialTheme.typography.titleSmall)
                    if ('/' in model.key.model) PriceNote(model.key.model)
                    Text(model.price.summary, style = MaterialTheme.typography.bodyMedium,
                        color = if (picked) colors.onSecondaryContainer else colors.onSurfaceVariant)
                    model.price.multiplier?.let { PriceNote(it) }
                    entry.blockReason(now)?.let { reason ->
                        val reset = model.limit?.resetsAt?.takeIf { it > now }?.let { resetIn(it, now) }
                        Text(listOfNotNull(reason, reset).joinToString(" · "),
                            style = MaterialTheme.typography.labelMedium, color = colors.error)
                    }
                }
                Checkbox(checked = picked, onCheckedChange = null, enabled = allowed)
            }
            if (!last) HorizontalDivider(Modifier.padding(horizontal = 14.dp), thickness = 0.5.dp)
        }
    }
}
