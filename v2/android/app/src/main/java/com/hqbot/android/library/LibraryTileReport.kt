package com.hqbot.android.library

import com.hqbot.android.livetiles.LiveTileAccess
import com.hqbot.android.livetiles.LiveTileControls
import com.hqbot.android.livetiles.LiveTileSnapshot
import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.layer.drawLayer
import androidx.compose.ui.graphics.rememberGraphicsLayer
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import java.io.ByteArrayOutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun TileReport(host: LibraryHost, tiles: TileWorkspace, pin: TilePin, state: PreviewState) {
    val reading = state.reading
    val document = reading?.document
    val staticPage = reading?.page
    val pageBlocks by produceState<List<AnnotatedString>?>(null, staticPage) {
        value = if (staticPage == null) null else withContext(Dispatchers.Default) {
            runCatching { renderBlocks(formatHtml(staticPage)) }
                .getOrElse { listOf(AnnotatedString("Couldn’t format this page. View the source file to see the contents.")) }
        }
    }
    val comments = remember { mutableStateMapOf<Int, String>() }
    var focusIndex by remember { mutableIntStateOf(-1) }
    var protect by remember { mutableStateOf(false) }
    var sharing by remember { mutableStateOf(false) }
    var email by remember(pin.source, state, reading) { mutableStateOf(TileEmail()) }
    val dirty = comments.values.any { it.isNotBlank() } || email.ids.isNotEmpty()
    val readOnly = tiles.load.result?.readOnly != false
    val environment = LocalTileHost.current
    val session = tiles.liveSession(pin, state)
    var reviewing by remember { mutableStateOf(false) }
    var snapshot by remember { mutableStateOf(false) }
    val canRefresh = comments.isEmpty() && email.ids.isEmpty() && !protect && !sharing && !snapshot && !reviewing
    fun mailAccess(): LiveTileAccess.Approved? {
        if (comments.isNotEmpty() || state.reading !== reading || environment == null ||
            protect || sharing || snapshot || reviewing || pin.live != null) return null
        val access = tiles.access(environment, pin, state) as? LiveTileAccess.Approved ?: return null
        if (access.readOnly || !environment.canPrepareMail(access.pin)) return null
        return access
    }
    val scope = rememberCoroutineScope()
    val face = rememberGraphicsLayer()
    GuardEdits(host, { dirty })
    LibraryKeys(host, reload = if (canRefresh) state::retry else null)
    WatchPreview(tiles, pin, state, canRefresh)
    fun shareFace() {
        if (sharing || document == null || state.error != null) return
        sharing = true
        scope.launch(kotlinx.coroutines.Dispatchers.Main.immediate) {
            try {
                val image = face.toImageBitmap().asAndroidBitmap()
                val bytes = withContext(Dispatchers.Default) {
                    val output = ByteArrayOutputStream()
                    check(image.compress(Bitmap.CompressFormat.PNG, 100, output))
                    output.toByteArray()
                }
                host.client.checkScope()
                host.transfers.share("${pin.name}.png", bytes, false)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                host.problem("Couldn’t capture this tile. Scroll to the first section and try again.")
            } finally {
                sharing = false
            }
        }
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            LibDetail(host.botName(pin.profile), Modifier.weight(1f).padding(start = 8.dp), lines = 2)
            LibIcon(Icons.Outlined.Refresh, "Refresh tile", canRefresh && !state.loading) { state.retry() }
            if (document != null) LibIcon(Icons.Outlined.Lock, "Save password-protected report",
                state.error == null && !state.loading && !sharing && email.ids.isEmpty()) { protect = true }
            LibMenu("Report actions") { dismiss ->
                if (document != null) LibItem("Share as image", dismiss, Icons.Outlined.Image,
                    enabled = !sharing && state.error == null && email.ids.isEmpty()) { shareFace() }
                if (session != null && reading != null && (document != null || !pageBlocks.isNullOrEmpty())) {
                    LibItem("Save tile as PNG", dismiss, Icons.Outlined.SaveAlt, enabled = !dirty && canRefresh) {
                        snapshot = true
                    }
                }
                val file = pin.file
                if (file != null) LibItem("View source file", dismiss, Icons.Outlined.Description, enabled = !dirty) {
                    host.showFile(file, false)
                }
                if (pin.isHtml && file != null) LibItem("Versions", dismiss, Icons.Outlined.History, enabled = !dirty) {
                    tiles.showVersions(pin, state)
                }
                if (!readOnly && pin.live == null) LibItem("Ask for a change", dismiss,
                    Icons.Outlined.ChatBubbleOutline, enabled = !dirty) { host.tileFeedback(pin) }
                LibItem("Tile details", dismiss, Icons.Outlined.Info, enabled = !dirty) { host.tileDetails(pin, true) }
            }
        }
        if (state.loading || sharing) LinearProgressIndicator(Modifier.fillMaxWidth())
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp),
            contentPadding = PaddingValues(vertical = 8.dp)) {
            state.error?.let { error ->
                item {
                    LibNotice(LibraryNotice(if (reading == null) error else "Refresh failed. Showing the last available data.",
                        true, if (canRefresh) "Retry" else null, if (canRefresh) state::retry else null))
                }
            }
            if (document != null) {
                items(document.cards.size, key = { it }) { i ->
                    val card = document.cards[i]
                    LibSurface {
                        val capture = if (i != 0) Modifier else Modifier.drawWithContent {
                            face.record { this@drawWithContent.drawContent() }
                            drawLayer(face)
                        }
                        val panel = capture.background(MaterialTheme.colorScheme.surfaceContainerLow).tileWash(card).padding(14.dp)
                        if (card.mailbox.isNotEmpty()) {
                            val enabled = (email.index == null || email.index == i) && mailAccess() != null
                            DashboardSection(card, true, panel, selectedMail = if (email.index == i) email.ids else emptySet(),
                                toggleMail = if (enabled) ({ id ->
                                    if (mailAccess() != null) email = email.toggle(i, id)
                                }) else null)
                        } else SelectionContainer {
                            DashboardSection(card, true, panel)
                        }
                        if (!readOnly && email.ids.isEmpty()) {
                            if (comments.containsKey(i)) {
                                val focus = remember { FocusRequester() }
                                LaunchedEffect(focusIndex) { if (i == focusIndex) { focus.requestFocus(); focusIndex = -1 } }
                                OutlinedTextField(
                                    comments[i].orEmpty(), { comments[i] = it.take(1500) },
                                    Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp).focusRequester(focus),
                                    label = { Text("Comment on ${card.title}") }, minLines = 2, maxLines = 6
                                )
                                TextButton(onClick = { comments.remove(i) }, modifier = Modifier.padding(start = 6.dp)) {
                                    Text("Remove comment")
                                }
                            } else TextButton(onClick = { comments[i] = ""; focusIndex = i },
                                modifier = Modifier.padding(start = 6.dp).semantics { contentDescription = "Comment on ${card.title}" }) {
                                Icon(Icons.Outlined.ChatBubbleOutline, null, Modifier.size(18.dp))
                                Spacer(Modifier.width(8.dp))
                                Text("Comment")
                            }
                        }
                    }
                }
            } else if (staticPage != null) {
                val blocks = pageBlocks
                item { LibDetail("Static page · Scripts and external resources are off", Modifier.padding(horizontal = 8.dp)) }
                if (blocks == null) item { LoadingLine("Formatting page…") }
                else items(blocks.size) { i ->
                    SelectionContainer(Modifier.padding(horizontal = 8.dp)) { Text(blocks[i]) }
                }
                if (reading.actions != null && environment != null) item {
                    LiveTileControls(session, reading.actions,
                        onRefresh = { if (it == pin.liveIdentity(host.client.account)) state.retry() },
                        onDraft = { request ->
                            val access = tiles.access(environment, pin, state) as? LiveTileAccess.Approved
                            access != null && request.owner == access.pin && state.reading === reading &&
                                request.fileSha256 == reading.actions.sha256 && environment.draft(access, request)
                        },
                        modifier = Modifier.padding(horizontal = 8.dp),
                        onReviewing = { reviewing = it })
                }
                if (!readOnly) item { TextButton(onClick = { host.tileFeedback(pin) }) { Text("Comment on this page") } }
            }
            if (reading != null) item {
                Column(Modifier.padding(horizontal = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    if (document != null) {
                        LibDetail(document.source)
                        if (document.asOf.isNotBlank()) LibDetail("As of ${document.asOf}")
                    }
                    LibDetail("Checked ${dateLabel(reading.checked)}")
                    LibDetail(when {
                        !canRefresh -> "Refresh paused while editing"
                        reading.seconds == 0 -> "Refresh manually"
                        reading.seconds % 60 == 0 -> "Refreshes every ${reading.seconds / 60} min while visible"
                        else -> "Refreshes every ${reading.seconds} seconds while visible"
                    })
                }
            }
        }
        if (email.ids.isNotEmpty() && document != null) {
            TileEmailActions(email, document, mailAccess() != null, { email = it }) {
                val access = mailAccess()
                if (access == null || environment?.mailDraft?.invoke(access.pin, email, document) != true)
                    host.problem("The original chat is unavailable. Your selection is still here.")
                else email = TileEmail()
            }
        } else if (dirty && document != null && !readOnly) {
            val current = pin.profile == host.client.profile
            Button(onClick = {
                val words = commentDraft(pin, document.cards, comments)
                host.draft(words, pin.profile, pin.session)
            }, modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)) {
                Text(if (current) "Review in chat" else "Review with ${host.botName(pin.profile)}")
            }
        }
    }
    if (snapshot) {
        if (reading == null) LaunchedEffect(Unit) { snapshot = false }
        else LiveTileSnapshot(session, reading.checked, onDismiss = { snapshot = false },
            onSaved = { host.message("Tile image saved") }) {
            SnapshotFace(pin, reading, pageBlocks)
        }
    }
    if (protect && document != null) ProtectReport(host, document) { protect = false }
}

