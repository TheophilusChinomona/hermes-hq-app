package com.hqbot.android

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.hqbot.android.botsections.*
import org.json.JSONArray
import org.json.JSONObject

internal const val BOT_SECTIONS = "botSections"
internal data class SectionTarget(val api: HqApi, val mode: String, val profile: String = "", val section: String = "")

// Only server pin state travels back to Hermes. A phone-only favorite has an ordinary server home.
internal fun Bot.membership() = SectionBot(key, name, sectionId, section, pinned)
internal val SectionRow.collapseKey get() = "section:" + id

internal fun SectionRow.toggle(old: List<String>): JSONArray {
    val open = collapseKey !in old && name !in old
    return JSONArray((old - name - collapseKey).let { if (open) it + collapseKey else it })
}

@Composable
internal fun RosterSectionHeading(m: HqModel, row: SectionRow, collapsed: Boolean, edit: (() -> Unit)?) {
    Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f).heightIn(min = 48.dp).testTag("bots.section." + row.id)
            .semantics { stateDescription = if (collapsed) "Collapsed" else "Expanded" }
            .clickable(role = Role.Button) { m.set("collapsed", row.toggle(m.prefs.namesOf("collapsed"))) }
            .padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(row.name, Modifier.weight(1f), color = muted, fontWeight = FontWeight.SemiBold)
            Icon(if (collapsed) Icons.Rounded.ChevronRight else Icons.Rounded.ExpandMore, null, tint = muted)
        }
        if (edit != null) ActionIcon("Manage " + row.name + " section", Icons.Rounded.MoreHoriz, edit)
    }
}

@Composable
internal fun RosterSectionEditor(m: HqModel, target: SectionTarget, roster: List<SectionBot>, close: () -> Unit) {
    val api = target.api
    val route = remember(target) { m.nav.page }
    fun owned() = m.api === api && m.currentGateway(api) && !m.readOnly && !m.switching &&
        m.nav.page == route && m.engine != Engine.OPENCLAW
    DisposableEffect(target) {
        m.editingSections(true)
        onDispose { m.editingSections(false) }
    }
    if (!owned()) {
        LaunchedEffect(target) { close() }
        return
    }
    SectionEditor(api, roster, m.sectionDocument, target.mode, target.profile, target.section,
        current = { owned() && m.inForeground },
        save = { if (owned()) m.saveSections(it) },
        refresh = { if (owned()) m.refreshSectionMembers() }, onClose = close)
}
