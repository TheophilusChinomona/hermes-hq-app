package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable internal fun PortraitEditor(m: HqModel, original: Bot, look: Bot, change: (Bot) -> Unit, reload: () -> Unit) {
    val owner = m.account?.key
    val service = m.engine != Engine.OPENCLAW && !m.readOnly
    var preparing by remember { mutableStateOf(false) }
    var confirm by remember { mutableStateOf<Bot?>(null) }
    val pickPhoto = rememberPortraitPicker(m,
        { owner == m.account?.key && original.key == m.bot?.key && !m.switching && !m.changing },
        { preparing = it }, { change(look.copy(photo = it)) })
    val art = LocalHeads.current
    val portrait = look.portrait()
    val valid = look.name.trim().length in 1..80 && !preparing && !m.changing
    val design = portrait.style
    var round by remember { mutableIntStateOf(0) }
    val undo = remember(original) { mutableStateListOf<Portrait>() }
    fun select(next: Portrait) {
        if (next != portrait && look.photo.isEmpty()) {
            if (undo.size == 24) undo.removeAt(0)
            undo.add(portrait)
        }
        change(look.withFace(next))
    }
    fun choose(shape: String = portrait.form, tint: String = portrait.tone, dot: Boolean = portrait.dot,
               style: FaceStyle = design) {
        select(Portrait(style.formFor(shape), tint, portrait.seed, style.hq && dot, style))
    }
    val changed = original != m.bot
    Column(Modifier.padding(vertical = 14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Input("Display name", look.name) { change(look.copy(name = it.take(80))) }
            Input("Section", look.section) { change(look.copy(section = it.take(60))) }
        }
        Row(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Face", fontWeight = FontWeight.SemiBold, modifier = Modifier.weight(1f))
            TextButton({
                select(art.saved.ideas.roll(design.theme, RandomSequence(kotlin.random.Random.nextInt())))
                round++
            }) {
                Icon(Icons.Rounded.Shuffle, null)
                Text(" Shuffle")
            }
            if (undo.isNotEmpty()) IconButton({ change(look.withFace(undo.removeAt(undo.lastIndex))) }) {
                Icon(Icons.Rounded.Undo, "Undo face change")
            }
            TextButton(pickPhoto, enabled = !preparing && !m.changing) {
                Icon(Icons.Rounded.Photo, null)
                Text(" Photo")
            }
        }
        if (preparing) LinearProgressIndicator(Modifier.fillMaxWidth())
        PortraitChoices(original, look, round, { round++ }, ::select)
        if (look.photo.isNotEmpty()) TextButton({ choose() }, Modifier.padding(horizontal = 12.dp)) { Text("Use a face instead") }
        if (design.formOptions().isNotEmpty()) Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            design.formOptions().chunked(2).forEach { pair ->
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (form in pair) {
                        val chosen = look.photo.isEmpty() && portrait.form == form
                        val name = form.replaceFirstChar(Char::uppercase)
                        Box(Modifier.size(58.dp).clip(CircleShape)
                            .then(if (chosen) Modifier.background(well).border(2.dp, accent, CircleShape) else Modifier)
                            .selectable(chosen, role = Role.RadioButton) { choose(shape = form) }
                            .semantics { contentDescription = "$name face" }, contentAlignment = Alignment.Center) {
                            Face(look.copy(form = form, photo = "", activity = "", accentDot = false), 39.dp)
                        }
                    }
                }
            }
        }
        PortraitParts(look, ::select)
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp)) {
            (design.tones() + portrait.tone).distinct().forEach { name ->
                val color = Color(if (!design.hq) art.saved.swatch(name, darkMode) else art.palette(darkMode, name)[1])
                val selected = look.photo.isEmpty() && portrait.tone == name
                Box(Modifier.size(49.dp).clip(CircleShape).selectable(selected, role = Role.RadioButton) { choose(tint = name) }
                    .semantics { contentDescription = name.replaceFirstChar(Char::uppercase) + " color" }
                    .padding(6.dp).background(color, CircleShape), contentAlignment = Alignment.Center) {
                    if (selected) Icon(Icons.Rounded.Check, null, tint = if (color.luminance() > .3f) Color.Black else Color.White)
                }
            }
        }
        if (look.photo.isEmpty() && design.hq) Toggle("Accent dot", portrait.dot) { choose(dot = it) }
        if (look.photo.isEmpty() && !design.hq && !design.matrix && design.theme != "robot") {
            Text("Background", Modifier.padding(horizontal = 20.dp), fontWeight = FontWeight.SemiBold)
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                (if (design.shapes) FaceStyle.tiles else FaceStyle.tiles.drop(1)).forEach { tile ->
                    FilterChip(selected = design.tile == tile, onClick = { choose(style = design.copy(tile = tile)) },
                        label = { Text(tile.replaceFirstChar(Char::uppercase)) })
                }
            }
        }
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Button({
                m.setScoped("faces", original.key, look.localLook())
                m.notice = "Appearance saved on this device."
            }, Modifier.fillMaxWidth(), enabled = valid) { Text("Save on this device") }
            if (service && changed) {
                Text("The gateway has newer Bot information. Reload before making a shared change.", color = muted)
                OutlinedButton(reload) { Text("Reload Bot") }
            } else if (service && original.profileRevision >= 0 && original.headRevision >= 0) {
                OutlinedButton({ confirm = look }, Modifier.fillMaxWidth(), enabled = valid && m.online &&
                    original.localLook().toString() != look.localLook().toString()) {
                    Text(if (m.engine == Engine.DEMO) "Update sample Bot" else "Save to gateway")
                }
            }
            TextButton({
                m.setScoped("faces", original.key, null)
                reload()
            }, enabled = !preparing && !m.changing) { Text("Use original") }
        }
    }
    confirm?.let { edited ->
        AlertDialog(onDismissRequest = { confirm = null }, title = { Text("Update @" + original.key + "?") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Face(edited, 65.dp)
                    Text(edited.name.trim() + " · " + edited.section.trim().ifBlank { "Unassigned" })
                    Text(if (m.engine == Engine.DEMO) "This updates only the sample workspace."
                    else "Everyone using this Bot on " + m.account?.name + " will see the changes. Your local override will be removed.")
                    if (edited.photo != original.photo || original.hasAvatar && edited.portrait() != original.portrait()) {
                        Text(if (edited.photo.isEmpty()) "The existing profile picture will be removed."
                            else "The selected picture will become the Bot’s shared picture.")
                    }
                }
            }, confirmButton = {
                TextButton({ confirm = null; m.shareBotDesign(original, edited) }, enabled = valid && !changed) { Text("Update Bot") }
            }, dismissButton = { TextButton({ confirm = null }) { Text("Cancel") } })
    }
}
