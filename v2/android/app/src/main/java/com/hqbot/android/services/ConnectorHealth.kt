package com.hqbot.android.services

import androidx.compose.runtime.Composable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope

internal data class BotHealth(val profile: String, val servers: List<McpServer>?) {
    val issues get() = servers.orEmpty().filter { it.trouble }
    val partial get() = servers == null || servers.any { it.enabled && it.status.isBlank() && !it.trouble }
}

/** This reads saved status only. Starting a program or testing its connection
 * stays in the single-server review. Bound parallel reads on large rosters. */
internal suspend fun ServiceGateway.connectorHealth(): List<BotHealth> = coroutineScope {
    profiles.chunked(3).flatMap { batch ->
        batch.map { target ->
            async {
                val snapshot = optionalRead { servers(target, status = true) }
                checkScope(target)
                BotHealth(target, snapshot)
            }
        }.awaitAll()
    }
}

@Composable
internal fun ConnectorHealth(ui: ServiceUi, open: (String, String) -> Unit) {
    val data = readService(ui) { connectorHealth() }
    val readings = data.value.orEmpty()
    val issues = readings.flatMap { bot -> bot.issues.map { bot.profile to it } }
    val unknown = readings.filter { it.partial }
    ServiceList(ui) {
        item { Hint("Saved status across this gateway. Viewing status won’t start or test a server.") }
        feedback(data, "Checking Bots…")
        if (!data.loading && data.error.isEmpty() && issues.isEmpty() && unknown.isEmpty()) {
            item { Hint("No connectors need attention.") }
        }
        entries("Needs attention", issues) { (bot, server) ->
            ServiceRow(server.name + " · @" + bot, details(server.host, server.transport), status = server.state,
                enabled = !data.loading && data.error.isEmpty(), danger = true) { open(bot, server.name) }
        }
        entries("Incomplete status", unknown) { reading ->
            ServiceRow("@" + reading.profile, "Couldn’t verify every connector. Refresh to try again.")
        }
        entries("Checked", readings.filterNot { it.partial || it.issues.isNotEmpty() }) { reading ->
            val count = reading.servers.orEmpty().count { it.enabled }
            ServiceRow("@" + reading.profile, if (count == 1) "1 enabled connector" else "$count enabled connectors")
        }
    }
}
