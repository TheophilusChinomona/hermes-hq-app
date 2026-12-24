package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlin.random.Random

internal fun Bot.withFace(choice: Portrait) = copy(form = choice.form, color = choice.tone,
    seed = choice.seed, faceStyle = choice.style, accentDot = choice.dot && choice.style.hq, photo = "")

internal fun Portrait.switchTheme(theme: String): Portrait {
    if (theme == style.theme) return this
    val next = FaceStyle.read(style.themed(theme).record())
    return copy(style = next, form = next.formFor(form), tone = next.tintFor(tone), dot = false)
}

@Composable private fun PickFace(
    bot: Bot, title: String, selected: Boolean, tag: String, modifier: Modifier = Modifier, pick: () -> Unit
) {
    val corners = RoundedCornerShape(16.dp)
    Column(modifier.testTag(tag).clip(corners).then(if (selected) Modifier.background(well)
        .border(2.dp, accent, corners) else Modifier).selectable(selected, role = Role.RadioButton, onClick = pick)
        .padding(vertical = 7.dp, horizontal = 2.dp), horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Face(bot.copy(activity = ""), 46.dp)
        Text(title, style = MaterialTheme.typography.labelMedium, textAlign = TextAlign.Center,
            color = if (selected) accent else ink)
    }
}

@Composable internal fun PortraitChoices(
    original: Bot, look: Bot, round: Int, nextRound: () -> Unit, pick: (Portrait) -> Unit
) {
    val catalog = LocalHeads.current.saved.ideas
    val current = look.portrait()
    val theme = current.style.theme
    var showDescription by remember { mutableStateOf(false) }
    var text by remember { mutableStateOf("") }
    val inset = Modifier.fillMaxWidth().padding(horizontal = 20.dp)
    OutlinedButton({ showDescription = !showDescription }, inset.testTag("face.describe")) {
        Icon(Icons.Rounded.AutoAwesome, null, Modifier.size(19.dp))
        Spacer(Modifier.width(8.dp))
        Text("Describe it")
        Spacer(Modifier.weight(1f))
        Icon(if (showDescription) Icons.Rounded.ExpandLess else Icons.Rounded.ExpandMore, null)
    }
    if (showDescription) {
        val result = remember(text, current) { catalog.describe(text, current) }
        Column(inset, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedTextField(text, { text = it.take(256) }, Modifier.fillMaxWidth().testTag("face.description"),
                label = { Text("What should it look like?") }, placeholder = { Text("A blue robot with goggles") },
                maxLines = 3, shape = RoundedCornerShape(16.dp))
            if (result == null) Text(if (text.isBlank()) "Describe a color, shape, subject or emoji. This stays on your device."
                else "Try a color or a shape, like a pink bunny.", color = muted, style = MaterialTheme.typography.bodySmall)
            else Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Face(look.withFace(result.portrait).copy(activity = ""), 54.dp)
                Text(result.understood.joinToString(" · "), Modifier.weight(1f), style = MaterialTheme.typography.bodySmall)
                Button({ pick(result.portrait); showDescription = false }, Modifier.testTag("face.use")) { Text("Use") }
            }
        }
    }
    Text("Theme", inset, fontWeight = FontWeight.SemiBold)
    BoxWithConstraints(inset.selectableGroup()) {
        val columns = if (maxWidth.value / LocalDensity.current.fontScale < 270f) 2 else 4
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            for (line in FaceOptions.offeredThemes.chunked(columns)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (option in line) {
                        val choice = current.switchTheme(option)
                        PickFace(look.withFace(choice), FaceOptions.label("theme", option), theme == option && look.photo.isEmpty(),
                            "face.theme." + option, Modifier.weight(1f)) { pick(choice) }
                    }
                }
            }
        }
    }
    Row(inset, verticalAlignment = Alignment.CenterVertically) {
        Text("Ideas for " + look.name.ifBlank { original.name }, Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
        IconButton(nextRound, Modifier.testTag("face.more")) { Icon(Icons.Rounded.Refresh, "More ideas") }
    }
    val ideas = remember(original.key, original.name, original.description, theme, round) {
        catalog.suggestions(original, theme, round)
    }
    key(theme, round) {
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for ((index, idea) in ideas.withIndex()) {
                val selected = current == idea && look.photo.isEmpty()
                val label = listOf(FaceOptions.label("theme", theme), idea.tone, when (theme) {
                    "robot" -> idea.style.robot
                    "dots" -> idea.style.pattern
                    "glyph" -> idea.style.glyph
                    "orb", "pixel" -> ""
                    else -> idea.form
                }).filter(String::isNotEmpty).joinToString(" · ")
                val shape = RoundedCornerShape(16.dp)
                Box(Modifier.size(66.dp).clip(shape).testTag("face.idea." + index)
                    .then(if (selected) Modifier.background(well).border(2.dp, accent, shape) else Modifier)
                    .selectable(selected, role = Role.RadioButton) { pick(idea) }
                    .semantics { contentDescription = "Idea " + (index + 1) + ", " + label },
                    contentAlignment = Alignment.Center) {
                    Face(look.withFace(idea).copy(activity = ""), 50.dp)
                }
            }
        }
    }
}