@Composable
private fun ProtectReport(host: LibraryHost, report: TileDocument, close: () -> Unit) {
    var password by remember { mutableStateOf("") }
    var confirmation by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val match = password == confirmation
    val ready = match && password.length >= 10 && !host.busy
    AlertDialog(
        onDismissRequest = { if (!host.busy) close() },
        title = { Text("Save protected report") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(password, { password = it.take(512) }, label = { Text("Password") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation(), enabled = !host.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
                OutlinedTextField(confirmation, { confirmation = it.take(512) }, label = { Text("Repeat password") },
                    singleLine = true, visualTransformation = PasswordVisualTransformation(), enabled = !host.busy,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    isError = confirmation.isNotEmpty() && !match)
                if (confirmation.isNotEmpty() && !match) LibDetail("The passwords don’t match.", error = true)
                LibDetail("Use at least 10 characters. Anyone with the file and password can read every section offline. HQ can’t recover this password.")
                if (host.busy) LoadingLine("Protecting report…")
                if (error.isNotBlank()) LibDetail(error, error = true)
            }
        },
        confirmButton = {
            Button(enabled = ready, onClick = {
                val chars = password.toCharArray()
                host.submit(request = {
                    try { LibraryReport.seal(report, chars) } finally { chars.fill('\u0000') }
                }, failed = { error = "Couldn’t protect this report. Try again." }) { bytes ->
                    password = ""
                    confirmation = ""
                    close()
                    host.transfers.save("Protected report.html", bytes)
                }
            }) { Text("Save copy") }
        },
        dismissButton = { TextButton(onClick = close, enabled = !host.busy) { Text("Cancel") } }
    )
}

/** A nonmodal view inside the library body, leaving the parent's chat dock available. */
@Composable
internal fun PageReport(tiles: TileWorkspace, pins: List<TilePin>) {
    var compact by rememberSaveable { mutableStateOf(false) }
    val approved = pins.filter { tiles.preview(it).approved && tiles.preview(it).reading?.page == null }
    LibraryKeys(tiles.host) { approved.forEach { tiles.preview(it).retry() } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text("Page report", Modifier.weight(1f).padding(start = 8.dp), style = MaterialTheme.typography.titleMedium)
            TextButton(onClick = { compact = !compact }) { Text(if (compact) "Full report" else "Summary") }
            LibIcon(Icons.Outlined.Refresh, "Refresh page report") { approved.forEach { tiles.preview(it).retry() } }
        }
        if (approved.isEmpty()) LibEmpty("No native cards on this page", "Show previews on the board to add cards here.")
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            items(approved.size, key = { approved[it].source }) { i ->
                val pin = approved[i]
                val state = tiles.preview(pin)
                WatchPreview(tiles, pin, state, true)
                LibSurface {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text(pin.name, style = MaterialTheme.typography.titleMedium)
                        val reading = state.reading
                        LibDetail(joinDetails(tiles.host.botName(pin.profile), reading?.document?.source))
                        if (state.loading) LinearProgressIndicator(Modifier.fillMaxWidth())
                        state.error?.let { LibNotice(LibraryNotice("Refresh failed. $it", true, "Retry", state::retry)) }
                        val cards = reading?.document?.cards.orEmpty()
                        (if (compact) cards.take(1) else cards).forEach { card ->
                            HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                            DashboardSection(card, full = !compact, tall = true)
                        }
                        if (reading != null) LibDetail(joinDetails(reading.document?.asOf, "Checked ${dateLabel(reading.checked)}"))
                    }
                }
            }
        }
    }
}
