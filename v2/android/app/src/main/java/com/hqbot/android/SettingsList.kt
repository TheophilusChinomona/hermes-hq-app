package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.KeyboardArrowRight
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Tab
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.hqbot.android.device.DeviceFeature
import com.hqbot.android.device.LocalDevicePreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun SettingsHeader(m: HqModel, searching: Boolean, query: String, onSearch: (Boolean) -> Unit,
    update: (String) -> Unit) {
    val strong = m.prefs.optBoolean("contrast")
    fun closeSearch() {
        update("")
        onSearch(false)
    }
    BackHandler(enabled = searching) { closeSearch() }
    if (searching) {
        val focus = remember { FocusRequester() }
        Box(Modifier.fillMaxWidth().focusRequester(focus)) {
            SearchField(query, "Search settings", update) {
                ActionIcon("Close search", Icons.Rounded.Close, ::closeSearch)
            }
        }
        var focusedOnce by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
        LaunchedEffect(focus) {
            if (!focusedOnce) {
                focus.requestFocus()
                focusedOnce = true
            }
        }
    } else {
        Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically) {
            PlateButton(strong) { ActionIcon("Back", Icons.Rounded.Close, m::back) }
            Text("Settings", Modifier.weight(1f).semantics { heading() }, textAlign = TextAlign.Center,
                fontWeight = FontWeight.SemiBold, fontSize = 18.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            PlateButton(strong) { ActionIcon("Search settings", "search") { onSearch(true) } }
        }
    }
}

@Composable
internal fun Modifier.directoryRow(first: Boolean, last: Boolean): Modifier {
    val top = if (first) 26.dp else 0.dp
    val bottom = if (last) 26.dp else 0.dp
    val color = LocalScreenCard.current.takeUnless { it == Color.Unspecified }
        ?: if (darkMode) MaterialTheme.colorScheme.surfaceContainerHigh else MaterialTheme.colorScheme.surface
    return fillMaxWidth().padding(horizontal = 16.dp)
        .clip(RoundedCornerShape(top, top, bottom, bottom)).background(color)
}

