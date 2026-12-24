package com.hqbot.android

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.roundToInt

private fun Backdrop.label(presets: List<BackdropPreset>) = when (source) {
    "app" -> "Same as App"
    "chats" -> "Chat default"
    "color" -> "Custom · #$color"
    "photo" -> "Your Photo"
    else -> presets.firstOrNull { it.id == source }?.title ?: "None"
}

@Composable internal fun BackgroundLinks(m: HqModel) {
    val presets = LocalBackgroundArt.current
    for (place in listOf(BackgroundPlace.APP, BackgroundPlace.CHATS)) {
        LinkRow(place.title, "photos", Backdrop.read(m.prefs, place).label(presets), { m.navigate(place.route) })
    }
}

@Composable internal fun AppearanceLayout(m: HqModel) {
    var resetting by remember { mutableStateOf(false) }
    SettingAnchor(m, "appearance", DENSITY) {
        Column {
            Section("Spacing")
            Segments(RowSpacing.entries.map { it.label }, RowSpacing.read(m.prefs).ordinal) {
                m.set(DENSITY, RowSpacing.entries[it].name)
            }
        }
    }
    SettingAnchor(m, "appearance", ACTIVITY_RING) {
        Toggle("Working ring", m.prefs.optBoolean(ACTIVITY_RING, true),
            "Outline a Bot’s face while it works.") { m.set(ACTIVITY_RING, it) }
    }
    SettingAnchor(m, "appearance", TOP_EDGE) {
        Toggle("Top edge activity", m.prefs.optBoolean(TOP_EDGE),
            "Show a progress line at the top of an active chat.") { m.set(TOP_EDGE, it) }
    }
    SettingAnchor(m, "appearance", "resetAppearance") {
        LinkRow("Reset appearance", "appearance", "Restore the theme, spacing, faces layout and backgrounds.",
            { resetting = true })
    }
    if (resetting) {
        val sync = SharedDoc.SETTINGS.enabled(m.prefs)
        val syncNotice = if (sync) " Synced theme settings will change on other connected devices." else ""
        Confirm("Reset appearance?", "This clears custom backgrounds, including photos and individual chat overrides on this device. " +
            "Your chat preferences, Bot portraits, pins and drafts stay in place." + syncNotice,
            "Reset", { resetting = false }, dangerous = true) { m.resetAppearance() }
    }
}

@Composable
internal fun BackgroundPage(m: HqModel, place: BackgroundPlace) {
    val account = m.account?.key ?: return
    val chat = if (place == BackgroundPlace.THREAD) m.selected?.key ?: return else ""
    key(account, chat, place) { BackgroundPicker(m, place, account, chat) }
}

