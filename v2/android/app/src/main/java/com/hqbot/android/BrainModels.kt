package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.UnfoldMore
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.modelpolicies.ModelMenus
import com.hqbot.android.modelpolicies.validId
import com.hqbot.android.quota.ProviderLogo
import com.hqbot.android.quota.providerBrand

private val modelId = Regex("[A-Za-z0-9][A-Za-z0-9_.:+@-]*(/[A-Za-z0-9][A-Za-z0-9_.:+@-]*)*")
private val spaces = Regex("""\s+""")

/** A typed model may extend an available provider, never undo a visibility or availability rule. */
internal fun ModelMenus.allowCustomDefault(choice: ModelChoice, rows: List<ModelChoice>, catalog: ModelAvailability): Boolean {
    val provider = choice.provider
    val id = choice.model
    return choice.reasoning.isEmpty() && validId(provider, 256) && validId(id) && modelId.matches(id) &&
        !providerHidden(provider) && !modelHidden(provider, id) && catalog.options(choice).available &&
        rows.any { it.provider == provider && catalog.options(it).available }
}

internal fun ModelMenus.brainGroups(
    rows: List<ModelChoice>, provider: String, query: String,
): Map<String, List<ModelChoice>> {
    if (query.isBlank()) return rows.filter { it.provider == provider }.groupBy { it.provider }
    val terms = query.trim().lowercase().split(spaces).distinct()
    return rows.filter { row ->
        val text = listOf(row.provider, providerTitle(row.provider, this), row.model,
            modelTitle(row.model, row.provider, this)).joinToString(" ").lowercase()
        terms.all { text.contains(it) }
    }.groupBy { it.provider }
}

/** The Bot Info entry browses one provider at a time. Search temporarily spans all visible providers. */
@Composable internal fun BrainModels(
    botName: String, active: ModelChoice, staged: ModelChoice, rows: List<ModelChoice>, menus: ModelMenus,
    catalog: ModelAvailability, loading: Boolean, saving: Boolean, issue: String,
    query: String, search: (String) -> Unit, refresh: () -> Unit, choose: (ModelChoice) -> Unit,
    enabled: Boolean, review: (ModelChoice) -> Unit,
) {
    val providers = remember(rows) { rows.map { it.provider }.distinct() }
    var browsed by rememberSaveable { mutableStateOf(active.provider) }
    val provider = browsed.takeIf { it in providers } ?: providers.firstOrNull() ?: active.provider
    var typed by remember(provider) { mutableStateOf("") }
    var expanded by remember { mutableStateOf(false) }
    val focus = LocalFocusManager.current
    val list = rememberLazyListState()
    val groups = remember(rows, menus, provider, query) { menus.brainGroups(rows, provider, query) }
    val searching = query.isNotBlank()
    val changed = staged != active && rows.contains(staged)
    val current = menus.modelName(active.provider, active.model) ?: active.model.ifBlank { "Gateway default" }
    LaunchedEffect(query, provider) { list.scrollToItem(0) }
    Column(Modifier.fillMaxSize()) {
        if (loading || saving) LinearProgressIndicator(Modifier.fillMaxWidth())
        LazyColumn(Modifier.weight(1f).fillMaxWidth().testTag("bot.models"), state = list,
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp)) {
            item {
                Box {
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(24.dp)).background(well)
                        .clickable(enabled = !loading && !saving && providers.isNotEmpty(), role = Role.Button) {
                            focus.clearFocus()
                            expanded = true
                        }.heightIn(min = 50.dp).padding(horizontal = 16.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Text("Provider", Modifier.weight(1f).padding(end = 8.dp))
                        Text(providerTitle(provider, menus).ifBlank { "Gateway" }, Modifier.weight(1.8f),
                            color = muted, textAlign = TextAlign.End)
                        Icon(Icons.Rounded.UnfoldMore, null, Modifier.size(20.dp), tint = muted)
                    }
                    DropdownMenu(expanded, { expanded = false }) {
                        providers.forEach { slug ->
                            val label = providerTitle(slug, menus).ifBlank { "Gateway" }
                            DropdownMenuItem(text = {
                                Column {
                                    Text(label)
                                    if (label != slug && slug.isNotBlank()) Text(slug, color = muted, fontSize = 13.sp)
                                }
                            }, onClick = {
                                expanded = false
                                browsed = slug
                                search("")
                            }, trailingIcon = {
                                if (provider == slug) Icon(Icons.Rounded.CheckCircle, "Selected provider", tint = accent)
                            })
                        }
                    }
                }
                Column(Modifier.padding(start = 16.dp, top = 8.dp, end = 12.dp)) {
                    Text("Applies to " + botName + " only. A chat can still switch to its own model.",
                        fontSize = 13.sp, color = muted)
                    if (changed || provider != active.provider || active !in rows)
                        Text("Current · " + current, fontSize = 13.sp, color = muted)
                }
            }
            if (groups.isEmpty() && !loading) item {
                EmptyState(if (searching) "No matching models" else "No models found",
                    if (searching) "Try a model ID or provider name." else "Check the provider connection.",
                    if (searching) "Clear search" else "Refresh") { if (searching) search("") else refresh() }
            }
            groups.forEach { (slug, models) ->
                item { BrainSection(if (searching) providerTitle(slug, menus).ifBlank { "Gateway" } else "Models") }
                itemsIndexed(models) { index, row ->
                    BrainOption(row, menus, catalog.options(row).available, staged == row, loading || saving,
                        index == 0, index == models.lastIndex) {
                        focus.clearFocus()
                        choose(row)
                    }
                }
            }
            if (!searching && provider.isNotBlank() && provider in providers && !menus.providerHidden(provider)) {
                item {
                    BrainSection("Custom model")
                    val custom = ModelChoice(typed.trim(), provider)
                    val allowed = menus.allowCustomDefault(custom, rows, catalog)
                    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(22.dp)).background(well)) {
                        TextField(typed, { if (it.length <= 512) typed = it },
                            Modifier.fillMaxWidth().testTag("bot.models.custom"), singleLine = true,
                            enabled = !loading && !saving, placeholder = { Text("Model name") },
                            colors = TextFieldDefaults.colors(focusedContainerColor = well, unfocusedContainerColor = well))
                        TextButton({
                            focus.clearFocus()
                            review(custom)
                        }, Modifier.fillMaxWidth(), enabled = allowed && enabled && custom != active) { Text("Use this model") }
                    }
                    if (typed.isNotBlank() && !allowed) Text("Check the model ID and provider availability.",
                        Modifier.padding(12.dp), color = MaterialTheme.colorScheme.error, fontSize = 13.sp)
                }
            }
        }
        if (issue.isNotBlank()) Text(issue, Modifier.padding(horizontal = 18.dp, vertical = 6.dp),
            color = MaterialTheme.colorScheme.error)
        if (changed) Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically) {
            Text(staged.provider + " · " + staged.model, Modifier.weight(1f).padding(end = 8.dp), fontSize = 14.sp)
            Button({ review(staged) }, enabled = enabled && catalog.options(staged).available) { Text("Set default") }
        }
        SearchField(query, "Search models and providers", { search(it.take(512)) }, emptyText = "Search all providers")
    }
}

