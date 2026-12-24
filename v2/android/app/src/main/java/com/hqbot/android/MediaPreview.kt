package com.hqbot.android

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.hqbot.android.gallery.AttachmentThumbnail
import com.hqbot.android.gallery.AttachmentViewer
import com.hqbot.android.gallery.PhotoNavigation
import com.hqbot.android.gallery.PhotoPages
import com.hqbot.android.gallery.byteLabel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable internal fun AttachmentStrip(m: HqModel, draft: Draft, locked: Boolean, playback: MemoPlayback) {
    val owner = m.account?.key
    val chat = m.chat
    val service = m.api as? HermesGateway
    val transferring = m.selected?.key in m.transfers
    var absent by remember(owner, draft.files) { mutableStateOf(emptySet<String>()) }
    LaunchedEffect(owner, draft.files, transferring, m.inForeground) {
        if (owner != null && m.inForeground && !transferring) absent = m.missingFiles(owner, draft.files)
    }
    val recoveries = if (service != null && chat != null && m.currentGateway(service))
        draft.files.associate { it.id to service.transfers.recovery(chat.runtime, draft, it) }
    else emptyMap()
    val retry = draft.files.firstOrNull { recoveries[it.id] == UploadRecovery.RETRY && it.id !in absent }
    if (retry != null && !transferring) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Upload failed · " + retry.name, Modifier.weight(1f), maxLines = 2, overflow = TextOverflow.Ellipsis,
                color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelLarge)
            TextButton({ m.retryAttachment(retry) }, Modifier.testTag("attachment.retry"),
                enabled = !locked && !m.readOnly && m.online && !m.switching) { Text("Retry upload") }
        }
    }
    LazyRow(Modifier.fillMaxWidth().testTag("draft-attachments"), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        items(draft.files, key = Picked::id) { pick ->
            var bytes by remember(owner, pick) { mutableStateOf<ByteArray?>(null) }
            LaunchedEffect(owner, pick) {
                if (pick.bytes <= 2 * FILE_MB && (pick.mime.startsWith("image/") || pick.mime == "application/pdf")) {
                    try { bytes = m.file(pick) }
                    catch (e: CancellationException) { throw e }
                    catch (_: Exception) { /* Restore the removal action even when a preview is missing. */ }
                }
            }
            val recording = draft.recording?.takeIf { it.matches(pick) }
            if (pick.id in absent) {
                Surface(shape = MaterialTheme.shapes.medium, color = well) {
                    Row(Modifier.padding(start = 12.dp).testTag("attachment.unavailable-" + pick.id),
                        verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.widthIn(max = 168.dp)) {
                            Text(pick.name, maxLines = 1, overflow = TextOverflow.Ellipsis, style = MaterialTheme.typography.labelLarge)
                            Text("File unavailable", color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.labelMedium)
                        }
                        IconButton({ m.detach(pick) }, enabled = !locked) { Icon(Icons.Rounded.Close, "Remove " + pick.name) }
                    }
                }
            } else if (recording != null) {
                Surface(Modifier.fillParentMaxWidth(), shape = MaterialTheme.shapes.medium, color = well) {
                    Column {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Row(Modifier.weight(1f).clickable(enabled = !locked, onClickLabel = "Preview " + pick.name) {
                                m.preview(ChatMedia(pick.name, pick.mime), pick)
                            }.testTag("draft-preview-" + pick.id).heightIn(min = 48.dp).padding(start = 12.dp),
                                verticalAlignment = Alignment.CenterVertically) {
                                Text("Voice Memo", style = MaterialTheme.typography.labelLarge, maxLines = 2,
                                    overflow = TextOverflow.Ellipsis)
                            }
                            RecordedCaption(m, pick, recording, locked)
                            IconButton({ m.detach(pick) }, enabled = !locked) { Icon(Icons.Rounded.Close, "Remove " + pick.name) }
                        }
                        MemoReplay(MemoClip(pick.id, ChatMedia(pick.name, pick.mime, recorded = true), pick), playback, locked)
                    }
                }
            } else Surface(shape = MaterialTheme.shapes.medium, color = well) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Row(Modifier.clickable(enabled = !locked, onClickLabel = "Preview " + pick.name) {
                        m.preview(ChatMedia(pick.name, pick.mime), pick)
                    }.testTag("draft-preview-" + pick.id).padding(6.dp), verticalAlignment = Alignment.CenterVertically) {
                        AttachmentThumbnail(pick.name, pick.mime, bytes)
                        Column(Modifier.widthIn(max = 138.dp).padding(horizontal = 8.dp)) {
                            Text(pick.name, style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            if (recoveries[pick.id] == UploadRecovery.READY)
                                Text("Uploaded", Modifier.testTag("attachment.ready-" + pick.id),
                                    color = accent, style = MaterialTheme.typography.bodySmall)
                            else Text(byteLabel(pick.bytes), color = muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    IconButton({ m.detach(pick) }, enabled = !locked) { Icon(Icons.Rounded.Close, "Remove " + pick.name) }
                }
            }
        }
    }
}