@Composable
private fun BackgroundPicker(m: HqModel, place: BackgroundPlace, account: String, chat: String) {
    val catalog = LocalBackgroundArt.current
    val initial = remember { Backdrop.read(m.prefs, place, chat) }
    var selected by remember { mutableStateOf(initial) }
    var custom by remember { mutableStateOf(false) }
    var preparing by remember { mutableStateOf(false) }
    var discard by remember { mutableStateOf(false) }
    var picked by remember { mutableStateOf<Pair<String, ByteArray>?>(null) }
    val image = picked?.takeIf { it.first == selected.photo }?.second
    val actual = remember(m.prefs, selected) { m.prefs.resolvedBackdrop(place, chat, selected) }
    val current = place == BackgroundPlace.THREAD
    val app = place == BackgroundPlace.APP
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            preparing = true
            try {
                val bytes = withContext(Dispatchers.IO) {
                    if (uri.scheme != "content" || uri.authority.isNullOrBlank() || uri.authority == context.packageName + ".files")
                        throw GatewayError("Select a picture from Photos.")
                    val photo = normalizePhoto("Background", "image/jpeg", 6 * 1024 * 1024, 2560) {
                        context.contentResolver.openInputStream(uri) ?: throw GatewayError("Choose the photo again.")
                    } ?: throw GatewayError("Choose a still picture.")
                    photo.open().use { it.readBytes() }
                }
                if (m.account?.key == account && m.nav.page == place.route && !m.switching) {
                    val token = id()
                    picked = token to bytes
                    selected = selected.choose("photo", file = token)
                }
            } catch (e: Exception) { m.warn(e) }
            finally { preparing = false }
        }
    }
    val dirty = selected != initial
    BackHandler(dirty && !discard && !custom) { discard = true }
    val grid = rememberLazyGridState()
    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        LazyVerticalGrid(GridCells.Adaptive(92.dp), state = grid,
            modifier = Modifier.weight(1f).fillMaxWidth().testTag("background.gallery"),
            contentPadding = PaddingValues(horizontal = 14.dp, vertical = 12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column {
                    BackgroundPreview(m, actual, image, app)
                    if (current) {
                        Text("Only for " + (m.selected?.title?.ifBlank { null } ?: "this chat") + ".",
                            Modifier.padding(top = 10.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
                        Toggle("Use chat default", selected.source == "chats",
                            "Follow the background for all chats.") {
                            selected = if (it) selected.choose("chats") else actual.copy(bubble = selected.bubble)
                        }
                    }
                    if (!app && selected.source != "chats") Toggle("Use App Background", selected.source == "app",
                        "Use the app picture with a separate wash and blur.") {
                        selected = if (it) selected.choose("app") else actual.copy(bubble = selected.bubble)
                    }
                    if (actual.active && selected.source != "chats") {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Text("Wash")
                            Slider(selected.wash.toFloat(), { selected = selected.copy(wash = it.roundToInt()) },
                                valueRange = 0f..80f, modifier = Modifier.weight(1f).padding(horizontal = 12.dp)
                                    .testTag("background.wash").semantics {
                                        contentDescription = "Wash"
                                        stateDescription = selected.wash.toString() + " percent"
                                    })
                            Text(selected.wash.toString() + "%")
                        }
                        if (!actual.solid) Toggle("Blur", selected.blur) { selected = selected.copy(blur = it) }
                        if (app) {
                            Text("Cards", fontWeight = FontWeight.Medium)
                            Segments(CardLook.entries.map { it.name }, selected.cards.ordinal) {
                                selected = selected.copy(cards = CardLook.entries[it])
                            }
                        }
                    }
                    if (current) {
                        Toggle("Use default message color", selected.bubble.isBlank()) {
                            selected = selected.copy(bubble = if (it) "" else actual.bubble.ifEmpty { "blue" })
                        }
                        if (selected.bubble.isNotEmpty()) ColorChoices(accents, selected.bubble) {
                            selected = selected.copy(bubble = it)
                        }
                    }
                    if (preparing) LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text("Backgrounds are saved only on this device.", color = muted, style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(vertical = 8.dp))
                }
            }
            item {
                PictureChoice(m, "None", "none", selected.source == "none", null) { selected = selected.choose("none") }
            }
            item {
                PictureChoice(m, "Your Photo", "photo", selected.source == "photo",
                    if (selected.source == "photo") selected else null, image) {
                    if (!preparing) picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
            }
            item {
                PictureChoice(m, "Custom color", "color", selected.source == "color",
                    if (selected.source == "color") selected else null) { custom = true }
            }
            catalog.groupBy { it.group }.forEach { (group, presets) ->
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(group, Modifier.padding(top = 10.dp).semantics { heading() }, fontWeight = FontWeight.SemiBold)
                }
                items(presets, key = { it.id }) {
                    PictureChoice(m, it.title, it.id, it.id == selected.source, Backdrop(it.id, 0)) {
                        selected = selected.choose(it.id)
                        scope.launch { grid.scrollToItem(0) }
                    }
                }
            }
        }
        HorizontalDivider()
        Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(selected.label(catalog), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
            Button({
                if (m.account?.key == account) m.saveLook(place, chat, selected, image)
            }, modifier = Modifier.testTag("background.apply"), enabled = !preparing && !m.switching && dirty) { Text("Apply") }
        }
    }
    if (custom) CustomBackdropColor(selected.color, { custom = false }) {
        selected = selected.choose("color", rgb = it)
        scope.launch { grid.scrollToItem(0) }
    }
    if (discard) Confirm("Discard background changes?", "Your previous background will stay in place.", "Discard",
        { discard = false }, true, m::back)
}

