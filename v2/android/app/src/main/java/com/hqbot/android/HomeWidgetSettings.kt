package com.hqbot.android

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.TilePin
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

@Composable internal fun HomeWidgetSettings(m: HqModel) {
    val context = LocalContext.current
    val api = m.api
    val demo = m.engine == Engine.DEMO
    val canRead = api != null && m.online && m.engine != Engine.OPENCLAW && !m.switching
    var kind by remember { mutableStateOf(WidgetKind.Tasks) }
    val pref = WidgetChoice.from(m.prefs, kind)
    val library = m.prefs.child("library")
    val available = canRead && m.pages.any { it.id == kind.route }
    var revision by remember { mutableIntStateOf(0) }
    var tiles by remember(api) { mutableStateOf<List<TilePin>?>(null) }
    var choice by remember(api, kind, pref) { mutableStateOf(pref) }
    var preview by remember(choice, api, available) { mutableStateOf<Pair<WidgetFrame, Bitmap?>?>(null) }
    var error by remember(choice, api, available) { mutableStateOf(false) }
    var confirm by remember(choice, api, available) { mutableStateOf(false) }
    val source = choice
    LaunchedEffect(api, kind, source, revision, available, m.prefs.optJSONObject("library")) {
        preview = null
        error = false
        if (!available || api == null) return@LaunchedEffect
        try {
            val checked = withTimeoutOrNull(15_000) {
                if (kind == WidgetKind.Tile) tiles = withContext(Dispatchers.IO) { homeTiles(api, library) }
                if (source != null) preview = withContext(Dispatchers.IO) {
                    val result = widgetFrame(api, library, source)
                    val image = result.art()
                    check(result.image == null || image != null)
                    result to image
                }
                true
            }
            error = checked == null
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { error = true }
    }
    fun choose(value: String) {
        choice = pref?.takeIf { it.selection == value } ?: WidgetChoice(kind, value)
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(bottom = 28.dp)) {
        Text(if (demo) "Try both widgets without changing your home screen."
            else "Choose what people can see on your home screen. All widgets of each kind use the same selection on this gateway.",
            Modifier.padding(horizontal = 20.dp, vertical = 8.dp), color = muted)
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            WidgetKind.entries.forEach { item ->
                FilterChip(kind == item, { kind = item }, label = { Text(item.nameOnHome) },
                    modifier = Modifier.heightIn(min = 48.dp).testTag("widgets.kind." + item.name))
            }
        }
        if (!available) {
            Text(if (canRead) "Turn on Tasks in Workspace & Tasks to choose a view."
                else "Reconnect to review your widget.", Modifier.padding(20.dp))
        } else if (kind == WidgetKind.Tasks) {
            Section("Task view")
            for ((id, name) in widgetTaskViews) LinkRow(name, "tasks", onClick = { choose(id) },
                trailing = { RadioButton(source?.selection == id, null) })
        } else {
            Section("Approved tiles")
            val options = tiles
            if (options == null && !error) LinearProgressIndicator(Modifier.fillMaxWidth())
            else if (options.isNullOrEmpty()) LinkRow("Open Tiles", "pinned",
                "Approve a picture or report in Tiles first. Web links won’t appear here.", { m.navigate("pinned") })
            else options.forEach { pin ->
                LinkRow(pin.name, "pinned", m.bots.firstOrNull { it.key == pin.profile }?.name.orEmpty(),
                    { choose(pin.source) }, { RadioButton(source?.selection == pin.source, null) })
            }
        }
        val ready = preview
        if (error) LinkRow("Refresh widget", "refresh", "Couldn’t confirm this preview. Check the source and try again.",
            { revision++ })
        else if (available && source != null && ready == null) LinearProgressIndicator(Modifier.fillMaxWidth())
        else if (available && source != null && ready != null) {
            Section("Preview")
            val applied = source == pref
            WidgetSample(ready.first, ready.second, applied) { m.openWidget(it) }
            if (applied) {
                if (!demo) LinkRow("Add to home screen", "pin", "Confirm with your launcher.", {
                    if (!pinSummary(context, kind)) m.notice =
                        "Hold an empty spot on the home screen, choose Widgets, then HQ " + kind.nameOnHome + "."
                })
                LinkRow("Open in HQ", "apps", ready.first.title, { m.openWidget(ready.first.link) })
                LinkRow("Refresh preview", "refresh", onClick = { revision++; m.widgetRevision++ })
            } else Button({ confirm = true }, Modifier.padding(horizontal = 20.dp).testTag("widgets.choose")) {
                Text(if (demo) "Try this widget" else "Use this widget")
            }
        }
        if (pref != null) LinkRow("Hide widget content", "close", "Clear this preview and stop refreshing it.", {
            m.set(kind.pref, null)
            choice = null
            if (!demo) LauncherWidgets.clear(context, kind)
        })
        Text("Content refreshes while HQ is open. Changing gateways or hiding the source clears the old preview.",
            Modifier.padding(horizontal = 20.dp, vertical = 10.dp), style = MaterialTheme.typography.bodySmall, color = muted)
    }
    if (confirm && source != null && preview != null && api != null) Confirm(
        if (demo) "Try this sample widget?" else "Show this on the home screen?",
        if (demo) "You can try opening it here. Nothing will be added to your launcher."
        else "The launcher will see this preview and future updates, including changes made by Bots. Everyone using this device can see it.",
        if (demo) "Use sample" else "Show content", { confirm = false }
    ) {
        if (m.api === api && m.currentGateway(api) && !m.switching && m.inForeground && m.pages.any { it.id == source.kind.route })
            m.set(source.kind.pref, source.json())
    }
}

@Composable private fun WidgetSample(frame: WidgetFrame, art: Bitmap?, enabled: Boolean, open: (String) -> Unit) {
    Surface(color = Color(0xff22212c), contentColor = Color(0xfffaf9ff), shape = MaterialTheme.shapes.extraLarge,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 10.dp).testTag("widgets.preview")) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Image(androidx.compose.ui.res.painterResource(R.drawable.hq_icon), null, Modifier.size(28.dp))
                Text(frame.title, style = MaterialTheme.typography.titleMedium, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            Text(frame.detail, color = Color(0xffc7bbff), style = MaterialTheme.typography.labelLarge,
                modifier = Modifier.padding(vertical = 4.dp))
            if (art != null) Image(art.asImageBitmap(), frame.title,
                Modifier.fillMaxWidth().height(if (frame.image == null) 80.dp else 156.dp))
            frame.lines.take(if (art == null) 3 else 1).forEachIndexed { index, line ->
                Box(Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("widgets.row." + index)
                    .clickable(enabled = enabled) { open(line.link) }, contentAlignment = androidx.compose.ui.Alignment.CenterStart) {
                    Text((if (frame.kind == WidgetKind.Tasks) "○  " else "") + line.label,
                        maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}
