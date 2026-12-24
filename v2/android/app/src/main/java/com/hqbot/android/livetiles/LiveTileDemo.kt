package com.hqbot.android.livetiles

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp

/** Demo-only panel. Closing it discards the files, review, draft and captured image. */
@Composable
internal fun LiveTileDemo(modifier: Modifier = Modifier) {
    val gateway = remember { DemoTileGateway() }
    var approved by remember { mutableStateOf(false) }
    var revision by remember { mutableLongStateOf(1L) }
    var draft by remember { mutableStateOf<String?>(null) }
    var history by remember { mutableStateOf(false) }
    var snapshot by remember { mutableStateOf(false) }
    var message by remember { mutableStateOf<String?>(null) }
    val access = if (approved) gateway.access else LiveTileAccess.Unavailable
    val session = rememberLiveTileSession(gateway, access)
    val page = remember(revision, approved) {
        if (!approved) null else LiveTilePage.from(access, gateway.originalBytes())
    }
    val blocks = remember(revision, approved) {
        if (!approved) emptyList() else staticVersionPreview(gateway.originalBytes().decodeToString()).blocks
    }
    if (history) {
        var panelBack by remember { mutableStateOf<(() -> Unit)?>(null) }
        fun goBack() { panelBack?.invoke() ?: run { history = false } }
        BackHandler { goBack() }
        Column(modifier.fillMaxSize()) {
            TextButton(onClick = { goBack() }) { Text(if (panelBack == null) "Back to studio visits" else "Back") }
            LiveTileVersions(session, onChanged = { _, number, restored ->
                revision++
                message = if (restored) "The demo tile now shows version $number." else "Saved demo version $number."
            }, modifier = Modifier.weight(1f), panelKeys = { back, _ ->
                val latest by rememberUpdatedState(back)
                val intercept = remember { { latest?.invoke(); Unit } }
                SideEffect { panelBack = if (back == null) null else intercept }
            })
        }
        return
    }
    Column(modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp).testTag("tile.demo"),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        TileOwnerLabel(gateway.access)
        TileNotice("This sample stays in memory. It can’t send messages or change files on your gateway.")
        if (!approved) {
            Button(onClick = { approved = true }) { Text("Show preview") }
        } else {
            DemoFace(blocks)
            message?.let { TileNotice(it) }
            LiveTileControls(session, page, onRefresh = {
                revision++
                message = "Read the demo file again."
            }, onDraft = { request ->
                val text = request.takeDraft(access, gateway.accountId, gateway.pin.profile, gateway.pin.sessionId)
                if (text != null && draft == null) {
                    draft = text
                    true
                } else false
            })
            draft?.let {
                Text("Demo draft for ${gateway.pin.profile}", style = MaterialTheme.typography.titleMedium)
                Text(it)
                TextButton(onClick = { draft = null }) { Text("Discard demo draft") }
            }
            OutlinedButton(onClick = { history = true }) { Text("Versions") }
            OutlinedButton(onClick = { snapshot = true }) { Text("Save tile as PNG") }
            TextButton(onClick = { approved = false; message = null }) { Text("Hide preview") }
        }
    }
    if (snapshot) LiveTileSnapshot(session, revision, onDismiss = { snapshot = false }) { DemoFace(blocks) }
}

@Composable
private fun DemoFace(blocks: List<String>) {
    Surface(shape = MaterialTheme.shapes.large, color = MaterialTheme.colorScheme.surfaceContainerLow) {
        Column(Modifier.fillMaxWidth().padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(blocks.firstOrNull().orEmpty(), style = MaterialTheme.typography.headlineSmall)
            Text(blocks.getOrNull(1).orEmpty(), style = MaterialTheme.typography.bodyLarge)
        }
    }
}
