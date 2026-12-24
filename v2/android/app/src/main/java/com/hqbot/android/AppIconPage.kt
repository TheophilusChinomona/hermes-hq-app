package com.hqbot.android

import android.content.res.Configuration
import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable internal fun AppIconPage(m: HqModel) {
    key(m.account?.key) {
        val demo = m.engine == Engine.DEMO
        val context = LocalContext.current.applicationContext
        val launcher = remember { LauncherAccess(context) }
        val scope = rememberCoroutineScope()
        val dark = LocalConfiguration.current.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        var now by remember { mutableStateOf<List<LauncherIcon>?>(null) }
        var picked by remember { mutableStateOf(launcherChoices.first()) }
        var applying by remember { mutableStateOf(false) }
        var review by remember { mutableStateOf(false) }
        var issue by remember { mutableStateOf("") }
        var refresh by remember { mutableIntStateOf(0) }
        fun installed(value: List<LauncherIcon>) {
            now = value
            picked = value.firstOrNull() ?: launcherChoices.first()
        }
        LaunchedEffect(refresh) {
            issue = ""
            try {
                installed(if (demo) listOf(m.sampleIcon) else withContext(Dispatchers.IO) { launcher.current() })
            } catch (e: CancellationException) { throw e }
            catch (_: Exception) { issue = "Couldn’t check the current icon." }
        }
        Column(Modifier.fillMaxSize()) {
            Section("Look")
            Segments(LauncherLook.entries.map { it.name }, picked.look.ordinal) {
                if (!applying) picked = picked.copy(look = LauncherLook.entries[it])
            }
            if (issue.isNotBlank()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(issue, color = MaterialTheme.colorScheme.error, modifier = Modifier.weight(1f))
                    TextButton({ refresh++ }) { Text("Refresh") }
                }
            }
            LazyVerticalGrid(GridCells.Adaptive(91.dp),
                Modifier.weight(1f).fillMaxWidth().testTag("icon.picker"),
                contentPadding = PaddingValues(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                item(span = { GridItemSpan(maxLineSpan) }) {
                    Text(if (demo) "Preview icons in the sample workspace. Your Home screen stays the same."
                        else "System follows your phone’s appearance. Some launchers cache icons or apply their own colors.",
                        Modifier.padding(horizontal = 6.dp, vertical = 4.dp), style = MaterialTheme.typography.bodyMedium, color = muted)
                }
                items(launcherDesigns, key = { it.id }) { design ->
                    val selected = picked.design == design
                    val choice = LauncherIcon(design, picked.look)
                    Column(Modifier.clip(RoundedCornerShape(18.dp))
                        .background(if (selected) MaterialTheme.colorScheme.primaryContainer else Color.Transparent)
                        .testTag("icon." + design.id)
                        .selectable(selected, enabled = now != null && !applying, role = Role.RadioButton) { picked = choice }
                        .padding(6.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                        Box {
                            Box(Modifier.padding(6.dp).size(64.dp).clip(RoundedCornerShape(16.dp)),
                                contentAlignment = Alignment.Center) {
                                Image(painterResource(choice.picture(dark)), null, Modifier.requiredSize(96.dp))
                            }
                            if (selected) Icon(Icons.Rounded.CheckCircle, null, tint = accent,
                                modifier = Modifier.align(Alignment.BottomEnd)
                                    .background(MaterialTheme.colorScheme.surface, RoundedCornerShape(18.dp)).size(23.dp))
                        }
                        Text(design.title, textAlign = TextAlign.Center,
                            color = if (selected) MaterialTheme.colorScheme.onPrimaryContainer else ink,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                    }
                }
            }
            HorizontalDivider()
            Row(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(picked.label, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                Button({ review = true }, enabled = !applying && now != null && now != listOf(picked),
                    modifier = Modifier.testTag("icon.apply")) { Text(if (demo) "Preview" else "Apply") }
            }
        }
        if (review) Confirm(if (demo) "Use this sample icon?" else "Change the Home screen icon?",
            picked.label + ". " + if (demo) "Only this sample changes." else
                "This applies to every gateway on this device. The launcher may briefly hide HQ or move its shortcut.",
            if (demo) "Use in sample" else "Change icon", { review = false }) {
            val requested = picked
            val before = now ?: return@Confirm
            applying = true
            scope.launch {
                try {
                    val result = if (demo) {
                        m.sampleIcon = requested
                        listOf(requested)
                    } else withContext(Dispatchers.IO) { launcher.apply(before, requested) }
                    installed(result)
                    if (!demo) m.publishShortcuts()
                    if (result == listOf(requested) && m.nav.page == LAUNCHER_PAGE) m.back()
                    else issue = "The launcher changed. Check its current icon and try again."
                } catch (e: CancellationException) { throw e }
                catch (_: Exception) { issue = "Couldn’t confirm the icon change. Refresh and check your launcher." }
                finally { applying = false }
            }
        }
    }
}
