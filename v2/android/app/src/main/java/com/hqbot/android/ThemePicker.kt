package com.hqbot.android

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import java.text.Normalizer
import java.util.Locale
import com.hqbot.android.clawtheme.*
import kotlinx.coroutines.CancellationException

internal const val SKIN_LINK = "pick-theme/"
private val themePunctuation = Regex("[^a-z0-9]+")
private fun String.skinTerms() = Normalizer.normalize(lowercase(Locale.ROOT), Normalizer.Form.NFD)
    .replace(Regex("\\p{M}"), "").replace(themePunctuation, " ").trim().split(" ")
    .filterNot { it in setOf("", "skin", "theme", "themes", "appearance", "color") }

internal fun themeMatches(query: String, pages: List<Place>, engine: Engine): List<SettingLink> {
    if (pages.none { it.id == "appearance" }) return emptyList()
    val tokens = query.skinTerms()
    if (tokens.isEmpty()) return emptyList()
    val exact = tokens.sumOf { it.length } < 3
    return skinsFor(engine).filter { skin ->
        if (exact) return@filter tokens == skin.name.skinTerms()
        val names = (skin.name + " " + skin.id).skinTerms()
        tokens.all { word -> names.any { it.startsWith(word) } }
    }.map { SettingLink("appearance", SKIN_LINK + it.id, it.name + " theme") }
}