@Composable private fun BrainSection(label: String) {
    Text(label, Modifier.padding(start = 16.dp, top = 20.dp, bottom = 8.dp).semantics { heading() },
        fontWeight = FontWeight.SemiBold, color = muted)
}

@Composable private fun BrainOption(
    row: ModelChoice, menus: ModelMenus, available: Boolean, selected: Boolean, busy: Boolean,
    first: Boolean, last: Boolean, pick: () -> Unit,
) {
    val top = if (first) 24.dp else 0.dp
    val bottom = if (last) 24.dp else 0.dp
    val brand = providerBrand(row.provider)
    val label = if (brand in setOf("custom", "moa")) menus.modelName(row.provider, row.model) ?: row.model
        else modelTitle(row.model, row.provider, menus)
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(top, top, bottom, bottom))
        .background(if (selected) accent.copy(alpha = .12f) else well)
        .clickable(enabled = available && !busy, role = Role.Button, onClick = pick)) {
        Row(Modifier.fillMaxWidth().heightIn(min = 62.dp).padding(horizontal = 14.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically) {
            if (brand != "custom") {
                ProviderLogo(brand)
                Spacer(Modifier.width(12.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(label, fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                if (label != row.model) Text(row.model, color = muted, fontSize = 13.sp)
                if (brand == "custom" && row.provider.isNotBlank()) Text(row.provider, color = muted, fontSize = 13.sp)
                if (!available) Text("Unavailable", color = MaterialTheme.colorScheme.error, fontSize = 13.sp)
            }
            if (selected) Icon(Icons.Rounded.CheckCircle, "Selected", tint = accent)
        }
        if (!last) HorizontalDivider(Modifier.padding(horizontal = 16.dp), thickness = .5.dp,
            color = MaterialTheme.colorScheme.outlineVariant)
    }
}