@Composable
private fun BackgroundPreview(m: HqModel, actual: Backdrop, image: ByteArray?, app: Boolean) {
    val bot = m.bot?.let(m::styled)
    val choice = actual.bubble.ifBlank {
        if (m.nav.page == BackgroundPlace.THREAD.route) m.prefs.messageColor(bot?.key.orEmpty(), "", "")
        else m.prefs.text("bubble")
    }
    val paint = bubblePaint(choice, bot?.portrait()?.tone.orEmpty(), LocalSkin.current, m.prefs.optBoolean("contrast"))
    val outgoing = (paint?.fill ?: LocalSkin.current.outgoing).paintColor
    val outgoingText = (paint?.text ?: LocalSkin.current.outgoingText).paintColor
    val style = RoundedCornerShape(20.dp)
    Box(Modifier.fillMaxWidth().heightIn(min = 145.dp).clip(style).border(1.dp, well, style)
        .testTag("background.preview")) {
        BackgroundArt(m, actual, Modifier.matchParentSize(), image)
        val fill = if (app) cardSurface(actual.cards, m.prefs.optBoolean("contrast")) else well
        Column(Modifier.fillMaxWidth().padding(15.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (app) {
                listOf("Chat", "Notifications").forEach { label ->
                    Row(Modifier.fillMaxWidth().background(if (fill == Color.Unspecified) Color.Transparent else fill, RoundedCornerShape(14.dp))
                        .padding(14.dp), verticalAlignment = Alignment.CenterVertically) {
                        HqIcon(if (label == "Chat") "chat" else "notifications", tint = accent)
                        Text(label, Modifier.padding(start = 10.dp))
                    }
                }
            } else {
                Surface(Modifier.align(Alignment.End), color = outgoing, shape = RoundedCornerShape(18.dp)) {
                    Text("What’s next?", Modifier.padding(horizontal = 14.dp, vertical = 10.dp), color = outgoingText)
                }
                Surface(Modifier.align(Alignment.Start), color = well, shape = RoundedCornerShape(18.dp)) {
                    Text("Review the gallery prints.", Modifier.padding(horizontal = 14.dp, vertical = 10.dp), color = ink)
                }
            }
        }
    }
}

@Composable
private fun PictureChoice(m: HqModel, title: String, code: String, selected: Boolean, sample: Backdrop?,
                          bytes: ByteArray? = null, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))
        .testTag("background.$code").selectable(selected, role = Role.RadioButton, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally) {
        val shape = RoundedCornerShape(14.dp)
        Box(Modifier.fillMaxWidth().height(96.dp).clip(shape).background(well)
            .border(if (selected) 3.dp else 1.dp, if (selected) accent else MaterialTheme.colorScheme.outlineVariant, shape),
            contentAlignment = Alignment.Center) {
            if (sample != null) BackgroundArt(m, sample, Modifier.matchParentSize(), bytes, thumbnail = true)
            else Icon(when (code) {
                "photo" -> Icons.Rounded.AddPhotoAlternate
                "color" -> Icons.Rounded.Palette
                else -> Icons.Rounded.Block
            }, null, tint = accent)
            if (selected) Icon(Icons.Rounded.Check, null, Modifier.align(Alignment.BottomEnd)
                .padding(6.dp).background(accent, CircleShape).padding(3.dp).size(17.dp), tint = MaterialTheme.colorScheme.onPrimary)
        }
        Text(title, Modifier.padding(vertical = 6.dp), style = MaterialTheme.typography.labelMedium)
    }
}

@Composable internal fun CustomBackdropColor(initial: String, close: () -> Unit, select: (String) -> Unit) {
    var input by remember { mutableStateOf(initial.ifEmpty { "6751D9" }) }
    val color = washColor(input)
    AlertDialog(onDismissRequest = close, title = { Text("Custom color") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Box(Modifier.fillMaxWidth().height(64.dp).background(if (color == null) well
                    else Color(0xff000000.toInt() or color.toInt(16)), RoundedCornerShape(14.dp)))
                Input("Hex color", input) { input = it.take(7) }
                Text("Use six digits, like #6751D9. HQ adjusts the shade for light and dark.", style = MaterialTheme.typography.bodyMedium)
            }
        },
        dismissButton = { TextButton(close) { Text("Cancel") } },
        confirmButton = { TextButton({ color?.let(select); close() }, enabled = color != null) { Text("Use color") } })
}