@Composable internal fun PortraitParts(look: Bot, pick: (Portrait) -> Unit) {
    val shown = look.portrait()
    val design = shown.style
    val inset = Modifier.fillMaxWidth().padding(horizontal = 20.dp)
    @Composable fun options(label: String, name: String, values: List<String>, variant: (String) -> FaceStyle) {
        Text(label, inset, fontWeight = FontWeight.SemiBold)
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = 14.dp).selectableGroup(),
            horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            for (value in values) {
                val alternative = shown.copy(style = variant(value))
                PickFace(look.withFace(alternative), FaceOptions.label(name, value), alternative == shown && look.photo.isEmpty(),
                    "face.$name.$value", Modifier.widthIn(min = 74.dp, max = 130.dp)) { pick(alternative) }
            }
        }
    }
    when (design.theme) {
        "robot" -> {
            options("Head", "shape", FaceOptions.offeredShapes) { design.copy(robot = it) }
            options("Visor", "visor", FaceOptions.visors) { design.copy(visor = it) }
            options("Shell", "shell", FaceOptions.shells) { design.copy(shell = it) }
            options("Antenna", "antenna", FaceOptions.antennas) { design.copy(antenna = it) }
            options("Ears", "ears", FaceOptions.ears) { design.copy(ears = it) }
        }
        "dots" -> options("Expression", "pattern", FaceOptions.patterns) { design.copy(pattern = it) }
        "orb" -> Toggle("Eyes", design.eyes) { pick(shown.copy(style = design.copy(eyes = it))) }
        "glyph" -> {
            // Preserve in-progress input (including an empty value or a partial emoji cluster).
            var entry by remember { mutableStateOf(design.glyph) }
            LaunchedEffect(design.glyph) {
                if (cleanFaceGlyph(entry) != design.glyph) entry = design.glyph
            }
            OutlinedTextField(entry, {
                entry = it.take(64)
                pick(shown.copy(style = design.copy(glyph = cleanFaceGlyph(entry))))
            }, inset.testTag("face.letters"), label = { Text("Emoji or Letters") }, singleLine = true,
                supportingText = { Text("The picture uses one emoji or up to two letters.") },
                shape = RoundedCornerShape(16.dp))
        }
    }
    val remix = when {
        design.shapes && shown.form == "blob" -> "New Blob"
        design.theme == "pixel" -> "New Creature"
        design.theme == "orb" -> "New Light"
        else -> null
    }
    if (remix != null) TextButton({
        val seed = Random.nextInt(1, 1_000_001)
        pick(shown.copy(seed = if (seed == shown.seed) seed + 1 else seed))
    }, Modifier.padding(horizontal = 12.dp).testTag("face.remix")) {
        Icon(Icons.Rounded.Refresh, null, Modifier.size(18.dp))
        Text(" " + remix)
    }
}