@Composable internal fun MediaLink(m: HqModel, media: ChatMedia, message: String? = null, slot: Int = -1) {
    var bytes by remember(media) { mutableStateOf<ByteArray?>(null) }
    if (media.inline.isNotEmpty()) LaunchedEffect(media) {
        bytes = withContext(Dispatchers.Default) { media.decode() }
    }
    Row(Modifier.fillMaxWidth().clickable(onClickLabel = "Preview " + media.name) { m.preview(media, message = message, slot = slot) }
        .testTag("chat-media").padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        when {
            media.folder -> HqIcon("files", 36.dp)
            media.website.isNotBlank() -> HqIcon("browser", 36.dp)
            else -> AttachmentThumbnail(media.name, media.mime, bytes)
        }
        Column(Modifier.weight(1f).padding(start = 9.dp)) {
            Text(media.name, style = MaterialTheme.typography.labelLarge, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val detail = when {
                media.folder -> "Open folder"
                media.website.isNotBlank() -> "Review link"
                media.inline.isNotEmpty() || media.sampleFile.isNotEmpty() -> "Preview"
                else -> media.path
            }
            Text(detail, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        com.hqbot.android.library.ChatPinButton(m, media)
    }
}

@Composable internal fun AttachmentPage(m: HqModel) {
    val tab = m.nav.tab
    val target = m.previews[tab]
    val thread = m.selected
    val owner = m.account?.key
    fun close() {
        if (m.nav.page == "attachment" && m.nav.tab == tab) {
            m.previews.remove(tab)
            m.back()
        }
    }
    if (target == null || thread == null || thread.key != target.chatKey || owner == null ||
        !target.available(m.chat?.rows.orEmpty(), m.draft().files)) {
        EmptyState("Attachment unavailable", "Return to its original chat and try again.", "Back", ::close)
        return
    }
    val file = target.item
    val scope = rememberCoroutineScope()
    var data by remember(target.opening) { mutableStateOf<ByteArray?>(null) }
    var loadedFrom by remember(target.opening) { mutableStateOf<MobileGateway?>(null) }
    var status by remember(target) { mutableStateOf("") }
    var attempt by remember(target) { mutableIntStateOf(0) }
    var exporting by remember(target) { mutableStateOf(false) }
    val transport = m.api
    val limit = m.prefs.fileLimit() * FILE_MB
    var downloadOnly by remember(target, transport, limit) { mutableStateOf(false) }
    val large = downloadOnly || (target.local?.bytes ?: 0) > 25 * FILE_MB
    val resolver = androidx.compose.ui.platform.LocalContext.current.applicationContext.contentResolver
    fun sameChat() = m.account?.key == owner && m.selected?.key == thread.key &&
        m.nav.tab == tab && m.nav.page == "attachment" && m.previews[tab] === target &&
        target.available(m.chat?.rows.orEmpty(), m.draft().files)
    val photos = remember(target, m.chat?.rows, m.draft().files) {
        target.sequence(m.chat?.rows.orEmpty(), m.draft().files)
    }
    val pages = photos?.let {
        PhotoPages(it.index, it.photos.size) { delta ->
            val next = it.neighbor(delta)
            if (sameChat() && !exporting && next != null &&
                next.available(m.chat?.rows.orEmpty(), m.draft().files)) m.previews[tab] = next
        }
    }
    val save = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument(file.mime)) { address ->
        if (address?.scheme == "content" && sameChat() && large && !exporting) scope.launch {
            exporting = true
            try {
                if (target.local != null) m.exportAttachment(target.local, address)
                else if (transport is HermesGateway && m.currentGateway(transport) && transport === m.api) {
                    withContext(Dispatchers.IO) {
                        val output = resolver.openOutputStream(address, "w") ?: throw GatewayError()
                        output.use { transport.saveAttachment(thread, file, limit, it) }
                    }
                } else throw GatewayError()
                status = "Copy saved."
            } catch (e: CancellationException) { throw e }
            catch (e: Exception) { status = if ((e as? GatewayError)?.code == 413) "This file exceeds the limit in Chat settings."
                else "Saving stopped. Discard any partial copy and try again." }
            finally { exporting = false }
        }
    }
    LaunchedEffect(target, attempt, transport, limit) {
        if (large || file.folder || file.website.isNotBlank() || data != null) return@LaunchedEffect
        status = ""
        try {
            val loaded = loadChatAttachment(m, thread, transport, file, target.local, limit)
            if (sameChat() && transport === m.api) { data = loaded; loadedFrom = transport }
        } catch (e: CancellationException) { throw e }
        catch (e: Exception) {
            if ((e as? GatewayError)?.code == 413 && transport is HermesGateway && file.path.isNotEmpty() && limit > 25 * FILE_MB) {
                downloadOnly = true
            } else status = e.notice()
        }
    }
    val loaded = data
    if (loaded != null && file.isPage) {
        key(target.opening) {
            val current = m.chat
            val attached = target.local == null && !thread.archived && !thread.protected
            val deliver = attached && current != null && transport != null && transport === loadedFrom &&
                m.currentGateway(transport) && !m.readOnly && !current.running && current.questions.isEmpty() &&
                m.sending[thread.key] != true && !m.draft().uncertain && m.unconfirmed.values.none { it.thread.key == thread.key }
            var pending by remember { mutableStateOf<PageSend?>(null) }
            var finished by remember { mutableStateOf("") }
            val state = pending?.state
            val feedback = when (state) {
                PageDelivery.CHECKING -> "Checking the page and sending…"
                PageDelivery.UNCONFIRMED -> "Delivery unconfirmed. Check Unconfirmed messages before sending again."
                PageDelivery.SENT -> if (current?.running == true) "Sent. Waiting for a reply…" else "Sent."
                PageDelivery.FAILED -> "Couldn’t send. Check the chat and try again."
                PageDelivery.CHANGED -> "The page changed. Reload it before sending."
                else -> finished
            }
            val canReload = target.local == null && file.path.isNotBlank() && file.inline.isBlank() &&
                transport is HermesGateway && m.currentGateway(transport)
            fun reload() {
                pending = null
                data = null
                loadedFrom = null
                attempt++
            }
            LaunchedEffect(state, current?.running, m.inForeground, transport) {
                if (state == PageDelivery.SENT && current?.running == false && m.inForeground && sameChat()) {
                    if (canReload && pending?.gateway === transport) {
                        val updated = try { loadChatAttachment(m, thread, transport, file, null, limit) }
                        catch (e: CancellationException) { throw e }
                        catch (_: Exception) { null }
                        if (sameChat() && pending?.state == PageDelivery.SENT && transport === m.api) {
                            finished = when {
                                updated == null -> "Reply received. Reload to check for updates."
                                loaded.contentEquals(updated) -> "Reply received. The page hasn’t changed."
                                else -> "Page updated."
                            }
                            if (updated != null && !loaded.contentEquals(updated)) data = updated
                            pending = null
                        }
                    } else {
                        finished = "Reply received. Return to the chat to read it."
                        pending = null
                    }
                }
            }
            ChatPageReader(file, loaded, ::close, onDraft = if (!attached) null else { words ->
                val draft = m.draft()
                val ready = sameChat() && !draft.uncertain && m.sending[thread.key] != true &&
                    thread.key !in m.transfers && thread.key !in m.deletingKeys && m.loading[thread.key] != true
                if (ready) {
                    m.edit(draft.copy(text = listOf(draft.text, words).filter(String::isNotBlank).joinToString("\n\n")))
                    close()
                }
                ready
            }, bot = m.bot?.name ?: "the Bot",
                onSend = if (!deliver || current == null || transport == null ||
                    state in setOf(PageDelivery.CHECKING, PageDelivery.CHANGED, PageDelivery.SENT)) null else { words ->
                    val request = PageSend(transport, target, current, loaded, words)
                    val started = pending?.state != PageDelivery.CHECKING && sameChat() && m.sendPage(request)
                    if (started) pending = request
                    started
                },
                feedback = feedback,
                reload = if (canReload && state != PageDelivery.CHECKING && state != PageDelivery.SENT) ::reload else null)
        }
    } else if (loaded != null) {
        androidx.compose.runtime.key(target.opening) {
            AttachmentViewer(
                file.name, file.mime, loaded, pages = pages,
                onDraft = if (thread.archived || thread.protected || m.readOnly) null else ({ name, mime, bytes ->
                    m.addMarkedCopy(thread.key, name, mime, bytes, ::sameChat)
                }),
                onExcerpt = if (thread.archived || thread.protected) null else ({ text ->
                    val current = m.draft()
                    if (sameChat() && !current.uncertain && m.sending[thread.key] != true &&
                        thread.key !in m.transfers && text.length in 1..2000) {
                        val combined = listOf(current.text, text).filter { it.isNotBlank() }.joinToString("\n\n")
                        m.edit(current.copy(text = combined))
                        close()
                    } else m.notice = "Return to the original chat and check the draft before adding this excerpt."
                }),
                onClose = ::close
            )
        }
    } else Column(Modifier.fillMaxSize()) {
        Header(file.name, thread.title, ::close)
        if (pages != null) PhotoNavigation(pages, enabled = !exporting)
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)) {
            when {
                file.website.isNotEmpty() -> {
                    val safe = webLocation(file.website)
                    Text(when {
                        safe == null -> "Only HTTPS links open in Browser."
                        m.engine == Engine.DEMO -> "Browser shows a sample page here. No website will open."
                        BrowserProfiles.name(m.prefs.text("webProfile")) != null -> "This site can use the website sign-ins saved for this gateway."
                        else -> "This link opens a website with cookies and scripts off."
                    })
                    androidx.compose.foundation.text.selection.SelectionContainer { Text(file.website) }
                    if (safe != null) Button({
                        if (!sameChat()) return@Button
                        val prior = m.webTabs(thread.key)
                        val next = if (prior.active.address.isEmpty()) prior else prior.open()
                        if (next.active.address.isNotEmpty()) { status = "Close a browser tab first."; return@Button }
                        m.updateWebTabs(thread.key, next.update(next.active.id, safe, file.name))
                        close()
                        m.navigate("browser")
                    }) { Text("Open in Browser") }
                }
                file.folder -> {
                    Text(file.path)
                    if (transport is HermesGateway && m.currentGateway(transport)) Button({
                        close()
                        m.openFolder(file.path)
                    }) { Text("Open in Files") } else Text("Connect to this chat’s gateway to open the folder.")
                }
                large -> {
                    Text("Save this large file to open it in another app.")
                    Button({ save.launch(file.name) }, enabled = !exporting) { Text("Save a copy") }
                    if (exporting) LinearProgressIndicator(Modifier.fillMaxWidth())
                }
                status.isEmpty() -> LinearProgressIndicator(Modifier.fillMaxWidth())
                else -> TextButton({ attempt++ }) { Text("Try again") }
            }
            if (status.isNotBlank()) Text(status)
        }
    }
}

