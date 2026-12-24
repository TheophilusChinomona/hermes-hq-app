package com.hqbot.android.tilecreation

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.hqbot.android.library.LibChoice
import com.hqbot.android.library.LibDetail
import com.hqbot.android.library.LibLine
import com.hqbot.android.library.LibSurface
import com.hqbot.android.library.LibTitle
import com.hqbot.android.library.TileSize
import com.hqbot.android.library.joinDetails
import com.hqbot.android.library.tileFormats

/**
 * Standalone, interactive W25 demo for the demo branch of Tiles. No host transport or persistent
 * storage. Reopening recreates the host and its reviews, keeping just the fictional gateway and journal.
 */
@Composable
fun TileCreationDemo(modifier: Modifier = Modifier) {
    val room = remember { TileCreationFixture() }
    var launch by remember { mutableIntStateOf(0) }
    val reopen = { launch += 1 }
    key(launch) {
        val engine = remember { TileCreation(room.api(), room.store, room::api) }
        CreationContent(engine, {}, room, reopen) {
            val flow = LocalTileFlow.current ?: return@CreationContent
            var board by remember { mutableStateOf(room.board()) }
            var bot by remember { mutableStateOf(engine.primary) }
            var page by remember { mutableStateOf("main") }
            var size by remember { mutableStateOf(TileSize.Medium) }
            var format by remember { mutableStateOf("auto") }
            var example by remember { mutableStateOf(room.next) }
            var description by remember { mutableStateOf("Show the print studio’s launch progress") }
            var notice by remember { mutableStateOf<String?>(null) }
            var shown by remember { mutableStateOf(emptySet<String>()) }
            fun refresh(result: TileFinish) {
                board = room.board()
                page = result.page
                notice = result.note
            }
            Box(modifier.fillMaxSize().imePadding().testTag("tile.sample"), contentAlignment = Alignment.TopCenter) {
                Column(Modifier.widthIn(max = 680.dp).fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Tiles", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.semantics { heading() })
                    LibDetail("Offline demo · Fictional print studio. Nothing leaves this screen. Use sample text only.")
                    LibDetail("Start a request, simulate reopening HQ, then open Tile requests and finish the sample reply.")
                    TileInboxLine(flow, ::refresh)
                    notice?.let { TileStatus(it) }
                    LibSurface {
                        LibChoice("Sample reply", example.name, SampleReply.entries.associate { it.name to it.label }) {
                            example = SampleReply.valueOf(it)
                            room.next = example
                        }
                        LibChoice("Page", page, board.pages.associate { it.id to it.name }) { page = it }
                    }
                    LibTitle("Ask a Bot")
                    OutlinedTextField(description, { if (it.length <= 2_000) description = it },
                        modifier = Modifier.fillMaxWidth(), label = { Text("What should it show?") }, minLines = 2, maxLines = 5)
                    LibSurface {
                        LibChoice("Made by", bot, room.bots.associateWith { botName(it) }) { bot = it }
                        LibChoice("Format", format, tileFormats) { format = it }
                        LibChoice("Size", size.wire, TileSize.entries.associate { it.wire to joinDetails(it.title, it.shape) }) {
                            size = TileSize.from(it) ?: size
                        }
                    }
                    PrimaryTileButton("Review request", flow.active && !flow.busy && description.isNotBlank() && board.pins.size < 120,
                        "tile.sample.review") {
                        val target = TileTarget.new(board, bot, page, size, format)
                        flow.start(TileDraft(target, board.page(page).name, null, description) { description = "" }, ::refresh)
                    }
                    LibTitle("${board.page(page).name} · Shared across Bots")
                    val pins = board.pins.filter { it.page == page }
                    if (pins.isEmpty()) LibDetail("No samples on this page yet.")
                    pins.forEach { pin ->
                        key(pin.source) {
                            LibSurface {
                                LibLine(pin.name, joinDetails(botName(pin.profile), pin.size.title))
                                val visible = pin.source in shown
                                LibLine(if (visible) "Hide preview" else "Show preview") {
                                    shown = if (visible) shown - pin.source else shown + pin.source
                                }
                                if (visible) {
                                    val file = remember(board, pin) { room.preview(pin) }
                                    if (file != null) ReviewedTileFile(file)
                                }
                                for (mode in listOf(TileOperation.Change, TileOperation.Duplicate)) {
                                    LibLine(mode.label, enabled = flow.active && !flow.busy &&
                                        (mode == TileOperation.Change || board.pins.size < 120)) {
                                        flow.start(TileDraft(TileTarget.existing(board, pin, mode),
                                            board.page(page).name, pin, ""), ::refresh)
                                    }
                                }
                            }
                        }
                    }
                    TextButton(onClick = reopen, enabled = !flow.busy,
                        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("tile.sample.reopen")) {
                        Text("Simulate reopening HQ")
                    }
                }
            }
        }
    }
}