internal fun LazyListScope.settingsRows(m: HqModel, groups: Map<String, List<Place>>) {
    for ((title, pages) in groups) {
        if (title.isNotBlank()) item(key = "heading-$title") {
            Text(title, Modifier.fillMaxWidth().padding(start = 28.dp, end = 20.dp, top = 16.dp, bottom = 9.dp)
                .semantics { heading() }, color = muted, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        } else item(key = "settings-start") { Spacer(Modifier.height(10.dp)) }
        items(pages.size, key = { pages[it].id }) { index ->
            val page = pages[index]
            Column(Modifier.directoryRow(index == 0, index == pages.lastIndex)) {
                Row(Modifier.fillMaxWidth().testTag("settings.row." + page.id)
                    .clickable(role = Role.Button, onClickLabel = "Open " + page.label) { m.navigate(page.id) }
                    .heightIn(min = (44 + LocalRowSpacing.current.padding * 2).dp)
                    .padding(horizontal = 15.dp, vertical = LocalRowSpacing.current.padding.dp),
                    verticalAlignment = Alignment.CenterVertically) {
                    if (page.id == "gateway") SettingsAccount(m) else SettingsOption(m, page)
                    if (page.id in m.pins) HqIcon("pin", 16.dp, tint = muted, modifier = Modifier.padding(end = 6.dp))
                    Icon(Icons.AutoMirrored.Rounded.KeyboardArrowRight, null, Modifier.size(20.dp),
                        tint = muted.copy(alpha = if (m.prefs.optBoolean("contrast")) 1f else .58f))
                }
                if (index != pages.lastIndex) {
                    val inset = when {
                        page.id != "gateway" -> 52.dp
                        compactAccountRow() -> 57.dp
                        else -> 81.dp
                    }
                    HorizontalDivider(Modifier.padding(start = inset, end = 14.dp),
                        thickness = .7.dp, color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}

@Composable
private fun compactAccountRow() = LocalConfiguration.current.screenWidthDp / LocalDensity.current.fontScale < 300f

@Composable
private fun RowScope.SettingsAccount(m: HqModel) {
    val context = LocalContext.current.applicationContext
    val gateway = (m.api as? HermesGateway)?.takeIf(m::currentGateway)
    var version by remember(gateway) { mutableStateOf<String?>(null) }
    LaunchedEffect(gateway, m.inForeground) {
        if (gateway == null || !m.inForeground) return@LaunchedEffect
        try {
            val latest = gateway.version()
            if (gateway === m.api && m.currentGateway(gateway)) version = latest
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: java.io.IOException) {
            // A missing status endpoint doesn't change the authenticated connection.
        }
    }
    val icon by produceState(launcherChoices.first(), context) {
        withContext(Dispatchers.IO) { runCatching { LauncherAccess(context).current().singleOrNull() }.getOrNull() }
            ?.let { value = it }
    }
    val compact = compactAccountRow()
    Image(painterResource(icon.picture(darkMode)), null, Modifier.padding(vertical = 12.dp)
        .size(if (compact) 34.dp else 52.dp).clip(RoundedCornerShape(27)).scale(1.35f))
    Spacer(Modifier.width(if (compact) 8.dp else 14.dp))
    Column(Modifier.weight(1f).padding(end = 4.dp).padding(vertical = if (compact) 8.dp else 0.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(m.account?.name ?: "Gateways", Modifier.fillMaxWidth().testTag("settings.gateway.name"),
            fontSize = if (compact) 17.sp else 20.sp, lineHeight = if (compact) 22.sp else 25.sp,
            letterSpacing = 0.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 2, overflow = TextOverflow.Ellipsis)
        Row(verticalAlignment = Alignment.CenterVertically) {
            val status = when (m.link) {
                LinkState.STARTING, LinkState.CONNECTING -> "Connecting"
                LinkState.ONLINE -> if (m.engine == Engine.DEMO) "Sample workspace" else "Connected"
                LinkState.OFFLINE -> "Offline"
                LinkState.SIGN_IN -> "Sign in"
            }
            val count = m.bots.size
            val service = when (m.engine) {
                Engine.OPENCLAW -> "OpenClaw"
                Engine.HERMES -> version?.let { "Hermes $it" } ?: "Hermes"
                Engine.DEMO -> ""
            }
            Box(Modifier.size(8.dp).background(if (m.online) Color(0xff28ac65) else muted, CircleShape))
            Spacer(Modifier.width(6.dp))
            val roster = if (count == 1) "1 Bot" else "$count Bots"
            val details = listOf(service, if (m.account?.readOnly == true) "Read-only" else "")
                .filter(String::isNotEmpty).joinToString(" · ")
            Text(listOf("$status · $roster", details).filter(String::isNotEmpty)
                .joinToString(if (compact) "\n" else " · "),
                color = muted, fontSize = 14.sp, lineHeight = 18.sp)
        }
    }
}

@Composable
private fun RowScope.SettingsOption(m: HqModel, page: Place) {
    val value = when (page.id) {
        "appearance" -> m.prefs.activeSkin(m.engine).name
        "sounds" -> if (m.prefs.optBoolean("replySound", true)) cueNames[m.prefs.completionSound() - 1] else "Off"
        "device-access" -> {
            val prefs = LocalDevicePreferences.current
            val enabled = DeviceFeature.entries.count { prefs?.isEnabled(it, m.engine == Engine.DEMO) == true }
            if (enabled == 0) "Off" else "$enabled enabled"
        }
        else -> ""
    }
    val twoLines = LocalDensity.current.fontScale > 1.15f ||
        LocalConfiguration.current.screenWidthDp < 360
    when (page.id) {
        "edit-tabs" -> Box(
            Modifier.size(30.dp).background(muted, RoundedCornerShape(8.dp)),
            contentAlignment = Alignment.Center
        ) {
            Icon(Icons.Outlined.Tab, null, Modifier.size(19.dp), tint = MaterialTheme.colorScheme.surface)
        }
        "profiles" -> Icon(Icons.Outlined.AccountCircle, null, Modifier.size(23.dp),
            tint = MaterialTheme.colorScheme.error)
        else -> HqIcon(page.icon, 23.dp, tint = accent)
    }
    Spacer(Modifier.width(13.dp))
    Column(Modifier.weight(1f)) {
        Text(page.label, fontSize = 17.sp, lineHeight = 22.sp)
        if (twoLines && value.isNotBlank()) Text(value, fontSize = 14.sp, color = muted)
    }
    if (value.isNotBlank() && !twoLines) Text(value, Modifier.widthIn(max = 142.dp).padding(start = 4.dp),
        color = muted, fontSize = 15.sp, lineHeight = 20.sp, textAlign = TextAlign.End,
        maxLines = 2, overflow = TextOverflow.Ellipsis)
}
