package com.hqbot.android.work

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.hqbot.android.prices.PriceCatalog
import com.hqbot.android.prices.PriceEntry
import com.hqbot.android.prices.parsePrices

internal suspend fun WorkClient.jobModels(owner: String): PriceCatalog {
    require(validOwner(owner) && owner in profiles) { "Choose a Bot on this gateway." }
    val reply = rpc("model.options", obj("profile" to owner, "explicit_only" to true,
        "include_unconfigured" to false, "picker_usage" to false))
    require(reply.owner.isEmpty() || reply.owner == owner) { "This model list belongs to another Bot." }
    return parsePrices(reply, System.currentTimeMillis()) ?: error("No model catalog is available for this Bot.")
}

@Composable
internal fun JobModelPicker(
    client: WorkClient, owner: String, model: String, provider: String,
    fallback: Boolean = false, onChoose: (String, String) -> Unit,
) {
    var showing by remember(owner) { mutableStateOf(false) }
    val title = if (fallback) "Choose fallback model" else "Choose model"
    Action(title) { showing = true }
    if (!showing) return
    val catalog = remember(client, owner) { WorkLoad<PriceCatalog>() }
    catalog.Load { client.jobModels(owner) }
    var search by remember { mutableStateOf("") }
    val rows = remember(catalog.data, search) {
        val term = search.trim()
        catalog.data?.providers.orEmpty().flatMap { source ->
            source.models.filter { source.searchTerms.contains(term, true) ||
                it.key.model.contains(term, true) || it.title.contains(term, true) }.map { PriceEntry(source, it) }
        }
    }
    fun pick(name: String, slug: String) {
        if (owner !in client.profiles) return
        showing = false
        onChoose(name, slug)
    }
    AlertDialog(
        onDismissRequest = { showing = false },
        title = { Text(title + " · @" + owner) },
        text = {
            Column {
                Field("Search models", search, { search = it }, tag = "jobs.models.search")
                LoadStatus(catalog, "models")
                LazyColumn(Modifier.heightIn(max = 360.dp).testTag("jobs.models.list")) {
                    item {
                        WorkRow(if (fallback) "No fallback" else "Bot default",
                            if (model.isBlank()) "Selected" else "", onClick = { pick("", "") })
                    }
                    if (catalog.data != null && rows.isEmpty()) item {
                        Hint(if (search.isNotBlank()) "No matching models." else "No configured models for this Bot.")
                    }
                    items(rows) { row ->
                        val key = row.key
                        val reason = row.blockReason(System.currentTimeMillis())
                        val selected = if (model == key.model && provider == key.provider) "Selected" else null
                        WorkRow(key.model, parts(row.provider.identity, selected, reason),
                            onClick = if (row.model.unavailable) null else ({ pick(key.model, key.provider) }))
                    }
                    if (catalog.data?.partial == true) item { Hint("Some entries are unavailable. You can enter an ID manually.") }
                }
            }
        },
        confirmButton = { TextButton({ showing = false }) { Text("Cancel") } }
    )
}
