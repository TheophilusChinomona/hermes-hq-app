@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package com.hqbot.android

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import org.json.JSONArray
import org.json.JSONObject
import java.text.DateFormat
import java.util.Date

internal fun JSONObject.isMuted(profile: String, now: Long = timeNow()) =
    profile in namesOf("muted") || child("muteUntil").optLong(profile) > now

internal fun JSONObject.changeMute(key: String, hours: Int, now: Long = timeNow()): JSONObject {
    require(hours in listOf(-1, 0, 1, 8, 168))
    val until = child("muteUntil")
    val clean = JSONObject()
    for (profile in until.keys()) {
        val end = until.optLong(profile)
        if (end > now && profile != key) clean.put(profile, end)
    }
    if (hours > 0) clean.put(key, now + hours * 3600000L)
    val permanent = namesOf("muted").filterNot { it == key }.toMutableList()
    if (hours == -1) permanent.add(key)
    return copyObject().put("muted", JSONArray(permanent)).put("muteUntil", clean)
}

@Composable internal fun MuteOptions(m: HqModel) {
    val prefs = m.prefs
    val clock = LocalMuteClock.current
    LaunchedEffect(prefs, m.account?.key, clock, m.inForeground) {
        if (!m.inForeground) return@LaunchedEffect
        val until = prefs.child("muteUntil")
        if (until.length() == 0) return@LaunchedEffect
        val next = until.keys().asSequence().map { until.optLong(it) }.minOrNull() ?: return@LaunchedEffect
        clock.await(next)
        if (prefs === m.prefs) {
            val clean = JSONObject()
            val now = clock.now()
            for (key in until.keys()) if (until.optLong(key) > now) clean.put(key, until.optLong(key))
            m.set("muteUntil", clean)
        }
    }
    val target = m.bots.find { it.key == m.muteTarget } ?: return
    WorkspaceSheet(onDismissRequest = { m.muteTarget = null },
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        LazyColumn(Modifier.fillMaxWidth().navigationBarsPadding(), contentPadding = PaddingValues(bottom = 16.dp)) {
            item {
                Section("Mute " + m.styled(target).name)
                Text("Mute replies and completed background tasks on this device. Requests and failed turns can still alert you.",
                    color = muted, modifier = Modifier.padding(horizontal = 20.dp))
                for ((hours, title) in listOf(1 to "One hour", 8 to "Eight hours", 168 to "One week", -1 to "Until I unmute")) {
                    LinkRow(title, "notifications", onClick = { m.setMute(target.key, hours, clock.now()) })
                }
                LinkRow("Cancel", onClick = { m.muteTarget = null })
            }
        }
    }
}

internal fun JSONObject.muteLabel(profile: String): String {
    val until = child("muteUntil").optLong(profile)
    return if (until > timeNow()) "Muted until " + DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT).format(Date(until)) else ""
}

internal fun botPins(bots: List<Bot>, prefs: JSONObject): List<String> {
    if (prefs.has("botPins")) return prefs.namesOf("botPins").distinct()
    val main = bots.firstOrNull { it.key == "default" } ?: bots.firstOrNull() ?: return emptyList()
    return (listOf(main.key) + bots.filter { it.pinned }.map { it.key }).distinct()
}

internal fun hiddenBots(bots: List<Bot>, prefs: JSONObject): List<String> =
    if (prefs.has("hiddenBots")) prefs.namesOf("hiddenBots") else bots.filter(Bot::hidden).map(Bot::key)

internal fun orderedBots(bots: List<Bot>, prefs: JSONObject, latest: Map<String, ThreadRef?>): List<Bot> {
    if (prefs.optBoolean("alphabetical")) return bots.sortedBy { it.name.lowercase() }
    val manual = prefs.namesOf("rowOrder").distinct().withIndex().associate { it.value to it.index }
    return bots.sortedWith(compareBy<Bot> { manual[it.key] ?: Int.MAX_VALUE }.thenByDescending { latest[it.key]?.updated ?: 0L })
}

@Composable internal fun OrderBots(m: HqModel, initial: List<Bot>, pinned: List<String>, close: () -> Unit) {
    val before = remember { initial.map(Bot::key).toSet() }
    val originalPins = remember { pinned }
    var pins by remember { mutableStateOf(pinned.filter { it in before }) }
    var rows by remember { mutableStateOf(initial.map(Bot::key).filterNot { it in pinned }) }
    val originalRows = remember { m.prefs.namesOf("rowOrder") }
    val profiles = m.bots.associateBy { it.key }
    val changed = profiles.keys != before || botPins(m.bots, m.prefs) != originalPins || m.prefs.namesOf("rowOrder") != originalRows
    WorkspaceSheet(onDismissRequest = close, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
            TextButton(close) { Text("Cancel") }
            Spacer(Modifier.weight(1f))
            Text("Reorder Bots", style = MaterialTheme.typography.titleMedium)
            Spacer(Modifier.weight(1f))
            TextButton({
                m.saveBotOrder(pins + originalPins.filterNot { it in before }, rows + originalRows.filterNot { it in before })
                close()
            }, enabled = !changed) { Text("Save") }
        }
        if (changed) Text("The Bot list changed. Reopen it to see the new order.", color = muted, modifier = Modifier.padding(16.dp))
        LazyColumn(Modifier.fillMaxWidth().weight(1f, false)) {
            fun LazyListScope.group(title: String, keys: List<String>, update: (List<String>) -> Unit) {
                if (keys.isEmpty()) return
                item { Section(title) }
                itemsIndexed(keys, key = { _, name -> name }) { index, name ->
                    val bot = profiles[name]?.let(m::styled) ?: return@itemsIndexed
                    Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 5.dp),
                        verticalAlignment = Alignment.CenterVertically) {
                        Face(bot, 36.dp)
                        Text(bot.name, Modifier.padding(horizontal = 12.dp).weight(1f))
                        fun move(step: Int) = update(keys.toMutableList().apply { add(index + step, removeAt(index)) })
                        IconButton({ move(-1) }, enabled = index > 0) { Icon(Icons.Rounded.ArrowUpward, "Move " + bot.name + " up") }
                        IconButton({ move(1) }, enabled = index < keys.lastIndex) { Icon(Icons.Rounded.ArrowDownward, "Move " + bot.name + " down") }
                    }
                }
            }
            group("Pinned", pins) { pins = it }
            group("Manual order within sections", rows) { rows = it }
        }
    }
}