@Composable
internal fun FollowGatewayTheme(m: HqModel) {
    val source = m.api as? ClawGateway ?: return
    if (m.nav.page == THEME_PAGE || !m.prefs.optBoolean(FOLLOW_GATEWAY_THEME) || !m.inForeground ||
        !m.currentGateway(source) || m.switching || !source.can(THEME_LIST)) return
    val epoch = source.connectionEpoch ?: return
    LaunchedEffect(source, epoch) {
        suspend fun follow() {
            if (!m.currentGateway(source) || source.connectionEpoch != epoch || !m.inForeground ||
                !m.prefs.optBoolean(FOLLOW_GATEWAY_THEME) || !source.can(THEME_LIST)) return
            val local = ThemeLocal(m.prefs.activeSkin(m.engine).id,
                m.prefs.text("theme").ifBlank { "system" }, allSkinIds, true)
            val owner = source.themeOwner(source::can)
            if (!owner.readable) return
            try {
                val catalog = ThemeCatalog.read(source.rpc(THEME_LIST), owner, allSkinIds)
                val selected = catalog.pull(local) ?: return
                if (source.connectionEpoch == epoch) m.followThemeFrom(source, local, selected)
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { /* Keep the local choice on unsupported or stale readings. */ }
        }
        follow()
        source.preferencesChanged.collect { follow() }
    }
}

@Composable
internal fun ThemeChooser(m: HqModel) {
    val owner = remember { m.account?.key }
    val current = m.prefs.activeSkin(m.engine)
    val catalog = remember(m.engine) { skinsFor(m.engine) }
    val desktop = m.prefs.optBoolean(DESKTOP_LOOK)
    val high = m.prefs.optBoolean("contrast")
    val mode = m.prefs.text("theme").ifBlank { "system" }
    val night = when (mode) { "dark" -> true; "light" -> false; else -> isSystemInDarkTheme() }
    val list = rememberLazyListState()
    val target = m.settingTarget?.takeIf { it.page == "appearance" && it.key.startsWith(SKIN_LINK) }
    val requested = target?.key?.removePrefix(SKIN_LINK)
    LaunchedEffect(target, catalog) {
        val position = catalog.indexOfFirst { it.id == requested }
        if (position >= 0) {
            list.scrollToItem(position + 1)
            kotlinx.coroutines.delay(2600)
            if (m.settingTarget == target) m.settingTarget = null
        }
    }
    LazyColumn(Modifier.fillMaxSize().testTag("themes.list"), state = list,
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item("display") {
            Column {
                Segments(listOf("System", "Light", "Dark"), listOf("system", "light", "dark").indexOf(mode).coerceAtLeast(0)) {
                    if (owner == m.account?.key) m.chooseTheme(current.id, listOf("system", "light", "dark")[it])
                }
                Toggle("Desktop Look", desktop, "Use the desktop palette for each theme.") { m.set(DESKTOP_LOOK, it) }
                val gateway = m.api as? ClawGateway
                if (gateway != null) key(gateway, gateway.connectionEpoch) {
                    val epoch = gateway.connectionEpoch
                    val valid = {
                        epoch != null && gateway.connectionEpoch == epoch && m.api === gateway && m.currentGateway(gateway) &&
                            m.inForeground && !m.switching && m.nav.page == THEME_PAGE && m.account?.key == owner
                    }
                    ClawThemeSettings(gateway, current.id, mode, allSkinIds, m.prefs.optBoolean(FOLLOW_GATEWAY_THEME),
                        gateway::can, valid, { id, appearance, enabled ->
                            if (valid()) m.chooseTheme(id, appearance, enabled)
                        }, { change -> gateway.submitTheme(change, valid) }, gateway.preferencesChanged)
                }
                if (current.fixed) Text(current.name + " uses one palette. Light and dark apply again when you switch themes.",
                    Modifier.padding(horizontal = 12.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
                if (m.prefs.has("accent") || m.prefs.has("bubble")) Text(
                    "Your custom colors stay in place. Choose Theme default in Appearance to use the theme colors.",
                    Modifier.padding(horizontal = 12.dp, vertical = 6.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
            }
        }
        items(catalog, key = { "skin." + it.id }) { skin ->
            if (skin.claw && skin == catalog.firstOrNull { it.claw }) Section("OpenClaw")
            val palette = remember(skin, night, desktop, high) { skin.colors(night, desktop).readable(high) }
            SkinRow(skin, palette, current == skin, requested == skin.id) {
                if (owner == m.account?.key && m.nav.page == THEME_PAGE) m.chooseTheme(skin.id)
            }
        }
    }
}

@Composable
private fun SkinRow(skin: Skin, colors: SkinColors, checked: Boolean, found: Boolean, choose: () -> Unit) {
    val shape = RoundedCornerShape(18.dp)
    val edge = if (checked || found) accent else MaterialTheme.colorScheme.outlineVariant
    val fill = if (found) accent.copy(alpha = .12f) else MaterialTheme.colorScheme.surface
    Row(Modifier.fillMaxWidth().testTag("theme." + skin.id).clip(shape).background(fill)
        .border(if (checked || found) 2.dp else 1.dp, edge, shape)
        .selectable(checked, role = Role.RadioButton, onClick = choose).padding(12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Surface(shape = RoundedCornerShape(10.dp), color = colors.page.paintColor,
            modifier = Modifier.size(90.dp, 64.dp).clearAndSetSemantics { }) {
            Column(Modifier.fillMaxSize().padding(6.dp), verticalArrangement = Arrangement.SpaceEvenly) {
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(10.dp).background(colors.accent.paintColor, CircleShape))
                    Box(Modifier.size(40.dp, 4.dp).background(colors.text.paintColor, CircleShape))
                }
                Box(Modifier.align(Alignment.End).size(48.dp, 13.dp).background(colors.outgoing.paintColor, CircleShape),
                    contentAlignment = Alignment.Center) {
                    Box(Modifier.size(32.dp, 3.dp).background(colors.outgoingText.paintColor, CircleShape))
                }
                Box(Modifier.size(60.dp, 13.dp).background(colors.bubble.paintColor, CircleShape),
                    contentAlignment = Alignment.Center) {
                    Box(Modifier.size(42.dp, 3.dp).background(colors.text.paintColor, CircleShape))
                }
            }
        }
        Column(Modifier.weight(1f)) {
            Text(skin.name, fontWeight = FontWeight.SemiBold)
            Text(skin.modeLabel, color = muted, style = MaterialTheme.typography.bodyMedium)
        }
        if (checked) Icon(Icons.Rounded.Check, null, tint = accent)
    }
}

@Composable
internal fun ThemeOverride(m: HqModel, label: String, field: String, fallback: Int) {
    val selected = m.prefs.text(field)
    Section(label)
    val chips = linkedMapOf("Theme default" to fallback.paintColor).apply { putAll(accents) }
    Box(Modifier.padding(horizontal = 15.dp).testTag("appearance." + field)) {
        ColorChoices(chips, selected.takeIf { it in accents } ?: "Theme default") {
            m.set(field, it.takeIf(accents::containsKey))
        }
    }
}