/** Keep the review open until staging actually commits. Never replace the original file or draft. */
private suspend fun HqModel.addMarkedCopy(
    chatKey: String, name: String, mime: String, data: ByteArray, current: () -> Boolean,
): Boolean {
    val before = drafts[chatKey]
    fun valid() = current() && !readOnly && selected?.let { !it.protected && !it.archived } == true &&
        drafts[chatKey] == before && before?.uncertain != true && sending[chatKey] != true
    if (!valid()) return false
    val transfer = attachSources(listOf(AttachmentSource(name, mime) { data.inputStream() }), beforeCommit = ::valid)
        ?: return false
    try { transfer.join() } catch (cancelled: CancellationException) {
        transfer.cancel()
        throw cancelled
    }
    val files = drafts[chatKey]?.files ?: return false
    return current() && files.size == before?.files.orEmpty().size + 1 &&
        files.dropLast(1) == before?.files.orEmpty() && files.last().mime == mime
}

internal suspend fun loadChatAttachment(
    m: HqModel, thread: ThreadRef, transport: MobileGateway?, file: ChatMedia, local: Picked?, limit: Int,
): ByteArray {
    val loaded = when {
        local != null -> m.file(local)
        transport is DemoGateway && file.sampleFile.isNotEmpty() -> transport.sampleData(thread, file)
        transport is DemoGateway && file.path.isNotEmpty() ->
            com.hqbot.android.library.LibraryClient(transport, thread.sid, thread.cwd)
                .bytes(com.hqbot.android.library.LibraryFile(thread.profile, file.path, thread.sid), limit)
        file.inline.isNotEmpty() -> withContext(Dispatchers.Default) { file.decode() }
            ?: throw GatewayError("The photo is incomplete.")
        transport is HermesGateway && m.currentGateway(transport) && transport.profile == thread.profile -> {
            val bytes = transport.download(file.endpoint(thread))
            if (m.api !== transport || !m.currentGateway(transport)) throw GatewayError("Reconnect to this chat.")
            bytes
        }
        else -> throw GatewayError("Open this chat on its original gateway to load this file.")
    }
    if (loaded.size > minOf(limit, m.prefs.fileLimit() * FILE_MB)) throw GatewayError("This file exceeds the limit in Chat settings.")
    return loaded
}
